import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { ClusterUnavailableError, closeClusters, connectClusters, createClusterClients, createStatsDatabases } from '../../src/db/clusters.ts';
import type { ClusterRegistry, DatabaseConfig } from '../../src/db/clusters.ts';
import { Secret } from '../../src/secret.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix, testMongoUri } from '../helpers/mongo.ts';

const prefix = randomTestPrefix();
const groupA = 'a'.repeat(24);
const groupB = 'b'.repeat(24);
let fixture: MongoClient;

function databaseConfig(overrides: Partial<DatabaseConfig> = {}): DatabaseConfig {
  return {
    appEnv: 'development',
    dbNamePrefix: prefix,
    clusters: new Map([['cluster0', new Secret(testMongoUri())]]),
    commonCluster: 'cluster0',
    defaultGroupCluster: 'cluster0',
    readPreference: 'secondaryPreferred',
    mongodbMaxPoolSize: 3,
    mongodbServerSelectionTimeoutMs: 2000,
    ...overrides,
  };
}

before(async () => {
  fixture = await openFixtureClient();
  await fixture.db(`${prefix}development_${groupA}`).collection('sales').insertMany([
    { n: 1, kind: 'x' },
    { n: 2, kind: 'x' },
    { n: 3, kind: 'y' },
  ]);
  await fixture.db(`${prefix}development_common`).collection('groups').insertOne({ name: 'g' });
});
after(async () => {
  await dropPrefixAndClose(fixture, prefix);
});

test('reads a group database and the common database through read-only handles', async () => {
  const registry = createClusterClients(databaseConfig());
  const failures: unknown[] = [];
  const { background } = await connectClusters(registry, (failure) => failures.push(failure));
  await background;
  const databases = createStatsDatabases(registry);
  const sales = databases.group(groupA, null).collection('sales');
  assert.deepEqual(await sales.find({ kind: 'x' }, { sort: { n: 1 }, projection: { _id: 0 } }).toArray(), [{ n: 1, kind: 'x' }, { n: 2, kind: 'x' }]);
  assert.equal(await sales.countDocuments(), 3);
  assert.equal(await sales.countDocuments({ kind: 'y' }), 1);
  assert.deepEqual(await sales.aggregate([{ $group: { _id: '$kind', total: { $sum: '$n' } } }, { $sort: { _id: 1 } }]).toArray(), [
    { _id: 'x', total: 3 },
    { _id: 'y', total: 3 },
  ]);
  assert.deepEqual((await sales.distinct('kind')).sort(), ['x', 'y']);
  assert.deepEqual(await sales.distinct('kind', { n: 3 }, { maxTimeMS: 1000 }), ['y']);
  assert.equal(await databases.common().collection('groups').countDocuments({ name: 'g' }), 1);
  assert.equal(await databases.group(groupB, 'cluster0').collection('sales').countDocuments(), 0);
  // nothing that writes is reachable from the handle
  assert.deepEqual(Object.keys(sales).sort(), ['aggregate', 'countDocuments', 'distinct', 'find']);
  await databases.pingCommon(2000);
  assert.deepEqual(failures, []);
  assert.equal(await closeClusters(registry, () => assert.fail('close must succeed')), true);
});

test('the client is configured as the brief requires', async () => {
  const registry = createClusterClients(databaseConfig({ readPreference: 'secondary' }));
  const client = registry.clients.get('cluster0') as MongoClient;
  assert.equal(client.options.appName, 'flood-cloud-stats-service');
  assert.equal(client.options.readPreference.mode, 'secondary');
  assert.equal(client.options.maxPoolSize, 3);
  assert.equal(client.options.retryWrites, false);
  await closeClusters(registry, () => undefined);
});

test('a cluster that is not configured is a typed error; a malformed group id is refused', async () => {
  const registry = createClusterClients(databaseConfig());
  const databases = createStatsDatabases(registry);
  assert.throws(() => databases.group(groupA, 'eu'), (error: unknown) => error instanceof ClusterUnavailableError && error.clusterId === 'eu');
  assert.throws(() => databases.group('nope', null), /Invalid group id/);
  await closeClusters(registry, () => undefined);
});

test('multicluster: the token cluster, the default cluster and background connection failures', async () => {
  const failures: Array<{ clusterId: string; role: string; errorName: string }> = [];
  const config = databaseConfig({
    clusters: new Map([
      ['main', new Secret(testMongoUri())],
      ['down', new Secret('mongodb://127.0.0.1:1/?directConnection=true')],
      ['extra', new Secret(testMongoUri())],
    ]),
    commonCluster: 'main',
    defaultGroupCluster: 'main',
    mongodbServerSelectionTimeoutMs: 1000,
  });
  const registry = createClusterClients(config);
  const { background } = await connectClusters(registry, (failure) => failures.push(failure));
  await background;
  assert.deepEqual(failures.map((failure) => [failure.clusterId, failure.role]), [['down', 'group']]);
  assert.ok(!JSON.stringify(failures).includes('127.0.0.1'));
  const databases = createStatsDatabases(registry);
  assert.equal(await databases.group(groupA, null).collection('sales').countDocuments(), 3);
  assert.equal(await databases.group(groupA, 'main').collection('sales').countDocuments(), 3);
  await closeClusters(registry, () => undefined);
});

test('the common cluster must connect, and a non-Error failure is reported by type', async () => {
  const bad = createClusterClients(databaseConfig({ clusters: new Map([['cluster0', new Secret('mongodb://127.0.0.1:1/?directConnection=true')]]), mongodbServerSelectionTimeoutMs: 1000 }));
  await assert.rejects(connectClusters(bad, () => undefined));
  await closeClusters(bad, () => undefined);
  const fake = { connect: async () => undefined, close: async () => undefined } as unknown as MongoClient;
  const odd = { connect: () => Promise.reject('plain'), close: async () => undefined } as unknown as MongoClient;
  const registry: ClusterRegistry = { clients: new Map([['a', fake], ['b', odd]]), config: databaseConfig({ commonCluster: 'a', defaultGroupCluster: 'a' }) };
  const seen: string[] = [];
  const { background } = await connectClusters(registry, (failure) => seen.push(failure.errorName));
  await background;
  assert.deepEqual(seen, ['string']);
});

test('closeClusters reports each failing close and keeps going', async () => {
  const closed: string[] = [];
  const client = (name: string, fails: boolean): MongoClient =>
    ({
      close: async () => {
        closed.push(name);
        if (fails) {
          throw new Error('nope');
        }
      },
    }) as unknown as MongoClient;
  const registry: ClusterRegistry = { clients: new Map([['a', client('a', true)], ['b', client('b', false)]]), config: databaseConfig() };
  const errors: string[] = [];
  assert.equal(await closeClusters(registry, (clusterId) => errors.push(clusterId)), false);
  assert.deepEqual(closed, ['a', 'b']);
  assert.deepEqual(errors, ['a']);
});

test('production refuses clients without strict TLS and accepts the ones with it', () => {
  const production = (uri: string): DatabaseConfig => databaseConfig({ appEnv: 'production', clusters: new Map([['cluster0', new Secret(uri)]]) });
  assert.throws(() => createClusterClients(production('mongodb://127.0.0.1:1/?directConnection=true')), /TLS/);
  const registry = createClusterClients(production('mongodb://127.0.0.1:1/?directConnection=true&tls=true'));
  assert.equal(registry.clients.size, 1);
  const forged = (options: Record<string, unknown>) => createClusterClients(production('mongodb://127.0.0.1:1/?tls=true'), () => ({ options }) as unknown as MongoClient);
  assert.throws(() => forged({ tls: true, tlsInsecure: true }), /TLS/);
  assert.throws(() => forged({ tls: true, rejectUnauthorized: false }), /TLS/);
  assert.throws(() => forged({ tls: true, checkServerIdentity: () => undefined }), /TLS/);
});
