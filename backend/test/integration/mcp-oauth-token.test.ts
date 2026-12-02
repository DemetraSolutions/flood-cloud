import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { harmsOf } from '../helpers/mcp-oauth-harm.ts';
import { CLAUDE_CALLBACK, pkce, startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld, Raw } from '../helpers/mcp-oauth.ts';
import { rpc } from '../helpers/mcp.ts';

const APPROVE = { decision: 'approve', password: TEST_PASSWORD };
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000' });
});
after(async () => {
  await w.close();
});

const common = () => w.ctx.databases.common();
const grantOf = async (clientId: string) => (await common().collection('mcpOAuthGrants').findOne({ clientId }))!;

/** A consent approved by `actor`: the code, and what the exchange needs. */
async function consent(actor: ObjectId, options: { redirectUri?: string; client?: { clientId: string; redirectUri: string } } = {}) {
  const flow = await w.start(options);
  const approved = await w.decide(actor, flow.id, APPROVE);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const code = new URL(approved.body.data.redirectUrl as string).searchParams.get('code')!;
  const form = { grant_type: 'authorization_code', code, code_verifier: flow.pkce.verifier, redirect_uri: flow.redirectUri, client_id: flow.clientId };
  return { flow, code, form };
}

const failed = (reply: Raw, error: string, status = 400): void => {
  assert.equal(reply.status, status, reply.text);
  assert.deepEqual(Object.keys(reply.json).sort(), ['error', 'error_description'], reply.text);
  assert.equal(reply.json.error, error, reply.text);
  assert.equal(reply.headers.get('cache-control'), 'no-store');
  assert.equal(reply.headers.get('pragma'), 'no-cache');
  assert.equal(reply.headers.get('access-control-allow-origin'), null);
  assert.equal(/fc_m|[0-9a-f]{24}|mongo|hash|stack/i.test(reply.text), false, 'a refusal says nothing of what was checked');
};

describe('the exchange of the code', () => {
  it('answers the tokens (RFC 6749 section 5.1), stores only their hashes, and the access token opens /mcp', async () => {
    const user = await w.newUser();
    const { form, flow, code } = await consent(user.id);
    const reply = await w.token(form);
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('pragma'), 'no-cache');
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(Object.keys(reply.json).sort(), ['access_token', 'expires_in', 'refresh_token', 'scope', 'token_type']);
    assert.deepEqual([reply.json.token_type, reply.json.expires_in, reply.json.scope], ['Bearer', 3600, 'mcp:stats']);
    assert.match(reply.json.access_token, /^fc_moa_[A-Za-z0-9_-]{43}$/);
    assert.match(reply.json.refresh_token, /^fc_mor_[A-Za-z0-9_-]{43}$/);
    const grant = await grantOf(flow.clientId);
    assert.equal(JSON.stringify(grant).includes(reply.json.access_token), false);
    assert.equal(JSON.stringify(grant).includes(reply.json.refresh_token), false);
    assert.equal(JSON.stringify(grant).includes(code), false);
    assert.deepEqual([grant['accessHash'], grant['refreshHash'], grant['codeUsedAt'] instanceof Date], [sha(reply.json.access_token), sha(reply.json.refresh_token), true]);
    assert.equal((grant['accessExpiresAt'] as Date).getTime() - (grant['codeUsedAt'] as Date).getTime(), 3_600_000);
    assert.equal((await w.mcp(reply.json.access_token, rpc('ping'))).status, 200);
    const client = await common().collection('mcpOAuthClients').findOne({ clientId: flow.clientId });
    assert.ok((client!['purgeAt'] as Date).getTime() - Date.now() > 80 * 86_400_000, 'a used client lives 90 days');
  });

  it('is single use: a code seen again revokes the grant and the tokens it issued, and is recorded as an alert', async () => {
    const user = await w.newUser();
    const { form, flow } = await consent(user.id);
    const first = await w.token(form);
    assert.equal(first.status, 200);
    failed(await w.token(form), 'invalid_grant');
    const grant = await grantOf(flow.clientId);
    assert.deepEqual([grant['revokedReason'], grant['revokedAt'] instanceof Date, grant['slot']], ['codeReuse', true, undefined]);
    assert.equal((await w.mcp(first.json.access_token, rpc('ping'))).status, 401);
    failed(await w.token({ grant_type: 'refresh_token', refresh_token: first.json.refresh_token, client_id: flow.clientId }), 'invalid_grant');
    const events = w.entries('mcp.oauthCodeReuse').filter((entry) => entry.resource?.id === grant['_id'].toHexString());
    assert.deepEqual([events.length, events[0]!.outcome, events[0]!.metadata, events[0]!.actor.role], [1, 'denied', { clientName: 'Claude' }, 'SA']);
    failed(await w.token(form), 'invalid_grant');
    assert.equal(w.entries('mcp.oauthCodeReuse').filter((entry) => entry.resource?.id === grant['_id'].toHexString()).length, 1, 'the reuse is reported once');
  });

  it('of two requests at the same time with one code lets one through at most, and a replay then revokes it', async () => {
    const user = await w.newUser();
    const { form, flow } = await consent(user.id);
    const replies = await Promise.all([w.token(form), w.token(form), w.token(form)]);
    const statuses = replies.map((reply) => reply.status).sort();
    assert.ok(statuses.filter((status) => status === 200).length <= 1);
    assert.ok(statuses.filter((status) => status === 400).length >= 2);
    const grant = await grantOf(flow.clientId);
    assert.equal(grant['revokedReason'], 'codeReuse');
    assert.equal(w.entries('mcp.oauthCodeReuse').filter((entry) => entry.resource?.id === grant['_id'].toHexString()).length, 1);
    const win = replies.find((reply) => reply.status === 200);
    if (win !== undefined) {
      assert.equal((await w.mcp(win.json.access_token, rpc('ping'))).status, 401);
    }
  });

  it('refuses a code after its 60 seconds, frees the place of the consent, and a code that does not exist', async () => {
    const user = await w.newUser();
    const { form, flow } = await consent(user.id);
    w.world.office.clock.advance(61_000);
    failed(await w.token(form), 'invalid_grant');
    assert.equal((await grantOf(flow.clientId))['revokedReason'], 'codeExpired');
    const fresh = await consent(user.id);
    failed(await w.token({ ...fresh.form, code: `fc_mac_${'A'.repeat(43)}` }), 'invalid_grant');
    failed(await w.token({ ...fresh.form, code: `fc_mor_${'A'.repeat(43)}` }), 'invalid_grant');
    failed(await w.token({ ...fresh.form, code: 'nonsense' }), 'invalid_grant');
    assert.equal((await w.token(fresh.form)).status, 200, 'the real one was not touched');
  });

  it('checks the PKCE verifier: wrong is invalid_grant, absent or out of range is invalid_request, and a failure does not spend the code', async () => {
    const user = await w.newUser();
    const { form } = await consent(user.id);
    failed(await w.token({ ...form, code_verifier: pkce().verifier }), 'invalid_grant');
    failed(await w.token({ ...form, code_verifier: undefined }), 'invalid_request');
    for (const bad of ['', 'short', 'a'.repeat(42), 'a'.repeat(129), `${'a'.repeat(42)}!`, `${'a'.repeat(42)} `, `${'a'.repeat(42)}=`, `${'a'.repeat(42)}é`]) {
      failed(await w.token({ ...form, code_verifier: bad }), 'invalid_request');
    }
    for (const edge of ['a'.repeat(43), 'a'.repeat(128), `${'A-._~'.repeat(9)}`]) {
      failed(await w.token({ ...form, code_verifier: edge }), 'invalid_grant');
    }
    assert.equal((await w.token(form)).status, 200);
  });

  it('wants the redirect URI, the client and the resource of the consent, exactly', async () => {
    const user = await w.newUser();
    const local = await w.newClient({ redirect_uris: ['http://127.0.0.1:5000/callback'] });
    const { form, flow } = await consent(user.id, { client: local, redirectUri: 'http://127.0.0.1:61000/callback' });
    const other = await w.newClient();
    failed(await w.token({ ...form, redirect_uri: undefined }), 'invalid_request');
    for (const uri of ['http://127.0.0.1:5000/callback', 'http://127.0.0.1:61001/callback', 'http://localhost:61000/callback', `${form.redirect_uri}/`, CLAUDE_CALLBACK, '', 'x']) {
      failed(await w.token({ ...form, redirect_uri: uri }), 'invalid_grant');
    }
    failed(await w.token({ ...form, client_id: other.clientId }), 'invalid_grant');
    failed(await w.token({ ...form, client_id: 'unknown-client-id' }), 'invalid_client', 401);
    failed(await w.token({ ...form, client_id: undefined }), 'invalid_request');
    failed(await w.token({ ...form, client_id: '' }), 'invalid_request');
    failed(await w.token({ ...form, resource: 'https://api.example.test/api/v1' }), 'invalid_target');
    failed(await w.token({ ...form, resource: `${w.resource}/` }), 'invalid_target');
    failed(await w.token({ ...form, scope: 'admin' }), 'invalid_scope');
    assert.equal((await w.token({ ...form, resource: w.resource, scope: 'mcp:stats' })).status, 200);
    assert.equal(flow.clientId, local.clientId);
  });

  it('is for public clients: a secret, any Authorization header (Basic or Bearer) is invalid_client, and a request is never half honoured', async () => {
    const user = await w.newUser();
    const { form } = await consent(user.id);
    failed(await w.token({ ...form, client_secret: 'x' }), 'invalid_client', 401);
    failed(await w.token({ ...form, client_secret: '' }), 'invalid_client', 401);
    failed(await w.token(form, { authorization: `Basic ${Buffer.from(`${form.client_id}:x`).toString('base64')}` }), 'invalid_client', 401);
    failed(await w.token(form, { authorization: 'Bearer abc' }), 'invalid_client', 401);
    assert.equal((await w.token(form)).status, 200);
  });

  it('takes only a small form in UTF-8, with every parameter given once', async () => {
    const user = await w.newUser();
    const { form } = await consent(user.id);
    const body = new URLSearchParams(form).toString();
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) }), 'invalid_request', 415);
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'text/plain' }, body }), 'invalid_request', 415);
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded; charset=latin1' }, body }), 'invalid_request', 415);
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'multipart/form-data; boundary=x' }, body }), 'invalid_request', 415);
    failed(await w.raw('POST', '/oauth/token', { body }), 'invalid_request', 415);
    for (const repeated of [{ code: [form.code, form.code] }, { client_id: [form.client_id, form.client_id] }, { grant_type: ['authorization_code', 'authorization_code'] }, { code_verifier: [form.code_verifier, 'x'] }, { redirect_uri: [form.redirect_uri, form.redirect_uri] }]) {
      failed(await w.token({ ...form, ...repeated }), 'invalid_request');
    }
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `${body}&a[]=1&a[]=2` }), 'invalid_request');
    failed(await w.token({ ...form, padding: 'x'.repeat(5000) }), 'invalid_request', 413);
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: Array.from({ length: 30 }, (_, index) => `p${String(index)}=1`).join('&') }), 'invalid_request', 413);
    failed(await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: '' }), 'invalid_request');
    assert.equal((await w.raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body })).status, 200);
  });

  it('knows two grant types and no others', async () => {
    for (const grant of ['password', 'client_credentials', 'implicit', 'urn:ietf:params:oauth:grant-type:device_code', 'AUTHORIZATION_CODE', '']) {
      failed(await w.token({ grant_type: grant, client_id: 'x' }), 'unsupported_grant_type');
    }
    failed(await w.token({ client_id: 'x' }), 'invalid_request');
    failed(await w.token({}), 'invalid_request');
  });

  it('judges the user again, like /mcp: the switch off refuses without revoking, an account that is no longer allowed revokes the grant', async () => {
    const user = await w.newUser();
    const off = await consent(user.id);
    await w.setPolicy('disabled');
    try {
      failed(await w.token(off.form), 'invalid_grant');
    } finally {
      await w.setPolicy('enabled');
    }
    assert.equal((await grantOf(off.flow.clientId))['revokedAt'], null, 'switched off is not revoked');
    assert.equal((await w.token(off.form)).status, 200, 'and works when it is turned on again');
    for (const harm of harmsOf(w)) {
      const subject = await w.newUser();
      const made = await consent(subject.id);
      await harm.harm(subject.id);
      try {
        failed(await w.token(made.form), 'invalid_grant');
        assert.equal((await grantOf(made.flow.clientId))['revokedReason'], harm.reason === 'scopeMissing' ? 'scopeMissing' : harm.reason, harm.label);
      } finally {
        await harm.heal(subject.id);
      }
      failed(await w.token(made.form), 'invalid_grant');
    }
  });

  it('revokes every credential of a user whose password changed behind the hooks (the legacy), and records it', async () => {
    const user = await w.newUser();
    const made = await consent(user.id);
    const token = await w.create(user.id);
    await common().collection('users').updateOne({ _id: user.id }, { $set: { password: 'a-hash-the-legacy-wrote' } });
    failed(await w.token(made.form), 'invalid_grant');
    assert.equal((await grantOf(made.flow.clientId))['revokedReason'], 'passwordChanged');
    assert.equal((await w.mcp(token.body.data.token, rpc('ping'))).status, 401);
    const [event] = w.entries('mcp.tokensRevoked').filter((entry) => entry.resource?.id === user.id.toHexString());
    assert.deepEqual([event!.actor.kind, event!.metadata], ['system', { reason: 'passwordChanged', count: 2 }]);
  });
});

describe('the limits of the token endpoint', () => {
  it('counts the failures per address: at the threshold even a good request is 429 until the window ends', async () => {
    const strict = await startOAuthWorld({ RATE_LIMIT_UNAUTHENTICATED_PER_IP: '3' });
    try {
      const user = await strict.newUser();
      const flow = await strict.start();
      const approved = await strict.decide(user.id, flow.id, APPROVE);
      const code = new URL(approved.body.data.redirectUrl as string).searchParams.get('code')!;
      const good = { grant_type: 'authorization_code', code, code_verifier: flow.pkce.verifier, redirect_uri: flow.redirectUri, client_id: flow.clientId };
      for (let count = 0; count < 3; count += 1) {
        failed(await strict.token({ ...good, code_verifier: pkce().verifier }), 'invalid_grant');
      }
      const refused = await strict.token(good);
      assert.equal(refused.status, 429);
      assert.equal(refused.json.error, 'temporarily_unavailable');
      assert.ok(Number(refused.headers.get('retry-after')) >= 1);
      assert.equal((await strict.revokeToken({ client_id: flow.clientId, token: 'x' })).status, 429, 'the revocation shares the counter');
      assert.equal((await strict.mcp(undefined, rpc('ping'))).status, 401, '/mcp has a counter of its own');
      strict.world.office.clock.advance(61_000);
    } finally {
      await strict.close();
    }
  });

  it('counts the requests per client: a hundred and twenty a minute', async () => {
    let last = 0;
    let count = 0;
    for (; count < 130 && last !== 429; count += 1) {
      last = (await w.token({ grant_type: 'password', client_id: 'one-busy-client' })).status;
    }
    assert.equal(last, 429);
    assert.equal(count, 121);
    assert.equal((await w.token({ grant_type: 'password', client_id: 'another-client' })).status, 400, 'another client is not affected');
  });
});
