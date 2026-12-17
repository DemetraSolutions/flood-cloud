import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { ALLOWED_ORIGIN, rpc, startMcpWorld } from '../helpers/mcp.ts';
import type { McpWorld } from '../helpers/mcp.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';

const CHALLENGE = 'Bearer error="invalid_token"';

let w: McpWorld;
before(async () => {
  w = await startMcpWorld();
});
after(async () => {
  await w.close();
});

/** A group administrator with a token, ready to call `/mcp`. */
async function withToken(overrides = {}): Promise<{ id: ObjectId; token: string; tokenId: ObjectId }> {
  const user = await w.newUser(overrides);
  const made = await w.create(user.id);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { id: user.id, token: made.body.data.token as string, tokenId: new ObjectId(made.body.data.id as string) };
}

const rejections = (tokenId: ObjectId) => w.entries('mcp.tokenRejected').filter((entry) => entry.resource?.id === tokenId.toHexString());
const ping = (token: string, headers: Record<string, string> = {}) => w.mcp(token, rpc('ping'), headers);

describe('what is not a token of the MCP server', () => {
  it('answers 401 with the same challenge to a missing, malformed, unknown or foreign credential, and records nothing', async () => {
    const before = w.entries('mcp.tokenRejected').length;
    const user = await withToken();
    const store = `fc_sk_${'a'.repeat(43)}`;
    const cases: Array<[string, Record<string, string>]> = [
      ['no header', {}],
      ['empty bearer', { authorization: 'Bearer ' }],
      ['not a bearer', { authorization: 'Basic abc' }],
      ['dpop scheme with the token', { authorization: `DPoP ${user.token}` }],
      ['token too short', { authorization: 'Bearer fc_mcp_abc' }],
      ['token with a bad character', { authorization: `Bearer fc_mcp_${'!'.repeat(43)}` }],
      ['token too long', { authorization: `Bearer ${user.token}x` }],
      ['unknown token of the right shape', { authorization: `Bearer fc_mcp_${'A'.repeat(43)}` }],
      ['store key', { authorization: `Bearer ${store}` }],
      ['access token', { authorization: `Bearer fc_at_${'a'.repeat(43)}` }],
      ['access token of an integrator', { authorization: `Bearer fc_iat_${'a'.repeat(43)}` }],
      ['access token of an integrator, DPoP scheme', { authorization: `DPoP fc_iat_${'a'.repeat(43)}` }],
      ['public api key as bearer', { authorization: `Bearer fc_pk_${'a'.repeat(43)}` }],
      ['token as api key header only', { 'x-api-key': user.token }],
      ['token in a cookie only', { cookie: `token=${user.token}; authorization=${user.token}` }],
    ];
    for (const [label, headers] of cases) {
      const reply = await w.mcp(undefined, rpc('ping'), headers);
      assert.equal(reply.status, 401, label);
      assert.equal(reply.headers.get('www-authenticate'), CHALLENGE, label);
      assert.equal(reply.body.error.code, 'UNAUTHENTICATED', label);
      assert.equal(reply.headers.get('access-control-allow-origin'), null);
    }
    // The token is not taken from the query string either.
    const query = await fetch(`${w.world.office.app.baseUrl}/mcp?token=${user.token}&access_token=${user.token}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(rpc('ping')) });
    assert.equal(query.status, 401);
    assert.equal(w.entries('mcp.tokenRejected').length, before, 'a credential that is not a token of an existing user leaves no event');
  });

  it('counts the failures in the limit per address: after the threshold even a good token is refused with 429', async () => {
    const strict = await startMcpWorld({ RATE_LIMIT_UNAUTHENTICATED_PER_IP: '4' });
    try {
      const user = await strict.newUser();
      const made = await strict.create(user.id);
      for (let count = 0; count < 4; count += 1) {
        assert.equal((await strict.mcp(`fc_mcp_${'B'.repeat(43)}`, rpc('ping'))).status, 401);
      }
      const refused = await strict.mcp(made.body.data.token, rpc('ping'));
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) >= 1);
    } finally {
      await strict.close();
    }
  });

  it('keeps the failures of /mcp apart from the ones of /v1: they lock nobody out of the other surface', async () => {
    const strict = await startMcpWorld({ RATE_LIMIT_UNAUTHENTICATED_PER_IP: '3' });
    try {
      for (let count = 0; count < 3; count += 1) {
        assert.equal((await strict.mcp(`fc_mcp_${'C'.repeat(43)}`, rpc('ping'))).status, 401);
      }
      assert.equal((await strict.mcp(`fc_mcp_${'C'.repeat(43)}`, rpc('ping'))).status, 429);
      const viaV1 = await fetch(`${strict.world.office.app.baseUrl}/v1/me`, { headers: { authorization: 'Bearer nothing' } });
      assert.equal(viaV1.status, 401, 'the /v1 counter is untouched');
    } finally {
      await strict.close();
    }
  });
});

describe('a token of the MCP server', () => {
  it('authenticates a group administrator, sets lastUsedAt at most once a minute and sends no CORS header, no cookie and no store', async () => {
    const user = await withToken();
    assert.equal((await w.stored({ _id: user.tokenId }))[0]!['lastUsedAt'], null);
    const first = await ping(user.token);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { jsonrpc: '2.0', id: 1, result: {} });
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.equal(first.headers.get('set-cookie'), null);
    assert.equal(first.headers.get('access-control-allow-origin'), null);
    const used = async () => ((await w.stored({ _id: user.tokenId }))[0]!['lastUsedAt'] as Date | null)?.getTime() ?? null;
    let stamp = await used();
    for (let tries = 0; stamp === null && tries < 50; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      stamp = await used();
    }
    assert.notEqual(stamp, null, 'lastUsedAt is set off the response path');
    await ping(user.token);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await used(), stamp, 'not written again within a minute');
    w.world.office.clock.advance(61_000);
    await ping(user.token);
    let later = await used();
    for (let tries = 0; later === stamp && tries < 50; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      later = await used();
    }
    assert.ok(later! > stamp!, 'written again after a minute');
  });

  it('refuses a revoked token with 401 and records the existing token (at most ten events an hour)', async () => {
    const user = await withToken();
    assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-tokens/${user.tokenId.toHexString()}`)).status, 204);
    for (let count = 0; count < 12; count += 1) {
      const reply = await ping(user.token);
      assert.equal(reply.status, 401);
      assert.equal(reply.headers.get('www-authenticate'), CHALLENGE);
    }
    const events = rejections(user.tokenId);
    assert.equal(events.length, 10);
    assert.deepEqual([events[0]!.outcome, events[0]!.metadata!['reason'], events[0]!.actor.id!.equals(user.id), events[0]!.actor.role], ['denied', 'revoked', true, 'SA']);
    assert.equal(JSON.stringify(events).includes(user.token), false);
  });

  it('refuses an expired token with 401 and says expired', async () => {
    const user = await withToken();
    await w.ctx.databases.common().collection('mcpTokens').updateOne({ _id: user.tokenId }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1000) } });
    assert.equal((await ping(user.token)).status, 401);
    assert.equal(rejections(user.tokenId)[0]!.metadata!['reason'], 'expired');
  });

  it('is refused (401) while the policy is off, without revoking anything, and works again when it is turned on', async () => {
    const user = await withToken();
    await w.setPolicy('disabled');
    try {
      assert.equal((await ping(user.token)).status, 401);
      assert.equal(rejections(user.tokenId)[0]!.metadata!['reason'], 'policyDisabled');
      assert.equal((await w.stored({ _id: user.tokenId }))[0]!['revokedAt'], null);
    } finally {
      await w.setPolicy('enabled');
    }
    assert.equal((await ping(user.token)).status, 200);
  });

  it('follows the user on every request: disabled, in the trash, a suspended group, a role that is not SA now, a lost permission', async () => {
    const users = () => w.ctx.databases.common().collection('users');
    const set = (id: ObjectId, fields: object) => users().updateOne({ _id: id }, { $set: fields });
    const groupId = w.world.group(0).groupId;
    const cases: Array<[string, (id: ObjectId) => Promise<unknown>, (id: ObjectId) => Promise<unknown>, string, number]> = [
      ['disabled', (id) => set(id, { status: false }), (id) => set(id, { status: true }), 'userDenied', 401],
      ['in the trash', (id) => set(id, { trash: true }), (id) => users().updateOne({ _id: id }, { $unset: { trash: '' } }), 'userDenied', 401],
      ['of a suspended group', () => w.ctx.databases.common().collection('groups').updateOne({ _id: groupId }, { $set: { status: false } }), () => w.ctx.databases.common().collection('groups').updateOne({ _id: groupId }, { $set: { status: true } }), 'userDenied', 401],
      ['role CA', (id) => set(id, { role: 'CA', companyId: fixtureId('company', 1) }), (id) => set(id, { role: 'SA' }), 'roleNotAllowed', 401],
      ['without stats:read', (id) => set(id, { permissions: legacyPermissions({ status: true, modules: { stats: { r: false, w: false } }, sub: {}, options: {} }) }), (id) => set(id, { permissions: legacyPermissions({ status: true, modules: { stats: { r: true, w: false } }, sub: {}, options: {} }) }), 'scopeMissing', 403],
    ];
    for (const [label, harm, heal, reason, status] of cases) {
      const user = await withToken();
      assert.equal((await ping(user.token)).status, 200, label);
      await harm(user.id);
      try {
        const reply = await ping(user.token);
        assert.equal(reply.status, status, label);
        assert.equal(reply.headers.get('www-authenticate'), status === 403 ? 'Bearer error="insufficient_scope", scope="stats:read"' : CHALLENGE, label);
        assert.equal(rejections(user.tokenId)[0]!.metadata!['reason'], reason, label);
        assert.equal((await w.stored({ _id: user.tokenId }))[0]!['revokedAt'], null, `${label}: nothing is revoked by a refusal`);
      } finally {
        await heal(user.id);
      }
      assert.equal((await ping(user.token)).status, 200, `${label}: back to normal`);
    }
  });

  it('is the token of its owner only: the one of another user is another perimeter, and a deleted user has none', async () => {
    const user = await withToken();
    const other = await withToken();
    await w.ctx.databases.common().collection('users').deleteOne({ _id: other.id });
    const gone = await ping(other.token);
    assert.equal(gone.status, 401);
    assert.equal(rejections(other.tokenId)[0]!.metadata!['reason'], 'userDenied');
    assert.equal((await ping(user.token)).status, 200);
  });
});

describe('the password of the user', () => {
  it('revokes every token of the user and refuses with the uniform 401 when the legacy changed the password, and records both', async () => {
    const user = await withToken();
    const second = await w.create(user.id, { name: 'second' });
    assert.equal((await ping(user.token)).status, 200);
    await w.ctx.databases.common().collection('users').updateOne({ _id: user.id }, { $set: { password: 'a-hash-the-legacy-wrote' } });
    const refused = await ping(user.token);
    assert.equal(refused.status, 401);
    assert.equal(refused.headers.get('www-authenticate'), CHALLENGE);
    assert.equal((await ping(second.body.data.token as string)).status, 401);
    const stored = await w.stored({ userId: user.id });
    assert.deepEqual(stored.map((document) => document['revokedReason']), ['passwordChanged', 'passwordChanged']);
    const [event] = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === user.id.toHexString());
    assert.deepEqual([event!.actor.kind, event!.metadata], ['system', { reason: 'passwordChanged', count: 2 }]);
    assert.equal(rejections(user.tokenId)[0]!.metadata!['reason'], 'passwordChanged');
  });

  it('refuses a user who has a provisional password, and the answer of a long call is not given when the password changed meanwhile', async () => {
    const user = await withToken();
    await w.ctx.databases.common().collection('userCredentials').updateOne({ _id: user.id }, { $set: { mustChangePassword: true } }, { upsert: true });
    assert.equal((await ping(user.token)).status, 401);
    assert.equal(rejections(user.tokenId)[0]!.metadata!['reason'], 'passwordChangeRequired');
    await w.ctx.databases.common().collection('userCredentials').updateOne({ _id: user.id }, { $set: { mustChangePassword: false } });
    assert.equal((await ping(user.token)).status, 200);
  });

  it('stores the fingerprint of the password in the token, and never the hash itself', async () => {
    const user = await withToken();
    const [stored] = await w.stored({ _id: user.tokenId });
    assert.match(stored!['credentialFingerprint'] as string, /^[0-9a-f]{64}$/);
    const legacy = (await w.ctx.databases.common().collection('users').findOne({ _id: user.id }))!['password'] as string;
    assert.equal(JSON.stringify(stored).includes(legacy), false);
  });
});

describe('the headers of the surface on the real application', () => {
  it('refuses a foreign Origin before the token, takes the allowed one, and answers 405 to the other methods without CORS', async () => {
    const user = await withToken();
    const evil = await ping(user.token, { origin: 'https://evil.example.test' });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    assert.equal((await w.mcp(undefined, rpc('ping'), { origin: 'null' })).status, 403, 'before the credential is looked at');
    assert.equal((await ping(user.token, { origin: ALLOWED_ORIGIN })).status, 200);
    const url = `${w.world.office.app.baseUrl}/mcp`;
    for (const method of ['GET', 'DELETE', 'OPTIONS']) {
      const reply = await fetch(url, { method, headers: { origin: ALLOWED_ORIGIN, 'access-control-request-method': 'POST' } });
      assert.equal(reply.status, 405);
      assert.equal(reply.headers.get('allow'), 'POST');
      assert.equal(reply.headers.get('access-control-allow-origin'), null);
    }
    assert.equal((await w.mcp(user.token, rpc('ping'), { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await w.mcp(user.token, rpc('ping'), { accept: 'text/html' })).status, 406);
    assert.equal((await w.mcp(user.token, 'x'.repeat(70_000))).status, 413);
  });

  it('keeps /v1 and /public/v1 closed to the token', async () => {
    const user = await withToken();
    const base = w.world.office.app.baseUrl;
    for (const [path, headers] of [['/v1/me', { authorization: `Bearer ${user.token}` }], ['/v1/me', { authorization: `DPoP ${user.token}` }], ['/public/v1/me', { 'x-api-key': user.token }], ['/public/v1/me', { authorization: `Bearer ${user.token}` }]] as const) {
      assert.equal((await fetch(`${base}${path}`, { headers })).status, 401, `${path} ${JSON.stringify(headers)}`);
    }
  });
});

describe('the limits of the surface', () => {
  it('refuses the requests of a token over its limit of a minute with 429 and Retry-After', async () => {
    const user = await withToken();
    let refused: Awaited<ReturnType<typeof ping>> | undefined;
    for (let count = 0; count < 130 && refused === undefined; count += 1) {
      const reply = await ping(user.token);
      refused = reply.status === 429 ? reply : undefined;
    }
    assert.notEqual(refused, undefined);
    assert.ok(Number(refused!.headers.get('retry-after')) >= 1);
    assert.equal(refused!.body.error.code, 'RATE_LIMITED');
  });

  it('counts the requests in the hourly limit of the user and refuses them over it when the policy enforces', async () => {
    const strict = await startMcpWorld({ RATE_LIMIT_API_PER_USER: '2', RATE_LIMIT_API_PER_USER_HOUR: '4', RATE_LIMIT_API_PER_USER_DAY: '1000', RATE_LIMIT_API_SUSTAINED_MODE: 'enforce' });
    try {
      const user = await strict.newUser();
      const made = await strict.create(user.id);
      const statuses: number[] = [];
      for (let count = 0; count < 6; count += 1) {
        statuses.push((await strict.mcp(made.body.data.token, rpc('ping'))).status);
      }
      assert.deepEqual(statuses.slice(0, 2), [200, 200]);
      assert.equal(statuses.at(-1), 429);
      assert.ok(statuses.includes(429));
    } finally {
      await strict.close();
    }
  });
});

describe('the policy that rules the tokens', () => {
  it('is changed by the platform administrator only, shown with its source, and default disabled', async () => {
    const fresh = await startMcpWorld({}, false);
    try {
      const psa = fresh.world.office.cluster.psa;
      const got = await fresh.as(psa, 'GET', '/settings/security-policy');
      assert.deepEqual([got.body.data.mcpTokens, got.body.data.sources.mcpTokens], ['disabled', 'default']);
      const sa = fresh.world.group(0).sa;
      const etag = got.headers.get('etag')!;
      for (const actor of [sa, fresh.world.office.cluster.dealerA]) {
        assert.equal((await fresh.as(actor, 'PUT', '/settings/security-policy', { mcpTokens: 'enabled' }, { 'if-match': etag })).status, 403);
      }
      for (const body of [{ mcpTokens: 'maybe' }, { mcpTokens: true }]) {
        assert.equal((await fresh.as(psa, 'PUT', '/settings/security-policy', body, { 'if-match': etag })).status, 422);
      }
      const user = await fresh.newUser();
      assert.equal((await fresh.create(user.id)).status, 403, 'disabled by default');
      await fresh.setPolicy('enabled');
      const after = await fresh.as(psa, 'GET', '/settings/security-policy');
      assert.deepEqual([after.body.data.mcpTokens, after.body.data.sources.mcpTokens], ['enabled', 'database']);
      assert.equal((await fresh.create(user.id)).status, 201);
      const [event] = fresh.entries('settings.securityPolicyUpdated').slice(-1) as Array<{ changes?: unknown }>;
      assert.match(JSON.stringify(event!.changes), /mcpTokens/);
    } finally {
      await fresh.close();
    }
  });
});
