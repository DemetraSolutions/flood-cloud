import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';

/** Name of the only variable that tells the suite where MongoDB is. */
export const TEST_URI_VARIABLE = 'FLOOD_CLOUD_TEST_MONGO_URI';

/** Every test database name starts with this prefix. */
export const TEST_DB_PREFIX = 'flood_cloud_test_';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Refuses any URI that is not a plain local MongoDB: no SRV, no credentials, loopback hosts only,
 * and `directConnection=true` so the driver never follows a replica set to another host.
 *
 * @param uri Connection string to check.
 * @throws {Error} If the URI could reach a real cluster (the message never repeats the URI).
 */
export function assertSafeTestUri(uri: string): void {
  if (uri.startsWith('mongodb+srv://') || !uri.startsWith('mongodb://')) {
    throw new Error('Test MongoDB URI must start with mongodb:// (SRV is refused)');
  }
  const authority = uri.slice('mongodb://'.length).split(/[/?]/, 1)[0] ?? '';
  if (authority.includes('@')) {
    throw new Error('Test MongoDB URI must not contain credentials');
  }
  for (const entry of authority.split(',')) {
    const host = entry.startsWith('[') ? entry.slice(0, entry.indexOf(']') + 1) : (entry.split(':', 1)[0] ?? '');
    if (!LOCAL_HOSTS.has(host)) {
      throw new Error('Test MongoDB URI must point to localhost, 127.0.0.1 or [::1]');
    }
  }
  const queryStart = uri.indexOf('?');
  const params = new URLSearchParams(queryStart === -1 ? '' : uri.slice(queryStart + 1));
  if (params.get('directConnection') !== 'true') {
    throw new Error('Test MongoDB URI must set directConnection=true (no topology discovery to other hosts)');
  }
}

/** Reads and checks the test MongoDB URI. */
export function testMongoUri(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const uri = env[TEST_URI_VARIABLE];
  if (uri === undefined || uri === '') {
    throw new Error(
      `${TEST_URI_VARIABLE} is not set: integration tests need the local MongoDB ` +
        '(docker compose -f stats-service/compose.yaml up -d --wait, then copy stats-service/.env.test.example to stats-service/.env.test)',
    );
  }
  assertSafeTestUri(uri);
  return uri;
}

/** A random `flood_cloud_test_<hex>_` database name prefix (short: names are limited to 63 characters). */
export function randomTestPrefix(): string {
  return `${TEST_DB_PREFIX}${randomBytes(3).toString('hex')}_`;
}

/**
 * Drops every database whose name starts with the prefix (only test prefixes are accepted), then closes the client.
 *
 * @param client Connected client of the test MongoDB.
 * @param prefix A `flood_cloud_test_<hex>_` prefix.
 */
export async function dropPrefixAndClose(client: MongoClient, prefix: string): Promise<void> {
  if (!prefix.startsWith(TEST_DB_PREFIX)) {
    throw new Error('Refusing to drop databases outside the test prefix');
  }
  const { databases } = await client.db().admin().listDatabases({ nameOnly: true });
  for (const { name } of databases) {
    if (name.startsWith(prefix)) {
      await client.db(name).dropDatabase();
    }
  }
  await client.close();
}

/** Opens a plain client on the test MongoDB (for fixtures and cleanup). */
export async function openFixtureClient(): Promise<MongoClient> {
  const client = new MongoClient(testMongoUri());
  await client.connect();
  return client;
}
