import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import { bulkEach } from '../../shared/bulk/bulk.ts';
import type { BulkResults } from '../../shared/bulk/bulk.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { versionOfContentTag } from '../../shared/http/if-match.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { NumberingService } from '../document-numbering/numbering.service.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import { idOf } from '../sales/sales.mapper.ts';
import { textOrNull } from '../sales/sales.document.ts';
import type { StockService } from '../stock/stock.service.ts';
import { refusing } from '../warehouse/warehouse.tracking.ts';
import { linePrefixOf } from './documents.tracking.ts';
import type { WarehouseIndexGuard } from '../warehouse/warehouse.indexes.ts';
import type { DocumentGuard, DocumentsWriteRepository } from './documents.write.repository.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentsInvoiceService } from './documents.invoice.service.ts';
import type { DocumentsCreditService } from './documents.credit.service.ts';
import type { DocumentsSendService } from './documents.send.service.ts';
import { wholeNumberOf } from './documents.send.rules.ts';
import type { DocumentPreparer, PreparedDocument } from './documents.prepare.ts';
import type { DocumentsService, VersionedDocument } from './documents.service.ts';
import { SOURCE_FIELDS } from './documents.sources.service.ts';
import type { DocumentsSources, InvoiceSources } from './documents.sources.service.ts';
import { FIRST_ORDER_STATUS, anomaliesOf, changedFieldsOf, documentFields, floodCloudOf, movesStock, stockTargetOf } from './documents.write.build.ts';
import type { DocumentAnomaly, DocumentOperation } from './documents.write.build.ts';
import { CREDIT_NOTE_DOCUMENT_TYPE, INVOICE_DOCUMENT_TYPE, MANUAL_DOCUMENT_TYPES } from './documents.write.schemas.ts';
import type { DocumentBody, UpdateDocumentBody } from './documents.write.schemas.ts';

/**
 * The writes of the documents that are not fiscal (`doc/Tasks.md` step DOC3b): the creation, the replacement and the deletion of delivery notes, estimates, pro forma invoices, customer orders and supplier orders, and the reset of the "invoiced" state of a delivery
 * note. The document is the one of the legacy `documents` (it keeps reading it); what this backend adds is in `floodCloud`. Every write is one transaction on the cluster of the group: the number, the document and the warehouse are written together or not at all, and a
 * document is changed or deleted only if it is still the one the client read (`If-Match`), else `412`.
 *
 * @module
 */

/** A document as the detail shows it, with its tag, and whether the request made it (`false` for a retry of an invoice that was already made: the same document is given back). */
export interface CreatedDocument extends VersionedDocument {
  readonly created: boolean;
}

/** The business rules of the documents written by hand. */
export interface DocumentsWriteService {
  /**
   * Creates a document: the body is judged and calculated by the engine, the number is reserved in the series of the type (the sectional of the body, else the one of the point of sale), the document is inserted in the legacy shape and, for a delivery note in a group with
   * the warehouse module, the stock is unloaded, all in one transaction. The user of the document is the authenticated user.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @param key The `Idempotency-Key` of the request: the invoice (step DOC4a) makes a sale, whose key is derived from it, so a retry never makes a second invoice.
   * @returns The document as the detail shows it, with its tag.
   * @throws {AppError} `VALIDATION_ERROR` (`422`) as {@link DocumentPreparer.prepare}, and for the anomalies of the electronic invoice of an invoice that goes to the send queue; `FORBIDDEN` for an invoice without `sales:write`; `SERVICE_UNAVAILABLE` when the indexes of the
   * numbering or of the warehouse are not available.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: DocumentBody, client: ClientContext, key: string): Promise<CreatedDocument>;
  /**
   * Replaces the fields a user can change, calculating everything again. An invoice that was refused or never went out is changed and sent again by the road of the sale ({@link DocumentsSendService.revise}); a credit note that was refused or never went out is changed and sent again by its own service ({@link DocumentsCreditService.revise}). The type and the company never change (`422 immutable`). The number changes only when the body carries one, or when the sectional or the fiscal year changes (the number the document has is then
   * checked in the new series): it must be free in the same company, type, sectional and year (`409`), and it is claimed on the counter of the series in the same transaction (the counter is written, never moved), so a concurrent creation or change in the
   * series cannot give the same number. The warehouse is reconciled with the new lines.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param id The document.
   * @param body The validated body.
   * @param expected The version of `If-Match`.
   * @param client The client of the request.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the indexes of the numbering or of the warehouse are not available; `NOT_FOUND` (not a document of this group in the perimeter of the caller); `PRECONDITION_FAILED` when the document is not the one of `expected` or changed while it was written; `VALIDATION_ERROR` (`type`/`companyId` `immutable`, `number` `required` when
   * the document has no number to carry to a new series, and the problems of the body); `CONFLICT` (`status`/`invoiced` for a delivery note, an estimate or a pro forma invoice that is invoiced, `number`/`numberTaken`).
   */
  replace(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, body: UpdateDocumentBody, expected: string, client: ClientContext): Promise<VersionedDocument>;
  /**
   * Deletes for good a document that is not fiscal, reversing everything it did to the warehouse in the same transaction (for a delivery note of the legacy, also the unload the legacy wrote for it).
   *
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `CONFLICT` (`type`/`fiscal` for a fiscal document that cannot be changed, `status`/`invoiced` for a delivery note, an estimate or a pro forma invoice that is invoiced, `movementCreated`/`loaded` for a supplier order whose goods were loaded into the warehouse).
   */
  remove(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<void>;
  /**
   * Deletes several documents that are not fiscal, each exactly as {@link DocumentsWriteService.remove} does (perimeter, type, "invoiced" state, loaded supplier orders, reversal of the warehouse, activity entry), with the version read just now instead of an
   * `If-Match` (the deletion still checks it atomically). A refusal skips the item and never aborts the others; invoices, credit notes, passive invoices and every other fiscal or sent document are never deleted.
   *
   * @param ids 1 to 50 documents (`MAX_DELETE_MANY`); repeated ids are processed once.
   * @returns One result per distinct id, in order: `deleted`, or `skipped` with an issue ({@link DocumentDeleteIssue}).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the indexes of the warehouse are not available (a fault, not a refusal of one item).
   */
  removeMany(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[], client: ClientContext): Promise<BulkResults<'deleted', DocumentDeleteIssue>>;
  /**
   * Takes a delivery note, an estimate or a pro forma invoice back from "invoiced" (`status` becomes `null`, as the legacy does; an estimate or a pro forma invoice also forgets the invoice it was converted into, `toDocumentId`) so it can be changed, deleted or invoiced again. The operation is kept in the document (`floodCloud.operations`) and in the activity log.
   *
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `CONFLICT` (`type`/`notAllowed` for any type but the delivery note, the estimate and the pro forma invoice, `status`/`notInvoiced`).
   */
  resetInvoicing(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<VersionedDocument>;
}

/** Collaborators of {@link createDocumentsWriteService}. */
export interface DocumentsWriteDeps {
  readonly databases: Databases;
  /** Judges a body and calculates it. */
  readonly preparer: DocumentPreparer;
  /** Reads a document with the version of its detail. */
  readonly reader: Pick<DocumentsService, 'versioned'>;
  /** The numbering that holds no transaction: the indexes are asked for before one opens. */
  readonly numbering: Pick<NumberingService, 'ensureIndexes' | 'dateOf'>;
  /** Builds the numbering joined to a transaction (`nested`). */
  readonly numberingOver: (databases: Databases) => NumberingService;
  /** The creation of an invoice: its sale and its document, by the road of the invoice of a sale. */
  readonly invoices: Pick<DocumentsInvoiceService, 'create'>;
  /** The credit notes (step DOC5): the creation of one and the change of one that was refused or never went out. */
  readonly credit: Pick<DocumentsCreditService, 'create' | 'revise'>;
  /** The change of an invoice (step DOC4c): its sale, its document and its send queue. */
  readonly send: Pick<DocumentsSendService, 'revise'>;
  /** The reader of what an invoice is made from (an estimate or a pro forma invoice, delivery notes, sales). */
  readonly sources: Pick<DocumentsSources, 'resolve'>;
  /** The stock service that holds no transaction, to ask for its index before one opens. */
  readonly stock: Pick<StockService, 'ensureIndex'>;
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
  readonly newId?: () => ObjectId;
  /** Builds the repository over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => DocumentsWriteRepository;
}

/** What a transaction works with: the repository and the services joined to it. */
interface Tx {
  readonly repo: DocumentsWriteRepository;
  readonly numbering: NumberingService;
  readonly stock: StockService;
}

/** What the activity log says of the sources of an invoice: the kind (the name of the field of the request), how many, and the one source when it is one (an id: never a number or a name). */
const sourcesOf = (sources: InvoiceSources): Readonly<Record<string, string | number>> => ({
  sourceType: SOURCE_FIELDS[sources.kind],
  sourceCount: sources.documents.length,
  ...(sources.documents.length === 1 ? { sourceId: (sources.documents[0]!['_id'] as ObjectId).toHexString() } : {}),
});

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });
/** A document that is not written by hand is not changed here: a fiscal one by its own road, a passive invoice (step DOC6) by `/documents/passive/{documentId}`. */
const notByHand = (type: unknown): AppError => conflict('type', type === 'passive-invoice' ? 'passive' : 'fiscal');

/** Why a document of the bulk deletion was skipped. */
export type DocumentDeleteIssue = 'notFound' | 'forbidden' | 'fiscal' | 'passive' | 'invoiced' | 'loaded' | 'conflict';

/**
 * The reason an error of the single deletion means that a document is skipped, or `null` for a fault.
 *
 * @param error What the single deletion threw.
 */
export function deleteIssueOf(error: unknown): DocumentDeleteIssue | null {
  if (!(error instanceof AppError)) {
    return null;
  }
  switch (error.code) {
    case 'NOT_FOUND':
      return 'notFound';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'PRECONDITION_FAILED':
      return 'conflict';
    case 'CONFLICT': {
      const { field, issue } = error.details?.[0] ?? {};
      return field === 'type' && issue === 'fiscal' ? 'fiscal' : field === 'type' && issue === 'passive' ? 'passive' : field === 'status' ? 'invoiced' : field === 'movementCreated' ? 'loaded' : null;
    }
    default:
      return null;
  }
}

const immutable = (field: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue: 'immutable' }] });

/** The types of document an invoice gathers or converts, and that are marked as invoiced when it does (the reset of that state is for them). */
const INVOICEABLE_TYPES: readonly string[] = ['delivery', 'estimate', 'proforma'];

/** The guard of a document as it was read. */
const guardOf = (document: Document): DocumentGuard => ({ updateDate: document['updateDate'], revision: (document['floodCloud'] as Document | undefined)?.['revision'] });

/** The anomaly of a delivery note of the legacy whose unload is adopted: the legacy wrote its quantities without the conversion to the unit of load, so the state is approximated as for the sales of the legacy. */
const legacyStockAnomaly = (baseline: readonly unknown[]): { readonly code: string }[] => (baseline.length === 0 ? [] : [{ code: 'legacyStateApproximated' }]);

/**
 * Builds the service of the writes of the documents written by hand.
 *
 * @param deps The collaborators.
 */
export function createDocumentsWriteService(deps: DocumentsWriteDeps): DocumentsWriteService {
  const { databases, preparer, reader, numbering, activityLog, logger } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const repositoryOver = deps.repositoryOver ?? createDocumentsWriteRepository;
  const nowDate = (): Date => new Date(deps.now());

  /** Runs `work` in a transaction on the cluster of the group, over the repository and the services joined to it (the driver may repeat `work`: it keeps nothing between attempts but its result). */
  const run = <T>(principal: AuthPrincipal, access: GroupAccess, work: (tx: Tx) => Promise<T>): Promise<T> =>
    inGroupTransaction(principal, access, databases, (session) => {
      const dbs = sessionDatabases(databases, session, access.groupId);
      return work({ repo: repositoryOver(dbs), numbering: deps.numberingOver(dbs), stock: deps.stockOver(dbs) });
    });

  /**
   * Before the change or the deletion of a document, which read the movements of the warehouse by `documentId` (the ones the legacy wrote for a delivery note, the load of a supplier order): asks for the indexes of the warehouse, outside any transaction and
   * without waiting for them (the promise never rejects; the composition tracks it and waits for it at shutdown).
   */
  const prepareLegacyReads = (principal: AuthPrincipal, access: GroupAccess): void => {
    void deps.warehouseIndexes.ensure(principal, access);
  };

  /** The index of the origins of the warehouse, outside any transaction (the stock service joined to a transaction refuses to write without it). */
  const prepareStock = (principal: AuthPrincipal, access: GroupAccess): Promise<void> => deps.stock.ensureIndex(principal, access);

  /** The indexes a creation or a replacement needs, outside any transaction: the unique counters of the numbering (no number is given without them) and the origins of the warehouse. */
  const prepareCreation = async (principal: AuthPrincipal, access: GroupAccess): Promise<void> => {
    try {
      await numbering.ensureIndexes(principal, access);
    } catch (error) {
      logger.error('the indexes of the numbering of the documents are not available', { error });
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    await prepareStock(principal, access);
  };

  /** The warehouse rule the movements of a document are written with, `undefined` for a document that does not name one (the container keeps what it has). */
  const ruleOf = (prepared: PreparedDocument): string | null | undefined => (prepared.warehouse === null ? undefined : prepared.warehouse.ruleId);

  /** The document of an operation: found in the perimeter of the caller and, when the version is not the one the client read, refused. */
  const current = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string): Promise<VersionedDocument> => {
    const found = await reader.versioned(principal, access, id);
    if (found.etag !== `W/"${expected}"`) {
      throw new AppError('PRECONDITION_FAILED');
    }
    return found;
  };

  /** A delivery note, an estimate or a pro forma invoice that is invoiced is not changed or deleted until the reset. */
  const assertNotInvoiced = (document: Document): void => {
    if (INVOICEABLE_TYPES.includes(document['type'] as string) && document['status'] === 'invoiced') {
      throw conflict('status', 'invoiced');
    }
  };

  const operationOf = (principal: AuthPrincipal, kind: DocumentOperation['kind'], at: Date): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: principal.userId } });

  /** Records what was done in the activity log: only ids, the type, the number as printed and the names of the fields that changed, never a value. A failure is logged, never raised: the document is written already. */
  const record = async (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, document: Document, extra: Readonly<Record<string, string | number>> = {}): Promise<void> => {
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

  /** A supplier order whose goods were loaded (the flag, or a movement of the warehouse with its id) is not changed: the goods are in stock already. */
  const assertNotLoaded = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, stored: Document): Promise<void> => {
    if (stored['movementCreated'] === true || (await deps.stockOver(databases).hasDocumentMovements(principal, access, id))) {
      throw conflict('movementCreated', 'loaded');
    }
  };

  const service: DocumentsWriteService = {
    create: async (principal, access, body, client, key) => {
      if (body.type === CREDIT_NOTE_DOCUMENT_TYPE) {
        // The credit note is a document only (never a sale): its own service numbers it, checks the electronic invoice, loads the goods back and tells the invoice it corrects.
        const made = await deps.credit.create(principal, access, body, key, client);
        return { ...(await reader.versioned(principal, access, made.id)), created: made.created };
      }
      const sources = await deps.sources.resolve(principal, access, body);
      const prepared = await preparer.prepare(principal, access, body, sources);
      if (body.type === INVOICE_DOCUMENT_TYPE) {
        // The invoice is a sale and a document: the road of the sale numbers it, writes it, queues it and moves the warehouse in one transaction; what it gathers (an estimate, delivery notes, sales) is marked in that same transaction.
        const made = await deps.invoices.create(principal, access, body, prepared, key, client, sources);
        const written = await reader.versioned(principal, access, made.id);
        if (made.created) {
          await record(principal, access, client, 'document.created', written.document, sources === null ? {} : sourcesOf(sources));
        }
        return { ...written, created: made.created };
      }
      await prepareCreation(principal, access);
      const id = newId();
      const at = nowDate();
      const document = await run(principal, access, async (tx) => {
        const reservation = await tx.numbering.reserveNumber(principal, access, { companyId: body.companyId, placeId: body.placeId, series: body.type, date: body.date, ...(body.prefixSuffix === undefined ? {} : { prefixSuffix: body.prefixSuffix }) });
        // Read after the reservation, in the same transaction: the counter it wrote is the lock of the series, so the last document read here is the last one of the series.
        const progressive = await tx.numbering.nextSeriesProgressive(principal, access, { companyId: body.companyId, placeId: body.placeId, series: body.type, date: body.date, prefixSuffix: reservation.prefixSuffix });
        const printed = displayNumber(reservation.number, reservation.prefixSuffix, prepared.company['invoicesPS'])!;
        const found = anomaliesOf('create', at, 'numbering', reservation.anomalies);
        if (movesStock(body, prepared)) {
          const outcome = await refusing(() => tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, stockTargetOf(body, prepared, printed), { userId: principal.userId }), linePrefixOf(prepared));
          found.push(...anomaliesOf('create', at, 'stock', outcome.anomalies));
        }
        const stored: Document = {
          _id: id,
          userId: principal.userId,
          type: body.type,
          companyId: body.companyId,
          number: reservation.number,
          prefixSuffix: reservation.prefixSuffix,
          ...documentFields(body, prepared, body.orderStatus ?? FIRST_ORDER_STATUS),
          ...(body.type === 'customer-order' ? {} : { status: null }),
          // The two fields the legacy reads with no guard when it creates the next document of the series (`fattura_elettronica.progressivo_invio`, the one of the last document plus one) and prints (`totalLastPrices`, `0` unless a client sent one).
          totalLastPrices: 0,
          fattura_elettronica: { tipo: '', progressivo_invio: progressive },
          insertDate: at,
          updateDate: at,
          floodCloud: floodCloudOf(undefined, operationOf(principal, 'create', at), found, ruleOf(prepared)),
        };
        await tx.repo.insert(principal, access, stored);
        return stored;
      });
      await record(principal, access, client, 'document.created', document);
      return { ...(await reader.versioned(principal, access, id)), created: true };
    },

    replace: async (principal, access, id, body, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      // The invoice and the credit note are changed only when they were refused or never went out (steps DOC4c and DOC5).
      const invoice = stored['type'] === INVOICE_DOCUMENT_TYPE;
      const credit = stored['type'] === CREDIT_NOTE_DOCUMENT_TYPE;
      if (!invoice && !credit && !(MANUAL_DOCUMENT_TYPES as readonly unknown[]).includes(stored['type'])) {
        throw notByHand(stored['type']);
      }
      if (body.type !== stored['type']) {
        throw immutable('type');
      }
      if (idOf(stored['companyId']) !== body.companyId.toHexString()) {
        throw immutable('companyId');
      }
      if (invoice || credit) {
        await (invoice ? deps.send : deps.credit).revise(principal, access, stored, body, client);
        return reader.versioned(principal, access, id);
      }
      assertNotInvoiced(stored);
      prepareLegacyReads(principal, access);
      if (stored['type'] === 'order') {
        await assertNotLoaded(principal, access, id, stored);
      }
      const prepared = await preparer.prepare(principal, access, body);
      // The unique index of the counters too: a number chosen by hand is claimed on the counter of its series.
      await prepareCreation(principal, access);

      // The number: kept unless the body gives one, or the sectional or the fiscal year changes (the number is then looked for in the new series, as a number somebody chose).
      const storedNumber = wholeNumberOf(stored['number']);
      const storedSectional = textOrNull(stored['prefixSuffix']) ?? '';
      const sectional = body.prefixSuffix ?? storedSectional;
      const storedDate = stored['date'];
      const storedYear = storedDate instanceof Date ? (await numbering.dateOf(principal, access, { companyId: body.companyId, placeId: body.placeId, date: storedDate })).year : null;
      const number = body.number ?? storedNumber;
      const moved = sectional !== storedSectional || prepared.moment.year !== storedYear;
      if (number === null && (moved || body.number !== undefined)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'number', issue: 'required' }] });
      }
      const at = nowDate();
      const { saved, changed } = await run(principal, access, async (tx) => {
        // A number that is new to the series is claimed: free, and locked on the counter of the series until the transaction ends (a concurrent creation or claim in the series conflicts and runs again, then sees it taken).
        if (number !== null && (moved || number !== storedNumber) && !(await tx.numbering.claimNumber(principal, access, { companyId: body.companyId, placeId: body.placeId, series: body.type, date: body.date, prefixSuffix: sectional, number, excludeId: id }))) {
          throw conflict('number', 'numberTaken');
        }
        const found: DocumentAnomaly[] = [];
        if (movesStock(body, prepared)) {
          // What the legacy unloaded for a delivery note it saved counts as already moved: only the difference is written.
          const baseline = await tx.stock.legacyDocumentBaseline(principal, access, id);
          const outcome = await refusing(() => tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, stockTargetOf(body, prepared, displayNumber(number, sectional, prepared.company['invoicesPS'])!), { userId: principal.userId }, baseline), linePrefixOf(prepared));
          found.push(...anomaliesOf('update', at, 'stock', [...legacyStockAnomaly(baseline), ...outcome.anomalies]));
        }
        const content: Document = { ...documentFields(body, prepared, body.orderStatus), ...(number === null ? {} : { number }), ...(moved ? { prefixSuffix: sectional } : {}) };
        // A document written before these fields were always there gets the one that is not a counter; the stored `fattura_elettronica` is never rewritten.
        const set: Document = { ...content, ...(typeof stored['totalLastPrices'] === 'number' ? {} : { totalLastPrices: 0 }), updateDate: at, floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'update', at), found, ruleOf(prepared)) };
        if (!(await tx.repo.update(principal, access, id, guardOf(stored), set))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return { saved: { ...stored, ...set }, changed: changedFieldsOf(stored, content) };
      });
      await record(principal, access, client, 'document.updated', saved, { fields: changed.join(',') });
      return reader.versioned(principal, access, id);
    },

    remove: async (principal, access, id, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      if (!(MANUAL_DOCUMENT_TYPES as readonly unknown[]).includes(stored['type'])) {
        throw notByHand(stored['type']);
      }
      assertNotInvoiced(stored);
      prepareLegacyReads(principal, access);
      await prepareStock(principal, access);
      await run(principal, access, async (tx) => {
        // A supplier order whose goods were loaded (the flag of the legacy, or a movement of the warehouse with its id) is not deleted: the goods stay in stock, and the loading is undone from the warehouse.
        if (stored['type'] === 'order' && (stored['movementCreated'] === true || (await tx.stock.hasDocumentMovements(principal, access, id)))) {
          throw conflict('movementCreated', 'loaded');
        }
        // The reversal is made whether the module is on or not: what the document moved is given back, and for a delivery note also what the legacy unloaded when it saved it.
        const baseline = stored['type'] === 'delivery' ? await tx.stock.legacyDocumentBaseline(principal, access, id) : [];
        await tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, null, { userId: principal.userId }, baseline);
        if (!(await tx.repo.remove(principal, access, id, guardOf(stored)))) {
          throw new AppError('PRECONDITION_FAILED');
        }
      });
      await record(principal, access, client, 'document.deleted', stored);
    },

    removeMany: (principal, access, ids, client) =>
      bulkEach(
        ids,
        'deleted',
        async (id) => {
          const found = await reader.versioned(principal, access, id);
          await service.remove(principal, access, id, versionOfContentTag(found.etag), client);
        },
        deleteIssueOf,
      ),

    resetInvoicing: async (principal, access, id, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      if (!INVOICEABLE_TYPES.includes(stored['type'] as string)) {
        throw conflict('type', 'notAllowed');
      }
      if (stored['status'] !== 'invoiced') {
        throw conflict('status', 'notInvoiced');
      }
      const at = nowDate();
      await run(principal, access, async (tx) => {
        // An estimate or a pro forma invoice also forgets the invoice it was converted into (`toDocumentId`), so it can be invoiced again.
        if (!(await tx.repo.update(principal, access, id, guardOf(stored), { status: null, ...(stored['type'] === 'delivery' ? {} : { toDocumentId: null }), updateDate: at, floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'invoicingReset', at), [], undefined) }))) {
          throw new AppError('PRECONDITION_FAILED');
        }
      });
      await record(principal, access, client, 'document.invoicingReset', stored);
      return reader.versioned(principal, access, id);
    },
  };
  return service;
}
