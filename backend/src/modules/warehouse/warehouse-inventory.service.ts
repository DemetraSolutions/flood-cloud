import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { etagOf } from '../../shared/http/etag.ts';
import type { JobOutcome, JobRef } from '../../shared/jobs/group-jobs.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { movementsPerimeter } from './warehouse.filters.ts';
import type { WarehouseInventoryIndexGuard } from './warehouse-inventory.indexes.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';
import { MAX_SCANNED_PRODUCTS } from './warehouse-inventory.repository.ts';
import type { InventoryRepository, PerimeterProduct, StoredDifference } from './warehouse-inventory.repository.ts';
import { INVENTORY_DEFAULT_LIMIT, MAX_COUNT_ALLOCATIONS, allocationsOf } from './warehouse-inventory.schemas.ts';
import { hasTrackedDifference, judgeCount, judgeUntracked, trackedLine } from './warehouse-inventory.tracked.ts';
import type { CountWrite, ProductTracking, TrackedLineView } from './warehouse-inventory.tracked.ts';
import type { StorageRef } from '../stock/stock.repository.ts';
import type { ConfirmBody, CountsBody, CreateInventoryBody, DifferencesQuery, InventoriesQuery, LinesQuery } from './warehouse-inventory.schemas.ts';
import { decodeIdCursor, encodeIdCursor } from './warehouse-reset.schemas.ts';

/** The kind of the job of the confirmation of an inventory in the pointers of the background jobs. */
export const INVENTORY_JOB_KIND = 'warehouse.inventoryConfirmation';

/** How many blocks of the confirmation run inside the request that asks for it (blocks of up to 500 products): a session that needs more goes on in the background, and the request answers `202`. */
export const INLINE_CONFIRMATION_BLOCKS = 2;

/** How many blocks of counts one page of differences reads at most to fill itself (the counts of tracked products that turn out to have no difference are dropped). */
const MAX_DIFFERENCE_READS = 10;

/** Most movements the detail of a session lists (it has a count of all of them). */
const MAX_LISTED_MOVEMENTS = 200;

/** A text in the languages the catalog keeps it in. */
type Texts = Readonly<Record<string, string>>;

/** A session of inventory as the API shows it. */
export interface InventoryDetail {
  readonly id: string;
  readonly placeId: string;
  readonly storageId: string;
  readonly companyId: string;
  readonly name: string;
  /** The categories that limit the count; none: every product kept in stock. */
  readonly categoryIds: string[];
  /** A blind count does not show the stock to the one who counts (the lines carry no `currentStock`); the differences are always shown. */
  readonly blind: boolean;
  readonly note: string | null;
  /** `open` (counting), `confirming` (the corrections are being written), `confirmed`, `canceled`, or `failed` (the confirmation gave up after too many failed attempts: a new confirmation resumes it). */
  readonly state: 'open' | 'confirming' | 'confirmed' | 'canceled' | 'failed';
  readonly createdAt: string | null;
  readonly createdBy: string | null;
  readonly updatedAt: string | null;
  /** The progress: the products of the perimeter, the products counted and the ones whose count is not the stock (and what they are worth at the weighted average cost: live while the session is open, the values the confirmation saved once it is `confirmed`, `null` otherwise). */
  readonly progress: {
    /** `null` when the count of the perimeter took too long. */
    readonly perimeter: number | null;
    /** `null` in the list, which shows only what the session document saved; the detail counts them live. */
    readonly counted: number | null;
    /** In the list, the differences the confirmation saved (`null` for a session that was not confirmed). */
    readonly withDifference: number | null;
    readonly increaseValue: number | null;
    readonly decreaseValue: number | null;
  };
  /** Present from the confirmation on. */
  readonly confirmation: {
    readonly uncounted: 'keep' | 'zero';
    readonly requestedBy: string | null;
    readonly requestedAt: string | null;
    readonly phase: 'counts' | 'uncounted' | 'done';
    readonly blocks: number;
    readonly movements: number;
    readonly differences: number;
    /** The products left out because their stock is not a number or they left the perimeter. */
    readonly skipped: number;
    readonly finishedAt: string | null;
    /** Consecutive failed attempts of the executor since the last block that worked. */
    readonly failures: number;
    /** The generic code of why a `failed` session stopped (`internal`); `null` otherwise. */
    readonly error: { readonly code: string } | null;
    /** Only when some part of a count of a tracked product was not applied as counted (step LT4): how many times each happened. `lotLimitReached` and `expiryRequired` (the quantity went to the part with no lot), `lotUnknown` (the lot was deleted after the count: the same), `lotCodeTaken` (a lot with the code of a new lot exists: the quantity went to it) and `serialLimitReached` (serial numbers left out). */
    readonly anomalies?: Readonly<Record<string, number>>;
  } | null;
  /** The movements the confirmation wrote (the first {@link MAX_LISTED_MOVEMENTS}), and how many there are. */
  readonly movements: { readonly count: number; readonly ids: string[] };
  readonly canceledAt: string | null;
  readonly canceledBy: string | null;
}

/** A session with the tag a later write (`If-Match`) must carry. */
export interface VersionedInventory {
  readonly detail: InventoryDetail;
  readonly etag: string;
}

/** What a confirmation answers: the session and whether it is over (`confirmed`) or goes on in the background. */
export interface ConfirmationResult extends VersionedInventory {
  readonly finished: boolean;
}

/** One product of the perimeter as a line of the count. */
export interface InventoryLine {
  readonly productId: string;
  readonly code: string | null;
  readonly name: Texts | null;
  readonly measureLoad: string | null;
  readonly countedQuantity: number | null;
  readonly countedAt: string | null;
  readonly countedBy: string | null;
  /**
   * The stock of the storage: live while the session is not confirmed; in a confirmed session the stock the correction was computed against (frozen when the count was applied), `null` for a product that was not counted or whose session was confirmed before the figures were frozen.
   * Absent in a blind count, `null` when it is not a number.
   */
  readonly currentStock?: number | null;
  /** Only in a confirmed session: the difference that was applied (frozen), `null` for a product that was not counted or whose session was confirmed before the figures were frozen. */
  readonly difference?: number | null;
  /** Only for a product tracked by lot or by serial number: the lots and the part with no lot, or the serial numbers, with what the storage holds, what was counted and the difference (no stock and no difference in a blind count). */
  readonly tracked?: TrackedLineView;
}

/** A counted product whose count is not the stock. */
export interface InventoryDifference {
  readonly productId: string;
  readonly code: string | null;
  readonly name: Texts | null;
  readonly measureLoad: string | null;
  readonly countedQuantity: number;
  readonly countedAt: string | null;
  readonly countedBy: string | null;
  /** The stock now (in a confirmed session, the stock the correction was computed against: frozen); `null` when it is not a number (the product is left out of the confirmation) or, in a session confirmed before the figures were frozen, unknown. */
  readonly currentStock: number | null;
  /** The counted quantity minus the stock; `null` with a stock that is not a number (or unknown, see `currentStock`). */
  readonly difference: number | null;
  /** The difference at the weighted average cost of the product (`0` when it has none; in a confirmed session, the cost frozen with the count). */
  readonly value: number | null;
  /** Only for a product tracked by lot or by serial number: what differs per lot, in the part with no lot and in the serial numbers. */
  readonly tracked?: TrackedLineView;
}

/** One page of a list of the inventory. */
export interface InventoryPage<T> {
  readonly items: T[];
  readonly page: PageInfo;
}

/** The business rules of the inventory sessions. */
export interface InventoryService {
  /**
   * Opens a session on a storage: judges the point of sale (in the perimeter of the caller, with its company), the storage and the categories, refuses while the storage is being reset or has a session already, and creates it. A sale or a document goes on moving the stock while it is open.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR`: `placeId`, `storageId` `incorrect`, `categoryIds.N` `incorrect`; `CONFLICT`: `storageId` `resetInProgress`, `storageId` `inventoryOpen`; `SERVICE_UNAVAILABLE`.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: CreateInventoryBody, client: ClientContext): Promise<VersionedInventory>;
  /** One session with its progress, in the perimeter of the caller. @throws {AppError} `NOT_FOUND` (it does not exist, is of another group or outside the perimeter: the same answer). */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<VersionedInventory>;
  /** One page of the sessions, newest first, in the perimeter of the caller. @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`). */
  list(principal: AuthPrincipal, access: GroupAccess, query: InventoriesQuery): Promise<InventoryPage<InventoryDetail>>;
  /** One page of the products of the perimeter of a session with their count and, unless the count is blind, the stock they have now. @throws {AppError} `NOT_FOUND`, `VALIDATION_ERROR` (`cursor`/`format`). */
  lines(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, query: LinesQuery): Promise<InventoryPage<InventoryLine>>;
  /** One page of the counted products whose count is not the stock now, with the difference and its value: the summary before the confirmation, always shown. @throws {AppError} `NOT_FOUND`, `VALIDATION_ERROR` (`cursor`/`format`). */
  differences(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, query: DifferencesQuery): Promise<InventoryPage<InventoryDifference>>;
  /**
   * Saves a block of counts (or takes them away with `null`) in one transaction that also checks the session is still open, so a count never lands in a session that is being confirmed or is over.
   *
   * @returns How many counts were saved and how many taken away.
   * A product tracked by lot may be counted by lot (`lots`, `unassigned`), or by its total alone: the confirmation then takes a shortage first from the part with no lot and then from the lots by expiry (or by entry), and puts a surplus in the part with no lot. A product tracked by
   * serial number is counted by its numbers (`serials`). A count by lot is the whole truth about the product: a lot or a part that is not named is counted as zero.
   *
   * @throws {AppError} `NOT_FOUND`; `CONFLICT` (`state`/`notOpen`); `VALIDATION_ERROR` (`counts.N.productId` `incorrect`: not a product the session counts; `counts` `tooManyAllocations`: more than 3000 lots and serial numbers together; `counts.N.lots`, `unassigned` or `serials` `notTracked`; `counts.N.serials` `serialsRequired`;
   * `counts.N.countedQuantity` `serialQuantity` or `countMismatch`; `counts.N.lots.M.lotId` `lotUnknown`; `counts.N.lots.M.newLot.code` `lotCodeTaken`; `counts.N.lots.M.newLot.expiry` `expiryRequired`).
   */
  putCounts(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, body: CountsBody): Promise<{ readonly saved: number; readonly removed: number }>;
  /** Cancels an open session: no effect on the stock. @throws {AppError} `NOT_FOUND`; `CONFLICT` (`state`/`notOpen`). */
  cancel(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, client: ClientContext): Promise<VersionedInventory>;
  /**
   * Confirms a session as it was read (`If-Match`): the corrections are written against the stock **at the moment**, in blocks of up to 500 products, each block one correction in one transaction that also marks its counts as applied, so a crash goes on from the last block
   * and nothing is applied twice. A small session ends inside the request (`finished`); a larger one goes on in the background.
   *
   * @param expected The tag the client read.
   * @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED` (the session changed); `CONFLICT` (`state`/`notOpen`, `storageId`/`resetInProgress`).
   */
  confirm(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, body: ConfirmBody, expected: string, client: ClientContext): Promise<ConfirmationResult>;
}

/** Collaborators of {@link createInventoryService}. */
export interface InventoryServiceDeps {
  readonly databases: Databases;
  readonly repository: InventoryRepository;
  /** Builds the repository over a database accessor (the one of a transaction). */
  readonly repositoryOver: (databases: Databases) => InventoryRepository;
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  readonly source: Pick<DocumentsSourceRepository, 'findCompany' | 'findStorages'>;
  /** The unique indexes of the sessions and of the counts (small collections of their own): the write that depends on them waits for them. */
  readonly indexes: WarehouseInventoryIndexGuard;
  /** The indexes of the `warehouse` collection (the movements of a session): started, never awaited by a request. */
  readonly warehouseIndexes: WarehouseIndexGuard;
  /** Whether the group tracks lots and serial numbers (`settings.stockTracking` on): when it does not, a count may only be the total, whatever the products are. */
  readonly stockTracking: (principal: ScopeHolder, access: GroupAccess) => Promise<boolean>;
  /** Whether the storage has a reset that is queued or running. */
  readonly resetActive: (principal: ScopeHolder, access: GroupAccess, storage: { readonly placeId: ObjectId; readonly storageId: ObjectId }) => Promise<boolean>;
  /** The pointers of the background jobs and the executor. */
  readonly jobs: { readonly add: (ref: JobRef) => Promise<void>; readonly remove: (ref: JobRef) => Promise<void>; readonly kick: (ref: JobRef) => void };
  /** Runs the first blocks of the confirmation inside the request (at most the number of blocks given); `finished` when the session is over. */
  readonly runInline: (ref: JobRef, maxBlocks: number) => Promise<JobOutcome>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of the sessions. */
  readonly newId?: () => ObjectId;
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });
const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });

const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);
const idText = (value: unknown): string | null => (value instanceof ObjectId ? value.toHexString() : null);
/** The progress of a session as its document alone gives it: nothing is known without a query. */
const SAVED_PROGRESS: InventoryDetail['progress'] = Object.freeze({ perimeter: null, counted: null, withDifference: null, increaseValue: null, decreaseValue: null });

const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** A name as the catalog keeps it, reduced to text in at most 20 languages. */
function textsOf(raw: unknown): Texts | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const entries = Object.entries(raw as Document).flatMap(([language, text]) => (typeof text === 'string' ? [[language, text.slice(0, 500)] as const] : []));
  return entries.length === 0 ? null : Object.fromEntries(entries.slice(0, 20));
}

const textOf = (raw: unknown): string | null => (typeof raw === 'string' ? raw.slice(0, 500) : null);

/**
 * The public shape of a stored session, with the figures of its progress.
 *
 * @param stored The session, read without its lease.
 * @param progress The perimeter and the totals (or, for a session that is over, the numbers it saved).
 * @param movements The movements of its confirmation.
 */
export function inventoryDetail(stored: Document, progress: InventoryDetail['progress'], movements: InventoryDetail['movements']): InventoryDetail {
  const confirmation = stored['confirmation'] as Document | null | undefined;
  return {
    id: (stored['_id'] as ObjectId).toHexString(),
    placeId: (stored['placeId'] as ObjectId).toHexString(),
    storageId: (stored['storageId'] as ObjectId).toHexString(),
    companyId: (stored['companyId'] as ObjectId).toHexString(),
    name: stored['name'] as string,
    categoryIds: (stored['categoryIds'] as ObjectId[]).map((id) => id.toHexString()),
    blind: stored['blind'] === true,
    note: typeof stored['note'] === 'string' ? stored['note'] : null,
    state: stored['state'] as InventoryDetail['state'],
    createdAt: iso(stored['createdAt']),
    createdBy: idText(stored['createdBy']),
    updatedAt: iso(stored['updatedAt']),
    progress,
    confirmation:
      confirmation === null || confirmation === undefined
        ? null
        : {
            uncounted: confirmation['uncounted'] === 'zero' ? 'zero' : 'keep',
            requestedBy: idText(confirmation['requestedBy']),
            requestedAt: iso(confirmation['requestedAt']),
            phase: confirmation['phase'] as 'counts' | 'uncounted' | 'done',
            blocks: number(confirmation['blocks']),
            movements: number(confirmation['movements']),
            differences: number(confirmation['differences']),
            skipped: number(confirmation['skipped']),
            finishedAt: iso(confirmation['finishedAt']),
            failures: number(confirmation['failures']),
            error: confirmation['error'] === null || confirmation['error'] === undefined ? null : { code: String((confirmation['error'] as Document)['code']) },
            ...anomaliesOf(confirmation['anomalies']),
          },
    movements,
    canceledAt: iso(stored['canceledAt']),
    canceledBy: idText(stored['canceledBy']),
  };
}

/** The counters of the parts of a count that were not applied as counted, when there are some. */
function anomaliesOf(raw: unknown): { readonly anomalies?: Readonly<Record<string, number>> } {
  const entries = typeof raw === 'object' && raw !== null ? Object.entries(raw).flatMap(([code, count]) => (typeof count === 'number' && Number.isFinite(count) && count > 0 ? [[code, count] as const] : [])) : [];
  return entries.length === 0 ? {} : { anomalies: Object.fromEntries(entries) };
}

/** A frozen figure of a count: a number, or `null` when it was never written (a session confirmed before the figures were frozen) or is not a number. */
const frozen = (count: Document | undefined, field: 'expectedQuantity' | 'difference'): number | null => (typeof count?.[field] === 'number' && Number.isFinite(count[field]) ? count[field] : null);

/** A line of the count. In a `confirmed` session the stock and the difference are the ones frozen on the count when it was applied (never the stock of today); a product that was not counted has none. */
const lineOf = (product: PerimeterProduct, count: Document | undefined, blind: boolean, confirmed: boolean, tracked?: TrackedLineView): InventoryLine => ({
  productId: product.id.toHexString(),
  code: textOf(product.code),
  name: textsOf(product.name),
  measureLoad: textOf(product.measureLoad),
  countedQuantity: typeof count?.['countedQuantity'] === 'number' ? count['countedQuantity'] : null,
  countedAt: iso(count?.['countedAt']),
  countedBy: idText(count?.['countedBy']),
  ...(blind ? {} : { currentStock: confirmed ? frozen(count, 'expectedQuantity') : product.stock }),
  ...(confirmed ? { difference: frozen(count, 'difference') } : {}),
  ...(tracked === undefined ? {} : { tracked }),
});

const differenceOf = (row: StoredDifference, tracked: TrackedLineView | undefined): InventoryDifference => ({
  productId: row.productId.toHexString(),
  code: textOf(row.product.code),
  name: textsOf(row.product.name),
  measureLoad: textOf(row.product.measureLoad),
  countedQuantity: row.countedQuantity,
  countedAt: row.countedAt.toISOString(),
  countedBy: row.countedBy.toHexString(),
  currentStock: row.stock,
  difference: row.difference,
  value: row.value === null ? null : Math.round(row.value * 100) / 100,
  ...(tracked === undefined ? {} : { tracked }),
});

/**
 * Builds the service of the inventory sessions.
 *
 * @param deps The collaborators.
 */
export function createInventoryService(deps: InventoryServiceDeps): InventoryService {
  const { repository, directory, source, activityLog, logger, jobs, databases } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const perimeter = (principal: AuthPrincipal): Filter<Document> => movementsPerimeter(principal.scope);

  /** A session in the perimeter of the caller, as stored. */
  const stored = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Document> => {
    const found = await repository.findOne(principal, access, { $and: [perimeter(principal), { _id: id }] });
    if (found === null) {
      throw new AppError('NOT_FOUND');
    }
    return found;
  };

  /** The session with the figures of its progress: live for an open one, the numbers the confirmation saved for the others. */
  const detailOf = async (principal: AuthPrincipal, access: GroupAccess, session: Document): Promise<InventoryDetail> => {
    const id = session['_id'] as ObjectId;
    const confirmation = session['confirmation'] as Document | null;
    void deps.warehouseIndexes.ensure(principal, access);
    // A confirmed session saved at its end how many products its perimeter had and how many counts it had: it does not count them again at every read (one saved before this existed, or whose perimeter count took too long, is counted live).
    const savedPerimeter = session['state'] === 'confirmed' ? confirmation?.['perimeter'] : undefined;
    const savedCounted = session['state'] === 'confirmed' ? confirmation?.['counted'] : undefined;
    const [perimeterCount, counted, totals, movements] = await Promise.all([
      typeof savedPerimeter === 'number' ? Promise.resolve(savedPerimeter) : repository.countPerimeter(principal, access, session),
      typeof savedCounted === 'number' ? Promise.resolve(savedCounted) : repository.countCounts(principal, access, id),
      session['state'] === 'open' ? repository.totals(principal, access, session) : Promise.resolve(null),
      confirmation === null ? Promise.resolve({ ids: [] as ObjectId[], count: 0 }) : repository.movementsOf(principal, access, id, MAX_LISTED_MOVEMENTS),
    ]);
    const money = (value: number): number => Math.round(value * 100) / 100;
    // A confirmed session shows the values the confirmation saved (the ones at the cost frozen on its counts); one confirmed before they were saved has none.
    const savedValue = (value: unknown): number | null => (session['state'] === 'confirmed' && typeof value === 'number' && Number.isFinite(value) ? money(value) : null);
    return inventoryDetail(
      session,
      { perimeter: perimeterCount, counted, withDifference: totals === null ? number(confirmation?.['differences']) : totals.withDifference, increaseValue: totals === null ? savedValue(confirmation?.['increaseValue']) : money(totals.increaseValue), decreaseValue: totals === null ? savedValue(confirmation?.['decreaseValue']) : money(totals.decreaseValue) },
      { count: movements.count, ids: movements.ids.map((movementId) => movementId.toHexString()) },
    );
  };

  /**
   * The tag of a session: computed from the **fields of its document alone** (the state, the counts' last write `updatedAt`, the confirmation), never from the live figures of its progress. Those need aggregations that can run out of time on a large session, and a tag that depends
   * on them could keep a confirmation from ever starting; a count that arrives moves `updatedAt` and the revision of the counts (`countsRevision`, which tells two writes of the same millisecond apart), so it changes the tag.
   */
  const tagOf = (session: Document): string => etagOf({ ...inventoryDetail(session, SAVED_PROGRESS, { count: 0, ids: [] }), countsRevision: typeof session['countsRevision'] === 'number' ? session['countsRevision'] : 0 });

  const versioned = async (principal: AuthPrincipal, access: GroupAccess, session: Document): Promise<VersionedInventory> => ({ detail: await detailOf(principal, access, session), etag: tagOf(session) });

  /** A session as the list shows it: the numbers the document saved, no query per session (the live figures are in the detail). */
  const listed = (session: Document): InventoryDetail => {
    const confirmation = session['confirmation'] as Document | null | undefined;
    const saved = confirmation === null || confirmation === undefined ? null : confirmation;
    return inventoryDetail(session, { ...SAVED_PROGRESS, withDifference: saved === null ? null : number(saved['differences']) }, { count: saved === null ? 0 : number(saved['movements']), ids: [] });
  };

  /** Records what was done in the activity log: ids and counts, never a quantity or a name. A failure is logged, never raised: the work is done already. */
  const record = async (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: 'warehouseInventory.created' | 'warehouseInventory.canceled', session: Document): Promise<void> => {
    try {
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'warehouseInventory', id: (session['_id'] as ObjectId).toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { placeId: (session['placeId'] as ObjectId).toHexString(), storageId: (session['storageId'] as ObjectId).toHexString(), blind: session['blind'] === true },
      });
    } catch (error) {
      logger.error('recording the activity of an inventory failed', { error });
    }
  };

  /** The storage a session counts. */
  const storageOf = (session: Document): StorageRef => ({ placeId: session['placeId'] as ObjectId, storageId: session['storageId'] as ObjectId });

  /** The tracked part of the lines of some products: the products as the stock reads them (one read for the page) joined to their counts. `blind` hides the stock (the lines of a blind count); the differences ask for `false`, as they show the totals too. */
  const trackedParts = async (principal: AuthPrincipal, access: GroupAccess, session: Document, rows: readonly { readonly id: ObjectId; readonly count: Document | undefined }[], blind: boolean): Promise<Map<string, TrackedLineView | undefined>> => {
    const views = rows.length === 0 ? new Map() : await repository.trackedOf(principal, access, session, rows.map((row) => row.id));
    return new Map(rows.map((row) => [row.id.toHexString(), trackedLine(views.get(row.id.toHexString()), row.count, storageOf(session), blind, session['state'] === 'confirmed')]));
  };

  /** The page of lines that starts from the counts (only the counted products, no text): the order is the one of the products. */
  const countedLines = async (principal: AuthPrincipal, access: GroupAccess, session: Document, after: ObjectId | null, limit: number): Promise<InventoryPage<InventoryLine>> => {
    const rows = await repository.countsPage(principal, access, session['_id'] as ObjectId, after, limit + 1);
    const kept = rows.slice(0, limit);
    const found = new Map((await repository.productsByIds(principal, access, session, kept.map((row) => row['productId'] as ObjectId))).map((product) => [product.id.toHexString(), product]));
    const parts = await trackedParts(principal, access, session, kept.flatMap((row) => (found.has((row['productId'] as ObjectId).toHexString()) ? [{ id: row['productId'] as ObjectId, count: row }] : [])), session['blind'] === true);
    const items = kept.flatMap((row) => {
      const product = found.get((row['productId'] as ObjectId).toHexString());
      return product === undefined ? [] : [lineOf(product, row, session['blind'] === true, session['state'] === 'confirmed', parts.get(product.id.toHexString()))];
    });
    return { items, page: { limit, next: rows.length > limit ? encodeIdCursor(kept[kept.length - 1]!['productId'] as ObjectId) : null } };
  };

  /** The page of lines that starts from the products of the perimeter, as many blocks as it takes (never more than {@link MAX_SCANNED_PRODUCTS} products) to fill the page with the ones that pass the filter. */
  const productLines = async (principal: AuthPrincipal, access: GroupAccess, session: Document, query: LinesQuery, after: ObjectId | null, limit: number): Promise<InventoryPage<InventoryLine>> => {
    const wanted = query.counted === undefined ? null : query.counted === 'true';
    const items: { readonly line: InventoryLine; readonly id: ObjectId }[] = [];
    let cursor = after;
    let scanned = 0;
    let exhausted = false;
    while (items.length <= limit && scanned < MAX_SCANNED_PRODUCTS && !exhausted) {
      const asked = Math.min(wanted === null ? limit + 1 - items.length : 200, MAX_SCANNED_PRODUCTS - scanned);
      const block = await repository.productsPage(principal, access, session, cursor, asked, query.q ?? null);
      exhausted = block.length < asked;
      const counts = await repository.countsFor(principal, access, session['_id'] as ObjectId, block.map((product) => product.id));
      const passing = block.filter((product) => wanted === null || wanted === counts.has(product.id.toHexString()));
      const parts = await trackedParts(principal, access, session, passing.slice(0, limit + 1 - items.length).map((product) => ({ id: product.id, count: counts.get(product.id.toHexString()) })), session['blind'] === true);
      for (const product of block) {
        cursor = product.id;
        scanned += 1;
        const count = counts.get(product.id.toHexString());
        if (wanted === null || wanted === (count !== undefined)) {
          items.push({ line: lineOf(product, count, session['blind'] === true, session['state'] === 'confirmed', parts.get(product.id.toHexString())), id: product.id });
          if (items.length > limit) {
            break;
          }
        }
      }
    }
    const kept = items.slice(0, limit);
    const more = items.length > limit || !exhausted;
    return { items: kept.map((item) => item.line), page: { limit, next: more ? encodeIdCursor(items.length > limit ? kept[kept.length - 1]!.id : cursor!) : null } };
  };

  return {
    create: async (principal, access, body, client) => {
      const [place] = await directory.findPlaces(principal, access, [body.placeId]);
      if (place === undefined || place.companyId === null || (await source.findCompany(principal, access, place.companyId)) === null) {
        throw invalid([{ field: 'placeId', issue: 'incorrect' }]);
      }
      if (!(await source.findStorages(principal, access, body.placeId)).all.some((storage) => storage.equals(body.storageId))) {
        throw invalid([{ field: 'storageId', issue: 'incorrect' }]);
      }
      const categoryIds = body.categoryIds ?? [];
      const known = await repository.existingCategories(principal, access, categoryIds);
      const unknown = categoryIds.flatMap((id, index) => (known.has(id.toHexString()) ? [] : [{ field: `categoryIds.${String(index)}`, issue: 'incorrect' }]));
      if (unknown.length > 0) {
        throw invalid(unknown);
      }
      await deps.indexes.ensure(principal, access);
      void deps.warehouseIndexes.ensure(principal, access);
      if (await deps.resetActive(principal, access, { placeId: body.placeId, storageId: body.storageId })) {
        throw conflict('storageId', 'resetInProgress');
      }
      const id = newId();
      const created = await repository.insert(principal, access, {
        _id: id,
        placeId: body.placeId,
        storageId: body.storageId,
        companyId: place.companyId,
        name: body.name,
        categoryIds,
        blind: body.blind === true,
        note: body.note ?? null,
        createdBy: principal.userId,
        createdByRole: principal.role,
        createdAt: new Date(deps.now()),
      });
      if (!created) {
        throw conflict('storageId', 'inventoryOpen');
      }
      const session = await stored(principal, access, id);
      await record(principal, access, client, 'warehouseInventory.created', session);
      return versioned(principal, access, session);
    },

    get: async (principal, access, id) => versioned(principal, access, await stored(principal, access, id)),

    list: async (principal, access, query) => {
      const limit = query.limit ?? INVENTORY_DEFAULT_LIMIT;
      const conditions: Filter<Document>[] = [perimeter(principal)];
      for (const field of ['placeId', 'storageId'] as const) {
        if (query[field] !== undefined) {
          conditions.push({ [field]: query[field] });
        }
      }
      if (query.state !== undefined) {
        conditions.push({ state: query.state });
      }
      if (query.cursor !== undefined) {
        conditions.push({ _id: { $lt: decodeIdCursor(query.cursor) } });
      }
      const rows = await repository.list(principal, access, { $and: conditions }, limit + 1);
      const kept = rows.slice(0, limit);
      const items: InventoryDetail[] = [];
      for (const row of kept) {
        items.push(listed(row));
      }
      return { items, page: { limit, next: rows.length > limit ? encodeIdCursor(kept[kept.length - 1]!['_id'] as ObjectId) : null } };
    },

    lines: async (principal, access, id, query) => {
      const session = await stored(principal, access, id);
      const limit = query.limit ?? INVENTORY_DEFAULT_LIMIT;
      const after = query.cursor === undefined ? null : decodeIdCursor(query.cursor);
      return query.counted === 'true' && query.q === undefined ? countedLines(principal, access, session, after, limit) : productLines(principal, access, session, query, after, limit);
    },

    differences: async (principal, access, id, query) => {
      const session = await stored(principal, access, id);
      const limit = query.limit ?? INVENTORY_DEFAULT_LIMIT;
      const items: { readonly item: InventoryDifference; readonly id: ObjectId }[] = [];
      let cursor = query.cursor === undefined ? null : decodeIdCursor(query.cursor);
      let exhausted = false;
      // The counts of tracked products counted in detail are read even when their total is the stock, because their lots or their serial numbers can differ: the ones that do not are dropped, so a block can give fewer than asked and the next one is read.
      for (let reads = 0; items.length <= limit && !exhausted && reads < MAX_DIFFERENCE_READS; reads += 1) {
        const asked = limit + 1 - items.length;
        const rows = await repository.differences(principal, access, session, cursor, asked);
        exhausted = rows.length < asked;
        const parts = await trackedParts(principal, access, session, rows.map((row) => ({ id: row.productId, count: row.count })), false);
        for (const row of rows) {
          cursor = row.productId;
          const part = parts.get(row.productId.toHexString());
          if (row.difference !== 0 || hasTrackedDifference(part)) {
            items.push({ item: differenceOf(row, part), id: row.productId });
          }
        }
      }
      const kept = items.slice(0, limit);
      const more = items.length > limit || !exhausted;
      return { items: kept.map((entry) => entry.item), page: { limit, next: more ? encodeIdCursor(items.length > limit ? kept[kept.length - 1]!.id : cursor!) : null } };
    },

    putCounts: async (principal, access, id, body) => {
      const session = await stored(principal, access, id);
      if (session['state'] !== 'open') {
        throw conflict('state', 'notOpen');
      }
      if (allocationsOf(body.counts) > MAX_COUNT_ALLOCATIONS) {
        throw invalid([{ field: 'counts', issue: 'tooManyAllocations' }]);
      }
      const inside = await repository.productsInPerimeter(principal, access, session, body.counts.map((count) => count.productId));
      const outside = body.counts.flatMap((count, index) => (inside.has(count.productId.toHexString()) ? [] : [{ field: `counts.${String(index)}.productId`, issue: 'incorrect' }]));
      if (outside.length > 0) {
        throw invalid(outside);
      }
      // What each product tracks decides what a count may say (lots, serial numbers); a product that is not tracked, or a group that does not track, has only the total.
      const enabled = await deps.stockTracking(principal, access);
      const products = enabled ? await repository.trackingOf(principal, access, body.counts.filter((count) => count.countedQuantity !== null).map((count) => count.productId)) : new Map<string, ProductTracking>();
      const writes: CountWrite[] = [];
      const problems: ErrorDetail[] = [];
      body.counts.forEach((count, index) => {
        const judged = enabled ? judgeCount(count, products.get(count.productId.toHexString()), `counts.${String(index)}.`) : judgeUntracked(count, `counts.${String(index)}.`);
        problems.push(...judged.problems);
        if (judged.write !== null) {
          writes.push(judged.write);
        }
      });
      if (problems.length > 0) {
        throw invalid(problems);
      }
      const at = new Date(deps.now());
      // The session is touched in the same transaction as the counts: a confirmation that begins at the same time conflicts with the write, and the one that loses runs again and finds the session no longer open.
      const open = await inGroupTransaction(principal, access, databases, (transaction) => deps.repositoryOver(sessionDatabases(databases, transaction, access.groupId)).writeCounts(principal, access, id, writes, principal.userId, at));
      if (!open) {
        throw conflict('state', 'notOpen');
      }
      const removed = writes.filter((count) => count.countedQuantity === null).length;
      return { saved: writes.length - removed, removed };
    },

    cancel: async (principal, access, id, client) => {
      const session = await stored(principal, access, id);
      if (!(await repository.cancel(principal, access, id, principal.userId, new Date(deps.now())))) {
        throw conflict('state', 'notOpen');
      }
      const canceled = await stored(principal, access, id);
      await record(principal, access, client, 'warehouseInventory.canceled', session);
      return versioned(principal, access, canceled);
    },

    confirm: async (principal, access, id, body, expected, client) => {
      const session = await stored(principal, access, id);
      // A `failed` session is resumed: it keeps what it applied, and only the way to treat the products nobody counted it started with.
      const resuming = session['state'] === 'failed';
      if (session['state'] !== 'open' && !resuming) {
        throw conflict('state', 'notOpen');
      }
      if (resuming && (session['confirmation'] as Document)['uncounted'] !== body.uncounted) {
        throw invalid([{ field: 'uncounted', issue: 'differs' }]);
      }
      const storageId = session['storageId'] as ObjectId;
      if (await deps.resetActive(principal, access, { placeId: session['placeId'] as ObjectId, storageId })) {
        throw conflict('storageId', 'resetInProgress');
      }
      if (tagOf(session) !== `W/"${expected}"`) {
        throw new AppError('PRECONDITION_FAILED');
      }
      const ref: JobRef = { kind: INVENTORY_JOB_KIND, groupId: access.groupId, jobId: id };
      // The trace comes first, and a failure of the log fails the request: the confirmation writes corrections to the whole stock of a storage, so it never starts untraced.
      await recordDataChange(activityLog, {
        action: 'warehouseInventory.confirmationStarted',
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'warehouseInventory', id: id.toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { placeId: (session['placeId'] as ObjectId).toHexString(), storageId: storageId.toHexString(), blind: session['blind'] === true, uncounted: body.uncounted, resumed: resuming },
      });
      await jobs.add(ref);
      const at = new Date(deps.now());
      if (!(await (resuming ? repository.resumeConfirmation(principal, access, id, at) : repository.beginConfirmation(principal, access, id, { uncounted: body.uncounted, requestedBy: principal.userId, requestedByRole: principal.role, requestedAt: at, date: at }, { updatedAt: (session['updatedAt'] as Date | undefined) ?? null, revision: typeof session['countsRevision'] === 'number' ? session['countsRevision'] : null })))) {
        await jobs.remove(ref);
        // Still open: a count arrived after the tag was read, so the tag is stale; otherwise the session left the state it was in.
        if (!resuming && (await stored(principal, access, id))['state'] === 'open') {
          throw new AppError('PRECONDITION_FAILED');
        }
        throw conflict('state', 'notOpen');
      }
      const outcome = await deps.runInline(ref, INLINE_CONFIRMATION_BLOCKS);
      if (outcome === 'finished') {
        await jobs.remove(ref);
      } else {
        jobs.kick(ref);
      }
      return { ...(await versioned(principal, access, await stored(principal, access, id))), finished: outcome === 'finished' };
    },
  };
}
