import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { createTokenVerifier, ReplayCacheFullError, TokenRejectedError, MAX_TOKEN_LENGTH } from '../../src/auth/internal-token.ts';
import type { TokenVerifier } from '../../src/auth/internal-token.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { hexId, newKeyPair, signToken } from '../helpers/keys.ts';
import type { TokenParts } from '../helpers/keys.ts';

const NOW = 1_800_000_000_000;
const nowSeconds = NOW / 1000;

function verifierAt(now: () => number = () => NOW, extra: { maxJtis?: number; maxTokenLength?: number; keys?: Map<string, import('node:crypto').KeyObject> } = {}): TokenVerifier {
  return createTokenVerifier({
    keys: extra.keys ?? new Map([['k1', TEST_KEYS.publicKey]]),
    clusters: new Set(['cluster0', 'eu']),
    now,
    ...(extra.maxJtis === undefined ? {} : { maxJtis: extra.maxJtis }),
    ...(extra.maxTokenLength === undefined ? {} : { maxTokenLength: extra.maxTokenLength }),
  });
}

function check(verifier: TokenVerifier, parts: TokenParts = {}): ReturnType<TokenVerifier['verify']> {
  const { token, method, target, body } = signToken(TEST_KEYS, { nowSeconds, ...parts });
  return verifier.verify({ authorization: `Bearer ${token}`, method, target, rawBody: Buffer.from(body) });
}

function rejected(parts: TokenParts, reason?: RegExp, verifier = verifierAt(() => NOW, { maxTokenLength: 100_000 })): void {
  assert.throws(
    () => check(verifier, parts),
    (error: unknown) => error instanceof TokenRejectedError && (reason === undefined || reason.test(error.reason)),
  );
}

test('a valid token yields the frozen context', () => {
  const context = check(verifierAt());
  assert.equal(context.groupId, hexId('a'));
  assert.equal(context.cluster, null);
  assert.deepEqual(context.actor, { kind: 'user', id: hexId('b'), role: 'SA' });
  assert.deepEqual(context.places, [hexId('c'), hexId('d')]);
  assert.equal(context.um, false);
  assert.equal(context.lang, 'it');
  assert.equal(context.userLabels, 'full');
  assert.equal(context.customerData, 'full');
  assert.ok(Object.isFrozen(context) && Object.isFrozen(context.places) && Object.isFrozen(context.actor));
});

test('a configured cluster and the mcp actor are accepted', () => {
  const context = check(verifierAt(), { ctx: { cluster: 'eu', actor: { kind: 'mcp', id: hexId('e'), role: 'PSA' }, um: true } });
  assert.equal(context.cluster, 'eu');
  assert.equal(context.actor.kind, 'mcp');
  assert.equal(context.um, true);
  assert.equal(check(verifierAt(), { ctx: { userLabels: 'userName' } }).userLabels, 'userName');
});

test('Authorization header problems', () => {
  const verifier = verifierAt();
  const { token } = signToken(TEST_KEYS, { nowSeconds });
  for (const authorization of [undefined, '', token, `bearer ${token}`, `Bearer  ${token}`, `Bearer ${token} x`, 'Basic abc']) {
    assert.throws(() => verifier.verify({ authorization, method: 'POST', target: '/internal/v1/x', rawBody: Buffer.from('{}') }), TokenRejectedError);
  }
  assert.throws(() => verifier.verify({ authorization: `Bearer ${'a'.repeat(MAX_TOKEN_LENGTH + 1)}`, method: 'POST', target: '/', rawBody: Buffer.alloc(0) }), /rejected/);
});

test('segments, encoding and JSON', () => {
  const verifier = verifierAt();
  const { token } = signToken(TEST_KEYS, { nowSeconds });
  const [h, p, s] = token.split('.') as [string, string, string];
  const attempt = (authorization: string): void => {
    assert.throws(() => verifier.verify({ authorization, method: 'POST', target: '/internal/v1/x', rawBody: Buffer.from('{}') }), TokenRejectedError);
  };
  attempt(`Bearer ${h}.${p}`);
  attempt(`Bearer ${h}.${p}.${s}.x`);
  attempt(`Bearer !!.${p}.${s}`);
  attempt(`Bearer ${Buffer.from('nojson').toString('base64url')}.${p}.${s}`);
  attempt(`Bearer ${Buffer.from('[]').toString('base64url')}.${p}.${s}`);
  attempt(`Bearer ${Buffer.from('null').toString('base64url')}.${p}.${s}`);
  attempt(`Bearer ${h}.${p}.!!`);
  attempt(`Bearer ${h}.${p}.${Buffer.alloc(63).toString('base64url')}`);
  attempt(`Bearer ${h}.${p}.${Buffer.alloc(64).toString('base64url')}`);
  // a payload that is not JSON, validly signed
  const input = `${h}.${Buffer.from('xx').toString('base64url')}`;
  const sig = sign(null, Buffer.from(input), TEST_KEYS.privateKey).toString('base64url');
  attempt(`Bearer ${input}.${sig}`);
});

test('header must be exactly alg, typ, kid with allowed values', () => {
  rejected({ header: { alg: 'none' } }, /alg/);
  rejected({ header: { alg: 'HS256' } }, /alg/);
  rejected({ header: { typ: 'JWT' } }, /typ/);
  rejected({ header: { extra: 1 } }, /header/);
  rejected({ omitHeader: ['kid'] }, /header/);
  rejected({ header: { kid: 'k9' } }, /kid/);
  rejected({ header: { kid: 5 } }, /kid/);
  rejected({ header: { __proto__x: 1 } as never }, /header/);
});

test('signature: wrong key, tampered payload, key not configured', () => {
  rejected({ key: newKeyPair().privateKey }, /signature/);
  const { token } = signToken(TEST_KEYS, { nowSeconds });
  const [h, p, s] = token.split('.') as [string, string, string];
  const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), um: true })).toString('base64url');
  assert.throws(() => verifierAt().verify({ authorization: `Bearer ${h}.${tampered}.${s}`, method: 'POST', target: '/internal/v1/x', rawBody: Buffer.from('{}') }), /rejected/);
  // a token whose kid names a key the service does not hold
  rejected({ header: { kid: 'other' } }, /kid/);
  // a key that is of a different type than Ed25519 cannot produce an acceptable signature
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const wrong = verifierAt(() => NOW, { keys: new Map([['k1', rsa.publicKey]]) });
  assert.throws(() => check(wrong), /.*/);
});

test('rotation: both keys verify, a removed key does not', () => {
  const next = newKeyPair();
  const both = verifierAt(() => NOW, { keys: new Map([['k1', TEST_KEYS.publicKey], ['k2', next.publicKey]]) });
  check(both);
  const { token, method, target, body } = signToken(next, { nowSeconds, header: { kid: 'k2' } });
  both.verify({ authorization: `Bearer ${token}`, method, target, rawBody: Buffer.from(body) });
  assert.throws(() => verifierAt().verify({ authorization: `Bearer ${token}`, method, target, rawBody: Buffer.from(body) }), /rejected/);
  // k2 header signed by the k1 private key fails against the k2 public key
  rejected({ header: { kid: 'k2' } }, /signature/, both);
});

test('payload keys, issuer, audience', () => {
  rejected({ payload: { extra: 1 } }, /payload/);
  rejected({ omitPayload: ['jti'] }, /payload/);
  rejected({ payload: { iss: 'x' } }, /iss/);
  rejected({ payload: { aud: 'x' } }, /iss or aud/);
});

test('time claims', () => {
  rejected({ payload: { iat: 'x' } }, /integer/);
  rejected({ payload: { iat: 1.5, exp: 40 } }, /integer/);
  rejected({ payload: { exp: nowSeconds } }, /lifetime/);
  rejected({ payload: { exp: nowSeconds + 61 } }, /lifetime/);
  rejected({ nowSeconds: nowSeconds + 10 }, /future/);
  check(verifierAt(), { nowSeconds: nowSeconds + 5 });
  // expired: exp = now - 6 s is beyond the 5 s tolerance, exp = now - 5 s is not
  rejected({ nowSeconds: nowSeconds - 36 }, /expired/);
  check(verifierAt(), { nowSeconds: nowSeconds - 35 });
});

test('jti shape and replay', () => {
  rejected({ payload: { jti: 'short' } }, /jti/);
  rejected({ payload: { jti: 5 } }, /jti/);
  rejected({ payload: { jti: 'a'.repeat(65) } }, /jti/);
  const verifier = verifierAt();
  const jti = 'j'.repeat(22);
  check(verifier, { payload: { jti } });
  rejected({ payload: { jti } }, /already used/, verifier);
});

test('req binding: method, target and body', () => {
  const verifier = verifierAt();
  const { token } = signToken(TEST_KEYS, { nowSeconds, body: '{"a":1}' });
  const send = (method: string, target: string, body: string): void => {
    verifier.verify({ authorization: `Bearer ${token}`, method, target, rawBody: Buffer.from(body) });
  };
  assert.throws(() => send('PUT', '/internal/v1/x', '{"a":1}'), /rejected/);
  assert.throws(() => send('POST', '/internal/v1/y', '{"a":1}'), /rejected/);
  assert.throws(() => send('POST', '/internal/v1/x?q=1', '{"a":1}'), /rejected/);
  assert.throws(() => send('POST', '/internal/v1/x', '{"a":2}'), /rejected/);
  // none of the refusals consumed the jti: the right request still passes, once
  send('POST', '/internal/v1/x', '{"a":1}');
  assert.throws(() => send('POST', '/internal/v1/x', '{"a":1}'), /rejected/);
  rejected({ req: { extra: 1 } }, /req/);
  rejected({ payload: { req: 'x' } }, /req is not an object/);
  const hash = createHash('sha256').update('{}').digest('base64url');
  check(verifierAt(), { req: { h: hash } });
});

test('ctx validation', () => {
  const bad = (ctx: Record<string, unknown>, reason: RegExp): void => rejected({ ctx }, reason);
  bad({ extra: 1 }, /ctx/);
  bad({ groupId: 'ABC' }, /groupId/);
  bad({ groupId: 5 }, /groupId/);
  bad({ cluster: 'nope' }, /cluster/);
  bad({ cluster: 5 }, /cluster/);
  bad({ actor: 'x' }, /actor/);
  bad({ actor: { kind: 'user', id: hexId('b'), role: 'SA', extra: 1 } }, /actor/);
  bad({ actor: { kind: 'bot', id: hexId('b'), role: 'SA' } }, /kind/);
  bad({ actor: { kind: 'user', id: hexId('b'), role: 'E' } }, /role/);
  bad({ actor: { kind: 'user', id: 'zz', role: 'SA' } }, /actor.id/);
  bad({ places: [] }, /places/);
  bad({ places: 'x' }, /places/);
  bad({ places: 'ALL' }, /places/);
  bad({ places: null }, /places/);
  bad({ places: Array.from({ length: 1001 }, (_, i) => i.toString(16).padStart(24, '0')) }, /places/);
  bad({ places: [hexId('c'), hexId('c')] }, /duplicates/);
  bad({ places: [hexId('C')] }, /id/);
  bad({ um: 'yes' }, /um/);
  bad({ lang: 'ITA' }, /lang/);
  bad({ lang: 1 }, /lang/);
  // the way the users are named is a claim of the token: required, from a closed list
  bad({ userLabels: undefined }, /missing or unknown keys/);
  for (const value of ['', 'Full', 'name', 'none', null, true, 1, ['full'], { full: true }, '__proto__']) {
    bad({ userLabels: value }, /userLabels/);
  }
  // which data of the customers the answer may carry is a claim too: required, from a closed list, and `aggregate` never with the full names of the users
  bad({ customerData: undefined }, /missing or unknown keys/);
  for (const value of ['', 'Full', 'Aggregate', 'none', 'all', null, true, 1, ['full'], ['aggregate'], { aggregate: true }, '__proto__']) {
    bad({ customerData: value }, /customerData/);
  }
  bad({ customerData: 'aggregate', userLabels: 'full' }, /aggregate needs userLabels userName/);
  assert.equal(check(verifierAt(), { ctx: { customerData: 'aggregate', userLabels: 'userName' } }).customerData, 'aggregate');
  assert.equal(check(verifierAt(), { ctx: { customerData: 'full', userLabels: 'userName' } }).customerData, 'full');
  const max = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(24, '0'));
  assert.equal(check(verifierAt(() => NOW, { maxTokenLength: 100_000 }), { ctx: { places: max } }).places.length, 1000);
  rejected({ ctx: { places: max } }, /too long/, verifierAt(() => NOW, { maxTokenLength: 1000 }));
  // the default limit takes the ~36 KB token of 1000 places
  assert.equal(check(verifierAt(), { ctx: { places: max } }).places.length, 1000);
  rejected({ payload: { ctx: null } }, /ctx is not an object/);
});

test('places may be the exact string "all"', () => {
  assert.equal(check(verifierAt(), { ctx: { places: 'all' } }).places, 'all');
});

test('replay cache: expired entries are purged, a full live cache answers busy', () => {
  let now = NOW;
  const verifier = verifierAt(() => now, { maxJtis: 2 });
  check(verifier, { nowSeconds: now / 1000 });
  check(verifier, { nowSeconds: now / 1000 });
  assert.throws(() => check(verifier, { nowSeconds: now / 1000 }), ReplayCacheFullError);
  // after the entries expired (exp 30 s + 5 s tolerance) there is room again
  now += 40_000;
  check(verifier, { nowSeconds: now / 1000 });
  // a time-based purge also runs when the cache is not full
  now += 40_000;
  check(verifier, { nowSeconds: now / 1000 });
});
