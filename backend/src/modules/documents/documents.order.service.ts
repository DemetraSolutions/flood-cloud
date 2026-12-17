import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { xlsxChunks } from '../../shared/xlsx/writer.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import { textOrNull } from '../sales/sales.document.ts';
import type { StockService, StockTarget } from '../stock/stock.service.ts';
import type { WarehouseIndexGuard } from '../warehouse/warehouse.indexes.ts';
import { logistaLinesOf, orderStockLines, productsNeedingRatio } from './documents.order.lines.ts';
import { loadQuantityOf, trackingProblems } from './documents.tracking.ts';
import type { LineTracking } from './documents.tracking.ts';
import { refusing } from '../warehouse/warehouse.tracking.ts';
import type { StockLoadBody } from './documents.order.schemas.ts';
import type { DocumentsService, VersionedDocument } from './documents.service.ts';
import type { DocumentsSourceRepository } from './documents.source.repository.ts';
import { idObjectOf } from './documents.send.rules.ts';
import { anomaliesOf, floodCloudOf } from './documents.write.build.ts';
import type { DocumentOperation } from './documents.write.build.ts';
import type { DocumentGuard, DocumentsWriteRepository } from './documents.write.repository.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';

/**
 * The two actions of a supplier order (`doc/Tasks.md` step DOC8a, legacy `type: 'order'`): the export of its lines for the supplier (the "AAMS;Quantità" file for Logista, which marks the order as `downloaded`) and the load of its goods into the warehouse (which marks it as
 * `movementCreated`). Both read the order in the perimeter of the caller, need `documents:write` and change it only if it is still the document that was read.
 *
 * @module
 */

/** The name of the worksheet and the headers of the file: the legacy ones, which the supplier's import reads. */
export const LOGISTA_SHEET = 'Sheet1';
export const LOGISTA_COLUMNS: readonly string[] = Object.freeze(['AAMS', 'Quantita']);

/** Most lines without a code a `422` names. */
const MAX_LISTED = 50;

/** The file for the supplier. */
export interface LogistaFile {
  /** The whole `.xlsx` file (an order has at most a few hundred lines). */
  readonly file: Buffer;
  readonly fileName: string;
  /** The positions (from 1) of the lines that are not in the file because they have no code. */
  readonly skipped: readonly number[];
  /** The tag of the order after the export (the next `If-Match`). */
  readonly etag: string;
}

/** The business rules of the actions of a supplier order. */
export interface DocumentsOrderService {
  /**
   * The file of a supplier order for the supplier: one row for each line that has a code (`AAMS`, the code of the line; `Quantita`, the quantity in the unit of load), the legacy file. The lines without a code are not in it and are listed in the answer. The first export
   * marks the order as `downloaded` (later exports change nothing).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param id The order.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `NOT_FOUND` (not a document of this group in the perimeter of the caller); `CONFLICT` (`type`/`notAllowed` for a document that is not a supplier order); `VALIDATION_ERROR` (`lines` or `lines.N.code` `required`: no line has a code, nothing is exported or marked); `PRECONDITION_FAILED` when the order changed while the file was made.
   */
  logistaExport(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, client: ClientContext): Promise<LogistaFile>;
  /**
   * Loads the goods of a supplier order into the warehouse of the group: the lines move the stock (`stock.reconcileOrigin`, origin the order) in the unit of load the order carries, and the order is marked `movementCreated`, in one transaction. The warehouse is the one chosen in the
   * body, else the one of the order while it is still a warehouse of its point of sale, else the one of the cash desks of its point of sale; the rule is the one of the body, else the one of the order, else the default load rule for suppliers.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param id The order.
   * @param body The validated body.
   * @param expected The version of `If-Match`.
   * @param client The client of the request.
   * @returns The order as the detail shows it, with its tag.
   * @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED`; `FEATURE_DISABLED` when the group has no warehouse module; `CONFLICT` (`type`/`notAllowed`, `placeId`/`missing`, `movementCreated`/`loaded` when the goods were loaded already); `VALIDATION_ERROR` (`storageId` or `warehouseRuleId`
   * `incorrect` (not a warehouse of the point of sale, not a load rule) or `required` (none to use), `lines` `required` (no product line) or `incorrect` (no line moved the stock)); `SERVICE_UNAVAILABLE` when the index of the warehouse is not available.
   */
  stockLoad(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, body: StockLoadBody, expected: string, client: ClientContext): Promise<VersionedDocument>;
}

/** Collaborators of {@link createDocumentsOrderService}. */
export interface DocumentsOrderDeps {
  readonly databases: Databases;
  /** Reads a document with the version of its detail. */
  readonly reader: Pick<DocumentsService, 'versioned'>;
  /** The reads of the products (their conversion ratio) and of the warehouses of a point of sale. */
  readonly source: Pick<DocumentsSourceRepository, 'findProducts' | 'findStorages' | 'findContact'>;
  /** The stock service that holds no transaction: its index and the setup of the group. */
  readonly stock: Pick<StockService, 'ensureIndex' | 'setup'>;
  /** Builds the stock service joined to a transaction (`nested`). */
  readonly stockOver: (databases: Databases) => StockService;
  /**
   * The guard of the indexes of the `warehouse` collection: asked for, **never waited for and never inside a transaction**, before an operation that may read the movements the legacy wrote for a document (the partial indexes on `saleId` and `documentId`).
   * The read goes on with the plan it has until they are built.
   */
  readonly warehouseIndexes: Pick<WarehouseIndexGuard, 'ensure'>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Builds the repository over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => DocumentsWriteRepository;
}

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });
const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });

/** The guard of a document as it was read. */
const guardOf = (document: Document): DocumentGuard => ({ updateDate: document['updateDate'], revision: (document['floodCloud'] as Document | undefined)?.['revision'] });

/** The load rules of the group: the ones that put goods in (`L` with the sign `+`). */
const loadRulesOf = (rules: readonly Readonly<Record<string, unknown>>[]): readonly Readonly<Record<string, unknown>>[] => rules.filter((rule) => rule['type'] === 'L' && rule['quantity'] === '+' && typeof rule['id'] === 'string');

/**
 * The rule the goods are loaded with when the body names none: the one the order was written with if it is still a load rule, else, as the legacy screen chose it, the default rule for suppliers, then any rule for suppliers, then the default load rule, then the first load rule.
 *
 * @returns The id of the rule; `null` when the group has no load rule.
 */
function defaultRuleOf(rules: readonly Readonly<Record<string, unknown>>[], stored: unknown): string | null {
  const loads = loadRulesOf(rules);
  const own = loads.find((rule) => rule['id'] === stored);
  const suppliers = loads.filter((rule) => rule['counterpart'] === 'suppliers');
  const chosen = own ?? suppliers.find((rule) => rule['default'] === true) ?? suppliers[0] ?? loads.find((rule) => rule['default'] === true) ?? loads[0];
  return chosen === undefined ? null : (chosen['id'] as string);
}

/**
 * Builds the service of the actions of a supplier order.
 *
 * @param deps The collaborators.
 */
export function createDocumentsOrderService(deps: DocumentsOrderDeps): DocumentsOrderService {
  const { databases, reader, source, activityLog, logger } = deps;
  const repositoryOver = deps.repositoryOver ?? createDocumentsWriteRepository;
  const nowDate = (): Date => new Date(deps.now());

  /** The order in the perimeter of the caller; any other type of document is `409`. */
  const orderOf = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<VersionedDocument> => {
    const found = await reader.versioned(principal, access, id);
    if (found.document['type'] !== 'order') {
      throw conflict('type', 'notAllowed');
    }
    return found;
  };

  const operationOf = (principal: AuthPrincipal, kind: DocumentOperation['kind'], at: Date): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: principal.userId } });

  /** Records what was done in the activity log: ids, the type, the number as printed and counts, never a value. A failure is logged, never raised: the order is written already. */
  const record = async (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, document: Document, extra: Readonly<Record<string, string | number>>): Promise<void> => {
    try {
      const company = (document['company'] ?? {}) as Document;
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'document', id: (document['_id'] as ObjectId).toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { documentType: textOrNull(document['type']), number: displayNumber(document['number'], document['prefixSuffix'], company['invoicesPS']), ...extra },
      });
    } catch (error) {
      logger.error('recording the activity of a document failed', { error });
    }
  };

  return {
    logistaExport: async (principal, access, id, client) => {
      const { document: stored } = await orderOf(principal, access, id);
      const wanted = productsNeedingRatio(stored);
      const products = wanted.length === 0 ? [] : await source.findProducts(principal, access, wanted);
      const { rows, skipped } = logistaLinesOf(stored, new Map(products.map((product) => [product.id.toHexString(), product.conversionRatio])));
      if (rows.length === 0) {
        throw invalid(skipped.length === 0 ? [{ field: 'lines', issue: 'required' }] : skipped.slice(0, MAX_LISTED).map((position) => ({ field: `lines.${String(position - 1)}.code`, issue: 'required' })));
      }
      const parts: Buffer[] = [];
      for await (const part of xlsxChunks([{ name: LOGISTA_SHEET, columns: LOGISTA_COLUMNS, rows: rows.map((row) => [row.code, row.quantity]) }])) {
        parts.push(part);
      }
      // The first export marks the order; the mark is written only if the order is still the one the file was made from.
      if (stored['downloaded'] !== true) {
        const at = nowDate();
        const marked = await repositoryOver(databases).update(principal, access, id, guardOf(stored), {
          downloaded: true,
          updateDate: at,
          floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'logistaExport', at), [], undefined),
        });
        if (!marked) {
          throw new AppError('PRECONDITION_FAILED');
        }
      }
      await record(principal, access, client, 'document.logistaExported', stored, { lines: rows.length, skipped: skipped.length });
      const number: unknown = stored['number'];
      return { file: Buffer.concat(parts), fileName: typeof number === 'number' && Number.isSafeInteger(number) && number > 0 ? `order_${String(number)}.xlsx` : 'order.xlsx', skipped, etag: (await reader.versioned(principal, access, id)).etag };
    },

    stockLoad: async (principal, access, id, body, expected, client) => {
      const found = await orderOf(principal, access, id);
      if (found.etag !== `W/"${expected}"`) {
        throw new AppError('PRECONDITION_FAILED');
      }
      const stored = found.document;
      if (stored['movementCreated'] === true) {
        throw conflict('movementCreated', 'loaded');
      }
      // The load reads the movements of the order by `documentId`: the indexes of the warehouse are asked for here, outside the transaction, and not waited for.
      void deps.warehouseIndexes.ensure(principal, access);
      await deps.stock.ensureIndex(principal, access);
      const setup = await deps.stock.setup(principal, access);
      if (!setup.enabled) {
        throw new AppError('FEATURE_DISABLED');
      }
      const companyId = idObjectOf(stored['companyId']);
      const placeId = idObjectOf(stored['placeId']);
      if (companyId === null || placeId === null) {
        throw conflict(companyId === null ? 'companyId' : 'placeId', 'missing');
      }
      const tracking = new Map<number, LineTracking>((body.lines ?? []).map((line) => [line.index, line]));
      const entries = orderStockLines(stored, tracking);
      if (entries.length === 0) {
        throw invalid([{ field: 'lines', issue: 'required' }]);
      }
      const lines = entries.map((entry) => entry.line);
      // The lots and the serial numbers (step LT3): a line the body names that is not a product line of the order is incorrect; the tracked lines are judged as for a manual load.
      const named = (body.lines ?? []).flatMap((line, position) => (entries.some((entry) => entry.index === line.index) ? [] : [{ field: `lines.${String(position)}.index`, issue: 'incorrect' }]));
      if (named.length > 0) {
        throw invalid(named);
      }
      if (setup.stockTracking === true || tracking.size > 0) {
        const products = new Map((await source.findProducts(principal, access, [...new Map(lines.map((line) => [line.productId, ObjectId.createFromHexString(line.productId)])).values()])).map((product) => [product.id.toHexString(), product]));
        const problems = trackingProblems(
          entries.map(({ index, line }) => ({ productId: ObjectId.createFromHexString(line.productId), prefix: `lines.${String(index)}.`, side: 'load' as const, quantity: line.quantity, loadQuantity: loadQuantityOf(products.get(line.productId), line.quantity, line.unit), tracking: tracking.get(index) })),
          products,
          setup.stockTracking === true,
        );
        if (problems.length > 0) {
          throw invalid(problems);
        }
      }
      const storages = await source.findStorages(principal, access, placeId);
      if (body.storageId !== undefined && !storages.all.some((storage) => storage.equals(body.storageId!))) {
        throw invalid([{ field: 'storageId', issue: 'incorrect' }]);
      }
      // The warehouse the order keeps is used only while it is still one of its point of sale (a legacy order, or a warehouse removed since): the goods never go to a warehouse the place does not have.
      const own = idObjectOf(stored['storageId']);
      const storageId = body.storageId ?? (own !== null && storages.all.some((storage) => storage.equals(own)) ? own : null) ?? storages.cash;
      if (storageId === null) {
        throw invalid([{ field: 'storageId', issue: 'required' }]);
      }
      if (body.warehouseRuleId !== undefined && !loadRulesOf(setup.rules).some((rule) => rule['id'] === body.warehouseRuleId)) {
        throw invalid([{ field: 'warehouseRuleId', issue: 'incorrect' }]);
      }
      const ruleId = body.warehouseRuleId ?? defaultRuleOf(setup.rules, (stored['floodCloud'] as Document | undefined)?.['warehouseRuleId']);
      if (ruleId === null) {
        throw invalid([{ field: 'warehouseRuleId', issue: 'required' }]);
      }
      const company = (stored['company'] ?? {}) as Document;
      const printed = displayNumber(stored['number'], stored['prefixSuffix'], company['invoicesPS']) ?? '';
      // The supplier of the order, only if it is still a contact of the group.
      const linked = idObjectOf((stored['counterpart'] as Document | undefined)?.['_id']);
      const supplierId = linked !== null && (await source.findContact(principal, access, linked)) !== null ? linked : null;
      const date = nowDate();
      const target: StockTarget = {
        companyId,
        placeId,
        date,
        unload: [],
        load: lines,
        storageId,
        ruleId,
        strict: true,
        ...(supplierId === null ? {} : { supplierId }),
        reference: { type: 'order', date: stored['date'] instanceof Date ? stored['date'] : date, number: printed },
      };
      const movements = await inGroupTransaction(principal, access, databases, async (session) => {
        const dbs = sessionDatabases(databases, session, access.groupId);
        const stock = deps.stockOver(dbs);
        // A movement of the warehouse with the id of the order (a load made earlier, or the legacy one) is a load already.
        if (await stock.hasDocumentMovements(principal, access, id)) {
          throw conflict('movementCreated', 'loaded');
        }
        const outcome = await refusing(() => stock.reconcileOrigin(principal, access, { kind: 'document', id }, target, { userId: principal.userId }), (productId) => `lines.${String(entries.find((entry) => entry.line.productId === productId)!.index)}.`);
        if (outcome.movementIds.length === 0) {
          throw invalid([{ field: 'lines', issue: 'incorrect' }]);
        }
        const set: Document = {
          movementCreated: true,
          updateDate: date,
          floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'stockLoad', date), anomaliesOf('stockLoad', date, 'stock', outcome.anomalies), ruleId),
        };
        if (!(await repositoryOver(dbs).update(principal, access, id, guardOf(stored), set))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return outcome.movementIds.length;
      });
      await record(principal, access, client, 'document.stockLoaded', stored, { movements, lines: lines.length });
      return reader.versioned(principal, access, id);
    },
  };
}
