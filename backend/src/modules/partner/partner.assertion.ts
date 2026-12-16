import { verify } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { isCanonical, publicKeyOfJwk } from '../../shared/security/dpop.ts';
import type { IntegratorKey } from '../integrators/integrators.types.ts';

/** Longest assertion accepted, in characters: a header, six short claims and a 64 byte signature fit in a fraction of it. */
export const MAX_ASSERTION_LENGTH = 2048;

/** Longest life of an assertion, in seconds: it proves possession of the key for this one request. */
export const MAX_ASSERTION_LIFETIME_SECONDS = 60;

/** How far in the future the `iat` of an assertion may be, in seconds (clock skew between the integrator and the server). */
export const ASSERTION_CLOCK_SKEW_SECONDS = 60;

const SEGMENT = /^[A-Za-z0-9_-]+$/;
const JTI = /^[A-Za-z0-9_-]{16,64}$/;
const HEADER_MEMBERS: ReadonlySet<string> = new Set(['alg', 'kid', 'typ']);
const CLAIMS: ReadonlySet<string> = new Set(['iss', 'sub', 'aud', 'exp', 'iat', 'jti']);

/** The parts of an assertion that were read and checked without the key: the integrator and the key it names, and its `jti`. */
export interface ParsedAssertion {
  readonly integratorId: ObjectId;
  readonly kid: string;
  readonly jti: string;
  /** End of the assertion, in seconds since the epoch: the record of its `jti` can go then. */
  readonly exp: number;
  readonly signed: Buffer;
  readonly signature: Buffer;
}

/** Whether a value is a plain JSON object read through its own properties. */
function parseObject(segment: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    // Handling, not swallowing: invalid JSON is a rejected assertion, not an error to propagate.
    value = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const own = (object: Record<string, unknown>, key: string): unknown => (Object.hasOwn(object, key) ? object[key] : undefined);

/** A whole number of seconds. */
const isSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

/**
 * Reads the shape of a client assertion (RFC 7523, `private_key_jwt`) with a strict allowlist and no lookup: a JWS in compact form with three base64url segments, a header of `alg` (exactly `ES256`), `kid` and an optional `typ` only (so `jku`, `x5u`, `jwk`, `x5c`
 * and `crit` are refused, like anything else), and the six claims `iss`, `sub` (equal, the id of the integrator), `aud` (exactly the token URL), `exp`, `iat` and `jti`, and nothing else. The times and the signature are checked later, once the key is known.
 *
 * @param assertion The `client_assertion` parameter.
 * @param tokenUrl The URL the assertion must be addressed to.
 * @returns The parts of the assertion, or `null` for anything that is not an acceptable one (the reason is never told).
 */
export function parseAssertion(assertion: string, tokenUrl: string): (ParsedAssertion & { readonly iat: number }) | null {
  if (assertion.length > MAX_ASSERTION_LENGTH) {
    return null;
  }
  const segments = assertion.split('.');
  if (segments.length !== 3 || !segments.every((segment) => SEGMENT.test(segment) && isCanonical(segment))) {
    return null;
  }
  const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];
  const header = parseObject(encodedHeader);
  const payload = parseObject(encodedPayload);
  const signature = Buffer.from(encodedSignature, 'base64url');
  if (header === null || payload === null || signature.length !== 64 || !Object.keys(header).every((member) => HEADER_MEMBERS.has(member)) || !Object.keys(payload).every((claim) => CLAIMS.has(claim))) {
    return null;
  }
  const kid = own(header, 'kid');
  const typ = own(header, 'typ');
  const issuer = own(payload, 'iss');
  const exp = own(payload, 'exp');
  const iat = own(payload, 'iat');
  const jti = own(payload, 'jti');
  if (
    own(header, 'alg') !== 'ES256' ||
    typeof kid !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(kid) ||
    (typ !== undefined && typ !== 'JWT') ||
    typeof issuer !== 'string' ||
    !/^[0-9a-f]{24}$/.test(issuer) ||
    own(payload, 'sub') !== issuer ||
    own(payload, 'aud') !== tokenUrl ||
    !isSeconds(exp) ||
    !isSeconds(iat) ||
    typeof jti !== 'string' ||
    !JTI.test(jti)
  ) {
    return null;
  }
  return { integratorId: ObjectId.createFromHexString(issuer), kid, jti, exp, iat, signed: Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii'), signature };
}

/**
 * Tells whether the times of an assertion are acceptable: it ends in the future, at most {@link MAX_ASSERTION_LIFETIME_SECONDS} from now, it was issued no later than it ends, no later than the clock skew allows and no earlier than the longest life plus the skew ago.
 *
 * @param assertion The parsed assertion.
 * @param nowSeconds Server clock in whole seconds.
 */
export function assertionTimesAreValid(assertion: { readonly exp: number; readonly iat: number }, nowSeconds: number): boolean {
  return (
    assertion.exp > nowSeconds &&
    assertion.exp <= nowSeconds + MAX_ASSERTION_LIFETIME_SECONDS &&
    assertion.iat <= assertion.exp &&
    assertion.iat <= nowSeconds + ASSERTION_CLOCK_SKEW_SECONDS &&
    assertion.iat >= nowSeconds - MAX_ASSERTION_LIFETIME_SECONDS - ASSERTION_CLOCK_SKEW_SECONDS
  );
}

/**
 * Verifies the ES256 signature of an assertion with the public key the integrator registered (`node:crypto`, IEEE P1363 signature encoding).
 *
 * @param assertion The parsed assertion.
 * @param key The registered key the assertion names.
 * @returns `true` only for a valid signature.
 */
export function assertionSignatureIsValid(assertion: Pick<ParsedAssertion, 'signed' | 'signature'>, key: Pick<IntegratorKey, 'jwk'>): boolean {
  const publicKey = publicKeyOfJwk(key.jwk);
  return publicKey !== undefined && verify('sha256', assertion.signed, { key: publicKey, dsaEncoding: 'ieee-p1363' }, assertion.signature);
}
