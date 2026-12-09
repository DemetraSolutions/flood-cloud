import { createHash, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** Issuer the statistics service expects in every token. */
export const STATS_TOKEN_ISSUER = 'flood-cloud-backend';
/** Audience of the token: the statistics service. */
export const STATS_TOKEN_AUDIENCE = 'flood-cloud-stats-service';
/** Header `typ` of the token. */
export const STATS_TOKEN_TYPE = 'fc-stats+jwt';
/** Lifetime of a token in seconds: it is made for one request, so it only has to outlive the clock skew (the service accepts at most 60). */
export const STATS_TOKEN_LIFETIME_SECONDS = 30;
/** Most places the token may carry (the limit of the service). */
export const STATS_TOKEN_MAX_PLACES = 1000;
/** The roles that may reach the statistics (the ones the service accepts in the token). */
export const STATS_ROLES = ['PSA', 'D', 'SA', 'CA', 'PA'] as const;

/** A role that may reach the statistics. */
export type StatsRole = (typeof STATS_ROLES)[number];

/** The family of a token: the service accepts a `stats` token only on the routes of the statistics and a `crm` token only on the routes of the CRM, so one cannot be used for the other. */
export const STATS_FAMILIES = ['stats', 'crm'] as const;

/** A family of internal tokens. */
export type StatsFamily = (typeof STATS_FAMILIES)[number];

/** How the statistics service names the users (operators, table users, delivery users...) in an answer: `full` is "surname name" (the backoffice), `userName` is the user name only (every call of the MCP, so a model never reads a real name). */
export const USER_LABELS = ['full', 'userName'] as const;

/** A way of naming the users in an answer. */
export type UserLabels = (typeof USER_LABELS)[number];

/** Which data of the customers the statistics service may put in an answer: `full` (the backoffice, a session of the user) or `aggregate` (every other credential, an MCP client: never a name, an id or a figure of one customer). */
export const CUSTOMER_DATA = ['full', 'aggregate'] as const;

/** The data of the customers an answer may carry. */
export type CustomerData = (typeof CUSTOMER_DATA)[number];

/** What the backend decides about a CRM request and signs into its token (the client never says it): which contact-derived data the caller may see and the profiling window of the group. */
export interface CrmTokenPart {
  /** `true` when the caller also holds `contacts:read`: only then the service may use the contact-derived data (birthday, presence of an e-mail or a phone, points and cards). */
  readonly contactData: boolean;
  /** `true` when the caller also holds `stats:read`: only then the service may give the margin per customer. */
  readonly margin: boolean;
  /** Months of the profiling window of the group (1 to 36). */
  readonly profilingMonths: number;
}

/** The context the backend signs into the token: everything a statistics query may depend on, decided by the backend and never by the client. */
export interface StatsTokenContext {
  /** Group, 24 lowercase hexadecimal characters. */
  readonly groupId: string;
  /** Cluster of the group (the id the backend resolved), `null` for the default cluster of the statistics service. */
  readonly cluster: string | null;
  /** Who asks. */
  readonly actor: { readonly kind: 'user'; readonly id: string; readonly role: StatsRole };
  /** The places the actor may see: `'all'` for the whole group, otherwise 1 to {@link STATS_TOKEN_MAX_PLACES} distinct ids. */
  readonly places: 'all' | readonly string[];
  /** Whether the UM modality is on for this request. */
  readonly um: boolean;
  /** Two-letter language of the names in the answer. */
  readonly lang: string;
  /** How the users are named in the answer: `userName` for every call of the MCP, `full` for `/v1` and the CRM. Always signed, never chosen by the client. */
  readonly userLabels: UserLabels;
  /** Which data of the customers the answer may carry: `full` only for a session of the user, `aggregate` for every other credential. Always signed, derived from the credential and never chosen by the client; `aggregate` goes only with `userLabels: 'userName'`. */
  readonly customerData: CustomerData;
  /** The family of the token: `stats` for every route of the statistics, `crm` for the ones of the CRM. */
  readonly family: StatsFamily;
  /** What a CRM request may include: present exactly when the family is `crm` (and then `um` is `false`). */
  readonly crm?: CrmTokenPart;
}

/** What {@link StatsTokenSigner.sign} binds the token to. */
export interface StatsTokenRequest {
  /** HTTP method of the request to the service. */
  readonly method: string;
  /** Request target (path and query string) exactly as it is sent. */
  readonly path: string;
  /** The exact body that is sent: the token carries its hash. */
  readonly body: string;
  readonly context: StatsTokenContext;
}

/** Signer of the internal token of the statistics service. */
export interface StatsTokenSigner {
  /**
   * Signs a token bound to one request (method, path and the hash of the exact body) and to one use (a fresh `jti`).
   *
   * @param request What the token is bound to, and the context it carries.
   * @returns `base64url(header).base64url(payload).base64url(signature)`, to be sent as `Authorization: Bearer <token>`.
   * @throws {RangeError} If the context has no place, a repeated place or more than {@link STATS_TOKEN_MAX_PLACES} of them, `aggregate` customer data with the full names of the users (the service would refuse the token), or a family that does not fit its parts (`crm` without its part or with UM on, `stats` with a CRM part): a bug of the caller, the service would refuse the token.
   */
  sign(request: StatsTokenRequest): string;
}

/** Collaborators of {@link createStatsTokenSigner}. */
export interface StatsTokenSignerOptions {
  /** The Ed25519 private key. */
  readonly privateKey: KeyObject;
  /** Id of that key, as the service knows its public half (`^[a-z0-9-]{1,32}$`). */
  readonly keyId: string;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the token ids: a CSPRNG value of at least 22 URL-safe characters. Only a test replaces it. */
  readonly newId?: () => string;
}

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/**
 * Builds the signer of the internal token (`doc/Tasks.md` step ST4): an Ed25519 signature (`node:crypto`) over `header.payload`, with the claims the statistics service verifies one by one
 * (issuer, audience, 30 seconds of life, `jti`, the binding to the request and the context). The body hash is SHA-256 in base64url, the encoding the service compares.
 *
 * @param options Key, key id, clock and (for tests) the id generator.
 * @returns The signer.
 */
export function createStatsTokenSigner(options: StatsTokenSignerOptions): StatsTokenSigner {
  const newId = options.newId ?? ((): string => randomBytes(16).toString('base64url'));
  const header = encode({ alg: 'EdDSA', typ: STATS_TOKEN_TYPE, kid: options.keyId });
  return {
    sign: ({ method, path, body, context }) => {
      const { places } = context;
      if (places !== 'all' && (places.length < 1 || places.length > STATS_TOKEN_MAX_PLACES || new Set(places).size !== places.length)) {
        throw new RangeError(`The token carries "all" or 1 to ${String(STATS_TOKEN_MAX_PLACES)} distinct places`);
      }
      if (context.customerData === 'aggregate' && context.userLabels === 'full') {
        throw new RangeError('A token that never reads data of the customers names the users by user name only');
      }
      if ((context.family === 'crm') !== (context.crm !== undefined) || (context.family === 'crm' && context.um)) {
        throw new RangeError('The CRM part is present exactly in a CRM token, and a CRM token never carries the UM modality');
      }
      const iat = Math.floor(options.now() / 1000);
      const payload = encode({
        iss: STATS_TOKEN_ISSUER,
        aud: STATS_TOKEN_AUDIENCE,
        iat,
        exp: iat + STATS_TOKEN_LIFETIME_SECONDS,
        jti: newId(),
        req: { m: method, p: path, h: createHash('sha256').update(body, 'utf8').digest('base64url') },
        ctx: {
          groupId: context.groupId,
          cluster: context.cluster,
          actor: { kind: context.actor.kind, id: context.actor.id, role: context.actor.role },
          places,
          um: context.um,
          lang: context.lang,
          userLabels: context.userLabels,
          customerData: context.customerData,
          family: context.family,
          ...(context.crm === undefined ? {} : { crm: { contactData: context.crm.contactData, margin: context.crm.margin, profilingMonths: context.crm.profilingMonths } }),
        },
      });
      const signed = `${header}.${payload}`;
      return `${signed}.${sign(null, Buffer.from(signed), options.privateKey).toString('base64url')}`;
    },
  };
}
