import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { TableQrConfig } from '../../src/config.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { auditTableQr } from '../../src/modules/table-qr/table-qr.audit.ts';
import { createTableQrEvents } from '../../src/modules/table-qr/table-qr.events.ts';
import { createKeyOpener } from '../../src/modules/table-qr/table-qr.open.ts';
import { createTableQrKeysRepository, genOf, keyFromDocument } from '../../src/modules/table-qr/table-qr.keys.repository.ts';
import { createTableQrResolver } from '../../src/modules/table-qr/table-qr.resolver.ts';
import { createTableQrService } from '../../src/modules/table-qr/table-qr.service.ts';
import { openTableQrSecret, sealTableQrSecret } from '../../src/modules/table-qr/table-qr.cipher.ts';
import { encodeCode } from '../../src/modules/table-qr/table-qr.rule.ts';
import type { TableQrKey, TableQrPlace } from '../../src/modules/table-qr/table-qr.types.ts';

const config: TableQrConfig = { kek: { id: 'kek-1', key: new Secret(randomBytes(32).toString('base64url')) }, previousKek: null, baseUrl: 'https://pay.example.test/t' };
const [groupId, placeId] = [new ObjectId(), new ObjectId()];
const client = { requestId: 'req-1', ip: null, userAgent: null };
const rejection = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    return error instanceof AppError ? error.code : 'OTHER';
  }
  return 'RESOLVED';
};
const place = (overrides: Partial<TableQrPlace> = {}): TableQrPlace => ({ id: placeId, name: 'P', floodPayEnabled: true, qrPaymentEnabled: true, mode: 'static', rooms: [{ id: 'r', name: 'R', tables: [{ id: 't1', name: '1' }] }], ...overrides });
const keyDocument = (overrides: Partial<TableQrKey> = {}): TableQrKey => {
  const kid = randomBytes(8).toString('base64url');
  return { id: new ObjectId(), kid, groupId, placeId, secret: sealTableQrSecret(config, randomBytes(32), kid, groupId, placeId), gens: {}, status: 'active', createdAt: new Date(), createdBy: { kind: 'user', id: new ObjectId() }, rotatedAt: null, secretDelivered: null, revokedAt: null, revokedBy: null, ...overrides };
};

describe('the audit of the QR codes', () => {
  it('adds the address of the client only when there is one', async () => {
    const log = memoryActivityLog();
    const base = { action: 'tableQrKey.created' as const, actor: { kind: 'system' as const }, groupId, placeId, metadata: { kid: 'k' } };
    await auditTableQr(log, { ...base, client });
    await auditTableQr(log, { ...base, client: { ...client, ip: '203.0.113.9' } });
    assert.deepEqual(log.entries.map((entry) => entry.ip), [undefined, '203.0.113.9']);
  });
});

describe('the events of the QR codes', () => {
  const caller = { scope: { kind: 'platform' } } as never;
  it('records nothing and says so when the indexes of the events are not there or anything fails', async () => {
    const logs = memoryLogger();
    const failing = createTableQrEvents({ databases: {} as never, indexes: { ensure: async () => false }, announcer: { announce: async () => undefined }, logger: logs.logger, now: () => 1 });
    assert.equal(await failing.notify(caller, { groupId } as never, placeId, 'tableQrKey.rotated'), false);
    const throwing = createTableQrEvents({ databases: {} as never, indexes: { ensure: async () => { throw new Error('boom'); } }, announcer: { announce: async () => undefined }, logger: logs.logger, now: () => 1 });
    assert.equal(await throwing.notify(caller, { groupId } as never, placeId, 'tableQrKey.rotated'), false);
    const nameless = createTableQrEvents({ databases: {} as never, indexes: { ensure: async () => { throw null; } }, announcer: { announce: async () => undefined }, logger: logs.logger, now: () => 1 });
    assert.equal(await nameless.notify(caller, { groupId } as never, placeId, 'tableQr.tableRegenerated'), false);
    assert.deepEqual(logs.events.map((event) => event['level']), ['error', 'error', 'error']);
    assert.equal(logs.events.some((event) => JSON.stringify(event).includes('boom')), false);
  });
});

describe('the keys repository over corrupt documents and a lost race', () => {
  it('reads what is stored defensively', () => {
    const odd = keyFromDocument({ _id: new ObjectId(), kid: 'k', groupId, placeId, secret: {}, gens: { a: 1, b: -1, c: 1.5, d: 'x', e: 0 }, status: 'other', createdAt: new Date(), createdBy: { kind: 'user', id: new ObjectId() }, revokedBy: { kind: 'robot', id: 5 } });
    assert.deepEqual([{ ...odd.gens }, odd.status, odd.rotatedAt, odd.revokedAt, odd.revokedBy], [{ a: 1, e: 0 }, 'revoked', null, null, null]);
    assert.deepEqual({ ...keyFromDocument({ _id: new ObjectId(), kid: 'k', status: 'active', gens: 'nope', createdBy: null, rotatedAt: new Date(0) }).gens }, {});
    assert.deepEqual({ ...keyFromDocument({ _id: new ObjectId(), kid: 'k', status: 'active', gens: null }).gens }, {});
  });

  it('returns the key the other call made when the insert hit the unique index, and fails when there is none or the error is another', async () => {
    const duplicate = new MongoServerError({ message: 'duplicate', code: 11000 });
    const existing: Document = { _id: new ObjectId(), kid: 'k', groupId, placeId, status: 'active', createdBy: { kind: 'user', id: new ObjectId() } };
    const repository = (failure: unknown, found: Document | null) =>
      createTableQrKeysRepository({ common: () => ({ collection: () => ({ findOneAndUpdate: async () => { throw failure; }, findOne: async () => found }) }) } as never);
    const wanted = { ...keyDocument(), id: undefined } as never;
    const raced = await repository(duplicate, existing).createIfAbsent(wanted);
    assert.deepEqual([raced.created, raced.key.kid], [false, 'k']);
    await assert.rejects(repository(duplicate, null).createIfAbsent(wanted), (error) => error === duplicate);
    const other = new MongoServerError({ message: 'other', code: 5 });
    await assert.rejects(repository(other, existing).createIfAbsent(wanted), (error) => error === other);
    const plain = new Error('plain');
    await assert.rejects(repository(plain, existing).createIfAbsent(wanted), (error) => error === plain);
  });
});

describe('the increment of the generation of a table', () => {
  it('says gone when the key is no longer active and full when it is active but holds the most tables', async () => {
    const repository = (counted: number) => createTableQrKeysRepository({ common: () => ({ collection: () => ({ findOneAndUpdate: async () => null, countDocuments: async () => counted }) }) } as never);
    assert.deepEqual(await repository(0).bumpGeneration('k', 't1'), { kind: 'gone' });
    assert.deepEqual(await repository(1).bumpGeneration('k', 't1'), { kind: 'full' });
  });
});

describe('the service where the routes cannot reach', () => {
  const unused = {} as never;
  const make = (overrides: Record<string, unknown> = {}) =>
    createTableQrService({ config, keys: unused, places: unused, events: unused, passwordRecheck: unused, activityLog: memoryActivityLog(), logger: memoryLogger().logger, now: () => 1, ...overrides });
  const principal = { userId: new ObjectId(), role: 'SA', scope: { kind: 'platform' } } as never;
  const access = { groupId } as never;
  const store = { placeId, groupId, keyId: new ObjectId(), scope: { kind: 'store', placeId } } as never;

  it('is 503 for every operation while the QR codes are not configured', async () => {
    const off = make({ config: null });
    assert.deepEqual(
      await Promise.all([
        rejection(off.createKey(principal, access, placeId, client)),
        rejection(off.rotateKey(principal, access, placeId, 'x', client)),
        rejection(off.listTables(principal, access, placeId, {})),
        rejection(off.regenerateTable(principal, access, placeId, 't1', client)),
        rejection(off.storeTableQr(store, access, {}, client)),
        rejection(off.storeCreateKey(store, access, client)),
      ]),
      Array(6).fill('SERVICE_UNAVAILABLE'),
    );
  });

  it('is 404 for a place the copy does not have, for the till too', async () => {
    const service = make({ places: { read: async () => null } });
    assert.equal(await rejection(service.createKey(principal, access, placeId, client)), 'NOT_FOUND');
    assert.equal(await rejection(service.storeTableQr(store, access, {}, client)), 'NOT_FOUND');
    assert.equal(await rejection(service.storeCreateKey(store, access, client)), 'NOT_FOUND');
  });

  it('is 404 when the key went away between the read and the increment, and does not open the secret of a key it cannot', async () => {
    const key = keyDocument();
    const service = make({ places: { read: async () => place() }, keys: { findActiveByPlace: async () => key, bumpGeneration: async () => ({ kind: 'gone' }) }, events: { notify: async () => true } });
    assert.equal(await rejection(service.regenerateTable(principal, access, placeId, 't1', client)), 'NOT_FOUND');
    const stranger = keyDocument({ secret: { ...keyDocument().secret, kekId: 'unknown' } });
    const broken = make({ places: { read: async () => place() }, keys: { findActiveByPlace: async () => stranger } });
    assert.equal(await rejection(broken.listTables(principal, access, placeId, {})), 'SERVICE_UNAVAILABLE');
  });
});

describe('the resolver where the routes cannot reach', () => {
  const principal = { integratorId: new ObjectId() } as never;
  const key = keyDocument();
  const code = encodeCode(Buffer.from(key.kid, 'base64url'), randomBytes(16));
  const granted = { groupId, placeId, integratorId: new ObjectId(), grantId: new ObjectId(), placeIds: null, permissions: new Set(['tableBills:read']) };
  const make = (overrides: Record<string, unknown> = {}) => {
    const consumed: number[] = [];
    const resolver = createTableQrResolver({
      config,
      keys: { findActiveByKid: async () => key, resealSecret: async () => true },
      places: { read: async () => place(), openBills: async () => [] },
      grant: async () => granted as never,
      groups: { findAccess: async () => ({ availability: 'available', group: { _id: groupId } }), resolveCluster: () => 'cluster0' },
      missesPerIntegrator: 10,
      missesPerKid: 5,
      rateLimiter: { consume: async () => (consumed.push(1), { allowed: true, limit: 1, remaining: 1, resetSeconds: 1 }) },
      logger: memoryLogger().logger,
      ...overrides,
    } as never);
    return { resolver, consumed };
  };

  it('is 503 while the QR codes are not configured', async () => {
    assert.equal(await rejection(make({ config: null }).resolver.resolve(principal, code)), 'SERVICE_UNAVAILABLE');
  });

  it('passes on a refusal of the grant that is not a miss, and counts the other ones', async () => {
    const forbidden = make({ grant: async () => { throw new AppError('FORBIDDEN'); } });
    assert.equal(await rejection(forbidden.resolver.resolve(principal, code)), 'FORBIDDEN');
    assert.equal(forbidden.consumed.length, 0);
    const unexpected = make({ grant: async () => { throw new Error('down'); } });
    await assert.rejects(unexpected.resolver.resolve(principal, code), /down/);
    const missing = make({ grant: async () => { throw new AppError('NOT_FOUND'); } });
    assert.equal(await rejection(missing.resolver.resolve(principal, code)), 'NOT_FOUND');
    // The miss counts for the integrator and, as the key exists, for the key.
    assert.equal(missing.consumed.length, 2);
  });

  it('is 429 when the miss itself takes the counter over the limit (two requests at once), and 404 for a group or a place the copies do not have', async () => {
    const raced = make({ rateLimiter: { consume: async () => ({ allowed: false, limit: 1, remaining: 0, resetSeconds: 7 }) }, keys: { findActiveByKid: async () => null } });
    assert.equal(await rejection(raced.resolver.resolve(principal, code)), 'RATE_LIMITED');
    assert.equal(await rejection(make({ groups: { findAccess: async () => null, resolveCluster: () => 'cluster0' } }).resolver.resolve(principal, code)), 'NOT_FOUND');
    assert.equal(await rejection(make({ places: { read: async () => null, openBills: async () => [] } }).resolver.resolve(principal, code)), 'NOT_FOUND');
  });
});

describe('the opener of the keys', () => {
  const previous = { id: 'kek-0', key: new Secret(randomBytes(32).toString('base64url')) };
  const rotated: TableQrConfig = { ...config, previousKek: previous };
  const legacy = (): { key: TableQrKey; secret: Buffer } => {
    const kid = randomBytes(8).toString('base64url');
    const secret = randomBytes(32);
    return { key: keyDocument({ kid, secret: sealTableQrSecret({ ...config, kek: previous }, secret, kid, groupId, placeId) }), secret };
  };

  it('opens a key of the current KEK and does not write', async () => {
    const calls: unknown[] = [];
    const { logger } = memoryLogger();
    const key = keyDocument();
    const opened = await createKeyOpener({ config, keys: { resealSecret: async (...args) => (calls.push(args), true) }, logger })(key);
    assert.equal(opened.secret.length, 32);
    assert.deepEqual(calls, []);
  });

  it('encrypts a key of the previous KEK again under the current one, conditioned on the KEK that was read', async () => {
    const calls: Array<[string, string, { kekId: string }]> = [];
    const { logger } = memoryLogger();
    const { key, secret } = legacy();
    const opened = await createKeyOpener({ config: rotated, keys: { resealSecret: async (kid, from, sealed) => (calls.push([kid, from, sealed]), true) }, logger })(key);
    assert.deepEqual(opened.secret, secret);
    assert.deepEqual([calls.length, calls[0]![0], calls[0]![1], calls[0]![2].kekId], [1, key.kid, 'kek-0', 'kek-1']);
    // What was stored opens with the current KEK alone and gives the same secret.
    assert.deepEqual(openTableQrSecret(config, calls[0]![2] as never, key.kid, groupId, placeId), secret);
  });

  it('does not fail the request when the new encryption cannot be stored, and says so without the secret', async () => {
    const { logger, lines } = memoryLogger();
    const { key, secret } = legacy();
    const opened = await createKeyOpener({ config: rotated, keys: { resealSecret: async () => { throw new Error('down'); } }, logger })(key);
    assert.deepEqual(opened.secret, secret);
    assert.equal(lines.some((line) => line.includes('encrypted again')), true);
    assert.equal(lines.some((line) => line.includes(secret.toString('base64url'))), false);
  });

  it('is 503 for a key it cannot open', async () => {
    const { logger } = memoryLogger();
    const { key } = legacy();
    await assert.rejects(createKeyOpener({ config, keys: { resealSecret: async () => true }, logger })(key), (error) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
  });
});

describe('the generation of a table by its own name', () => {
  it('never reads the prototype of the generations', () => {
    const gens = keyFromDocument({ _id: new ObjectId(), kid: 'k', status: 'active', gens: { t1: 2, ['__proto__']: 3 } }).gens;
    assert.deepEqual([genOf(gens, 't1'), genOf(gens, 'constructor'), genOf(gens, 'toString'), genOf(gens, 'hasOwnProperty'), genOf({}, '__proto__')], [2, 0, 0, 0, 0]);
  });
});
