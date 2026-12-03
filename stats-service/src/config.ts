import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { Secret } from './secret.ts';

/** Execution environments accepted for `APP_ENV` (the same set as the backend). */
export const APP_ENVS = ['development', 'production'] as const;

/** Execution environment of the process. */
export type AppEnv = (typeof APP_ENVS)[number];

/** Log levels, from the most to the least verbose. */
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/** Minimum severity written by the logger. */
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Read preferences accepted for `STATS_READ_PREFERENCE`. */
export const READ_PREFERENCES = ['secondary', 'secondaryPreferred'] as const;

/** Read preference of every MongoDB client. */
export type StatsReadPreference = (typeof READ_PREFERENCES)[number];

/** Identifier of a MongoDB cluster (`cluster0` in single-cluster mode). */
export type ClusterId = string;

/** Id of the only cluster in single-cluster mode (the same as the backend). */
export const SINGLE_CLUSTER_ID: ClusterId = 'cluster0';

/** One configuration problem: the variable and the reason, never the value. */
export interface ConfigIssue {
  readonly variable: string;
  readonly reason: string;
}

/** Validated configuration of the stats service. */
export interface Config {
  /** Execution environment (`APP_ENV`). */
  readonly appEnv: AppEnv;
  /** Prefix of every database name (`DB_NAME_PREFIX`). */
  readonly dbNamePrefix: string;
  /**
   * The connection string of every cluster, by id (the service only reads through it). Single-cluster mode (`MONGODB_CLUSTERS` unset) has just
   * `cluster0`, from `MONGODB_STATS_URI`; otherwise one entry per listed id, from `MONGODB_STATS_URI_<ID>`.
   * Each one points at the analytics node (node options live in the string): in production the same value as the
   * backend's `MONGODB_ANALYTICS_URI`.
   */
  readonly clusters: ReadonlyMap<ClusterId, Secret>;
  /** Cluster of the common database (`MONGODB_COMMON_CLUSTER`). */
  readonly commonCluster: ClusterId;
  /** Cluster of the groups whose token carries no cluster (`MONGODB_DEFAULT_GROUP_CLUSTER`). */
  readonly defaultGroupCluster: ClusterId;
  /** Read preference of the clients (`STATS_READ_PREFERENCE`). */
  readonly readPreference: StatsReadPreference;
  /** Maximum size of each MongoDB connection pool (`MONGODB_MAX_POOL_SIZE`). */
  readonly mongodbMaxPoolSize: number;
  /** MongoDB server selection and connect timeout in milliseconds (`MONGODB_SERVER_SELECTION_TIMEOUT_MS`). */
  readonly mongodbServerSelectionTimeoutMs: number;
  /** TCP port of the HTTP server (`PORT`). */
  readonly port: number;
  /** Minimum log level (`LOG_LEVEL`). */
  readonly logLevel: LogLevel;
  /**
   * Public keys that verify the internal token, by key id: the current one first, then the next one during a rotation
   * (`STATS_TOKEN_PUBLIC_KEY`, `STATS_TOKEN_KEY_ID`, `STATS_TOKEN_PUBLIC_KEY_NEXT`, `STATS_TOKEN_KEY_ID_NEXT`).
   */
  readonly tokenKeys: ReadonlyMap<string, KeyObject>;
  /** Largest accepted request body in bytes (`REQUEST_BODY_LIMIT_BYTES`). */
  readonly requestBodyLimitBytes: number;
  /** `maxTimeMS` of every database query in milliseconds (`QUERY_MAX_TIME_MS`). */
  readonly queryMaxTimeMs: number;
  /** Requests handled at the same time before answering `503 BUSY` (`MAX_CONCURRENT_REQUESTS`). */
  readonly maxConcurrentRequests: number;
  /**
   * Longest time of a whole request in milliseconds (`REQUEST_TIMEOUT_MS`, 15 minutes by default): the period is read in slices, each one limited by
   * {@link queryMaxTimeMs}, and an extraction that does not end in this time aborts and answers `504 TIMEOUT` (the last line of a stream that already started).
   */
  readonly requestTimeoutMs: number;
}

/** The result of {@link loadConfig}. */
export type ConfigResult = { readonly ok: true; readonly config: Config } | { readonly ok: false; readonly issues: readonly ConfigIssue[] };

type Env = Readonly<Record<string, string | undefined>>;

const DECIMAL = /^[0-9]+$/;
/** MongoDB limits database names to 63 bytes: 27 + "development" (11) + "_" + 24 hex = 63. */
const DB_PREFIX = /^[A-Za-z0-9_-]{0,27}$/;
const CLUSTER_ID = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_CLUSTERS = 16;
const KEY_ID = /^[a-z0-9-]{1,32}$/;

/** Reads an optional variable: unset and the empty string both mean "use the default". */
function optionalVariable(env: Env, variable: string): string | undefined {
  const raw = env[variable];
  return raw === '' ? undefined : raw;
}

/**
 * Reads an optional decimal integer variable and records an issue if invalid.
 *
 * @returns The parsed value, the default when unset, or `undefined` after recording an issue.
 */
function readInteger(env: Env, issues: ConfigIssue[], variable: string, fallback: number, min: number, max: number): number | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  const value = DECIMAL.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    issues.push({ variable, reason: `must be a decimal integer between ${min} and ${max}` });
    return undefined;
  }
  return value;
}

/**
 * Reads a variable restricted to a closed list of values, exactly as written.
 *
 * @returns The value, the fallback when unset, or `undefined` after recording an issue.
 */
function readChoice<T extends string>(env: Env, issues: ConfigIssue[], variable: string, allowed: readonly T[], fallback: T): T | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  if ((allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  issues.push({ variable, reason: `must be one of: ${allowed.join(', ')}` });
  return undefined;
}

const INSECURE_TLS_OPTIONS = new Set([
  'tlsinsecure',
  'tlsallowinvalidcertificates',
  'tlsallowinvalidhostnames',
  'tlsdisableocspendpointcheck',
  'tlsdisablecertificaterevocationcheck',
]);

/**
 * Checks the TLS requirements of a production MongoDB URI. Option names are case-insensitive.
 * `tls`/`ssl` must be `true` when present; `mongodb://` must enable TLS explicitly while
 * `mongodb+srv://` enables it by default; no option may weaken certificate or hostname checks.
 *
 * @param uri The connection string; never echoed.
 * @returns The reason it is unacceptable, or `undefined`.
 */
function tlsProblem(uri: string): string | undefined {
  const queryStart = uri.indexOf('?');
  const params = new URLSearchParams(queryStart === -1 ? '' : uri.slice(queryStart + 1));
  let enabled = false;
  for (const [rawKey, rawValue] of params) {
    const key = rawKey.toLowerCase();
    const value = rawValue.toLowerCase();
    if (key === 'tls' || key === 'ssl') {
      if (value !== 'true') {
        return 'must use TLS in production (tls and ssl, when present, must be true)';
      }
      enabled = true;
    } else if (INSECURE_TLS_OPTIONS.has(key) && value === 'true') {
      return 'must use TLS in production without options that weaken certificate or hostname checks';
    }
  }
  if (!enabled && !uri.startsWith('mongodb+srv://')) {
    return 'must use TLS in production (mongodb+srv:// or mongodb:// with tls=true)';
  }
  return undefined;
}

/**
 * Validates one MongoDB connection string variable (required).
 *
 * @returns The secret, or `undefined` after recording an issue.
 */
function readMongoUri(env: Env, issues: ConfigIssue[], variable: string, appEnv: AppEnv | undefined): Secret | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    issues.push({ variable, reason: 'is required' });
    return undefined;
  }
  if (!raw.startsWith('mongodb://') && !raw.startsWith('mongodb+srv://')) {
    issues.push({ variable, reason: 'must start with mongodb:// or mongodb+srv://' });
    return undefined;
  }
  const problem = appEnv === 'production' ? tlsProblem(raw) : undefined;
  if (problem !== undefined) {
    issues.push({ variable, reason: problem });
    return undefined;
  }
  return new Secret(raw);
}

/**
 * Reads the cluster list and every connection string. Without `MONGODB_CLUSTERS` there is one cluster,
 * `cluster0`, from `MONGODB_STATS_URI`; with it, each id `x-y` reads `MONGODB_STATS_URI_X_Y`, and
 * `MONGODB_STATS_URI` must be unset.
 *
 * @returns The clusters, or `undefined` after recording issues.
 */
function readClusters(env: Env, issues: ConfigIssue[], appEnv: AppEnv | undefined): ReadonlyMap<ClusterId, Secret> | undefined {
  const listRaw = optionalVariable(env, 'MONGODB_CLUSTERS');
  const clusters = new Map<ClusterId, Secret>();
  let valid = true;
  const readOne = (id: ClusterId, variable: string): void => {
    const uri = readMongoUri(env, issues, variable, appEnv);
    if (uri === undefined) {
      valid = false;
    } else {
      clusters.set(id, uri);
    }
  };
  if (listRaw === undefined) {
    readOne(SINGLE_CLUSTER_ID, 'MONGODB_STATS_URI');
    return valid ? clusters : undefined;
  }
  const ids = listRaw.split(',').map((entry) => entry.trim());
  if (ids.some((id) => !CLUSTER_ID.test(id))) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: 'every id must match ^[a-z][a-z0-9-]{0,31}$' });
    return undefined;
  }
  if (ids.length > MAX_CLUSTERS) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: `at most ${MAX_CLUSTERS} clusters are allowed` });
    return undefined;
  }
  if (new Set(ids).size !== ids.length) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: 'ids must be unique' });
    return undefined;
  }
  if (optionalVariable(env, 'MONGODB_STATS_URI') !== undefined) {
    issues.push({ variable: 'MONGODB_STATS_URI', reason: 'must not be set together with MONGODB_CLUSTERS (use MONGODB_STATS_URI_<ID>)' });
    valid = false;
  }
  for (const id of ids) {
    readOne(id, `MONGODB_STATS_URI_${id.toUpperCase().replaceAll('-', '_')}`);
  }
  return valid ? clusters : undefined;
}

/**
 * Reads a cluster-id variable that must name a configured cluster.
 *
 * @returns The id, the fallback when unset, or `undefined` after recording an issue.
 */
function readClusterChoice(env: Env, issues: ConfigIssue[], variable: string, clusters: ReadonlyMap<ClusterId, Secret>, fallback: ClusterId): ClusterId | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  if (!clusters.has(raw)) {
    issues.push({ variable, reason: 'must be one of the ids in the cluster list' });
    return undefined;
  }
  return raw;
}

/**
 * Parses a PEM SPKI Ed25519 public key (literal `\n` sequences are accepted for single-line environments).
 *
 * @returns The key, or `undefined` when the text is not an Ed25519 public key.
 */
function parseEd25519PublicKey(raw: string): KeyObject | undefined {
  const pem = raw.replaceAll('\\n', '\n').trim();
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----')) {
    return undefined;
  }
  let key: KeyObject;
  try {
    key = createPublicKey({ key: pem, format: 'pem', type: 'spki' });
  } catch {
    return undefined;
  }
  return key.asymmetricKeyType === 'ed25519' ? key : undefined;
}

/**
 * Reads one token key pair (public key and key id). A pair is both variables or none.
 *
 * @param required Whether the pair must be present.
 * @returns The id and key, `null` for an optional pair that is absent, or `undefined` after recording an issue.
 */
function readTokenKey(env: Env, issues: ConfigIssue[], keyVariable: string, idVariable: string, required: boolean): { readonly id: string; readonly key: KeyObject } | null | undefined {
  const rawKey = optionalVariable(env, keyVariable);
  const rawId = optionalVariable(env, idVariable);
  if (!required && rawKey === undefined && rawId === undefined) {
    return null;
  }
  let valid = true;
  if (rawKey === undefined) {
    issues.push({ variable: keyVariable, reason: required ? 'is required' : `is required when ${idVariable} is set` });
    valid = false;
  }
  if (rawId === undefined) {
    issues.push({ variable: idVariable, reason: required ? 'is required' : `is required when ${keyVariable} is set` });
    valid = false;
  } else if (!KEY_ID.test(rawId)) {
    issues.push({ variable: idVariable, reason: 'must match ^[a-z0-9-]{1,32}$' });
    valid = false;
  }
  if (rawKey === undefined || rawId === undefined || !valid) {
    return undefined;
  }
  const key = parseEd25519PublicKey(rawKey);
  if (key === undefined) {
    issues.push({ variable: keyVariable, reason: 'must be a PEM SPKI Ed25519 public key' });
    return undefined;
  }
  return { id: rawId, key };
}

/**
 * Validates the environment of the stats service. Pure: it never touches `process.env`.
 * Every problem is reported together, and a problem never contains the offending value.
 *
 * @param env Environment variables (for example `process.env`).
 * @returns The configuration, or the list of issues (variable and reason only).
 * @example
 * const result = loadConfig({ APP_ENV: 'development', MONGODB_STATS_URI: 'mongodb://127.0.0.1', STATS_TOKEN_PUBLIC_KEY: pem, STATS_TOKEN_KEY_ID: 'k1' });
 */
export function loadConfig(env: Env): ConfigResult {
  const issues: ConfigIssue[] = [];

  const appEnvRaw = env['APP_ENV'];
  let appEnv: AppEnv | undefined;
  if (appEnvRaw === undefined) {
    issues.push({ variable: 'APP_ENV', reason: 'is required' });
  } else if ((APP_ENVS as readonly string[]).includes(appEnvRaw)) {
    appEnv = appEnvRaw as AppEnv;
  } else {
    issues.push({ variable: 'APP_ENV', reason: `must be one of: ${APP_ENVS.join(', ')}` });
  }

  const dbNamePrefix = optionalVariable(env, 'DB_NAME_PREFIX') ?? '';
  const prefixValid = DB_PREFIX.test(dbNamePrefix);
  if (!prefixValid) {
    issues.push({ variable: 'DB_NAME_PREFIX', reason: 'must match ^[A-Za-z0-9_-]{0,27}$ (database names are limited to 63 bytes)' });
  }

  const clusters = readClusters(env, issues, appEnv);
  let commonCluster: ClusterId | undefined;
  let defaultGroupCluster: ClusterId | undefined;
  if (clusters !== undefined) {
    commonCluster = readClusterChoice(env, issues, 'MONGODB_COMMON_CLUSTER', clusters, [...clusters.keys()][0] as ClusterId);
    defaultGroupCluster = readClusterChoice(env, issues, 'MONGODB_DEFAULT_GROUP_CLUSTER', clusters, commonCluster ?? '');
  }

  const readPreference = readChoice(env, issues, 'STATS_READ_PREFERENCE', READ_PREFERENCES, 'secondary');
  const mongodbMaxPoolSize = readInteger(env, issues, 'MONGODB_MAX_POOL_SIZE', 20, 1, 500);
  const mongodbServerSelectionTimeoutMs = readInteger(env, issues, 'MONGODB_SERVER_SELECTION_TIMEOUT_MS', 5000, 1000, 60000);
  const port = readInteger(env, issues, 'PORT', 8080, 1, 65535);
  const logLevel = readChoice(env, issues, 'LOG_LEVEL', LOG_LEVELS, 'info');

  const current = readTokenKey(env, issues, 'STATS_TOKEN_PUBLIC_KEY', 'STATS_TOKEN_KEY_ID', true);
  const next = readTokenKey(env, issues, 'STATS_TOKEN_PUBLIC_KEY_NEXT', 'STATS_TOKEN_KEY_ID_NEXT', false);
  if (current != null && next != null && current.id === next.id) {
    issues.push({ variable: 'STATS_TOKEN_KEY_ID_NEXT', reason: 'must differ from STATS_TOKEN_KEY_ID' });
  }

  const requestBodyLimitBytes = readInteger(env, issues, 'REQUEST_BODY_LIMIT_BYTES', 65_536, 1024, 1_048_576);
  const queryMaxTimeMs = readInteger(env, issues, 'QUERY_MAX_TIME_MS', 60_000, 1000, 300_000);
  const maxConcurrentRequests = readInteger(env, issues, 'MAX_CONCURRENT_REQUESTS', 8, 1, 256);
  const requestTimeoutMs = readInteger(env, issues, 'REQUEST_TIMEOUT_MS', 900_000, 1000, 1_800_000);
  if (queryMaxTimeMs !== undefined && requestTimeoutMs !== undefined && requestTimeoutMs <= queryMaxTimeMs) {
    issues.push({ variable: 'REQUEST_TIMEOUT_MS', reason: 'must be greater than QUERY_MAX_TIME_MS' });
  }

  if (
    issues.length > 0 ||
    appEnv === undefined ||
    clusters === undefined ||
    commonCluster === undefined ||
    defaultGroupCluster === undefined ||
    readPreference === undefined ||
    mongodbMaxPoolSize === undefined ||
    mongodbServerSelectionTimeoutMs === undefined ||
    port === undefined ||
    logLevel === undefined ||
    current == null ||
    next === undefined ||
    requestBodyLimitBytes === undefined ||
    queryMaxTimeMs === undefined ||
    maxConcurrentRequests === undefined ||
    requestTimeoutMs === undefined
  ) {
    return { ok: false, issues };
  }
  const tokenKeys = new Map<string, KeyObject>([[current.id, current.key]]);
  if (next !== null) {
    tokenKeys.set(next.id, next.key);
  }
  return {
    ok: true,
    config: {
      appEnv,
      dbNamePrefix,
      clusters,
      commonCluster,
      defaultGroupCluster,
      readPreference,
      mongodbMaxPoolSize,
      mongodbServerSelectionTimeoutMs,
      port,
      logLevel,
      tokenKeys,
      requestBodyLimitBytes,
      queryMaxTimeMs,
      maxConcurrentRequests,
      requestTimeoutMs,
    },
  };
}
