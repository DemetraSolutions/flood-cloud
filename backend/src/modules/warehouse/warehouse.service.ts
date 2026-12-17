import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import { bulkEach } from '../../shared/bulk/bulk.ts';
import type { BulkResults } from '../../shared/bulk/bulk.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { etagOf } from '../../shared/http/etag.ts';
import { versionOfContentTag } from '../../shared/http/if-match.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { stockActorOf } from './warehouse.caller.ts';
import type { WarehouseCaller } from './warehouse.caller.ts';
import { actorOfCaller, operatorMetadata } from '../product-catalog/caller.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import { orderedParams, readOrdered } from '../../shared/http/ordered-list.ts';
import type { StockService, StockTarget } from '../stock/stock.service.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { costsOf } from './warehouse.costs.ts';
import { movementsFilter, movementsPerimeter } from './warehouse.filters.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';
import { recordDetailsOf, stockLinesOf } from './warehouse.lines.ts';
import { refusing, trackedProblems } from './warehouse.tracking.ts';
import { SOFT_ANOMALIES } from '../stock/stock.resolve.ts';
import { movementDetail, movementRow } from './warehouse.mapper.ts';
import type { MovementDetail, MovementRow } from './warehouse.mapper.ts';
import { createWarehouseOperations, movementTypesOf } from './warehouse.operations.ts';
import type { OperationKind, WarehouseOperations } from './warehouse.operations.ts';
import { MAX_OPERATION_MOVEMENTS } from './warehouse.repository.ts';
import type { OperationMovement, WarehouseRepository } from './warehouse.repository.ts';
import { MOVEMENTS_INDEXED_SORT, MOVEMENTS_LIST } from './warehouse.list.ts';
import { ROW_PROJECTION } from './warehouse.repository.ts';
import { WAREHOUSE_DEFAULT_LIMIT } from './warehouse.schemas.ts';
import type { ManualMovementBody, MovementsQuery, StorageRef } from './warehouse.schemas.ts';

/** Version written in the `floodCloud` container of the movements this module writes. */
const FLOOD_CLOUD_VERSION = 1;

/** The sign the stock must have for each manual type of movement (a load adds, an unload takes out). */
const RULE_SIGNS = Object.freeze({ L: '+', D: '-' } as const);

/** One page of movements. */
export interface MovementsPage {
  readonly items: MovementRow[];
  readonly page: PageInfo;
}

/** A movement with the tag a later write (`If-Match`) must carry. */
export interface VersionedMovement {
  readonly detail: MovementDetail;
  readonly etag: string;
}

/** A cancelled movement and the id of the movement that reversed it. */
export interface CancelledMovement extends VersionedMovement {
  /** The reversal of the movement that was asked for. */
  readonly reversalId: string;
  /** The reversals of every movement of the operation, in the order they were written (one for a movement of no operation). */
  readonly reversalIds: string[];
}

/** The business rules of the movements of the warehouse. */
export interface WarehouseService extends WarehouseOperations {
  /**
   * One page of the movements of the group the caller may read (all the origins: sales, documents, manual and the legacy ones), newest first, without their lines.
   *
   * @param principal The authenticated caller; the perimeter of his role is applied by the server.
   * @param access The verified group access.
   * @param query The validated filters and pagination.
   * @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`); `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  list(principal: WarehouseCaller, access: GroupAccess, query: MovementsQuery): Promise<MovementsPage>;
  /**
   * One movement with its lines and, when it belongs to an operation (a correction, a transfer or a production), the other movements of the operation in the perimeter of the caller (`siblings`, the reversals included). The tag covers the movement itself, never its siblings.
   *
   * @throws {AppError} `NOT_FOUND` when it does not exist, is of another group or is outside the perimeter of the caller (the same answer).
   */
  get(principal: WarehouseCaller, access: GroupAccess, id: ObjectId): Promise<VersionedMovement>;
  /**
   * Writes a manual load or unload through the stock service (origin `manual`): the rule, the point of sale, the storage, the counterpart and the products are read from the database and judged here, the stock and the movement are written in one transaction.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @returns The movement as the detail shows it.
   * A load with a supplier also keeps the supplier in the suppliers of its products and recomputes their costs (`lastAveragePrice`), in the same transaction.
   *
   * @throws {AppError} `VALIDATION_ERROR`: `placeId`, `storageId`, `ruleId`, `supplierId`, `customerId` `incorrect` (not found, in the trash, outside the perimeter or of the wrong kind: the same answer), `supplierId` `required` and `supplierId`/`customerId` `notAllowed`
   * (against the counterpart of the rule), `lines.N.productId` `incorrect` (not a product of the group) or `notAllowed` (a service, or a product that is neither kept in stock nor made of components), `lines.N.barcode` `incorrect`, `lines` `incorrect` (nothing could be moved, or a component could not be);
   * `SERVICE_UNAVAILABLE` when a read exceeds its time limit or the index of the warehouse is not available.
   */
  create(principal: WarehouseCaller, access: GroupAccess, body: ManualMovementBody, client: ClientContext): Promise<VersionedMovement>;
  /**
   * Cancels a manual movement: a reversal movement puts back what it moved (the stock service, `reconcileOrigin(origin, null)`) and the two are linked, in one transaction. The movement itself is never changed or deleted. A movement of an operation cancels the whole operation (every movement,
   * each reversed with its own rule inverted), never half of it; the load of a supplier that is cancelled puts the costs of its products back from the movements that remain.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param id The movement.
   * @param expected The version of `If-Match`.
   * @param client The client of the request.
   * @throws {AppError} `NOT_FOUND` (also when part of the operation is outside the perimeter of the caller); `CONFLICT` (`origin`/`notManual` for a movement of a sale, a document or the legacy; `canceled`/`already`; `reversal`/`impossible` when the reversals could not be written whole, or for a reversal);
   * `PRECONDITION_FAILED` when the movement is not the one that was read.
   */
  cancel(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<CancelledMovement>;
  /**
   * Cancels several manual movements, each exactly as {@link WarehouseService.cancel} does (perimeter, manual origin, the whole operation with its siblings, reversal of the stock, costs, activity entry), with the version read just now instead of an
   * `If-Match` (the cancellation still checks it atomically). A movement is never deleted: cancelling is the only way to undo one, and it leaves the reversal movement. A refusal skips the item and never aborts the others; two ids of the same operation
   * cancel it once, and the second is `alreadyCanceled`.
   *
   * @param ids 1 to 20 movements; repeated ids are processed once.
   * @returns One result per distinct id, in order: `canceled`, or `skipped` with an issue ({@link MovementCancelIssue}).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the index of the warehouse is not available (a fault, not a refusal of one item).
   */
  cancelMany(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[], client: ClientContext): Promise<BulkResults<'canceled', MovementCancelIssue>>;
}

/** Why a movement of the bulk cancellation was skipped. */
export type MovementCancelIssue = 'notFound' | 'forbidden' | 'notManual' | 'alreadyCanceled' | 'impossible' | 'conflict';

/**
 * The reason an error of the single cancellation means that a movement is skipped, or `null` for a fault.
 *
 * @param error What the single cancellation threw.
 */
export function cancelIssueOf(error: unknown): MovementCancelIssue | null {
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
      const field = error.details?.[0]?.field;
      return field === 'origin' ? 'notManual' : field === 'canceled' ? 'alreadyCanceled' : field === 'reversal' ? 'impossible' : null;
    }
    default:
      return null;
  }
}

/** Collaborators of {@link createWarehouseService}. */
export interface WarehouseDeps {
  readonly databases: Databases;
  /** The reads and writes of the movements (over the real accessor; a transaction builds its own with `repositoryOver`). */
  readonly repository: WarehouseRepository;
  /** Builds the repository over a database accessor (the one of a transaction). */
  readonly repositoryOver: (databases: Databases) => WarehouseRepository;
  /** The points of sale of the group inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The company, the storages and the contacts of the group. */
  readonly source: Pick<DocumentsSourceRepository, 'findCompany' | 'findContact' | 'findStorages'>;
  /** The stock service that holds no transaction: its index and the setup of the group. */
  readonly stock: Pick<StockService, 'ensureIndex' | 'setup'>;
  /** Builds the stock service joined to a transaction (`nested`). */
  readonly stockOver: (databases: Databases) => StockService;
  readonly indexes: WarehouseIndexGuard;
  /** The name of the author of a movement, for the detail; without it the detail has no name. */
  readonly authors?: { authorName(access: GroupAccess, userId: ObjectId): Promise<string | null> };
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of the origins of the manual movements. */
  readonly newId?: () => ObjectId;
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });
const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });
const notFound = (): AppError => new AppError('NOT_FOUND');

/** The kind of operation a stored `floodCloud.operation.kind` is, `null` for anything else. */
const operationKindOf = (raw: string | null): OperationKind | null => (raw === 'adjustment' || raw === 'transfer' || raw === 'production' ? raw : null);

/** The type of movement that undoes a movement of another type: a load is undone by an unload and the other way round. */
const undoing = (type: unknown): 'L' | 'D' => (type === 'L' ? 'D' : 'L');

/**
 * Builds the service of the movements of the warehouse.
 *
 * @param deps The collaborators.
 */
export function createWarehouseService(deps: WarehouseDeps): WarehouseService {
  const { databases, repository, directory, source, stock, activityLog, logger } = deps;
  const newId = deps.newId ?? (() => new ObjectId());

  /** One movement in the perimeter of the caller, as the detail shows it. */
  const read = async (reader: WarehouseRepository, principal: WarehouseCaller, access: GroupAccess, id: ObjectId): Promise<{ readonly stored: Document; readonly detail: MovementDetail }> => {
    const stored = await reader.findOne(principal, access, { $and: [movementsPerimeter(principal.scope), { _id: id }] });
    if (stored === null) {
      throw notFound();
    }
    return { stored, detail: movementDetail(stored) };
  };

  /** Records what was done in the activity log: ids, the type and counts, never a quantity or a price. A failure is logged, never raised: the movement is written already. */
  const recordAs = async (principal: WarehouseCaller, access: GroupAccess, client: ClientContext, action: DataAction, detail: MovementDetail, extra: Readonly<Record<string, string | number>>): Promise<void> => {
    try {
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'warehouseMovement', id: detail.id },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { movementType: detail.type, placeId: detail.placeId, lines: detail.lines.length, ...operatorMetadata(principal), ...extra },
      });
    } catch (error) {
      logger.error('recording the activity of a movement of the warehouse failed', { error });
    }
  };

  /** The point of sale and its company, judged against the perimeter of the caller: the same answer whether it does not exist, is of another group, is in the trash or is outside the perimeter. */
  const placeOf = async (principal: WarehouseCaller, access: GroupAccess, placeId: ObjectId, field: string): Promise<ObjectId> => {
    const [place] = await directory.findPlaces(principal, access, [placeId]);
    if (place === undefined || place.companyId === null || (await source.findCompany(principal, access, place.companyId)) === null) {
      throw invalid([{ field, issue: 'incorrect' }]);
    }
    return place.companyId;
  };

  /** The company of a point of sale of the perimeter of the caller that has the storage (`incorrect` on `<prefix>placeId` or `<prefix>storageId` otherwise). */
  const storageOf = async (principal: WarehouseCaller, access: GroupAccess, ref: StorageRef, prefix: string): Promise<ObjectId> => {
    const companyId = await placeOf(principal, access, ref.placeId, `${prefix}placeId`);
    if (!(await source.findStorages(principal, access, ref.placeId)).all.some((storage) => storage.equals(ref.storageId))) {
      throw invalid([{ field: `${prefix}storageId`, issue: 'incorrect' }]);
    }
    return companyId;
  };

  /** The rule of the body and the counterpart it asks for (`counterpart` of the rule: `suppliers`, `customers`; anything else is none). */
  const counterpartOf = async (principal: WarehouseCaller, access: GroupAccess, body: ManualMovementBody, rules: readonly Readonly<Record<string, unknown>>[]): Promise<void> => {
    const rule = rules.find((candidate) => candidate['id'] === body.ruleId && candidate['type'] === body.type && candidate['quantity'] === RULE_SIGNS[body.type]);
    if (rule === undefined) {
      throw invalid([{ field: 'ruleId', issue: 'incorrect' }]);
    }
    const suppliers = rule['counterpart'] === 'suppliers';
    const problems: ErrorDetail[] = [];
    if (suppliers && body.supplierId === undefined) {
      problems.push({ field: 'supplierId', issue: 'required' });
    }
    if (!suppliers && body.supplierId !== undefined) {
      problems.push({ field: 'supplierId', issue: 'notAllowed' });
    }
    if (rule['counterpart'] !== 'customers' && body.customerId !== undefined) {
      problems.push({ field: 'customerId', issue: 'notAllowed' });
    }
    if (problems.length > 0) {
      throw invalid(problems);
    }
    for (const [field, id, flag] of [['supplierId', body.supplierId, 'supplier'], ['customerId', body.customerId, 'customer']] as const) {
      if (id !== undefined && (await source.findContact(principal, access, id))?.[flag] !== true) {
        throw invalid([{ field, issue: 'incorrect' }]);
      }
    }
  };

  /** The products of the lines, judged: each exists, is not in the trash, is kept in stock or made of components, and the barcode (if any) is one of its own. */
  const assertLines = async (principal: WarehouseCaller, access: GroupAccess, body: ManualMovementBody, tracking: boolean): Promise<void> => {
    const products = new Map((await repository.findProducts(principal, access, body.lines.map((line) => line.productId))).map((product) => [product.id.toHexString(), product]));
    const problems: ErrorDetail[] = body.lines.flatMap((line, index) => {
      const product = products.get(line.productId.toHexString());
      if (product === undefined) {
        return [{ field: `lines.${String(index)}.productId`, issue: 'incorrect' }];
      }
      return [
        ...(product.type === 'service' || (!product.inStock && !product.hasBundle) ? [{ field: `lines.${String(index)}.productId`, issue: 'notAllowed' }] : []),
        ...(line.barcode !== undefined && !product.barcodes.includes(line.barcode) ? [{ field: `lines.${String(index)}.barcode`, issue: 'incorrect' }] : []),
      ];
    });
    // The lots and serial numbers of the lines come after the products are known to exist: a tracked product needs them, any other must not have them.
    problems.push(...trackedProblems(body.lines.map((line, index) => ({ productId: line.productId, prefix: `lines.${String(index)}.`, side: body.type === 'L' ? 'load' : 'unload', quantity: line.quantity, lots: line.lots, newLot: line.newLot, serials: line.serials })), products, tracking));
    if (problems.length > 0) {
      throw invalid(problems);
    }
  };

  /**
   * Recomputes the costs (`lastAveragePrice`) of products from the loads that are saved, in the transaction of the caller (so the movement just written, or just cancelled, is what the calculation sees). A product left with no load with a supplier gets the zero costs of a new product.
   */
  const refreshCosts = async (writer: WarehouseRepository, principal: WarehouseCaller, access: GroupAccess, productIds: readonly string[]): Promise<void> => {
    const unique = [...new Set(productIds)];
    await writer.writeCosts(principal, access, [...costsOf(unique, await writer.loadCostGroups(principal, access, unique))].map(([productId, costs]) => ({ productId: ObjectId.createFromHexString(productId), costs })));
  };

  const operations = createWarehouseOperations({ deps, storageOf, read, record: (principal, access, client, detail, extra) => recordAs(principal, access, client, 'warehouseMovement.created', detail, extra), newId });

  const service: WarehouseService = {
    ...operations,

    list: async (principal, access, query) => {
      const params = orderedParams(query, MOVEMENTS_LIST, WAREHOUSE_DEFAULT_LIMIT);
      void deps.indexes.ensure(principal, access);
      const { items, page } = await readOrdered(params, MOVEMENTS_LIST, MOVEMENTS_INDEXED_SORT, movementsFilter(principal.scope, query, null), ROW_PROJECTION, {
        find: (filter, sort, size) => repository.list(principal, access, filter, size, sort),
        aggregate: (pipeline) => repository.aggregate(principal, access, pipeline),
      });
      return { items: items.map(movementRow), page };
    },

    get: async (principal, access, id) => {
      const { stored, detail } = await read(repository, principal, access, id);
      // The name is for the backoffice only, and only of a user of the group of the access; a store key never gets one.
      const named = 'userId' in principal;
      const name = !named || detail.author.userId === null || deps.authors === undefined ? null : await deps.authors.authorName(access, ObjectId.createFromHexString(detail.author.userId));
      return { detail: { ...detail, author: named ? { ...detail.author, name } : detail.author, siblings: await siblingsOf(principal, access, stored, detail) }, etag: etagOf(detail) };
    },

    create: async (principal, access, body, client) => {
      await stock.ensureIndex(principal, access);
      const setup = await stock.setup(principal, access);
      const companyId = await storageOf(principal, access, body, '');
      await counterpartOf(principal, access, body, setup.rules);
      await assertLines(principal, access, body, setup.stockTracking === true);
      const lines = stockLinesOf(body.lines);
      const target: StockTarget = {
        companyId,
        placeId: body.placeId,
        date: body.date,
        unload: body.type === 'D' ? lines : [],
        load: body.type === 'L' ? lines : [],
        storageId: body.storageId,
        ruleId: body.ruleId,
        ...(body.supplierId === undefined ? {} : { supplierId: body.supplierId }),
        ...(body.documentType === undefined && body.documentNumber === undefined && body.documentDate === undefined ? {} : { reference: { type: body.documentType ?? '', date: body.documentDate ?? null, number: body.documentNumber ?? null } }),
        ...(body.note === undefined ? {} : { note: body.note }),
        details: recordDetailsOf(body.lines),
        floodCloud: { v: FLOOD_CLOUD_VERSION, ...(body.customerId === undefined ? {} : { customerId: body.customerId }) },
      };
      const origin = { kind: 'manual' as const, id: newId() };
      const movementId = await inGroupTransaction(principal, access, databases, async (session) => {
        const dbs = sessionDatabases(databases, session, access.groupId);
        const outcome = await refusing(() => deps.stockOver(dbs).reconcileOrigin(principal, access, origin, target, stockActorOf(principal)), (productId) => `lines.${String(body.lines.findIndex((line) => line.productId.toHexString() === productId))}.`);
        // A movement is never written in part: a product or a component the stock could not move, or a feature turned off in the meantime, undoes it all. The soft anomalies (the data was gone around and the goods moved) do not.
        if (outcome.movementIds.length === 0 || outcome.anomalies.some((anomaly) => !SOFT_ANOMALIES.includes(anomaly.code))) {
          throw invalid([{ field: 'lines', issue: 'incorrect' }]);
        }
        const movement = outcome.movementIds[0]!;
        if (body.type === 'L' && body.supplierId !== undefined) {
          // The load of a supplier keeps the supplier in the suppliers of the products it loaded and recomputes their costs. Only the products the movement wrote a record for count: a product made of components moved its components, not itself.
          const writer = deps.repositoryOver(dbs);
          const written = new Set((await read(writer, principal, access, movement)).detail.lines.flatMap((line) => line.product.id ?? []));
          const loaded = body.lines.filter((line) => written.has(line.productId.toHexString()));
          for (const line of loaded) {
            await writer.registerSupplier(principal, access, line.productId, body.supplierId, {
              code: line.supplierCode ?? null,
              name: line.supplierName ?? null,
              listId: line.supplierListId ?? null,
              price: line.price ?? 0,
              discount1: line.discount1 ?? 0,
              discount2: line.discount2 ?? 0,
              discount3: line.discount3 ?? 0,
            });
          }
          await refreshCosts(writer, principal, access, loaded.map((line) => line.productId.toHexString()));
        }
        return movement;
      });
      const { detail } = await read(repository, principal, access, movementId);
      await recordAs(principal, access, client, 'warehouseMovement.created', detail, {});
      return { detail, etag: etagOf(detail) };
    },

    cancel: async (principal, access, id, expected, client) => {
      await stock.ensureIndex(principal, access);
      const at = new Date(deps.now());
      const reversals = await inGroupTransaction(principal, access, databases, async (session) => {
        const dbs = sessionDatabases(databases, session, access.groupId);
        const writer = deps.repositoryOver(dbs);
        const { stored, detail } = await read(writer, principal, access, id);
        if (detail.origin.kind !== 'manual') {
          throw conflict('origin', 'notManual');
        }
        if (etagOf(detail) !== `W/"${expected}"`) {
          throw new AppError('PRECONDITION_FAILED');
        }
        if (detail.canceled) {
          throw conflict('canceled', 'already');
        }
        if (detail.reversalOf !== null) {
          throw conflict('reversal', 'impossible');
        }
        // Everything the origin wrote: a movement of an operation is cancelled with its siblings, never alone. The caller must see them all.
        const originId = (stored['origin'] as Document)['id'] as ObjectId;
        const written = await writer.findOperation(principal, access, originId, null);
        if ((await writer.findOperation(principal, access, originId, movementsPerimeter(principal.scope))).length !== written.length) {
          throw notFound();
        }
        const originals = written.filter((movement) => !movement.reversal);
        if (originals.some((movement) => movement.canceled)) {
          throw conflict('canceled', 'already');
        }
        const kind = operationKindOf(detail.operation?.kind ?? null);
        const operationId = detail.operation?.id ?? null;
        const operation = kind !== null && operationId !== null ? { id: ObjectId.createFromHexString(operationId), kind } : null;
        // The mark comes first: two cancellations of the same operation compete for these writes, and the one that loses runs again, finds them cancelled and is refused.
        for (const movement of originals) {
          await writer.markCanceled(principal, access, movement.id, at, principal.userId);
        }
        // Each reversal carries a copy of the rule of the movement it reverses (type and sign inverted by the stock service), so it never depends on the rules of the cash desks.
        const rules: Partial<Record<'L' | 'D', Document>> = {};
        for (const movement of originals) {
          if (movement.rule !== null) {
            rules[undoing(movement.rule['type'])] = movement.rule;
          }
        }
        const outcome = await deps.stockOver(dbs).reconcileOrigin(principal, access, { kind: 'manual', id: originId }, null, { userId: principal.userId }, [], {
          rule: stored['rule'] as Document,
          rules,
          ...(kind === null ? {} : { types: movementTypesOf(kind) }),
          floodCloud: { v: FLOOD_CLOUD_VERSION, ...(operation === null ? { cancels: id } : { operation }) },
        });
        // A reversal is never written in part: a product that is gone from the catalog leaves the movements as they are.
        if (outcome.movementIds.length !== originals.length || outcome.anomalies.some((anomaly) => anomaly.code !== 'lotMissing')) {
          throw conflict('reversal', 'impossible');
        }
        const reversals = pairReversals(originals, await writer.findOperation(principal, access, originId, null), outcome.movementIds);
        if (reversals === null) {
          throw conflict('reversal', 'impossible');
        }
        for (const [original, reversal] of reversals) {
          await writer.linkReversal(principal, access, reversal, original);
        }
        // What the load of a supplier that is cancelled had added to the costs of its products is taken away: they are computed again from the loads that remain.
        const loads = originals.filter((movement) => movement.type === 'L' && movement.supplierId !== null);
        if (loads.length > 0) {
          await refreshCosts(writer, principal, access, loads.flatMap((movement) => movement.productIds));
        }
        return reversals;
      });
      const { stored, detail } = await read(repository, principal, access, id);
      const reversalId = reversals.find(([original]) => original.equals(id))![1].toHexString();
      await recordAs(principal, access, client, 'warehouseMovement.canceled', detail, { reversalId, ...(detail.operation === null ? {} : { operationKind: detail.operation.kind ?? '', operationId: detail.operation.id ?? '', movements: reversals.length }) });
      return { detail: { ...detail, siblings: await siblingsOf(principal, access, stored, detail) }, etag: etagOf(detail), reversalId, reversalIds: reversals.map(([, reversal]) => reversal.toHexString()) };
    },

    cancelMany: (principal, access, ids, client) =>
      bulkEach(
        ids,
        'canceled',
        async (id) => {
          const { detail } = await read(repository, principal, access, id);
          await service.cancel(principal, access, id, versionOfContentTag(etagOf(detail)), client);
        },
        cancelIssueOf,
      ),
  };
  return service;

  /** The other movements of the operation a movement belongs to, in the perimeter of the caller, as the list shows them. */
  async function siblingsOf(principal: WarehouseCaller, access: GroupAccess, stored: Document, detail: MovementDetail): Promise<MovementRow[]> {
    if (detail.operation === null) {
      return [];
    }
    const rows = await repository.list(principal, access, { $and: [movementsPerimeter(principal.scope), { 'origin.kind': 'manual', 'origin.id': (stored['origin'] as Document)['id'], _id: { $ne: new ObjectId(detail.id) } }] }, MAX_OPERATION_MOVEMENTS);
    return rows.map(movementRow);
  }
}

/**
 * Pairs each movement an operation wrote with the reversal that reverses it: the one that moved the same storage in the opposite direction. A reversal is never used twice.
 *
 * @param originals The movements that were cancelled.
 * @param all Every movement of the origin, reversals included.
 * @param written The ids of the reversals just written.
 * @returns The pairs `[original, reversal]`, in the order of the originals; `null` when a movement has no reversal.
 */
export function pairReversals(originals: readonly OperationMovement[], all: readonly OperationMovement[], written: readonly ObjectId[]): Array<[ObjectId, ObjectId]> | null {
  const free = all.filter((movement) => written.some((id) => id.equals(movement.id)));
  const pairs: Array<[ObjectId, ObjectId]> = [];
  for (const original of originals) {
    const direction = original.rule?.['type'];
    const { placeId, storageId } = original;
    const at =
      (direction !== 'L' && direction !== 'D') || placeId === null || storageId === null
        ? -1
        : free.findIndex((candidate) => candidate.placeId?.equals(placeId) === true && candidate.storageId?.equals(storageId) === true && candidate.rule?.['type'] === undoing(direction));
    if (at === -1) {
      return null;
    }
    pairs.push([original.id, free.splice(at, 1)[0]!.id]);
  }
  return pairs;
}
