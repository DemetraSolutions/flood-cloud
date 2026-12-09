import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { QUEUE_STATE_PROJECTION, queueRecordStateOf } from '../../db/queue-record-rules.ts';
import type { QueueRecordState } from '../../db/queue-record-rules.ts';
import { AppError } from '../../shared/http/errors.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { assertVerifiedGroupAccess } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/** Most ids of documents with an error one read of the queue gives; more means the filters are too wide (`413`). */
export const MAX_QUEUE_ERROR_IDS = 2000;

/** Longest code and message of an error of the queue the detail of a document shows. */
const MAX_CODE = 50;
const MAX_MESSAGE = 2000;

/** The condition on the queue for an `error` that is a value (a `null` is no error). */
const HAS_ERROR: Filter<Document> = { error: { $exists: true, $ne: null } };

/** The last error of a document in the send queue: the code and the message of the provider, never its raw answer. */
export interface QueueError {
  readonly code: string | null;
  readonly message: string | null;
}

/** The reads of the legacy send queue the documents of a group need. Every one is bounded by the group of the caller. */
export interface DocumentsQueue {
  /**
   * Which of some documents of the group have an error in the queue.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The documents, at most a page.
   * @returns The hexadecimal ids of the ones with an error.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  withError(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Set<string>>;
  /**
   * The documents of the group of one type that have an error in the queue, in a period: the ids the filter `sendState=error` adds to the states of sending.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param type The fiscal type (`invoice`, `credit-note`).
   * @param period The period of the request; an open end is not bounded.
   * @returns The ids, at most {@link MAX_QUEUE_ERROR_IDS}.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when there are more; `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  errorIds(principal: ScopeHolder, access: GroupAccess, type: string, period: { readonly from?: Date | undefined; readonly to?: Date | undefined }): Promise<ObjectId[]>;
  /**
   * The error of the record of a document in the queue.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id The document.
   * @returns The code and the message, `null` when the record has no error (or there is no record).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  lastError(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<QueueError | null>;
  /**
   * The state of the record of a document in the queue, for what the detail offers (a hint: the actions themselves are decided atomically when they are made, and the read goes to the analytics node, which may be a little behind).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id The document.
   * @returns The facts of the record the rules of `queue-record-rules.ts` read; `null` when there is no record.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  state(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<QueueRecordState | null>;
}

/** A stored text trimmed and cut, `null` when it is not one or is empty. */
function textOf(value: unknown, max: number): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text.slice(0, max);
}

/**
 * Builds the reads of the send queue. The queue is read through `Databases.queue()`, which offers reads only: nothing is written, no index is created (the queue has only `_id`: every query has `maxTimeMS`, a limit and a projection), and an absent database or collection reads as
 * empty. Every read is bounded by the group of the verified access: a record of another group is never read, whatever its `_id`.
 *
 * @param databases Database accessor.
 */
export function createDocumentsQueue(databases: Databases): DocumentsQueue {
  const queue = () => databases.queue().collection('documents');
  return {
    withError: async (principal, access, ids) => {
      assertVerifiedGroupAccess(principal, access);
      if (ids.length === 0) {
        return new Set();
      }
      const found = await bounded(() => queue().find({ $and: [{ groupId: access.groupId, _id: { $in: [...ids] } }, HAS_ERROR] }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Set(found.map((record) => (record['_id'] as ObjectId).toHexString()));
    },

    errorIds: async (principal, access, type, period) => {
      assertVerifiedGroupAccess(principal, access);
      const date = { ...(period.from === undefined ? {} : { $gte: period.from }), ...(period.to === undefined ? {} : { $lt: period.to }) };
      const found = await bounded(() =>
        queue()
          .find({ $and: [{ groupId: access.groupId, type, _id: { $type: 'objectId' } }, HAS_ERROR, ...(Object.keys(date).length === 0 ? [] : [{ date }])] }, { projection: { _id: 1 }, sort: { _id: -1 }, limit: MAX_QUEUE_ERROR_IDS + 1, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      if (found.length > MAX_QUEUE_ERROR_IDS) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `More than ${String(MAX_QUEUE_ERROR_IDS)} documents have an error: narrow the period` });
      }
      return found.map((record) => record['_id'] as ObjectId);
    },

    lastError: async (principal, access, id) => {
      assertVerifiedGroupAccess(principal, access);
      const record = await bounded(() => queue().findOne({ $and: [{ groupId: access.groupId, _id: id }, HAS_ERROR] }, { projection: { error: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      if (record === null) {
        return null;
      }
      const stored: unknown = record['error'];
      if (typeof stored === 'string') {
        return { code: null, message: textOf(stored, MAX_MESSAGE) };
      }
      // Whatever the legacy stored, only the two fields are read from it (a list or a number has neither).
      const fields = Object(stored) as Record<string, unknown>;
      return { code: textOf(fields['errorCode'], MAX_CODE), message: textOf(fields['errorDescription'], MAX_MESSAGE) };
    },

    state: async (principal, access, id) => {
      assertVerifiedGroupAccess(principal, access);
      const record = await bounded(() => queue().findOne({ groupId: access.groupId, _id: id }, { projection: { ...QUEUE_STATE_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS }));
      return record === null ? null : queueRecordStateOf(record);
    },
  };
}
