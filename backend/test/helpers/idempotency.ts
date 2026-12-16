import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS, IDEMPOTENCY_TTL_MS } from '../../src/shared/http/idempotency.ts';

/**
 * Waits until the record of an `Idempotency-Key` is finished and returns it. The answer reaches the client just before the record is closed, so a test that reads it, or repeats the request, right after the answer would race with it.
 *
 * @param databases The databases of the test.
 * @param key The `Idempotency-Key` the request was sent with.
 */
export async function finishedIdempotencyRecord(databases: Databases, key: string): Promise<Document> {
  const records = databases.common().collection('idempotencyKeys');
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const record = await records.findOne({ key, state: 'done' });
    if (record !== null) {
      return record;
    }
    await pause(10);
  }
  return assert.fail('the record of the Idempotency-Key was never finished');
}

/**
 * Turns the finished record of an `Idempotency-Key` back into a request that never finished (the answer was lost or the request stalled after it wrote), with the expiry the store gave it when it began: the whole TTL for a pinned key
 * (`inProgressNeverExpires`), five minutes for an ordinary one. A test then advances the clock past the five minutes and repeats the request: a pinned key answers `409` `pending`, an ordinary one would run the write again.
 *
 * @param databases The databases of the test.
 * @param key The `Idempotency-Key` the request was sent with.
 * @returns Whether the record was pinned.
 */
export async function stallIdempotencyRecord(databases: Databases, key: string): Promise<boolean> {
  const record = await finishedIdempotencyRecord(databases, key);
  const pinned = record['pinned'] === true;
  await databases.common().collection('idempotencyKeys').updateOne(
    { _id: record['_id'] },
    { $set: { state: 'inProgress', expiresAt: new Date((record['createdAt'] as Date).getTime() + (pinned ? IDEMPOTENCY_TTL_MS : IDEMPOTENCY_IN_PROGRESS_MS)) }, $unset: { response: '' } },
  );
  return pinned;
}
