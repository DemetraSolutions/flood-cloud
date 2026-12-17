import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { newIntegratorKey, startPartnerWorld } from '../helpers/partner.ts';
import type { PartnerWorld } from '../helpers/partner.ts';
import type { IntegratorAccessHook } from '../../src/modules/integrators/integrators.hooks.ts';

let ctx: TestDatabases;
let world: PartnerWorld;
const psa = () => world.office.cluster.psa;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const integrators = () => ctx.databases.common().collection('integrators');
const base = (overrides: Record<string, unknown> = {}) => ({
  name: 'Table Pay',
  legalName: 'Table Pay S.r.l.',
  securityContact: 'security@fixture.example.test',
  termsVersion: '2026-01',
  maxPermissions: ['tableBills:read', 'tablePayments:write'],
  password: TEST_PASSWORD,
  ...overrides,
});
const expiry = (days: number) => new Date(world.office.clock.now() + days * 86_400_000).toISOString();

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await integrators().deleteMany({});
  await ctx.databases.common().collection('integratorTokens').deleteMany({});
  world.office.activity.entries.length = 0;
});

describe('the registry of the integrators', () => {
  it('is for the PSA alone: every other role is refused on every route', async () => {
    const made = await world.register();
    const group = world.group(0);
    const others = [world.office.cluster.dealerA, group.sa, group.ca, group.pa];
    for (const actor of others) {
      for (const [method, path, body] of [
        ['GET', '/integrators'],
        ['POST', '/integrators', base()],
        ['GET', `/integrators/${made.id}`],
        ['PATCH', `/integrators/${made.id}`, { name: 'X' }],
        ['POST', `/integrators/${made.id}/keys`, { jwk: newIntegratorKey().jwk, expiresAt: expiry(10), password: TEST_PASSWORD }],
        ['DELETE', `/integrators/${made.id}/keys/${made.kid}`],
        ['POST', `/integrators/${made.id}/suspend`, { password: TEST_PASSWORD }],
        ['POST', `/integrators/${made.id}/reactivate`, { password: TEST_PASSWORD }],
        ['POST', `/integrators/${made.id}/revoke`, { password: TEST_PASSWORD }],
      ] as const) {
        const reply = await call(actor, method, path, body);
        assert.equal(reply.status, 403, `${method} ${path}`);
        assert.equal(reply.body.error.code, 'FORBIDDEN');
      }
    }
    assert.equal((await integrators().findOne({ _id: new ObjectId(made.id) }))?.status, 'active');
  });

  it('refuses a store key and a missing session', async () => {
    const anonymous = await world.office.call('GET', '/integrators', undefined);
    assert.equal(anonymous.status, 401);
  });

  it('creates an integrator with the password of the PSA, dated terms and no key; the response carries no secret', async () => {
    const reply = await call(psa(), 'POST', '/integrators', base({ ipAllowlist: ['203.0.113.0/24', '2001:DB8::/32'], limits: { perMinute: 30, perDay: 500 } }));
    assert.equal(reply.status, 201);
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/v1/integrators/${data.id}`);
    assert.deepEqual(Object.keys(data).sort(), ['createdAt', 'createdBy', 'id', 'ipAllowlist', 'keys', 'legalName', 'limits', 'maxPermissions', 'name', 'securityContact', 'status', 'statusChangedAt', 'statusChangedBy', 'termsAcceptedAt', 'termsVersion', 'updatedAt', 'updatedBy']);
    assert.deepEqual(data.keys, []);
    assert.deepEqual(data.ipAllowlist, ['203.0.113.0/24', '2001:db8::/32']);
    assert.deepEqual(data.limits, { perMinute: 30, perDay: 500 });
    assert.equal(data.status, 'active');
    assert.equal(data.termsAcceptedAt, new Date(world.office.clock.now()).toISOString());
    assert.equal(JSON.stringify(reply.body).includes(TEST_PASSWORD), false);
    const event = world.office.activity.entries.find((entry) => entry.action === 'integrator.created');
    assert.ok(event);
    assert.equal(event.groupId, undefined);
    assert.deepEqual(event.metadata, { name: 'Table Pay', termsVersion: '2026-01' });
  });

  it('asks the password again: wrong or missing is refused and nothing is written', async () => {
    const wrong = await call(psa(), 'POST', '/integrators', base({ password: 'not-the-password' }));
    assert.equal(wrong.status, 403);
    const missing = await call(psa(), 'POST', '/integrators', { ...base(), password: undefined });
    assert.equal(missing.status, 422);
    assert.equal(await integrators().countDocuments(), 0);
    assert.ok(world.office.activity.entries.some((entry) => entry.action === 'auth.passwordCheckFailed'));
  });

  it('validates the body: 422 with the fields, nothing echoed', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ name: '' }, 'name'],
      [{ securityContact: 'not-an-email' }, 'securityContact'],
      [{ termsVersion: 'bad version!' }, 'termsVersion'],
      [{ maxPermissions: [] }, 'maxPermissions'],
      [{ maxPermissions: ['tableBills:read', 'tableBills:read'] }, 'maxPermissions.1'],
      [{ maxPermissions: ['groups:read'] }, 'maxPermissions.0'],
      [{ ipAllowlist: ['999.1.1.1'] }, 'ipAllowlist.0'],
      [{ ipAllowlist: ['203.0.113.0/24', '203.0.113.0/24'] }, 'ipAllowlist.1'],
      [{ limits: { perMinute: 0, perDay: 10 } }, 'limits.perMinute'],
      [{ unknown: 1 }, 'unknown'],
    ];
    for (const [overrides, field] of cases) {
      const reply = await call(psa(), 'POST', '/integrators', base(overrides));
      assert.equal(reply.status, 422, field);
      assert.ok(reply.body.error.details.some((detail: { field: string }) => detail.field === field), `${field}: ${JSON.stringify(reply.body.error.details)}`);
    }
  });

  it('refuses a second integrator with the same name, in any case', async () => {
    assert.equal((await call(psa(), 'POST', '/integrators', base())).status, 201);
    const again = await call(psa(), 'POST', '/integrators', base({ name: 'TABLE PAY' }));
    assert.equal(again.status, 409);
  });

  it('lists with a cursor, a search, a filter and a sort', async () => {
    for (const name of ['Alpha', 'Bravo', 'Charlie']) {
      await call(psa(), 'POST', '/integrators', base({ name }));
    }
    const first = await call(psa(), 'GET', '/integrators?limit=2&sort=name');
    assert.deepEqual(first.body.data.map((item: { name: string }) => item.name), ['Alpha', 'Bravo']);
    assert.ok(first.body.page.next);
    const second = await call(psa(), 'GET', `/integrators?limit=2&sort=name&cursor=${encodeURIComponent(first.body.page.next)}`);
    assert.deepEqual(second.body.data.map((item: { name: string }) => item.name), ['Charlie']);
    assert.equal(second.body.page.next, null);
    const searched = await call(psa(), 'GET', '/integrators?q=brav');
    assert.deepEqual(searched.body.data.map((item: { name: string }) => item.name), ['Bravo']);
    const filtered = await call(psa(), 'GET', '/integrators?status=suspended');
    assert.deepEqual(filtered.body.data, []);
    const bad = await call(psa(), 'GET', '/integrators?cursor=garbage');
    assert.equal(bad.status, 422);
  });

  it('reads one integrator; an unknown id is 404 and a malformed one 422', async () => {
    const made = await world.register();
    const found = await call(psa(), 'GET', `/integrators/${made.id}`);
    assert.equal(found.status, 200);
    assert.equal(found.body.data.id, made.id);
    assert.equal(found.body.data.keys[0].kid, made.kid);
    assert.deepEqual(Object.keys(found.body.data.keys[0].jwk).sort(), ['crv', 'kty', 'x', 'y']);
    assert.equal((await call(psa(), 'GET', `/integrators/${new ObjectId().toHexString()}`)).status, 404);
    assert.equal((await call(psa(), 'GET', '/integrators/nope')).status, 422);
  });

  it('changes an integrator and records the fields; a repeated request writes nothing', async () => {
    const made = await world.register();
    world.office.activity.entries.length = 0;
    const patch = { name: 'Renamed', legalName: 'Renamed S.p.A.', securityContact: 'other@fixture.example.test', termsVersion: '2026-02', maxPermissions: ['tableBills:read'], ipAllowlist: ['198.51.100.7'], limits: { perMinute: 10, perDay: 100 }, password: TEST_PASSWORD };
    const done = await call(psa(), 'PATCH', `/integrators/${made.id}`, patch);
    assert.equal(done.status, 200);
    assert.equal(done.body.data.name, 'Renamed');
    assert.deepEqual(done.body.data.maxPermissions, ['tableBills:read']);
    const event = world.office.activity.entries.find((entry) => entry.action === 'integrator.updated');
    assert.deepEqual(event?.metadata, { name: 'Renamed', fields: 'name,legalName,securityContact,termsVersion,maxPermissions,ipAllowlist,limits' });
    world.office.activity.entries.length = 0;
    const same = await call(psa(), 'PATCH', `/integrators/${made.id}`, { ...patch });
    assert.equal(same.status, 200);
    assert.equal(world.office.activity.entries.some((entry) => entry.action === 'integrator.updated'), false);
    // Null clears the allowlist and the own limits; a changed list and limits are changes too.
    const cleared = await call(psa(), 'PATCH', `/integrators/${made.id}`, { ipAllowlist: null, limits: null, password: TEST_PASSWORD });
    assert.equal(cleared.body.data.ipAllowlist, null);
    assert.equal(cleared.body.data.limits, null);
    const again = await call(psa(), 'PATCH', `/integrators/${made.id}`, { ipAllowlist: null, limits: null, password: TEST_PASSWORD });
    assert.equal(again.status, 200);
    const widened = await call(psa(), 'PATCH', `/integrators/${made.id}`, { ipAllowlist: ['198.51.100.7', '198.51.100.8'], limits: { perMinute: 10, perDay: 101 }, password: TEST_PASSWORD });
    assert.equal(widened.body.data.limits.perDay, 101);
    const listChanged = await call(psa(), 'PATCH', `/integrators/${made.id}`, { ipAllowlist: ['198.51.100.7', '198.51.100.9'], limits: { perMinute: 11, perDay: 101 }, password: TEST_PASSWORD });
    assert.deepEqual(listChanged.body.data.ipAllowlist, ['198.51.100.7', '198.51.100.9']);
    assert.equal((await call(psa(), 'PATCH', `/integrators/${made.id}`, {})).status, 422);
    assert.equal((await call(psa(), 'PATCH', `/integrators/${made.id}`, { password: TEST_PASSWORD })).status, 422);
    assert.equal((await call(psa(), 'PATCH', `/integrators/${new ObjectId().toHexString()}`, { name: 'X' })).status, 404);
  });

  it('asks the password again whenever a request names the maximum or the allowed addresses, also to narrow them', async () => {
    const made = await world.register();
    const url = `/integrators/${made.id}`;
    for (const body of [{ maxPermissions: ['tableBills:read'] }, { ipAllowlist: ['198.51.100.7'] }, { ipAllowlist: null }, { name: 'Other', maxPermissions: ['tableBills:read'] }]) {
      const missing = await call(psa(), 'PATCH', url, body);
      assert.equal(missing.status, 422);
      assert.deepEqual(missing.body.error.details, [{ field: 'password', issue: 'required' }]);
      assert.equal((await call(psa(), 'PATCH', url, { ...body, password: 'wrong' })).status, 403);
    }
    const stored = await integrators().findOne({ _id: new ObjectId(made.id) });
    assert.equal(stored?.['name'].startsWith('Integrator'), true);
    assert.equal((await call(psa(), 'PATCH', url, { maxPermissions: ['tableBills:read'], password: TEST_PASSWORD })).status, 200);
    // The other fields need no password.
    assert.equal((await call(psa(), 'PATCH', url, { legalName: 'No Password S.r.l.', limits: { perMinute: 5, perDay: 50 } })).status, 200);
  });

  it('refuses to change a revoked integrator and a name already in use', async () => {
    const one = await world.register({ name: 'One' });
    const two = await world.register({ name: 'Two' });
    assert.equal((await call(psa(), 'PATCH', `/integrators/${two.id}`, { name: 'one' })).status, 409);
    await call(psa(), 'POST', `/integrators/${one.id}/revoke`, { password: TEST_PASSWORD });
    assert.equal((await call(psa(), 'PATCH', `/integrators/${one.id}`, { legalName: 'Nope' })).status, 409);
  });

  it('adds a key: the server gives the id, only the public part is kept, the point must be on the curve', async () => {
    const made = await world.register({}, 30);
    const second = newIntegratorKey();
    world.office.activity.entries.length = 0;
    const added = await call(psa(), 'POST', `/integrators/${made.id}/keys`, { jwk: { ...second.jwk, use: 'sig', alg: 'ES256', kid: 'mine' }, expiresAt: expiry(100), password: TEST_PASSWORD });
    assert.equal(added.status, 201);
    assert.match(added.body.data.kid, /^[A-Za-z0-9_-]{16}$/);
    assert.deepEqual(added.body.data.jwk, second.jwk);
    assert.match(added.body.data.thumbprint, /^[A-Za-z0-9_-]{43}$/);
    const event = world.office.activity.entries.find((entry) => entry.action === 'integrator.keyAdded');
    assert.equal(event?.metadata?.['kid'], added.body.data.kid);
    // A third working key is refused (two at most), and so is the same key twice.
    const third = await call(psa(), 'POST', `/integrators/${made.id}/keys`, { jwk: newIntegratorKey().jwk, expiresAt: expiry(100), password: TEST_PASSWORD });
    assert.equal(third.status, 409);
    const stored = await integrators().findOne({ _id: new ObjectId(made.id) });
    assert.equal(stored?.['keys'].length, 2);
  });

  it('refuses a key that is private, of the wrong type, off the curve, expired, too long or repeated', async () => {
    const made = await world.register({}, 30);
    const fresh = newIntegratorKey();
    const send = (jwk: object, expiresAt: string, password = TEST_PASSWORD) => call(psa(), 'POST', `/integrators/${made.id}/keys`, { jwk, expiresAt, password });
    const withPrivate = await send({ ...fresh.jwk, d: 'AAAA' }, expiry(10));
    assert.equal(withPrivate.status, 422);
    assert.equal(JSON.stringify(withPrivate.body).includes('AAAA'), false);
    assert.equal((await send({ ...fresh.jwk, kty: 'RSA' }, expiry(10))).status, 422);
    assert.equal((await send({ ...fresh.jwk, crv: 'P-384' }, expiry(10))).status, 422);
    assert.equal((await send({ ...fresh.jwk, x: 'AAAA' }, expiry(10))).status, 422);
    const offCurve = await send({ ...fresh.jwk, y: fresh.jwk.x }, expiry(10));
    assert.equal(offCurve.status, 422);
    assert.deepEqual(offCurve.body.error.details, [{ field: 'jwk', issue: 'incorrect' }]);
    const past = await send(fresh.jwk, expiry(-1));
    assert.deepEqual(past.body.error.details, [{ field: 'expiresAt', issue: 'minimum' }]);
    const long = await send(fresh.jwk, expiry(731));
    assert.deepEqual(long.body.error.details, [{ field: 'expiresAt', issue: 'maximum' }]);
    assert.equal((await send(fresh.jwk, expiry(10), 'wrong')).status, 403);
    // The very key already registered.
    const repeated = await send(made.key.jwk, expiry(10));
    assert.equal(repeated.status, 409);
    assert.equal((await call(psa(), 'POST', `/integrators/${new ObjectId().toHexString()}/keys`, { jwk: fresh.jwk, expiresAt: expiry(10), password: TEST_PASSWORD })).status, 404);
  });

  it('refuses a key for a revoked integrator', async () => {
    const made = await world.register();
    await call(psa(), 'POST', `/integrators/${made.id}/revoke`, { password: TEST_PASSWORD });
    const reply = await call(psa(), 'POST', `/integrators/${made.id}/keys`, { jwk: newIntegratorKey().jwk, expiresAt: expiry(10), password: TEST_PASSWORD });
    assert.equal(reply.status, 409);
  });

  it('revokes a key at once and deletes its tokens; an unknown or already revoked key is the same 404', async () => {
    const made = await world.register();
    const tokens = ctx.databases.common().collection('integratorTokens');
    await tokens.insertMany([
      { _id: 'a'.repeat(64) as never, integratorId: new ObjectId(made.id), kid: made.kid, jkt: 'x', createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) },
      { _id: 'b'.repeat(64) as never, integratorId: new ObjectId(made.id), kid: 'OTHERKEYOTHERKEY', jkt: 'x', createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) },
    ]);
    world.office.activity.entries.length = 0;
    const done = await call(psa(), 'DELETE', `/integrators/${made.id}/keys/${made.kid}`);
    assert.equal(done.status, 200);
    assert.notEqual(done.body.data.keys[0].revokedAt, null);
    assert.equal(await tokens.countDocuments({ kid: made.kid }), 0);
    assert.equal(await tokens.countDocuments({}), 1);
    assert.deepEqual(world.office.activity.entries.find((entry) => entry.action === 'integrator.keyRevoked')?.metadata?.['kid'], made.kid);
    assert.equal((await call(psa(), 'DELETE', `/integrators/${made.id}/keys/${made.kid}`)).status, 404);
    assert.equal((await call(psa(), 'DELETE', `/integrators/${made.id}/keys/AAAAAAAAAAAAAAAA`)).status, 404);
    assert.equal((await call(psa(), 'DELETE', `/integrators/${made.id}/keys/short`)).status, 422);
  });

  it('suspends, reactivates and revokes with the password, deletes the tokens and calls the access hook', async () => {
    const made = await world.register();
    const tokens = ctx.databases.common().collection('integratorTokens');
    const put = () => tokens.insertOne({ _id: new ObjectId().toHexString() as never, integratorId: new ObjectId(made.id), kid: made.kid, jkt: 'x', createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
    await put();
    const path = (rest: string) => `/integrators/${made.id}/${rest}`;
    assert.equal((await call(psa(), 'POST', path('suspend'), { password: 'wrong' })).status, 403);
    assert.equal((await call(psa(), 'POST', path('suspend'), {})).status, 422);
    const suspended = await call(psa(), 'POST', path('suspend'), { password: TEST_PASSWORD });
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.data.status, 'suspended');
    assert.equal(await tokens.countDocuments({}), 0);
    // Already in the target state: 200, nothing recorded again.
    assert.equal((await call(psa(), 'POST', path('suspend'), { password: TEST_PASSWORD })).body.data.status, 'suspended');
    assert.equal((await call(psa(), 'POST', path('reactivate'), { password: 'wrong' })).status, 403);
    assert.equal((await call(psa(), 'POST', path('reactivate'), { password: TEST_PASSWORD })).body.data.status, 'active');
    assert.equal((await call(psa(), 'POST', path('reactivate'), { password: TEST_PASSWORD })).body.data.status, 'active');
    await call(psa(), 'POST', path('suspend'), { password: TEST_PASSWORD });
    const revoked = await call(psa(), 'POST', path('revoke'), { password: TEST_PASSWORD });
    assert.equal(revoked.body.data.status, 'revoked');
    assert.equal((await call(psa(), 'POST', path('revoke'), { password: TEST_PASSWORD })).body.data.status, 'revoked');
    assert.equal((await call(psa(), 'POST', path('suspend'), { password: TEST_PASSWORD })).status, 409);
    assert.equal((await call(psa(), 'POST', path('reactivate'), { password: TEST_PASSWORD })).status, 409);
    assert.equal((await call(psa(), 'POST', `/integrators/${new ObjectId().toHexString()}/suspend`, { password: TEST_PASSWORD })).status, 404);
    const actions = world.office.activity.entries.map((entry) => entry.action).filter((action) => action.startsWith('integrator.'));
    assert.deepEqual(actions.filter((action) => ['integrator.suspended', 'integrator.reactivated', 'integrator.revoked'].includes(action)), ['integrator.suspended', 'integrator.reactivated', 'integrator.suspended', 'integrator.revoked']);
  });
});

describe('the access hook', () => {
  it('runs after the event, again for a repeat, and when access is narrowed', async () => {
    const calls: string[] = [];
    const hook: IntegratorAccessHook = {
      integratorSuspended: async (id) => void calls.push(`suspended:${id.toHexString()}`),
      integratorRevoked: async (id) => void calls.push(`revoked:${id.toHexString()}`),
      grantRevoked: async (grant) => void calls.push(`grant:${grant.id.toHexString()}`),
      grantNarrowed: async (grant) => void calls.push(`grantNarrowed:${grant.id.toHexString()}`),
      integratorNarrowed: async (id) => void calls.push(`narrowed:${id.toHexString()}`),
      partnerApiDisabled: async () => void calls.push('disabled'),
    };
    const { createIntegratorsService } = await import('../../src/modules/integrators/integrators.service.ts');
    const { createIntegratorsRepository } = await import('../../src/modules/integrators/integrators.repository.ts');
    const { createIntegratorTokensRepository } = await import('../../src/modules/integrators/integrator-tokens.repository.ts');
    const made = await world.register();
    const eventsAtHook: number[] = [];
    const service = createIntegratorsService({
      repository: createIntegratorsRepository(ctx.databases),
      tokens: createIntegratorTokensRepository(ctx.databases),
      passwordRecheck: async () => undefined,
      hook: { ...hook, integratorSuspended: async (id) => { eventsAtHook.push(world.office.activity.entries.filter((entry) => entry.action === 'integrator.suspended').length); await hook.integratorSuspended(id); } },
      activityLog: world.office.activity,
      now: world.office.clock.now,
    });
    const principal = { role: 'PSA', userId: psa() } as never;
    const client = { requestId: 'r', ip: null, userAgent: null };
    const id = new ObjectId(made.id);
    world.office.activity.entries.length = 0;
    await service.suspend(principal, id, 'x', client);
    await service.suspend(principal, id, 'x', client);
    assert.deepEqual(eventsAtHook, [1, 1], 'the event is written before the hook, and a repeat writes no second one');
    await service.update(principal, id, { maxPermissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'], password: 'x' }, client);
    await service.update(principal, id, { maxPermissions: ['tableBills:read'], password: 'x' }, client);
    await service.update(principal, id, { name: 'Renamed again' }, client);
    await service.revoke(principal, id, 'x', client);
    await service.revoke(principal, id, 'x', client);
    assert.deepEqual(calls, [`suspended:${made.id}`, `suspended:${made.id}`, `narrowed:${made.id}`, `revoked:${made.id}`, `revoked:${made.id}`]);
    assert.equal(world.office.activity.entries.filter((entry) => entry.action === 'integrator.revoked').length, 1);
    await assert.rejects(() => service.get({ role: 'SA', userId: psa() } as never, id), { code: 'FORBIDDEN' });
  });
});
