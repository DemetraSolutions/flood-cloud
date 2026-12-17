import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, partnerCall, requestToken, startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';

const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: PartnerWorld;
let integrator: RegisteredIntegrator;
const psa = () => world.office.cluster.psa;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const exceeded = () => world.office.activity.entries.filter((entry) => entry.action === 'rateLimit.exceeded');

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx, {
    rateLimiter: limiter,
    env: {
      PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '2',
      PARTNER_API_DEFAULT_DAILY_QUOTA: '1000',
      RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR: '2',
      RATE_LIMIT_PARTNER_TOKEN_PER_IP: '100',
      RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP: '3',
    },
  });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await ctx.databases.common().collection('integrators').deleteMany({});
  await ctx.databases.common().collection('integratorTokens').deleteMany({});
  await ctx.databases.common().collection('integratorAssertionJtis').deleteMany({});
  limiter.reset();
  limiter.calls.length = 0;
  integrator = await world.register();
  world.office.activity.entries.length = 0;
});

describe('the limits of the partner API', () => {
  it('limits the requests per minute with the default of the configuration, tells the client, and records the first excess only', async () => {
    const credentials = await issueToken(world.office, integrator);
    const first = await partnerCall(world.office, 'GET', '/me', credentials);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('ratelimit-limit'), '2');
    assert.equal(first.headers.get('ratelimit-remaining'), '1');
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
    const over = await partnerCall(world.office, 'GET', '/me', credentials);
    assert.equal(over.status, 429);
    assert.equal(over.headers.get('retry-after'), '30');
    assert.equal(((await over.json()) as { error: { code: string } }).error.code, 'RATE_LIMITED');
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 429);
    assert.equal(exceeded().length, 1);
    assert.equal(exceeded()[0]?.actor.kind, 'integrator');
    assert.equal(exceeded()[0]?.actor.id?.toHexString(), integrator.id);
    // A 429 is not a failed authentication: the address is not locked out.
    limiter.reset();
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
  });

  it('uses the limits of the integrator when the PSA set them, per minute and per day', async () => {
    await call(psa(), 'PATCH', `/integrators/${integrator.id}`, { limits: { perMinute: 100, perDay: 2 } });
    const credentials = await issueToken(world.office, integrator);
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
    const over = await partnerCall(world.office, 'GET', '/me', credentials);
    assert.equal(over.status, 429);
    assert.equal(((await over.json()) as { error: { code: string } }).error.code, 'QUOTA_EXCEEDED');
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 429);
    assert.equal(exceeded().length, 1);
    assert.equal(exceeded()[0]?.metadata?.['bucket'], 'partner:quota');
  });

  it('limits the tokens per integrator, only for an assertion that verified', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assert.equal((await requestToken(world.office, integrator, { assertionOptions: { aud: 'https://elsewhere.example.test' } })).response.status, 401);
    }
    assert.equal(limiter.calls.some((entry) => entry.bucket === 'partner-token:integrator'), false, 'a request that did not verify cannot use the budget of an integrator');
    limiter.reset();
    assert.equal((await requestToken(world.office, integrator)).response.status, 200);
    assert.equal((await requestToken(world.office, integrator)).response.status, 200);
    const over = await requestToken(world.office, integrator);
    assert.equal(over.response.status, 429);
    assert.equal(over.body['error'], 'temporarily_unavailable');
    assert.equal(over.response.headers.get('retry-after'), '30');
    assert.equal(await ctx.databases.common().collection('integratorTokens').countDocuments(), 2);
  });

  it('locks an address out of the token endpoint after too many failures, even for a good request', async () => {
    const failures = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      failures.push((await requestToken(world.office, integrator, { assertionOptions: { aud: 'https://elsewhere.example.test' } })).response.status);
    }
    assert.deepEqual(failures, [401, 401, 401, 429, 429]);
    const good = await requestToken(world.office, integrator);
    assert.equal(good.response.status, 429);
    assert.equal(good.body['error'], 'temporarily_unavailable');
  });

  it('counts the failed authentications per address apart from the other surfaces, and locks the address out', async () => {
    const { key } = await issueToken(world.office, integrator);
    const statuses = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      statuses.push((await partnerCall(world.office, 'GET', '/me', { token: `fc_iat_${'A'.repeat(43)}`, key })).status);
    }
    assert.ok(statuses.includes(429), statuses.join(','));
    assert.ok(limiter.calls.some((entry) => entry.bucket === 'auth-fail:partner:ip'));
    assert.equal(limiter.calls.some((entry) => entry.bucket === 'auth-fail:ip'), false);
  });
});
