import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { ActivityEntry } from '../../src/shared/activity-log/activity-log.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { createLogger } from '../../src/shared/logging/logger.ts';
import { createStatsUmService } from '../../src/modules/stats/stats-um.service.ts';
import { principalOf } from '../helpers/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import type { RateLimiter } from '../../src/shared/security/rate-limit/rate-limiter.ts';
import type { RateLimitRule } from '../../src/shared/security/rate-limit/rate-limit.ts';

const PIN = String(randomInt(100_000, 999_999));
const NOW = Date.parse('2026-11-30T10:00:00.000Z');
const principal = principalOf('SA', { groupId: fixtureId('group', 1) });
const client = { requestId: 'req-1', ip: '203.0.113.7', userAgent: null };
const session = new ObjectId();
const failureRule: RateLimitRule = { bucket: 'stats-um-fail-day:user', limit: 3, windowSeconds: 86_400, key: () => null };

function build(options: { stored?: string | null; sessionLives?: boolean; ttlMinutes?: number; limiter?: Pick<RateLimiter, 'peek' | 'consume'> } = {}) {
  const sets: Array<{ userId: ObjectId; id: ObjectId; until: Date | null }> = [];
  const log = memoryActivityLog();
  let pinReads = 0;
  const limiter = memoryRateLimiter();
  const service = createStatsUmService({
    users: { findPin: async () => ((pinReads += 1), options.stored === undefined ? PIN : options.stored) },
    sessions: { setStatsUm: async (userId, id, until) => (sets.push({ userId, id, until }), options.sessionLives !== false) },
    activityLog: log,
    rateLimiter: options.limiter ?? limiter,
    failureRule,
    ttlMinutes: options.ttlMinutes ?? 240,
    now: () => NOW,
  });
  return { service, sets, log, limiter, pinReads: () => pinReads };
}
const fail = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};
const summary = (entries: readonly ActivityEntry[]) => entries.map((entry) => [entry.action, entry.outcome]);

describe('the UM service', () => {
  it('grants the elevation to the session for the configured time and records it without the PIN', async () => {
    const { service, sets, log } = build({ ttlMinutes: 7 });
    const until = new Date(NOW + 7 * 60_000);
    assert.deepEqual(await service.enable(principal, session, { pin: PIN }, client), { expiresAt: until.toISOString() });
    assert.deepEqual(sets, [{ userId: principal.userId, id: session, until }]);
    assert.deepEqual(summary(log.entries), [['stats.umEnabled', 'success']]);
    assert.deepEqual(log.entries[0]!.metadata, { expiresAt: until.toISOString() });
    assert.equal(JSON.stringify(log.entries).includes(PIN), false);
  });

  it('refuses a wrong PIN, one of another length and a user with no PIN with the same error, writes nothing and records the refusal', async () => {
    for (const [stored, pin] of [[PIN, '000'], [PIN, `${PIN}0`], [PIN, PIN.slice(0, 3)], [null, PIN], [null, '000'], ['', '000']] as const) {
      const { service, sets, log } = build({ stored });
      const error = await fail(service.enable(principal, session, { pin }, client));
      assert.deepEqual([error.code, error.status, error.message], ['UM_PIN_INVALID', 403, 'PIN not valid']);
      assert.deepEqual(sets, []);
      assert.deepEqual(summary(log.entries), [['stats.umDenied', 'denied']]);
      assert.deepEqual(log.entries[0]!.metadata, undefined);
      assert.equal(JSON.stringify(log.entries).includes(PIN), false);
    }
  });

  it('counts only the wrong PINs, against the user, in the daily counter of the rule', async () => {
    const { service, limiter } = build();
    await service.enable(principal, session, { pin: PIN }, client);
    assert.deepEqual(limiter.calls, []);
    await fail(service.enable(principal, session, { pin: '000' }, client));
    assert.deepEqual(limiter.calls, [{ bucket: 'stats-um-fail-day:user', key: principal.userId.toHexString(), limit: 3 }]);
    assert.deepEqual(limiter.peeks.map((peek) => peek.bucket), ['stats-um-fail-day:user', 'stats-um-fail-day:user']);
  });

  it('locks the modality for the day at the last wrong PIN allowed: one alert, then 429 without comparing even the right PIN', async () => {
    const { service, sets, log, pinReads } = build();
    for (let n = 0; n < 3; n += 1) {
      assert.equal((await fail(service.enable(principal, session, { pin: '000' }, client))).code, 'UM_PIN_INVALID');
    }
    assert.deepEqual(summary(log.entries), [['stats.umDenied', 'denied'], ['stats.umDenied', 'denied'], ['stats.umDenied', 'denied'], ['stats.umLocked', 'denied']]);
    assert.deepEqual(log.entries[3]!.metadata, { lockedUntil: new Date(NOW + 30_000).toISOString() });
    assert.deepEqual([log.entries[3]!.category, log.entries[3]!.resource], ['security', { type: 'user', id: principal.userId.toHexString() }]);
    const reads = pinReads();
    const locked = await fail(service.enable(principal, session, { pin: PIN }, client));
    assert.deepEqual([locked.code, locked.status, locked.headers?.['Retry-After']], ['RATE_LIMITED', 429, '30']);
    assert.equal(pinReads(), reads);
    assert.deepEqual(sets, []);
    assert.equal(log.entries.length, 4);
    assert.equal(JSON.stringify(log.entries).includes(PIN), false);
  });

  it('raises no second alert for a wrong PIN that raced past the last one allowed', async () => {
    const racing: Pick<RateLimiter, 'peek' | 'consume'> = {
      peek: async (_bucket, _key, limit) => ({ allowed: true, limit, remaining: 1, resetSeconds: 10, firstExcess: false }),
      consume: async (_bucket, _key, limit) => ({ allowed: false, limit, remaining: 0, resetSeconds: 10, firstExcess: false }),
    };
    const { service, log } = build({ limiter: racing });
    assert.equal((await fail(service.enable(principal, session, { pin: '000' }, client))).code, 'UM_PIN_INVALID');
    assert.deepEqual(summary(log.entries), [['stats.umDenied', 'denied']]);
  });

  it('is 401 when the session is gone by the time it writes, and records nothing as granted', async () => {
    const enabling = build({ sessionLives: false });
    assert.equal((await fail(enabling.service.enable(principal, session, { pin: PIN }, client))).code, 'UNAUTHENTICATED');
    assert.deepEqual(enabling.log.entries, []);
    const disabling = build({ sessionLives: false });
    assert.equal((await fail(disabling.service.disable(principal, session, client))).code, 'UNAUTHENTICATED');
    assert.deepEqual(disabling.log.entries, []);
  });

  it('turns the elevation off for the session and records it, also without the group of the user and the address of the client', async () => {
    const { service, sets, log } = build();
    await service.disable(principal, session, client);
    assert.deepEqual(sets, [{ userId: principal.userId, id: session, until: null }]);
    assert.deepEqual(summary(log.entries), [['stats.umDisabled', 'success']]);
    assert.deepEqual([log.entries[0]!.requestId, log.entries[0]!.ip, log.entries[0]!.groupId?.toHexString(), log.entries[0]!.resource], ['req-1', '203.0.113.7', fixtureId('group', 1).toHexString(), { type: 'user', id: principal.userId.toHexString() }]);
    const platform = principalOf('PSA');
    await service.disable(platform, session, { requestId: 'req-2', ip: null, userAgent: null });
    assert.deepEqual([log.entries[1]!.groupId, log.entries[1]!.ip], [undefined, undefined]);
  });
});

describe('the logger and the PIN', () => {
  it('redacts a field named pin wherever it is, so a PIN that reached a log call would never be written', () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (line) => lines.push(line) });
    logger.info('a request', { pin: PIN, body: { pin: PIN, other: 1 }, nested: [{ PIN }] });
    assert.equal(lines.join('').includes(PIN), false);
    assert.match(lines.join(''), /\[REDACTED\]/);
  });
});
