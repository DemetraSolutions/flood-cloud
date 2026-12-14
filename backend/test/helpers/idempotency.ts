import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';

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
