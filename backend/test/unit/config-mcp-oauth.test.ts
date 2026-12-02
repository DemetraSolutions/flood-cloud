import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, loadConfig } from '../../src/config.ts';
import { validEnv } from '../helpers/app.ts';

const BACKOFFICE = 'https://backoffice.example.test';
const ON = { BACKOFFICE_PUBLIC_URL: BACKOFFICE, CORS_ALLOWED_ORIGINS: BACKOFFICE };

/** The reason the configuration gives for a variable, `undefined` when it loads. */
function reasonFor(env: Record<string, string | undefined>, variable: string): string | undefined {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.issues.find((entry) => entry.variable === variable)?.reason;
  }
  return undefined;
}

describe('the configuration of the OAuth server of the MCP surface', () => {
  it('is off without BACKOFFICE_PUBLIC_URL (also when empty), whatever the other variables say', () => {
    for (const env of [validEnv(), validEnv({ BACKOFFICE_PUBLIC_URL: '', MCP_OAUTH_LOOPBACK: 'off', MCP_OAUTH_REDIRECT_URIS: 'nonsense' })]) {
      assert.equal(loadConfig(env).mcpOAuth, null);
    }
  });

  it('is on with the origin of the backoffice, with the redirect URIs of Claude and the loopback on /callback by default', () => {
    const config = loadConfig(validEnv(ON));
    assert.deepEqual(config.mcpOAuth, {
      backofficeUrl: BACKOFFICE,
      redirectUris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'],
      loopback: true,
      loopbackPaths: ['/callback'],
    });
    assert.ok(Object.isFrozen(config.mcpOAuth));
    assert.ok(Object.isFrozen(config.mcpOAuth!.redirectUris));
    assert.ok(Object.isFrozen(config.mcpOAuth!.loopbackPaths));
  });

  it('reads every explicit value', () => {
    const config = loadConfig(validEnv({ ...ON, MCP_OAUTH_REDIRECT_URIS: 'https://claude.ai/cb, https://example.test/a/b', MCP_OAUTH_LOOPBACK: 'off', MCP_OAUTH_LOOPBACK_PATHS: '/callback,/auth/cb-1' }));
    assert.deepEqual(config.mcpOAuth, { backofficeUrl: BACKOFFICE, redirectUris: ['https://claude.ai/cb', 'https://example.test/a/b'], loopback: false, loopbackPaths: ['/callback', '/auth/cb-1'] });
    assert.equal(loadConfig(validEnv({ ...ON, MCP_OAUTH_LOOPBACK: 'on' })).mcpOAuth!.loopback, true);
  });

  it('takes an http origin of the loopback for a local backoffice, like CORS_ALLOWED_ORIGINS', () => {
    const local = { BACKOFFICE_PUBLIC_URL: 'http://localhost:4200', CORS_ALLOWED_ORIGINS: 'http://localhost:4200' };
    assert.equal(loadConfig(validEnv(local)).mcpOAuth!.backofficeUrl, 'http://localhost:4200');
  });

  it('refuses a backoffice URL that is not an origin, that is not https, or that CORS does not list', () => {
    const cases: Array<[Record<string, string>, RegExp]> = [
      [{ BACKOFFICE_PUBLIC_URL: `${BACKOFFICE}/app`, CORS_ALLOWED_ORIGINS: BACKOFFICE }, /must be an origin/],
      [{ BACKOFFICE_PUBLIC_URL: `${BACKOFFICE}/`, CORS_ALLOWED_ORIGINS: BACKOFFICE }, /must be an origin/],
      [{ BACKOFFICE_PUBLIC_URL: 'http://backoffice.example.test', CORS_ALLOWED_ORIGINS: 'http://backoffice.example.test' }, /must be an origin/],
      [{ BACKOFFICE_PUBLIC_URL: 'nonsense', CORS_ALLOWED_ORIGINS: '' }, /must be an origin/],
      [{ BACKOFFICE_PUBLIC_URL: BACKOFFICE, CORS_ALLOWED_ORIGINS: '' }, /CORS_ALLOWED_ORIGINS/],
      [{ BACKOFFICE_PUBLIC_URL: BACKOFFICE, CORS_ALLOWED_ORIGINS: 'https://other.example.test' }, /CORS_ALLOWED_ORIGINS/],
    ];
    for (const [env, reason] of cases) {
      assert.match(reasonFor(validEnv(env), 'BACKOFFICE_PUBLIC_URL') ?? '', reason, JSON.stringify(env));
    }
  });

  it('refuses redirect URIs that are not exact https URIs written as a parser gives them back', () => {
    for (const bad of ['http://claude.ai/cb', 'https://claude.ai', 'https://CLAUDE.ai/cb', 'https://claude.ai/cb#frag', 'https://claude.ai/cb#', 'https://user@claude.ai/cb', 'https://u:p@claude.ai/cb', 'nonsense', 'https://claude.ai/a b', 'https://claude.ai/a\u0001', `https://claude.ai/${'a'.repeat(2100)}`, 'https://claude.ai/cb,,https://claude.ai/cc', 'https://claude.ai/cb,http://localhost:80/cb']) {
      assert.match(reasonFor(validEnv({ ...ON, MCP_OAUTH_REDIRECT_URIS: bad }), 'MCP_OAUTH_REDIRECT_URIS') ?? '', /exact https URI/, bad);
    }
  });

  it('refuses a loopback switch that is neither on nor off, and paths that are not plain absolute paths', () => {
    assert.match(reasonFor(validEnv({ ...ON, MCP_OAUTH_LOOPBACK: 'yes' }), 'MCP_OAUTH_LOOPBACK') ?? '', /on or off/);
    for (const bad of ['callback', '/call back', '/a?b=1', '/a#b', '/a/../b', '/a/./b', '/a//b/..', '/cb,', `/${'a'.repeat(2100)}`, '/é']) {
      assert.match(reasonFor(validEnv({ ...ON, MCP_OAUTH_LOOPBACK_PATHS: bad }), 'MCP_OAUTH_LOOPBACK_PATHS') ?? '', /absolute path/, bad);
    }
  });
});
