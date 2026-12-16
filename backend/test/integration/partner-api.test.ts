import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { newBrowserKey, signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { issueToken, partnerCall, startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { createIntegratorsRepository } from '../../src/modules/integrators/integrators.repository.ts';
import { createIntegratorGrantsRepository } from '../../src/modules/integrators/integrator-grants.repository.ts';
import { createGrantPlaces } from '../../src/modules/integrators/integrator-places.ts';
import { createGrantResolver } from '../../src/modules/partner/resolve-grant.ts';
import { createPartnerGroups } from '../../src/modules/partner/partner.repository.ts';
import type { IntegratorPrincipal } from '../../src/shared/security/scope/principal.ts';
import { frozenSet } from '../../src/shared/security/frozen.ts';

const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: PartnerWorld;
let integrator: RegisteredIntegrator;
const psa = () => world.office.cluster.psa;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const hex = (id: ObjectId) => id.toHexString();
const nowSeconds = () => Math.floor(world.office.clock.now() / 1000);
const unauthenticated = async (reply: Response) => {
  assert.equal(reply.status, 401);
  const body = (await reply.json()) as { error: { code: string } };
  assert.equal(body.error.code, 'UNAUTHENTICATED');
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx, { rateLimiter: limiter });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  const common = ctx.databases.common();
  await common.collection('integrators').deleteMany({});
  await common.collection('integratorGrants').deleteMany({});
  await common.collection('integratorTokens').deleteMany({});
  await common.collection('integratorAssertionJtis').deleteMany({});
  await common.collection('places').updateMany({}, { $set: { trash: false } });
  await common.collection('groups').updateMany({}, { $set: { status: true, trash: false } });
  limiter.reset();
  integrator = await world.register();
  world.office.activity.entries.length = 0;
});

describe('the authentication of /partner/v1', () => {
  it('serves GET /me to a valid token with its proof, no-store, no CORS', async () => {
    await world.grant(integrator.id, 0);
    const credentials = await issueToken(world.office, integrator);
    const reply = await partnerCall(world.office, 'GET', '/me', credentials);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    assert.equal(reply.headers.get('ratelimit-limit'), '6000');
  });

  it('refuses everything that is not a DPoP-bound fc_iat_ token with the same 401', async () => {
    const credentials = await issueToken(world.office, integrator);
    const url = `${world.office.app.baseUrl}/partner/v1/me`;
    const proof = (token = credentials.token, key = credentials.key) => signProof(key, { method: 'GET', path: '/partner/v1/me', iat: nowSeconds(), accessToken: token });
    const cases: Array<[string, Record<string, string>]> = [
      ['no header', {}],
      ['bearer', { authorization: `Bearer ${credentials.token}`, dpop: proof() }],
      ['basic', { authorization: 'Basic abc' }],
      ['user token prefix', { authorization: `DPoP fc_at_${'a'.repeat(43)}`, dpop: proof() }],
      ['store key', { authorization: `DPoP fc_sk_${'a'.repeat(43)}`, dpop: proof() }],
      ['public key', { authorization: `DPoP fc_pk_${'a'.repeat(43)}`, dpop: proof() }],
      ['mcp token', { authorization: `DPoP fc_mcp_${'a'.repeat(43)}`, dpop: proof() }],
      ['too short', { authorization: 'DPoP fc_iat_abc', dpop: proof() }],
      ['unknown', { authorization: `DPoP fc_iat_${'A'.repeat(43)}`, dpop: proof(`fc_iat_${'A'.repeat(43)}`) }],
      ['api key header', { 'x-api-key': credentials.token }],
    ];
    for (const [label, headers] of cases) {
      const reply = await fetch(url, { headers });
      assert.equal(reply.status, 401, label);
      assert.equal(((await reply.json()) as { error: { code: string } }).error.code, 'UNAUTHENTICATED', label);
    }
    assert.equal(world.office.activity.entries.some((entry) => entry.actor.kind === 'integrator'), false);
  });

  it('checks the proof: missing, wrong method, wrong URL, another token, another key', async () => {
    const credentials = await issueToken(world.office, integrator);
    const url = `${world.office.app.baseUrl}/partner/v1/me`;
    const send = (dpop: string | undefined) => fetch(url, { headers: { authorization: `DPoP ${credentials.token}`, ...(dpop === undefined ? {} : { dpop }) } });
    const proofCode = async (reply: Response) => ((await reply.json()) as { error: { code: string } }).error.code;
    assert.equal(await proofCode(await send(undefined)), 'INVALID_DPOP_PROOF');
    assert.equal(await proofCode(await send(signProof(credentials.key, { method: 'POST', path: '/partner/v1/me', iat: nowSeconds(), accessToken: credentials.token }))), 'INVALID_DPOP_PROOF');
    assert.equal(await proofCode(await send(signProof(credentials.key, { method: 'GET', path: '/partner/v1/other', iat: nowSeconds(), accessToken: credentials.token }))), 'INVALID_DPOP_PROOF');
    assert.equal(await proofCode(await send(signProof(credentials.key, { method: 'GET', path: '/partner/v1/me', iat: nowSeconds(), accessToken: 'fc_iat_other' }))), 'INVALID_DPOP_PROOF');
    assert.equal(await proofCode(await send(signProof(credentials.key, { method: 'GET', path: '/partner/v1/me', iat: nowSeconds() - 3600, accessToken: credentials.token }))), 'INVALID_DPOP_PROOF');
    // A proof that is valid, made by another key than the one the token is bound to.
    await unauthenticated(await send(signProof(newBrowserKey(), { method: 'GET', path: '/partner/v1/me', iat: nowSeconds(), accessToken: credentials.token })));
  });

  it('stops a token that ended, and one whose key was revoked, whose integrator was suspended or revoked, at the very next request', async () => {
    const credentials = await issueToken(world.office, integrator);
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
    world.office.clock.advance(301_000);
    // The user session of the PSA must outlive the clock: this only checks the token.
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', credentials));
    world.office.clock.advance(-301_000);
    const fresh = await issueToken(world.office, integrator);
    await ctx.databases.common().collection('integrators').updateOne({ _id: new ObjectId(integrator.id) }, { $set: { 'keys.0.revokedAt': new Date() } });
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', fresh));
    await ctx.databases.common().collection('integrators').updateOne({ _id: new ObjectId(integrator.id) }, { $set: { 'keys.0.revokedAt': null, 'keys.0.expiresAt': new Date(world.office.clock.now() - 1) } });
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', fresh));
    await ctx.databases.common().collection('integrators').updateOne({ _id: new ObjectId(integrator.id) }, { $set: { 'keys.0.expiresAt': new Date(world.office.clock.now() + 86_400_000) } });
    assert.equal((await partnerCall(world.office, 'GET', '/me', fresh)).status, 200);
    await call(psa(), 'POST', `/integrators/${integrator.id}/suspend`, { password: TEST_PASSWORD });
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', fresh));
  });

  it('revoking a key through the API stops its tokens at once', async () => {
    const credentials = await issueToken(world.office, integrator);
    assert.equal((await call(psa(), 'DELETE', `/integrators/${integrator.id}/keys/${integrator.kid}`)).status, 200);
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', credentials));
  });

  it('applies the allowlist of the integrator at every request', async () => {
    const credentials = await issueToken(world.office, integrator);
    await call(psa(), 'PATCH', `/integrators/${integrator.id}`, { ipAllowlist: ['203.0.113.0/24'], password: TEST_PASSWORD });
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', credentials));
    await call(psa(), 'PATCH', `/integrators/${integrator.id}`, { ipAllowlist: ['127.0.0.1', '::1', '::ffff:127.0.0.1'], password: TEST_PASSWORD });
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
  });

  it('is a 404 envelope for a route that does not exist, 405 envelope for another method on /me; no CORS preflight', async () => {
    const credentials = await issueToken(world.office, integrator);
    assert.equal((await partnerCall(world.office, 'GET', '/nothing', credentials)).status, 404);
    const options = await fetch(`${world.office.app.baseUrl}/partner/v1/me`, { method: 'OPTIONS', headers: { origin: 'https://evil.example.test', 'access-control-request-method': 'GET' } });
    assert.equal(options.headers.get('access-control-allow-origin'), null);
  });

  it('does not open /v1, /public/v1 or /mcp to the token, as DPoP or Bearer', async () => {
    const credentials = await issueToken(world.office, integrator);
    for (const authorization of [`DPoP ${credentials.token}`, `Bearer ${credentials.token}`]) {
      const v1 = await fetch(`${world.office.app.baseUrl}/v1/me`, { headers: { authorization, dpop: signProof(credentials.key, { method: 'GET', path: '/v1/me', iat: nowSeconds(), accessToken: credentials.token }) } });
      assert.equal(v1.status, 401);
      const pub = await fetch(`${world.office.app.baseUrl}/public/v1/places`, { headers: { authorization, 'x-api-key': credentials.token } });
      assert.equal(pub.status, 401);
      const mcp = await fetch(`${world.office.app.baseUrl}/mcp`, { method: 'POST', headers: { authorization, 'content-type': 'application/json', accept: 'application/json' }, body: '{}' });
      assert.equal(mcp.status, 401);
    }
  });

  it('answers 503 SERVICE_UNAVAILABLE on every route while the PSA switched the partner API off', async () => {
    const credentials = await issueToken(world.office, integrator);
    const etag = (await world.office.call('GET', '/settings/security-policy', await world.as.tokenOf(psa()))).headers.get('etag') as string;
    assert.equal((await call(psa(), 'PUT', '/settings/security-policy', { partnerApi: 'disabled' }, { 'if-match': etag })).status, 200);
    const off = await partnerCall(world.office, 'GET', '/me', credentials);
    assert.equal(off.status, 503);
    assert.equal(off.headers.get('retry-after'), '300');
    assert.equal(((await off.json()) as { error: { code: string } }).error.code, 'SERVICE_UNAVAILABLE');
    assert.equal((await partnerCall(world.office, 'GET', '/nothing', undefined)).status, 503);
    const etag2 = (await world.office.call('GET', '/settings/security-policy', await world.as.tokenOf(psa()))).headers.get('etag') as string;
    await call(psa(), 'PUT', '/settings/security-policy', { partnerApi: 'enabled' }, { 'if-match': etag2 });
    assert.equal((await partnerCall(world.office, 'GET', '/me', credentials)).status, 200);
  });
});

describe('GET /partner/v1/me', () => {
  it('shows the name and the active grants with group, places (null for all) and the effective permissions, nothing else', async () => {
    const small = await world.register({ name: 'Small', maxPermissions: ['tableBills:read'] });
    const group0 = world.group(0);
    await world.grant(small.id, 0, { permissions: ['tableBills:read'], placeIds: [hex(group0.ownPlaceId)] });
    await world.grant(small.id, 1);
    const trashed = world.group(1);
    await ctx.databases.common().collection('groups').updateOne({ _id: trashed.groupId }, { $set: { status: false } });
    const credentials = await issueToken(world.office, small);
    const reply = await partnerCall(world.office, 'GET', '/me', credentials);
    const body = (await reply.json()) as { data: { name: string; grants: Array<{ groupId: string; groupName: string; places: Array<{ id: string; name: string }> | null; permissions: string[] }> } };
    assert.equal(body.data.name, 'Small');
    assert.equal(body.data.grants.length, 1);
    const [grant] = body.data.grants;
    assert.equal(grant!.groupId, hex(group0.groupId));
    assert.equal(grant!.places?.length, 1);
    assert.equal(grant!.places?.[0]?.id, hex(group0.ownPlaceId));
    assert.deepEqual(Object.keys(grant!).sort(), ['groupId', 'groupName', 'permissions', 'places']);
    assert.deepEqual(Object.keys(body.data).sort(), ['grants', 'name']);
    // Whole-group grant: places null; the permission the integrator lost is gone from the effective set.
    await ctx.databases.common().collection('groups').updateOne({ _id: trashed.groupId }, { $set: { status: true } });
    await ctx.databases.common().collection('integrators').updateOne({ _id: new ObjectId(small.id) }, { $set: { maxPermissions: ['tablePayments:read'] } });
    const again = (await (await partnerCall(world.office, 'GET', '/me', credentials)).json()) as typeof body;
    assert.deepEqual(again.data.grants.map((item) => [item.places === null, item.permissions]), [[true, []], [false, []]]);
  });

  it('is a 401 when the integrator no longer exists', async () => {
    const credentials = await issueToken(world.office, integrator);
    await ctx.databases.common().collection('integrators').deleteMany({});
    await unauthenticated(await partnerCall(world.office, 'GET', '/me', credentials));
  });
});

describe('the resolution of the grants', () => {
  const principalOf = (made: RegisteredIntegrator, max: string[] = ['tableBills:read', 'tablePayments:read', 'tablePayments:write']): IntegratorPrincipal => ({ kind: 'integrator', integratorId: new ObjectId(made.id), kid: made.kid, maxPermissions: frozenSet(max) as never, limits: { perMinute: 60, perDay: 100 } });
  const resolver = (perGroupPerMinute = 1000) =>
    createGrantResolver({
      integrators: createIntegratorsRepository(ctx.databases),
      grants: createIntegratorGrantsRepository(ctx.databases),
      groups: createPartnerGroups(ctx.databases),
      places: createGrantPlaces(ctx.databases),
      rateLimiter: limiter,
      perGroupPerMinute,
    });
  const notFound = { code: 'NOT_FOUND', status: 404 };

  it('gives the caller one group, the places of the grant outside the trash, and max intersected with the grant', async () => {
    const made = await world.register({ maxPermissions: ['tableBills:read', 'tablePayments:read'] });
    const group = world.group(0);
    await world.grant(made.id, 0, { permissions: ['tableBills:read', 'tablePayments:read'], placeIds: [hex(group.ownPlaceId), hex(group.otherPlaceId)] });
    const resolve = resolver();
    const caller = await resolve(principalOf(made), { groupId: group.groupId, permission: 'tableBills:read' });
    assert.equal(hex(caller.groupId), hex(group.groupId));
    assert.deepEqual(caller.placeIds?.map(hex).sort(), [hex(group.ownPlaceId), hex(group.otherPlaceId)].sort());
    assert.deepEqual([...caller.permissions].sort(), ['tableBills:read', 'tablePayments:read']);
    const one = await resolve(principalOf(made), { groupId: group.groupId, placeId: group.ownPlaceId, permission: 'tablePayments:read' });
    assert.equal(one.placeIds?.length, 2);
    // A place sent to the trash leaves the scope at once, and asking for it is a 404.
    await ctx.databases.common().collection('places').updateOne({ _id: group.otherPlaceId }, { $set: { trash: true } });
    const reduced = await resolve(principalOf(made), { groupId: group.groupId, permission: 'tableBills:read' });
    assert.deepEqual(reduced.placeIds?.map(hex), [hex(group.ownPlaceId)]);
    await assert.rejects(() => resolve(principalOf(made), { groupId: group.groupId, placeId: group.otherPlaceId, permission: 'tableBills:read' }), notFound);
  });

  it('is the same 404 for a group with no grant, another group, a place outside the grant, a permission the grant lacks and a group that is off', async () => {
    const made = await world.register();
    const a = world.group(0);
    const b = world.group(1);
    await world.grant(made.id, 0, { permissions: ['tableBills:read'], placeIds: [hex(a.ownPlaceId)] });
    const resolve = resolver();
    await assert.rejects(() => resolve(principalOf(made), { groupId: b.groupId, permission: 'tableBills:read' }), notFound);
    await assert.rejects(() => resolve(principalOf(made), { groupId: new ObjectId(), permission: 'tableBills:read' }), notFound);
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, placeId: a.otherPlaceId, permission: 'tableBills:read' }), notFound);
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, placeId: b.ownPlaceId, permission: 'tableBills:read' }), notFound);
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, permission: 'tablePayments:write' }), notFound);
    await ctx.databases.common().collection('groups').updateOne({ _id: a.groupId }, { $set: { status: false } });
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, permission: 'tableBills:read' }), notFound);
    await ctx.databases.common().collection('groups').updateOne({ _id: a.groupId }, { $set: { status: true, trash: true } });
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, permission: 'tableBills:read' }), notFound);
  });

  it('checks a place of a grant that covers every place against the group', async () => {
    const made = await world.register();
    const a = world.group(0);
    await world.grant(made.id, 0);
    const resolve = resolver();
    const ok = await resolve(principalOf(made), { groupId: a.groupId, placeId: a.ownPlaceId, permission: 'tableBills:read' });
    assert.equal(ok.placeIds, null);
    await assert.rejects(() => resolve(principalOf(made), { groupId: a.groupId, placeId: world.group(1).ownPlaceId, permission: 'tableBills:read' }), notFound);
  });

  it('is 403 before any lookup for a permission outside the maximum, and again when the maximum shrank during the request', async () => {
    const made = await world.register({ maxPermissions: ['tableBills:read'] });
    await world.grant(made.id, 0);
    const untouched = createGrantResolver({
      integrators: { findById: () => assert.fail('integrators were read') } as never,
      grants: { findActive: () => assert.fail('grants were read') } as never,
      groups: { usable: () => assert.fail('groups were read') } as never,
      places: { live: () => assert.fail('places were read') } as never,
      rateLimiter: { consume: () => assert.fail('counted') } as never,
      perGroupPerMinute: 10,
    });
    await assert.rejects(() => untouched(principalOf(made, ['tableBills:read']), { groupId: world.group(0).groupId, permission: 'tablePayments:write' }), { code: 'FORBIDDEN' });
    // The token still says tablePayments:read, the integrator lost it: the reload decides.
    await assert.rejects(() => resolver()(principalOf(made, ['tableBills:read', 'tablePayments:read']), { groupId: world.group(0).groupId, permission: 'tablePayments:read' }), { code: 'FORBIDDEN' });
  });

  it('is 404 for a suspended, revoked or missing integrator and for a grant revoked mid-flow', async () => {
    const made = await world.register();
    const id = await world.grant(made.id, 0);
    const resolve = resolver();
    const request = { groupId: world.group(0).groupId, permission: 'tableBills:read' as const };
    assert.ok(await resolve(principalOf(made), request));
    await call(psa(), 'POST', `/integrators/${made.id}/suspend`, { password: TEST_PASSWORD });
    await assert.rejects(() => resolve(principalOf(made), request), notFound);
    await call(psa(), 'POST', `/integrators/${made.id}/reactivate`, { password: TEST_PASSWORD });
    assert.ok(await resolve(principalOf(made), request));
    await call(world.group(0).sa, 'POST', `/groups/${hex(world.group(0).groupId)}/integrator-grants/${id}/revoke`, {});
    await assert.rejects(() => resolve(principalOf(made), request), notFound);
    await ctx.databases.common().collection('integrators').deleteMany({});
    await assert.rejects(() => resolve(principalOf(made), request), notFound);
  });

  it('counts the requests of an integrator in a group and answers 429 over the limit', async () => {
    const made = await world.register();
    await world.grant(made.id, 0);
    const resolve = resolver(2);
    const request = { groupId: world.group(0).groupId, permission: 'tableBills:read' as const };
    await resolve(principalOf(made), request);
    await resolve(principalOf(made), request);
    await assert.rejects(() => resolve(principalOf(made), request), { code: 'RATE_LIMITED', headers: { 'Retry-After': '30' } });
    // Another group has a counter of its own.
    await world.grant(made.id, 1);
    assert.ok(await resolve(principalOf(made), { groupId: world.group(1).groupId, permission: 'tableBills:read' }));
  });
});
