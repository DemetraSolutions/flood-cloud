import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BACKOFFICE, CLAUDE_CALLBACK, pkce, startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld, Raw } from '../helpers/mcp-oauth.ts';
import { request } from 'node:http';
import { rpc, startMcpWorld } from '../helpers/mcp.ts';

const LOOPBACK = 'http://127.0.0.1:53682/callback';
const SERVER_DOCUMENT = {
  issuer: 'https://api.example.test/api',
  authorization_endpoint: 'https://api.example.test/api/oauth/authorize',
  token_endpoint: 'https://api.example.test/api/oauth/token',
  registration_endpoint: 'https://api.example.test/api/oauth/register',
  revocation_endpoint: 'https://api.example.test/api/oauth/revoke',
  scopes_supported: ['mcp:stats', 'mcp:customer-trends'],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  authorization_response_iss_parameter_supported: true,
};
const RESOURCE_DOCUMENT = { resource: 'https://api.example.test/api/mcp', authorization_servers: ['https://api.example.test/api'], scopes_supported: ['mcp:stats', 'mcp:customer-trends'], bearer_methods_supported: ['header'] };

let w: OAuthWorld;
before(async () => {
  w = await startOAuthWorld();
});
after(async () => {
  await w.close();
});

describe('the discovery documents', () => {
  it('say exactly what RFC 9728 and RFC 8414 ask at every path they are served at, with the issuer the public base URL character by character', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/api/mcp']) {
      const reply = await w.raw('GET', path);
      assert.equal(reply.status, 200, path);
      assert.deepEqual(reply.json, RESOURCE_DOCUMENT, path);
      assert.match(reply.headers.get('content-type') ?? '', /^application\/json/);
    }
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/api']) {
      const reply = await w.raw('GET', path);
      assert.equal(reply.status, 200, path);
      assert.deepEqual(reply.json, SERVER_DOCUMENT, path);
    }
    assert.equal(SERVER_DOCUMENT.issuer, w.issuer);
    assert.equal(RESOURCE_DOCUMENT.authorization_servers[0], SERVER_DOCUMENT.issuer);
    assert.equal(w.issuer.endsWith('/'), false);
    const head = await w.raw('HEAD', '/.well-known/oauth-authorization-server');
    assert.equal(head.status, 200);
  });

  it('are not for browsers: no CORS header on any answer, no OPTIONS, only GET', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
      const get = await w.raw('GET', path, { headers: { origin: 'https://evil.example.test' } });
      assert.equal(get.status, 200);
      assert.equal(get.headers.get('access-control-allow-origin'), null);
      const options = await w.raw('OPTIONS', path, { headers: { origin: 'https://evil.example.test', 'access-control-request-method': 'GET' } });
      assert.equal(options.status, 405);
      assert.equal(options.headers.get('access-control-allow-origin'), null);
      assert.equal(options.headers.get('allow'), 'GET, HEAD');
      assert.equal((await w.raw('POST', path)).status, 405);
    }
  });

  it('are the only things of /.well-known there are', async () => {
    for (const path of ['/.well-known/openid-configuration', '/.well-known/oauth-protected-resource/other', '/.well-known/oauth-authorization-server/other', '/.well-known/jwks.json']) {
      assert.equal((await w.raw('GET', path)).status, 404, path);
    }
  });

  it('are announced by the 401 of /mcp: with no credential a challenge without an error, with a refused one invalid_token', async () => {
    const metadata = 'resource_metadata="https://api.example.test/api/.well-known/oauth-protected-resource/mcp"';
    const none = await w.mcp(undefined, rpc('ping'));
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('www-authenticate'), `Bearer ${metadata}`);
    const unrelated = await w.mcp(undefined, rpc('ping'), { authorization: 'Basic abc' });
    assert.equal(unrelated.headers.get('www-authenticate'), `Bearer ${metadata}`);
    for (const token of [`fc_mcp_${'A'.repeat(43)}`, `fc_moa_${'A'.repeat(43)}`, `fc_mor_${'A'.repeat(43)}`, 'garbage']) {
      const refused = await w.mcp(token, rpc('ping'));
      assert.equal(refused.status, 401, token);
      assert.equal(refused.headers.get('www-authenticate'), `Bearer error="invalid_token", ${metadata}`, token);
    }
  });
});

describe('without the OAuth server configured', () => {
  it('has no discovery document and no endpoint (404), and /mcp keeps its personal tokens with the plain challenge and no lookup for the OAuth prefixes', async () => {
    const plain = await startMcpWorld();
    try {
      const base = plain.world.office.app.baseUrl;
      for (const [method, path] of [['GET', '/.well-known/oauth-authorization-server'], ['GET', '/.well-known/oauth-protected-resource'], ['GET', '/.well-known/oauth-protected-resource/mcp'], ['POST', '/oauth/register'], ['GET', '/oauth/authorize'], ['POST', '/oauth/token'], ['POST', '/oauth/revoke']] as const) {
        assert.equal((await fetch(`${base}${path}`, { method })).status, 404, path);
      }
      const before = plain.entries('mcp.oauthGrantRejected').length + plain.entries('mcp.tokenRejected').length;
      for (const token of [`fc_moa_${'A'.repeat(43)}`, `fc_mor_${'A'.repeat(43)}`]) {
        const refused = await plain.mcp(token, rpc('ping'));
        assert.equal(refused.status, 401);
        assert.equal(refused.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
      }
      assert.equal(plain.entries('mcp.oauthGrantRejected').length + plain.entries('mcp.tokenRejected').length, before);
      const user = await plain.newUser();
      const made = await plain.create(user.id);
      assert.equal((await plain.mcp(made.body.data.token, rpc('ping'))).status, 200);
    } finally {
      await plain.close();
    }
  });
});

describe('the dynamic registration', () => {
  const body = (extra: Record<string, unknown> = {}) => ({ redirect_uris: [CLAUDE_CALLBACK], client_name: 'Claude', ...extra });
  const refused = (reply: Raw, error: string, status = 400) => {
    assert.equal(reply.status, status, reply.text);
    assert.equal(reply.json.error, error, reply.text);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
  };

  it('registers a public client: 201, a random id, no secret, no registration token, the metadata echoed, the event written', async () => {
    const reply = await w.register(body({ grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'mcp:stats' }));
    assert.equal(reply.status, 201, reply.text);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('pragma'), 'no-cache');
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    const { client_id: clientId, client_id_issued_at: issued, ...rest } = reply.json;
    assert.match(clientId, /^[A-Za-z0-9_-]{32}$/);
    assert.ok(Math.abs(issued - Math.floor(w.world.office.clock.now() / 1000)) < 5);
    assert.deepEqual(rest, { client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: 'mcp:stats' });
    const stored = await w.ctx.databases.common().collection('mcpOAuthClients').findOne({ clientId });
    assert.deepEqual(Object.keys(stored!).sort(), ['_id', 'clientId', 'clientName', 'createdAt', 'lastUsedAt', 'purgeAt', 'redirectUris']);
    assert.equal(stored!['lastUsedAt'], null);
    assert.ok(Math.abs((stored!['purgeAt'] as Date).getTime() - (stored!['createdAt'] as Date).getTime() - 24 * 3_600_000) < 1000, 'a client nobody uses lives 24 hours');
    const events = w.entries('mcp.oauthClientRegistered').filter((entry) => entry.resource?.id === clientId);
    assert.equal(events.length, 1);
    assert.deepEqual([events[0]!.actor.kind, events[0]!.outcome, events[0]!.metadata], ['anonymous', 'success', { clientName: 'Claude', redirectHost: 'claude.ai' }]);
  });

  it('defaults what the client leaves out, accepts the other callback of Claude and the loopback URIs, and keeps the order and no duplicates', async () => {
    const minimal = await w.register({ redirect_uris: ['https://claude.com/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', LOOPBACK] });
    assert.equal(minimal.status, 201, minimal.text);
    assert.deepEqual([minimal.json.client_name, minimal.json.token_endpoint_auth_method, minimal.json.grant_types, minimal.json.response_types], ['Unnamed application', 'none', ['authorization_code', 'refresh_token'], ['code']]);
    assert.deepEqual(minimal.json.redirect_uris, ['https://claude.com/api/mcp/auth_callback', LOOPBACK]);
    assert.deepEqual((await w.register({ redirect_uris: ['http://localhost:8080/callback', 'http://[::1]:9000/callback'] })).json.redirect_uris, ['http://localhost:8080/callback', 'http://[::1]:9000/callback']);
    const subset = await w.register(body({ grant_types: ['authorization_code'] }));
    assert.deepEqual(subset.json.grant_types, ['authorization_code']);
  });

  it('discards what it does not know: never stored, never returned (no logo, no URL of the client, no keys, no contacts)', async () => {
    const reply = await w.register(
      body({ logo_uri: 'https://evil.example.test/logo.png', client_uri: 'https://evil.example.test', tos_uri: 'https://evil.example.test/tos', policy_uri: 'https://evil.example.test/p', jwks_uri: 'https://evil.example.test/jwks', jwks: { keys: [] }, contacts: ['a@evil.example.test'], software_id: 'x', software_version: '1', client_secret: 'chosen', registration_access_token: 'chosen', registration_client_uri: 'https://x', foo: { bar: 1 }, __proto__: { admin: true } }),
    );
    assert.equal(reply.status, 201, reply.text);
    assert.deepEqual(Object.keys(reply.json).sort(), ['client_id', 'client_id_issued_at', 'client_name', 'grant_types', 'redirect_uris', 'response_types', 'scope', 'token_endpoint_auth_method']);
    assert.equal(reply.text.includes('evil.example.test'), false);
    assert.equal(reply.text.includes('chosen'), false);
    const stored = JSON.stringify(await w.ctx.databases.common().collection('mcpOAuthClients').findOne({ clientId: reply.json.client_id }));
    for (const forbidden of ['evil.example.test', 'chosen', 'logo', 'contacts', 'jwks', 'admin']) {
      assert.equal(stored.includes(forbidden), false, forbidden);
    }
  });

  it('cleans the declared name: hidden and bidirectional characters out, cut at 100, a default for anything that is not a name', async () => {
    const dirty = await w.register(body({ client_name: `  Cla‮ude\u0000\n   Code ${'x'.repeat(300)}` }));
    assert.equal(dirty.status, 201);
    assert.equal(dirty.json.client_name.length, 100);
    assert.match(dirty.json.client_name, /^Cla ude Code x+$/);
    for (const name of [5, null, ['x'], { a: 1 }, '', '‮​']) {
      assert.equal((await w.register(body({ client_name: name }))).json.client_name, 'Unnamed application');
    }
  });

  it('refuses any other way to authenticate than none (public clients only), and anything that is not a way', async () => {
    for (const method of ['client_secret_basic', 'client_secret_post', 'private_key_jwt', 'client_secret_jwt', 'tls_client_auth', '', 5, null, ['none']]) {
      refused(await w.register(body({ token_endpoint_auth_method: method })), 'invalid_client_metadata');
    }
    assert.equal((await w.register(body({ token_endpoint_auth_method: 'none' }))).status, 201);
  });

  it('refuses grant types and response types it does not speak, and scopes it does not have', async () => {
    for (const extra of [
      { grant_types: ['implicit'] },
      { grant_types: ['password'] },
      { grant_types: ['client_credentials'] },
      { grant_types: ['authorization_code', 'urn:ietf:params:oauth:grant-type:device_code'] },
      { grant_types: [] },
      { grant_types: 'authorization_code' },
      { grant_types: [1] },
      { grant_types: ['authorization_code', 'refresh_token', 'authorization_code'] },
      { response_types: ['token'] },
      { response_types: ['code', 'token'] },
      { response_types: [] },
      { response_types: 'code' },
      { scope: 'mcp:stats admin' },
      { scope: 'admin' },
      { scope: 5 },
    ]) {
      refused(await w.register(body(extra)), 'invalid_client_metadata');
    }
  });

  it('refuses every redirect URI that is not one of the allowed ones, as a whole string', async () => {
    const variants = [
      `${CLAUDE_CALLBACK}/`,
      CLAUDE_CALLBACK.toUpperCase(),
      CLAUDE_CALLBACK.replace('claude.ai', 'CLAUDE.ai'),
      `${CLAUDE_CALLBACK}#frag`,
      `${CLAUDE_CALLBACK}?x=1`,
      CLAUDE_CALLBACK.replace('https://', 'https://user@'),
      CLAUDE_CALLBACK.replace('https://', 'https://user:pw@'),
      CLAUDE_CALLBACK.replace('https:', 'http:'),
      CLAUDE_CALLBACK.replace('claude.ai', 'evil.example.test'),
      CLAUDE_CALLBACK.replace('claude.ai', 'claude.ai.evil.example.test'),
      'https://claude.ai.evil.example.test/api/mcp/auth_callback',
      'https://claude.ai/other',
      'http://localhost.evil.com:8080/callback',
      'http://127.0.0.1.nip.io:8080/callback',
      'http://[::1]:8080/other',
      'http://[::1]:8080/callback/',
      'http://127.0.0.1:8080/callback?code=1',
      'http://127.0.0.1:8080/callback#x',
      'http://127.0.0.1/callback',
      'http://127.0.0.1:0/callback',
      'http://127.0.0.1:99999/callback',
      'http://LOCALHOST:8080/callback',
      'HTTP://localhost:8080/callback',
      'https://localhost:8080/callback',
      'http://127.0.0.2:8080/callback',
      'http://user@localhost:8080/callback',
      'myapp://callback',
      'javascript:alert(1)',
      'data:text/html,x',
      '/relative',
      '',
      `${CLAUDE_CALLBACK}\u0000`,
      `${CLAUDE_CALLBACK} `,
      `https://claude.ai/${'a'.repeat(2100)}`,
    ];
    for (const uri of variants) {
      refused(await w.register(body({ redirect_uris: [uri] })), 'invalid_redirect_uri');
    }
    for (const value of [undefined, [], 'https://claude.ai/api/mcp/auth_callback', {}, [5], [null], [[CLAUDE_CALLBACK]], [CLAUDE_CALLBACK, 5]]) {
      refused(await w.register(body({ redirect_uris: value })), 'invalid_redirect_uri');
    }
    refused(await w.register(body({ redirect_uris: [CLAUDE_CALLBACK, LOOPBACK, 'http://localhost:1/callback', 'http://[::1]:1/callback'] })), 'invalid_redirect_uri');
    refused(await w.register(body({ redirect_uris: [CLAUDE_CALLBACK, 'https://evil.example.test/cb'] })), 'invalid_redirect_uri');
  });

  it('refuses a body that is not a small JSON object: bad JSON, an array, a scalar, too large, another media type or charset', async () => {
    for (const text of ['{', '', 'null', '[]', '5', '"x"', '[{"redirect_uris":["x"]}]']) {
      const reply = await w.register(text);
      assert.ok(reply.status === 400, `${text}: ${String(reply.status)} ${reply.text}`);
      assert.ok(['invalid_request', 'invalid_client_metadata', 'invalid_redirect_uri'].includes(reply.json?.error), `${text} => ${reply.text}`);
    }
    refused(await w.register(JSON.stringify(body({ padding: 'x'.repeat(9000) }))), 'invalid_request', 413);
    refused(await w.raw('POST', '/oauth/register', { headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body()) }), 'invalid_request', 415);
    refused(await w.raw('POST', '/oauth/register', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'redirect_uris=x' }), 'invalid_request', 415);
    refused(await w.raw('POST', '/oauth/register', { headers: { 'content-type': 'application/json; charset=latin1' }, body: JSON.stringify(body()) }), 'invalid_request', 415);
    refused(await w.raw('POST', '/oauth/register', { body: JSON.stringify(body()) }), 'invalid_request', 415);
    assert.equal((await w.raw('POST', '/oauth/register', { headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body()) })).status, 201);
  });

  it('is POST only, with no OPTIONS and no CORS', async () => {
    for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
      const reply = await w.raw(method, '/oauth/register', { headers: { origin: BACKOFFICE } });
      assert.equal(reply.status, 405, method);
      assert.equal(reply.headers.get('allow'), 'POST');
      assert.equal(reply.headers.get('access-control-allow-origin'), null);
    }
  });
});

describe('the dynamic registration of the programs of this computer', () => {
  it('refuses a loopback redirect URI when MCP_OAUTH_LOOPBACK is off, takes the allowed paths when it is on, and still takes the HTTPS ones', async () => {
    const off = await startOAuthWorld({ MCP_OAUTH_LOOPBACK: 'off' });
    try {
      assert.equal((await off.register({ redirect_uris: [LOOPBACK] })).json.error, 'invalid_redirect_uri');
      assert.equal((await off.register({ redirect_uris: [CLAUDE_CALLBACK] })).status, 201);
    } finally {
      await off.close();
    }
    const paths = await startOAuthWorld({ MCP_OAUTH_LOOPBACK_PATHS: '/cb,/auth/callback', MCP_OAUTH_REDIRECT_URIS: 'https://example.test/a' });
    try {
      assert.equal((await paths.register({ redirect_uris: ['http://localhost:1234/cb', 'http://127.0.0.1:1/auth/callback', 'https://example.test/a'] })).status, 201);
      assert.equal((await paths.register({ redirect_uris: [LOOPBACK] })).json.error, 'invalid_redirect_uri');
      assert.equal((await paths.register({ redirect_uris: [CLAUDE_CALLBACK] })).json.error, 'invalid_redirect_uri');
    } finally {
      await paths.close();
    }
  });

  it('limits the registrations per address: at the threshold even a good one is 429, with Retry-After and the event, and the other endpoints are not touched', async () => {
    const limited = await startOAuthWorld();
    try {
      let last: Raw | undefined;
      let count = 0;
      for (; count < 305; count += 1) {
        last = await limited.register();
        if (last.status === 429) {
          break;
        }
        assert.equal(last.status, 201);
      }
      assert.equal(count, 300);
      assert.equal(last!.json.error, 'temporarily_unavailable');
      assert.ok(Number(last!.headers.get('retry-after')) >= 1);
      assert.equal(last!.headers.get('access-control-allow-origin'), null);
      assert.equal(limited.entries('rateLimit.exceeded').filter((entry) => entry.metadata?.['bucket'] === 'oauth-register:ip').length, 1);
      assert.equal((await limited.raw('GET', '/.well-known/oauth-authorization-server')).status, 200);
    } finally {
      await limited.close();
    }
  });
});

describe('the authorization endpoint', () => {
  const challenge = pkce().challenge;
  const good = (client: { clientId: string }, extra: Record<string, string | string[] | undefined> = {}) => ({ response_type: 'code', client_id: client.clientId, redirect_uri: CLAUDE_CALLBACK, state: 'abc', code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp:stats', resource: w.resource, ...extra });
  const redirectOf = (reply: Raw): URL => {
    assert.equal(reply.status, 302, reply.text);
    return new URL(reply.headers.get('location')!);
  };
  const errorRedirect = (reply: Raw, error: string, state: string | null = 'abc', base = CLAUDE_CALLBACK): void => {
    const url = redirectOf(reply);
    assert.equal(`${url.origin}${url.pathname}`, new URL(base).origin + new URL(base).pathname);
    assert.deepEqual([...url.searchParams.keys()].sort(), state === null ? ['error', 'iss'] : ['error', 'iss', 'state']);
    assert.equal(url.searchParams.get('error'), error);
    assert.equal(url.searchParams.get('iss'), w.issuer);
    assert.equal(url.searchParams.get('state'), state);
    assert.equal(url.searchParams.has('code'), false);
  };
  const stored = () => w.ctx.databases.common().collection('mcpOAuthRequests').find().toArray();

  it('sends a valid request to the consent page of the backoffice with an opaque id, stores only the hash of it for ten minutes and sets no cookie', async () => {
    const client = await w.newClient();
    const reply = await w.authorize(good(client));
    const url = redirectOf(reply);
    assert.equal(`${url.origin}${url.pathname}`, `${BACKOFFICE}/oauth/consent`);
    assert.equal(url.search, '', 'the identifier is in the fragment, never in the query');
    assert.deepEqual([...new URLSearchParams(url.hash.slice(1)).keys()], ['request']);
    const id = new URLSearchParams(url.hash.slice(1)).get('request')!;
    assert.match(id, /^fc_mrq_[A-Za-z0-9_-]{43}$/);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(reply.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(reply.headers.get('set-cookie'), null);
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    const requests = await stored();
    const request = requests.find((document) => document['clientId'] === client.clientId)!;
    assert.equal(JSON.stringify(requests).includes(id), false, 'the id is never stored');
    assert.match(request['idHash'] as string, /^[0-9a-f]{64}$/);
    assert.deepEqual([request['status'], request['redirectUri'], request['state'], request['codeChallenge'], request['scope'], request['resource']], ['pending', CLAUDE_CALLBACK, 'abc', challenge, 'mcp:stats', w.resource]);
    assert.equal((request['expiresAt'] as Date).getTime() - (request['createdAt'] as Date).getTime(), 600_000);
    assert.equal((await w.ctx.databases.common().collection('mcpOAuthClients').findOne({ clientId: client.clientId }))!['lastUsedAt'], null, 'an authorization alone does not keep a client alive');
    const second = redirectOf(await w.authorize(good(client)));
    assert.notEqual(second.hash, url.hash);
  });

  it('takes the defaults (no scope: mcp:stats, no resource: the MCP server, no state), ignores prompt and unknown parameters, and a loopback client on another port', async () => {
    const client = await w.newClient();
    const bare = await w.authorize(good(client, { scope: undefined, resource: undefined, state: undefined, prompt: 'none', nonce: 'x', login_hint: 'x' }));
    assert.equal(redirectOf(bare).pathname, '/oauth/consent');
    const document = (await stored()).find((entry) => entry['clientId'] === client.clientId)!;
    assert.deepEqual([document['scope'], document['resource'], document['state']], ['mcp:stats', w.resource, null]);
    const local = await w.newClient({ redirect_uris: [LOOPBACK] });
    const other = 'http://127.0.0.1:61000/callback';
    assert.equal(redirectOf(await w.authorize(good(local, { redirect_uri: other }))).pathname, '/oauth/consent');
    assert.equal((await stored()).find((entry) => entry['redirectUri'] === other)?.['redirectUri'], other, 'the code goes back to the port of this start');
    const stateless = await w.authorize(good(local, { redirect_uri: LOOPBACK, state: '' }));
    assert.equal(redirectOf(stateless).pathname, '/oauth/consent');
  });

  it('never redirects an error before the client and the redirect URI are known good: 400 with the error in the body and no Location', async () => {
    const client = await w.newClient();
    const local = await w.newClient({ redirect_uris: [LOOPBACK] });
    const before = (await stored()).length;
    const cases: Array<[string, Record<string, string | string[] | undefined>]> = [
      ['no client_id', good(client, { client_id: undefined })],
      ['empty client_id', good(client, { client_id: '' })],
      ['unknown client', good(client, { client_id: 'unknown-client-id' })],
      ['client_id too long', good(client, { client_id: 'x'.repeat(300) })],
      ['no redirect_uri', good(client, { redirect_uri: undefined })],
      ['redirect_uri too long', good(client, { redirect_uri: `${CLAUDE_CALLBACK}?${'a'.repeat(2100)}` })],
      ['other redirect_uri of Claude', good(client, { redirect_uri: 'https://claude.com/api/mcp/auth_callback' })],
      ['trailing slash', good(client, { redirect_uri: `${CLAUDE_CALLBACK}/` })],
      ['uppercase', good(client, { redirect_uri: CLAUDE_CALLBACK.toUpperCase() })],
      ['query added', good(client, { redirect_uri: `${CLAUDE_CALLBACK}?next=https://evil.example.test` })],
      ['fragment', good(client, { redirect_uri: `${CLAUDE_CALLBACK}#x` })],
      ['userinfo', good(client, { redirect_uri: CLAUDE_CALLBACK.replace('https://', 'https://evil.example.test@') })],
      ['another host', good(client, { redirect_uri: 'https://evil.example.test/api/mcp/auth_callback' })],
      ['loopback for an https client', good(client, { redirect_uri: LOOPBACK })],
      ['https for a loopback client', good(local, { redirect_uri: CLAUDE_CALLBACK })],
      ['loopback other host', good(local, { redirect_uri: 'http://localhost:53682/callback' })],
      ['loopback other path', good(local, { redirect_uri: 'http://127.0.0.1:53682/other' })],
      ['loopback with a query', good(local, { redirect_uri: `${LOOPBACK}?x=1` })],
      ['loopback look-alike host', good(local, { redirect_uri: 'http://127.0.0.1.nip.io:53682/callback' })],
      ['loopback without a port', good(local, { redirect_uri: 'http://127.0.0.1/callback' })],
      ['client_id given twice', good(client, { client_id: [client.clientId, client.clientId] })],
      ['redirect_uri given twice', good(client, { redirect_uri: [CLAUDE_CALLBACK, CLAUDE_CALLBACK] })],
      ['response_type given twice', good(client, { response_type: ['code', 'code'] })],
      ['state given twice', good(client, { state: ['a', 'b'] })],
      ['an unknown parameter given twice', good(client, { x: ['1', '2'] })],
    ];
    for (const [label, params] of cases) {
      const reply = await w.authorize(params);
      assert.equal(reply.status, 400, label);
      assert.equal(reply.headers.get('location'), null, label);
      assert.equal(reply.json.error, 'invalid_request', label);
      assert.equal(reply.text.includes('evil.example.test'), false, label);
    }
    assert.equal((await stored()).length, before, 'nothing was stored');
  });

  it('redirects the other errors to the registered URI with error, state and iss (RFC 9207), and stores nothing', async () => {
    const client = await w.newClient();
    const local = await w.newClient({ redirect_uris: [LOOPBACK] });
    const before = (await stored()).length;
    const cases: Array<[string, Record<string, string | string[] | undefined>, string]> = [
      ['no response_type', good(client, { response_type: undefined }), 'unsupported_response_type'],
      ['token', good(client, { response_type: 'token' }), 'unsupported_response_type'],
      ['code token', good(client, { response_type: 'code token' }), 'unsupported_response_type'],
      ['no method', good(client, { code_challenge_method: undefined }), 'invalid_request'],
      ['plain', good(client, { code_challenge_method: 'plain' }), 'invalid_request'],
      ['lower case', good(client, { code_challenge_method: 's256' }), 'invalid_request'],
      ['no challenge', good(client, { code_challenge: undefined }), 'invalid_request'],
      ['short challenge', good(client, { code_challenge: challenge.slice(1) }), 'invalid_request'],
      ['long challenge', good(client, { code_challenge: `${challenge}A` }), 'invalid_request'],
      ['challenge with padding', good(client, { code_challenge: `${challenge.slice(0, 42)}=` }), 'invalid_request'],
      ['challenge with a bad character', good(client, { code_challenge: `${challenge.slice(0, 42)}+` }), 'invalid_request'],
      ['other scope', good(client, { scope: 'admin' }), 'invalid_scope'],
      ['scope and more', good(client, { scope: 'mcp:stats admin' }), 'invalid_scope'],
      ['empty scope', good(client, { scope: '' }), 'invalid_scope'],
      ['other resource', good(client, { resource: 'https://api.example.test/api/v1' }), 'invalid_target'],
      ['resource with a slash', good(client, { resource: `${w.resource}/` }), 'invalid_target'],
      ['empty resource', good(client, { resource: '' }), 'invalid_target'],
      ['request object', good(client, { request: 'eyJhbGciOiJub25lIn0.e30.' }), 'request_not_supported'],
      ['request_uri', good(client, { request_uri: 'https://evil.example.test/r' }), 'request_uri_not_supported'],
    ];
    for (const [label, params, error] of cases) {
      errorRedirect(await w.authorize(params), error, 'abc');
      assert.ok(label);
    }
    errorRedirect(await w.authorize(good(client, { response_type: 'token', state: undefined })), 'unsupported_response_type', null);
    errorRedirect(await w.authorize(good(local, { response_type: 'token', redirect_uri: 'http://127.0.0.1:60000/callback' })), 'unsupported_response_type', 'abc', 'http://127.0.0.1:60000/callback');
    assert.equal((await stored()).length, before, 'nothing was stored');
  });

  it('refuses a state that is too long or not printable ASCII with an error that does not echo it', async () => {
    const client = await w.newClient();
    for (const state of ['x'.repeat(513), 'café', 'line\nbreak', 'tab\tbed', '\u0000', 'emoji\u{1F600}']) {
      errorRedirect(await w.authorize(good(client, { state })), 'invalid_request', null);
    }
    const edge = await w.authorize(good(client, { state: ' ~'.repeat(256) }));
    assert.equal(redirectOf(edge).pathname, '/oauth/consent');
    const odd = await w.authorize(good(client, { state: 'a b&c=d%e' }));
    assert.equal(redirectOf(odd).pathname, '/oauth/consent');
  });

  it('is GET only, with no OPTIONS and no CORS, and counts the requests per address', async () => {
    const before = (await stored()).length;
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']) {
      const reply = await w.raw(method, `/oauth/authorize?${new URLSearchParams(good(await w.newClient()) as Record<string, string>).toString()}`, { headers: { origin: BACKOFFICE } });
      assert.equal(reply.status, 405, method);
      assert.equal(reply.headers.get('allow'), 'GET');
      assert.equal(reply.headers.get('access-control-allow-origin'), null);
    }
    assert.equal((await stored()).length, before, 'no method but GET stores a request');
    const limited = await startOAuthWorld();
    try {
      const client = await limited.newClient();
      const params = { response_type: 'code', client_id: client.clientId, redirect_uri: CLAUDE_CALLBACK, code_challenge: challenge, code_challenge_method: 'S256' };
      let status = 0;
      let count = 0;
      for (; count < 65 && status !== 429; count += 1) {
        status = (await limited.authorize(params)).status;
      }
      assert.equal(count, 61);
      assert.equal(status, 429);
    } finally {
      await limited.close();
    }
  });
});

describe('a body that declares nothing', () => {
  it('is 415 without a media type, and a chunked one with no declared length is read within the limit all the same', async () => {
    const send = (path: string, headers: Record<string, string>, chunks: string[]) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const url = new URL(`${w.world.office.app.baseUrl}${path}`);
        const req = request({ host: url.hostname, port: url.port, path, method: 'POST', headers }, (res) => {
          let text = '';
          res.on('data', (chunk: Buffer) => void (text += chunk.toString()));
          res.on('end', () => resolve({ status: res.statusCode!, text }));
        });
        req.on('error', reject);
        for (const chunk of chunks) {
          req.write(chunk);
        }
        req.end();
      });
    assert.equal((await send('/oauth/token', {}, [])).status, 415);
    assert.equal((await send('/oauth/register', {}, [])).status, 415);
    const chunked = await send('/oauth/token', { 'content-type': 'application/x-www-form-urlencoded', 'transfer-encoding': 'chunked' }, ['grant_type=password&', 'client_id=x']);
    assert.equal(chunked.status, 400);
    assert.equal(JSON.parse(chunked.text).error, 'unsupported_grant_type');
  });
});

describe('the other endpoints of /oauth', () => {
  it('answer 404 to anything else under /oauth, in the envelope of the API', async () => {
    for (const path of ['/oauth', '/oauth/', '/oauth/consent', '/oauth/introspect', '/oauth/jwks', '/oauth/token/extra']) {
      const reply = await w.raw('GET', path);
      assert.equal(reply.status, 404, path);
      assert.equal(reply.json.error.code, 'NOT_FOUND');
    }
    for (const path of ['/oauth/token', '/oauth/revoke']) {
      for (const method of ['GET', 'PUT', 'OPTIONS']) {
        const reply = await w.raw(method, path, { headers: { origin: BACKOFFICE } });
        assert.equal(reply.status, 405, `${method} ${path}`);
        assert.equal(reply.headers.get('allow'), 'POST');
        assert.equal(reply.headers.get('access-control-allow-origin'), null);
      }
    }
  });
});

describe('with the switch "Accesso MCP" off', () => {
  it('registers nothing (503), and answers a valid authorization with access_denied and the issuer, storing nothing; a request that is not valid is refused as ever', async () => {
    const off = await startOAuthWorld({}, false);
    try {
      const client = await off.newClient().catch(() => null);
      assert.equal(client, null, 'a registration is refused while the switch is off');
      const refused = await off.register();
      assert.equal(refused.status, 503);
      assert.equal(refused.json.error, 'temporarily_unavailable');
      assert.equal(refused.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await off.ctx.databases.common().collection('mcpOAuthClients').find().toArray(), []);
      assert.equal(off.entries('mcp.oauthClientRegistered').length, 0);
      await off.setPolicy('enabled');
      const registered = await off.newClient();
      await off.setPolicy('disabled');
      const params = { response_type: 'code', client_id: registered.clientId, redirect_uri: CLAUDE_CALLBACK, state: 'abc', code_challenge: pkce().challenge, code_challenge_method: 'S256' };
      const denied = await off.authorize(params);
      assert.equal(denied.status, 302);
      const url = new URL(denied.headers.get('location')!);
      assert.deepEqual([url.origin + url.pathname, url.searchParams.get('error'), url.searchParams.get('state'), url.searchParams.get('iss')], [new URL(CLAUDE_CALLBACK).origin + new URL(CLAUDE_CALLBACK).pathname, 'access_denied', 'abc', off.issuer]);
      assert.deepEqual(await off.ctx.databases.common().collection('mcpOAuthRequests').find().toArray(), []);
      for (const bad of [{ ...params, client_id: 'unknown-client-id' }, { ...params, redirect_uri: `${CLAUDE_CALLBACK}/` }]) {
        assert.equal((await off.authorize(bad)).status, 400);
      }
    } finally {
      await off.close();
    }
  });
});
