import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { harmsOf } from '../helpers/mcp-oauth-harm.ts';
import { startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld } from '../helpers/mcp-oauth.ts';
import { QUERY, rpc, toolCall } from '../helpers/mcp.ts';

const METADATA = 'resource_metadata="https://api.example.test/api/.well-known/oauth-protected-resource/mcp"';
const INVALID = `Bearer error="invalid_token", ${METADATA}`;

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000', RATE_LIMIT_STATS_PER_USER: '100000' });
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();
const ping = (token: string, headers: Record<string, string> = {}) => w.mcp(token, rpc('ping'), headers);
const rejections = (grantId: { toHexString(): string }) => w.entries('mcp.oauthGrantRejected').filter((entry) => entry.resource?.id === grantId.toHexString());
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (id: { toHexString(): string }): string => id.toHexString();

describe('an OAuth access token on /mcp', () => {
  it('authenticates a group administrator like a personal token, sets lastUsedAt of the grant and keeps its client alive, with no CORS and no cookie', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const reply = await ping(a.accessToken);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { jsonrpc: '2.0', id: 1, result: {} });
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    assert.equal(reply.headers.get('set-cookie'), null);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    let used: Date | null = null;
    for (let tries = 0; tries < 50 && used === null; tries += 1) {
      await wait(20);
      used = ((await common().collection('mcpOAuthGrants').findOne({ _id: a.grantId }))!['lastUsedAt'] as Date | null);
    }
    assert.notEqual(used, null);
    const before = used!.getTime();
    w.world.office.clock.advance(61_000);
    await ping(a.accessToken);
    let later = before;
    for (let tries = 0; tries < 50 && later === before; tries += 1) {
      await wait(20);
      later = ((await common().collection('mcpOAuthGrants').findOne({ _id: a.grantId }))!['lastUsedAt'] as Date).getTime();
    }
    assert.ok(later > before);
    const init = await w.mcp(a.accessToken, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    assert.equal(init.status, 200);
    const tools = await w.mcp(a.accessToken, rpc('tools/list'));
    assert.equal(tools.status, 200);
    assert.ok(tools.body.result.tools.length > 0);
  });

  it('the same user keeps his personal tokens: both kinds work side by side, and neither takes the other\'s prefix', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const personal = await w.create(user.id);
    assert.equal((await ping(a.accessToken)).status, 200);
    assert.equal((await ping(personal.body.data.token)).status, 200);
    assert.equal((await w.as(user.id, 'GET', '/me/mcp-tokens')).body.data.length, 1, 'the grants are not in the list of the tokens');
    assert.equal((await w.as(user.id, 'GET', '/me/mcp-oauth-grants')).body.data.length, 1, 'nor the tokens in the list of the grants');
  });

  it('is refused with the uniform 401 and the metadata of the resource when it is expired (an hour), revoked, past its grant, for another resource, or the policy is off', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const check = async (token: string, reason: string, grant = a.grantId): Promise<void> => {
      const reply = await ping(token);
      assert.equal(reply.status, 401, reason);
      assert.equal(reply.headers.get('www-authenticate'), INVALID, reason);
      assert.equal(reply.body.error.code, 'UNAUTHENTICATED');
      assert.equal(rejections(grant).at(-1)!.metadata!['reason'], reason);
    };
    // Revoked by its owner.
    const b = await w.connect(user.id);
    assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-oauth-grants/${hex(b.grantId)}`)).status, 204);
    await check(b.accessToken, 'revoked', b.grantId);
    // The policy off: refused, nothing revoked, and it works again when it is on.
    await w.setPolicy('disabled');
    try {
      await check(a.accessToken, 'policyDisabled');
    } finally {
      await w.setPolicy('enabled');
    }
    assert.equal((await ping(a.accessToken)).status, 200);
    // Another resource.
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { resource: 'https://other.example.test/mcp' } });
    await check(a.accessToken, 'wrongResource');
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { resource: w.resource } });
    assert.equal((await ping(a.accessToken)).status, 200);
    // Past the end of the grant, before the end of the access token.
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1) } });
    await check(a.accessToken, 'expired');
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { expiresAt: new Date(w.world.office.clock.now() + 86_400_000) } });
    // The hour of the access token.
    w.world.office.clock.advance(3_601_000);
    await check(a.accessToken, 'expired');
    for (const reply of rejections(a.grantId)) {
      assert.deepEqual([reply.outcome, reply.actor.role, reply.metadata!['clientName']], ['denied', 'SA', 'Claude']);
      assert.equal(JSON.stringify(reply).includes(a.accessToken), false);
    }
  });

  it('follows the user on every request: disabled, in the trash, a suspended group, a role that is not SA, and without stats:read (403 with the scope of the OAuth server)', async () => {
    for (const harm of harmsOf(w)) {
      const user = await w.newUser();
      const a = await w.connect(user.id);
      assert.equal((await ping(a.accessToken)).status, 200, harm.label);
      await harm.harm(user.id);
      try {
        const reply = await ping(a.accessToken);
        assert.equal(reply.status, harm.status, harm.label);
        assert.equal(reply.headers.get('www-authenticate'), harm.status === 403 ? `Bearer error="insufficient_scope", scope="mcp:stats", ${METADATA}` : INVALID, harm.label);
        assert.equal(rejections(a.grantId).at(-1)!.metadata!['reason'], harm.reason);
        assert.equal((await common().collection('mcpOAuthGrants').findOne({ _id: a.grantId }))!['revokedAt'], null, 'a refusal revokes nothing');
      } finally {
        await harm.heal(user.id);
      }
      assert.equal((await ping(a.accessToken)).status, 200, `${harm.label}: back to normal`);
    }
  });

  it('revokes every credential of the user when the legacy changed his password, and a provisional password refuses', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const personal = await w.create(user.id);
    await common().collection('userCredentials').updateOne({ _id: user.id }, { $set: { mustChangePassword: true } }, { upsert: true });
    assert.equal((await ping(a.accessToken)).status, 401);
    assert.equal(rejections(a.grantId).at(-1)!.metadata!['reason'], 'passwordChangeRequired');
    await common().collection('userCredentials').updateOne({ _id: user.id }, { $set: { mustChangePassword: false } });
    assert.equal((await ping(a.accessToken)).status, 200);
    await common().collection('users').updateOne({ _id: user.id }, { $set: { password: 'a-hash-the-legacy-wrote' } });
    assert.equal((await ping(a.accessToken)).status, 401);
    assert.equal((await ping(personal.body.data.token)).status, 401);
    const grant = (await common().collection('mcpOAuthGrants').findOne({ _id: a.grantId }))!;
    assert.deepEqual([grant['revokedReason'], grant['slot']], ['passwordChanged', undefined]);
    const [event] = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === hex(user.id));
    assert.deepEqual([event!.actor.kind, event!.metadata], ['system', { reason: 'passwordChanged', count: 2 }]);
    assert.equal(rejections(a.grantId).at(-1)!.metadata!['reason'], 'passwordChanged');
  });

  it('records at most ten refusals an hour per grant', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    await common().collection('mcpOAuthGrants').updateOne({ _id: a.grantId }, { $set: { revokedAt: new Date() } });
    for (let count = 0; count < 12; count += 1) {
      assert.equal((await ping(a.accessToken)).status, 401);
    }
    assert.equal(rejections(a.grantId).length, 10);
  });
});

describe('what is not an access token of /mcp', () => {
  it('refuses a refresh token, an authorization code and an unknown or foreign token with 401 and leaves no trace', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const before = w.entries('mcp.oauthGrantRejected').length + w.entries('mcp.tokenRejected').length;
    for (const token of [a.refreshToken, a.code, `fc_moa_${'A'.repeat(43)}`, `fc_at_${'A'.repeat(43)}`, `fc_sk_${'A'.repeat(43)}`, `${a.accessToken}x`, a.accessToken.slice(0, -1)]) {
      const reply = await ping(token);
      assert.equal(reply.status, 401, token);
      assert.equal(reply.headers.get('www-authenticate'), INVALID);
    }
    for (const headers of [{ authorization: `DPoP ${a.accessToken}` }, { 'x-api-key': a.accessToken }, { cookie: `a=${a.accessToken}` }]) {
      assert.equal((await w.mcp(undefined, rpc('ping'), headers)).status, 401);
    }
    const query = await fetch(`${w.world.office.app.baseUrl}/mcp?access_token=${a.accessToken}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(rpc('ping')) });
    assert.equal(query.status, 401);
    assert.equal(w.entries('mcp.oauthGrantRejected').length + w.entries('mcp.tokenRejected').length, before);
    assert.equal((await ping(a.accessToken)).status, 200, 'the grant is untouched');
  });

  it('is no credential of /v1 or /public/v1: the new prefixes are 401 there, with no lookup and nothing recorded', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    const base = w.world.office.app.baseUrl;
    const before = w.world.office.activity.entries.length;
    const bearer = [a.accessToken, a.refreshToken, a.code];
    for (const token of bearer) {
      for (const headers of [{ authorization: `Bearer ${token}` }, { authorization: `DPoP ${token}` }, { authorization: `DPoP ${token}`, dpop: 'x.y.z' }]) {
        assert.equal((await fetch(`${base}/v1/me`, { headers })).status, 401, JSON.stringify(headers));
      }
      for (const headers of [{ 'x-api-key': token }, { authorization: `Bearer ${token}` }]) {
        assert.equal((await fetch(`${base}/public/v1/me`, { headers })).status, 401);
      }
    }
    assert.equal((await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${a.accessToken}` } })).headers.get('www-authenticate'), null);
    assert.equal(w.world.office.activity.entries.slice(before).filter((entry) => entry.category === 'security' && entry.action.startsWith('mcp.')).length, 0);
  });
});

describe('the limits of a grant', () => {
  it('count the requests of a minute per grant: the rotation of the tokens does not reset them', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    for (let count = 0; count < 59; count += 1) {
      assert.equal((await ping(a.accessToken)).status, 200);
    }
    const b = await w.token({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId });
    assert.equal(b.status, 200);
    assert.equal((await ping(b.json.access_token)).status, 200);
    const refused = await ping(b.json.access_token);
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) >= 1);
    const other = await w.connect(user.id);
    assert.equal((await ping(other.accessToken)).status, 200, 'another grant has its own minute');
  });

  it('let one call at a time run per grant, whichever access token of it makes it', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    let release: () => void = () => undefined;
    w.fake.seen.length = 0;
    w.setStats({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: {} } }], gate: new Promise<void>((resolve) => void (release = resolve)) } });
    try {
      const first = w.mcp(a.accessToken, toolCall('query_stats', QUERY));
      for (let tries = 0; tries < 100 && w.fake.seen.filter((request) => !['/internal/v1/catalog', '/internal/v1/guides'].includes(request.target)).length === 0; tries += 1) {
        await wait(20);
      }
      const b = await w.token({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId });
      const second = await w.mcp(b.json.access_token, toolCall('query_stats', QUERY));
      assert.equal(second.body.result.isError, true);
      assert.match(second.body.result.content[0].text, /RATE_LIMITED/);
      release();
      assert.equal((await first).status, 200);
    } finally {
      w.setStats({});
    }
  });
});

describe('the statistics through an access token', () => {
  it('answers a query with the perimeter of the user, and asks the grant again before the answer of a long call goes out: revoked meanwhile, no data', async () => {
    const user = await w.newUser();
    const a = await w.connect(user.id);
    w.setStats({});
    const ok = await w.mcp(a.accessToken, toolCall('query_stats', QUERY));
    assert.equal(ok.body.result.isError, undefined, ok.text);
    const b = await w.connect(user.id);
    let release: () => void = () => undefined;
    w.fake.seen.length = 0;
    w.setStats({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: { secret: 'rows' } } }], gate: new Promise<void>((resolve) => void (release = resolve)) } });
    try {
      const pending = w.mcp(b.accessToken, toolCall('query_stats', QUERY));
      for (let tries = 0; tries < 100 && w.fake.seen.filter((request) => !['/internal/v1/catalog', '/internal/v1/guides'].includes(request.target)).length === 0; tries += 1) {
        await wait(20);
      }
      assert.equal((await w.as(user.id, 'DELETE', `/me/mcp-oauth-grants/${hex(b.grantId)}`)).status, 204);
      release();
      const answer = await pending;
      assert.equal(JSON.stringify(answer.body).includes('rows'), false, 'no data of a grant that was revoked meanwhile');
      assert.equal(answer.body?.result?.isError === true || answer.status === 401, true, answer.text);
    } finally {
      w.setStats({});
    }
  });
});
