import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Document } from 'mongodb';
import { loadDatabaseConfig } from '../../src/config.ts';
import { createMongoClient } from '../../src/db/client.ts';
import { main } from '../../src/tools/migrate-crm-permission/main.ts';
import { migrateCrmPermission } from '../../src/tools/migrate-crm-permission/migrate.ts';
import { fixtureId, legacyGroup, legacyUser } from '../helpers/legacy-fixtures.ts';
import { mongoEnv, openTestDatabases, testMongoUri } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';

const CLI = fileURLToPath(new URL('../../src/tools/migrate-crm-permission/cli.ts', import.meta.url));
const SRC = fileURLToPath(new URL('../../src/tools/migrate-crm-permission', import.meta.url));

interface Run {
  code: number;
  info: string[];
  error: string[];
}

let ctx: TestDatabases;
const common = () => ctx.databases.common();
const users = () => common().collection('users');
const groups = () => common().collection('groups');
const env = (overrides: Record<string, string | undefined> = {}) => mongoEnv({ DB_NAME_PREFIX: ctx.prefix, ...overrides }) as Record<string, string>;

async function run(argv: string[], variables: Record<string, string | undefined> = env(), loadEnvFile: () => void = () => undefined): Promise<Run> {
  const info: string[] = [];
  const error: string[] = [];
  const code = await main(argv, { env: variables, loadEnvFile, info: (line) => info.push(line), error: (line) => error.push(line) });
  return { code, info, error };
}

const everything = async (): Promise<{ users: Document[]; groups: Document[] }> => ({
  users: await users().find({}).sort({ _id: 1 }).toArray(),
  groups: await groups().find({}).sort({ _id: 1 }).toArray(),
});
const crmOf = async (n: number): Promise<unknown> => ((await users().findOne({ _id: fixtureId('user', n) }))!['permissions'] as Document | null | undefined | string | unknown[] as Document | undefined)?.['crm'];

/** Users 11 and 20 (a trashed one) are group administrators to grant; 21, 22 and 29 have the module already (one refused by hand, one with both flags, one with crm.r alone, which gets crm.w); 23 to 26 have a matrix that is not an object; 16 is a company administrator that has crm.w on already. */
const TO_GRANT = [11, 20];
/** The ids and user names of the fixtures, which must never appear in the output of the tool. */
let secrets: string[] = [];

beforeEach(async () => {
  ctx = await openTestDatabases();
  await users().insertMany([
    legacyUser(10, { role: 'PSA' }),
    legacyUser(11, { role: 'SA' }),
    legacyUser(12, { role: 'D' }),
    legacyUser(13, { role: 'CA' }),
    legacyUser(14, { role: 'PA' }),
    legacyUser(15, { role: 'E' }),
    legacyUser(20, { role: 'SA', trash: true, status: false }),
    legacyUser(21, { role: 'SA', permissions: { status: true, crm: { r: false, w: false } } }),
    legacyUser(22, { role: 'SA', permissions: { status: true, crm: { r: true, w: true } } }),
    legacyUser(23, { role: 'SA', permissions: null }),
    legacyUser(24, { role: 'SA', permissions: [] }),
    legacyUser(25, { role: 'SA', permissions: 'text' }),
    legacyUser(26, { role: 'SA' }),
    legacyUser(27, { role: 'SA', permissions: { status: true, stats: { r: false, w: false } } }),
    legacyUser(28, { role: 'SA', permissions: { status: true, users: { r: true, w: true } } }),
    legacyUser(29, { role: 'SA', permissions: { status: true, crm: { r: true, w: false } } }),
    legacyUser(30, { role: 'SA', permissions: { status: true, crm: { r: true } } }),
    legacyUser(16, { role: 'CA', permissions: { status: false, crm: { r: true, w: true } } }),
  ]);
  await users().updateOne({ _id: fixtureId('user', 26) }, { $unset: { permissions: '' } });
  await groups().insertMany([legacyGroup(1), legacyGroup(2)]);
  secrets = [...(await users().find({}).toArray()).flatMap((user) => [String(user['_id']), String(user['userName'])])].filter((text) => text.length > 5);
});

afterEach(async () => {
  await ctx.cleanup();
});

describe('migrate-crm-permission: dry run (the default)', () => {
  it('counts what it would grant and writes nothing', async () => {
    const before = await everything();
    const result = await run([]);
    assert.equal(result.code, 0, result.error.join());
    assert.deepEqual(result.info, ['Dry run on development, nothing written: group administrators 12, already present 4, skipped (matrix is not an object) 4, skipped (no stats.r) 2, to grant 2, crm.w to give 1. Users that have crm.w on already, by role (it becomes effective with step ST13c): CA 1, SA 1. Run again with --apply to write them']);
    assert.deepEqual(await everything(), before);
  });

  it('says that nobody has crm.w on when no user has it', async () => {
    await users().deleteMany({});
    await users().insertMany([legacyUser(11, { role: 'SA' }), legacyUser(13, { role: 'CA' })]);
    const result = await run([]);
    assert.equal(result.code, 0, result.error.join());
    assert.deepEqual(result.info, ['Dry run on development, nothing written: group administrators 1, already present 0, skipped (matrix is not an object) 0, skipped (no stats.r) 0, to grant 1, crm.w to give 0. Users that have crm.w on already, by role (it becomes effective with step ST13c): none. Run again with --apply to write them']);
  });

  it('prints no user name, no id and no connection string', async () => {
    const result = await run([]);
    const output = [...result.info, ...result.error].join('\n');
    for (const secret of secrets) {
      assert.ok(!output.includes(secret), secret);
    }
    assert.ok(!output.includes(testMongoUri()));
  });
});

describe('migrate-crm-permission --apply', () => {
  it('gives the group administrators that have no crm module crm.r and crm.w, and the ones that have crm.r and no crm.w key crm.w, trashed ones included, and touches no other field, user or collection', async () => {
    const before = await everything();
    const result = await run(['--apply']);
    assert.equal(result.code, 0, result.error.join());
    assert.deepEqual(result.info, ['Applied on development: group administrators 12, granted 2, crm.w given 1, already present 4, skipped (matrix is not an object) 4, skipped (no stats.r) 2, errors 0']);
    for (const n of TO_GRANT) {
      assert.deepEqual(await crmOf(n), { r: true, w: true }, String(n));
    }
    assert.deepEqual(await crmOf(30), { r: true, w: true }, 'crm.r with no crm.w key at all gets crm.w');
    assert.deepEqual(await crmOf(29), { r: true, w: false }, 'a crm.w that is there, false, is a decision and is never turned on');
    assert.deepEqual(await crmOf(16), { r: true, w: true }, 'a company administrator is never touched');
    const after = await everything();
    assert.deepEqual(after.groups, before.groups);
    const strip = (documents: Document[]): Document[] => documents.map((document) => {
      const { permissions, ...rest } = document;
      const { crm: _crm, ...others } = (permissions ?? {}) as Document;
      return { ...rest, permissions: permissions === null || typeof permissions !== 'object' || Array.isArray(permissions) ? permissions : others };
    });
    assert.deepEqual(strip(after.users), strip(before.users), 'nothing but permissions.crm of the two changed, the dates included');
    assert.deepEqual(after.users.map((user) => (user['updateDate'] as Date | undefined)?.getTime()), before.users.map((user) => (user['updateDate'] as Date | undefined)?.getTime()));
  });

  it('leaves alone every role that is not a group administrator, a group administrator who does not read the statistics (stats.r off or absent), a module that is there (refused by hand or with both flags) and a matrix that is not an object', async () => {
    assert.equal((await run(['--apply'])).code, 0);
    for (const n of [10, 12, 13, 14, 15, 27, 28]) {
      assert.equal(await crmOf(n), undefined, `user ${String(n)}`);
    }
    assert.deepEqual(await crmOf(21), { r: false, w: false }, 'refused by hand stays refused');
    assert.deepEqual(await crmOf(22), { r: true, w: true });
    assert.equal((await users().findOne({ _id: fixtureId('user', 23) }))!['permissions'], null);
    assert.deepEqual((await users().findOne({ _id: fixtureId('user', 24) }))!['permissions'], []);
    assert.equal((await users().findOne({ _id: fixtureId('user', 25) }))!['permissions'], 'text');
    assert.equal('permissions' in (await users().findOne({ _id: fixtureId('user', 26) }))!, false);
  });

  it('is idempotent: running it again changes nothing, and it does not undo a refusal made after the first run', async () => {
    assert.equal((await run(['--apply'])).code, 0);
    await users().updateOne({ _id: fixtureId('user', 11) }, { $set: { 'permissions.crm.r': false } });
    await users().updateOne({ _id: fixtureId('user', 22) }, { $set: { 'permissions.crm.w': false } });
    const before = await everything();
    const again = await run(['--apply']);
    assert.equal(again.code, 0, again.error.join());
    assert.deepEqual(again.info, ['Applied on development: group administrators 12, granted 0, crm.w given 0, already present 6, skipped (matrix is not an object) 4, skipped (no stats.r) 2, errors 0']);
    assert.deepEqual(await everything(), before);
    assert.deepEqual(await crmOf(11), { r: false, w: true }, 'the refusal of crm.r made after the first run stands');
    assert.deepEqual(await crmOf(22), { r: true, w: false }, 'a deliberate crm.w false is not turned on again by a later run');
  });

  it('reports the failure of the write by the name of the error, exits 1, and never prints a name, an id or a message of the server', async () => {
    await common().command({ collMod: 'users', validator: { 'permissions.crm': { $exists: false } }, validationLevel: 'moderate', validationAction: 'error' });
    const result = await run(['--apply']);
    assert.equal(result.code, 1);
    assert.deepEqual(result.info, ['Applied on development: group administrators 12, granted 0, crm.w given 0, already present 4, skipped (matrix is not an object) 4, skipped (no stats.r) 2, errors 1']);
    assert.deepEqual(result.error, ['The permission could not be written: MongoServerError']);
    for (const secret of secrets) {
      assert.ok(![...result.info, ...result.error].join('\n').includes(secret), secret);
    }
  });

  it('writes only to users: the sources touch no other collection', async () => {
    const writes = /\.(insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|bulkWrite|findOneAndUpdate|findOneAndReplace|findOneAndDelete|drop|createIndex|createIndexes|createCollection|renameCollection)\(/g;
    for (const file of await readdir(SRC)) {
      const text = await readFile(join(SRC, file), 'utf8');
      for (const match of text.matchAll(writes)) {
        const before = text.slice(Math.max(0, match.index - 8), match.index);
        assert.ok(before.endsWith('users'), `${file}: a write on something other than users (${before})`);
      }
      assert.ok(!text.includes("collection('groups')"), `${file} opens groups`);
    }
  });
});

describe('migrate-crm-permission: environment and clusters', () => {
  it('refuses to run when --env and APP_ENV disagree, in either direction, and writes nothing', async () => {
    for (const [argv, appEnv] of [[['--apply'], 'production'], [['--env', 'production', '--apply'], 'development'], [['--env', 'development', '--apply'], 'production']] as const) {
      const result = await run([...argv], env({ APP_ENV: appEnv, MONGODB_URI: appEnv === 'production' ? 'mongodb://127.0.0.1:1/?tls=true' : testMongoUri() }));
      assert.equal(result.code, 1, argv.join(' '));
      assert.match(result.error.join(), /does not match/);
    }
    assert.equal(await crmOf(11), undefined, 'nothing was written');
  });

  it('keeps the TLS rule of production and never connects when it fails', async () => {
    const weak = await run(['--env', 'production'], env({ APP_ENV: 'production', MONGODB_URI: 'mongodb://127.0.0.1:27027/?directConnection=true' }));
    assert.equal(weak.code, 1);
    assert.match(weak.error.join(), /MONGODB_URI: must use TLS in production/);
  });

  it('runs on production when asked, only on the production common database', async () => {
    const prod = await openTestDatabases('production');
    try {
      await prod.databases.common().collection('users').insertOne(legacyUser(30, { role: 'SA' }));
      const info: string[] = [];
      const error: string[] = [];
      const code = await main(['--env', 'production', '--apply'], {
        env: {},
        loadEnvFile: () => undefined,
        info: (line) => info.push(line),
        error: (line) => error.push(line),
        // The TLS rule is not weakened: the loader and client factory are replaced because the local server has no TLS.
        loadDatabaseConfig: () => ({ ...loadDatabaseConfig(env()), appEnv: 'production', dbNamePrefix: prod.prefix }),
        createClient: (config, options) => createMongoClient({ ...config, appEnv: 'development' }, options),
      });
      assert.equal(code, 0, error.join());
      assert.deepEqual(info, ['Applied on production: group administrators 1, granted 1, crm.w given 0, already present 0, skipped (matrix is not an object) 0, skipped (no stats.r) 0, errors 0']);
      assert.deepEqual(((await prod.databases.common().collection('users').findOne({}))!['permissions'] as Document)['crm'], { r: true, w: true });
      assert.equal(await crmOf(11), undefined, 'the development database was not touched');
    } finally {
      await prod.cleanup();
    }
  });

  it('opens only the common cluster', async () => {
    const uri = testMongoUri();
    const opened: string[] = [];
    const info: string[] = [];
    const code = await main(['--apply'], {
      env: env({ MONGODB_URI: undefined, MONGODB_CLUSTERS: 'cluster0,cluster1,cluster2', MONGODB_COMMON_CLUSTER: 'cluster1', MONGODB_URI_CLUSTER0: 'mongodb://127.0.0.1:1/?directConnection=true', MONGODB_URI_CLUSTER1: uri, MONGODB_URI_CLUSTER2: 'mongodb://127.0.0.1:2/?directConnection=true' }),
      loadEnvFile: () => undefined,
      info: (line) => info.push(line),
      error: () => undefined,
      createClient: (config, options) => {
        opened.push(config.mongodbUri.reveal());
        return createMongoClient(config, options);
      },
    });
    assert.equal(code, 0, info.join());
    assert.deepEqual(opened, [uri, uri]);
    assert.deepEqual(await crmOf(11), { r: true, w: true });
  });

  it('reports a close that fails without the connection string', async () => {
    const uri = testMongoUri();
    const errors: string[] = [];
    const code = await main([], {
      env: env({ MONGODB_ANALYTICS_URI: uri }),
      loadEnvFile: () => undefined,
      info: () => undefined,
      error: (line) => errors.push(line),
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
    assert.equal(code, 0);
    assert.equal(errors.filter((line) => line.startsWith('Error: close failed')).length, 2);
    assert.ok(errors.every((line) => !line.includes(uri)));
  });
});

describe('migrate-crm-permission: command line and configuration', () => {
  it('accepts exactly --env <name> and --apply, once each', async () => {
    for (const argv of [['--env'], ['--env', 'staging'], ['--env', 'PRODUCTION'], ['--apply', '--apply'], ['--env', 'development', '--env', 'development'], ['--bogus'], ['apply'], ['--apply=true'], ['--out', 'x']]) {
      const result = await run(argv);
      assert.equal(result.code, 1, argv.join(' '));
      assert.match(result.error.join(), /Usage/);
    }
    assert.equal((await run(['--apply', '--env', 'development'])).code, 0);
  });

  it('reports configuration problems by variable name', async () => {
    const result = await run([], {}, () => {
      throw Object.assign(new Error('ENOENT: no .env'), { code: 'ENOENT' });
    });
    assert.equal(result.code, 1);
    assert.match(result.error.join(), /APP_ENV: is required/);
  });

  it('tolerates only a missing .env file', async () => {
    const other = await run([], env(), () => {
      throw Object.assign(new Error('EISDIR: is a directory'), { code: 'EISDIR' });
    });
    assert.equal(other.code, 1);
    assert.match(other.error.join(), /EISDIR/);
    const thrown = await run([], env(), () => {
      throw 'not an error object';
    });
    assert.equal(thrown.code, 1);
    assert.match(thrown.error.join(), /Unknown error/);
  });

  it('fails cleanly when MongoDB is unreachable, without printing the URI', async () => {
    const uri = 'mongodb://127.0.0.1:1/?directConnection=true';
    const result = await run(['--apply'], env({ MONGODB_URI: uri, MONGODB_SERVER_SELECTION_TIMEOUT_MS: '1000' }));
    assert.equal(result.code, 1);
    assert.ok(result.error.length > 0);
    assert.ok(!result.error.join().includes(uri));
  });
});

describe('migrateCrmPermission (unit)', () => {
  it('counts a write that failed with something that is not an Error by its type only, and with an Error by its name', async () => {
    for (const [failure, name] of [['plain string with a-secret-name', 'string'], [new RangeError('a-secret-name'), 'RangeError']] as const) {
      const errors: string[] = [];
      const counts = [4, 1, 2, 1, 0];
      const aggregate = () => ({ toArray: () => Promise.resolve([{ _id: 'SA', count: 2 }, { _id: 7, count: 1 }, { _id: null, count: 3 }]) });
      const fake = { collection: () => ({ countDocuments: () => Promise.resolve(counts.shift()), aggregate, updateMany: () => Promise.reject(failure) }) } as unknown as Db;
      const report = await migrateCrmPermission(fake, { apply: true, onError: (errorName) => errors.push(errorName) });
      assert.deepEqual(report, { saUsers: 4, alreadyPresent: 1, skipped: 1, skippedWithoutStats: 1, granted: 0, writeGranted: 0, writeHolders: { SA: 2, other: 4 }, errors: 1 });
      assert.deepEqual(errors, [name]);
    }
  });
});

interface Outcome {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the real CLI in an empty directory that holds only the given `.env`; the parent environment is not inherited. */
async function runCli(args: string[], dotEnv: string | undefined): Promise<Outcome> {
  const cwd = await mkdtemp(join(tmpdir(), 'flood-migrate-crm-'));
  try {
    if (dotEnv !== undefined) {
      await writeFile(join(cwd, '.env'), dotEnv);
    }
    return await new Promise<Outcome>((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], { cwd, env: process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {} });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const dotEnv = (overrides: Record<string, string | undefined> = {}): string =>
  Object.entries(env(overrides))
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

describe('node src/tools/migrate-crm-permission/cli.ts', () => {
  it('reads .env and, by default, only counts', async () => {
    const outcome = await runCli([], dotEnv());
    assert.equal(outcome.code, 0, outcome.stderr);
    assert.match(outcome.stdout, /^Dry run on development, nothing written: group administrators 12, already present 4, skipped \(matrix is not an object\) 4, skipped \(no stats.r\) 2, to grant 2/);
    assert.equal(await crmOf(11), undefined);
  });

  it('writes with --apply', async () => {
    const outcome = await runCli(['--apply'], dotEnv());
    assert.equal(outcome.code, 0, outcome.stderr);
    assert.match(outcome.stdout, /granted 2/);
    assert.deepEqual(await crmOf(11), { r: true, w: true });
  });

  it('exits 1 when there is no .env and no environment, on unknown arguments and on another environment', async () => {
    const missing = await runCli([], undefined);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /APP_ENV/);
    const unknown = await runCli(['--bogus'], dotEnv());
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /Usage/);
    const other = await runCli([], dotEnv({ APP_ENV: 'production', MONGODB_URI: 'mongodb://127.0.0.1:1/?tls=true' }));
    assert.equal(other.code, 1);
    assert.match(other.stderr, /does not match/);
  });
});
