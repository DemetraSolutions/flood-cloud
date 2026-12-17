import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { dpopTokenHash } from '../../src/shared/security/dpop.ts';
import type { DpopJwk } from '../../src/shared/security/dpop.ts';
import { newBrowserKey, signProof, TEST_API_PUBLIC_BASE_URL } from './dpop.ts';
import type { BrowserKey } from './dpop.ts';
import { TEST_PASSWORD } from './backoffice.ts';
import type { Backoffice, BackofficeOptions, Clock } from './backoffice.ts';
import { startPlacesWorld } from './places.ts';
import type { PlacesWorld } from './places.ts';
import type { TestDatabases } from './mongo.ts';

/** The URL of the token endpoint the assertions are addressed to. */
export const TEST_TOKEN_URL = `${TEST_API_PUBLIC_BASE_URL}/partner/v1/oauth/token`;

/** An integrator key pair made at runtime (never stored in the repository). */
export interface IntegratorKey {
  readonly privateKey: KeyObject;
  readonly jwk: DpopJwk;
}

/** Generates a fresh P-256 key of an integrator. */
export function newIntegratorKey(): IntegratorKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y } = publicKey.export({ format: 'jwk' });
  return { privateKey, jwk: { kty, crv, x, y } as DpopJwk };
}

/** What a test may change in an assertion. */
export interface AssertionOptions {
  readonly kid: string;
  readonly integratorId: string;
  readonly now: number;
  readonly aud?: unknown;
  readonly exp?: unknown;
  readonly iat?: unknown;
  readonly jti?: unknown;
  readonly sub?: unknown;
  readonly alg?: string;
  readonly header?: Record<string, unknown>;
  readonly claims?: Record<string, unknown>;
  /** Sign with this key instead of the given one. */
  readonly signWith?: IntegratorKey;
}

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/** Signs a client assertion (ES256) with the key of an integrator. */
export function signAssertion(key: IntegratorKey, options: AssertionOptions): string {
  const header = { alg: options.alg ?? 'ES256', typ: 'JWT', kid: options.kid, ...options.header };
  const payload = {
    iss: options.integratorId,
    sub: options.sub ?? options.integratorId,
    aud: options.aud ?? TEST_TOKEN_URL,
    exp: options.exp ?? options.now + 30,
    iat: options.iat ?? options.now,
    jti: options.jti ?? randomBytes(18).toString('base64url'),
    ...options.claims,
  };
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(input, 'ascii'), { key: (options.signWith ?? key).privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

/** An integrator registered through the management routes, with its key. */
export interface RegisteredIntegrator {
  readonly id: string;
  readonly kid: string;
  readonly key: IntegratorKey;
}

/** The world of the partner tests: the places world (the cluster, the actors) with the helpers every partner test needs. */
export interface PartnerWorld extends PlacesWorld {
  /** Creates an integrator and one key through `/v1` as the PSA, the way the backoffice does (the responses must be 201). */
  register(overrides?: Record<string, unknown>, expiresInDays?: number): Promise<RegisteredIntegrator>;
  /** Grants a group (by index of the cluster) to an integrator as the SA of the group (the response must be 201); returns the id of the grant. */
  grant(integratorId: string, groupIndex: number, body?: Record<string, unknown>): Promise<string>;
  /** The stored document of an integrator. */
  storedIntegrator(id: string): Promise<Document | null>;
}

/** Starts the places world with the helpers of the partner API. */
export async function startPartnerWorld(ctx: TestDatabases, options: BackofficeOptions = {}): Promise<PartnerWorld> {
  return withPartnerHelpers(ctx, await startPlacesWorld(ctx, options));
}

/** Adds the helpers of the partner API to a world that is already running (the places world, or a richer one such as the store world). */
export function withPartnerHelpers<W extends PlacesWorld>(ctx: TestDatabases, world: W): W & PartnerWorld {
  const psa = world.office.cluster.psa;
  return {
    ...world,
    register: async (overrides = {}, expiresInDays = 365) => {
      const created = await world.as.call(psa, 'POST', '/integrators', {
        name: `Integrator ${randomBytes(4).toString('hex')}`,
        legalName: 'Fixture Integrations S.r.l.',
        securityContact: 'security@fixture.example.test',
        termsVersion: '2026-01',
        maxPermissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'],
        password: TEST_PASSWORD,
        ...overrides,
      });
      if (created.status !== 201) {
        throw new Error(`integrator creation answered ${String(created.status)}: ${JSON.stringify(created.body)}`);
      }
      const id = created.body.data.id as string;
      const key = newIntegratorKey();
      const added = await world.as.call(psa, 'POST', `/integrators/${id}/keys`, { jwk: key.jwk, expiresAt: new Date(world.office.clock.now() + expiresInDays * 86_400_000).toISOString(), password: TEST_PASSWORD });
      if (added.status !== 201) {
        throw new Error(`key addition answered ${String(added.status)}: ${JSON.stringify(added.body)}`);
      }
      return { id, kid: added.body.data.kid as string, key };
    },
    grant: async (integratorId, groupIndex, body = {}) => {
      const group = world.group(groupIndex);
      const made = await world.as.call(group.sa, 'POST', `/groups/${group.groupId.toHexString()}/integrator-grants`, { integratorId, permissions: ['tableBills:read'], ...body });
      if (made.status !== 201) {
        throw new Error(`grant creation answered ${String(made.status)}: ${JSON.stringify(made.body)}`);
      }
      return made.body.data.id as string;
    },
    storedIntegrator: (id) => ctx.databases.common().collection('integrators').findOne({ _id: new ObjectId(id) }),
  };
}

/** The result of a token request. */
export interface TokenResult {
  readonly response: Response;
  readonly body: Record<string, unknown>;
  readonly accessToken: string | null;
  readonly dpopKey: BrowserKey;
}

/** Options of {@link requestToken}. */
export interface TokenRequestOptions {
  readonly assertion?: string;
  readonly assertionOptions?: Partial<AssertionOptions>;
  readonly params?: Record<string, string>;
  readonly omit?: readonly string[];
  readonly dpopKey?: BrowserKey;
  /** The `DPoP` header: `null` leaves it out; a string replaces the signed one. */
  readonly dpop?: string | null;
  readonly headers?: Record<string, string>;
}

/** Asks for a token the way an integrator does: a signed assertion and a DPoP proof. */
export async function requestToken(office: Pick<Backoffice, 'app' | 'clock'>, integrator: RegisteredIntegrator, options: TokenRequestOptions = {}): Promise<TokenResult> {
  const now = Math.floor(office.clock.now() / 1000);
  const dpopKey = options.dpopKey ?? newBrowserKey();
  const assertion = options.assertion ?? signAssertion(integrator.key, { kid: integrator.kid, integratorId: integrator.id, now, ...options.assertionOptions });
  const params: Record<string, string> = {
    grant_type: 'client_credentials',
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: assertion,
    ...options.params,
  };
  for (const name of options.omit ?? []) {
    delete params[name];
  }
  const dpop = options.dpop === undefined ? signProof(dpopKey, { method: 'POST', path: '/partner/v1/oauth/token', iat: now }) : options.dpop;
  const response = await fetch(`${office.app.baseUrl}/partner/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(dpop === null ? {} : { dpop }), ...options.headers },
    body: new URLSearchParams(params).toString(),
  });
  const body = (await response.json()) as Record<string, unknown>;
  return { response, body, accessToken: typeof body['access_token'] === 'string' ? body['access_token'] : null, dpopKey };
}

/** A token of an integrator, for the tests of the routes. */
export async function issueToken(office: Pick<Backoffice, 'app' | 'clock'>, integrator: RegisteredIntegrator): Promise<{ readonly token: string; readonly key: BrowserKey }> {
  const result = await requestToken(office, integrator);
  if (result.accessToken === null) {
    throw new Error(`token request answered ${String(result.response.status)}`);
  }
  return { token: result.accessToken, key: result.dpopKey };
}

/** A request to `/partner/v1` with a token and a proof of its key. */
export function partnerCall(office: Pick<Backoffice, 'app' | 'clock'>, method: string, path: string, credentials: { readonly token: string; readonly key: BrowserKey } | undefined, headers: Record<string, string> = {}, clock: Pick<Clock, 'now'> = office.clock): Promise<Response> {
  return fetch(`${office.app.baseUrl}/partner/v1${path}`, {
    method,
    headers: {
      ...(credentials === undefined ? {} : { authorization: `DPoP ${credentials.token}`, dpop: signProof(credentials.key, { method, path: `/partner/v1${path}`, iat: Math.floor(clock.now() / 1000), accessToken: credentials.token }) }),
      ...headers,
    },
  });
}

/** The `ath` of a token, for a test that forges a proof. */
export const athOf = (token: string): string => dpopTokenHash(token);

/** A random object id as hexadecimal text. */
export const randomId = (): string => new ObjectId().toHexString();
