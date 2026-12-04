import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { TOKEN_AUDIENCE, TOKEN_ISSUER, TOKEN_TYPE } from '../../src/auth/internal-token.ts';

/** An Ed25519 pair for tests. */
export interface TestKeyPair {
  readonly publicKey: KeyObject;
  readonly privateKey: KeyObject;
  readonly publicPem: string;
}

/** Generates a fresh Ed25519 pair. */
export function newKeyPair(): TestKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey, privateKey, publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}

/** Reads a private key PEM (to build a "wrong key type" environment). */
export function privatePem(pair: TestKeyPair): string {
  return pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

/** A valid 24-hex id made of a repeated digit. */
export function hexId(digit: string): string {
  return digit.repeat(24);
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** What {@link signToken} lets a test override. */
export interface TokenParts {
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  req?: Record<string, unknown>;
  ctx?: Record<string, unknown>;
  /** Request the token is bound to. */
  method?: string;
  target?: string;
  body?: string;
  /** Replaces the whole header/payload JSON when set (use `undefined` values with `omit`). */
  omitHeader?: string[];
  omitPayload?: string[];
  /** Signing key; the test pair by default. */
  key?: KeyObject;
  /** Seconds-since-epoch clock used for iat/exp. */
  nowSeconds?: number;
}

/** The default context of a test token. */
export function defaultCtx(): Record<string, unknown> {
  return { groupId: hexId('a'), cluster: null, actor: { kind: 'user', id: hexId('b'), role: 'SA' }, places: [hexId('c'), hexId('d')], um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' };
}

/**
 * Signs a token like the backend will. Every part can be overridden to build invalid tokens.
 *
 * @returns The compact token and the request (method, target, body) it is bound to.
 */
export function signToken(pair: TestKeyPair, parts: TokenParts = {}): { token: string; method: string; target: string; body: string } {
  const method = parts.method ?? 'POST';
  const target = parts.target ?? '/internal/v1/x';
  const body = parts.body ?? '{}';
  const iat = parts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const header: Record<string, unknown> = { alg: 'EdDSA', typ: TOKEN_TYPE, kid: 'k1', ...parts.header };
  const payload: Record<string, unknown> = {
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    iat,
    exp: iat + 30,
    jti: randomBytes(16).toString('base64url'),
    req: { m: method, p: target, h: createHash('sha256').update(body).digest('base64url'), ...parts.req },
    ctx: { ...defaultCtx(), ...parts.ctx },
    ...parts.payload,
  };
  for (const key of parts.omitHeader ?? []) {
    delete header[key];
  }
  for (const key of parts.omitPayload ?? []) {
    delete payload[key];
  }
  const signingInput = `${b64(header)}.${b64(payload)}`;
  const signature = sign(null, Buffer.from(signingInput), parts.key ?? pair.privateKey).toString('base64url');
  return { token: `${signingInput}.${signature}`, method, target, body };
}
