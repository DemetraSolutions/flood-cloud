import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Request, Response } from 'express';
import { createAuthenticateMcp } from '../../src/modules/mcp/mcp.authenticate.ts';
import { createGrantEvents } from '../../src/modules/mcp-oauth/oauth.grant-events.ts';
import { createOAuthConsentService } from '../../src/modules/mcp-oauth/oauth-consent.service.ts';
import { createOAuthGrantsService } from '../../src/modules/mcp-oauth/oauth-grants.service.ts';
import type { OAuthGrant } from '../../src/modules/mcp-oauth/oauth-grants.repository.ts';
import { createTokenHandler } from '../../src/modules/mcp-oauth/oauth.token.ts';
import { createMcpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.ts';
import { createRegisterHandler } from '../../src/modules/mcp-oauth/oauth.register.ts';
import { OAuthError } from '../../src/modules/mcp-oauth/oauth.errors.ts';
import { oauthErrorHandler } from '../../src/modules/mcp-oauth/oauth.router.ts';
import { credentialFingerprint } from '../../src/modules/mcp-tokens/credential-fingerprint.ts';
import type { AuthRecord } from '../../src/modules/users/user.types.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { generateSecret, hashSecret } from '../../src/shared/security/secrets.ts';
import { TEST_PEPPER, hashWithTestPepper } from '../helpers/backoffice.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const USER_ID = fixtureId('user', 5);
const GROUP_ID = fixtureId('group', 1);
const FINGERPRINT = credentialFingerprint('legacy-hash', null);
const CLIENT = { requestId: 'req-1', ip: '203.0.113.9', userAgent: null };
const NO_IP = { requestId: 'req-2', ip: null, userAgent: null };
const NOW = Date.parse('2026-12-01T10:00:00.000Z');

const grant = (overrides: Partial<OAuthGrant> = {}): OAuthGrant => ({
  id: new ObjectId(),
  userId: USER_ID,
  clientId: 'client-1',
  clientName: 'Claude',
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  codeChallenge: 'c'.repeat(43),
  resource: 'https://api.example.test/api/mcp',
  scope: 'mcp:stats',
  createdAt: new Date(NOW - 1000),
  expiresAt: new Date(NOW + 86_400_000),
  codeHash: 'h',
  codeExpiresAt: new Date(NOW + 60_000),
  codeUsedAt: new Date(NOW - 900),
  accessHash: null,
  accessExpiresAt: new Date(NOW + 3_600_000),
  refreshHash: null,
  rotatedAt: null,
  lastUsedAt: null,
  revokedAt: null,
  revokedReason: null,
  createdBySessionId: new ObjectId(),
  credentialFingerprint: FINGERPRINT,
  ...overrides,
});

describe('the authentication of /mcp for an access token, on its own', () => {
  const SECRET = generateSecret('fc_moa_');
  const record = (): AuthRecord => ({
    user: { role: 'SA', status: 'active', trashed: false, groupId: GROUP_ID.toHexString(), language: 'it' } as never,
    anomalies: [],
    stored: { userId: USER_ID, role: 'SA', groupId: GROUP_ID, companyIds: [], placeIds: [], legacyPermissions: legacyPermissions({ status: true, modules: { stats: { r: true, w: false } }, sub: {}, options: {} }) },
  });
  const build = (planned: { grant?: OAuthGrant | null; touch?: () => Promise<void> } = {}) => {
    const { logger, events } = memoryLogger();
    const handler = createAuthenticateMcp({
      tokens: { findByHash: async () => assert.fail('a personal token was read'), touch: async () => undefined, revokeAllOfUser: async () => 0 },
      users: { findAuthRecord: async () => record(), findLegacyPasswordHash: async () => 'legacy-hash' },
      credentials: { find: async () => ({ passwordHash: null, mustChangePassword: false }) as never },
      groups: { findAvailability: async () => 'available' },
      scope: { listDealerGroupIds: async () => [], listCompanyPlaceIds: async () => [] },
      policy: { get: async () => ({ mcpTokens: 'enabled' }) as never },
      activityLog: memoryActivityLog(),
      rateLimiter: memoryRateLimiter(),
      logger,
      now: () => NOW,
      oauth: {
        grants: { findByAccessHash: async () => (planned.grant === undefined ? grant({ accessHash: hashSecret(SECRET) }) : planned.grant) },
        touch: planned.touch ?? (async () => undefined),
        resource: 'https://api.example.test/api/mcp',
        metadataUrl: 'https://api.example.test/api/.well-known/oauth-protected-resource/mcp',
      },
    });
    const run = async () => {
      const res = { locals: { requestId: 'req-1' } } as unknown as Response;
      const req = { get: (name: string) => (name === 'authorization' ? `Bearer ${SECRET}` : undefined), ip: undefined } as unknown as Request;
      let outcome: unknown = 'next';
      await handler(req, res, (error?: unknown) => void (outcome = error ?? 'next'));
      return { res, outcome };
    };
    return { run, events };
  };

  it('sets the principal of the grant (its id is the one the limits count) and swallows a failure of the update of lastUsedAt, logged', async () => {
    const stored = grant({ accessHash: hashSecret(SECRET) });
    const { run, events } = build({ grant: stored, touch: () => Promise.reject(new Error('database down')) });
    const { res } = await run();
    assert.deepEqual([res.locals.mcp!.kind, res.locals.mcp!.via, res.locals.mcp!.tokenId.equals(stored.id)], ['mcp', 'oauth', true]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(events.some((event) => event['msg'] === 'updating the last use of an MCP grant failed'), true);
    const recent = build({ grant: grant({ accessHash: hashSecret(SECRET), lastUsedAt: new Date(NOW) }) });
    assert.equal((await recent.run()).outcome, 'next');
  });

  it('is the same 401 for a grant that is not stored and for a hash that does not match, with no event', async () => {
    for (const planned of [{ grant: null }, { grant: grant({ accessHash: hashSecret('other') }) }, { grant: grant({ accessHash: null }) }]) {
      const { run } = build(planned);
      await assert.rejects(run(), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED' && error.headers['WWW-Authenticate']?.startsWith('Bearer error="invalid_token", resource_metadata='));
    }
  });
});

describe('the events of the grants on their own', () => {
  const build = (planned: { revoked?: boolean; record?: AuthRecord | null; count?: number } = {}) => {
    const activityLog = memoryActivityLog();
    const events = createGrantEvents({
      grants: { revoke: async () => planned.revoked !== false },
      revoker: { revokeAllOfUser: async () => planned.count ?? 2 },
      users: { findAuthRecord: async () => (planned.record === undefined ? ({ user: { role: 'SA' }, stored: { groupId: GROUP_ID } } as never) : planned.record) },
      activityLog,
      now: () => NOW,
    });
    return { events, activityLog };
  };

  it('write nothing when the grant was already revoked, and the user without a role or a group is an actor without them', async () => {
    const lost = build({ revoked: false });
    assert.equal(await lost.events.revoke(grant(), 'x', CLIENT), false);
    await lost.events.revokeForReuse(grant(), 'mcp.oauthCodeReuse', CLIENT);
    assert.deepEqual(lost.activityLog.entries, []);
    const gone = build({ record: null });
    assert.equal(await gone.events.revoke(grant(), 'revokedByClient', NO_IP), true);
    await gone.events.revokeForReuse(grant(), 'mcp.oauthRefreshReuse', CLIENT);
    assert.deepEqual(gone.activityLog.entries.map((entry) => [entry.action, entry.actor.role, entry.groupId, 'ip' in entry]), [['mcp.oauthGrantRevoked', undefined, undefined, false], ['mcp.oauthRefreshReuse', undefined, undefined, true]]);
  });

  it('record the bulk revocation of a changed password only when something was revoked, with the group when the user has one', async () => {
    const none = build({ count: 0 });
    await none.events.revokeAllOfUserOf(grant(), CLIENT);
    assert.deepEqual(none.activityLog.entries, []);
    const some = build();
    await some.events.revokeAllOfUserOf(grant(), CLIENT);
    const nobody = build({ record: null });
    await nobody.events.revokeAllOfUserOf(grant(), CLIENT);
    assert.deepEqual([...some.activityLog.entries, ...nobody.activityLog.entries].map((entry) => [entry.action, entry.groupId?.toHexString(), entry.metadata]), [
      ['mcp.tokensRevoked', GROUP_ID.toHexString(), { reason: 'passwordChanged', count: 2 }],
      ['mcp.tokensRevoked', undefined, { reason: 'passwordChanged', count: 2 }],
    ]);
  });
});

describe('the list of the connected apps on its own', () => {
  it('shows an app that never used its token with no date, and records the end of one for a user without a group from a client without an address', async () => {
    const activityLog = memoryActivityLog();
    const stored = grant({ lastUsedAt: null });
    const service = createOAuthGrantsService({ grants: { listLive: async () => [stored, grant({ lastUsedAt: new Date(NOW) })], revokeOwned: async () => stored }, activityLog, now: () => NOW });
    const principal = principalOf('SA', { groupId: null, userId: USER_ID });
    assert.deepEqual((await service.list(principal)).map((view) => view.lastUsedAt), [null, new Date(NOW).toISOString()]);
    await service.revoke(principal, stored.id, NO_IP);
    await service.revoke(principalOf('SA', { groupId: GROUP_ID, userId: USER_ID }), stored.id, CLIENT);
    assert.deepEqual(activityLog.entries.map((entry) => [entry.groupId?.toHexString(), 'ip' in entry]), [[undefined, false], [GROUP_ID.toHexString(), true]]);
  });
});

describe('the consent on its own', () => {
  const request = { id: new ObjectId(), clientId: 'client-1', redirectUri: 'https://claude.ai/api/mcp/auth_callback', state: null, codeChallenge: 'c'.repeat(43), scope: 'mcp:stats', resource: 'https://api.example.test/api/mcp', createdAt: new Date(NOW), expiresAt: new Date(NOW + 600_000) };
  const known = { clientId: 'client-1', clientName: 'Claude', redirectUris: [request.redirectUri], createdAt: new Date(NOW), lastUsedAt: null };
  const build = (planned: { login?: object | null; credentials?: object | null; revoked?: boolean; redirects?: { redirectUris: string[]; loopback: boolean; loopbackPaths: string[] }; sessionGone?: boolean } = {}) => {
    const activityLog = memoryActivityLog();
    const revokedGrants: string[] = [];
    const service = createOAuthConsentService({
      config: { legacyPasswordPepper: new Secret(TEST_PEPPER) },
      requests: { findPending: async () => request, claim: async () => request },
      clients: { find: async () => known, markUsed: async () => undefined },
      grants: { create: async () => grant(), revoke: async (_id, reason) => (revokedGrants.push(reason), true) },
      sessions: { findById: async () => (planned.sessionGone === true ? null : ({ revokedAt: planned.revoked === true ? new Date(NOW) : null }) as never) },
      redirects: planned.redirects ?? { redirectUris: [request.redirectUri], loopback: false, loopbackPaths: [] },
      users: { findLoginRecordById: async () => (planned.login === undefined ? ({ user: {}, legacyPasswordHash: hashWithTestPepper('right-password-123') } as never) : (planned.login as never)) },
      credentials: { find: async () => (planned.credentials === undefined ? null : (planned.credentials as never)) },
      policy: { get: async () => ({ mcpTokens: 'enabled' }) as never },
      activityLog,
      issuer: 'https://api.example.test/api',
      now: () => NOW,
    });
    return { service, activityLog, revokedGrants };
  };
  const approve = { decision: 'approve' as const, password: 'right-password-123' };
  const sessionId = new ObjectId();

  it('answers NOT_FOUND when the user is gone', async () => {
    const { service } = build({ login: null });
    await assert.rejects(service.decide(principalOf('SA', { groupId: GROUP_ID, userId: USER_ID }), sessionId, 'x', approve, CLIENT), (error) => error instanceof AppError && error.code === 'NOT_FOUND');
  });

  it('records a wrong password without an address and without a group, from a user whose password is a scrypt one that does not match', async () => {
    const { service, activityLog } = build({ credentials: { passwordHash: 'scrypt$not-a-hash', legacyHashFingerprint: null } });
    await assert.rejects(service.decide(principalOf('SA', { groupId: null, userId: USER_ID }), sessionId, 'x', approve, NO_IP), (error) => error instanceof AppError && error.code === 'FORBIDDEN');
    assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.groupId, 'ip' in entry]), [['auth.passwordCheckFailed', undefined, false]]);
  });

  it('refuses a role that is not a group administrator after the password, and records the approval of a user without a group from a client without an address', async () => {
    const { service, activityLog } = build();
    await assert.rejects(service.decide(principalOf('CA', { groupId: GROUP_ID, userId: USER_ID }), sessionId, 'x', approve, CLIENT), (error) => error instanceof AppError && error.code === 'FORBIDDEN');
    const done = await service.decide(principalOf('SA', { groupId: null, userId: USER_ID }), sessionId, 'x', approve, NO_IP);
    assert.match(done.redirectUrl, /^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=fc_mac_/);
    assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.groupId, 'ip' in entry]), [['mcp.oauthGrantCreated', undefined, false]]);
  });
});

describe('the consent when things change meanwhile', () => {
  const request = { id: new ObjectId(), clientId: 'client-1', redirectUri: 'https://claude.ai/api/mcp/auth_callback', state: null, codeChallenge: 'c'.repeat(43), scope: 'mcp:stats', resource: 'https://api.example.test/api/mcp', createdAt: new Date(NOW), expiresAt: new Date(NOW + 600_000) };
  const make = (planned: { revoked?: boolean; gone?: boolean; redirects?: { redirectUris: string[]; loopback: boolean; loopbackPaths: string[] } }) => {
    const revokedGrants: string[] = [];
    const service = createOAuthConsentService({
      config: { legacyPasswordPepper: new Secret(TEST_PEPPER) },
      requests: { findPending: async () => request, claim: async () => request },
      clients: { find: async () => ({ clientId: 'client-1', clientName: 'Claude', redirectUris: [request.redirectUri], createdAt: new Date(NOW), lastUsedAt: null }), markUsed: async () => assert.fail('the client was marked before the session was checked') },
      grants: { create: async () => grant(), revoke: async (_id, reason) => (revokedGrants.push(reason), true) },
      sessions: { findById: async () => (planned.gone === true ? null : ({ revokedAt: planned.revoked === true ? new Date(NOW) : null }) as never) },
      redirects: planned.redirects ?? { redirectUris: [request.redirectUri], loopback: false, loopbackPaths: [] },
      users: { findLoginRecordById: async () => ({ user: {}, legacyPasswordHash: hashWithTestPepper('right-password-123') }) as never },
      credentials: { find: async () => null },
      policy: { get: async () => ({ mcpTokens: 'enabled' }) as never },
      activityLog: memoryActivityLog(),
      issuer: 'https://api.example.test/api',
      now: () => NOW,
    });
    return { service, revokedGrants };
  };
  const principal = principalOf('SA', { groupId: GROUP_ID, userId: USER_ID });
  const approve = { decision: 'approve' as const, password: 'right-password-123' };

  it('refuses a request whose redirect URI the configuration no longer allows (approval and refusal alike), and creates nothing', async () => {
    const { service, revokedGrants } = make({ redirects: { redirectUris: ['https://claude.com/api/mcp/auth_callback'], loopback: false, loopbackPaths: [] } });
    for (const body of [approve, { decision: 'deny' as const }]) {
      await assert.rejects(service.decide(principal, new ObjectId(), 'x', body, CLIENT), (error) => error instanceof AppError && error.code === 'NOT_FOUND');
    }
    assert.deepEqual(revokedGrants, []);
  });

  it('revokes the grant and answers 401 when the session that approved was revoked (or is gone) while it was made', async () => {
    for (const planned of [{ revoked: true }, { gone: true }]) {
      const { service, revokedGrants } = make(planned);
      await assert.rejects(service.decide(principal, new ObjectId(), 'x', approve, CLIENT), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED');
      assert.deepEqual(revokedGrants, ['sessionRevoked']);
    }
  });
});

describe('the creation of a personal token when the session is revoked meanwhile', () => {
  it('revokes the token and answers 401', async () => {
    const created = { id: new ObjectId(), userId: USER_ID, name: 'x', hash: 'h', prefix: 'fc_mcp_abcd', createdAt: new Date(), expiresAt: new Date(), lastUsedAt: null, revokedAt: null, revokedReason: null, createdBySessionId: null, credentialFingerprint: null };
    const revoked: string[] = [];
    for (const session of [{ revokedAt: new Date(NOW) }, null]) {
      const service = createMcpTokensService({
        config: { legacyPasswordPepper: new Secret(TEST_PEPPER) },
        tokens: { create: async () => created, revokeOwned: async (_user: ObjectId, _id: ObjectId, reason: string) => (revoked.push(reason), created) } as never,
        sessions: { findById: async () => session as never },
        users: { findLoginRecordById: async () => ({ user: {}, legacyPasswordHash: hashWithTestPepper('right-password-123') }) as never },
        credentials: { find: async () => null },
        policy: { get: async () => ({ mcpTokens: 'enabled' }) as never },
        activityLog: memoryActivityLog(),
        now: () => NOW,
      });
      await assert.rejects(service.create(principalOf('SA', { groupId: GROUP_ID, userId: USER_ID }), new ObjectId(), { name: 'x', password: 'right-password-123' }, CLIENT), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED');
    }
    assert.deepEqual(revoked, ['sessionRevoked', 'sessionRevoked']);
  });
});

describe('the exchange of a code on its own', () => {
  const secret = generateSecret('fc_mac_');
  const verifier = 'v'.repeat(43);
  const sent = (planned: { later: OAuthGrant | null; redirects?: { redirectUris: string[]; loopback: boolean; loopbackPaths: string[] } }) => {
    const stored = grant({ codeHash: hashSecret(secret), codeUsedAt: null, codeChallenge: createHash('sha256').update(verifier).digest('base64url') });
    const events: string[] = [];
    const handler = createTokenHandler({
      clients: { find: async () => ({ clientId: 'client-1', clientName: 'Claude', redirectUris: [], createdAt: new Date(NOW), lastUsedAt: null }), markUsed: async () => undefined },
      grants: { findByCodeHash: async () => stored, findByRefreshHash: async () => null, findById: async () => planned.later, exchangeCode: async () => null, rotate: async () => null },
      events: { revoke: async () => true, revokeForReuse: async (_grant, action) => void events.push(action), revokeAllOfUserOf: async () => undefined },
      user: { users: { findAuthRecord: async () => ({ user: { role: 'SA', status: 'active', trashed: false, groupId: GROUP_ID.toHexString() }, anomalies: [], stored: { userId: USER_ID, role: 'SA', groupId: GROUP_ID, companyIds: [], placeIds: [], legacyPermissions: legacyPermissions({ status: true, modules: { stats: { r: true, w: false } }, sub: {}, options: {} }) } }) as never, findLegacyPasswordHash: async () => 'legacy-hash' }, credentials: { find: async () => ({ passwordHash: null, mustChangePassword: false }) as never }, groups: { findAvailability: async () => 'available' }, scope: { listDealerGroupIds: async () => [], listCompanyPlaceIds: async () => [] }, policy: { get: async () => ({ mcpTokens: 'enabled' }) as never }, logger: memoryLogger().logger },
      rateLimiter: memoryRateLimiter(),
      refreshReuseGraceSeconds: 30,
      redirects: planned.redirects ?? { redirectUris: [stored.redirectUri], loopback: false, loopbackPaths: [] },
      resource: stored.resource,
      now: () => NOW,
    });
    const run = async (): Promise<{ status: number; body: unknown }> => {
      const out: { status: number; body: unknown } = { status: 200, body: undefined };
      const res = { set: () => res, json: (body: unknown) => void (out.body = body) } as unknown as Response;
      const req = { body: { grant_type: 'authorization_code', code: secret, code_verifier: verifier, redirect_uri: stored.redirectUri, client_id: 'client-1' }, get: () => undefined, ip: undefined } as unknown as Request;
      (res as { locals?: unknown }).locals = { requestId: 'r' };
      try {
        await handler(req, res);
      } catch (error) {
        out.status = (error as OAuthError).status;
        out.body = (error as OAuthError).oauthCode;
      }
      return out;
    };
    return { run, events };
  };

  it('counts a lost race as a replay only when the code was really used: a grant that expired or was revoked in between is a plain refusal with no alert', async () => {
    const plain = sent({ later: grant({ codeUsedAt: null }) });
    assert.deepEqual(await plain.run(), { status: 400, body: 'invalid_grant' });
    const gone = sent({ later: null });
    assert.deepEqual(await gone.run(), { status: 400, body: 'invalid_grant' });
    const used = sent({ later: grant({ codeUsedAt: new Date(NOW) }) });
    assert.deepEqual(await used.run(), { status: 400, body: 'invalid_grant' });
    assert.deepEqual([plain.events, gone.events, used.events], [[], [], ['mcp.oauthCodeReuse']]);
  });

  it('refuses a code whose redirect URI the configuration no longer allows', async () => {
    const restricted = sent({ later: null, redirects: { redirectUris: ['https://claude.com/api/mcp/auth_callback'], loopback: false, loopbackPaths: [] } });
    assert.deepEqual(await restricted.run(), { status: 400, body: 'invalid_grant' });
  });
});

describe('the registration on its own', () => {
  it('records the client of a request that has no address without one', async () => {
    const activityLog = memoryActivityLog();
    const handler = createRegisterHandler({ clients: { create: async () => undefined }, policy: { get: async () => ({ mcpTokens: 'enabled' }) as never }, redirects: { redirectUris: ['https://claude.ai/api/mcp/auth_callback'], loopback: false, loopbackPaths: [] }, activityLog, now: () => NOW });
    const res = { locals: { requestId: 'r' }, set: () => res, status: () => res, json: () => res } as unknown as Response;
    await handler({ body: { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }, ip: undefined, get: () => undefined } as unknown as Request, res, () => undefined);
    assert.deepEqual(activityLog.entries.map((entry) => 'ip' in entry), [false]);
  });
});

describe('the error handler of /oauth', () => {
  it('passes on what is not an OAuth error, a gate or a parser error', () => {
    const passed: unknown[] = [];
    const error = new Error('unexpected');
    oauthErrorHandler(error, {} as Request, {} as Response, (value?: unknown) => void passed.push(value));
    oauthErrorHandler(new AppError('NOT_FOUND'), {} as Request, {} as Response, (value?: unknown) => void passed.push(value));
    oauthErrorHandler({ type: 'request.aborted' }, {} as Request, {} as Response, (value?: unknown) => void passed.push(value));
    assert.equal(passed.length, 3);
    assert.equal(passed[0], error);
  });

  it('answers an OAuthError in the format of RFC 6749', () => {
    const sent: unknown[] = [];
    const res = { set: () => res, status: (code: number) => (sent.push(code), res), json: (body: unknown) => (sent.push(body), res) } as unknown as Response;
    oauthErrorHandler(new OAuthError('invalid_grant', 'No'), {} as Request, res, () => assert.fail('passed on'));
    assert.deepEqual(sent, [400, { error: 'invalid_grant', error_description: 'No' }]);
  });
});
