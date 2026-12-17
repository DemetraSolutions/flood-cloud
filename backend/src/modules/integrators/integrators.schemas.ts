import { MAX_CURSOR_LENGTH, MAX_LIMIT } from '../../shared/http/list.ts';
import { MAX_ALLOWLIST_ENTRIES, parseAllowlistEntry } from '../../shared/security/ip-allowlist.ts';
import { isEcCoordinate } from '../../shared/security/dpop.ts';
import { INTEGRATOR_PERMISSIONS } from '../../shared/security/rbac/integrator-permissions.ts';
import { PUBLIC_API_MAX_DAILY_QUOTA, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE, PUBLIC_API_MIN_LIMIT } from '../../shared/security/public-api-limits.ts';
import type { RequestHandler } from 'express';
import { array, email, enumOf, integer, integerString, isoDate, nullable, object, objectId, optional, personName, refine, string, transform } from '../../shared/validation/schema.ts';
import { validate } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';

/** Body limit of the writes of the integrators and their grants: a few short fields and, for a key, a JWK of two coordinates. */
export const INTEGRATOR_BODY_LIMIT = '16kb';

/** Longest name, and longest legal name, of an integrator. */
export const MAX_INTEGRATOR_NAME = 100;
export const MAX_INTEGRATOR_LEGAL_NAME = 200;

/** Most places one grant can name. */
export const MAX_GRANT_PLACES = 100;

const KID = /^[A-Za-z0-9_-]{16}$/;
const TERMS_VERSION = /^[A-Za-z0-9._-]{1,32}$/;

/** The password of the user, asked again: sent as typed, never normalized or trimmed. */
const password = () => string({ min: 1, max: 1024, normalize: false });

const permissions = () => array(enumOf(INTEGRATOR_PERMISSIONS), { min: 1, max: INTEGRATOR_PERMISSIONS.length, unique: true });

/** One address or one range of the allowlist, as written (`203.0.113.0/24`), normalized to lower case. */
const allowlistEntry = () =>
  transform(
    string({ min: 1, max: 64, trim: true }),
    (text) => (parseAllowlistEntry(text) === null ? undefined : text.toLowerCase()),
    'format',
  );

const ipAllowlist = () => nullable(refine(array(allowlistEntry(), { min: 1, max: MAX_ALLOWLIST_ENTRIES }), (entries) => entries.flatMap((entry, index) => (entries.indexOf(entry) === index ? [] : [String(index)])), 'incorrect'));

const limits = () =>
  nullable(
    object({
      perMinute: integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE }),
      perDay: integer({ min: PUBLIC_API_MIN_LIMIT, max: PUBLIC_API_MAX_DAILY_QUOTA }),
    }),
  );

/** Body of `POST /v1/integrators`: the registry data, the most a group may grant, the optional restrictions and the password of the PSA. A key is added afterwards. */
export const createIntegratorBody = object({
  name: personName(MAX_INTEGRATOR_NAME),
  legalName: personName(MAX_INTEGRATOR_LEGAL_NAME),
  securityContact: email(),
  termsVersion: string({ min: 1, max: 32, pattern: TERMS_VERSION }),
  maxPermissions: permissions(),
  ipAllowlist: optional(ipAllowlist()),
  limits: optional(limits()),
  password: password(),
});

/** Validated body of the creation of an integrator. */
export type CreateIntegratorBody = Infer<typeof createIntegratorBody>;

/**
 * Body of `PATCH /v1/integrators/{integratorId}` (JSON Merge Patch): any of the fields of the creation but the password; `ipAllowlist: null` removes the restriction and `limits: null` goes back to the defaults. At least one field. A new `termsVersion`
 * records the acceptance of the new terms now.
 */
export const patchIntegratorBody = refine(
  object({
    name: optional(personName(MAX_INTEGRATOR_NAME)),
    legalName: optional(personName(MAX_INTEGRATOR_LEGAL_NAME)),
    securityContact: optional(email()),
    termsVersion: optional(string({ min: 1, max: 32, pattern: TERMS_VERSION })),
    maxPermissions: optional(permissions()),
    ipAllowlist: optional(ipAllowlist()),
    limits: optional(limits()),
    password: optional(password()),
  }),
  (value) => (Object.keys(value).filter((key) => key !== 'password').length === 0 ? [''] : []),
  'required',
);

/** Validated body of the modification of an integrator. */
export type PatchIntegratorBody = Infer<typeof patchIntegratorBody>;

/** A coordinate of the point of a public key: 32 bytes in canonical base64url. */
const coordinate = (): Schema<string, false> =>
  transform(
    string({ min: 1, max: 64, normalize: false }),
    (text) => (isEcCoordinate(text) ? text : undefined),
    'format',
  );

/**
 * Body of `POST /v1/integrators/{integratorId}/keys`: the public key as a JWK (EC, P-256, only the public members: `d` or any other member is refused), its end (at most two years from now: the service holds the clock) and the password
 * of the PSA. `use`, `alg` and `kid` may be sent, with `sig` and `ES256` only; the identifier of the key is always chosen by the server.
 */
export const addIntegratorKeyBody = object({
  jwk: object({
    kty: enumOf(['EC']),
    crv: enumOf(['P-256']),
    x: coordinate(),
    y: coordinate(),
    use: optional(enumOf(['sig'])),
    alg: optional(enumOf(['ES256'])),
    kid: optional(string({ min: 1, max: 128, normalize: false })),
  }),
  expiresAt: isoDate(),
  password: password(),
});

/** Validated body of the addition of a key. */
export type AddIntegratorKeyBody = Infer<typeof addIntegratorKeyBody>;

/** Body of the operations that only ask the password again (suspend, reactivate, revoke). */
export const passwordBody = object({ password: password() });

/** Validated body of an operation that asks the password again. */
export type PasswordBody = Infer<typeof passwordBody>;

/** Path parameters of the routes on one integrator. */
export const integratorParams = object({ integratorId: objectId() });

/** Path parameters of the routes on one key of an integrator. */
export const integratorKeyParams = object({ integratorId: objectId(), kid: string({ min: 16, max: 16, pattern: KID, normalize: false }) });

/** Query of `GET /v1/integrators`: the page size, the cursor, the sort, a search in the names and the status. */
export const integratorsQuery = object({
  limit: optional(integerString({ min: 1, max: MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  sort: optional(enumOf(['createdAt', '-createdAt', 'name', '-name'])),
  q: optional(string({ min: 1, max: 64, trim: true })),
  status: optional(enumOf(['active', 'suspended', 'revoked'])),
});

/** Validated query of the registry of the integrators. */
export type IntegratorsQuery = Infer<typeof integratorsQuery>;

/** Query of `GET /v1/groups/{groupId}/available-integrators`: the page size, the cursor and a search in the names. */
export const availableIntegratorsQuery = object({
  limit: optional(integerString({ min: 1, max: MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  q: optional(string({ min: 1, max: 64, trim: true })),
});

/** Validated query of the integrators a group may choose. */
export type AvailableIntegratorsQuery = Infer<typeof availableIntegratorsQuery>;

const placeIds = () => nullable(array(objectId(), { min: 1, max: MAX_GRANT_PLACES }));

/**
 * Body of `POST /v1/groups/{groupId}/integrator-grants`: the integrator, what it is granted (a subset of its maximum: the service checks it), the places (`null` or left out: every place of the group) and, only for the PSA and the
 * dealers who act for the group, their password.
 */
export const createGrantBody = object({
  integratorId: objectId(),
  permissions: permissions(),
  placeIds: optional(placeIds()),
  password: optional(password()),
});

/** Validated body of the creation of a grant. */
export type CreateGrantBody = Infer<typeof createGrantBody>;

/** Body of `PATCH /v1/groups/{groupId}/integrator-grants/{grantId}`: the permissions and/or the places, at least one; the password for the PSA and the dealers. */
export const patchGrantBody = refine(
  object({ permissions: optional(permissions()), placeIds: optional(placeIds()), password: optional(password()) }),
  (value) => (value.permissions === undefined && value.placeIds === undefined ? [''] : []),
  'required',
);

/** Validated body of the modification of a grant. */
export type PatchGrantBody = Infer<typeof patchGrantBody>;

/** Body of `POST .../integrator-grants/{grantId}/revoke`: empty, or the password of the PSA or the dealer who acts for the group. */
export const revokeGrantBody = object({ password: optional(password()) });

/** Validated body of the revocation of a grant. */
export type RevokeGrantBody = Infer<typeof revokeGrantBody>;

/** Validates the body of the revocation of a grant (no body is `{}`) and keeps it for `inputOf<RevokeGrantBody>(res, 'body')`. */
export const validateRevokeGrantBody: RequestHandler = (req, res, next) => {
  res.locals.input = { ...res.locals.input, body: validate(revokeGrantBody, req.body ?? {}, '(body)') };
  next();
};

/** Body of `POST .../integrator-grants/{grantId}/acknowledgement`: empty, any field is refused. */
export const acknowledgeGrantBody = object({});

/** Validates that the acknowledgement of a grant has no body (no body is `{}`), 422 on any field. */
export const validateAcknowledgeGrantBody: RequestHandler = (req, res, next) => {
  res.locals.input = { ...res.locals.input, body: validate(acknowledgeGrantBody, req.body ?? {}, '(body)') };
  next();
};

/** Path parameters of the routes on one grant; the group was already verified by the route. */
export const grantParams = object({ grantId: objectId() }, { allowUnknown: true });

/** Query of `GET /v1/groups/{groupId}/integrator-grants`: the page size, the cursor and the status. */
export const grantsQuery = object({
  limit: optional(integerString({ min: 1, max: MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  status: optional(enumOf(['active', 'revoked'])),
  pendingAcknowledgement: optional(enumOf(['true'] as const)),
});

/** Validated query of the grants of a group. */
export type GrantsQuery = Infer<typeof grantsQuery>;
