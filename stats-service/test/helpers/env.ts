import { createServer } from 'node:net';
import { newKeyPair } from './keys.ts';
import type { TestKeyPair } from './keys.ts';
import { testMongoUri } from './mongo.ts';

/** The key pair every valid test environment trusts (key id `k1`). */
export const TEST_KEYS: TestKeyPair = newKeyPair();

/** A valid stats service environment (single cluster, not reachable URI). */
export function validEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    APP_ENV: 'development',
    MONGODB_STATS_URI: 'mongodb://127.0.0.1:27017/?directConnection=true',
    STATS_TOKEN_PUBLIC_KEY: TEST_KEYS.publicPem,
    STATS_TOKEN_KEY_ID: 'k1',
    ...overrides,
  };
}

/** A valid environment whose `MONGODB_STATS_URI` is the test MongoDB. */
export function mongoEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return validEnv({ MONGODB_STATS_URI: testMongoUri(), ...overrides });
}

/** Finds a free TCP port on loopback (briefly bound, then released). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}
