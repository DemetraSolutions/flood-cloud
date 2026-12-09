import { MongoServerError, ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import type { PosRecordIndexGuard } from '../pos-records/pos-records.indexes.ts';
import type { PosRecordKind } from '../pos-records/pos-records.kinds.ts';
import { CLOSURE_DETAIL_PROJECTION, SHIFT_DETAIL_PROJECTION, WORKSHIFT_PROJECTION, closureDetail, shiftDetail, workshiftView } from '../pos-records/pos-records.mapper.ts';
import type { ClosureDetail, ShiftDetail, WorkshiftView } from '../pos-records/pos-records.mapper.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import type { StoreContextService } from '../store-context/store-context.service.ts';
import { buildClosureDocument, buildShiftDocument, buildWorkshiftDocument, fingerprintOf, posRecordKey } from './store-pos-records.documents.ts';
import type { RecordIdentity } from './store-pos-records.documents.ts';
import { createStorePosRecordsRepository } from './store-pos-records.repository.ts';
import type { StorePosRecordsRepository } from './store-pos-records.repository.ts';
import type { ClosureBody, ShiftBody, WorkshiftBody } from './store-pos-records.schemas.ts';

/** How far ahead of the server clock a record may say it was made (the clocks of the tills are not exact): beyond it the write is refused (`422`). A day, because a till may be set to another time zone. */
export const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StorePosRecordsContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** The outcome of a write: the record as the backoffice shows it, and whether this request made it (`created`), changed it (`updated`) or only found it already as the request says (neither: a repetition). */
export interface PosRecordWrite<View> {
  readonly outcome: 'created' | 'updated' | 'unchanged';
  readonly record: View;
}

/** The writes of the closures, shifts and work shifts of the point of sale of a store key (step DOC10a). */
export interface StorePosRecordsService {
  /**
   * Writes the closure of a cash desk of the point of sale of the key. The `timestampId` is the key of the request: the same body again gives back the closure (`unchanged`), another body with the same `timestampId` is `409`.
   *
   * @param ctx The store key and the verified access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR` when `date` is more than {@link FUTURE_TOLERANCE_MS} ahead of the clock; `CONFLICT` (`timestampId` / `reused`) for another body with the same key; `SERVICE_UNAVAILABLE` when the unique index is not there.
   */
  createClosure(ctx: StorePosRecordsContext, body: ClosureBody, client: ClientContext): Promise<PosRecordWrite<ClosureDetail>>;
  /**
   * Writes a cash shift of the point of sale of the key, by the id of the path: it is made the first time, replaced while it is open (the till sends it again as it goes on) and never changed once it is closed: the same body again is `unchanged`, any other body of a closed shift is `409`.
   *
   * @param ctx The store key and the verified access.
   * @param shiftId The id of the shift (the path's).
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR` for a body `id` that is not the path's or a date too far ahead; `CONFLICT` (`closed` / `immutable`) for a closed shift; `SERVICE_UNAVAILABLE` when the unique index is not there.
   */
  putShift(ctx: StorePosRecordsContext, shiftId: string, body: ShiftBody, client: ClientContext): Promise<PosRecordWrite<ShiftDetail>>;
  /**
   * Writes a work shift of the point of sale of the key, by the id of the path, like {@link StorePosRecordsService.putShift}: replaced while it is open, never changed once it has an end.
   *
   * @param ctx The store key and the verified access.
   * @param workshiftId The id of the work shift (the path's).
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR` for a body `id` that is not the path's or a date too far ahead; `CONFLICT` (`end` / `immutable`) for a work shift that has ended; `SERVICE_UNAVAILABLE` when the unique index is not there.
   */
  putWorkshift(ctx: StorePosRecordsContext, workshiftId: string, body: WorkshiftBody, client: ClientContext): Promise<PosRecordWrite<WorkshiftView>>;
}

/** What the service needs: the index guard, the repository and the log; the clock can be replaced by tests. */
export interface StorePosRecordsServiceDeps {
  readonly repository?: StorePosRecordsRepository;
  readonly databases: Databases;
  readonly indexes: PosRecordIndexGuard;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** The users the store reads (`GET /store-context/users`): the only ones a declared operator may be. */
  readonly storeUsers: Pick<StoreContextService, 'findUser'>;
  /** The clock in epoch milliseconds. */
  readonly now: () => number;
}

/** How a kind of record is looked up, replaced and shown. */
interface KindRules<View> {
  readonly kind: PosRecordKind;
  /** The fields the lookup of a record by key reads: what the view needs, the fingerprint and the creation instant. */
  readonly projection: Readonly<Record<string, 1>>;
  /** The condition that says a stored record is still open (can be replaced); `null` for a record that is never replaced. */
  readonly open: Filter<Document> | null;
  /** The field named by the `409` of a record that cannot be changed. */
  readonly lockedField: string;
  readonly view: (document: Document) => View;
  /** The action recorded when the record is made and when it is replaced. */
  readonly actions: { readonly created: DataAction; readonly updated: DataAction | null };
  /** The resource type of the entry of the log. */
  readonly resource: string;
}

/** The detail projection of a kind plus the two fields the write reads from `floodCloud`. */
const withCloud = (projection: Readonly<Record<string, 1>>): Readonly<Record<string, 1>> => Object.freeze({ ...projection, 'floodCloud.fingerprint': 1, 'floodCloud.createdAt': 1 });

/** The empty names of the users: a write shows the operator by id. */
const NO_NAMES: ReadonlyMap<string, string> = new Map();

const CLOSURE_RULES: KindRules<ClosureDetail> = {
  kind: 'closure',
  projection: withCloud(CLOSURE_DETAIL_PROJECTION),
  open: null,
  lockedField: 'timestampId',
  view: (document) => closureDetail(document, NO_NAMES),
  actions: { created: 'posClosure.created', updated: null },
  resource: 'posClosure',
};

const SHIFT_RULES: KindRules<ShiftDetail> = {
  kind: 'shift',
  projection: withCloud(SHIFT_DETAIL_PROJECTION),
  open: { closed: { $ne: true } },
  lockedField: 'closed',
  view: (document) => shiftDetail(document, NO_NAMES),
  actions: { created: 'posShift.created', updated: 'posShift.updated' },
  resource: 'posShift',
};

const WORKSHIFT_RULES: KindRules<WorkshiftView> = {
  kind: 'workshift',
  projection: withCloud(WORKSHIFT_PROJECTION),
  open: { end: { $not: { $type: 'date' } } },
  lockedField: 'end',
  view: workshiftView,
  actions: { created: 'posWorkshift.created', updated: 'posWorkshift.updated' },
  resource: 'posWorkshift',
};

/** Whether a failure is the refusal of a duplicate key (a concurrent write of the same request made the record first). */
const isDuplicateKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000;

/** The fingerprint a stored record carries, `null` for anything else. */
const storedFingerprint = (stored: Document): string | null => {
  const cloud = stored['floodCloud'] as { readonly fingerprint?: unknown } | undefined;
  return typeof cloud?.fingerprint === 'string' ? cloud.fingerprint : null;
};

/**
 * Builds the service of the writes of the closures, shifts and work shifts. The group, the company and the point of sale are the ones of the store key, never of the request; the user who stood at the till is declared in the body (`userId`), never used to authorize anything, and saved (and
 * recorded as `operatorId`) only when he is one of the users the store reads, as in the sales: any other id is saved as `null`, and the write goes on.
 *
 * @param deps The collaborators.
 */
export function createStorePosRecordsService(deps: StorePosRecordsServiceDeps): StorePosRecordsService {
  const { indexes, activityLog, logger, storeUsers, now } = deps;
  const repository = deps.repository ?? createStorePosRecordsRepository(deps.databases);

  const identityOf = (ctx: StorePosRecordsContext): RecordIdentity => ({ groupId: ctx.access.groupId, companyId: ctx.store.companyId, placeId: ctx.store.placeId, storeKeyId: ctx.store.keyId });

  /** A date of the request that is too far ahead of the clock is refused. */
  const refuseFuture = (field: string, date: Date | null | undefined): void => {
    if (date !== null && date !== undefined && date.getTime() > now() + FUTURE_TOLERANCE_MS) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field, issue: 'maximum' }] });
    }
  };

  const record = async (ctx: StorePosRecordsContext, client: ClientContext, rules: KindRules<unknown>, action: DataAction, id: ObjectId, operator: ObjectId | null): Promise<void> => {
    try {
      await recordDataChange(activityLog, {
        action,
        actor: { kind: 'store', id: ctx.store.keyId },
        groupId: ctx.access.groupId,
        resource: { type: rules.resource, id: id.toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: operator === null ? {} : { operatorId: operator.toHexString() },
      });
    } catch (error) {
      logger.error('recording the activity of a closure, shift or work shift failed', { error });
    }
  };

  /**
   * The one way a record is written: look it up by its key; make it if it is not there; give it back if it is there as the request says; replace it if it is there, still open and the request differs; refuse otherwise. A concurrent write of the same request is handled by the unique
   * index (the loser looks again), and a record closed between the lookup and the replacement by the condition of the replacement (the loser looks again).
   */
  const write = async <View>(ctx: StorePosRecordsContext, rules: KindRules<View>, key: string, fingerprint: string, build: (created: Date) => Document, operator: ObjectId | null, client: ClientContext): Promise<PosRecordWrite<View>> => {
    if (!(await indexes.ensure(storeCallerOf(ctx.store, null), ctx.access))) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    const caller = storeCallerOf(ctx.store, null);
    const stored = posRecordKey(ctx.store.placeId, key);
    const locked = (): AppError => new AppError('CONFLICT', { details: [{ field: rules.lockedField, issue: 'reused' }] });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = await repository.findByKey(caller, ctx.access, rules.kind, stored, rules.projection);
      if (existing === null) {
        const document = build(new Date(now()));
        try {
          const id = await repository.insert(caller, ctx.access, rules.kind, document);
          await record(ctx, client, rules, rules.actions.created, id, operator);
          return { outcome: 'created', record: rules.view({ ...document, _id: id }) };
        } catch (error) {
          if (!isDuplicateKey(error)) {
            throw error;
          }
          continue;
        }
      }
      if (storedFingerprint(existing) === fingerprint) {
        return { outcome: 'unchanged', record: rules.view(existing) };
      }
      if (rules.open === null) {
        throw locked();
      }
      const created = (existing['floodCloud'] as { readonly createdAt?: unknown } | undefined)?.createdAt;
      const document = build(created instanceof Date ? created : new Date(now()));
      const id = existing['_id'] as ObjectId;
      if (await repository.replaceOpen(caller, ctx.access, rules.kind, id, stored, rules.open, { ...document, floodCloud: { ...(document['floodCloud'] as Document), updatedAt: new Date(now()) }, updateDate: new Date(now()) })) {
        await record(ctx, client, rules, rules.actions.updated!, id, operator);
        return { outcome: 'updated', record: rules.view({ ...document, _id: id }) };
      }
    }
    // Still not settled after two lookups: another write is changing the record. The till sends the same request again.
    throw new AppError('CONFLICT', { details: [{ field: rules.lockedField, issue: 'immutable' }] });
  };

  /** The operator a write keeps: the declared user when he is one of the users the store reads (an inactive one included), `null` for any other id (another group, a trashed user, an id that does not exist). */
  const operatorOf = async (ctx: StorePosRecordsContext, declared: ObjectId): Promise<ObjectId | null> => ((await storeUsers.findUser(ctx.store, ctx.access, declared)) === null ? null : declared);

  /** A body `id` that is not the one of the path is a mistake of the till. */
  const refuseOtherId = (id: string | null | undefined, expected: string): void => {
    if (id !== undefined && id !== null && id !== expected) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'id', issue: 'incorrect' }] });
    }
  };

  return {
    createClosure: async (ctx, body, client) => {
      refuseFuture('date', body.date);
      const operator = await operatorOf(ctx, body.userId);
      return write(ctx, CLOSURE_RULES, body.timestampId, fingerprintOf(body), (created) => buildClosureDocument(body, identityOf(ctx), operator, created), operator, client);
    },

    putShift: async (ctx, shiftId, body, client) => {
      refuseOtherId(body.id, shiftId);
      refuseFuture('start', body.start);
      refuseFuture('end', body.end);
      const operator = await operatorOf(ctx, body.userId);
      return write(ctx, SHIFT_RULES, shiftId, fingerprintOf(body), (created) => buildShiftDocument(shiftId, body, identityOf(ctx), operator, created), operator, client);
    },

    putWorkshift: (ctx, workshiftId, body, client) => {
      refuseOtherId(body.id, workshiftId);
      refuseFuture('start', body.start);
      refuseFuture('end', body.end);
      return write(ctx, WORKSHIFT_RULES, workshiftId, fingerprintOf(body), (created) => buildWorkshiftDocument(workshiftId, body, identityOf(ctx), created), null, client);
    },
  };
}
