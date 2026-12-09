import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { SECRET_PREFIXES, generateSecret, parseSecret } from '../../src/shared/security/secrets.ts';
import { createLogger, redact } from '../../src/shared/logging/logger.ts';
import { accessLog } from '../../src/shared/http/access-log.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { OAuthError } from '../../src/modules/mcp-oauth/oauth.errors.ts';
import { cleanClientName, formParameters, s256 } from '../../src/modules/mcp-oauth/oauth.http.ts';
import { describeRedirect, isAllowedRedirect, isRegisteredRedirect, parseLoopback } from '../../src/modules/mcp-oauth/oauth.redirects.ts';
import { authorizationServerMetadata, discoveryPathsOf, protectedResourceMetadata } from '../../src/modules/mcp-oauth/oauth.discovery.ts';
import { oauthUrlsOf } from '../../src/modules/mcp-oauth/oauth.urls.ts';
import { createMcpCredentialsRevoker } from '../../src/modules/mcp-oauth/mcp-credentials.ts';
import { mcpChallenge } from '../../src/modules/mcp/mcp.authenticate.ts';
import { consentBody } from '../../src/modules/mcp-oauth/oauth-consent.schemas.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { memoryLogger, testConfig } from '../helpers/app.ts';
import { MCP_OAUTH_SCOPE } from '../../src/modules/mcp-oauth/oauth.constants.ts';

const POLICY = { redirectUris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'], loopback: true, loopbackPaths: ['/callback', '/oauth/cb'] };

describe('the secrets of the OAuth server', () => {
  it('have their own prefixes with 43 characters of body, which no other prefix accepts', () => {
    for (const prefix of ['fc_moa_', 'fc_mor_', 'fc_mac_', 'fc_mrq_'] as const) {
      const secret = generateSecret(prefix);
      assert.match(secret, new RegExp(`^${prefix}[A-Za-z0-9_-]{43}$`));
      assert.equal(parseSecret(secret, prefix), secret);
      assert.ok(SECRET_PREFIXES.includes(prefix));
      for (const other of SECRET_PREFIXES.filter((candidate) => candidate !== prefix)) {
        assert.equal(parseSecret(secret, other), null);
      }
    }
  });

  it('are redacted wherever they appear in a log line, with the verifier and the authorization code under their names', () => {
    const { logger, lines } = memoryLogger();
    const tokens = ['fc_moa_', 'fc_mor_', 'fc_mac_', 'fc_mrq_'].map((prefix) => `${prefix}${'A'.repeat(43)}`);
    logger.info(`text ${tokens[0]!}`, { access_token: tokens[0], refresh_token: tokens[1], note: tokens[2], code_verifier: 'v'.repeat(43), authorizationCode: 'x', nested: { value: tokens[1] }, list: [tokens[2]], password: 'p' });
    const line = lines[0]!;
    for (const secret of [...tokens, 'v'.repeat(43)]) {
      assert.equal(line.includes(secret), false);
    }
    // A field named `code` is not hidden by its name (it is also a product code and an error code), but the value of an authorization code is, wherever it is.
    assert.deepEqual({ ...(redact({ code_verifier: 'x', codeVerifier: 'y', authorization_code: 'z', code: 'kept', other: tokens[2] }) as object) }, { code_verifier: '[REDACTED]', codeVerifier: '[REDACTED]', authorization_code: '[REDACTED]', code: 'kept', other: '[REDACTED]' });
    assert.equal((redact({ code: tokens[2] }) as { code: string }).code, '[REDACTED]');
    createLogger({ write: () => undefined }).info('ok');
  });

  it('are never in the access log: the path of the consent of a request is masked, whatever follows it', () => {
    const { logger, events } = memoryLogger();
    const handler = accessLog(logger);
    for (const target of ['/v1/oauth/consent/abc123', '/v1/oauth/consent/abc/def?x=1', '/v1/oauth/consent/']) {
      const handlers: Record<string, () => void> = {};
      const res = { locals: {}, statusCode: 200, writableFinished: true, on: (event: string, callback: () => void) => void (handlers[event] = callback) };
      handler({ originalUrl: target, method: 'GET', ip: '1.2.3.4' } as never, res as never, () => undefined);
      handlers['finish']!();
    }
    assert.deepEqual(events.map((event) => event['path']), ['/v1/oauth/consent/:request', '/v1/oauth/consent/:request', '/v1/oauth/consent/:request']);
  });
});

describe('the redirect URIs', () => {
  it('read a loopback URI only in the exact shape of RFC 8252: http, one of the three hosts, a port, a path, nothing else', () => {
    assert.deepEqual(parseLoopback('http://127.0.0.1:53682/callback'), { host: '127.0.0.1', port: 53682, path: '/callback' });
    assert.deepEqual(parseLoopback('http://localhost:1/callback'), { host: 'localhost', port: 1, path: '/callback' });
    assert.deepEqual(parseLoopback('http://[::1]:65535/oauth/cb'), { host: '[::1]', port: 65535, path: '/oauth/cb' });
    for (const bad of [
      'https://127.0.0.1:1/callback',
      'HTTP://127.0.0.1:1/callback',
      'http://LOCALHOST:1/callback',
      'http://localhost.evil.com:1/callback',
      'http://127.0.0.1.nip.io:1/callback',
      'http://user@127.0.0.1:1/callback',
      'http://localhost:1@evil.com/callback',
      'http://localhost/callback',
      'http://localhost:0/callback',
      'http://localhost:00080/callback',
      'http://localhost:65536/callback',
      'http://localhost:123456/callback',
      'http://localhost:1/callback?x=1',
      'http://localhost:1/callback#x',
      'http://localhost:1',
      'http://localhost:1/call back',
      'http://127.0.0.2:1/callback',
      'http://0.0.0.0:1/callback',
      'http://[::2]:1/callback',
      `http://localhost:1/${'a'.repeat(2100)}`,
      '',
    ]) {
      assert.equal(parseLoopback(bad), null, bad);
    }
  });

  it('are allowed only when they are one of the HTTPS ones as a whole string, or a loopback one on an allowed path (and the loopback is on)', () => {
    for (const good of POLICY.redirectUris) {
      assert.equal(isAllowedRedirect(good, POLICY), true);
    }
    for (const good of ['http://127.0.0.1:5000/callback', 'http://localhost:5000/oauth/cb', 'http://[::1]:5000/callback']) {
      assert.equal(isAllowedRedirect(good, POLICY), true, good);
    }
    for (const bad of ['https://claude.ai/api/mcp/auth_callback/', 'https://CLAUDE.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback#frag', 'https://user@claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?x=1', 'https://evil.test/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback', 'http://localhost:5000/other', 'http://localhost:5000/callback/', 'http://[::1]:5000/other', 'myapp://callback', 'javascript:alert(1)', '']) {
      assert.equal(isAllowedRedirect(bad, POLICY), false, bad);
    }
    assert.equal(isAllowedRedirect('http://127.0.0.1:5000/callback', { ...POLICY, loopback: false }), false);
    assert.equal(isAllowedRedirect(POLICY.redirectUris[0]!, { ...POLICY, loopback: false }), true);
  });

  it('are the registered ones when equal as strings, or a loopback one with the same host and path on another port; never otherwise, nor when the configuration no longer allows them', () => {
    const registered = ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:7000/callback'];
    assert.equal(isRegisteredRedirect(registered, 'https://claude.ai/api/mcp/auth_callback', POLICY), true);
    assert.equal(isRegisteredRedirect(registered, 'http://127.0.0.1:7000/callback', POLICY), true);
    assert.equal(isRegisteredRedirect(registered, 'http://127.0.0.1:12345/callback', POLICY), true, 'the port is the one of the program at this start');
    for (const bad of ['http://localhost:7000/callback', 'http://[::1]:7000/callback', 'http://127.0.0.1:7000/oauth/cb', 'https://claude.com/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback/', 'http://127.0.0.1:7000/callback?x=1', 'http://127.0.0.1.nip.io:7000/callback']) {
      assert.equal(isRegisteredRedirect(registered, bad, POLICY), false, bad);
    }
    assert.equal(isRegisteredRedirect(registered, 'http://127.0.0.1:7000/callback', { ...POLICY, loopback: false }), false);
    assert.equal(isRegisteredRedirect(registered, 'http://127.0.0.1:7000/callback', { ...POLICY, loopbackPaths: ['/other'] }), false);
    assert.equal(isRegisteredRedirect(registered, 'https://claude.ai/api/mcp/auth_callback', { ...POLICY, redirectUris: [] }), false);
    assert.equal(isRegisteredRedirect([], 'http://127.0.0.1:5000/callback', POLICY), false);
  });

  it('are described by the kind (a site, or a program of this computer) and the host', () => {
    assert.deepEqual(describeRedirect('https://claude.ai/api/mcp/auth_callback'), { kind: 'web', host: 'claude.ai' });
    assert.deepEqual(describeRedirect('http://127.0.0.1:5000/callback'), { kind: 'local', host: '127.0.0.1' });
    assert.deepEqual(describeRedirect('http://[::1]:5000/callback'), { kind: 'local', host: '[::1]' });
  });
});

describe('the text the clients declare', () => {
  it('is cleaned: hidden and bidirectional characters, runs of spaces, length and surrogate pairs; a name left empty or not a string gets the default', () => {
    assert.equal(cleanClientName('  Claude ‮ Code\u0000\n\tdesktop  '), 'Claude Code desktop');
    assert.equal(cleanClientName('a​b'), 'a b');
    assert.equal(cleanClientName('é'), 'é');
    assert.equal(cleanClientName('x'.repeat(500)).length, 100);
    const cut = cleanClientName(`${'x'.repeat(99)}\u{1F600}`);
    assert.equal(cut, 'x'.repeat(99), 'a pair cut in the middle loses its first half');
    assert.equal(cleanClientName(`${'x'.repeat(98)}\u{1F600}`), `${'x'.repeat(98)}\u{1F600}`);
    assert.equal(cleanClientName('\ud800broken'), '�broken');
    for (const empty of ['', '   ', '‮​', undefined, null, 5, {}, ['x']]) {
      assert.equal(cleanClientName(empty), 'Unnamed application');
    }
  });

  it('is the S256 of RFC 7636 for the challenge (known vector)', () => {
    assert.equal(s256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    assert.equal(s256('a'), createHash('sha256').update('a').digest('base64url'));
  });

  it('reads a form as single strings and refuses everything else', () => {
    assert.deepEqual({ ...formParameters({ body: { a: '1', b: '' } } as never) }, { a: '1', b: '' });
    assert.equal(Object.getPrototypeOf(formParameters({ body: {} } as never)), null);
    for (const body of [undefined, null, 'text', { a: ['1', '2'] }, { a: { b: '1' } }, { a: 1 }]) {
      assert.throws(() => formParameters({ body } as never), (error: unknown) => error instanceof OAuthError && error.oauthCode === 'invalid_request' && error.status === 400);
    }
  });
});

describe('the errors of RFC 6749', () => {
  it('carry their status: 401 for the client, 429 for a limit, 400 for the rest', () => {
    const status = (code: ConstructorParameters<typeof OAuthError>[0]) => new OAuthError(code, 'x').status;
    assert.deepEqual(['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type', 'unsupported_response_type', 'invalid_scope', 'invalid_target', 'access_denied', 'request_not_supported', 'request_uri_not_supported', 'invalid_redirect_uri', 'invalid_client_metadata', 'temporarily_unavailable'].map((code) => status(code as never)), [400, 401, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 429]);
  });
});

describe('the URLs and the discovery documents', () => {
  it('derive from the public base URL alone, with the issuer character by character the base', () => {
    const plain = oauthUrlsOf('https://api.example.test');
    assert.deepEqual([plain.issuer, plain.resource, plain.authorizationEndpoint, plain.tokenEndpoint, plain.registrationEndpoint, plain.revocationEndpoint, plain.resourceMetadata, plain.basePath], [
      'https://api.example.test',
      'https://api.example.test/mcp',
      'https://api.example.test/oauth/authorize',
      'https://api.example.test/oauth/token',
      'https://api.example.test/oauth/register',
      'https://api.example.test/oauth/revoke',
      'https://api.example.test/.well-known/oauth-protected-resource/mcp',
      '',
    ]);
    assert.equal(oauthUrlsOf('https://api.example.test/api').basePath, '/api');
    assert.equal(oauthUrlsOf('https://api.example.test/api/v2').issuer, 'https://api.example.test/api/v2');
  });

  it('say what RFC 9728 and RFC 8414 ask, and no more', () => {
    const urls = oauthUrlsOf('https://api.example.test/api');
    assert.deepEqual(protectedResourceMetadata(urls), { resource: 'https://api.example.test/api/mcp', authorization_servers: ['https://api.example.test/api'], scopes_supported: [MCP_OAUTH_SCOPE, 'mcp:customer-trends'], bearer_methods_supported: ['header'] });
    const server = authorizationServerMetadata(urls);
    assert.deepEqual(server, {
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
    });
    assert.equal('client_id_metadata_document_supported' in server, false);
  });

  it('are served at the exact paths, and with the path of the base URL inserted when it has one', () => {
    assert.deepEqual(discoveryPathsOf(oauthUrlsOf('https://api.example.test')), { resource: ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], server: ['/.well-known/oauth-authorization-server'] });
    assert.deepEqual(discoveryPathsOf(oauthUrlsOf('https://api.example.test/api')), {
      resource: ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/api/mcp'],
      server: ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/api'],
    });
  });

  it('give the challenge of /mcp: the fixed one without the OAuth server, with the metadata of the resource with it', () => {
    assert.equal(mcpChallenge(undefined), 'Bearer error="invalid_token"');
    assert.equal(mcpChallenge(undefined, false), 'Bearer error="invalid_token"');
    assert.equal(mcpChallenge('https://x.test/m'), 'Bearer error="invalid_token", resource_metadata="https://x.test/m"');
    assert.equal(mcpChallenge('https://x.test/m', false), 'Bearer resource_metadata="https://x.test/m"');
  });
});

describe('the body of a consent decision', () => {
  const check = (value: unknown) => validate(consentBody, value, '(body)');
  it('takes an approval with a password, and a refusal without one', () => {
    assert.deepEqual(check({ decision: 'approve', password: 'secret' }), { decision: 'approve', password: 'secret' });
    assert.deepEqual(check({ decision: 'deny' }), { decision: 'deny' });
    assert.deepEqual(check({ decision: 'deny', password: 'ignored' }), { decision: 'deny', password: 'ignored' });
  });

  it('refuses an approval without a password, another decision, an empty password and anything else', () => {
    for (const bad of [{ decision: 'approve' }, { decision: 'maybe', password: 'x' }, { decision: 'approve', password: '' }, { decision: 'approve', password: 'x', extra: 1 }, {}, [], 'approve']) {
      assert.throws(() => check(bad), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
    }
    assert.throws(() => check({ decision: 'approve' }), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'password', issue: 'required' }]));
  });
});

describe('the rules of the OAuth server', () => {
  const rules = createRateLimitRules(testConfig());
  const req = (body: unknown, ip = '203.0.113.7') => ({ body, ip }) as never;
  it('count a registration by address and for the whole platform, an authorization by address, a token or revocation request by its client_id', () => {
    assert.deepEqual([rules.oauthRegisterPerIp.bucket, rules.oauthRegisterPerIp.limit, rules.oauthRegisterPerIp.windowSeconds, rules.oauthRegisterPerIp.key(req(undefined), {} as never)], ['oauth-register:ip', 300, 3600, '203.0.113.7']);
    assert.deepEqual([rules.oauthRegisterGlobalDaily.bucket, rules.oauthRegisterGlobalDaily.limit, rules.oauthRegisterGlobalDaily.windowSeconds, rules.oauthRegisterGlobalDaily.key(req(undefined), {} as never)], ['oauth-register-day:all', 5000, 86_400, 'all']);
    assert.deepEqual([rules.oauthAuthorizePerIp.bucket, rules.oauthAuthorizePerIp.limit], ['oauth-authorize:ip', 60]);
    for (const rule of [rules.oauthTokenPerClient, rules.oauthRevokePerClient]) {
      assert.equal(rule.needsBody, true);
      assert.equal(rule.key(req({ client_id: 'abc' }), {} as never), 'abc');
      for (const body of [undefined, {}, { client_id: '' }, { client_id: ['a', 'b'] }, { client_id: 'x'.repeat(201) }]) {
        assert.equal(rule.key(req(body), {} as never), null);
      }
    }
    assert.notEqual(rules.oauthTokenPerClient.bucket, rules.oauthRevokePerClient.bucket);
    assert.deepEqual([rules.oauthFailurePerIp.bucket, rules.oauthFailurePerIp.limit, rules.oauthFailurePerIp.key(req(undefined), {} as never)], ['auth-fail:oauth:ip', testConfig().rateLimitUnauthenticatedPerIp, '203.0.113.7']);
    assert.notEqual(rules.oauthFailurePerIp.bucket, rules.mcpUnauthenticatedPerIp.bucket);
    const user = new ObjectId();
    assert.deepEqual([rules.oauthConsentPerUser.bucket, rules.oauthConsentPerUser.limit, rules.oauthConsentPerUser.windowSeconds, rules.oauthConsentPerUser.key(req(undefined), { locals: { auth: { userId: user } } } as never)], ['oauth-consent:user', 20, 3600, user.toHexString()]);
  });
});

describe('the one revoker of the MCP credentials', () => {
  it('adds up what the tokens and the grants revoke or delete, in the same transaction, and passes the session on', async () => {
    const calls: string[] = [];
    const part = (name: string, count: number) => ({
      revokeAllOfUser: async (_user: ObjectId, reason: string, _now: Date, session?: unknown) => (calls.push(`${name}.revokeAllOfUser:${reason}:${String(session)}`), count),
      revokeAllOfUsers: async (_users: readonly ObjectId[], reason: string, _now: Date, session: unknown) => (calls.push(`${name}.revokeAllOfUsers:${reason}:${String(session)}`), count),
      deleteAllOfUser: async (_user: ObjectId, session?: unknown) => (calls.push(`${name}.deleteAllOfUser:${String(session)}`), count),
    });
    const revoker = createMcpCredentialsRevoker(part('tokens', 2) as never, part('grants', 3) as never);
    const id = new ObjectId();
    assert.equal(await revoker.revokeAllOfUser(id, 'logoutAll', new Date(), 's1' as never), 5);
    assert.equal(await revoker.revokeAllOfUsers([id], 'groupTrashed', new Date(), 's2' as never), 5);
    assert.equal(await revoker.deleteAllOfUser(id, 's3' as never), 5);
    assert.equal(await revoker.deleteAllOfUser(id), 5);
    assert.deepEqual(calls, ['tokens.revokeAllOfUser:logoutAll:s1', 'grants.revokeAllOfUser:logoutAll:s1', 'tokens.revokeAllOfUsers:groupTrashed:s2', 'grants.revokeAllOfUsers:groupTrashed:s2', 'tokens.deleteAllOfUser:s3', 'grants.deleteAllOfUser:s3', 'tokens.deleteAllOfUser:undefined', 'grants.deleteAllOfUser:undefined']);
  });
});
