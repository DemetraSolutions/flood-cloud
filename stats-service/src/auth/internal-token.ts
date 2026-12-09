import { createHash, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { ClusterId } from '../config.ts';
import { OBJECT_ID_PATTERN } from '../db/names.ts';

/** Issuer the backend writes in every token. */
export const TOKEN_ISSUER = 'flood-cloud-backend';
/** Audience: this service. */
export const TOKEN_AUDIENCE = 'flood-cloud-stats-service';
/** Header `typ` of the internal token. */
export const TOKEN_TYPE = 'fc-stats+jwt';
/** Longest accepted token in characters (a token with 1000 places is about 36 KB; the server's header limit is 64 KB). */
export const MAX_TOKEN_LENGTH = 49_152;
/** Clock skew tolerated on `iat` and `exp`, in milliseconds. */
export const CLOCK_TOLERANCE_MS = 5_000;
/** Longest token lifetime (`exp - iat`) in seconds. */
export const MAX_LIFETIME_SECONDS = 60;
/** Most token ids remembered for the replay check. */
export const MAX_REMEMBERED_JTIS = 100_000;
/** Most places a token may carry. */
export const MAX_PLACES = 1000;

/** Roles that may reach the statistics. */
export const STATS_ROLES = ['PSA', 'D', 'SA', 'CA', 'PA'] as const;
/** Role of the actor. */
export type StatsRole = (typeof STATS_ROLES)[number];

/** Who asked: a backoffice user or an MCP client acting for a user. */
export interface StatsActor {
  readonly kind: 'user' | 'mcp';
  /** Id of the user, 24 lowercase hex characters. */
  readonly id: string;
  readonly role: StatsRole;
}

/** How the labels of the users (operators, senders...) are written in an answer: the full name (`full`, "surname name" when set) or only the user name (`userName`, what an MCP client always gets). */
export const USER_LABELS = ['full', 'userName'] as const;
/** The way the labels of the users are written. */
export type UserLabels = (typeof USER_LABELS)[number];

/** Which data of the customers an answer may carry: `full` (the backoffice, signed only for a session of a user) or `aggregate` (every other credential, e.g. an MCP client: no name, id or personal figure of a customer, only protected aggregates). */
export const CUSTOMER_DATA = ['full', 'aggregate'] as const;
/** The way the data of the customers is protected in an answer. */
export type CustomerData = (typeof CUSTOMER_DATA)[number];

/** The two families of route a token may be signed for: the statistics (`/internal/v1/...`) and the CRM (`/internal/v1/crm/...`). A token is valid for exactly one of them. */
export const TOKEN_FAMILIES = ['stats', 'crm'] as const;
/** Family of a token. */
export type TokenFamily = (typeof TOKEN_FAMILIES)[number];

/** Every route under this prefix belongs to the `crm` family; every other business route to `stats`. */
export const CRM_ROUTE_PREFIX = '/internal/v1/crm/';

/** Roles that may reach the CRM: never the platform roles (`PSA`, `D`) nor the employee. */
export const CRM_ROLES: readonly StatsRole[] = ['SA', 'CA', 'PA'];

/** Longest and shortest profiling window the backend may sign, in months. */
export const MIN_PROFILING_MONTHS = 1;
export const MAX_PROFILING_MONTHS = 36;

/**
 * What the backend signs for a CRM request: the inclusions it decided from the permissions of the caller (never a flag of the client) and the profiling window of the group.
 */
export interface CrmContext {
  /** The caller also has `contacts:read`: birthday, presence of email and phone, points and cards may be read and shown. */
  readonly contactData: boolean;
  /** The caller also has `stats:read`: the margin per customer may be shown. */
  readonly margin: boolean;
  /** Months of the profiling window of the group (1 to 36): per-person outputs use only the sales of the window that ends at the end of the period. */
  readonly profilingMonths: number;
}

/** The validated context the backend signs into the token: everything a query may depend on. */
export interface StatsRequestContext {
  /** Which family of routes the token is for; the service checks it against the route (`/internal/v1/crm/...` needs `crm`, any other `stats`). */
  readonly family: TokenFamily;
  /** The CRM inclusions: present (not `null`) exactly when `family` is `crm`. */
  readonly crm: CrmContext | null;
  /** Group, 24 lowercase hex characters. */
  readonly groupId: string;
  /** Cluster of the group, `null` for the default cluster of the groups. */
  readonly cluster: ClusterId | null;
  readonly actor: StatsActor;
  /** Places the actor may see (scope computed by the backend): `'all'` for the whole group, otherwise 1 to 1000 distinct ids. */
  readonly places: 'all' | readonly string[];
  /** Whether the "UM" mode is on (the sales of type `sType` are included). Always `false` for the `crm` family. */
  readonly um: boolean;
  /** Two-letter language of the names in the answer. */
  readonly lang: string;
  /** How the users are named in the answer: signed by the backend for every request (`userName` for every call of the MCP, `full` for the backoffice). */
  readonly userLabels: UserLabels;
  /** Which data of the customers the answer may carry: signed by the backend from the credential (`full` only for a session), never chosen by the client. `aggregate` always goes with `userLabels: 'userName'`. */
  readonly customerData: CustomerData;
}

/** A token that must be answered with `401`; `reason` is for the log only and never contains the token. */
export class TokenRejectedError extends Error {
  readonly reason: string;

  /** @param reason Why the token was refused (logged, never sent to the client). */
  constructor(reason: string) {
    super('Internal token rejected');
    this.reason = reason;
    this.name = 'TokenRejectedError';
  }
}

/** The replay cache is full of live entries: the request must be answered `503 BUSY`. */
export class ReplayCacheFullError extends Error {
  constructor() {
    super('Replay cache is full');
    this.name = 'ReplayCacheFullError';
  }
}

/** What {@link TokenVerifier.verify} needs to know about the received request. */
export interface TokenRequest {
  /** Value of the `Authorization` header. */
  readonly authorization: string | undefined;
  /** HTTP method. */
  readonly method: string;
  /** Request target exactly as received: path and query string. */
  readonly target: string;
  /** The raw body. */
  readonly rawBody: Buffer;
}

/** Verifier of the internal token. */
export interface TokenVerifier {
  /**
   * Verifies the token of a request and consumes its `jti`.
   *
   * @param request The received request.
   * @returns The validated context.
   * @throws {TokenRejectedError} For every refusal.
   * @throws {ReplayCacheFullError} If the replay cache has no room.
   */
  verify(request: TokenRequest): StatsRequestContext;
}

/** Collaborators of {@link createTokenVerifier}. */
export interface TokenVerifierOptions {
  /** Public keys by key id; no other key is accepted. */
  readonly keys: ReadonlyMap<string, KeyObject>;
  /** The cluster ids this process is configured for. */
  readonly clusters: ReadonlySet<ClusterId>;
  /** Current time in milliseconds since the epoch. */
  readonly now: () => number;
  /** Capacity of the replay cache ({@link MAX_REMEMBERED_JTIS} by default). */
  readonly maxJtis?: number;
  /** Longest accepted token in characters ({@link MAX_TOKEN_LENGTH} by default). */
  readonly maxTokenLength?: number;
}

type Json = Record<string, unknown>;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const JTI = /^[A-Za-z0-9_-]{22,64}$/;
const LANG = /^[a-z]{2}$/;
const BEARER = /^Bearer ([^ ]+)$/;

/** Decodes a base64url segment into a JSON object. */
function decodeObject(segment: string, what: string): Json {
  if (!BASE64URL.test(segment)) {
    throw new TokenRejectedError(`${what} is not base64url`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw new TokenRejectedError(`${what} is not JSON`);
  }
  return asObject(parsed, what);
}

/** Requires a plain object. */
function asObject(value: unknown, what: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TokenRejectedError(`${what} is not an object`);
  }
  return value as Json;
}

/** Requires exactly the given keys: all present, none unknown. */
function exactKeys(object: Json, keys: readonly string[], what: string): void {
  const own = Object.keys(object);
  if (own.length !== keys.length || !keys.every((key) => Object.hasOwn(object, key))) {
    throw new TokenRejectedError(`${what} has missing or unknown keys`);
  }
}

/** Requires a 24 lowercase hex id. */
function objectId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    throw new TokenRejectedError(`${what} is not a valid id`);
  }
  return value;
}

/** Validates the `ctx.crm` claim of a `crm` token: exactly its three keys, a boolean each and the window in months. */
function readCrm(value: unknown): CrmContext {
  const crm = asObject(value, 'ctx.crm');
  exactKeys(crm, ['contactData', 'margin', 'profilingMonths'], 'ctx.crm');
  const months = crm['profilingMonths'];
  if (typeof crm['contactData'] !== 'boolean' || typeof crm['margin'] !== 'boolean') {
    throw new TokenRejectedError('ctx.crm flags are not booleans');
  }
  if (typeof months !== 'number' || !Number.isInteger(months) || months < MIN_PROFILING_MONTHS || months > MAX_PROFILING_MONTHS) {
    throw new TokenRejectedError('ctx.crm.profilingMonths is not an integer from 1 to 36');
  }
  return Object.freeze({ contactData: crm['contactData'], margin: crm['margin'], profilingMonths: months });
}

/** Validates the `ctx` claim. */
function readContext(value: unknown, clusters: ReadonlySet<ClusterId>): StatsRequestContext {
  const ctx = asObject(value, 'ctx');
  const family = ctx['family'];
  if (family !== 'stats' && family !== 'crm') {
    throw new TokenRejectedError('ctx.family is not valid');
  }
  exactKeys(ctx, ['groupId', 'cluster', 'actor', 'places', 'um', 'lang', 'userLabels', 'customerData', 'family', ...(family === 'crm' ? ['crm'] : [])], 'ctx');
  const groupId = objectId(ctx['groupId'], 'ctx.groupId');
  const cluster = ctx['cluster'];
  if (cluster !== null && (typeof cluster !== 'string' || !clusters.has(cluster))) {
    throw new TokenRejectedError('ctx.cluster is not a configured cluster');
  }
  const actor = asObject(ctx['actor'], 'ctx.actor');
  exactKeys(actor, ['kind', 'id', 'role'], 'ctx.actor');
  const kind = actor['kind'];
  if (kind !== 'user' && kind !== 'mcp') {
    throw new TokenRejectedError('ctx.actor.kind is not valid');
  }
  const role = actor['role'];
  if (!(STATS_ROLES as readonly unknown[]).includes(role)) {
    throw new TokenRejectedError('ctx.actor.role is not valid');
  }
  if (family === 'crm' && (kind !== 'user' || !(CRM_ROLES as readonly unknown[]).includes(role))) {
    throw new TokenRejectedError('a crm token is for a user of role SA, CA or PA');
  }
  const places = ctx['places'];
  let scope: 'all' | readonly string[];
  if (places === 'all') {
    scope = 'all';
  } else {
    if (!Array.isArray(places) || places.length < 1 || places.length > MAX_PLACES) {
      throw new TokenRejectedError(`ctx.places must be "all" or have 1 to ${MAX_PLACES} entries`);
    }
    const placeIds = places.map((place) => objectId(place, 'ctx.places entry'));
    if (new Set(placeIds).size !== placeIds.length) {
      throw new TokenRejectedError('ctx.places has duplicates');
    }
    scope = Object.freeze(placeIds);
  }
  if (typeof ctx['um'] !== 'boolean') {
    throw new TokenRejectedError('ctx.um is not a boolean');
  }
  if (family === 'crm' && ctx['um']) {
    throw new TokenRejectedError('a crm token never has the UM mode');
  }
  const lang = ctx['lang'];
  if (typeof lang !== 'string' || !LANG.test(lang)) {
    throw new TokenRejectedError('ctx.lang is not a language code');
  }
  const userLabels = ctx['userLabels'];
  if (!(USER_LABELS as readonly unknown[]).includes(userLabels)) {
    throw new TokenRejectedError('ctx.userLabels is not valid');
  }
  const customerData = ctx['customerData'];
  if (!(CUSTOMER_DATA as readonly unknown[]).includes(customerData)) {
    throw new TokenRejectedError('ctx.customerData is not valid');
  }
  if (customerData === 'aggregate' && userLabels === 'full') {
    throw new TokenRejectedError('ctx.customerData aggregate needs userLabels userName');
  }
  return Object.freeze({
    family,
    crm: family === 'crm' ? readCrm(ctx['crm']) : null,
    groupId,
    cluster,
    actor: Object.freeze({ kind, id: objectId(actor['id'], 'ctx.actor.id'), role: role as StatsRole }),
    places: scope,
    um: ctx['um'],
    lang,
    userLabels: userLabels as UserLabels,
    customerData: customerData as CustomerData,
  });
}

/**
 * Creates the verifier of the internal token: `base64url(header).base64url(payload).base64url(signature)`, signed with
 * Ed25519 over the first two segments. Every check is strict (allowlists everywhere, no unknown key, no unknown `kid`),
 * the token is bound to one request (method, target and body hash) and to one use (`jti` remembered until it expires).
 *
 * @param options Keys, configured clusters, clock and cache capacity.
 * @returns The verifier.
 */
export function createTokenVerifier(options: TokenVerifierOptions): TokenVerifier {
  const capacity = options.maxJtis ?? MAX_REMEMBERED_JTIS;
  const maxTokenLength = options.maxTokenLength ?? MAX_TOKEN_LENGTH;
  const seen = new Map<string, number>();
  let lastPurge = 0;

  const purge = (nowMs: number): void => {
    for (const [jti, until] of seen) {
      if (until <= nowMs) {
        seen.delete(jti);
      }
    }
    lastPurge = nowMs;
  };

  return {
    verify(request) {
      const nowMs = options.now();
      const match = request.authorization === undefined ? null : BEARER.exec(request.authorization);
      if (match === null) {
        throw new TokenRejectedError('missing or malformed Authorization header');
      }
      const token = match[1] as string;
      if (token.length > maxTokenLength) {
        throw new TokenRejectedError('token too long');
      }
      const segments = token.split('.');
      if (segments.length !== 3) {
        throw new TokenRejectedError('token does not have three segments');
      }
      const [headerPart, payloadPart, signaturePart] = segments as [string, string, string];

      const header = decodeObject(headerPart, 'header');
      exactKeys(header, ['alg', 'typ', 'kid'], 'header');
      if (header['alg'] !== 'EdDSA' || header['typ'] !== TOKEN_TYPE) {
        throw new TokenRejectedError('header alg or typ not allowed');
      }
      const kid = header['kid'];
      const key = typeof kid === 'string' ? options.keys.get(kid) : undefined;
      if (key === undefined) {
        throw new TokenRejectedError('kid is not a configured key');
      }

      if (!BASE64URL.test(signaturePart)) {
        throw new TokenRejectedError('signature is not base64url');
      }
      const signature = Buffer.from(signaturePart, 'base64url');
      if (signature.length !== 64 || !verify(null, Buffer.from(`${headerPart}.${payloadPart}`), key, signature)) {
        throw new TokenRejectedError('signature does not verify');
      }

      const payload = decodeObject(payloadPart, 'payload');
      exactKeys(payload, ['iss', 'aud', 'iat', 'exp', 'jti', 'req', 'ctx'], 'payload');
      if (payload['iss'] !== TOKEN_ISSUER || payload['aud'] !== TOKEN_AUDIENCE) {
        throw new TokenRejectedError('iss or aud not allowed');
      }
      const { iat, exp, jti } = payload;
      if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp)) {
        throw new TokenRejectedError('iat or exp is not an integer');
      }
      const lifetime = (exp as number) - (iat as number);
      if (lifetime < 1 || lifetime > MAX_LIFETIME_SECONDS) {
        throw new TokenRejectedError('lifetime out of range');
      }
      if ((iat as number) * 1000 > nowMs + CLOCK_TOLERANCE_MS) {
        throw new TokenRejectedError('iat is in the future');
      }
      const expiresMs = (exp as number) * 1000;
      if (expiresMs + CLOCK_TOLERANCE_MS < nowMs) {
        throw new TokenRejectedError('token expired');
      }
      if (typeof jti !== 'string' || !JTI.test(jti)) {
        throw new TokenRejectedError('jti is not valid');
      }

      const req = asObject(payload['req'], 'req');
      exactKeys(req, ['m', 'p', 'h'], 'req');
      const bodyHash = createHash('sha256').update(request.rawBody).digest('base64url');
      if (req['m'] !== request.method || req['p'] !== request.target || req['h'] !== bodyHash) {
        throw new TokenRejectedError('token is bound to a different request');
      }

      const context = readContext(payload['ctx'], options.clusters);

      if (seen.size >= capacity || nowMs - lastPurge > 10_000) {
        purge(nowMs);
      }
      if (seen.has(jti)) {
        throw new TokenRejectedError('jti already used');
      }
      if (seen.size >= capacity) {
        throw new ReplayCacheFullError();
      }
      seen.set(jti, expiresMs + CLOCK_TOLERANCE_MS);
      return context;
    },
  };
}
