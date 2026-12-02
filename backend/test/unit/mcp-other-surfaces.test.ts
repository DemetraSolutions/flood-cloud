import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthenticate, createCredentialDispatcher } from '../../src/modules/auth/authenticate.ts';
import type { AuthenticateDeps } from '../../src/modules/auth/authenticate.ts';
import { createAuthenticateApiKey } from '../../src/modules/api-keys/authenticate-api-key.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { generateSecret } from '../../src/shared/security/secrets.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { TEST_API_PUBLIC_BASE_URL } from '../helpers/dpop.ts';

/** A repository or reader that fails the test when anything at all is asked of it. */
const untouchable = <T extends object>(label: string): T => new Proxy({} as T, { get: (_target, property) => () => assert.fail(`${label}.${String(property)} was called`) });

const token = generateSecret('fc_mcp_');

describe('a token of the MCP server on the other surfaces', () => {
  it('is a 401 on /v1 before any session, user or group is looked up, as a Bearer and as a DPoP token', async () => {
    const handler = createAuthenticate({
      sessions: untouchable('sessions'),
      users: untouchable('users'),
      credentials: untouchable('credentials'),
      groups: untouchable('groups'),
      scope: untouchable('scope'),
      activityLog: memoryActivityLog(),
      logger: memoryLogger().logger,
      dpopAudit: async () => assert.fail('the proof audit was called'),
      apiPublicBaseUrl: TEST_API_PUBLIC_BASE_URL,
      now: Date.now,
    } as AuthenticateDeps);
    for (const authorization of [`Bearer ${token}`, `bearer ${token}`, `DPoP ${token}`]) {
      await assert.rejects(
        async () => handler({ get: (name: string) => (name === 'authorization' ? authorization : undefined), method: 'GET', originalUrl: '/v1/me', ip: '127.0.0.1' } as never, { locals: {} } as never, () => assert.fail('next')),
        (error) => error instanceof AppError && error.code !== 'TOKEN_EXPIRED' && error.status === 401,
        authorization.split(' ')[0],
      );
    }
  });

  it('goes to the user authentication of /v1, never to the one of the store keys', async () => {
    const seen: string[] = [];
    const dispatch = createCredentialDispatcher(
      () => void seen.push('user'),
      () => void seen.push('store'),
    );
    dispatch({ get: () => `Bearer ${token}` } as never, {} as never, () => undefined);
    assert.deepEqual(seen, ['user']);
  });

  it('is a 401 on /public/v1 before the key is looked up, as the key header, and a 401 as its Authorization too', async () => {
    const handler = createAuthenticateApiKey({
      repository: untouchable('apiKeys'),
      rateLimiter: memoryRateLimiter(),
      activityLog: memoryActivityLog(),
      logger: memoryLogger().logger,
      meter: { record: () => assert.fail('metered') },
      now: Date.now,
    });
    for (const headers of [{ 'x-api-key': token }, { authorization: `Bearer ${token}` }, {}] as Array<Record<string, string>>) {
      await assert.rejects(
        async () => handler({ get: (name: string) => headers[name], method: 'GET' } as never, { locals: { routePattern: '/public/v1/me' } } as never, () => assert.fail('next')),
        (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED',
      );
    }
  });
});
