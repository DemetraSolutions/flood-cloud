import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createBackofficeModules, createPartnerModule, createPublicApiModules } from '../../src/composition.ts';
import type { GroupJobRunner } from '../../src/shared/jobs/group-jobs.ts';
import type { StoreStreamHub, StoreStreamTiming } from '../../src/modules/store-events/store-events.hub.ts';
import type { UsageMeter } from '../../src/modules/api-keys/usage-meter.ts';
import type { IntegrationsDeps } from '../../src/integrations/index.ts';
import type { CervedHttpOptions } from '../../src/integrations/cerved/index.ts';
import type { MediaStorage } from '../../src/infrastructure/gcs/index.ts';
import { ensureIndexes } from '../../src/db/indexes.ts';
import { legacyPasswordHash } from '../../src/shared/security/legacy-password.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { generateSecret, hashSecret } from '../../src/shared/security/secrets.ts';
import { createSessionsRepository } from '../../src/modules/sessions/sessions.repository.ts';
import { createUsersRepository } from '../../src/modules/users/users.repository.ts';
import { checkAccount } from '../../src/modules/auth/account-state.ts';
import { createGroupsRepository } from '../../src/shared/security/scope/groups.repository.ts';
import type { RateLimiter } from '../../src/shared/security/rate-limit/rate-limiter.ts';
import type { RouteDefinition } from '../../src/shared/http/routes.ts';
import { newBrowserKey, signProof } from './dpop.ts';
import type { BrowserKey } from './dpop.ts';
import { memoryActivityLog, memoryRateLimiter } from './activity.ts';
import type { MemoryActivityLog } from './activity.ts';
import { memoryLogger, startApp, testConfig } from './app.ts';
import type { TestServer } from './app.ts';
import { seedIsolationCluster } from './isolation.ts';
import { legacyUser } from './legacy-fixtures.ts';
import type { IsolationCluster } from './isolation.ts';
import type { TestDatabases } from './mongo.ts';
import { COLLECTIONS } from '../../src/db/collections.ts';

/** Pepper of the fixtures' legacy password hashes (throw-away). */
export const TEST_PEPPER = randomBytes(16).toString('hex');

/** The password every seeded user has, as a legacy hash (throw-away value, valid for the policy). */
export const TEST_PASSWORD = `pw-${randomBytes(8).toString('hex')}-fixture`;

/** The legacy hash of a password, with the fixtures' pepper. */
export function hashWithTestPepper(password: string): string {
  return legacyPasswordHash(password, new Secret(TEST_PEPPER));
}

/** Tokens returned by the login and refresh. */
export interface Tokens {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: string;
  readonly sessionId: string;
}

/** A manually moved clock. */
export interface Clock {
  now(): number;
  advance(ms: number): void;
}

/** What a test may change in the proof that {@link Backoffice.userHeaders} signs. */
export interface ProofOptions {
  /** Sign with this key instead of the one of the token. */
  readonly key?: BrowserKey;
  /** `iat` in seconds since the epoch; by default the clock of the app. */
  readonly iat?: number;
  /** `htm` of the proof; by default the method of the request. */
  readonly method?: string;
  /** Path of the proof (`htu`) relative to `/v1`; by default the one of the request. */
  readonly path?: string;
  /** Token the proof is bound to (`ath`) instead of the presented one. */
  readonly boundTo?: string;
}

/** The app under test with the real backoffice modules over a throw-away MongoDB. */
export interface Backoffice {
  readonly app: TestServer;
  readonly cluster: IsolationCluster;
  readonly activity: MemoryActivityLog;
  readonly clock: Clock;
  /** `POST /v1/auth/login` with the given user name and password (the shared test password by default). */
  login(userName: string, password?: string, headers?: Record<string, string>): Promise<Response>;
  /** Logs in and returns the tokens (the response must be a 200). For the tests about the login, the sessions, the refresh and the passwords; every other test takes its tokens from {@link Backoffice.session}. */
  tokens(userName: string, headers?: Record<string, string>): Promise<Tokens>;
  /**
   * The tokens of a new session of a user, stored straight in the database with the repository of the sessions: the document a login would store (hashes of the tokens, expiries capped by the family, DPoP key bound as `jkt`), without the
   * login itself. The user is found as the login finds it and the state of the account is checked with the check of the login (`checkAccount`): who cannot sign in gets no session here either. No password is verified or hashed (a login of
   * a seeded user costs a full scrypt for the rehash of its legacy hash) and nothing of what a login leaves behind is written: no `auth.loginSucceeded` event, no `userCredentials` document, no login counter, no signal of the non-browser
   * guard. A test that needs any of those logs in with {@link Backoffice.tokens}.
   *
   * @param userName The user name, as typed at the login.
   * @returns The tokens, as the login returns them; the helper remembers their browser key.
   * @throws Error When the login would refuse the account (unknown user, employee, disabled or trashed user, missing or unavailable group): the message is the one of a refused {@link Backoffice.tokens}.
   */
  session(userName: string): Promise<Tokens>;
  /**
   * The `Authorization: DPoP` and `DPoP` headers of a request to `/v1` made with `accessToken`, signed with the key of the login that issued it (a token the helper does not know gets a fresh key).
   * For the requests a test builds by hand (uploads, wrong content types); `path` is relative to `/v1`.
   */
  userHeaders(method: string, path: string, accessToken: string, options?: ProofOptions): Record<string, string>;
  /** The browser key of the login (or refresh) that issued a token; a token the helper does not know gets a fresh key. */
  keyOf(token: string): BrowserKey;
  /**
   * A request to `/v1`. With an access token it carries `Authorization: DPoP` and a proof of the key of that token (a store key, `fc_sk_…`, is sent as a plain `Bearer`). The login and the refresh carry their own proof (a new key at each login, the key of the
   * refresh token at each refresh) and the helper remembers the key of the tokens they return.
   */
  call(method: string, path: string, accessToken: string | undefined, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /** A request to `/public/v1` with an `X-Api-Key` (none when `apiKey` is `undefined`); the body of the response is not read. */
  publicCall(method: string, path: string, apiKey: string | undefined, headers?: Record<string, string>, body?: unknown): Promise<Response>;
  /** The usage meter of the public API (never started here: a test calls `flush`). */
  readonly meter: UsageMeter;
  /** The executor of the background jobs of the groups (never started here: a request that creates a job kicks it, and a test waits for it with `idle`). */
  readonly jobs: GroupJobRunner;
  /** The events streams of the servers of the points of sale held by this app. */
  readonly storeStream: StoreStreamHub;
  /** Events of the application logger (parsed lines). */
  readonly logEvents: Array<Record<string, unknown>>;
  /** Stops the server and waits for the index creations the requests started without waiting for them, so that the databases can be dropped. */
  close(): Promise<void>;
}

/** User names of the isolation cluster: `user-<n>` with n padded to three digits. */
export const userName = (id: ObjectId): string => `user-${String(parseInt(id.toHexString().slice(2), 16)).padStart(3, '0')}`;

/** Options of {@link startBackoffice}. */
export interface BackofficeOptions {
  /** Environment overrides for the configuration. */
  readonly env?: Record<string, string | undefined>;
  /** Limiter to use; a generous in-memory one by default. */
  readonly rateLimiter?: RateLimiter;
  /** Extra routes mounted on `/v1` next to the real ones. */
  readonly extraRoutes?: readonly RouteDefinition[];
  /** The times and the random numbers of the events streams; the real ones by default. */
  readonly storeStream?: { readonly timing?: Partial<StoreStreamTiming>; readonly random?: () => number };
  /** The media storage; none (the upload answers 503) by default. */
  readonly mediaStorage?: MediaStorage | null;
  /** The `fetch`, timeout and size limit of the calls to Cerved (its base URL and key are set through `env`). */
  readonly cervedHttp?: CervedHttpOptions;
  /** The `fetch`, timeout and size limit of the calls to every provider of the integrations module (their base URLs and keys are set through `env`); `cervedHttp` is the same for Cerved alone. */
  readonly integrationsHttp?: IntegrationsDeps['http'];
}

/** Thresholds high enough for tests that are not about rate limits. */
const GENEROUS = {
  RATE_LIMIT_LOGIN_PER_USERNAME: '100000',
  RATE_LIMIT_LOGIN_PER_IP: '100000',
  RATE_LIMIT_REFRESH_PER_IP: '100000',
  RATE_LIMIT_API_PER_USER: '100000',
  RATE_LIMIT_API_PER_USER_HOUR: '1000000',
  RATE_LIMIT_API_PER_USER_DAY: '10000000',
  RATE_LIMIT_USER_CREDENTIALS_PER_USER: '100000',
  RATE_LIMIT_UNAUTHENTICATED_PER_IP: '100000',
  RATE_LIMIT_API_PER_STORE: '100000',
  RATE_LIMIT_STORE_ACTIVATION_PER_IP: '100000',
  RATE_LIMIT_STORE_KEY_ADMIN_PER_USER: '100000',
  RATE_LIMIT_API_KEY_ADMIN_PER_USER: '100000',
  RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER: '100000',
  RATE_LIMIT_COUNTRIES_ADMIN_PER_USER: '100000',
  RATE_LIMIT_TRASH_ADMIN_PER_USER: '100000',
  RATE_LIMIT_BULK_WRITE_PER_USER: '100000',
  RATE_LIMIT_COMPUTED_SORT_PER_USER: '100000',
  RATE_LIMIT_HOME_PER_USER: '100000',
  RATE_LIMIT_ACTIVATIONS_ADMIN_PER_USER: '100000',
  RATE_LIMIT_ACTIVATIONS_EXPORT_PER_USER: '100000',
  RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP: '100000',
  RATE_LIMIT_PARTNER_TOKEN_PER_IP: '100000',
  RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR: '100000',
  RATE_LIMIT_PARTNER_GROUP_PER_MINUTE: '100000',
  RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER: '100000',
  PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000',
  PARTNER_API_DEFAULT_DAILY_QUOTA: '1000000',
  // The QR codes of the tables (step PG2): a key generated for this run, never a value of the repository.
  TABLE_QR_KEK: randomBytes(32).toString('base64url'),
  TABLE_QR_KEK_ID: 'test-kek',
  TABLE_QR_BASE_URL: 'https://pay.example.test/t',
};

/**
 * Seeds the isolation cluster (every user with {@link TEST_PASSWORD}), applies the indexes and
 * starts the app with the real modules.
 *
 * @param ctx Throw-away databases.
 * @param options Environment, limiter and extra routes.
 */
export async function startBackoffice(ctx: TestDatabases, options: BackofficeOptions = {}): Promise<Backoffice> {
  await ensureIndexes(ctx.databases, COLLECTIONS);
  const cluster = await seedIsolationCluster(ctx.databases);
  await ctx.databases.common().collection('users').updateMany({}, { $set: { password: hashWithTestPepper(TEST_PASSWORD) } });
  let current = Date.now();
  const clock: Clock = { now: () => current, advance: (ms) => void (current += ms) };
  const activity = memoryActivityLog();
  const env = { LEGACY_PASSWORD_PEPPER: TEST_PEPPER, ...GENEROUS, ...options.env };
  const config = testConfig(env);
  const logs = memoryLogger();
  const rateLimiter = options.rateLimiter ?? memoryRateLimiter();
  const modules = createBackofficeModules({ config, databases: ctx.databases, activityLog: activity, logger: logs.logger, now: clock.now, rateLimiter, mediaStorage: options.mediaStorage ?? null, ...(options.storeStream === undefined ? {} : { storeStream: options.storeStream }), ...(options.cervedHttp === undefined && options.integrationsHttp === undefined ? {} : { integrationsHttp: { ...(options.cervedHttp === undefined ? {} : { cerved: options.cervedHttp }), ...options.integrationsHttp } }) });
  const publicApi = createPublicApiModules({ config, databases: ctx.databases, activityLog: activity, logger: logs.logger, rateLimiter, catalog: modules.catalog, crm: modules.crm, now: clock.now });
  const app = await startApp(
    {
      config,
      logger: logs.logger,
      activityLog: activity,
      now: clock.now,
      rateLimiter,
      routes: { v1: [...modules.routes, ...(options.extraRoutes ?? [])], public: publicApi.routes },
      authenticate: { v1: modules.authenticate, store: modules.authenticateStore, public: publicApi.authenticate },
      groupAccess: { groups: modules.groups },
      partner: createPartnerModule({ config, databases: ctx.databases, activityLog: activity, rateLimiter, logger: logs.logger, now: clock.now }),
      mcp: modules.mcp,
      ...(modules.oauth === undefined ? {} : { oauth: modules.oauth }),
      securityPolicy: modules.securityPolicy,
      ...(modules.nonBrowserGuard === undefined ? {} : { nonBrowserGuard: modules.nonBrowserGuard }),
    },
    env,
  );
  const keys = new Map<string, BrowserKey>();
  const keyOf = (token: string): BrowserKey => {
    let key = keys.get(token);
    if (key === undefined) {
      key = newBrowserKey();
      keys.set(token, key);
    }
    return key;
  };
  const nowSeconds = (): number => Math.floor(clock.now() / 1000);
  const userHeaders: Backoffice['userHeaders'] = (method, path, accessToken, options = {}) => ({
    authorization: `DPoP ${accessToken}`,
    dpop: signProof(options.key ?? keyOf(accessToken), {
      method: options.method ?? method,
      path: `/v1${options.path ?? path}`,
      iat: options.iat ?? nowSeconds(),
      accessToken: options.boundTo ?? accessToken,
    }),
  });
  const call: Backoffice['call'] = async (method, path, accessToken, body, headers = {}) => {
    const refreshToken = (body as { refreshToken?: unknown } | undefined)?.refreshToken;
    const issuing = accessToken === undefined && method === 'POST' && (path === '/auth/login' || path === '/auth/refresh');
    const key = path === '/auth/refresh' && typeof refreshToken === 'string' ? keyOf(refreshToken) : newBrowserKey();
    const proof = (): Record<string, string> => ({
      dpop: signProof(key, { method, path: `/v1${path}`, iat: nowSeconds(), ...(path === '/auth/refresh' && typeof refreshToken === 'string' ? { refreshToken } : {}) }),
    });
    const response = await fetch(`${app.baseUrl}/v1${path}`, {
      method,
      headers: {
        ...(accessToken === undefined ? (issuing ? proof() : {}) : accessToken.startsWith('fc_sk_') ? { authorization: `Bearer ${accessToken}` } : userHeaders(method, path, accessToken)),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (issuing && response.status === 200) {
      const issued = ((await response.clone().json()) as { data: Tokens }).data;
      keys.set(issued.accessToken, key);
      keys.set(issued.refreshToken, key);
    }
    return response;
  };
  const publicCall: Backoffice['publicCall'] = (method, path, apiKey, headers = {}, body) =>
    fetch(`${app.baseUrl}/public/v1${path}`, {
      method,
      headers: { ...(apiKey === undefined ? {} : { 'x-api-key': apiKey }), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const sessions = createSessionsRepository(ctx.databases);
  const users = createUsersRepository(ctx.databases);
  const groups = createGroupsRepository(ctx.databases);
  const session: Backoffice['session'] = async (name) => {
    const record = await users.findByUsernameForLogin(name);
    const denial = await checkAccount(record?.user ?? null, groups);
    if (record === null || denial !== null) {
      throw new Error(`login of ${name} answered 401 (${String(denial)}, no session stored)`);
    }
    // The same pair the login issues (`issue` of the authentication service): no expiry goes beyond the family.
    const now = new Date(clock.now());
    const familyExpiresAt = new Date(now.getTime() + config.sessionMaxTtlSeconds * 1000);
    const cap = (seconds: number): Date => new Date(Math.min(now.getTime() + seconds * 1000, familyExpiresAt.getTime()));
    const accessToken = generateSecret('fc_at_');
    const refreshToken = generateSecret('fc_rt_');
    const key = newBrowserKey();
    const stored = await sessions.create({
      userId: ObjectId.createFromHexString(record.user.id),
      accessTokenHash: hashSecret(accessToken),
      accessExpiresAt: cap(config.accessTokenTtlSeconds),
      refreshTokenHash: hashSecret(refreshToken),
      refreshExpiresAt: cap(config.refreshIdleTtlSeconds),
      familyExpiresAt,
      userAgent: 'node',
      ip: '127.0.0.1',
      jkt: key.jkt,
      now,
    });
    keys.set(accessToken, key);
    keys.set(refreshToken, key);
    return { accessToken, accessTokenExpiresAt: stored.accessExpiresAt.toISOString(), refreshToken, refreshTokenExpiresAt: stored.refreshExpiresAt.toISOString(), sessionId: stored.id.toHexString() };
  };
  const login: Backoffice['login'] = (name, password = TEST_PASSWORD, headers) =>
    call('POST', '/auth/login', undefined, { username: name, password }, headers);
  return {
    app,
    cluster,
    activity,
    clock,
    logEvents: logs.events,
    login,
    session,
    call,
    userHeaders,
    keyOf,
    publicCall,
    meter: publicApi.meter,
    jobs: modules.jobs,
    storeStream: modules.storeStream,
    tokens: async (name, headers) => {
      const response = await login(name, TEST_PASSWORD, headers);
      if (response.status !== 200) {
        throw new Error(`login of ${name} answered ${String(response.status)}`);
      }
      return ((await response.json()) as { data: Tokens }).data;
    },
    close: async () => {
      // The streams end with their last event before the server is closed, and the change stream is closed before the databases are dropped.
      await modules.storeStream.stop();
      await app.close();
      // The index creations the requests did not wait for: one that ends after the test dropped its databases would create them again and leave them behind.
      await modules.indexWork.idle();
    },
  };
}

let nextUser = 100;

/**
 * Adds a user of the first group with the shared test password (an SA unless overridden), so that a
 * test can change it without disturbing the others.
 *
 * @param ctx Throw-away databases.
 * @param office The running app (for the cluster).
 * @param overrides Fields of the legacy document to change.
 * @returns The id and the user name.
 */
export async function addUser(ctx: TestDatabases, office: Pick<Backoffice, 'cluster'>, overrides: Document = {}): Promise<{ id: ObjectId; name: string }> {
  const group = office.cluster.groups[0]!;
  const user = legacyUser(nextUser++, { role: 'SA', groupId: group.groupId, dealerId: group.dealerId, password: hashWithTestPepper(TEST_PASSWORD), ...overrides });
  await ctx.databases.common().collection('users').insertOne(user);
  return { id: user['_id'] as ObjectId, name: user['userName'] as string };
}
