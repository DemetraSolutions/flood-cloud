import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../../src/config.ts';
import { validEnv } from '../helpers/app.ts';

const key = () => randomBytes(32).toString('base64url');
const base = { TABLE_QR_KEK_ID: 'kek-1', TABLE_QR_BASE_URL: 'https://pay.example.test/t/' };
const issues = (overrides: Record<string, string | undefined>): string => {
  try {
    loadConfig(validEnv({ TABLE_QR_KEK: undefined, TABLE_QR_KEK_ID: undefined, TABLE_QR_KEK_PREVIOUS: undefined, TABLE_QR_KEK_PREVIOUS_ID: undefined, TABLE_QR_BASE_URL: undefined, ...overrides }));
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('the configuration of the QR codes of the tables', () => {
  it('is off when nothing is set, and reads the key, its id and the base URL without a trailing slash', () => {
    assert.equal(loadConfig(validEnv({ TABLE_QR_KEK: undefined, TABLE_QR_KEK_ID: undefined, TABLE_QR_BASE_URL: undefined })).tableQr, null);
    const secret = key();
    const config = loadConfig(validEnv({ ...base, TABLE_QR_KEK: secret })).tableQr!;
    assert.deepEqual([config.kek.id, config.kek.key.reveal(), config.previousKek, config.baseUrl], ['kek-1', secret, null, 'https://pay.example.test/t']);
    assert.equal(loadConfig(validEnv({ ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://pay.example.test' })).tableQr!.baseUrl, 'https://pay.example.test');
  });

  it('reads the previous key with its own id', () => {
    const previous = key();
    const config = loadConfig(validEnv({ ...base, TABLE_QR_KEK: key(), TABLE_QR_KEK_PREVIOUS: previous, TABLE_QR_KEK_PREVIOUS_ID: 'kek-0' })).tableQr!;
    assert.deepEqual([config.previousKek?.id, config.previousKek?.key.reveal()], ['kek-0', previous]);
  });

  it('fails at start, without echoing a value, when it is partial or wrong', () => {
    const secret = key();
    const cases: Array<[string, Record<string, string | undefined>, string]> = [
      ['only the base URL', { TABLE_QR_BASE_URL: base.TABLE_QR_BASE_URL }, 'TABLE_QR_KEK'],
      ['only the previous key', { TABLE_QR_KEK_PREVIOUS: key(), TABLE_QR_KEK_PREVIOUS_ID: 'old' }, 'TABLE_QR_KEK'],
      ['no id', { TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: base.TABLE_QR_BASE_URL }, 'TABLE_QR_KEK_ID'],
      ['an id without a key', { TABLE_QR_KEK_ID: 'kek-1', TABLE_QR_BASE_URL: base.TABLE_QR_BASE_URL }, 'TABLE_QR_KEK'],
      ['a short key', { ...base, TABLE_QR_KEK: secret.slice(1) }, 'TABLE_QR_KEK'],
      ['a key with spare bits', { ...base, TABLE_QR_KEK: `${secret.slice(0, -1)}B` }, 'TABLE_QR_KEK'],
      ['a bad id', { ...base, TABLE_QR_KEK: secret, TABLE_QR_KEK_ID: 'Kek 1' }, 'TABLE_QR_KEK_ID'],
      ['the same id twice', { ...base, TABLE_QR_KEK: secret, TABLE_QR_KEK_PREVIOUS: key(), TABLE_QR_KEK_PREVIOUS_ID: 'kek-1' }, 'TABLE_QR_KEK_PREVIOUS_ID'],
      ['the same key twice under two ids', { ...base, TABLE_QR_KEK: secret, TABLE_QR_KEK_PREVIOUS: secret, TABLE_QR_KEK_PREVIOUS_ID: 'kek-0' }, 'TABLE_QR_KEK_PREVIOUS'],
      ['no base URL', { TABLE_QR_KEK: secret, TABLE_QR_KEK_ID: 'kek-1' }, 'TABLE_QR_BASE_URL'],
      ['http', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'http://pay.example.test/t' }, 'TABLE_QR_BASE_URL'],
      ['loopback http', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'http://localhost/t' }, 'TABLE_QR_BASE_URL'],
      ['credentials', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://user:pw@pay.example.test/t' }, 'TABLE_QR_BASE_URL'],
      ['a query', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://pay.example.test/t?a=1' }, 'TABLE_QR_BASE_URL'],
      ['a fragment', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://pay.example.test/t#a' }, 'TABLE_QR_BASE_URL'],
      ['an IPv4 address', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://203.0.113.5/t' }, 'TABLE_QR_BASE_URL'],
      ['an IPv6 address', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'https://[2001:db8::1]/t' }, 'TABLE_QR_BASE_URL'],
      ['not a URL', { ...base, TABLE_QR_KEK: secret, TABLE_QR_BASE_URL: 'pay' }, 'TABLE_QR_BASE_URL'],
    ];
    for (const [name, env, variable] of cases) {
      const message = issues(env);
      assert.ok(message.includes(variable), `${name}: ${message}`);
      for (const value of [secret, env['TABLE_QR_KEK_PREVIOUS'], env['TABLE_QR_BASE_URL']]) {
        assert.ok(value === undefined || !message.includes(value), `${name} echoes a value`);
      }
    }
  });
});
