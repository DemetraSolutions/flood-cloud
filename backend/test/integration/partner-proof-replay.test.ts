import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';

/** The single use of the DPoP proof of the write routes of /partner/v1 (step PG7): a proof works once per integrator on a write, and as often as the client likes on a read. */
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: PartnerWorld;
const nowSeconds = () => Math.floor(world.office.clock.now() / 1000);
const proofs = () => ctx.databases.common().collection('integratorProofJtis');
type Credentials = Awaited<ReturnType<typeof issueToken>>;
const WRITES: ReadonlyArray<readonly [string, string]> = [
  ['POST', '/table-codes/payments'],
  ['POST', `/table-payments/${new ObjectId().toHexString()}/confirmation`],
  ['DELETE', `/table-payments/${new ObjectId().toHexString()}`],
];

/** A request with a proof made by the caller, so the same proof can be sent twice. */
const withProof = (credentials: Credentials, method: string, path: string, jti: string) =>
  fetch(`${world.office.app.baseUrl}/partner/v1${path}`, {
    method,
    headers: { authorization: `DPoP ${credentials.token}`, dpop: signProof(credentials.key, { method, path: `/partner/v1${path}`, iat: nowSeconds(), accessToken: credentials.token, jti }) },
  });
const sendProof = (credentials: Credentials, method: string, path: string, dpop: string) => fetch(`${world.office.app.baseUrl}/partner/v1${path}`, { method, headers: { authorization: `DPoP ${credentials.token}`, dpop } });
const signed = (credentials: Credentials, method: string, path: string, jti: string) => signProof(credentials.key, { method, path: `/partner/v1${path}`, iat: nowSeconds(), accessToken: credentials.token, jti });

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx, { rateLimiter: limiter });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
let first: RegisteredIntegrator;
let credentials: Credentials;
beforeEach(async () => {
  const common = ctx.databases.common();
  for (const name of ['integrators', 'integratorGrants', 'integratorTokens', 'integratorAssertionJtis', 'integratorProofJtis']) {
    await common.collection(name).deleteMany({});
  }
  limiter.reset();
  world.office.activity.entries.length = 0;
  first = await world.register();
  credentials = await issueToken(world.office, first);
});

describe('the single use of the DPoP proof on the write routes', () => {
  for (const [method, path] of WRITES) {
    it(`refuses the replay of a proof on ${method} ${path.replace(/[0-9a-f]{24}/, ':id')} with the answer of any invalid proof`, async () => {
      const dpop = signed(credentials, method, path, `replay-${method}-${String(path.length)}-jti`);
      const used = await sendProof(credentials, method, path, dpop);
      assert.notEqual(used.status, 401);
      const replay = await sendProof(credentials, method, path, dpop);
      const body = (await replay.json()) as { error: { code: string; message: string } };
      assert.deepEqual([replay.status, body.error.code, replay.headers.get('www-authenticate')], [401, 'INVALID_DPOP_PROOF', 'DPoP algs="ES256"']);
      const invalid = await fetch(`${world.office.app.baseUrl}/partner/v1${path}`, { method, headers: { authorization: `DPoP ${credentials.token}`, dpop: 'not-a-proof' } });
      assert.deepEqual([invalid.status, ((await invalid.json()) as { error: { code: string; message: string } }).error.message, invalid.headers.get('www-authenticate')], [401, body.error.message, 'DPoP algs="ES256"']);
      assert.equal((await withProof(credentials, method, path, `${`replay-${method}-${String(path.length)}-jti`}-fresh`)).status === 401, false);
    });
  }

  it('records the jti once per integrator, until the proof could no longer be accepted plus the margin, and not before the proof verified', async () => {
    const [method, path] = WRITES[0]!;
    await sendProof(credentials, method, path, signed(credentials, method, path, 'record-jti-0123456789'));
    await fetch(`${world.office.app.baseUrl}/partner/v1${path}`, { method, headers: { authorization: `DPoP ${credentials.token}`, dpop: signProof(credentials.key, { method, path: `/partner/v1${path}`, iat: nowSeconds(), accessToken: 'fc_iat_other', jti: 'forged-jti-0123456789' }) } });
    const stored = await proofs().find({}).toArray();
    assert.deepEqual(stored.map((entry) => entry._id), [`${first.id}|record-jti-0123456789`]);
    assert.equal(new Date(stored[0]!['expiresAt']).getTime(), (nowSeconds() + 120) * 1000);
  });

  it('reports the replay once per integrator per hour with the ids only, counts it as a failed authentication and answers like any invalid proof', async () => {
    const [method, path] = WRITES[0]!;
    const events = () => world.office.activity.entries.filter((entry) => entry.action === 'dpopProof.replayed');
    const dpop = signed(credentials, method, path, 'event-jti-0123456789');
    const before = limiter.calls.length;
    await sendProof(credentials, method, path, dpop);
    assert.equal(events().length, 0);
    const answers = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      answers.push(await (await sendProof(credentials, method, path, dpop)).text());
    }
    assert.equal(new Set(answers).size, 1);
    const [event, ...rest] = events();
    assert.equal(rest.length, 0);
    assert.deepEqual([event?.category, event?.outcome, event?.actor, event?.resource, event?.metadata ?? {}], ['security', 'denied', { kind: 'integrator', id: new ObjectId(first.id) }, { type: 'integrator', id: first.id }, {}]);
    assert.equal(JSON.stringify(event).includes('event-jti-0123456789') || JSON.stringify(event).includes(dpop), false);
    // The three refusals were counted as failed authentications of the address.
    assert.equal(limiter.calls.slice(before).filter((call) => call.bucket === 'auth-fail:partner:ip').length, 3);
  });

  it('lets a read repeat the same proof as often as it likes and records nothing', async () => {
    for (const path of ['/me', `/table-payments/${new ObjectId().toHexString()}`]) {
      const dpop = signed(credentials, 'GET', path, `read-jti-${String(path.length)}-0123456789`);
      const statuses = [(await sendProof(credentials, 'GET', path, dpop)).status, (await sendProof(credentials, 'GET', path, dpop)).status];
      assert.equal(statuses.includes(401), false, `${path} ${statuses.join(',')}`);
    }
    assert.equal(await proofs().countDocuments(), 0);
  });

  it('keeps the integrators apart: the same jti is a different proof for another integrator', async () => {
    const second = await world.register();
    const other = await issueToken(world.office, second);
    const [method, path] = WRITES[0]!;
    assert.notEqual((await sendProof(credentials, method, path, signed(credentials, method, path, 'shared-jti-0123456789'))).status, 401);
    assert.notEqual((await sendProof(other, method, path, signed(other, method, path, 'shared-jti-0123456789'))).status, 401);
    assert.equal((await sendProof(other, method, path, signed(other, method, path, 'shared-jti-0123456789'))).status, 401);
    assert.deepEqual((await proofs().find({}).toArray()).map((entry) => entry._id).sort(), [`${first.id}|shared-jti-0123456789`, `${second.id}|shared-jti-0123456789`].sort());
  });

  it('has a TTL index on expiresAt in the common database', async () => {
    const indexes = await proofs().indexes();
    const ttl = indexes.find((index) => index.name === 'expiresAt_1');
    assert.deepEqual([ttl?.key, ttl?.expireAfterSeconds], [{ expiresAt: 1 }, 0]);
  });
});
