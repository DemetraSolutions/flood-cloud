import type { Document, Filter, ObjectId } from 'mongodb';

/**
 * When a record of the send queue (`<prefix><env>_queue.documents`) may be taken out by this backend (`doc/Tasks.md` step DOC4c). The consumer is the e-invoicing worker: it claims a record with a lease, marks it `uploading` before it calls the provider, writes `sent` and `hubId` when the
 * provider took the file, and keeps a record with an `error` when the file was refused. The rules below are the contract with that state machine, in two forms that must say the same thing: a MongoDB filter, the **authority** (the delete is atomic with the claim of the worker, so a record
 * that is claimed a moment later is never taken out), and a plain function over a read of the record, for what the screen offers.
 *
 * @module
 */

/** Why a record is taken out: `resend` to make the document go out again (a modification or a retry), `manual` when the document is handled by hand and the worker must forget it. */
export type QueueWithdrawMode = 'resend' | 'manual';

/** The facts of a record the rules are about: nothing else of it is read. */
export interface QueueRecordState {
  /** The provider took the file: `hubId` is set. */
  readonly uploaded: boolean;
  /** `sent` is set (the worker writes it with `hubId`). */
  readonly sent: boolean;
  /** The record carries an `error` (the worker or the legacy kept it as refused or failed). */
  readonly hasError: boolean;
  /** The `error` is the rate limit of the provider (`errorCode` {@link LEGACY_RETRIED_ERROR}), which the legacy engine picks up again: the record is still waiting to be sent. */
  readonly retried: boolean;
  /** `worker.state`, `null` for a record the worker never claimed (and the legacy ones). */
  readonly workerState: string | null;
  /** `worker.leaseUntil`; `null` when the record has none. */
  readonly leaseUntil: Date | null;
}

/** The `errorCode` the legacy engine (`CronEngine`, which still consumes the queue next to the worker) leaves on a record it will upload again: the rate limit of the provider. */
export const LEGACY_RETRIED_ERROR = '0099';

/** The fields of a record the rules read: the projection of the read of {@link QueueRecordState}. */
export const QUEUE_STATE_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ hubId: 1, sent: 1, error: 1, 'worker.state': 1, 'worker.leaseUntil': 1 });

/** The state of a stored record, from the fields of {@link QUEUE_STATE_PROJECTION}. */
export function queueRecordStateOf(record: Document): QueueRecordState {
  const worker = typeof record['worker'] === 'object' && record['worker'] !== null ? (record['worker'] as Document) : null;
  const state: unknown = worker?.['state'];
  const lease: unknown = worker?.['leaseUntil'];
  const error: unknown = record['error'];
  return {
    uploaded: record['hubId'] !== undefined,
    sent: record['sent'] !== undefined,
    hasError: error !== undefined && error !== null,
    retried: typeof error === 'object' && error !== null && (error as Document)['errorCode'] === LEGACY_RETRIED_ERROR,
    // A `worker` that is not an object, or has no known state, is a record being worked on in a way these rules do not know: it is never taken out.
    workerState: record['worker'] === undefined ? null : typeof state === 'string' ? state : '',
    leaseUntil: lease instanceof Date ? lease : null,
  };
}

/**
 * The filter a record must match to be taken out. A record is **never** taken out while it may be at the provider or be worked on:
 * - never claimed by the worker (`worker` absent): the legacy engine, which still consumes the queue, reads such a record **without claiming it**, uploads it and only then writes `sent` and `hubId`, and keeps asking the provider about every record with `hubId` (writing the state of
 *   the group's document and deleting the record when it ends). So `resend` takes such a record out only when it never reached the provider (no `hubId`, no `sent`) and carries an `error` no consumer picks up again (not the rate limit {@link LEGACY_RETRIED_ERROR}, which the legacy
 *   engine retries): a new record with the same `_id` is never written under an upload or a status check of the legacy engine. `manual` (which only stops the tracking: no second upload) takes out one with an `error`, or one that never went to the provider (the decision of the user:
 *   an invoice still in the queue may be handled by hand; the residual race with an upload of the legacy engine in progress is in `doc/Security-Model.md`);
 * - `failed` (the file was never sent: validation, refused by the provider) and `done` (the status job finished it with an error): free once the lease is over, whatever `hubId` says;
 * - `claimed` without `hubId` and with the lease over: the worker took it and never started the upload, and the claim is atomic with this delete;
 * - for `manual` also `review` with a `hubId`: the worker stopped asking the provider about it for good.
 *
 * Never: `uploading` (the file may have gone out), `uploaded` (the worker is asking the provider about it), `review` without `hubId` (a file that may have been sent), and anything with a lease that has not ended.
 *
 * @param id The `_id` of the record (the one of the document).
 * @param mode Why the record is taken out.
 * @param now The instant the lease is compared with.
 */
export function withdrawFilter(id: ObjectId, mode: QueueWithdrawMode, now: Date): Filter<Document> {
  const leaseOver: Filter<Document>[] = [{ 'worker.leaseUntil': null }, { 'worker.leaseUntil': { $lte: now } }];
  const branches: Filter<Document>[] = [
    mode === 'resend'
      ? { worker: { $exists: false }, hubId: { $exists: false }, sent: { $exists: false }, error: { $exists: true, $ne: null }, 'error.errorCode': { $ne: LEGACY_RETRIED_ERROR } }
      : { worker: { $exists: false }, $or: [{ error: { $exists: true, $ne: null } }, { hubId: { $exists: false }, sent: { $exists: false } }] },
    { 'worker.state': { $in: ['failed', 'done'] }, $or: leaseOver },
    { 'worker.state': 'claimed', hubId: { $exists: false }, sent: { $exists: false }, 'worker.leaseUntil': { $lte: now } },
    ...(mode === 'manual' ? [{ 'worker.state': 'review', hubId: { $exists: true }, $or: leaseOver }] : []),
  ];
  return { _id: id, $or: branches };
}

/**
 * The same rule as {@link withdrawFilter}, over a record that was read: whether the record could be taken out now.
 *
 * @param record The state of the record; `null` for no record (nothing stops a document without one).
 * @param mode Why the record would be taken out.
 * @param now The instant the lease is compared with.
 */
export function isWithdrawable(record: QueueRecordState | null, mode: QueueWithdrawMode, now: Date): boolean {
  if (record === null) {
    return true;
  }
  const leaseOver = record.leaseUntil === null || record.leaseUntil.getTime() <= now.getTime();
  switch (record.workerState) {
    case null:
      return mode === 'manual' ? record.hasError || (!record.uploaded && !record.sent) : !record.uploaded && !record.sent && record.hasError && !record.retried;
    case 'failed':
    case 'done':
      return leaseOver;
    case 'claimed':
      return !record.uploaded && !record.sent && record.leaseUntil !== null && record.leaseUntil.getTime() <= now.getTime();
    case 'review':
      return mode === 'manual' && record.uploaded && leaseOver;
    default:
      return false;
  }
}
