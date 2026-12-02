import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { loadConfig } from '../../src/config.ts';
import type { Config } from '../../src/config.ts';
import { newKeyPair, privatePem } from '../helpers/keys.ts';
import { TEST_KEYS, validEnv } from '../helpers/env.ts';

function ok(env: Record<string, string | undefined>): Config {
  const result = loadConfig(env);
  assert.equal(result.ok, true, JSON.stringify(result));
  return (result as { config: Config }).config;
}

function issuesOf(env: Record<string, string | undefined>): Array<{ variable: string; reason: string }> {
  const result = loadConfig(env);
  assert.equal(result.ok, false);
  return [...(result as { issues: readonly { variable: string; reason: string }[] }).issues];
}

function hasIssue(env: Record<string, string | undefined>, variable: string): void {
  assert.ok(issuesOf(env).some((issue) => issue.variable === variable), `expected an issue on ${variable}`);
}

test('defaults of a minimal environment', () => {
  const config = ok(validEnv());
  assert.equal(config.appEnv, 'development');
  assert.equal(config.dbNamePrefix, '');
  assert.deepEqual([...config.clusters.keys()], ['cluster0']);
  assert.equal(config.commonCluster, 'cluster0');
  assert.equal(config.defaultGroupCluster, 'cluster0');
  assert.equal(config.readPreference, 'secondary');
  assert.equal(config.mongodbMaxPoolSize, 20);
  assert.equal(config.mongodbServerSelectionTimeoutMs, 5000);
  assert.equal(config.port, 8080);
  assert.equal(config.logLevel, 'info');
  assert.deepEqual([...config.tokenKeys.keys()], ['k1']);
  assert.equal(config.requestBodyLimitBytes, 65_536);
  assert.equal(config.queryMaxTimeMs, 60_000);
  assert.equal(config.maxConcurrentRequests, 8);
  assert.equal(config.requestTimeoutMs, 900_000); // 15 minutes
});

test('explicit values and empty strings as unset', () => {
  const config = ok(
    validEnv({
      DB_NAME_PREFIX: 'x_',
      STATS_READ_PREFERENCE: 'secondaryPreferred',
      MONGODB_MAX_POOL_SIZE: '5',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '2000',
      PORT: '9090',
      LOG_LEVEL: 'debug',
      REQUEST_BODY_LIMIT_BYTES: '2048',
      QUERY_MAX_TIME_MS: '5000',
      MAX_CONCURRENT_REQUESTS: '2',
      REQUEST_TIMEOUT_MS: '7000',
      MONGODB_CLUSTERS: '',
    }),
  );
  assert.equal(config.dbNamePrefix, 'x_');
  assert.equal(config.readPreference, 'secondaryPreferred');
  assert.equal(config.port, 9090);
  assert.equal(config.logLevel, 'debug');
  assert.equal(config.queryMaxTimeMs, 5000);
  assert.equal(config.requestTimeoutMs, 7000);
  assert.equal(config.maxConcurrentRequests, 2);
});

test('the request timeout does not depend on QUERY_MAX_TIME_MS (15 minutes unless set), up to 30 minutes; an invalid QUERY_MAX_TIME_MS is reported', () => {
  assert.equal(ok(validEnv({ QUERY_MAX_TIME_MS: '2000' })).requestTimeoutMs, 900_000);
  assert.equal(ok(validEnv({ REQUEST_TIMEOUT_MS: '1800000' })).requestTimeoutMs, 1_800_000);
  hasIssue(validEnv({ REQUEST_TIMEOUT_MS: '1800001' }), 'REQUEST_TIMEOUT_MS');
  hasIssue(validEnv({ QUERY_MAX_TIME_MS: '5' }), 'QUERY_MAX_TIME_MS');
});

test('APP_ENV is required and closed', () => {
  hasIssue(validEnv({ APP_ENV: undefined }), 'APP_ENV');
  hasIssue(validEnv({ APP_ENV: 'staging' }), 'APP_ENV');
  assert.equal(ok(validEnv({ APP_ENV: 'production', MONGODB_STATS_URI: 'mongodb+srv://u:p@h.example/' })).appEnv, 'production');
});

test('DB_NAME_PREFIX is bounded', () => {
  hasIssue(validEnv({ DB_NAME_PREFIX: 'a'.repeat(28) }), 'DB_NAME_PREFIX');
  hasIssue(validEnv({ DB_NAME_PREFIX: 'a b' }), 'DB_NAME_PREFIX');
});

test('numeric and choice variables reject bad values', () => {
  for (const [variable, value] of [
    ['MONGODB_MAX_POOL_SIZE', '0'],
    ['MONGODB_MAX_POOL_SIZE', '501'],
    ['MONGODB_SERVER_SELECTION_TIMEOUT_MS', '999'],
    ['PORT', '0'],
    ['PORT', '65536'],
    ['PORT', '80a'],
    ['REQUEST_BODY_LIMIT_BYTES', '1023'],
    ['REQUEST_BODY_LIMIT_BYTES', '1048577'],
    ['QUERY_MAX_TIME_MS', '300001'],
    ['MAX_CONCURRENT_REQUESTS', '0'],
    ['MAX_CONCURRENT_REQUESTS', '257'],
    ['REQUEST_TIMEOUT_MS', '999'],
    ['STATS_READ_PREFERENCE', 'primary'],
    ['LOG_LEVEL', 'trace'],
  ] as const) {
    hasIssue(validEnv({ [variable]: value }), variable);
  }
});

test('REQUEST_TIMEOUT_MS must exceed QUERY_MAX_TIME_MS', () => {
  hasIssue(validEnv({ QUERY_MAX_TIME_MS: '10000', REQUEST_TIMEOUT_MS: '10000' }), 'REQUEST_TIMEOUT_MS');
});

test('the connection string is required, well-formed and never echoed', () => {
  hasIssue(validEnv({ MONGODB_STATS_URI: undefined }), 'MONGODB_STATS_URI');
  const issues = issuesOf(validEnv({ MONGODB_STATS_URI: 'http://user:topsecret@h/' }));
  assert.ok(issues.some((issue) => issue.variable === 'MONGODB_STATS_URI'));
  assert.ok(!JSON.stringify(issues).includes('topsecret'));
});

test('production requires strict TLS in every connection string', () => {
  const prod = (uri: string): Record<string, string | undefined> => validEnv({ APP_ENV: 'production', MONGODB_STATS_URI: uri });
  assert.equal(ok(prod('mongodb+srv://u:p@h.example/')).appEnv, 'production');
  assert.equal(ok(prod('mongodb://u:p@h/?tls=true&readPreferenceTags=nodeType:ANALYTICS')).appEnv, 'production');
  assert.equal(ok(prod('mongodb://u:p@h/?ssl=true')).appEnv, 'production');
  hasIssue(prod('mongodb://u:p@h/'), 'MONGODB_STATS_URI');
  hasIssue(prod('mongodb://u:p@h/?tls=false'), 'MONGODB_STATS_URI');
  hasIssue(prod('mongodb+srv://u:p@h/?ssl=false'), 'MONGODB_STATS_URI');
  hasIssue(prod('mongodb+srv://u:p@h/?tlsInsecure=true'), 'MONGODB_STATS_URI');
  hasIssue(prod('mongodb://u:p@h/?tls=true&tlsAllowInvalidCertificates=true'), 'MONGODB_STATS_URI');
  // insecure options set to false are harmless
  assert.equal(ok(prod('mongodb+srv://u:p@h/?tlsInsecure=false')).appEnv, 'production');
});

const multi = (extra: Record<string, string | undefined> = {}): Record<string, string | undefined> =>
  validEnv({
    MONGODB_STATS_URI: undefined,
    MONGODB_CLUSTERS: 'eu-1, us',
    MONGODB_STATS_URI_EU_1: 'mongodb://127.0.0.1:1/',
    MONGODB_STATS_URI_US: 'mongodb://127.0.0.1:2/',
    ...extra,
  });

test('multicluster mode', () => {
  const config = ok(multi({ MONGODB_COMMON_CLUSTER: 'us', MONGODB_DEFAULT_GROUP_CLUSTER: 'eu-1' }));
  assert.deepEqual([...config.clusters.keys()], ['eu-1', 'us']);
  assert.equal(config.commonCluster, 'us');
  assert.equal(config.defaultGroupCluster, 'eu-1');
  const defaults = ok(multi());
  assert.equal(defaults.commonCluster, 'eu-1');
  assert.equal(defaults.defaultGroupCluster, 'eu-1');
});

test('multicluster mode rejects bad lists and missing variables', () => {
  hasIssue(multi({ MONGODB_CLUSTERS: 'Bad' }), 'MONGODB_CLUSTERS');
  hasIssue(multi({ MONGODB_CLUSTERS: 'a,a' }), 'MONGODB_CLUSTERS');
  hasIssue(multi({ MONGODB_CLUSTERS: Array.from({ length: 17 }, (_, i) => `c${i}`).join(',') }), 'MONGODB_CLUSTERS');
  hasIssue(multi({ MONGODB_STATS_URI: 'mongodb://h/' }), 'MONGODB_STATS_URI');
  hasIssue(multi({ MONGODB_STATS_URI_US: undefined }), 'MONGODB_STATS_URI_US');
  hasIssue(multi({ MONGODB_COMMON_CLUSTER: 'nope' }), 'MONGODB_COMMON_CLUSTER');
  hasIssue(multi({ MONGODB_DEFAULT_GROUP_CLUSTER: 'nope' }), 'MONGODB_DEFAULT_GROUP_CLUSTER');
});

test('token keys: required, Ed25519 public only, id shape', () => {
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY: undefined }), 'STATS_TOKEN_PUBLIC_KEY');
  hasIssue(validEnv({ STATS_TOKEN_KEY_ID: undefined }), 'STATS_TOKEN_KEY_ID');
  hasIssue(validEnv({ STATS_TOKEN_KEY_ID: 'Bad Id' }), 'STATS_TOKEN_KEY_ID');
  hasIssue(validEnv({ STATS_TOKEN_KEY_ID: 'k'.repeat(33) }), 'STATS_TOKEN_KEY_ID');
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY: 'not a key' }), 'STATS_TOKEN_PUBLIC_KEY');
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY: '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----' }), 'STATS_TOKEN_PUBLIC_KEY');
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY: privatePem(TEST_KEYS) }), 'STATS_TOKEN_PUBLIC_KEY');
  // an RSA public key is a valid SPKI but not Ed25519
  const rsa = generateRsaPublicPem();
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY: rsa }), 'STATS_TOKEN_PUBLIC_KEY');
  // a missing key does not also report a shape problem on its id
  assert.equal(issuesOf(validEnv({ STATS_TOKEN_PUBLIC_KEY: undefined, STATS_TOKEN_KEY_ID: undefined })).length, 2);
});

test('token key accepts single-line PEM with literal \\n', () => {
  const config = ok(validEnv({ STATS_TOKEN_PUBLIC_KEY: TEST_KEYS.publicPem.trim().replaceAll('\n', '\\n') }));
  assert.equal(config.tokenKeys.size, 1);
});

test('rotation keys: both or none, different ids', () => {
  const next = newKeyPair();
  const config = ok(validEnv({ STATS_TOKEN_PUBLIC_KEY_NEXT: next.publicPem, STATS_TOKEN_KEY_ID_NEXT: 'k2' }));
  assert.deepEqual([...config.tokenKeys.keys()], ['k1', 'k2']);
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY_NEXT: next.publicPem }), 'STATS_TOKEN_KEY_ID_NEXT');
  hasIssue(validEnv({ STATS_TOKEN_KEY_ID_NEXT: 'k2' }), 'STATS_TOKEN_PUBLIC_KEY_NEXT');
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY_NEXT: next.publicPem, STATS_TOKEN_KEY_ID_NEXT: 'k1' }), 'STATS_TOKEN_KEY_ID_NEXT');
  hasIssue(validEnv({ STATS_TOKEN_PUBLIC_KEY_NEXT: 'nope', STATS_TOKEN_KEY_ID_NEXT: 'k2' }), 'STATS_TOKEN_PUBLIC_KEY_NEXT');
});

test('issues never contain key material', () => {
  const issues = issuesOf(validEnv({ STATS_TOKEN_PUBLIC_KEY: privatePem(TEST_KEYS), PORT: 'x' }));
  assert.ok(!JSON.stringify(issues).includes('PRIVATE KEY'));
});

function generateRsaPublicPem(): string {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return publicKey.export({ type: 'spki', format: 'pem' }).toString();
}
