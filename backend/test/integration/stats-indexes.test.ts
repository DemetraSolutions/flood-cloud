import { after, afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { loadDatabaseConfig } from '../../src/config.ts';
import { createMongoClient } from '../../src/db/client.ts';
import { WAREHOUSE_INDEXES } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { createStatsIndexGuard, createStatsIndexes, STATS_CUSTOMER_SALES_INDEX, STATS_DOCUMENTS_INDEX, STATS_GAMESWIN_INDEX, STATS_INDEX_RETRY_MS, STATS_SALES_INDEX } from '../../src/modules/stats/stats.indexes.ts';
import { main } from '../../src/tools/ensure-stats-indexes/main.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId, legacyGroup } from '../helpers/legacy-fixtures.ts';
import { mongoEnv, openTestDatabases, testMongoUri } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { dropMongoEnvDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

const CLI = fileURLToPath(new URL('../../src/tools/ensure-stats-indexes/cli.ts', import.meta.url));
let ctx: TestDatabases;
beforeEach(async () => {
  ctx = await openTestDatabases();
});
afterEach(async () => {
  await ctx.cleanup();
});
after(dropMongoEnvDatabases);

const hex = (id: ObjectId): string => id.toHexString();
const names = async (db: Db, collection: string): Promise<string[]> => (await db.collection(collection).indexes()).map((index) => String(index.name));
const keyOf = async (db: Db, collection: string, name: string): Promise<unknown> => (await db.collection(collection).indexes()).find((index) => index.name === name)?.key;

describe('the indexes of the statistics', () => {
  it('are four explicitly named indexes, not unique, on the sales (the second is the partial one of the CRM), the documents and the winnings of the games', () => {
    assert.deepEqual([STATS_SALES_INDEX.key, STATS_SALES_INDEX.options], [{ placeId: 1, date: 1 }, { name: 'placeId_1_date_1' }]);
    assert.deepEqual([STATS_CUSTOMER_SALES_INDEX.key, STATS_CUSTOMER_SALES_INDEX.options], [{ 'customer._id': 1, date: 1 }, { name: 'customer._id_1_date_1', partialFilterExpression: { 'customer._id': { $exists: true } } }]);
    assert.ok(Object.isFrozen(STATS_CUSTOMER_SALES_INDEX.options.partialFilterExpression) && Object.isFrozen(STATS_CUSTOMER_SALES_INDEX.options.partialFilterExpression['customer._id']));
    assert.deepEqual([STATS_DOCUMENTS_INDEX.key, STATS_DOCUMENTS_INDEX.options], [{ type: 1, placeId: 1, date: 1 }, { name: 'type_1_placeId_1_date_1' }]);
    assert.deepEqual([STATS_GAMESWIN_INDEX.key, STATS_GAMESWIN_INDEX.options], [{ placeId: 1, date: 1 }, { name: 'placeId_1_date_1' }]);
  });

  it('are created on the real collections, again without a trace, and an equivalent index under another name is information and not a failure', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    const logs = memoryLogger();
    assert.equal(await createStatsIndexes(db, group, logs.logger), true);
    assert.deepEqual(await keyOf(db, 'sales', 'placeId_1_date_1'), { placeId: 1, date: 1 });
    assert.deepEqual(await keyOf(db, 'sales', 'customer._id_1_date_1'), { 'customer._id': 1, date: 1 });
    assert.deepEqual((await db.collection('sales').indexes()).find((index) => index.name === 'customer._id_1_date_1')!.partialFilterExpression, { 'customer._id': { $exists: true } });
    assert.deepEqual(await keyOf(db, 'documents', 'type_1_placeId_1_date_1'), { type: 1, placeId: 1, date: 1 });
    assert.deepEqual(await keyOf(db, 'pos_gameswin', 'placeId_1_date_1'), { placeId: 1, date: 1 });
    assert.deepEqual(await keyOf(db, 'logs_rooms', 'placeId_1_date_1'), { placeId: 1, date: 1 });
    assert.equal(await createStatsIndexes(db, group, logs.logger), true);
    assert.equal(logs.events.length, 0);
    const other = new ObjectId();
    const otherDb = ctx.databases.group(other, 'cluster0');
    await otherDb.collection('sales').createIndex({ placeId: 1, date: 1 }, { name: 'made_by_an_administrator' });
    assert.equal(await createStatsIndexes(otherDb, other, logs.logger), true);
    assert.deepEqual(logs.events.map((event) => [event['level'], event['groupId'], event['index'], event['errorCode']]), [['info', hex(other), 'placeId_1_date_1', 85]]);
    assert.deepEqual((await names(otherDb, 'sales')).sort(), ['_id_', 'customer._id_1_date_1', 'made_by_an_administrator']);
  });

  it('log a failure with the group, the index and the kind of failure, never the text of the server, and still try the other indexes', async () => {
    const group = new ObjectId();
    const logs = memoryLogger();
    const calls: string[] = [];
    const failing = (error: unknown) => ({ collection: (name: string) => ({ createIndex: () => (calls.push(name), name === 'sales' ? Promise.reject(error) : Promise.resolve('ok')) }) }) as unknown as Db;
    for (const [error, code] of [[new MongoServerError({ message: 'secret detail of the server', code: 13, codeName: 'Unauthorized' }), 13], [new Error('secret detail of the server'), null]] as const) {
      calls.length = 0;
      assert.equal(await createStatsIndexes(failing(error), group, logs.logger), false);
      assert.deepEqual(calls, ['sales', 'sales', 'documents', 'pos_gameswin', 'logs_rooms']);
      assert.deepEqual(
        logs.events.slice(-2).map((event) => [event['level'], event['groupId'], event['index'], event['errorCode']]),
        [['error', hex(group), 'placeId_1_date_1', code], ['error', hex(group), 'customer._id_1_date_1', code]],
      );
    }
    assert.equal(logs.lines.join('').includes('secret detail'), false);
    // And a real failure of the server: the index of a view cannot be created.
    const real = ctx.databases.group(new ObjectId(), 'cluster0');
    await real.collection('companies').insertOne({ n: 1 });
    await real.createCollection('documents', { viewOn: 'companies', pipeline: [] });
    const realLogs = memoryLogger();
    assert.equal(await createStatsIndexes(real, group, realLogs.logger), false);
    assert.deepEqual(await keyOf(real, 'sales', 'placeId_1_date_1'), { placeId: 1, date: 1 }, 'the first index was created anyway');
    assert.equal(realLogs.events.filter((event) => event['level'] === 'error').length, 1);
    assert.deepEqual(await keyOf(real, 'sales', 'customer._id_1_date_1'), { 'customer._id': 1, date: 1 }, 'the partial one too');
  });
});

describe('the partial index of the sales with a customer (the CRM)', () => {
  const START = new Date('2026-01-01T00:00:00.000Z');
  const END = new Date('2027-01-01T00:00:00.000Z');
  /** The predicate the statistics service puts in the `$match` of a read of the whole history with a customer: the constant one of the partial filter first, then the type of the id. */
  const predicate = (extra: Document = {}): Document => ({
    'customer._id': { $exists: true },
    date: { $gte: START, $lt: END },
    $or: [{ 'customer._id': { $type: 'objectId' } }, { 'customer._id': { $type: 'string', $regex: /^[0-9a-f]{24}$/ } }],
    ...extra,
  });
  const stagesOf = (plan: Document | undefined, out: string[] = []): string[] => {
    if (plan === undefined) {
      return out;
    }
    out.push(`${String(plan['stage'])}${typeof plan['indexName'] === 'string' ? `:${plan['indexName']}` : ''}`);
    stagesOf(plan['inputStage'] as Document | undefined, out);
    for (const input of (plan['inputStages'] ?? []) as Document[]) {
      stagesOf(input, out);
    }
    return out;
  };

  it('is accepted by MongoDB with $exists in its partial filter, holds only the sales whose copy of the customer has an id (a null one too), and is the plan of the predicate of the CRM with no hint', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    assert.equal(await createStatsIndexes(db, group, memoryLogger().logger), true);
    const sales = db.collection('sales');
    const customer = new ObjectId();
    const rows: Document[] = [];
    for (let n = 0; n < 400; n += 1) {
      rows.push({ placeId: new ObjectId(), date: new Date(START.getTime() + n * 3_600_000) });
    }
    rows.push(
      { placeId: new ObjectId(), date: new Date(START.getTime() + 1000), customer: { _id: customer, name: 'Id as ObjectId' } },
      { placeId: new ObjectId(), date: new Date(START.getTime() + 2000), customer: { _id: customer.toHexString(), name: 'Id as text' } },
      { placeId: new ObjectId(), date: new Date(START.getTime() + 3000), customer: { _id: null, name: 'Null id' } },
      { placeId: new ObjectId(), date: new Date(START.getTime() + 4000), customer: { name: 'Copy without an id' } },
      { placeId: new ObjectId(), date: new Date(START.getTime() + 5000), customer: { _id: 'not-an-id' } },
      { placeId: new ObjectId(), date: new Date(START.getTime() + 6000), customer: null },
    );
    await sales.insertMany(rows);
    // Only the three sales whose copy has a `_id` (null included) are in the index; the 400 sales with no customer, the copy without an id and the null copy are not.
    const keys: Document = await sales.find({ 'customer._id': { $exists: true } }).explain('executionStats');
    assert.deepEqual([stagesOf(keys['queryPlanner'].winningPlan), keys['executionStats'].totalKeysExamined, keys['executionStats'].nReturned], [['FETCH', 'IXSCAN:customer._id_1_date_1'], 4, 4]);
    const explained: Document = await sales.find(predicate()).explain('executionStats');
    assert.ok(stagesOf(explained['queryPlanner'].winningPlan).includes('IXSCAN:customer._id_1_date_1'), JSON.stringify(stagesOf(explained['queryPlanner'].winningPlan)));
    assert.ok(!stagesOf(explained['queryPlanner'].winningPlan).includes('COLLSCAN'));
    assert.equal(explained['executionStats'].totalKeysExamined <= 4, true, 'the index of the CRM never reads the sales with no customer');
    // The type filter then leaves out the null id, the copy without an id, the text that is no id and the null copy.
    const found = await sales.find(predicate()).toArray();
    assert.deepEqual(found.map((sale) => (sale['customer'] as Document)['name']).sort(), ['Id as ObjectId', 'Id as text']);
    // The same through an aggregation, as the service reads it.
    const grouped = await sales.aggregate([{ $match: predicate() }, { $group: { _id: null, n: { $sum: 1 } } }]).toArray();
    assert.deepEqual(grouped, [{ _id: null, n: 2 }]);
  });

  it('leaves the other indexes of the sales alone: the purchases of a customer (descending date) and the one of the statistics are separate indexes with their own names', async () => {
    const group = new ObjectId();
    const db = ctx.databases.group(group, 'cluster0');
    await db.collection('sales').createIndex({ 'customer._id': 1, date: -1 }, { name: 'customer._id_1_date_-1' });
    assert.equal(await createStatsIndexes(db, group, memoryLogger().logger), true);
    assert.deepEqual((await names(db, 'sales')).sort(), ['_id_', 'customer._id_1_date_-1', 'customer._id_1_date_1', 'placeId_1_date_1']);
  });
});

describe('the guard of the indexes of the statistics', () => {
  it('creates them once per group and process, without making the caller wait, and again only after the pause when it failed', async () => {
    const group = new ObjectId();
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    let clock = 1000;
    let attempts = 0;
    let down = true;
    const databases = {
      ...ctx.databases,
      group: (...args: Parameters<typeof ctx.databases.group>) => {
        attempts += 1;
        return down ? ({ collection: () => ({ createIndex: () => Promise.reject(new MongoServerError({ message: 'no', code: 13, codeName: 'Unauthorized' })) }) } as unknown as Db) : ctx.databases.group(...args);
      },
    } as typeof ctx.databases;
    const guard = createStatsIndexGuard(databases, memoryLogger().logger, () => clock);
    const pending = guard.ensure(principal, access);
    assert.ok(pending instanceof Promise, 'a promise the caller may ignore');
    await Promise.all([pending, guard.ensure(principal, access)]);
    assert.equal(attempts, 1);
    clock += STATS_INDEX_RETRY_MS - 1;
    await guard.ensure(principal, access);
    assert.equal(attempts, 1, 'inside the pause');
    down = false;
    clock += 1;
    await guard.ensure(principal, access);
    assert.equal(attempts, 2);
    assert.deepEqual(await keyOf(ctx.databases.group(group, 'cluster0'), 'sales', 'placeId_1_date_1'), { placeId: 1, date: 1 });
    clock += 100 * STATS_INDEX_RETRY_MS;
    await guard.ensure(principal, access);
    assert.equal(attempts, 2, 'never again once it worked');
  });
});

describe('npm run ensure:stats-indexes', () => {
  const G = (n: number): ObjectId => fixtureId('group', n);
  const env = (overrides: Record<string, string | undefined> = {}) => mongoEnv({ DB_NAME_PREFIX: ctx.prefix, ...overrides }) as Record<string, string>;
  const groupDb = (n: number): Db => ctx.databases.group(G(n), 'cluster0');
  const common = (): Db => ctx.databases.common();

  /** Group 1 and 2 have a database, group 3 has none, group 4 declares a cluster nobody configured. */
  async function seed(): Promise<void> {
    await common().collection('groups').insertMany([legacyGroup(1), legacyGroup(2), legacyGroup(3), legacyGroup(4, { dataCluster: 'nowhere' })]);
    await groupDb(1).collection('companies').insertOne({ n: 1 });
    await groupDb(2).collection('companies').insertOne({ n: 1 });
  }

  interface Run {
    code: number;
    info: string[];
    error: string[];
  }
  async function run(argv: string[], overrides: Partial<Parameters<typeof main>[1]> = {}, variables: Record<string, string | undefined> = env()): Promise<Run> {
    const info: string[] = [];
    const error: string[] = [];
    const code = await main(argv, { env: variables, loadEnvFile: () => undefined, info: (line) => info.push(line), error: (line) => error.push(line), ...overrides });
    return { code, info, error };
  }

  it('creates the indexes group by group on the databases that exist, skips the group with no database, reports the one on a cluster nobody configured, and is safe to repeat', async () => {
    await seed();
    const first = await run([]);
    assert.equal(first.code, 2);
    assert.deepEqual(first.info, ['Statistics indexes (development): 4 groups, 2 with the indexes in place, 1 without a database, 1 on a cluster that is not configured, 0 failed']);
    assert.deepEqual(first.error, [`Group ${hex(G(4))}: its cluster is not configured`]);
    for (const n of [1, 2]) {
      // The indexes of the reads of the sales (the list) and the ones of the warehouse are anticipated with them.
      assert.deepEqual((await names(groupDb(n), 'sales')).sort(), ['_id_', 'customer._id_1_date_1', 'date_-1__id_-1', 'placeId_1_date_1']);
      assert.deepEqual((await names(groupDb(n), 'warehouse')).sort(), ['_id_', ...WAREHOUSE_INDEXES.map((index) => index.name)].sort());
      assert.deepEqual((await names(groupDb(n), 'documents')).sort(), ['_id_', 'type_1_placeId_1_date_1']);
      assert.deepEqual((await names(groupDb(n), 'pos_gameswin')).sort(), ['_id_', 'placeId_1_date_1']);
      assert.deepEqual((await names(groupDb(n), 'logs_rooms')).sort(), ['_id_', 'placeId_1_date_1']);
    }
    assert.deepEqual(await ctx.databases.listGroupIds('cluster0').then((ids) => ids.map(hex).sort()), [hex(G(1)), hex(G(2))], 'the group with no database did not get one');
    assert.deepEqual((await run([])).info, first.info);
    // One group only.
    const one = await run(['--group', hex(G(1))]);
    assert.deepEqual([one.code, one.info], [0, ['Statistics indexes (development): 1 groups, 1 with the indexes in place, 0 without a database, 0 on a cluster that is not configured, 0 failed']]);
  });

  it('counts a group whose indexes could not be created, and a group whose database cannot be opened, and goes on with the others, without ever printing a message of the server or the connection string', async () => {
    await seed();
    await groupDb(1).createCollection('documents', { viewOn: 'companies', pipeline: [] });
    const uri = testMongoUri();
    const result = await run([], {
      createClient: (config, options) => {
        const client = createMongoClient(config, options);
        const open = client.db.bind(client);
        client.db = ((name?: string) => {
          if (name !== undefined && name.endsWith(hex(G(2)))) {
            throw new Error(`cannot open ${uri}`);
          }
          return open(name);
        }) as typeof client.db;
        return client;
      },
    });
    assert.equal(result.code, 2);
    assert.match(result.info.join(), /4 groups, 0 with the indexes in place, 1 without a database, 1 on a cluster that is not configured, 2 failed/);
    const errors = result.error.join('\n');
    assert.match(errors, /an index of the statistics could not be created/);
    // The other sets of the group whose statistics failed were tried all the same.
    assert.deepEqual((await names(groupDb(1), 'sales')).sort(), ['_id_', 'customer._id_1_date_1', 'date_-1__id_-1', 'placeId_1_date_1']);
    assert.equal((await names(groupDb(1), 'warehouse')).length, 1 + WAREHOUSE_INDEXES.length);
    assert.match(errors, new RegExp(`Group ${hex(G(2))} failed: Error: cannot open`));
    assert.equal(errors.includes(uri), false);
    assert.equal(errors.includes('mongodb://'), false);
  });

  it('says on the standard output, not as an error, that an index of another name is there already', async () => {
    await seed();
    await groupDb(1).collection('sales').createIndex({ placeId: 1, date: 1 }, { name: 'made_by_an_administrator' });
    const result = await run(['--group', hex(G(1))]);
    assert.equal(result.code, 0);
    assert.deepEqual(result.error, []);
    assert.match(result.info[0]!, /^an index of the statistics exists already or is being built \{.*"errorCode":85/);
    assert.match(result.info[1]!, /1 groups, 1 with the indexes in place/);
  });

  it('refuses a wrong environment before connecting, a wrong argument, and a missing configuration', async () => {
    for (const argv of [['--bogus'], ['--env'], ['--env', 'staging'], ['--group', 'xyz'], ['--group'], ['--env', 'development', '--env', 'development']]) {
      const bad = await run(argv);
      assert.equal(bad.code, 1, argv.join(' '));
      assert.match(bad.error.join(), /Usage/);
    }
    let created = 0;
    const mismatch = await run(['--env', 'production'], { createClient: () => ((created += 1), undefined as never) });
    assert.equal(mismatch.code, 1);
    assert.match(mismatch.error.join(), /APP_ENV does not match/);
    assert.equal(created, 0);
    const noConfig = await run([], {}, {});
    assert.equal(noConfig.code, 1);
    assert.match(noConfig.error.join(), /APP_ENV: is required/);
    const noFile = await run([], { loadEnvFile: () => { throw Object.assign(new Error('boom'), { code: 'EACCES' }); } });
    assert.equal(noFile.code, 1);
    assert.match(noFile.error.join(), /boom/);
    assert.equal((await run([], { loadEnvFile: () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); } }, env({ MONGODB_URI: undefined }))).code, 1);
    // Something that is not even an error, and a configuration loader of the caller's.
    assert.equal((await run([], { loadEnvFile: () => { throw 'odd'; } })).code, 1);
    const custom = await run(['--group', hex(G(9))], { loadDatabaseConfig: (variables) => loadDatabaseConfig(variables) }, env({ MONGODB_ANALYTICS_URI: testMongoUri() }));
    assert.equal(custom.code, 0);
    assert.match(custom.info.join(), /0 groups/);
  });

  it('reports a close that fails and a client that cannot be built, without the connection string', async () => {
    await seed();
    const uri = testMongoUri();
    const closing = await run(['--group', hex(G(1))], {
      createClient: (config, options) => {
        const client = createMongoClient(config, options);
        const close = client.close.bind(client);
        client.close = async () => {
          await close();
          throw new Error(`close failed for ${uri}`);
        };
        return client;
      },
    });
    assert.equal(closing.code, 0, 'the work was done: only the close failed');
    assert.ok(closing.error.length >= 1 && closing.error.every((line) => line.startsWith('Error: close failed') && !line.includes(uri)));
    const broken = await run([], { createClient: () => { throw new Error(`cannot build ${uri}`); } });
    assert.equal(broken.code, 1);
    assert.equal(broken.error.length, 1);
    assert.equal(broken.error[0]!.includes(uri), false);
  });

  it('reports an unreachable database without echoing the connection string', async () => {
    const result = await run([], {}, env({ MONGODB_URI: 'mongodb://127.0.0.1:1/?directConnection=true', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '1000' }));
    assert.equal(result.code, 1);
    assert.equal(result.error.join().includes('127.0.0.1:1'), false);
  });

  /** Runs the real CLI in an empty directory that holds only the given `.env`; the parent environment is not inherited. */
  async function program(args: string[], dotEnv: string | undefined): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const dir = await mkdtemp(join(tmpdir(), 'flood-stats-indexes-'));
    try {
      if (dotEnv !== undefined) {
        await writeFile(join(dir, '.env'), dotEnv);
      }
      return await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {} });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
        child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, stdout, stderr }));
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const dotEnv = (): string =>
    Object.entries(env())
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

  it('runs as a program: reads .env, creates the indexes and exits with the code of the summary; a wrong argument or no configuration is 1 with the reason on the standard error', async () => {
    await seed();
    const outcome = await program(['--group', hex(G(1))], dotEnv());
    assert.equal(outcome.code, 0, outcome.stderr);
    assert.match(outcome.stdout, /1 groups, 1 with the indexes in place/);
    assert.deepEqual((await names(groupDb(1), 'sales')).sort(), ['_id_', 'customer._id_1_date_1', 'date_-1__id_-1', 'placeId_1_date_1']);
    const bad = await program(['--bogus'], dotEnv());
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /Usage/);
    const none = await program([], undefined);
    assert.equal(none.code, 1);
    assert.match(none.stderr, /APP_ENV: is required/);
  });
});
