/** Permissions an integrator can hold at most, and a group can grant it (`/partner/v1`). */
export const INTEGRATOR_PERMISSIONS = [
  'tableBills:read',
  'tablePayments:read',
  'tablePayments:write',
] as const;

/** A permission of the platform integrators. */
export type IntegratorPermission = (typeof INTEGRATOR_PERMISSIONS)[number];

/** Dictionary key of the label (`LABEL`) or the description (`HINT`) of an integrator permission. */
export function integratorPermissionKey(
  permission: IntegratorPermission,
  part: 'LABEL' | 'HINT',
): string {
  return `INTEGRATORS.PERMISSION.${permission.replace(':', '_').toUpperCase()}.${part}`;
}

/** Statuses of an integrator; `revoked` is final. */
export const INTEGRATOR_STATUSES = ['active', 'suspended', 'revoked'] as const;
/** The status of an integrator. */
export type IntegratorStatus = (typeof INTEGRATOR_STATUSES)[number];

/** Sorts of the registry. */
export const INTEGRATOR_SORTS = ['-createdAt', 'createdAt', 'name', '-name'] as const;
/** Sort of the registry. */
export type IntegratorSort = (typeof INTEGRATOR_SORTS)[number];
/** Sort of the registry when the URL has none. */
export const DEFAULT_INTEGRATOR_SORT: IntegratorSort = '-createdAt';

/** Whether a value of the URL is a status. */
export function isIntegratorStatus(value: unknown): value is IntegratorStatus {
  return (INTEGRATOR_STATUSES as readonly unknown[]).includes(value);
}

/** Whether a value of the URL is a sort of the registry. */
export function isIntegratorSort(value: unknown): value is IntegratorSort {
  return (INTEGRATOR_SORTS as readonly unknown[]).includes(value);
}

/** Who did something on a record. */
export interface IntegratorActor {
  readonly id: string;
  readonly role: string;
}

/** A public key of an integrator (the server picks `kid`; the secret half never reaches us). */
export interface IntegratorKey {
  readonly kid: string;
  readonly thumbprint: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

/** Limits of an integrator's own (`null` on the record: the defaults of the server apply). */
export interface IntegratorLimits {
  readonly perMinute: number;
  readonly perDay: number;
}

/** An integrator as `/v1/integrators` returns it. */
export interface Integrator {
  readonly id: string;
  readonly name: string;
  readonly legalName: string;
  readonly securityContact: string;
  readonly termsVersion: string;
  readonly termsAcceptedAt: string;
  readonly maxPermissions: readonly IntegratorPermission[];
  readonly ipAllowlist: readonly string[] | null;
  readonly limits: IntegratorLimits | null;
  readonly status: IntegratorStatus;
  readonly keys: readonly IntegratorKey[];
  readonly createdAt: string;
  readonly createdBy: IntegratorActor;
  readonly updatedAt: string;
  readonly updatedBy: IntegratorActor;
  readonly statusChangedAt: string | null;
  readonly statusChangedBy: IntegratorActor | null;
}

/** Most keys an integrator may hold active at once (two let it rotate without a gap). */
export const MAX_ACTIVE_KEYS = 2;
/** Most days ahead a key may expire. */
export const MAX_KEY_DAYS = 730;
/** Most addresses of the allowlist. */
export const MAX_ADDRESSES = 20;
/** Limits of the requests of an integrator. */
export const MAX_PER_MINUTE = 6000;
export const MAX_PER_DAY = 10_000_000;

/** Whether a key counts against the limit of two: not revoked and not expired. */
export function isKeyActive(key: IntegratorKey, now: Date): boolean {
  return key.revokedAt === null && new Date(key.expiresAt).getTime() > now.getTime();
}

/** States of a key as the table shows them. */
export const KEY_STATES = ['active', 'expired', 'revoked'] as const;
/** State of a key as the table shows it. */
export type KeyState = (typeof KEY_STATES)[number];

/** The state of a key: revoked wins over expired. */
export function keyState(key: IntegratorKey, now: Date): KeyState {
  if (key.revokedAt !== null) {
    return 'revoked';
  }
  return isKeyActive(key, now) ? 'active' : 'expired';
}

/** The public members of a P-256 key: all that is ever sent. */
export interface PublicJwk {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
}

/** Why a pasted key is refused (upper-cased, a dictionary suffix of `INTEGRATORS.KEY.JWK_ERROR`). */
export const JWK_PROBLEMS = ['empty', 'notJson', 'private', 'notEc', 'incomplete'] as const;
/** Why a pasted key is refused. */
export type JwkProblem = (typeof JWK_PROBLEMS)[number];

/** Members that only a private key has (RFC 7517 and RFC 7518): finding any refuses the paste. */
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'] as const;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * Reads a pasted JSON Web Key and keeps only its four public members. A key with any private
 * member is refused before anything is sent: the secret must never leave the browser.
 *
 * @param text What the user pasted.
 * @returns The public key, or why it is refused.
 */
export function parsePublicJwk(text: string): { jwk: PublicJwk } | { problem: JwkProblem } {
  if (text.trim() === '') {
    return { problem: 'empty' };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { problem: 'notJson' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { problem: 'notJson' };
  }
  const record = value as Record<string, unknown>;
  if (PRIVATE_MEMBERS.some((member) => Object.hasOwn(record, member))) {
    return { problem: 'private' };
  }
  if (record['kty'] !== 'EC' || record['crv'] !== 'P-256') {
    return { problem: 'notEc' };
  }
  const { x, y } = record;
  if (
    typeof x !== 'string' ||
    typeof y !== 'string' ||
    !BASE64URL.test(x) ||
    !BASE64URL.test(y)
  ) {
    return { problem: 'incomplete' };
  }
  return { jwk: { kty: 'EC', crv: 'P-256', x, y } };
}

/** `YYYY-MM-DD` of a date, in UTC. */
function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** First day a key may expire on: tomorrow, so that its last instant is always in the future. */
export function earliestKeyDay(now: Date): string {
  return utcDay(new Date(now.getTime() + 86_400_000));
}

/** Last day a key may expire on: its last instant stays within {@link MAX_KEY_DAYS} days. */
export function latestKeyDay(now: Date): string {
  return utcDay(new Date(now.getTime() + (MAX_KEY_DAYS - 1) * 86_400_000));
}

/** The expiry of a key as the API wants it: the last second of the chosen day, in UTC. */
export function keyExpiry(day: string): string {
  return `${day}T23:59:59.000Z`;
}

/** Why a day is not a good expiry: `required`, `minimum` (too soon) or `maximum` (over two years). */
export function keyDayIssue(day: string, now: Date): 'required' | 'minimum' | 'maximum' | undefined {
  if (day === '') {
    return 'required';
  }
  if (day < earliestKeyDay(now)) {
    return 'minimum';
  }
  return day > latestKeyDay(now) ? 'maximum' : undefined;
}

/** The text of an allowlist, one address per line. */
export function addressesText(addresses: readonly string[] | null): string {
  return addresses === null ? '' : addresses.join('\n');
}

/** The addresses of a text, one per line or separated by commas or spaces; blanks dropped. */
export function parseAddresses(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((address) => address.trim())
    .filter((address) => address !== '');
}
