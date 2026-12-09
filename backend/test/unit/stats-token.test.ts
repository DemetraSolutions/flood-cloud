import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { createTokenVerifier, TokenRejectedError } from '../../../stats-service/src/auth/internal-token.ts';
import { createStatsTokenSigner, STATS_TOKEN_LIFETIME_SECONDS, STATS_TOKEN_MAX_PLACES } from '../../src/modules/stats/stats-token.ts';
import type { StatsTokenContext } from '../../src/modules/stats/stats-token.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const NOW = Date.parse('2026-11-30T10:00:00.000Z');
const ID = (n: number): string => n.toString(16).padStart(24, '0');
const context = (overrides: Partial<StatsTokenContext> = {}): StatsTokenContext => ({ groupId: ID(1), cluster: 'cluster0', actor: { kind: 'user', id: ID(2), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', ...overrides });
const signer = createStatsTokenSigner({ privateKey, keyId: 'key-1', now: () => NOW });
const decode = (segment: string): any => JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
const verifierAt = (now: number) => createTokenVerifier({ keys: new Map([['key-1', publicKey]]), clusters: new Set(['cluster0']), now: () => now });

describe('the internal token of the statistics service', () => {
  it('has the header, the claims and the binding to the request the service expects, and a valid Ed25519 signature', () => {
    const body = JSON.stringify({ from: '2026-11-01', to: '2026-11-30', queries: [] });
    const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body, context: context({ places: [ID(3), ID(4)], um: true, lang: 'it' }) });
    const [header, payload, signature] = token.split('.') as [string, string, string];
    assert.deepEqual(decode(header), { alg: 'EdDSA', typ: 'fc-stats+jwt', kid: 'key-1' });
    const claims = decode(payload);
    assert.deepEqual(Object.keys(claims).sort(), ['aud', 'ctx', 'exp', 'iat', 'iss', 'jti', 'req']);
    assert.equal(claims.iss, 'flood-cloud-backend');
    assert.equal(claims.aud, 'flood-cloud-stats-service');
    assert.equal(claims.iat, NOW / 1000);
    assert.equal(claims.exp - claims.iat, STATS_TOKEN_LIFETIME_SECONDS);
    assert.ok(claims.exp - claims.iat <= 60);
    assert.match(claims.jti, /^[A-Za-z0-9_-]{22,64}$/);
    assert.deepEqual(claims.req, { m: 'POST', p: '/internal/v1/query', h: createHash('sha256').update(body).digest('base64url') });
    assert.deepEqual(claims.ctx, { groupId: ID(1), cluster: 'cluster0', actor: { kind: 'user', id: ID(2), role: 'SA' }, places: [ID(3), ID(4)], um: true, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' });
    assert.equal(verify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')), true);
    assert.ok(token.length <= 49_152);
  });

  it('signs `userLabels` in every token (`full` or `userName`), and the real verifier reads it back', () => {
    for (const userLabels of ['full', 'userName'] as const) {
      const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context({ userLabels }) });
      assert.equal(decode(token.split('.')[1]!).ctx.userLabels, userLabels);
      const accepted = verifierAt(NOW).verify({ method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from('{}'), authorization: `Bearer ${token}` });
      assert.equal(accepted.userLabels, userLabels);
    }
  });

  it('signs `customerData` in every token (`full` or `aggregate`), the real verifier reads it back, and `aggregate` with the full names of the users is refused by the signer and by the verifier', () => {
    for (const [customerData, userLabels] of [['full', 'full'], ['full', 'userName'], ['aggregate', 'userName']] as const) {
      const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context({ customerData, userLabels }) });
      assert.equal(decode(token.split('.')[1]!).ctx.customerData, customerData);
      const accepted = verifierAt(NOW).verify({ method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from('{}'), authorization: `Bearer ${token}` });
      assert.equal(accepted.customerData, customerData);
    }
    assert.throws(() => signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context({ customerData: 'aggregate', userLabels: 'full' }) }), RangeError);
  });

  it('is accepted by the real verifier of stats-service, once, and only for that very request', () => {
    const body = '{"a":1}';
    const request = { method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from(body) };
    const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body, context: context({ cluster: null }) });
    const verifier = verifierAt(NOW);
    const accepted = verifier.verify({ ...request, authorization: `Bearer ${token}` });
    assert.deepEqual(accepted, { groupId: ID(1), cluster: null, actor: { kind: 'user', id: ID(2), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null });
    // The same token again is a replay; another body, method or path is another request.
    assert.throws(() => verifier.verify({ ...request, authorization: `Bearer ${token}` }), (error: unknown) => error instanceof TokenRejectedError && error.reason === 'jti already used');
    const fresh = (): string => signer.sign({ method: 'POST', path: '/internal/v1/query', body, context: context() });
    for (const other of [{ ...request, rawBody: Buffer.from('{"a":2}') }, { ...request, method: 'PUT' }, { ...request, target: '/internal/v1/other' }]) {
      assert.throws(() => verifierAt(NOW).verify({ ...other, authorization: `Bearer ${fresh()}` }), (error: unknown) => error instanceof TokenRejectedError && error.reason === 'token is bound to a different request');
    }
  });

  it('expires after 30 seconds (plus the tolerance of the service), and every token has its own id', () => {
    const body = '{}';
    const request = { method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from(body) };
    const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body, context: context() });
    assert.doesNotThrow(() => verifierAt(NOW + 30_000).verify({ ...request, authorization: `Bearer ${token}` }));
    const late = signer.sign({ method: 'POST', path: '/internal/v1/query', body, context: context() });
    assert.throws(() => verifierAt(NOW + 36_000).verify({ ...request, authorization: `Bearer ${late}` }), (error: unknown) => error instanceof TokenRejectedError && error.reason === 'token expired');
    const ids = new Set(Array.from({ length: 50 }, () => decode(signer.sign({ method: 'POST', path: '/p', body, context: context() }).split('.')[1]!).jti));
    assert.equal(ids.size, 50);
  });

  it('is signed with the key it is given: another key does not verify, and a token of another key id is unknown to the service', () => {
    const other = createStatsTokenSigner({ privateKey: generateKeyPairSync('ed25519').privateKey, keyId: 'key-1', now: () => NOW });
    const request = { method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from('{}') };
    assert.throws(() => verifierAt(NOW).verify({ ...request, authorization: `Bearer ${other.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context() })}` }), (error: unknown) => error instanceof TokenRejectedError && error.reason === 'signature does not verify');
    const renamed = createStatsTokenSigner({ privateKey, keyId: 'key-2', now: () => NOW });
    assert.throws(() => verifierAt(NOW).verify({ ...request, authorization: `Bearer ${renamed.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context() })}` }), (error: unknown) => error instanceof TokenRejectedError && error.reason === 'kid is not a configured key');
  });

  it('carries up to 1000 distinct places and refuses to sign anything else; a custom id generator is honored', () => {
    const many = Array.from({ length: STATS_TOKEN_MAX_PLACES }, (_unused, n) => ID(n + 1));
    const token = signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context({ places: many }) });
    assert.ok(token.length <= 49_152);
    assert.doesNotThrow(() => verifierAt(NOW).verify({ method: 'POST', target: '/internal/v1/query', rawBody: Buffer.from('{}'), authorization: `Bearer ${token}` }));
    for (const places of [[], [...many, ID(5000)], [ID(1), ID(1)]]) {
      assert.throws(() => signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context({ places }) }), RangeError);
    }
    const fixed = createStatsTokenSigner({ privateKey, keyId: 'key-1', now: () => NOW, newId: () => 'a'.repeat(22) });
    assert.equal(decode(fixed.sign({ method: 'POST', path: '/p', body: '{}', context: context() }).split('.')[1]!).jti, 'a'.repeat(22));
  });

  it('carries the family: `stats` for every route of the statistics and no CRM part, and `crm` with exactly its three members for the CRM, as the real verifier reads them', () => {
    const stats = decode(signer.sign({ method: 'POST', path: '/internal/v1/query', body: '{}', context: context() }).split('.')[1]!).ctx;
    assert.equal(stats.family, 'stats');
    assert.ok(!('crm' in stats));
    const crm = { contactData: true, margin: false, profilingMonths: 12 };
    const token = signer.sign({ method: 'POST', path: '/internal/v1/crm/customers/stream', body: '{}', context: context({ family: 'crm', crm }) });
    const ctx = decode(token.split('.')[1]!).ctx;
    assert.deepEqual(Object.keys(ctx).sort(), ['actor', 'cluster', 'crm', 'customerData', 'family', 'groupId', 'lang', 'places', 'um', 'userLabels']);
    assert.deepEqual(ctx.crm, crm);
    assert.deepEqual(verifierAt(NOW).verify({ method: 'POST', target: '/internal/v1/crm/customers/stream', rawBody: Buffer.from('{}'), authorization: `Bearer ${token}` }), { ...ctx, crm });
  });

  it('refuses to sign a family that does not fit its part: crm without the part, stats with it, and a CRM token with the UM modality', () => {
    const crm = { contactData: false, margin: false, profilingMonths: 1 };
    for (const bad of [context({ family: 'crm' }), context({ crm }), context({ family: 'crm', crm, um: true })]) {
      assert.throws(() => signer.sign({ method: 'POST', path: '/p', body: '{}', context: bad }), RangeError);
    }
  });
});
