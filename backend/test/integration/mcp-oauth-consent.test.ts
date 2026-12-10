import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { CLAUDE_CALLBACK, startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld } from '../helpers/mcp-oauth.ts';

const APPROVE = { decision: 'approve', password: TEST_PASSWORD };
const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Not found' } };

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld();
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();
const unknownId = (): string => randomBytes(32).toString('base64url');
/** The URL the browser is sent to after an approval: its parameters. */
const answerOf = (reply: { status: number; body: any }): URL => {
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return new URL(reply.body.data.redirectUrl as string);
};
const detail = (actor: ObjectId, id: string) => w.as(actor, 'GET', `/oauth/consent/${id}`);

describe('what the consent page shows', () => {
  it('gives the declared name, where the answer goes, the scope, the duration and the times, and nothing that is a secret', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    const reply = await detail(user.id, flow.id);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(Object.keys(reply.body.data).sort(), ['clientName', 'customerTrendsAvailable', 'customerTrendsRequested', 'expiresAt', 'grantDays', 'redirect', 'scope', 'startedAt']);
    assert.deepEqual([reply.body.data.clientName, reply.body.data.redirect, reply.body.data.scope, reply.body.data.grantDays], ['Claude', { kind: 'web', host: 'claude.ai' }, 'mcp:stats', 30]);
    assert.equal(Date.parse(reply.body.data.expiresAt) - Date.parse(reply.body.data.startedAt), 600_000);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(JSON.stringify(reply.body).includes(flow.id), false);
    const local = await w.newClient({ redirect_uris: ['http://localhost:4000/callback'], client_name: 'Claude Code' });
    const other = await w.start({ client: local });
    assert.deepEqual((await detail(user.id, other.id)).body.data.redirect, { kind: 'local', host: 'localhost' });
    assert.deepEqual((await detail(user.id, other.id)).body.data.clientName, 'Claude Code');
  });

  it('takes the identifier from the path alone: never from the query, and the path is hidden in the access log', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    assert.equal((await w.as(user.id, 'GET', `/oauth/consent?request=${flow.id}`)).status, 404);
    assert.equal((await w.as(user.id, 'GET', `/oauth/consent/${unknownId()}?request=${flow.id}`)).status, 404);
    assert.equal((await detail(user.id, flow.id)).status, 200);
    assert.equal((await w.as(user.id, 'POST', `/oauth/consent/${flow.id}`, { decision: 'deny' })).status, 200);
    const lines = w.world.office.logEvents.filter((event) => typeof event['path'] === 'string' && (event['path'] as string).includes('/oauth/consent'));
    assert.ok(lines.length >= 4);
    assert.ok(lines.every((event) => event['path'] === '/v1/oauth/consent/:request' || event['path'] === '/v1/oauth/consent'));
    assert.equal(JSON.stringify(w.world.office.logEvents).includes(flow.id), false);
  });

  it('answers the same 404 to a request that is unknown, malformed, expired, decided, or of a client that is gone', async () => {
    const user = await w.newUser();
    const expired = await w.start();
    await common().collection('mcpOAuthRequests').updateMany({ clientId: expired.clientId }, { $set: { expiresAt: new Date(w.world.office.clock.now() - 1000) } });
    const decided = await w.start();
    assert.equal((await w.decide(user.id, decided.id, { decision: 'deny' })).status, 200);
    const orphan = await w.start();
    await common().collection('mcpOAuthClients').deleteOne({ clientId: orphan.clientId });
    const ids = [unknownId(), 'short', 'x'.repeat(500), '%2e%2e', expired.id, decided.id, orphan.id];
    for (const id of ids) {
      const reply = await detail(user.id, id);
      assert.deepEqual([reply.status, reply.body], [404, NOT_FOUND], id);
      const posted = await w.decide(user.id, id, APPROVE);
      assert.deepEqual([posted.status, posted.body], [404, NOT_FOUND], id);
      assert.deepEqual((await w.decide(user.id, id, { decision: 'deny' })).body, NOT_FOUND, id);
    }
    assert.deepEqual(await common().collection('mcpOAuthGrants').find({ clientId: { $in: [expired.clientId, decided.clientId, orphan.clientId] } }).toArray(), []);
  });
});

describe('who may consent', () => {
  it('needs a session of the backoffice: no credential, a bearer token without the proof of possession, and a token of another surface are 401', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    const base = w.world.office.app.baseUrl;
    const token = (await w.world.office.session(user.name)).accessToken;
    for (const headers of [{}, { authorization: `Bearer ${token}` }, { authorization: `DPoP ${token}` }, { authorization: `Bearer fc_mcp_${'A'.repeat(43)}` }, { authorization: `Bearer fc_moa_${'A'.repeat(43)}` }, { authorization: `Bearer fc_mor_${'A'.repeat(43)}` }, { authorization: `DPoP fc_moa_${'A'.repeat(43)}` }]) {
      const get = await fetch(`${base}/v1/oauth/consent/${flow.id}`, { headers });
      assert.equal(get.status, 401, JSON.stringify(headers));
      const post = await fetch(`${base}/v1/oauth/consent/${flow.id}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'deny' }) });
      assert.equal(post.status, 401);
    }
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
  });

  it('is for a group administrator alone: PSA, dealer, CA and PA get the same 403 and the request stays pending', async () => {
    const flow = await w.start();
    const group = w.world.group(0);
    for (const actor of [w.world.office.cluster.psa, w.world.office.cluster.dealerA, group.ca, group.pa]) {
      const get = await detail(actor, flow.id);
      const post = await w.decide(actor, flow.id, APPROVE);
      const deny = await w.decide(actor, flow.id, { decision: 'deny' });
      for (const reply of [get, post, deny]) {
        assert.equal(reply.status, 403);
        assert.equal(reply.body.error.code, 'FORBIDDEN');
      }
    }
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    assert.deepEqual(await common().collection('mcpOAuthGrants').find({ clientId: flow.clientId }).toArray(), []);
  });

  it('needs stats:read, and no provisional password', async () => {
    const flow = await w.start();
    const blind = await w.newUser({ permissions: legacyPermissions({ status: true, modules: { stats: { r: false, w: false } }, sub: {}, options: {} }) });
    for (const reply of [await detail(blind.id, flow.id), await w.decide(blind.id, flow.id, APPROVE)]) {
      assert.equal(reply.status, 403);
      assert.equal(reply.body.error.code, 'FORBIDDEN');
    }
    const provisional = await w.newUser();
    assert.equal((await w.as(provisional.id, 'GET', '/me')).status, 200);
    await common().collection('userCredentials').updateOne({ _id: provisional.id }, { $set: { mustChangePassword: true, passwordHash: null, failedLogins: 0 } }, { upsert: true });
    for (const reply of [await detail(provisional.id, flow.id), await w.decide(provisional.id, flow.id, APPROVE)]) {
      assert.equal(reply.status, 403);
      assert.equal(reply.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    }
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
  });

  it('needs the switch of the security policy: off is 403 FEATURE_DISABLED for the page and for both decisions, and nothing is consumed', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    await w.setPolicy('disabled');
    try {
      for (const reply of [await detail(user.id, flow.id), await w.decide(user.id, flow.id, APPROVE), await w.decide(user.id, flow.id, { decision: 'deny' })]) {
        assert.equal(reply.status, 403);
        assert.equal(reply.body.error.code, 'FEATURE_DISABLED');
      }
    } finally {
      await w.setPolicy('enabled');
    }
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    assert.equal((await detail(user.id, flow.id)).status, 200);
  });
});

describe('the password asked again', () => {
  it('a wrong password is the same fixed 403 as a role that is refused, is recorded, consumes nothing, and a missing one is a 422', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    const wrong = await w.decide(user.id, flow.id, { decision: 'approve', password: 'not the password' });
    const role = await w.decide(w.world.group(0).ca, flow.id, APPROVE);
    assert.deepEqual([wrong.status, wrong.body], [403, role.body === undefined ? undefined : { error: { code: 'FORBIDDEN', message: 'Forbidden' } }]);
    assert.equal(w.entries('auth.passwordCheckFailed').filter((entry) => entry.resource?.id === user.id.toHexString()).length, 1);
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    const missing = await w.decide(user.id, flow.id, { decision: 'approve' });
    assert.equal(missing.status, 422);
    assert.deepEqual(missing.body.error.details, [{ field: 'password', issue: 'required' }]);
    for (const bad of [{}, { decision: 'maybe', password: TEST_PASSWORD }, { ...APPROVE, extra: 1 }, { decision: 'approve', password: '' }, { decision: 'approve', password: 'x'.repeat(1025) }]) {
      assert.equal((await w.decide(user.id, flow.id, bad)).status, 422, JSON.stringify(bad));
    }
    assert.equal((await w.decide(user.id, flow.id, APPROVE)).status, 200, 'the right password still works');
  });

  it('verifies the password against the scrypt credentials of a user who has signed in: a wrong one is the fixed 403, the right one approves', async () => {
    // The sessions of the world are stored without a login, so its users have the legacy hash alone: a real login is what writes the scrypt credentials.
    const user = await w.newUser();
    await w.world.office.tokens(user.name);
    assert.match(String((await common().collection('userCredentials').findOne({ _id: user.id }))!['passwordHash']), /^scrypt\$/);
    const flow = await w.start();
    const wrong = await w.decide(user.id, flow.id, { decision: 'approve', password: 'not the password' });
    assert.deepEqual([wrong.status, wrong.body.error.code], [403, 'FORBIDDEN']);
    assert.equal((await common().collection('mcpOAuthRequests').findOne({ clientId: flow.clientId }))!['status'], 'pending');
    assert.equal((await w.decide(user.id, flow.id, APPROVE)).status, 200);
  });

  it('is counted with the attempts of the creation of a token: past the threshold even the right one is 429', async () => {
    const strict = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '3' });
    try {
      const user = await strict.newUser();
      const flow = await strict.start();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        assert.equal((await strict.decide(user.id, flow.id, { decision: 'approve', password: 'wrong password' })).status, 403);
      }
      const refused = await strict.decide(user.id, flow.id, APPROVE);
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) >= 1);
      assert.equal((await strict.create(user.id)).status, 429, 'the same counter as the creation of a personal token');
      assert.deepEqual(await strict.grants({ userId: user.id }), []);
    } finally {
      await strict.close();
    }
  });

  it('limits the decisions of a user to twenty an hour, whatever they are', async () => {
    const user = await w.newUser();
    let last = 0;
    let count = 0;
    for (; count < 25 && last !== 429; count += 1) {
      last = (await w.decide(user.id, unknownId(), { decision: 'deny' })).status;
      assert.ok(last === 404 || last === 429);
    }
    assert.equal(count, 21);
    assert.equal(last, 429);
  });
});

describe('the approval', () => {
  it('creates the grant and answers the URL of the redirect URI of the client with the code, the state and the issuer; the code is stored as a hash', async () => {
    const user = await w.newUser();
    const flow = await w.start({ state: 'client state/1' });
    const reply = await w.decide(user.id, flow.id, APPROVE);
    const url = answerOf(reply);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(`${url.origin}${url.pathname}`, CLAUDE_CALLBACK);
    assert.deepEqual([...url.searchParams.keys()].sort(), ['code', 'iss', 'state']);
    assert.equal(url.searchParams.get('state'), 'client state/1');
    assert.equal(url.searchParams.get('iss'), w.issuer);
    const code = url.searchParams.get('code')!;
    assert.match(code, /^fc_mac_[A-Za-z0-9_-]{43}$/);
    const [grant] = await w.grants({ clientId: flow.clientId });
    assert.equal(JSON.stringify(grant).includes(code), false, 'the code is never stored');
    assert.equal(grant!['userId'].equals(user.id), true);
    assert.deepEqual([grant!['clientName'], grant!['redirectUri'], grant!['resource'], grant!['scope'], grant!['codeChallenge'], grant!['codeUsedAt'], grant!['accessHash'], grant!['refreshHash'], grant!['revokedAt'], grant!['slot']], ['Claude', CLAUDE_CALLBACK, w.resource, 'mcp:stats', flow.pkce.challenge, null, null, null, null, 0]);
    assert.equal((grant!['codeExpiresAt'] as Date).getTime() - (grant!['createdAt'] as Date).getTime(), 60_000);
    assert.equal((grant!['expiresAt'] as Date).getTime() - (grant!['createdAt'] as Date).getTime(), 30 * 86_400_000);
    assert.match(grant!['credentialFingerprint'], /^[0-9a-f]{64}$/);
    assert.ok(grant!['createdBySessionId'] instanceof ObjectId);
    const events = w.entries('mcp.oauthGrantCreated').filter((entry) => entry.resource?.id === grant!['_id'].toHexString());
    assert.equal(events.length, 1);
    assert.deepEqual([events[0]!.metadata, events[0]!.actor.role, events[0]!.outcome], [{ clientName: 'Claude', redirectHost: 'claude.ai', expiresInDays: 30, customerTrends: false }, 'SA', 'success']);
    assert.equal(JSON.stringify(w.entries('mcp.oauthGrantCreated')).includes(code), false);
    assert.equal((await w.decide(user.id, flow.id, APPROVE)).status, 404, 'a request is used once');
  });

  it('answers to a program of this computer at the port it presented, without a state when it sent none', async () => {
    const user = await w.newUser();
    const client = await w.newClient({ redirect_uris: ['http://127.0.0.1:5000/callback'] });
    const flow = await w.start({ client, redirectUri: 'http://127.0.0.1:61234/callback', state: null });
    const url = answerOf(await w.decide(user.id, flow.id, APPROVE));
    assert.equal(`${url.origin}${url.pathname}`, 'http://127.0.0.1:61234/callback');
    assert.deepEqual([...url.searchParams.keys()].sort(), ['code', 'iss']);
  });

  it('of two decisions at the same time takes exactly one: one code, one grant, the others are 404', async () => {
    const user = await w.newUser();
    const flow = await w.start();
    const replies = await Promise.all(Array.from({ length: 6 }, () => w.decide(user.id, flow.id, APPROVE)));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 404, 404, 404, 404, 404]);
    assert.equal((await w.grants({ clientId: flow.clientId })).length, 1);
    const mixed = await w.start();
    const both = await Promise.all([w.decide(user.id, mixed.id, APPROVE), w.decide(user.id, mixed.id, { decision: 'deny' })]);
    assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 404]);
    assert.equal((await w.grants({ clientId: mixed.clientId })).length, both.some((reply) => reply.status === 200 && reply.body.data.redirectUrl.includes('code=')) ? 1 : 0);
  });
});

describe('the refusal', () => {
  it('needs no password, answers access_denied with the state and the issuer, consumes the request, records the event and creates nothing', async () => {
    const user = await w.newUser();
    const flow = await w.start({ state: 'again' });
    const reply = await w.decide(user.id, flow.id, { decision: 'deny' });
    const url = answerOf(reply);
    assert.equal(`${url.origin}${url.pathname}`, CLAUDE_CALLBACK);
    assert.deepEqual([...url.searchParams.keys()].sort(), ['error', 'iss', 'state']);
    assert.deepEqual([url.searchParams.get('error'), url.searchParams.get('state'), url.searchParams.get('iss')], ['access_denied', 'again', w.issuer]);
    assert.deepEqual(await w.grants({ clientId: flow.clientId }), []);
    const events = w.entries('mcp.oauthConsentDenied').filter((entry) => entry.resource?.id === flow.clientId);
    assert.deepEqual([events.length, events[0]!.outcome, events[0]!.metadata], [1, 'denied', { clientName: 'Claude', redirectHost: 'claude.ai' }]);
    assert.equal((await w.decide(user.id, flow.id, APPROVE)).status, 404);
  });
});

describe('at most ten connected apps per user', () => {
  it('holds under concurrent consents: of twelve at once exactly ten are approved and two are 409, with ten distinct places in the database', async () => {
    const user = await w.newUser();
    const flows = await Promise.all(Array.from({ length: 12 }, () => w.start()));
    const replies = await Promise.all(flows.map((flow) => w.decide(user.id, flow.id, APPROVE)));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 409, 409]);
    const refused = replies.find((reply) => reply.status === 409)!;
    assert.equal(refused.body.error.code, 'CONFLICT');
    const stored = await w.grants({ userId: user.id });
    assert.equal(stored.length, 10);
    assert.deepEqual(stored.map((grant) => grant['slot'] as number).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('frees a place when a grant is revoked, expires, or its code was never exchanged in time; and the places of the personal tokens are apart', async () => {
    const user = await w.newUser();
    const flows = await Promise.all(Array.from({ length: 10 }, () => w.start()));
    for (const flow of flows) {
      assert.equal((await w.decide(user.id, flow.id, APPROVE)).status, 200);
    }
    const full = await w.start();
    assert.equal((await w.decide(user.id, full.id, APPROVE)).status, 409);
    assert.equal((await w.create(user.id)).status, 201, 'ten apps do not use the places of the tokens');
    // Nobody exchanged any code: once the codes are past their 60 seconds the places are free again.
    w.world.office.clock.advance(61_000);
    const again = await w.start();
    assert.equal((await w.decide(user.id, again.id, APPROVE)).status, 200);
    assert.equal((await w.grants({ userId: user.id, slot: { $exists: true } })).length, 1);
    // An exchanged grant past its end frees its place too.
    await common().collection('mcpOAuthGrants').updateMany({ userId: user.id, slot: { $exists: true } }, { $set: { codeUsedAt: new Date(), expiresAt: new Date(w.world.office.clock.now() - 1) } });
    assert.equal((await w.decide(user.id, (await w.start()).id, APPROVE)).status, 200);
    assert.equal((await w.grants({ userId: user.id, slot: { $exists: true } })).length, 1);
  });
});
