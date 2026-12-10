import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Request, Response } from 'express';
import { createAuthenticateMcp } from '../../src/modules/mcp/mcp.authenticate.ts';
import type { AuthenticateMcpDeps } from '../../src/modules/mcp/mcp.authenticate.ts';
import { createStatsRevalidate } from '../../src/modules/stats/stats-revalidation.ts';
import { credentialFingerprint } from '../../src/modules/mcp-tokens/credential-fingerprint.ts';
import { mcpLanguageOf } from '../../src/modules/mcp/mcp.language.ts';
import { auditMcpTokensRevoked } from '../../src/modules/mcp-tokens/mcp-tokens.audit.ts';
import { createMcpTokensService } from '../../src/modules/mcp-tokens/mcp-tokens.service.ts';
import type { McpToken, McpTokensRepository } from '../../src/modules/mcp-tokens/mcp-tokens.repository.ts';
import type { AuthRecord } from '../../src/modules/users/user.types.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { hashSecret } from '../../src/shared/security/secrets.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { generateSecret } from '../../src/shared/security/secrets.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { TEST_PEPPER, hashWithTestPepper } from '../helpers/backoffice.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger, testConfig } from '../helpers/app.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const USER_ID = fixtureId('user', 5);
/** The fingerprint of the password the users of these tests have: a legacy hash that is `legacy-hash`. */
const FINGERPRINT = credentialFingerprint('legacy-hash', null);
const GROUP_ID = fixtureId('group', 1);
const CLIENT = { requestId: 'req-1', ip: '203.0.113.9', userAgent: null };
const NO_IP = { requestId: 'req-2', ip: null, userAgent: null };

describe('mcpLanguageOf', () => {
  it('is Italian for Italian and for a user that cannot be read, English otherwise', () => {
    assert.deepEqual([undefined, 'it', 'IT', 'it-IT', 'en', 'de', ''].map(mcpLanguageOf), ['it', 'it', 'it', 'it', 'en', 'en', 'en']);
  });
});

describe('auditMcpTokensRevoked', () => {
  it('writes the count and the reason on the user or the group, with the address when there is one and without a group when there is none', async () => {
    const log = memoryActivityLog();
    await auditMcpTokensRevoked(log, { actor: { kind: 'system' }, resource: { type: 'group', id: GROUP_ID }, reason: 'groupTrashed', count: 4, client: NO_IP });
    await auditMcpTokensRevoked(log, { actor: { kind: 'user', id: USER_ID }, groupId: GROUP_ID, resource: { type: 'user', id: USER_ID }, reason: 'logoutAll', count: 1, client: CLIENT });
    await auditMcpTokensRevoked(log, { actor: { kind: 'user', id: USER_ID }, groupId: null, resource: { type: 'user', id: USER_ID }, reason: 'logoutAll', count: 1, client: CLIENT });
    assert.deepEqual(log.entries.map((entry) => [entry.action, entry.resource, entry.groupId?.toHexString(), 'ip' in entry, entry.metadata]), [
      ['mcp.tokensRevoked', { type: 'group', id: GROUP_ID.toHexString() }, undefined, false, { reason: 'groupTrashed', count: 4 }],
      ['mcp.tokensRevoked', { type: 'user', id: USER_ID.toHexString() }, GROUP_ID.toHexString(), true, { reason: 'logoutAll', count: 1 }],
      ['mcp.tokensRevoked', { type: 'user', id: USER_ID.toHexString() }, undefined, true, { reason: 'logoutAll', count: 1 }],
    ]);
  });
});

describe('the service of the MCP tokens on its own', () => {
  const principal = principalOf('SA', { groupId: GROUP_ID, userId: USER_ID });
  const loginRecord = { user: {}, legacyPasswordHash: null };
  const build = (planned: { tokens?: Partial<McpTokensRepository>; sessions?: object; users?: object; credentials?: object; enabled?: boolean; pepper?: Secret } = {}) => {
    const activityLog = memoryActivityLog();
    const service = createMcpTokensService({
      config: { legacyPasswordPepper: planned.pepper ?? new Secret('unit-test-pepper') },
      tokens: { create: async () => null, ...planned.tokens } as McpTokensRepository,
      sessions: { findById: async () => ({ revokedAt: null }) as never, ...planned.sessions },
      users: { findLoginRecordById: async () => loginRecord as never, ...planned.users },
      credentials: { find: async () => null, ...planned.credentials },
      policy: { get: async () => ({ mcpTokens: planned.enabled === false ? 'disabled' : 'enabled' }) as never },
      activityLog,
      now: () => Date.parse('2026-12-01T10:00:00.000Z'),
    });
    return { service, activityLog };
  };
  const body = { name: 'x', password: 'whatever-password' };

  it('answers NOT_FOUND when the user is gone, and FEATURE_DISABLED before anything is read when the policy is off', async () => {
    const gone = build({ users: { findLoginRecordById: async () => null } });
    await assert.rejects(gone.service.create(principal, new ObjectId(), body, CLIENT), (error) => error instanceof AppError && error.code === 'NOT_FOUND');
    const off = build({ enabled: false, users: { findLoginRecordById: async () => assert.fail('not read') } });
    await assert.rejects(off.service.create(principal, new ObjectId(), body, CLIENT), (error) => error instanceof AppError && error.code === 'FEATURE_DISABLED');
  });

  it('refuses a wrong password with the fixed 403 and records it without an address when the client has none; a role that is not SA is the same 403', async () => {
    const { service, activityLog } = build({ credentials: { find: async () => ({ passwordHash: 'scrypt$not-a-hash', legacyHashFingerprint: null }) } });
    for (const client of [NO_IP, CLIENT]) {
      await assert.rejects(service.create(principalOf('SA', { groupId: null, userId: USER_ID }), new ObjectId(), body, client), (error) => error instanceof AppError && error.code === 'FORBIDDEN' && error.message === 'Forbidden');
    }
    assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.outcome, entry.groupId, 'ip' in entry]), [['auth.passwordCheckFailed', 'failure', undefined, false], ['auth.passwordCheckFailed', 'failure', undefined, true]]);
  });

  it('creates a token for a user that has no group and a client that has no address, lists it with its last use, and revokes it the same way', async () => {
    const created: McpToken = { id: new ObjectId(), userId: USER_ID, name: 'x', hash: 'h', prefix: 'fc_mcp_abcd', createdAt: new Date(), expiresAt: new Date(), lastUsedAt: null, revokedAt: null, revokedReason: null, createdBySessionId: null, credentialFingerprint: null, scope: 'mcp:stats' };
    const { service, activityLog } = build({
      pepper: new Secret(TEST_PEPPER),
      tokens: { create: async () => created, revokeOwned: async () => created, listLive: async () => [{ ...created, lastUsedAt: new Date() }] },
      users: { findLoginRecordById: async () => ({ user: {}, legacyPasswordHash: hashWithTestPepper('right-password-123') }) },
    });
    const bare = principalOf('SA', { groupId: null, userId: USER_ID });
    const made = await service.create(bare, new ObjectId(), { name: 'x', password: 'right-password-123' }, NO_IP);
    assert.match(made.token, /^fc_mcp_/);
    await service.revoke(bare, created.id, NO_IP);
    assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.groupId, 'ip' in entry]), [['mcp.tokenCreated', undefined, false], ['mcp.tokenRevoked', undefined, false]]);
    assert.equal((await service.list(principal))[0]!.lastUsedAt !== null, true);
    await assert.rejects(build({ tokens: { revokeOwned: async () => null } }).service.revoke(principal, new ObjectId(), CLIENT), (error) => error instanceof AppError && error.code === 'NOT_FOUND');
  });
});

describe('the authentication of /mcp on its own', () => {
  const SECRET = generateSecret('fc_mcp_');
  const record = (overrides: Partial<AuthRecord['user']> = {}, stored: Partial<AuthRecord['stored']> = {}): AuthRecord => ({
    user: { role: 'SA', status: 'active', trashed: false, groupId: GROUP_ID.toHexString(), language: 'it', ...overrides } as never,
    anomalies: [],
    stored: { userId: USER_ID, role: 'SA', groupId: GROUP_ID, companyIds: [], placeIds: [], legacyPermissions: legacyPermissions({ status: true, modules: { stats: { r: true, w: false } }, sub: {}, options: {} }), ...stored },
  });
  const token = (overrides: Partial<McpToken> = {}): McpToken => ({ id: new ObjectId(), userId: USER_ID, name: 'x', hash: hashSecret(SECRET), prefix: SECRET.slice(0, 11), createdAt: new Date(0), expiresAt: new Date(Date.now() + 86_400_000), lastUsedAt: null, revokedAt: null, revokedReason: null, createdBySessionId: null, credentialFingerprint: FINGERPRINT, scope: 'mcp:stats', ...overrides });
  const build = (planned: { token?: McpToken | null; record?: AuthRecord | null; touch?: () => Promise<void>; enabled?: boolean; scope?: AuthenticateMcpDeps['scope']; legacy?: string | null; mustChange?: boolean; revoked?: number } = {}) => {
    const revokedFor: string[] = [];
    const activityLog = memoryActivityLog();
    const { logger, events } = memoryLogger();
    const limiter = memoryRateLimiter();
    const handler = createAuthenticateMcp({
      tokens: { findByHash: async () => (planned.token === undefined ? token() : planned.token), touch: planned.touch ?? (async () => undefined), revokeAllOfUser: async (_user, reason) => (revokedFor.push(reason), planned.revoked ?? 2) },
      users: { findAuthRecord: async () => (planned.record === undefined ? record() : planned.record), findLegacyPasswordHash: async () => (planned.legacy === undefined ? 'legacy-hash' : planned.legacy) },
      credentials: { find: async () => ({ passwordHash: null, mustChangePassword: planned.mustChange === true }) as never },
      groups: { findAvailability: async () => 'available' },
      scope: planned.scope ?? { listDealerGroupIds: async () => [], listCompanyPlaceIds: async () => [] },
      policy: { get: async () => ({ mcpTokens: planned.enabled === false ? 'disabled' : 'enabled' }) as never },
      activityLog,
      rateLimiter: limiter,
      logger,
      now: Date.now,
    });
    const run = async (authorization: string | undefined = `Bearer ${SECRET}`) => {
      const res = { locals: { requestId: 'req-1' } } as unknown as Response;
      const req = { get: (name: string) => (name === 'authorization' ? authorization : undefined), ip: undefined } as unknown as Request;
      let outcome: unknown = 'next';
      await handler(req, res, (error?: unknown) => void (outcome = error ?? 'next'));
      return { res, outcome };
    };
    return { run, activityLog, events, revokedFor };
  };

  it('sets the principals and swallows a failure of the update of lastUsedAt (logged, never a failure of the request)', async () => {
    const { run, events } = build({ touch: () => Promise.reject(new Error('database down')) });
    const { res, outcome } = await run();
    assert.equal(outcome, 'next');
    assert.equal(res.locals.mcp!.kind, 'mcp');
    assert.equal(res.locals.auth!.role, 'SA');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(events.some((event) => event['msg'] === 'updating the last use of an MCP token failed'), true);
    const recent = build({ token: token({ lastUsedAt: new Date() }) });
    assert.equal((await recent.run()).outcome, 'next');
  });

  it('logs the anomalies of the scope of the user and goes on', async () => {
    const { run, events } = build({ record: record({}, { groupId: null }) });
    const outcome = await run().then((done) => done.outcome, (error: unknown) => (error as AppError).code);
    assert.equal(events.some((event) => event['msg'] === 'scope anomaly'), true, String(outcome));
  });

  it('records the refusal of an existing token whose user cannot be read, without role, group or address', async () => {
    const { run, activityLog } = build({ record: null });
    const failure = async () => {
      try {
        await run();
        return 'ok';
      } catch (error) {
        return (error as AppError).code;
      }
    };
    assert.equal(await failure(), 'UNAUTHENTICATED');
    assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.actor.role, entry.groupId, 'ip' in entry, entry.metadata!['reason']]), [['mcp.tokenRejected', undefined, undefined, false, 'userDenied']]);
  });

  it('refuses a user with a provisional password with the uniform 401, and records it', async () => {
    const { run, activityLog } = build({ mustChange: true });
    await assert.rejects(run(), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED' && error.headers['WWW-Authenticate'] === 'Bearer error="invalid_token"');
    assert.deepEqual(activityLog.entries.map((entry) => entry.metadata!['reason']), ['passwordChangeRequired']);
  });

  it('revokes every token of the user and answers the uniform 401 when the password is not the one the token was made under (the legacy changed it)', async () => {
    for (const legacy of ['another-legacy-hash', null]) {
      const { run, activityLog, revokedFor } = build({ legacy });
      await assert.rejects(run(), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED' && error.headers['WWW-Authenticate'] === 'Bearer error="invalid_token"');
      assert.deepEqual(revokedFor, ['passwordChanged']);
      assert.deepEqual(activityLog.entries.map((entry) => [entry.action, entry.actor.kind, entry.metadata]), [['mcp.tokensRevoked', 'system', { reason: 'passwordChanged', count: 2 }], ['mcp.tokenRejected', 'user', { reason: 'passwordChanged', keyHint: SECRET.slice(7, 11) }]]);
    }
    const none = build({ legacy: 'x', revoked: 0, record: record({}, { groupId: null }) });
    await assert.rejects(none.run());
    assert.deepEqual(none.activityLog.entries.map((entry) => entry.action), ['mcp.tokenRejected']);
    // A user with no group (a platform administrator, a dealer): the revocation is recorded with no group.
    const groupless = build({ legacy: 'x', record: record({}, { groupId: null }) });
    await assert.rejects(groupless.run(), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED');
    assert.deepEqual(groupless.revokedFor, ['passwordChanged']);
    assert.deepEqual(groupless.activityLog.entries.map((entry) => [entry.action, 'groupId' in entry, entry.metadata!['reason']]), [['mcp.tokensRevoked', false, 'passwordChanged'], ['mcp.tokenRejected', false, 'passwordChanged']]);
  });

  it('is the same 401 for a token with the right shape that is not stored, and for a hash that does not match', async () => {
    for (const planned of [{ token: null }, { token: token({ hash: hashSecret('other') }) }]) {
      const { run, activityLog } = build(planned);
      await assert.rejects(run(), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED' && error.headers['WWW-Authenticate'] === 'Bearer error="invalid_token"');
      assert.deepEqual(activityLog.entries, []);
    }
    const none = build();
    await assert.rejects(none.run(''), (error) => error instanceof AppError && error.status === 401);
  });
});

describe('the rules of the MCP server', () => {
  const rules = createRateLimitRules(testConfig());
  it('count a token by its id, never a request without one, and a creation by the user', () => {
    const id = new ObjectId();
    assert.equal(rules.mcpPerToken.key({} as never, { locals: { mcp: { tokenId: id } } } as never), id.toHexString());
    assert.equal(rules.mcpPerToken.key({} as never, { locals: {} } as never), null);
    assert.deepEqual([rules.mcpUnauthenticatedPerIp.bucket, rules.mcpUnauthenticatedPerIp.limit, rules.mcpUnauthenticatedPerIp.key({ ip: '203.0.113.7' } as never, {} as never)], ['auth-fail:mcp:ip', testConfig().rateLimitUnauthenticatedPerIp, '203.0.113.7']);
    assert.notEqual(rules.mcpUnauthenticatedPerIp.bucket, rules.unauthenticatedPerIp.bucket);
    assert.deepEqual([rules.mcpPerToken.bucket, rules.mcpPerToken.limit, rules.mcpTokenCreatePerUser.limit, rules.mcpTokenCreatePerUser.windowSeconds, rules.mcpTokenPasswordPerUser.limit], ['mcp:token', 60, 10, 3600, testConfig().rateLimitLoginPerUsername]);
    const caller = { locals: { auth: { userId: id } } } as never;
    assert.equal(rules.mcpTokenCreatePerUser.key({} as never, caller), id.toHexString());
    assert.equal(rules.mcpTokenPasswordPerUser.key({} as never, { locals: {} } as never), null);
  });
});

describe('the question asked again before the answer of a long call, for a token', () => {
  const NOW = Date.parse('2026-12-01T10:00:00.000Z');
  const tokenId = new ObjectId();
  const stored = (overrides: Partial<McpToken> = {}): McpToken => ({ id: tokenId, userId: USER_ID, name: 'x', hash: 'h', prefix: 'fc_mcp_abcd', createdAt: new Date(NOW - 1000), expiresAt: new Date(NOW + 86_400_000), lastUsedAt: null, revokedAt: null, revokedReason: null, createdBySessionId: null, credentialFingerprint: FINGERPRINT, scope: 'mcp:stats', ...overrides });
  const record = (role: 'SA' | 'CA' = 'SA', customers = false): AuthRecord => ({
    user: { role, status: 'active', trashed: false, groupId: GROUP_ID.toHexString() } as never,
    anomalies: [],
    stored: { userId: USER_ID, role, groupId: GROUP_ID, companyIds: [], placeIds: [], legacyPermissions: legacyPermissions({ status: true, modules: { stats: { r: true, w: false }, ...(customers ? { crm: { r: true, w: false } } : {}) }, sub: {}, options: {} }) },
  });
  const token = { groupId: GROUP_ID.toHexString(), cluster: 'cluster0', actor: { kind: 'user' as const, id: USER_ID.toHexString(), role: 'SA' as const }, places: 'all' as const, um: false, lang: 'it', userLabels: 'full' as const, customerData: 'aggregate' as const, family: 'stats' as const };
  const ask = (planned: { token?: McpToken | null; enabled?: boolean; role?: 'SA' | 'CA'; um?: boolean; actorRole?: 'SA' | 'CA'; userId?: ObjectId; legacy?: string | null; mustChange?: boolean; crm?: boolean; customerData?: 'full'; grant?: boolean; crmPermission?: boolean; profilingMonths?: number; contactData?: boolean } = {}) =>
    createStatsRevalidate({
      sessions: { findById: async () => assert.fail('a session was read') },
      mcpTokens: { findById: async () => (planned.token === undefined ? stored() : planned.token) },
      oauthGrants: { findById: async () => (planned.grant === true ? ((planned.token === undefined ? stored() : planned.token) as never) : assert.fail('a grant was read')) },
      managedGroups: { findById: async () => ({ group: { statsSettings: { crmProfilingMonths: planned.profilingMonths ?? 12 } } }) as never },
      policy: { get: async () => ({ mcpTokens: planned.enabled === false ? 'disabled' : 'enabled' }) as never },
      users: { findAuthRecord: async () => record(planned.role ?? 'SA', planned.crmPermission === true), findLegacyPasswordHash: async () => (planned.legacy === undefined ? 'legacy-hash' : planned.legacy) },
      credentials: { find: async () => ({ passwordHash: null, mustChangePassword: planned.mustChange === true }) as never },
      groups: { findAvailability: async () => 'available', findAccess: async (id: ObjectId) => ({ availability: 'available', group: { _id: id } }) as never, resolveCluster: () => 'cluster0' as never },
      scope: { listDealerGroupIds: async () => [], listCompanyPlaceIds: async () => [] },
      now: () => NOW,
    })({ credential: planned.grant === true ? { kind: 'mcpOAuth', grantId: tokenId } : { kind: 'mcp', id: tokenId }, userId: planned.userId ?? USER_ID, token: { ...token, ...(planned.crm === true ? { family: 'crm' as const, crm: { contactData: planned.contactData === true, margin: false, profilingMonths: 12 } } : {}), um: planned.um ?? false, ...(planned.customerData === undefined ? {} : { customerData: planned.customerData }), actor: { ...token.actor, role: planned.actorRole ?? 'SA' } } });

  it('says yes to a live token of a group administrator, and no to everything else', async () => {
    assert.equal(await ask(), true);
    assert.equal(await ask({ token: null }), false);
    assert.equal(await ask({ token: stored({ revokedAt: new Date(NOW - 1) }) }), false);
    assert.equal(await ask({ token: stored({ expiresAt: new Date(NOW) }) }), false);
    assert.equal(await ask({ userId: new ObjectId() }), false, 'a token of another user');
    assert.equal(await ask({ enabled: false }), false, 'the policy turned off');
    assert.equal(await ask({ legacy: 'changed' }), false, 'the password is not the one of the token');
    assert.equal(await ask({ mustChange: true }), false, 'a provisional password');
    assert.equal(await ask({ um: true }), false, 'the tokens never carry the UM modality');
    assert.equal(await ask({ role: 'CA', actorRole: 'CA' }), false, 'a role that is not a group administrator');
    assert.equal(await ask({ customerData: 'full' }), false, 'a token that says `full` is never for an MCP credential: the data of single customers is for the sessions of the backoffice');
    assert.equal(await ask({ crm: true, crmPermission: true }), false, 'a token of the customers section is no for a credential that does not hold the scope of the customer trends, even a live one of a user who may read the customers');
  });

  it('says yes to a token of the customer trends only for a credential that holds the scope and whose user may still read the customers section, for a personal token and for an OAuth grant', async () => {
    const trends = stored({ scope: 'mcp:stats mcp:customer-trends' });
    for (const grant of [false, true]) {
      assert.equal(await ask({ token: trends, grant, crm: true, crmPermission: true }), true, grant ? 'a grant with the scope' : 'a token with the scope');
      assert.equal(await ask({ token: stored(), grant, crm: true, crmPermission: true }), false, 'without the scope the permission is not enough');
      assert.equal(await ask({ token: trends, grant, crm: true, crmPermission: false }), false, 'without the permission the scope is not enough');
      assert.equal(await ask({ token: stored({ scope: 'mcp:customer-trends' }), grant, crm: true, crmPermission: true }), false, 'a scope that does not include the base one is no scope');
      assert.equal(await ask({ token: stored({ scope: 'mcp:stats mcp:other' }), grant, crm: true, crmPermission: true }), false, 'an unknown scope is no scope');
      assert.equal(await ask({ token: stored({ ...trends, revokedAt: new Date(NOW - 1) }), grant, crm: true, crmPermission: true }), false, 'a credential that was revoked during the call: the answer is not given');
      assert.equal(await ask({ token: trends, grant, crm: true, crmPermission: true, customerData: 'full' }), false, 'a token that says full never goes to a credential that is not a session');
      assert.equal(await ask({ token: trends, grant, crm: true, crmPermission: true, profilingMonths: 6 }), false, 'the window of the group changed during the call');
      assert.equal(await ask({ token: trends, grant, crm: true, crmPermission: true, contactData: true }), false, 'a token that includes contact data for a user who may not read contacts');
    }
    // The statistics tokens do not need the scope.
    assert.equal(await ask({ token: stored(), grant: true }), true);
  });
});
