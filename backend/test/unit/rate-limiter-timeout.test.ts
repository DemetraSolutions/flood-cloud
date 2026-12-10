import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { DURABLE_RATE_LIMIT_BUCKETS, RATE_LIMIT_MAX_TIME_MS, STATS_UM_FAILURES_DAILY_BUCKET, STORE_CREDIT_DAILY_BUCKET, createRateLimiter } from '../../src/shared/security/rate-limit/rate-limiter.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { testConfig } from '../helpers/app.ts';

const expired = () => new MongoServerError({ message: 'operation exceeded time limit', code: 50 });

function databasesWith(collection: Record<string, (...args: never[]) => Promise<unknown>>): Databases {
  return { common: () => ({ collection: () => collection }) } as never;
}

describe('the time limit of the counters', () => {
  it('is two seconds on the write and on the read, for every rule', async () => {
    assert.equal(RATE_LIMIT_MAX_TIME_MS, 2000);
    const seen: Array<Document | undefined> = [];
    const limiter = createRateLimiter(
      databasesWith({
        findOneAndUpdate: ((_filter: Document, _update: Document, options: Document) => (seen.push(options), Promise.resolve({ count: 1 }))) as never,
        findOne: ((_filter: Document, options: Document) => (seen.push(options), Promise.resolve(null))) as never,
      }),
    );
    await limiter.consume('a', 'k', 5);
    await limiter.consume('a', 'k', 5, 3600);
    await limiter.peek('a', 'k', 5);
    assert.deepEqual(seen.map((options) => options?.['maxTimeMS']), [2000, 2000, 2000]);
  });

  it('lets the expiry propagate as any failure of the store: the request fails closed (500 by the central handler)', async () => {
    const limiter = createRateLimiter(databasesWith({ findOneAndUpdate: (() => Promise.reject(expired())) as never, findOne: (() => Promise.reject(expired())) as never }));
    await assert.rejects(limiter.consume('a', 'k', 5), (error) => error instanceof MongoServerError && error.code === 50);
    await assert.rejects(limiter.peek('a', 'k', 5), (error) => error instanceof MongoServerError && error.code === 50);
  });
});

describe('the write concern of the counters', () => {
  const recording = () => {
    const opened: Array<[string, Document | undefined]> = [];
    const collection = { findOneAndUpdate: () => Promise.resolve({ count: 1 }), findOne: () => Promise.resolve(null) };
    const databases = { common: () => ({ collection: (name: string, options?: Document) => (opened.push([name, options]), collection) }) } as never as Databases;
    return { opened, limiter: createRateLimiter(databases) };
  };

  it('is the primary alone for the counters of every request, set on the collection handle', async () => {
    const { opened, limiter } = recording();
    for (const bucket of ['api:user', 'api-hour:user', 'api-day:user', 'api:store', 'public:key', 'public:quota', 'login:username', 'auth-fail:ip']) {
      await limiter.consume(bucket, 'k', 5);
    }
    assert.equal(opened.length, 8);
    for (const [name, options] of opened) {
      assert.deepEqual([name, options], ['rateLimits', { writeConcern: { w: 1 } }]);
    }
  });

  it('stays the majority of the client for the counters that lock after failed attempts or cap a sum of money', async () => {
    assert.deepEqual([...DURABLE_RATE_LIMIT_BUCKETS].sort(), ['stats-um-fail-day:user', 'storeCreditDaily:key']);
    // The names have one definition, which the rule of the wrong PINs and the audit of the credit of the stores use: a rename cannot leave the set behind.
    assert.deepEqual([STATS_UM_FAILURES_DAILY_BUCKET, STORE_CREDIT_DAILY_BUCKET], ['stats-um-fail-day:user', 'storeCreditDaily:key']);
    assert.ok(DURABLE_RATE_LIMIT_BUCKETS.has(createRateLimitRules(testConfig()).statsUmFailuresPerUserDaily.bucket));
    const { opened, limiter } = recording();
    for (const bucket of DURABLE_RATE_LIMIT_BUCKETS) {
      await limiter.consume(bucket, 'k', 5, 86_400, 3);
    }
    assert.deepEqual(opened, [['rateLimits', {}], ['rateLimits', {}]], 'no override: the write concern of the client applies');
  });
});
