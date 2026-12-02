import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, loadConfig } from '../../src/config.ts';
import { REDACTED } from '../../src/shared/security/secret.ts';
import { validEnv } from '../helpers/app.ts';

// Throw-away keys generated at run time: nothing here is a key of anything.
const ed = generateKeyPairSync('ed25519');
const PRIVATE = ed.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC = ed.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const RSA_PRIVATE = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const ON = { STATS_SERVICE_URL: 'http://stats.internal:8080', STATS_TOKEN_PRIVATE_KEY: PRIVATE, STATS_TOKEN_KEY_ID: 'stats-1' };

function reasonFor(env: Record<string, string | undefined>, variable: string): string | undefined {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    const issue = error.issues.find((entry) => entry.variable === variable);
    // No reason ever carries a value of the environment.
    assert.equal(error.message.includes(PRIVATE.slice(30, 60)), false);
    return issue?.reason;
  }
  return undefined;
}

describe('the configuration of the statistics service', () => {
  it('is off by default (also with empty variables), with the documented limits', () => {
    for (const env of [validEnv(), validEnv({ STATS_SERVICE_URL: '', STATS_TOKEN_PRIVATE_KEY: '', STATS_TOKEN_KEY_ID: '', STATS_REQUEST_TIMEOUT_MS: '', RATE_LIMIT_STATS_PER_USER: '', RATE_LIMIT_STATS_EXPORT_PER_USER: '', STATS_UM_TTL_MINUTES: '' })]) {
      const config = loadConfig(env);
      assert.deepEqual([config.statsServiceUrl, config.statsTokenPrivateKey, config.statsTokenKeyId], [null, null, null]);
      assert.deepEqual([config.statsRequestTimeoutMs, config.rateLimitStatsPerUser, config.statsUmTtlMinutes], [960_000, 30, 240]);
      assert.equal(config.rateLimitStatsExportPerUser, 6);
    }
  });

  it('is on with the URL, the Ed25519 private key and its id, and keeps the key out of every string and JSON', () => {
    const config = loadConfig(validEnv(ON));
    assert.equal(config.statsServiceUrl, 'http://stats.internal:8080');
    assert.equal(config.statsTokenKeyId, 'stats-1');
    assert.equal(config.statsTokenPrivateKey?.reveal(), PRIVATE);
    assert.equal(`${config.statsTokenPrivateKey}`, REDACTED);
    assert.equal(JSON.stringify(config).includes(PRIVATE.slice(30, 60)), false);
    // A `\n` typed in a one-line value counts as a line break; https and a trailing slash are fine.
    const oneLine = loadConfig(validEnv({ ...ON, STATS_TOKEN_PRIVATE_KEY: PRIVATE.trim().replaceAll('\n', '\\n'), STATS_SERVICE_URL: 'https://stats.example.test/' }));
    assert.equal(oneLine.statsTokenPrivateKey?.reveal(), PRIVATE);
    assert.equal(oneLine.statsServiceUrl, 'https://stats.example.test');
  });

  it('reads and bounds the time limit, the rate limit and the duration of the UM elevation', () => {
    const custom = loadConfig(validEnv({ STATS_REQUEST_TIMEOUT_MS: '1000', RATE_LIMIT_STATS_PER_USER: '1', RATE_LIMIT_STATS_EXPORT_PER_USER: '1', STATS_UM_TTL_MINUTES: '5' }));
    assert.deepEqual([custom.statsRequestTimeoutMs, custom.rateLimitStatsPerUser, custom.statsUmTtlMinutes], [1000, 1, 5]);
    assert.equal(custom.rateLimitStatsExportPerUser, 1);
    const top = loadConfig(validEnv({ STATS_REQUEST_TIMEOUT_MS: '960000', RATE_LIMIT_STATS_PER_USER: '100000', RATE_LIMIT_STATS_EXPORT_PER_USER: '100000', STATS_UM_TTL_MINUTES: '1440' }));
    assert.deepEqual([top.statsRequestTimeoutMs, top.rateLimitStatsPerUser, top.statsUmTtlMinutes], [960_000, 100_000, 1440]);
    assert.equal(top.rateLimitStatsExportPerUser, 100_000);
    for (const [variable, bad] of [['STATS_REQUEST_TIMEOUT_MS', '999'], ['STATS_REQUEST_TIMEOUT_MS', '960001'], ['RATE_LIMIT_STATS_PER_USER', '0'], ['RATE_LIMIT_STATS_EXPORT_PER_USER', '0'], ['RATE_LIMIT_STATS_EXPORT_PER_USER', '100001'], ['STATS_UM_TTL_MINUTES', '4'], ['STATS_UM_TTL_MINUTES', '1441'], ['STATS_UM_TTL_MINUTES', 'x']] as const) {
      assert.match(reasonFor(validEnv({ [variable]: bad }), variable) ?? '', /must be a decimal integer between/, `${variable}=${bad}`);
    }
  });

  it('refuses a URL that is not an http or https origin without credentials, path, query or fragment', () => {
    for (const bad of ['stats.internal', 'ftp://stats.internal', 'http://user:secret@stats.internal', 'http://stats.internal/v1', 'http://stats.internal/?a=1', 'http://stats.internal/#x', 'not a url']) {
      assert.match(reasonFor(validEnv({ ...ON, STATS_SERVICE_URL: bad }), 'STATS_SERVICE_URL') ?? '', /must be an http or https URL with only a host/, bad);
    }
  });

  it('refuses a key that is not a PEM Ed25519 private key (a public key, an RSA key, text), without echoing it', () => {
    for (const bad of [PUBLIC, RSA_PRIVATE, 'not a key', 'SECRET-LOOKING-VALUE']) {
      assert.equal(reasonFor(validEnv({ ...ON, STATS_TOKEN_PRIVATE_KEY: bad }), 'STATS_TOKEN_PRIVATE_KEY'), 'must be a PEM (PKCS#8) Ed25519 private key');
    }
    assert.equal(reasonFor(validEnv({ ...ON, STATS_TOKEN_PRIVATE_KEY: 'SECRET-LOOKING-VALUE' }), 'STATS_SERVICE_URL'), undefined);
  });

  it('wants the key and its id together, and both with the URL', () => {
    assert.equal(reasonFor(validEnv({ ...ON, STATS_TOKEN_KEY_ID: '' }), 'STATS_TOKEN_KEY_ID'), 'is required when STATS_TOKEN_PRIVATE_KEY is set');
    assert.equal(reasonFor(validEnv({ STATS_TOKEN_KEY_ID: 'stats-1' }), 'STATS_TOKEN_PRIVATE_KEY'), 'is required when STATS_TOKEN_KEY_ID is set');
    assert.equal(reasonFor(validEnv({ STATS_SERVICE_URL: ON.STATS_SERVICE_URL }), 'STATS_TOKEN_PRIVATE_KEY'), 'is required when STATS_SERVICE_URL is set');
    assert.equal(reasonFor(validEnv({ STATS_SERVICE_URL: ON.STATS_SERVICE_URL, STATS_TOKEN_KEY_ID: 'stats-1' }), 'STATS_TOKEN_PRIVATE_KEY'), 'is required when STATS_TOKEN_KEY_ID is set');
    for (const bad of ['Stats-1', 'stats_1', 'x'.repeat(33), 'a b']) {
      assert.equal(reasonFor(validEnv({ ...ON, STATS_TOKEN_KEY_ID: bad }), 'STATS_TOKEN_KEY_ID'), 'must be 1 to 32 lower case letters, digits or dashes', bad);
    }
    // A key and an id without the URL are accepted: the statistics stay off.
    const keyOnly = loadConfig(validEnv({ STATS_TOKEN_PRIVATE_KEY: PRIVATE, STATS_TOKEN_KEY_ID: 'stats-1' }));
    assert.deepEqual([keyOnly.statsServiceUrl, keyOnly.statsTokenKeyId], [null, 'stats-1']);
  });
});
