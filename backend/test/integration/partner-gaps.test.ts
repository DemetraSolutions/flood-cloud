import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { createIntegratorGrantsRepository } from '../../src/modules/integrators/integrator-grants.repository.ts';
import { createIntegratorGrantsService } from '../../src/modules/integrators/integrator-grants.service.ts';
import { createIntegratorsRepository } from '../../src/modules/integrators/integrators.repository.ts';
import { createIntegratorsService } from '../../src/modules/integrators/integrators.service.ts';
import { noopIntegratorAccessHook } from '../../src/modules/integrators/integrators.hooks.ts';
import { createGrantPlaces } from '../../src/modules/integrators/integrator-places.ts';
import { createAuthenticateIntegrator } from '../../src/modules/partner/authenticate-integrator.ts';
import { createPartnerMe } from '../../src/modules/partner/partner.me.ts';
import { createPartnerGroups } from '../../src/modules/partner/partner.repository.ts';
import { createPasswordRecheck } from '../../src/shared/security/password-recheck.ts';
import { createPartnerTokenEndpoint } from '../../src/modules/partner/partner.token.ts';
import { newIntegratorKey, signAssertion, TEST_TOKEN_URL } from '../helpers/partner.ts';
import { generateSecret } from '../../src/shared/security/secrets.ts';
import { newBrowserKey, signProof, TEST_API_PUBLIC_BASE_URL } from '../helpers/dpop.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import type { Databases } from '../../src/db/databases.ts';
import type { IntegratorGrant, Integrator, GrantActor } from '../../src/modules/integrators/integrators.types.ts';

let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => {
  await ctx.cleanup();
});

const client = { requestId: 'req-1', ip: null, userAgent: null };
const by: GrantActor = { userId: new ObjectId(), role: 'SA', onBehalf: false };
const grantOf = (overrides: Partial<IntegratorGrant> = {}): IntegratorGrant => ({
  id: new ObjectId(),
  integratorId: new ObjectId(),
  groupId: new ObjectId(),
  permissions: ['tableBills:read'],
  placeIds: null,
  status: 'active',
  grantedBy: by,
  grantedAt: new Date(),
  updatedAt: new Date(),
  updatedBy: by,
  revokedAt: null,
  revokedBy: null,
  acknowledgedAt: new Date(),
  ...overrides,
});

describe('the services, where the routes cannot reach', () => {
  it('refuses a role that is not SA, PSA or dealer, whatever the route says', async () => {
    const service = createIntegratorGrantsService({
      grants: {} as never,
      integrators: {} as never,
      places: {} as never,
      passwordRecheck: async () => undefined,
      hook: noopIntegratorAccessHook,
      activityLog: memoryActivityLog(),
      now: Date.now,
    });
    const principal = { role: 'CA', userId: new ObjectId() } as never;
    const access = { groupId: new ObjectId() } as never;
    await assert.rejects(() => service.create(principal, access, { integratorId: new ObjectId(), permissions: ['tableBills:read'] }, client), { code: 'FORBIDDEN' });
    await assert.rejects(() => service.revoke(principal, access, new ObjectId(), {}, client), { code: 'FORBIDDEN' });
  });

  it('is a CONFLICT when the grant is revoked between the read and the write, and works with an integrator without a name', async () => {
    const current = grantOf();
    const events = memoryActivityLog();
    const service = createIntegratorGrantsService({
      grants: { findInGroup: async () => current, update: async () => null } as never,
      integrators: { findById: async () => ({ maxPermissions: ['tableBills:read', 'tablePayments:read'] }), names: async () => new Map() } as never,
      places: { missing: async () => new Set() },
      passwordRecheck: async () => undefined,
      hook: noopIntegratorAccessHook,
      activityLog: events,
      now: Date.now,
    });
    const principal = { role: 'SA', userId: by.userId } as never;
    const access = { groupId: current.groupId } as never;
    await assert.rejects(() => service.update(principal, access, current.id, { permissions: ['tablePayments:read'] }, client), { code: 'CONFLICT' });
    // No change: the grant comes back with an empty name when the integrator is gone.
    const same = await service.update(principal, access, current.id, { permissions: ['tableBills:read'] }, client);
    assert.equal(same.integratorName, '');
    assert.equal(events.entries.length, 0);
  });

  it('records a grant event without an address when the client has none', async () => {
    const events = memoryActivityLog();
    const current = grantOf();
    const service = createIntegratorGrantsService({
      grants: { revoke: async () => ({ grant: { ...current, status: 'revoked' }, changed: true }) } as never,
      integrators: { names: async () => new Map([[current.integratorId.toHexString(), 'Fixture']]) } as never,
      places: {} as never,
      passwordRecheck: async () => undefined,
      hook: noopIntegratorAccessHook,
      activityLog: events,
      now: Date.now,
    });
    await service.revoke({ role: 'SA', userId: by.userId } as never, { groupId: current.groupId } as never, current.id, {}, client);
    assert.equal(events.entries[0]?.ip, undefined);
    assert.equal(events.entries[0]?.metadata?.['integratorName'], 'Fixture');
  });

  it('is a CONFLICT when the integrator is revoked between the read and the write', async () => {
    const current = { id: new ObjectId(), status: 'active', name: 'X', legalName: 'X', securityContact: 'a@b.test', termsVersion: '1', maxPermissions: ['tableBills:read'], ipAllowlist: null, limits: null, keys: [] } as unknown as Integrator;
    const service = createIntegratorsService({
      repository: { findById: async () => current, update: async () => null } as never,
      tokens: {} as never,
      passwordRecheck: async () => undefined,
      hook: noopIntegratorAccessHook,
      activityLog: memoryActivityLog(),
      now: Date.now,
    });
    await assert.rejects(() => service.update({ role: 'PSA', userId: by.userId } as never, current.id, { name: 'Y' }, client), { code: 'CONFLICT' });
  });
});

describe('the access hook of the grants and of the settings', () => {
  const principal = { role: 'SA', userId: by.userId } as never;
  const hookOf = (calls: string[]) => ({
    integratorSuspended: async () => void calls.push('suspended'),
    integratorRevoked: async () => void calls.push('revoked'),
    grantRevoked: async () => void calls.push('grantRevoked'),
    grantNarrowed: async () => void calls.push('grantNarrowed'),
    integratorNarrowed: async () => void calls.push('integratorNarrowed'),
    partnerApiDisabled: async () => void calls.push('partnerApiDisabled'),
  });

  it('runs again for a grant that was already revoked, and records the event only the first time', async () => {
    const calls: string[] = [];
    const events = memoryActivityLog();
    const current = grantOf({ status: 'revoked' });
    let changed = true;
    const service = createIntegratorGrantsService({
      grants: { revoke: async () => ({ grant: current, changed }) } as never,
      integrators: { names: async () => new Map() } as never,
      places: {} as never,
      passwordRecheck: async () => undefined,
      hook: hookOf(calls),
      activityLog: events,
      now: Date.now,
    });
    const access = { groupId: current.groupId } as never;
    await service.revoke(principal, access, current.id, {}, client);
    changed = false;
    await service.revoke(principal, access, current.id, {}, client);
    assert.deepEqual(calls, ['grantRevoked', 'grantRevoked']);
    assert.equal(events.entries.length, 1);
  });

  it('runs when a permission or a place is taken away, and not when access only widens or stays', async () => {
    const [a, b] = [new ObjectId(), new ObjectId()];
    const cases: Array<[Partial<IntegratorGrant>, Record<string, unknown>, boolean]> = [
      [{ permissions: ['tableBills:read', 'tablePayments:read'] }, { permissions: ['tableBills:read'] }, true],
      [{ permissions: ['tableBills:read'] }, { permissions: ['tableBills:read', 'tablePayments:read'] }, false],
      [{ placeIds: null }, { placeIds: [a] }, true],
      [{ placeIds: [a, b] }, { placeIds: [a] }, true],
      [{ placeIds: [a] }, { placeIds: [a, b] }, false],
      [{ placeIds: [a] }, { placeIds: null }, false],
    ];
    for (const [before, patch, expected] of cases) {
      const calls: string[] = [];
      const current = grantOf({ permissions: ['tableBills:read'], ...before });
      const service = createIntegratorGrantsService({
        grants: {
          findInGroup: async () => current,
          update: async (_g: unknown, _i: unknown, changes: Partial<IntegratorGrant>) => ({ ...current, ...changes }),
        } as never,
        integrators: { findById: async () => ({ maxPermissions: ['tableBills:read', 'tablePayments:read'] }), names: async () => new Map() } as never,
        places: { missing: async () => new Set() },
        passwordRecheck: async () => undefined,
        hook: hookOf(calls),
        activityLog: memoryActivityLog(),
        now: Date.now,
      });
      await service.update(principal, { groupId: current.groupId } as never, current.id, patch as never, client);
      assert.deepEqual(calls, expected ? ['grantNarrowed'] : [], JSON.stringify([before, patch]));
    }
  });

  it('tells the hook when the PSA switches the partner API off, also on a repeat, and not for anything else', async () => {
    const { createSettingsService } = await import('../../src/modules/settings/settings.service.ts');
    const { createSettingsRepository } = await import('../../src/modules/settings/settings.repository.ts');
    const { principalOf } = await import('../helpers/principal.ts');
    const calls: string[] = [];
    const service = createSettingsService({ repository: createSettingsRepository(ctx.databases), activityLog: memoryActivityLog(), versionKey: Buffer.alloc(32, 7), sustainedDefault: 'report', limits: { perMinute: 1, perHour: 2, perDay: 3 }, now: () => 0, partnerHook: hookOf(calls) });
    const admin = principalOf('PSA');
    const send = async (body: Record<string, unknown>) => service.replaceSecurityPolicy(admin, (await service.getSecurityPolicy()).version, body as never, client, null);
    await send({ partnerApi: 'disabled' });
    await send({ partnerApi: 'disabled' });
    await send({ partnerApi: 'enabled' });
    assert.deepEqual(calls, ['partnerApiDisabled', 'partnerApiDisabled']);
  });
});

describe('the token endpoint, where the request has no address', () => {
  it('records the rejected assertion without an address', async () => {
    const events = memoryActivityLog();
    const mine = newIntegratorKey();
    const integratorId = new ObjectId();
    const future = new Date(Date.now() + 1e6);
    const now = Math.floor(Date.now() / 1000);
    const endpoint = createPartnerTokenEndpoint({
      integrators: { findById: async () => ({ id: integratorId, status: 'active', ipAllowlist: null, keys: [{ kid: 'k'.repeat(16), revokedAt: null, expiresAt: future, jwk: mine.jwk }] }) } as never,
      tokens: {} as never,
      rateLimiter: memoryRateLimiter(),
      perIntegrator: { bucket: 'b', limit: 5 },
      tokenUrl: TEST_TOKEN_URL,
      apiPublicBaseUrl: TEST_API_PUBLIC_BASE_URL,
      activityLog: events,
      now: Date.now,
    });
    const assertion = signAssertion(mine, { kid: 'k'.repeat(16), integratorId: integratorId.toHexString(), now, signWith: newIntegratorKey() });
    const body = { grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion };
    const proof = signProof(newBrowserKey(), { method: 'POST', path: '/partner/v1/oauth/token', iat: now });
    const req = { method: 'POST', originalUrl: '/partner/v1/oauth/token', body, ip: undefined, get: (name: string) => (name === 'dpop' ? proof : undefined) } as never;
    await assert.rejects(async () => endpoint(req, { locals: { requestId: 'r' } } as never), { oauthCode: 'invalid_client' });
    assert.equal(events.entries.length, 1);
    assert.equal(events.entries[0]?.ip, undefined);
  });
});

describe('the repositories over the database', () => {
  it('answers null for a write on a grant or an integrator that is not there', async () => {
    const grants = createIntegratorGrantsRepository(ctx.databases);
    assert.equal(await grants.update(new ObjectId(), new ObjectId(), { permissions: ['tableBills:read'] }, new Date(), by), null);
    const integrators = createIntegratorsRepository(ctx.databases);
    assert.equal(await integrators.update(new ObjectId(), { name: 'Nobody' }, new Date(), { userId: by.userId, role: 'PSA' }), null);
  });

  it('lets an error that is not a duplicate name through unchanged', async () => {
    const boom = new Error('storage failure');
    const stub = { common: () => ({ collection: () => ({ findOneAndUpdate: async () => Promise.reject(boom) }) }) } as unknown as Databases;
    await assert.rejects(() => createIntegratorsRepository(stub).update(new ObjectId(), { name: 'X' }, new Date(), { userId: by.userId, role: 'PSA' }), boom);
  });

  it('gives a place and a group with no name an empty one', async () => {
    const group = new ObjectId();
    const place = new ObjectId();
    const company = new ObjectId();
    await ctx.databases.common().collection('groups').insertOne({ _id: group, status: true, trash: false });
    await ctx.databases.common().collection('companies').insertOne({ _id: company, groupId: group, trash: false });
    await ctx.databases.common().collection('places').insertOne({ _id: place, groupId: group, companyId: company, status: true, trash: false });
    assert.equal((await createPartnerGroups(ctx.databases).usable([group])).get(group.toHexString()), '');
    assert.deepEqual(await createGrantPlaces(ctx.databases).live(group, [place]), [{ id: place, name: '' }]);
  });
});

describe('the handlers, where the middleware before them cannot let a request through', () => {
  it('answers 401 from /me for an integrator that vanished after the authentication', async () => {
    const handler = createPartnerMe({ integrators: { findById: async () => null }, grants: {} as never, groups: {} as never, places: {} as never });
    await assert.rejects(async () => handler({} as never, { locals: { integrator: { integratorId: new ObjectId() } } } as never, () => undefined), { code: 'UNAUTHENTICATED' });
  });

  it('records the first excess without an address when the request has none', async () => {
    const events = memoryActivityLog();
    const integratorId = new ObjectId();
    const token = generateSecret('fc_iat_');
    const browser = newBrowserKey();
    const future = new Date(Date.now() + 1e6);
    const authenticate = createAuthenticateIntegrator({
      integrators: { findById: async () => ({ id: integratorId, status: 'active', keys: [{ kid: 'k', revokedAt: null, expiresAt: future }], ipAllowlist: null, limits: { perMinute: 1, perDay: 5 }, maxPermissions: [] }) } as never,
      tokens: { findByHash: async () => ({ integratorId, kid: 'k', jkt: browser.jkt, expiresAt: future }) } as never,
      rateLimiter: memoryRateLimiter(),
      activityLog: events,
      apiPublicBaseUrl: TEST_API_PUBLIC_BASE_URL,
      defaults: { perMinute: 1, perDay: 1 },
      now: Date.now,
    });
    const request = () =>
      ({ get: (name: string) => (name === 'authorization' ? `DPoP ${token}` : name === 'dpop' ? signProof(browser, { method: 'GET', path: '/partner/v1/me', iat: Math.floor(Date.now() / 1000), accessToken: token }) : undefined), method: 'GET', originalUrl: '/partner/v1/me', ip: undefined }) as never;
    const response = () => ({ locals: { requestId: 'r' }, set: () => undefined }) as never;
    await authenticate(request(), response(), () => undefined);
    await assert.rejects(async () => authenticate(request(), response(), () => undefined), { code: 'RATE_LIMITED' });
    assert.equal(events.entries.length, 1);
    assert.equal(events.entries[0]?.ip, undefined);
  });

  it('records a failed password check of a user with no group, and one with a group', async () => {
    const events = memoryActivityLog();
    const recheck = createPasswordRecheck({
      users: { findLoginRecordById: async () => ({ legacyPasswordHash: 'x'.repeat(40) }) } as never,
      credentials: { find: async () => null } as never,
      activityLog: events,
      pepper: new Secret('p'.repeat(16)),
    });
    const groupId = new ObjectId();
    await assert.rejects(() => recheck({ userId: new ObjectId(), role: 'SA', groupId }, 'nope', client), { code: 'FORBIDDEN' });
    await assert.rejects(() => recheck({ userId: new ObjectId(), role: 'PSA', groupId: null }, 'nope', client), { code: 'FORBIDDEN' });
    const withCredentials = createPasswordRecheck({
      users: { findLoginRecordById: async () => ({ legacyPasswordHash: 'x'.repeat(40) }) } as never,
      credentials: { find: async () => ({ passwordHash: 'scrypt$not-a-real-hash', legacyHashFingerprint: null }) } as never,
      activityLog: events,
      pepper: new Secret('p'.repeat(16)),
    });
    await assert.rejects(() => withCredentials({ userId: new ObjectId(), role: 'PSA', groupId: null }, 'nope', client), { code: 'FORBIDDEN' });
    assert.equal(events.entries[0]?.groupId?.toHexString(), groupId.toHexString());
    assert.equal(events.entries[1]?.groupId, undefined);
  });
});
