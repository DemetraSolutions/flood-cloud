import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { newBrowserKey, signProof } from '../helpers/dpop.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { newIntegratorKey, requestToken, signAssertion, startPartnerWorld, TEST_TOKEN_URL } from '../helpers/partner.ts';
import type { PartnerWorld, RegisteredIntegrator } from '../helpers/partner.ts';

let ctx: TestDatabases;
let world: PartnerWorld;
let integrator: RegisteredIntegrator;
const psa = () => world.office.cluster.psa;
const call = (...args: Parameters<PartnerWorld['as']['call']>) => world.as.call(...args);
const nowSeconds = () => Math.floor(world.office.clock.now() / 1000);
const tokens = () => ctx.databases.common().collection('integratorTokens');
const jtis = () => ctx.databases.common().collection('integratorAssertionJtis');
const invalidClient = (result: { response: Response; body: Record<string, unknown> }) => {
  assert.equal(result.response.status, 401);
  assert.deepEqual(result.body, { error: 'invalid_client', error_description: 'Client authentication failed' });
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPartnerWorld(ctx);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await ctx.databases.common().collection('integrators').deleteMany({});
  await tokens().deleteMany({});
  await jtis().deleteMany({});
  integrator = await world.register();
  world.office.activity.entries.length = 0;
});

describe('POST /partner/v1/oauth/token', () => {
  it('records integrator.assertionRejected once per hour for a bad signature or claims of a known key, and nothing for the rest', async () => {
    const now = nowSeconds();
    const events = () => world.office.activity.entries.filter((entry) => entry.action === 'integrator.assertionRejected');
    await requestToken(world.office, integrator, { assertionOptions: { kid: 'AAAAAAAAAAAAAAAA' } });
    await requestToken(world.office, integrator, { assertionOptions: { integratorId: new ObjectId().toHexString(), sub: undefined } });
    await requestToken(world.office, integrator, { assertion: 'not.a.jwt' });
    assert.equal(events().length, 0, 'unknown key, unknown integrator and bad format are not recorded');
    invalidClient(await requestToken(world.office, integrator, { assertionOptions: { signWith: newIntegratorKey() } }));
    invalidClient(await requestToken(world.office, integrator, { assertionOptions: { exp: now - 1 } }));
    invalidClient(await requestToken(world.office, integrator, { assertionOptions: { signWith: newIntegratorKey() } }));
    assert.equal(events().length, 1);
    const [event] = events();
    assert.equal(event?.category, 'security');
    assert.equal(event?.resource?.id, integrator.id);
    assert.deepEqual(event?.metadata, { kid: integrator.kid, reason: 'signature' });
    assert.equal(JSON.stringify(event).includes('client_assertion'), false);
  });

  it('does not count the 429 of the token budget as a failed guess of the address', async () => {
    const limited = await openTestDatabases();
    const strict = await startPartnerWorld(limited, { env: { RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR: '1', RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP: '2' } });
    try {
      const made = await strict.register();
      assert.equal((await requestToken(strict.office, made)).response.status, 200);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const over = await requestToken(strict.office, made);
        assert.equal(over.response.status, 429, `attempt ${String(attempt)}`);
      }
    } finally {
      await strict.office.close();
      await limited.cleanup();
    }
  });

  it('issues a DPoP-bound token for five minutes, stores only its hash and answers no-store', async () => {
    const result = await requestToken(world.office, integrator);
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get('cache-control'), 'no-store');
    assert.equal(result.response.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(Object.keys(result.body).sort(), ['access_token', 'expires_in', 'token_type']);
    assert.equal(result.body['token_type'], 'DPoP');
    assert.equal(result.body['expires_in'], 300);
    const token = result.accessToken!;
    assert.match(token, /^fc_iat_[A-Za-z0-9_-]{43}$/);
    const stored = await tokens().find({}).toArray();
    assert.equal(stored.length, 1);
    assert.equal(stored[0]!._id as unknown as string, createHash('sha256').update(token, 'utf8').digest('hex'));
    assert.equal(stored[0]!['jkt'], result.dpopKey.jkt);
    assert.equal(stored[0]!['kid'], integrator.kid);
    assert.equal(stored[0]!['expiresAt'].getTime() - world.office.clock.now(), 300_000);
    assert.equal(JSON.stringify(world.office.logEvents).includes(token), false);
  });

  it('refuses the replay of an assertion: single use', async () => {
    const assertion = signAssertion(integrator.key, { kid: integrator.kid, integratorId: integrator.id, now: nowSeconds() });
    assert.equal((await requestToken(world.office, integrator, { assertion })).response.status, 200);
    invalidClient(await requestToken(world.office, integrator, { assertion }));
    assert.equal(await tokens().countDocuments(), 1);
  });

  it('answers the same invalid_client for every failure of the credential', async () => {
    const now = nowSeconds();
    const other = newIntegratorKey();
    const options = (extra: Record<string, unknown>) => ({ assertionOptions: extra });
    const failures: Array<[string, Parameters<typeof requestToken>[2]]> = [
      ['wrong signature', options({ signWith: other })],
      ['alg none', options({ alg: 'none' })],
      ['alg RS256', options({ alg: 'RS256' })],
      ['unknown kid', options({ kid: 'AAAAAAAAAAAAAAAA' })],
      ['jku', options({ header: { jku: 'https://evil.example.test/jwks' } })],
      ['x5u', options({ header: { x5u: 'https://evil.example.test/x5' } })],
      ['embedded jwk', options({ header: { jwk: other.jwk } })],
      ['x5c', options({ header: { x5c: ['AAAA'] } })],
      ['crit', options({ header: { crit: ['exp'] } })],
      ['wrong typ', options({ header: { typ: 'at+jwt' } })],
      ['wrong aud', options({ aud: 'https://api.example.test/api/partner/v1/oauth/token/' })],
      ['aud array', options({ aud: [TEST_TOKEN_URL] })],
      ['sub differs', options({ sub: new ObjectId().toHexString() })],
      ['iss unknown', options({ integratorId: new ObjectId().toHexString(), sub: undefined })],
      ['iss not an id', options({ integratorId: 'x', sub: 'x' })],
      ['expired', options({ exp: now - 1 })],
      ['too long', options({ exp: now + 61 })],
      ['exp not an integer', options({ exp: 'soon' })],
      ['iat in the future', options({ iat: now + 120 })],
      ['iat missing type', options({ iat: 'now' })],
      ['jti missing', options({ jti: undefined, claims: { jti: undefined } })],
      ['jti too short', options({ jti: 'abc' })],
      ['extra claim', options({ claims: { scope: 'all' } })],
      ['extra header', options({ header: { foo: 'bar' } })],
      ['kid not a string', options({ header: { kid: 5 } })],
      ['non canonical segment', { assertion: (() => { const [h, p, sig] = signAssertion(integrator.key, { kid: integrator.kid, integratorId: integrator.id, now }).split('.'); return `${h}.${p}.${sig!.slice(0, -1)}B`; })() }],
      ['iat after exp', options({ iat: now + 20, exp: now + 10 })],
      ['iat too old', options({ iat: now - 200 })],
      ['garbage', { assertion: 'not.a.jwt' }],
      ['two segments', { assertion: 'abc.def' }],
      ['bad characters', { assertion: 'a b.c.d' }],
      ['too long assertion', { assertion: 'a'.repeat(3000) }],
      ['header not json', { assertion: `${Buffer.from('nope').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.${Buffer.alloc(64).toString('base64url')}` }],
      ['payload an array', { assertion: `${Buffer.from('{"alg":"ES256","kid":"AAAAAAAAAAAAAAAA"}').toString('base64url')}.${Buffer.from('[]').toString('base64url')}.${Buffer.alloc(64).toString('base64url')}` }],
      ['short signature', { assertion: `${Buffer.from('{"alg":"ES256","kid":"AAAAAAAAAAAAAAAA"}').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.${Buffer.alloc(10).toString('base64url')}` }],
      ['wrong assertion type', { params: { client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:saml2-bearer' } }],
      ['client_id of another', { params: { client_id: new ObjectId().toHexString() } }],
    ];
    for (const [name, extra] of failures) {
      const result = await requestToken(world.office, integrator, extra);
      assert.equal(result.response.status, 401, name);
      assert.deepEqual(result.body, { error: 'invalid_client', error_description: 'Client authentication failed' }, name);
    }
    assert.equal(await tokens().countDocuments(), 0);
    // The own client_id is accepted.
    assert.equal((await requestToken(world.office, integrator, { params: { client_id: integrator.id } })).response.status, 200);
  });

  it('rejects a key that is revoked, expired, or an integrator that is suspended or revoked, all as invalid_client', async () => {
    const expiring = await world.register({}, 1);
    await ctx.databases.common().collection('integrators').updateOne({ _id: new ObjectId(expiring.id) }, { $set: { 'keys.0.expiresAt': new Date(world.office.clock.now() - 1000) } });
    invalidClient(await requestToken(world.office, expiring));
    const live = await world.register();
    await call(psa(), 'DELETE', `/integrators/${live.id}/keys/${live.kid}`);
    invalidClient(await requestToken(world.office, live));
    const suspended = await world.register();
    await call(psa(), 'POST', `/integrators/${suspended.id}/suspend`, { password: TEST_PASSWORD });
    invalidClient(await requestToken(world.office, suspended));
    await call(psa(), 'POST', `/integrators/${suspended.id}/reactivate`, { password: TEST_PASSWORD });
    assert.equal((await requestToken(world.office, suspended)).response.status, 200);
    await call(psa(), 'POST', `/integrators/${suspended.id}/revoke`, { password: TEST_PASSWORD });
    invalidClient(await requestToken(world.office, suspended));
  });

  it('enforces the allowlist of the integrator', async () => {
    const closed = await world.register({ ipAllowlist: ['203.0.113.0/24'] });
    invalidClient(await requestToken(world.office, closed));
    const open = await world.register({ ipAllowlist: ['127.0.0.0/8', '::1/128'] });
    assert.equal((await requestToken(world.office, open)).response.status, 200);
  });

  it('validates the request: parameters, grant type and the DPoP proof', async () => {
    const parameter = async (extra: Parameters<typeof requestToken>[2]) => requestToken(world.office, integrator, extra);
    const missing = await parameter({ omit: ['client_assertion'] });
    assert.deepEqual([missing.response.status, missing.body['error']], [400, 'invalid_request']);
    assert.equal((await parameter({ omit: ['client_assertion_type'] })).body['error'], 'invalid_request');
    assert.equal((await parameter({ omit: ['grant_type'] })).body['error'], 'invalid_request');
    assert.equal((await parameter({ params: { scope: 'x' } })).body['error'], 'invalid_request');
    const grant = await parameter({ params: { grant_type: 'password' } });
    assert.deepEqual([grant.response.status, grant.body['error']], [400, 'unsupported_grant_type']);
    const noProof = await parameter({ dpop: null });
    assert.deepEqual([noProof.response.status, noProof.body['error']], [400, 'invalid_dpop_proof']);
    const bad = await parameter({ dpop: 'garbage' });
    assert.equal(bad.body['error'], 'invalid_dpop_proof');
    const key = newBrowserKey();
    const wrongUrl = await parameter({ dpop: signProof(key, { method: 'POST', path: '/partner/v1/oauth/token', iat: nowSeconds(), htu: 'https://api.example.test/api/partner/v1/other' }) });
    assert.equal(wrongUrl.body['error'], 'invalid_dpop_proof');
    const wrongMethod = await parameter({ dpop: signProof(key, { method: 'GET', path: '/partner/v1/oauth/token', iat: nowSeconds() }) });
    assert.equal(wrongMethod.body['error'], 'invalid_dpop_proof');
    const bound = await parameter({ dpop: signProof(key, { method: 'POST', path: '/partner/v1/oauth/token', iat: nowSeconds(), accessToken: 'fc_iat_x' }) });
    assert.equal(bound.body['error'], 'invalid_dpop_proof');
    assert.equal(await tokens().countDocuments(), 0);
    assert.equal(await jtis().countDocuments(), 0);
  });

  it('refuses a repeated parameter, the wrong media type and a body too large; other methods are 405', async () => {
    const url = `${world.office.app.baseUrl}/partner/v1/oauth/token`;
    const now = nowSeconds();
    const proof = () => signProof(newBrowserKey(), { method: 'POST', path: '/partner/v1/oauth/token', iat: now });
    const assertion = signAssertion(integrator.key, { kid: integrator.kid, integratorId: integrator.id, now });
    const post = (body: string, type = 'application/x-www-form-urlencoded') => fetch(url, { method: 'POST', headers: { 'content-type': type, dpop: proof() }, body });
    const repeated = await post(`grant_type=client_credentials&grant_type=client_credentials&client_assertion=${assertion}`);
    assert.equal(repeated.status, 400);
    assert.equal(((await repeated.json()) as { error: string }).error, 'invalid_request');
    const json = await post(JSON.stringify({ grant_type: 'client_credentials' }), 'application/json');
    assert.equal(json.status, 415);
    assert.equal(((await json.json()) as { error: string }).error, 'invalid_request');
    const large = await post(`client_assertion=${'a'.repeat(5000)}`);
    assert.equal(large.status, 413);
    const get = await fetch(url, { method: 'GET' });
    assert.equal(get.status, 405);
    assert.equal(get.headers.get('allow'), 'POST');
    assert.equal(get.headers.get('cache-control'), 'no-store');
    const options = await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://evil.example.test', 'access-control-request-method': 'POST' } });
    assert.equal(options.status, 405);
    assert.equal(options.headers.get('access-control-allow-origin'), null);
    const empty = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', dpop: proof() } });
    assert.equal(empty.status, 400);
  });

  it('answers 503 temporarily_unavailable while the partner API is switched off, and works again when it is on', async () => {
    const etag = ((await world.office.call('GET', '/settings/security-policy', (await world.as.tokenOf(psa())))).headers.get('etag')) as string;
    const off = await call(psa(), 'PUT', '/settings/security-policy', { partnerApi: 'disabled' }, { 'if-match': etag });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    const refused = await requestToken(world.office, integrator);
    assert.equal(refused.response.status, 503);
    assert.equal(refused.body['error'], 'temporarily_unavailable');
    assert.equal(await tokens().countDocuments(), 0);
    const etag2 = ((await world.office.call('GET', '/settings/security-policy', (await world.as.tokenOf(psa())))).headers.get('etag')) as string;
    assert.equal((await call(psa(), 'PUT', '/settings/security-policy', { partnerApi: 'enabled' }, { 'if-match': etag2 })).status, 200);
    assert.equal((await requestToken(world.office, integrator)).response.status, 200);
  });
});
