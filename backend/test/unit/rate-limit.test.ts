import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { ObjectId } from 'mongodb';
import { defineRoute, mountRoutes } from '../../src/shared/http/routes.ts';
import { rateLimit } from '../../src/shared/security/rate-limit/rate-limit.ts';
import type { RateLimitRule } from '../../src/shared/security/rate-limit/rate-limit.ts';
import type { RateLimiter } from '../../src/shared/security/rate-limit/rate-limiter.ts';
import { SEARCH_REQUESTS_PER_MINUTE, createRateLimitRules, isIndexedSort } from '../../src/shared/security/rate-limit/rules.ts';
import { memoryRateLimitMount, memoryRateLimiter } from '../helpers/activity.ts';
import { testConfig } from '../helpers/app.ts';

const rules = createRateLimitRules(testConfig());

describe('createRateLimitRules', () => {
  it('builds the eighty-five rules from the thresholds', () => {
    assert.deepEqual(
      Object.values(rules).map(({ bucket, limit }) => [bucket, limit]),
      [['login:username', 5], ['login:ip', 15], ['auth-fail:ip', 300], ['auth-fail:partner:ip', 300], ['partner-token:ip', 60], ['partner-token:integrator', 30], ['integrator-password:user', 5], ['integratorAdmin:user', 20], ['auth-fail:public:ip', 300], ['refresh:ip', 30], ['usernameCheck:user', 15], ['user-credentials:user', 20], ['password-change:user', 5], ['client-errors:user', 30], ['media-upload:user', 30], ['media-upload-day:user', 300], ['media-upload-day:group', 2000], ['diagnostics-export:user', 5],
      ['error-documents-export:user', 5], ['rooms-log:user', 60], ['rooms-log-export:user', 5], ['documents-export:user', 5], ['lot-reports:user', 60], ['documents-preview:user', 60], ['warehouse-write:user', 60], ['tobaccos-import:user', 5], ['cerved-lookup:user', 10], ['cerved-lookup-day:user', 200], ['api:user', 300], ['api-hour:user', 2000], ['api-day:user', 10000], ['api:store', 600], ['store-catalog-write:store', 120], ['store-sales-write:store', 600], ['store-table-reservations-write:store', 120], ['store-table-payments-write:store', 120], ['store-table-states-write:store', 300], ['store-warehouse-write:store', 120], ['store-stream:store', 10], ['store-integration-orders-write:store', 300], ['public-catalog-write:key', 60], ['public-orders-write:key', 120], ['public-orders:place', 60], ['public-orders:key-place', 30], ['public-reservations-write:key', 60], ['public-reservations:place', 60], ['public-reservations:key-place', 30], ['table-payments-write:integrator', 120], ['table-payments:integrator-place', 60], ['table-payments:place', 240], ['table-payments-read:integrator', 600], ['storeActivation:ip', 10], ['storeKeyAdmin:user', 20], ['apiKeyAdmin:user', 20], ['integrationKeyRead:user', 30], ['countriesAdmin:user', 30], ['trashAdmin:user', 30], ['contact-delete:user', 60], ['table-states-clear:user', 10], ['activationsAdmin:user', 30], ['activations-export:user', 5], ['stats:user', 30], ['stats-export:user', 6], ['crm:user', 20], ['mcp-trends:user', 10], ['mcp-trends-day:user', 200], ['deferred-invoices:user', 6], ['crm-export:user', 6], ['crm-write:user', 30], ['search:user', 60], ['bulk-write:user', 20], ['computed-sort:user', 30], ['home:user', 60], ['flite-write:user', 30], ['calendar-availability:user', 120], ['calendar-write:user', 60], ['stats-um:user', 5], ['stats-um-fail-day:user', 10], ['auth-fail:mcp:ip', 300], ['mcp:token', 60], ['mcp-token-create:user', 10], ['mcp-token-password:user', 5], ['oauth-register:ip', 300], ['oauth-register-day:all', 5000], ['oauth-authorize:ip', 60], ['oauth-token:client', 120], ['oauth-revoke:client', 120], ['auth-fail:oauth:ip', 300], ['oauth-consent:user', 20]],
    );
    // The key of the tokens per integrator is never derived from the request: the endpoint consumes it with the id of the verified integrator.
    assert.equal(rules.partnerTokenPerIntegrator.key({} as never, {} as never), null);
    const custom = createRateLimitRules(testConfig({ RATE_LIMIT_LOGIN_PER_USERNAME: '7', RATE_LIMIT_API_PER_USER: '9', RATE_LIMIT_MEDIA_UPLOAD_PER_USER: '4', RATE_LIMIT_MEDIA_UPLOAD_PER_USER_DAILY: '8', RATE_LIMIT_MEDIA_UPLOAD_PER_GROUP_DAILY: '9' }));
    assert.deepEqual([custom.loginPerUsername.limit, custom.apiPerUser.limit, custom.mediaUploadPerUser.limit], [7, 9, 4]);
    const sustained = createRateLimitRules(testConfig({ RATE_LIMIT_API_PER_USER: '10', RATE_LIMIT_API_PER_USER_HOUR: '11', RATE_LIMIT_API_PER_USER_DAY: '22' }));
    assert.deepEqual([sustained.apiPerUserHour.limit, sustained.apiPerUserDay.limit, sustained.apiPerUserHour.windowSeconds, sustained.apiPerUserDay.windowSeconds], [11, 22, 3600, 86400]);
    assert.deepEqual([custom.mediaUploadPerUserDaily.limit, custom.mediaUploadPerGroupDaily.limit, custom.mediaUploadPerUserDaily.windowSeconds, custom.mediaUploadPerGroupDaily.windowSeconds], [8, 9, 86400, 86400]);
    const crmCaller = { locals: { auth: { userId: { toHexString: () => 'u1' } } } } as never;
    assert.deepEqual([rules.crmPerUser.bucket, rules.crmPerUser.limit, rules.crmPerUser.key({} as never, crmCaller), rules.crmPerUser.key({} as never, { locals: {} } as never)], ['crm:user', 20, 'u1', null]);
    assert.deepEqual([rules.crmExportPerUser.bucket, rules.crmExportPerUser.limit, rules.crmExportPerUser.key({} as never, crmCaller), rules.crmExportPerUser.key({} as never, { locals: {} } as never)], ['crm-export:user', 6, 'u1', null]);
    assert.deepEqual([rules.deferredInvoicesPerUser.bucket, rules.deferredInvoicesPerUser.limit, rules.deferredInvoicesPerUser.key({} as never, crmCaller), rules.deferredInvoicesPerUser.key({} as never, { locals: {} } as never)], ['deferred-invoices:user', 6, 'u1', null]);
    assert.deepEqual([rules.crmWritePerUser.bucket, rules.crmWritePerUser.limit, rules.crmWritePerUser.key({} as never, crmCaller), rules.crmWritePerUser.key({} as never, { locals: {} } as never)], ['crm-write:user', 30, 'u1', null]);
    assert.deepEqual([rules.searchPerUser.bucket, rules.searchPerUser.limit, rules.searchPerUser.key({} as never, crmCaller), rules.searchPerUser.key({} as never, { locals: {} } as never)], ['search:user', SEARCH_REQUESTS_PER_MINUTE, 'u1', null]);
    assert.deepEqual([rules.calendarAvailabilityPerUser.bucket, rules.calendarAvailabilityPerUser.limit, rules.calendarAvailabilityPerUser.key({} as never, crmCaller), rules.calendarAvailabilityPerUser.key({} as never, { locals: {} } as never)], ['calendar-availability:user', 120, 'u1', null]);
    assert.deepEqual([rules.bulkWritePerUser.bucket, rules.bulkWritePerUser.limit, rules.bulkWritePerUser.key({} as never, crmCaller), rules.bulkWritePerUser.key({} as never, { locals: {} } as never)], ['bulk-write:user', 20, 'u1', null]);
    assert.deepEqual([rules.homePerUser.bucket, rules.homePerUser.limit, rules.homePerUser.key({} as never, crmCaller), rules.homePerUser.key({} as never, { locals: {} } as never)], ['home:user', 60, 'u1', null]);
    // The pages of the large lists count only when they are sorted by anything but the indexed date (a repeated or unknown `sort` counts too: it is read before the validation).
    const sorted = (sort: unknown, res: never = crmCaller) => rules.computedSortPerUser.key({ query: sort === undefined ? {} : { sort } } as never, res);
    assert.deepEqual([rules.computedSortPerUser.bucket, rules.computedSortPerUser.limit], ['computed-sort:user', 30]);
    assert.deepEqual([sorted(undefined), sorted('date'), sorted('-date'), sorted('start'), sorted('-start')], [null, null, null, null, null]);
    assert.deepEqual([sorted('total'), sorted('-number'), sorted('dates'), sorted(['date', 'date']), sorted('total', { locals: {} } as never)], ['u1', 'u1', 'u1', 'u1', null]);
    assert.deepEqual([isIndexedSort(undefined), isIndexedSort('-start'), isIndexedSort('lineCount'), isIndexedSort(1)], [true, true, false, false]);
    assert.deepEqual([rules.calendarWritePerUser.bucket, rules.calendarWritePerUser.limit, rules.calendarWritePerUser.key({} as never, crmCaller), rules.calendarWritePerUser.key({} as never, { locals: {} } as never)], ['calendar-write:user', 60, 'u1', null]);
    assert.equal(rules.storeCatalogWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k1' } } } } as never), 'k1');
    assert.equal(rules.storeCatalogWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.equal(rules.storeSalesWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k2' } } } } as never), 'k2');
    assert.equal(rules.storeSalesWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeSalesWritePerStore.bucket, rules.storeSalesWritePerStore.limit], ['store-sales-write:store', 600]);
    assert.equal(rules.storeTableStatesWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k3' } } } } as never), 'k3');
    assert.equal(rules.storeTableStatesWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeTableStatesWritePerStore.bucket, rules.storeTableStatesWritePerStore.limit], ['store-table-states-write:store', 300]);
    assert.equal(rules.storeWarehouseWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k4' } } } } as never), 'k4');
    assert.equal(rules.storeWarehouseWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeWarehouseWritePerStore.bucket, rules.storeWarehouseWritePerStore.limit], ['store-warehouse-write:store', 120]);
    assert.equal(rules.storeIntegrationOrdersWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k4' } } } } as never), 'k4');
    assert.equal(rules.storeIntegrationOrdersWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeIntegrationOrdersWritePerStore.bucket, rules.storeIntegrationOrdersWritePerStore.limit], ['store-integration-orders-write:store', 300]);
    assert.equal(rules.storeTableReservationsWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k4' } } } } as never), 'k4');
    assert.equal(rules.storeTableReservationsWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeTableReservationsWritePerStore.bucket, rules.storeTableReservationsWritePerStore.limit], ['store-table-reservations-write:store', 120]);
    assert.equal(rules.storeTablePaymentsWritePerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k5' } } } } as never), 'k5');
    assert.equal(rules.storeTablePaymentsWritePerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeTablePaymentsWritePerStore.bucket, rules.storeTablePaymentsWritePerStore.limit], ['store-table-payments-write:store', 120]);
    assert.equal(rules.storeStreamPerStore.key({} as never, { locals: { store: { keyId: { toHexString: () => 'k5' } } } } as never), 'k5');
    assert.equal(rules.storeStreamPerStore.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.storeStreamPerStore.bucket, rules.storeStreamPerStore.limit], ['store-stream:store', 10]);
    assert.equal(rules.publicCatalogWritePerKey.key({} as never, { locals: { apiKey: { keyId: { toHexString: () => 'p1' } } } } as never), 'p1');
    assert.equal(rules.publicCatalogWritePerKey.key({} as never, { locals: {} } as never), null);
    assert.equal(rules.publicOrdersWritePerKey.key({} as never, { locals: { apiKey: { keyId: { toHexString: () => 'p2' } } } } as never), 'p2');
    assert.equal(rules.publicOrdersWritePerKey.key({} as never, { locals: {} } as never), null);
    assert.equal(rules.publicReservationsWritePerKey.key({} as never, { locals: { apiKey: { keyId: { toHexString: () => 'p3' } } } } as never), 'p3');
    assert.equal(rules.publicReservationsWritePerKey.key({} as never, { locals: {} } as never), null);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY: '7', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '8' })).publicOrdersWritePerKey.limit, 7);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY: '7', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '8' })).publicOrdersPerPlace.limit, 8);
    const reservations = createRateLimitRules(testConfig({ RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY: '6', RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE: '8', RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE: '4' }));
    assert.deepEqual([reservations.publicReservationsWritePerKey.limit, reservations.publicReservationsPerPlace, reservations.publicReservationsPerKeyPlace], [6, { bucket: 'public-reservations:place', limit: 8 }, { bucket: 'public-reservations:key-place', limit: 4 }]);
    assert.equal(rules.mediaUploadPerGroupDaily.needsGroup, true);
    const res = (groupAccess?: { groupId: { toHexString(): string } }) => ({ locals: { groupAccess } }) as never;
    assert.equal(rules.mediaUploadPerGroupDaily.key({} as never, res({ groupId: { toHexString: () => 'abc' } })), 'abc');
    assert.equal(rules.mediaUploadPerGroupDaily.key({} as never, res()), null);
    assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.apiPerUser));
    const tuned = createRateLimitRules(testConfig({ RATE_LIMIT_API_PER_STORE: '11', RATE_LIMIT_STORE_ACTIVATION_PER_IP: '3', RATE_LIMIT_STORE_KEY_ADMIN_PER_USER: '4' }));
    assert.deepEqual([tuned.apiPerStore.limit, tuned.storeActivationPerIp.limit, tuned.storeKeyAdminPerUser.limit], [11, 3, 4]);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_API_KEY_ADMIN_PER_USER: '6' })).apiKeyAdminPerUser.limit, 6);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_COUNTRIES_ADMIN_PER_USER: '7' })).countriesAdminPerUser.limit, 7);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER: '3' })).integrationKeyReadPerUser.limit, 3);
    assert.equal(createRateLimitRules(testConfig({ RATE_LIMIT_TRASH_ADMIN_PER_USER: '8' })).trashAdminPerUser.limit, 8);
    const billing = createRateLimitRules(testConfig({ RATE_LIMIT_ACTIVATIONS_ADMIN_PER_USER: '9', RATE_LIMIT_ACTIVATIONS_EXPORT_PER_USER: '3' }));
    assert.deepEqual([billing.activationsAdminPerUser.limit, billing.activationsExportPerUser.limit], [9, 3]);
    const caller = { locals: { auth: { userId: new ObjectId('0123456789abcdef01234567') } } } as never;
    // The statistics: a counter per user for the queries, and one of its own for the attempts at the PIN, with the threshold of the login.
    const stats = createRateLimitRules(testConfig({ RATE_LIMIT_STATS_PER_USER: '12', RATE_LIMIT_STATS_EXPORT_PER_USER: '4', RATE_LIMIT_LOGIN_PER_USERNAME: '3' }));
    assert.deepEqual([stats.statsExportPerUser.bucket, stats.statsExportPerUser.limit, stats.statsExportPerUser.key({} as never, caller), stats.statsExportPerUser.key({} as never, { locals: {} } as never)], ['stats-export:user', 4, '0123456789abcdef01234567', null]);
    assert.deepEqual([stats.statsPerUser.limit, stats.statsUmPerUser.limit, stats.statsPerUser.needsBody, stats.statsUmPerUser.needsBody], [12, 3, undefined, undefined]);
    assert.deepEqual([stats.statsUmFailuresPerUserDaily.limit, stats.statsUmFailuresPerUserDaily.windowSeconds, stats.statsUmFailuresPerUserDaily.key({} as never, caller), stats.statsUmFailuresPerUserDaily.key({} as never, { locals: {} } as never)], [10, 86400, '0123456789abcdef01234567', null]);
    assert.deepEqual([stats.statsPerUser.key({} as never, caller), stats.statsUmPerUser.key({} as never, caller), stats.statsPerUser.key({} as never, { locals: {} } as never), stats.statsUmPerUser.key({} as never, { locals: {} } as never)], ['0123456789abcdef01234567', '0123456789abcdef01234567', null, null]);
    assert.deepEqual([billing.activationsAdminPerUser.key({} as never, caller), billing.activationsExportPerUser.key({} as never, caller), billing.activationsAdminPerUser.key({} as never, { locals: {} } as never)], ['0123456789abcdef01234567', '0123456789abcdef01234567', null]);
  });

  it('counts a store per its key and never per a user: the rule of a store has no subject outside a store principal', () => {
    const store = { locals: { store: { keyId: new ObjectId('0123456789abcdef01234567') } } } as never;
    const user = { locals: { auth: { userId: new ObjectId('0123456789abcdef01234567') } } } as never;
    assert.equal(rules.apiPerStore.key({} as never, store), '0123456789abcdef01234567');
    assert.equal(rules.apiPerStore.key({} as never, user), null, 'a user is not counted by the rule of the stores');
    assert.equal(rules.apiPerUser.key({} as never, store), null, 'a store is not counted by the per-user rule: the route builder must mount its own');
    assert.equal(rules.storeActivationPerIp.key({ ip: '203.0.113.9' } as never, { locals: {} } as never), '203.0.113.9');
    assert.equal(rules.storeKeyAdminPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.apiKeyAdminPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.integrationKeyReadPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.integrationKeyReadPerUser.key({} as never, store), null);
    assert.equal(rules.diagnosticsExportPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.diagnosticsExportPerUser.limit, 5);
    assert.equal(rules.errorDocumentsExportPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.errorDocumentsExportPerUser.limit, 5);
    assert.equal(rules.roomsLogPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.roomsLogPerUser.limit, 60);
    assert.equal(rules.roomsLogExportPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.roomsLogExportPerUser.limit, 5);
    assert.equal(rules.documentsExportPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.documentsExportPerUser.limit, 5);
    assert.equal(rules.lotReportsPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.lotReportsPerUser.limit, 60);
    assert.equal(rules.lotReportsPerUser.bucket, 'lot-reports:user');
    assert.equal(rules.documentsPreviewPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.documentsPreviewPerUser.limit, 60);
    assert.equal(rules.tobaccosImportPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.tobaccosImportPerUser.limit, 5);
    assert.equal(rules.tobaccosImportPerUser.windowSeconds, 3600);
    assert.equal(rules.cervedLookupPerUser.key({} as never, user), '0123456789abcdef01234567');
    assert.equal(rules.cervedLookupPerUser.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.cervedLookupPerUserDaily.key({} as never, user), rules.cervedLookupPerUserDaily.windowSeconds], ['0123456789abcdef01234567', 86400]);
    assert.deepEqual([rules.cervedLookupPerUser.bucket, rules.cervedLookupPerUser.limit, rules.cervedLookupPerUser.windowSeconds], ['cerved-lookup:user', 10, undefined]);
  });

  it('keys by normalized username, IP and user id', () => {
    const res = { locals: { auth: { userId: new ObjectId('0123456789abcdef01234567') } } } as never;
    const empty = { locals: {} } as never;
    const body = (username: unknown, hasBody = true) => ({ body: hasBody ? { username } : undefined }) as never;
    assert.equal(rules.loginPerUsername.key(body('  MaRio '), empty), 'mario');
    for (const bad of [undefined, 5, '', '   ', null]) {
      assert.equal(rules.loginPerUsername.key(body(bad), empty), null);
    }
    assert.equal(rules.loginPerUsername.key(body('x', false), empty), null);
    assert.equal(rules.loginPerUsername.needsBody, true);
    assert.equal(rules.loginPerIp.key({ ip: '203.0.113.9' } as never, empty), '203.0.113.9');
    assert.equal(rules.refreshPerIp.key({ ip: undefined } as never, empty), 'unknown');
    assert.equal(rules.loginPerIp.key({ ip: '::ffff:203.0.113.9' } as never, empty), '203.0.113.9');
    assert.equal(rules.unauthenticatedPerIp.key({ ip: '2001:db8::5' } as never, empty), rules.unauthenticatedPerIp.key({ ip: '2001:db8::6' } as never, empty));
    assert.equal(rules.loginPerUsername.key(body('ＭＡＲＩＯ'), empty), 'mario');
    assert.equal(rules.apiPerUser.key({} as never, res), '0123456789abcdef01234567');
    assert.equal(rules.usernameCheckPerUser.key({} as never, empty), null);
    assert.equal(rules.passwordChangePerUser.key({} as never, res), '0123456789abcdef01234567');
    assert.equal(rules.passwordChangePerUser.key({} as never, empty), null);
  });
});

describe('rateLimit middleware', () => {
  const makeRule = (key: string | null): RateLimitRule => ({ bucket: 'b', limit: 1, key: () => key });
  const run = async (rule: RateLimitRule, limiter: RateLimiter = memoryRateLimiter(), headers: Record<string, string> = {}) => {
    const set: Record<string, string> = { ...headers };
    const exceeded: string[] = [];
    let nexted = false;
    const res = {
      getHeader: (name: string) => set[name],
      set: (values: Record<string, string>) => void Object.assign(set, values),
    };
    const handler = rateLimit(rule, { limiter, onExceeded: ({ rule: hit }) => void exceeded.push(hit.bucket) });
    let thrown: unknown;
    try {
      await handler({} as never, res as never, () => void (nexted = true));
    } catch (error) {
      thrown = error;
    }
    return { set, exceeded, nexted, thrown };
  };

  it('does nothing when the rule does not apply', async () => {
    const limiter = memoryRateLimiter();
    const result = await run(makeRule(null), limiter);
    assert.equal(result.nexted, true);
    assert.equal(limiter.calls.length, 0);
    assert.deepEqual(result.set, {});
  });

  it('continues under the limit and rejects over it, reporting only the first excess', async () => {
    const limiter = memoryRateLimiter();
    const first = await run(makeRule('k'), limiter);
    assert.deepEqual([first.nexted, first.set['RateLimit-Limit'], first.set['RateLimit-Remaining'], first.set['RateLimit-Reset']], [true, '1', '0', '30']);
    const second = await run(makeRule('k'), limiter);
    assert.equal(second.nexted, false);
    assert.deepEqual(second.exceeded, ['b']);
    assert.deepEqual((second.thrown as { code: string; headers: Record<string, string> }).headers, { 'Retry-After': '30' });
    assert.equal((second.thrown as { code: string }).code, 'RATE_LIMITED');
    assert.deepEqual((await run(makeRule('k'), limiter)).exceeded, []);
  });

  it('keeps the headers of a rule with fewer requests left, and replaces those of a rule with more', async () => {
    const tight = { 'RateLimit-Limit': '5', 'RateLimit-Remaining': '0', 'RateLimit-Reset': '10' };
    assert.deepEqual((await run(makeRule('k'), memoryRateLimiter(), tight)).set, tight);
    const roomy = { 'RateLimit-Limit': '500', 'RateLimit-Remaining': '400', 'RateLimit-Reset': '10' };
    assert.equal((await run(makeRule('k'), memoryRateLimiter(), roomy)).set['RateLimit-Limit'], '1');
  });

  it('propagates a limiter failure', async () => {
    const limiter = { ...memoryRateLimiter(), consume: () => Promise.reject(new Error('down')) };
    assert.equal(((await run(makeRule('k'), limiter)).thrown as Error).message, 'down');
  });
});

describe('mountRoutes with rate limit rules', () => {
  const handler = (): void => undefined;
  const authenticate = (): void => undefined;
  const anonymous = { kind: 'anonymous', reason: 'test' } as const;
  const mountMessage = (routeOverrides: Record<string, unknown>, options: Parameters<typeof mountRoutes>[2]): string => {
    try {
      mountRoutes(express.Router(), [defineRoute({ method: 'GET', path: '/x', auth: anonymous, handler, ...routeOverrides } as never)], options);
    } catch (error) {
      return (error as Error).message;
    }
    return assert.fail('expected mountRoutes to throw');
  };

  it('requires the rate limit dependencies for user routes and for declared rules', () => {
    const user = { auth: { kind: 'user', permission: 'places:read' } };
    assert.match(mountMessage(user, { authenticate, allowedAuth: ['user'] }), /user route needs the rateLimit dependencies/);
    assert.match(mountMessage({ rateLimit: [rules.loginPerIp] }, {}), /rate limit rules need the rateLimit dependencies/);
    mountRoutes(express.Router(), [defineRoute({ method: 'GET', path: '/x', auth: anonymous, rateLimit: [rules.loginPerIp], handler })], { rateLimit: memoryRateLimitMount() });
  });

  it('rejects malformed rules', () => {
    for (const bad of ['x', [null], [{}], [{ bucket: '', key: () => 'k' }], [{ bucket: 'b' }], [{ bucket: 5, key: () => 'k' }]]) {
      assert.match(mountMessage({ rateLimit: bad }, { rateLimit: memoryRateLimitMount() }), /rateLimit must be a list of rules with a bucket and a key function/);
    }
  });
});
