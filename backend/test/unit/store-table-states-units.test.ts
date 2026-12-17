import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoError, MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { memoryLogger } from '../helpers/app.ts';
import { ROOMS_OWNED_FIELDS } from '../../src/db/collections.ts';
import { looseIssueOf, looseObject, walkJson } from '../../src/shared/validation/loose-json.ts';
import type { LooseJsonLimits } from '../../src/shared/validation/loose-json.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { CHECKOUT_KEYS, CUSTOMER_KEYS, LINE_KEYS, LINE_NESTING_LEVELS } from '../../src/modules/store-table-states/store-table-states.allowlists.ts';
import { RECOVERY_PROJECTION, buildTableStateDocument, tableStateItemOf, tableStateKey } from '../../src/modules/store-table-states/store-table-states.document.ts';
import { TABLE_STATES_INDEX_RETRY_MS, TABLE_STATES_KEY_INDEX, TABLE_STATES_PLACE_INDEX, createTableStatesIndexGuard, createTableStatesIndexes } from '../../src/modules/store-table-states/store-table-states.indexes.ts';
import { isPlainObject, reduceCheckout, reduceCustomer, reduceLine } from '../../src/modules/store-table-states/store-table-states.reduce.ts';
import { createStoreTableStatesRepository } from '../../src/modules/store-table-states/store-table-states.repository.ts';
import type { StoreTableStatesRepository } from '../../src/modules/store-table-states/store-table-states.repository.ts';
import { putTableStateBody } from '../../src/modules/store-table-states/store-table-states.schemas.ts';
import { MAX_TABLE_STATES_PER_PLACE, TABLE_STATE_MIN_COMMIT_MS, TABLE_STATE_WRITE_DEADLINE_MS, createStoreTableStatesService } from '../../src/modules/store-table-states/store-table-states.service.ts';
import type { StoreTableStatesContext } from '../../src/modules/store-table-states/store-table-states.service.ts';

const limits = { depth: 3, nodes: 10, text: 4, list: 4 };

describe('the walker of an untrusted JSON value (shared with the product object of the sales)', () => {
  const walk = (value: unknown, bounds: LooseJsonLimits = limits) => walkJson(value, 1, { nodes: 0 }, bounds);

  it('accepts JSON within the limits and names the first limit it breaks, never a value', () => {
    assert.equal(walk({ a: [1, 'abc', null, true] }), null);
    assert.equal(walk({ a: { b: { c: { d: 1 } } } }), 'depth');
    assert.equal(walk({ a: 'abcde' }), 'tooMany');
    assert.equal(walk([1, 2, 3, 4, 5]), 'tooMany');
    assert.equal(walk(new Array(11).fill(0), { ...limits, list: 100 }), 'tooMany');
    assert.equal(walk('x'.repeat(100), { depth: 3, nodes: 10 }), null, 'no limit of the text when none is given');
    assert.equal(walk(new Array(50).fill(0), { depth: 3, nodes: 100 }), null, 'no limit of the list when none is given');
  });

  it('refuses what JSON does not have and what is not well formed', () => {
    for (const value of [Number.NaN, Infinity, -Infinity]) {
      assert.equal(walk({ n: value }), 'type');
    }
    for (const value of [undefined, 1n, () => 1, Symbol('x')]) {
      assert.equal(walk({ n: value }), 'type');
    }
    assert.equal(walk({ n: '\ud800' }), 'format');
    assert.equal(walk({ ['\ud800']: 1 }), 'format');
    for (const key of ['$x', 'a.b', '__proto__', 'constructor', 'prototype', 'a\u0000b']) {
      assert.equal(walk({ [key]: 1 }), 'forbiddenKey', key);
    }
  });

  it('builds a schema that reports the problem at the path of the object', () => {
    const schema = looseObject(limits);
    assert.deepEqual(validate(schema, { a: 1 }, '(body)'), { a: 1 });
    for (const [value, issue] of [[[], 'type'], ['x', 'type'], [null, 'type'], [{ a: { b: { c: { d: 1 } } } }, 'tooDeep'], [{ $a: 1 }, 'forbiddenKey']] as const) {
      assert.throws(() => validate(schema, value, '(body)'), (error: { details: Array<{ field: string; issue: string }> }) => error.details[0]!.field === '(body)' && error.details[0]!.issue === issue);
    }
    assert.deepEqual([looseIssueOf('depth'), looseIssueOf('format')], ['tooDeep', 'format']);
  });
});

describe('the reduction of a bill', () => {
  it('keeps the keys of the allowlist as they are, with null and empty blocks, and drops the rest', () => {
    const reduced = reduceCheckout({ device: { x: 1 }, unknown: 1, tableFromParent: 1, localSavedTimestamp: 1, sent: 1, payments: [], metadata: {}, hotel: null, savedTimestamp: 5, table: { originalTable: { id: 'a' }, subtables: [{ id: 'a-1' }] } });
    assert.deepEqual(reduced, { payments: [], metadata: {}, hotel: null, savedTimestamp: 5, table: { originalTable: { id: 'a' }, subtables: [{ id: 'a-1' }] } });
    assert.equal(CHECKOUT_KEYS.includes('device'), false);
    assert.equal(new Set(CHECKOUT_KEYS).size, CHECKOUT_KEYS.length);
    assert.equal(new Set(LINE_KEYS).size, LINE_KEYS.length);
    assert.deepEqual(reduceCheckout({}), {});
  });

  it('reduces the lines and the lines inside them, and leaves what is not a list of objects as it is', () => {
    const row = { _id: 'x', prices: 1, sent: null, qt: 1, variants: [1] };
    const reduced = reduceCheckout({
      products: [{ ...row, selectedVariants: { plus: [row, 'junk'], minus: 'not a list', other: 1 }, modularBundleSelected: { products: [row], name: 'dropped' } }, 'junk', null],
      returnedGoods: [row],
    });
    assert.deepEqual(reduced['returnedGoods'], [{ _id: 'x', sent: null, qt: 1 }]);
    assert.deepEqual(reduced['products'], [{ _id: 'x', sent: null, qt: 1, selectedVariants: { plus: [{ _id: 'x', sent: null, qt: 1 }, 'junk'], minus: 'not a list' }, modularBundleSelected: { products: [{ _id: 'x', sent: null, qt: 1 }] } }, 'junk', null]);
    assert.deepEqual(reduceCheckout({ products: 'x', returnedGoods: {} }), { products: 'x', returnedGoods: {} });
    assert.deepEqual(reduceLine({ selectedVariants: 'x', modularBundleSelected: null, qt: 1 }), { selectedVariants: 'x', modularBundleSelected: null, qt: 1 });
    assert.deepEqual(reduceLine({ selectedVariants: { info: [{ a: 1, name: 'n' }] } }), { selectedVariants: { info: [{ name: 'n' }] } });
    assert.deepEqual(reduceLine({ selectedVariants: { other: 1 }, modularBundleSelected: { name: 'x' } }), { selectedVariants: {}, modularBundleSelected: {} }, 'a container keeps its lists only');
  });

  it('keeps the lines inside lines down to the last level, whose containers are dropped', () => {
    const nest = (levels: number): Record<string, unknown> => ({ qt: levels, ...(levels > 0 ? { selectedVariants: { plus: [nest(levels - 1)] }, modularBundleSelected: { products: [nest(levels - 1)] } } : {}) });
    let level: unknown = reduceLine(nest(5));
    let depth = 1;
    while (isPlainObject(level) && isPlainObject(level['selectedVariants'])) {
      level = (level['selectedVariants']['plus'] as unknown[])[0];
      depth += 1;
    }
    assert.equal(depth, LINE_NESTING_LEVELS, 'the line of the last level has no containers');
    assert.deepEqual(level, { qt: 5 - (LINE_NESTING_LEVELS - 1) });
  });

  it('drops the three members that are written but never read back, and keeps the rest of their blocks', () => {
    const reduced = reduceCheckout({
      metadata: { document: { sale: 1 }, keep: 1 },
      transactions: [{ cardPan: '4111', amount: 1 }, 'junk', null],
      payments: [{ id: 1, metadata: { mac: 'm', other: 2 } }, { id: 2 }, { id: 3, metadata: null }, 'junk'],
    });
    assert.deepEqual(reduced, { metadata: { keep: 1 }, transactions: [{ amount: 1 }, 'junk', null], payments: [{ id: 1, metadata: { other: 2 } }, { id: 2 }, { id: 3, metadata: null }, 'junk'] });
    assert.deepEqual(reduceCheckout({ metadata: null, transactions: 'x', payments: {} }), { metadata: null, transactions: 'x', payments: {} });
    assert.deepEqual(reduceCheckout({ metadata: {} }), { metadata: {} });
  });

  it('reduces the customer to what the point of sale reads', () => {
    const customer = { _id: 'c', name: 'Mario', account: { password: 'x' }, tokens: ['t'], fidelities: [{ code: 'A', points: 1, history: [] }, 'junk'], cGroup: { priceListId: 'l', other: 1 }, fattura_elettronica: { pec: 'p', other: 1 } };
    assert.deepEqual(reduceCustomer(customer), { _id: 'c', name: 'Mario', fidelities: [{ code: 'A', points: 1 }, 'junk'], cGroup: { priceListId: 'l' }, fattura_elettronica: { pec: 'p' } });
    assert.deepEqual(reduceCustomer({ name: 'x', fidelities: 'x', cGroup: null, fattura_elettronica: 3 }), { name: 'x', fidelities: 'x', cGroup: null, fattura_elettronica: 3 });
    assert.equal(reduceCustomer(null), null);
    assert.equal(CUSTOMER_KEYS.includes('birthDate'), false);
    assert.deepEqual(reduceCustomer({ name: 'x', birthDate: '1970-01-01' }), { name: 'x' });
    assert.equal(reduceCustomer('Mario'), 'Mario');
    assert.deepEqual(reduceCheckout({ customer: null }), { customer: null });
  });

  it('tells a plain object from anything else', () => {
    assert.deepEqual([{}, Object.create(null), JSON.parse('{"a":1}')].map(isPlainObject), [true, true, true]);
    assert.deepEqual([null, [], 'x', 1, new Date(), new ObjectId()].map(isPlainObject), [false, false, false, false, false, false]);
  });
});

describe('the document of a bill and the bill read back', () => {
  const placeId = new ObjectId();
  const companyId = new ObjectId();
  const storeKeyId = new ObjectId();

  it('keeps the timestampId of the bill as its id for the QR codes only when it has the canonical shape', () => {
    const billIdOf = (timestampId: unknown) => (buildTableStateDocument({ checkout: { timestampId }, companyId, placeId, tableId: 't1', savedAt: 9, storeKeyId })['floodCloud'] as { billId: unknown }).billId;
    assert.equal(billIdOf('1700000000000-ab_C'), '1700000000000-ab_C');
    assert.equal(billIdOf('x'.repeat(64)), 'x'.repeat(64));
    assert.deepEqual([billIdOf('x'.repeat(65)), billIdOf(''), billIdOf('a b'), billIdOf(5), billIdOf(undefined), billIdOf(null)], [null, null, null, null, null, null]);
  });

  it('builds the document in the shape of the legacy, with the ids of the key and the container of this backend', () => {
    const document = buildTableStateDocument({ checkout: { finalTotalCheckout: 1 }, companyId, placeId, tableId: 't1', savedAt: 9, storeKeyId });
    assert.deepEqual(document, { finalTotalCheckout: 1, companyId, placeId, floodCloud: { v: 1, key: `${placeId.toHexString()}|t1`, savedAt: 9, storeKeyId, billId: null } });
    assert.equal(tableStateKey(placeId, 't1'), `${placeId.toHexString()}|t1`);
    assert.ok(Object.keys(document).every((name) => ROOMS_OWNED_FIELDS.includes(name)));
    assert.ok(CHECKOUT_KEYS.every((name) => ROOMS_OWNED_FIELDS.includes(name)), 'what is kept is what is owned');
    assert.equal('device' in RECOVERY_PROJECTION, false);
    assert.deepEqual([RECOVERY_PROJECTION['table'], RECOVERY_PROJECTION['savedTimestamp'], RECOVERY_PROJECTION['floodCloud.savedAt']], [1, 1, 1]);
  });

  it('reads a stored bill with dotted paths down to the kept keys, none of them the prefix of another, and gives back a customer that is null', () => {
    const paths = Object.keys(RECOVERY_PROJECTION);
    for (const path of paths) {
      assert.ok(!paths.some((other) => other !== path && other.startsWith(`${path}.`)), `${path} is the prefix of another path`);
    }
    for (const whole of ['products', 'returnedGoods', 'customer']) {
      assert.equal(whole in RECOVERY_PROJECTION, false, whole);
    }
    for (const kept of ['products._id', 'products.price', 'products.selectedVariants.plus.qt', 'products.selectedVariants.info.name', 'products.modularBundleSelected.products.selectedVariants.minus.qt', 'returnedGoods.sent', 'customer.name', 'customer.cGroup.priceListId', 'customer.fidelities.points', 'customer.fattura_elettronica.pec', 'table', 'payments', 'transactions']) {
      assert.equal(RECOVERY_PROJECTION[kept], 1, kept);
    }
    for (const dropped of ['products.prices', 'products.selectedVariants', 'products.selectedVariants.plus.selectedVariants', 'products.modularBundleSelected.products.modularBundleSelected', 'customer.account', 'customer.tokens', 'customer.birthDate', 'customer.cGroup', 'customer.fidelities', 'device', 'customer.cGroup.secret']) {
      assert.equal(dropped in RECOVERY_PROJECTION, false, dropped);
    }
    assert.ok('$cond' in (RECOVERY_PROJECTION['metadata'] as object), 'metadata is read without its document, by an expression');
    assert.ok(Object.keys(RECOVERY_PROJECTION).every((path) => path === 'customerIsNull' || path === 'floodCloud.savedAt' || CHECKOUT_KEYS.includes(path.split('.')[0]!)));
    const _id = ObjectId.createFromTime(1_700_000_000);
    const table = { originalTable: { id: 'abc-1' } };
    assert.deepEqual(tableStateItemOf({ _id, table, customerIsNull: true, savedTimestamp: 5 })!.checkout, { table, customer: null, savedTimestamp: 5 });
    assert.deepEqual(tableStateItemOf({ _id, table, customerIsNull: false, savedTimestamp: 5 })!.checkout, { table, savedTimestamp: 5 });
  });

  it('returns a bill that can be returned, and skips the ones that cannot', () => {
    const _id = ObjectId.createFromTime(1_700_000_000);
    const table = { originalTable: { id: 'abc-1' } };
    assert.deepEqual(tableStateItemOf({ _id, table, floodCloud: { savedAt: 7 }, savedTimestamp: 5 }), { tableId: 'abc-1', savedAt: 7, checkout: { table, savedTimestamp: 5 } });
    assert.deepEqual(tableStateItemOf({ _id, table, savedTimestamp: 5 })!.savedAt, 5);
    assert.deepEqual(tableStateItemOf({ _id, table, floodCloud: { savedAt: 'x' }, savedTimestamp: new Date(8000) })!.savedAt, 8000);
    assert.deepEqual(tableStateItemOf({ _id, table, savedTimestamp: '9000' })!.savedAt, 9000);
    assert.deepEqual(tableStateItemOf({ _id, table, floodCloud: 'x', savedTimestamp: -1 }), { tableId: 'abc-1', savedAt: 1_700_000_000_000, checkout: { table, savedTimestamp: 1_700_000_000_000 } });
    assert.equal(tableStateItemOf({ _id: 'text', table }), null);
    for (const bad of [undefined, 'x', {}, { originalTable: 'x' }, { originalTable: {} }, { originalTable: { id: 5 } }, { originalTable: { id: 'No Good' } }]) {
      assert.equal(tableStateItemOf({ _id, table: bad }), null);
    }
  });
});

describe('the schema of the write of a bill', () => {
  it('reduces the bill it validates and tells the id of its table', () => {
    const parsed = validate(putTableStateBody, { savedAt: 1, checkout: { table: { originalTable: { id: 't1' } }, device: { x: 1 }, products: [{ _id: 'a', prices: 1 }] } }, '(body)');
    assert.deepEqual(parsed, { savedAt: 1, checkout: { tableId: 't1', document: { table: { originalTable: { id: 't1' } }, products: [{ _id: 'a' }] } } });
  });
});

describe('the indexes of the state of the tables', () => {
  const groupId = new ObjectId();

  /** A database whose `rooms` answers every `createIndex` as the test says and lists the indexes it says (by default the unique partial one, as the real server would after creating them). */
  function fakeDb(answer: (spec: Record<string, unknown>) => Promise<string>, calls: unknown[] = [], listed?: Array<Record<string, unknown>>): Db {
    return {
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer(key)),
        listIndexes: () => ({ toArray: async () => listed ?? [{ name: '_id_' }, { name: 'floodCloud.key_1', unique: true, key: { 'floodCloud.key': 1 }, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }] }),
      }),
    } as unknown as Db;
  }

  it('creates the unique partial index of the key and the supporting one, and says so only when the server lists the unique one', async () => {
    const calls: unknown[] = [];
    const logs = memoryLogger();
    assert.equal(await createTableStatesIndexes(fakeDb(async () => 'ok', calls), groupId, logs.logger), true);
    assert.deepEqual(calls, [
      ['rooms', { 'floodCloud.key': 1 }, { name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }],
      ['rooms', { placeId: 1, 'table.originalTable.id': 1 }, { name: 'placeId_1_table.originalTable.id_1' }],
    ]);
    assert.deepEqual([TABLE_STATES_KEY_INDEX.options.name, TABLE_STATES_PLACE_INDEX.options.name], ['floodCloud.key_1', 'placeId_1_table.originalTable.id_1']);
    const right = { name: 'floodCloud.key_1', unique: true, key: { 'floodCloud.key': 1 }, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } };
    assert.equal(await createTableStatesIndexes(fakeDb(async () => 'ok', [], [right]), groupId, logs.logger), true);
    assert.equal(await createTableStatesIndexes(fakeDb(async () => 'ok', [], [{ ...right, partialFilterExpression: { 'floodCloud.key': { $type: 2 } } }]), groupId, logs.logger), true, 'the type as the number the server may give');
    const wrong = [{ ...right, key: { other: 1 } }, { ...right, key: { 'floodCloud.key': 1, other: 1 } }, { ...right, partialFilterExpression: { other: { $type: 'string' } } }, { ...right, partialFilterExpression: { 'floodCloud.key': { $exists: true } } }, { ...right, partialFilterExpression: { 'floodCloud.key': { $type: 'string' }, extra: 1 } }, { ...right, partialFilterExpression: { 'floodCloud.key': { $type: 'int' } } }, { ...right, key: undefined }, { ...right, unique: false }];
    for (const listed of [[{ name: 'floodCloud.key_1' }], [{ name: 'floodCloud.key_1', unique: true }], [{ name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }], [], ...wrong.map((index) => [index])]) {
      assert.equal(await createTableStatesIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false, JSON.stringify(listed));
    }
  });

  it('treats an index that is there or being built as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    for (const codeName of ['IndexOptionsConflict', 'IndexBuildAlreadyInProgress', 'IndexKeySpecsConflict']) {
      assert.equal(await createTableStatesIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName, code: 85 }))), groupId, logs.logger), true);
    }
    assert.equal(await createTableStatesIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 })), [], [{ name: 'floodCloud.key_1' }]), groupId, logs.logger), false);
    assert.equal(await createTableStatesIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createTableStatesIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), false);
    assert.equal(logs.lines.filter((line) => /could not be created/.test(line)).length, 2);
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('never rejects when listing the indexes fails after a conflict: logs only the error name, answers false and tries again after the pause', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    let calls = 0;
    let listFails: unknown = Object.assign(new Error('secret message'), { name: 'MongoNetworkError' });
    const db = {
      collection: () => ({
        createIndex: () => {
          calls += 1;
          return Promise.reject(Object.assign(new Error('secret message'), { codeName: 'IndexOptionsConflict', code: 85 }));
        },
        listIndexes: () => ({ toArray: () => (listFails === null ? Promise.resolve([{ name: 'x', unique: true }]) : Promise.reject(listFails)) }),
      }),
    } as unknown as Db;
    const logs = memoryLogger();
    const guard = createTableStatesIndexGuard({ group: () => db } as never, logs.logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    assert.equal(calls, 1);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause: no new try, still no rejection');
    assert.equal(calls, 1);
    assert.ok(logs.lines.some((line) => /failed/.test(line) && line.includes('MongoNetworkError')));
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
    listFails = null;
    now += TABLE_STATES_INDEX_RETRY_MS;
    await guard.ensure(principal, access);
    assert.equal(calls, 2, 'tried again after the pause');
    // A rejection that is not an object at all is still absorbed.
    listFails = undefined;
    const odd = createTableStatesIndexGuard({ group: () => ({ collection: () => ({ createIndex: () => Promise.reject(Object.assign(new Error('x'), { codeName: 'IndexOptionsConflict' })), listIndexes: () => ({ toArray: () => Promise.reject(null) }) }) }) } as never, memoryLogger().logger, () => now);
    assert.equal(await odd.ensure(principal, access), false);
  });

  it('asks once per group and process, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const calls: unknown[] = [];
    let fail = true;
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls) } as never;
    const guard = createTableStatesIndexGuard(databases, memoryLogger().logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false, 'inside the pause: no new try');
    assert.equal(calls.length, 1);
    fail = false;
    now += TABLE_STATES_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 3, 'one more try (two indexes), then nothing');
    const real = createTableStatesIndexGuard(databases, memoryLogger().logger);
    assert.equal(await real.ensure(principal, access), true, 'the clock defaults to the system one');
  });
});

describe('the repository of the state of the tables', () => {
  it('refuses to write a field this backend does not own', async () => {
    const principal = principalOf('SA', {});
    const access = (await accessFor(principal, principal.groupId!))!;
    const updates: unknown[][] = [];
    const repository = createStoreTableStatesRepository({ group: () => ({ collection: () => ({ updateOne: async (...args: unknown[]) => (updates.push(args), {}) }) }) } as never);
    await assert.rejects(repository.replace(principal, access, new ObjectId(), 'k', { device: {}, floodCloud: {} }), /does not own the field device/);
    await repository.replace(principal, access, new ObjectId(), 'k', { floodCloud: {}, placeId: new ObjectId() });
    // A value that is `undefined` is left out of the replacement, never written as `null`.
    await repository.replace(principal, access, new ObjectId(), 'k', { refund: undefined, userId: null, floodCloud: { billId: undefined, key: 'k' } });
    const stage = (updates[1]![1] as { $replaceWith: Record<string, Record<string, unknown>> }[])[0]!.$replaceWith;
    assert.deepEqual(Object.keys(stage).sort(), ['_id', 'floodCloud', 'userId']);
    assert.deepEqual(Object.keys(stage['floodCloud']!).sort(), ['key', 'rev']);
  });
});

describe('the service of the state of the tables, with the transaction and the repository replaced', () => {
  const placeId = new ObjectId();
  const store = { keyId: new ObjectId(), groupId: new ObjectId(), companyId: new ObjectId(), placeId, scope: { kind: 'store', placeIds: [placeId] } } as never;
  const access = { groupId: new ObjectId() } as never;
  const ctx: StoreTableStatesContext = { store, access };
  const body = (savedAt = 100, tableId = 't1') => ({ savedAt, checkout: { tableId, document: { finalTotalCheckout: 1 } } });
  const duplicate = () => new MongoServerError({ message: 'E11000 duplicate key', code: 11000 });
  const repository = (overrides: Partial<StoreTableStatesRepository> = {}): StoreTableStatesRepository => ({
    findSavedAt: async () => null,
    deleteLegacy: async () => 0,
    count: async () => 0,
    replace: async () => undefined,
    list: async () => [],
    remove: async () => 0,
    ...overrides,
  });
  const build = (repo: StoreTableStatesRepository, ensure = true) =>
    createStoreTableStatesService({ databases: {} as never, indexes: { ensure: async () => ensure }, now: () => 1_000, repositoryOver: () => repo, inTransaction: (_ctx, work) => work(repo), logger: memoryLogger().logger });

  it('writes once more when a concurrent write of the same new table made the bill first, and gives up on any other failure', async () => {
    let attempts = 0;
    const racing = repository({ replace: async () => { attempts += 1; if (attempts === 1) { throw duplicate(); } } });
    assert.equal(await build(racing).put(ctx, 't1', body()), 'saved');
    assert.equal(attempts, 2);
    const down = repository({ replace: async () => { throw new Error('down'); } });
    await assert.rejects(build(down).put(ctx, 't1', body()), /down/);
    const writes: string[] = [];
    const winner = repository({ findSavedAt: async () => (writes.length === 0 ? null : 500), replace: async () => { writes.push('x'); throw duplicate(); } });
    assert.equal(await build(winner).put(ctx, 't1', body(100)), 'stale', 'the second attempt sees the bill that won');
    const held = repository({ replace: async () => { throw duplicate(); } });
    await assert.rejects(build(held).put(ctx, 't1', body()), { code: 'CONFLICT', details: [{ field: 'tableId', issue: 'tableStateConflict' }] });
    let tries = 0;
    const failing = repository({ replace: async () => { tries += 1; throw tries === 1 ? duplicate() : new Error('down again'); } });
    await assert.rejects(build(failing).put(ctx, 't1', body()), /down again/);
  });

  it('refuses without the unique index, a bill saved ahead of the clock and a bill of another table, before any transaction', async () => {
    let opened = 0;
    const service = createStoreTableStatesService({ databases: {} as never, indexes: { ensure: async () => false }, now: () => 1_000, repositoryOver: () => repository(), inTransaction: (_ctx, work) => (opened += 1, work(repository())), logger: memoryLogger().logger });
    await assert.rejects(service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(build(repository()).put(ctx, 't1', body(1_000 + 5 * 60_000 + 1)), { code: 'VALIDATION_ERROR' });
    assert.equal(await build(repository()).put(ctx, 't1', body(1_000 + 5 * 60_000)), 'saved', 'five minutes ahead is the limit');
    await assert.rejects(build(repository()).put(ctx, 't1', body(100, 't2')), { code: 'VALIDATION_ERROR' });
    assert.equal(opened, 0);
  });

  it('counts the bills of the point of sale only for a table that is nowhere, and refuses at the ceiling', async () => {
    const counted: number[] = [];
    const counting = (count: number, extra: Partial<StoreTableStatesRepository> = {}) => repository({ count: async (_c, _a, _p, limit) => (counted.push(limit), count), ...extra });
    await assert.rejects(build(counting(MAX_TABLE_STATES_PER_PLACE)).put(ctx, 't1', body()), { code: 'CONFLICT', details: [{ field: 'tableId', issue: 'tableStatesLimit' }] });
    assert.equal(await build(counting(MAX_TABLE_STATES_PER_PLACE - 1)).put(ctx, 't1', body()), 'saved');
    assert.equal(await build(counting(MAX_TABLE_STATES_PER_PLACE, { findSavedAt: async () => 1 })).put(ctx, 't1', body()), 'saved');
    assert.equal(await build(counting(MAX_TABLE_STATES_PER_PLACE, { deleteLegacy: async () => 1 })).put(ctx, 't1', body()), 'saved');
    assert.deepEqual(counted, [200, 200], 'the count is not even asked for a table that is there');
  });

  /** A service over a fake clock whose transaction is one attempt: `attempt` stands for the database (it may advance the clock or fail). */
  const timedService = (clock: { now: number }, repo: StoreTableStatesRepository, attempt: (work: () => Promise<unknown>, maxCommitTimeMS: number, n: number) => Promise<unknown>, ensureCost = 0) => {
    const logs = memoryLogger();
    let n = 0;
    const service = createStoreTableStatesService({
      databases: {} as never,
      indexes: { ensure: async () => ((clock.now += ensureCost), true) },
      now: () => clock.now,
      repositoryOver: () => repo,
      inTransaction: ((_ctx: unknown, work: (r: StoreTableStatesRepository) => Promise<unknown>, maxCommitTimeMS: number) => attempt(() => work(repo), maxCommitTimeMS, (n += 1))) as never,
      logger: logs.logger,
    });
    return { service, logs };
  };
  const labelled = (label: string, name = 'MongoServerError') => { const error = new MongoError('db'); error.addErrorLabel(label); Object.defineProperty(error, 'name', { value: name }); return error; };

  it('writes nothing and answers 503 when an attempt starts after the deadline, and passes the budget left as the bound of the commit', async () => {
    const clock = { now: 1_000 };
    const writes: string[] = [];
    const repo = repository({ deleteLegacy: async () => (writes.push('delete'), 0), replace: async () => { writes.push('replace'); } });
    const seen: number[] = [];
    const run = (stall: number, ensureCost = 0) => timedService(clock, repo, (work, bound) => (seen.push(bound), (clock.now += stall), work()), ensureCost).service;
    assert.equal(await run(0).put(ctx, 't1', body()), 'saved');
    assert.deepEqual([...seen], [TABLE_STATE_WRITE_DEADLINE_MS]);
    assert.deepEqual([...writes], ['delete', 'replace']);
    writes.length = 0;
    await assert.rejects(run(TABLE_STATE_WRITE_DEADLINE_MS + 1).put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.deepEqual([...writes], [], 'nothing is written past the deadline');
    assert.equal(await run(TABLE_STATE_WRITE_DEADLINE_MS).put(ctx, 't1', body()), 'saved', 'exactly at the deadline is still in time');
    writes.length = 0;
    seen.length = 0;
    await assert.rejects(run(0, TABLE_STATE_WRITE_DEADLINE_MS + 1).put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.deepEqual([...seen], [], 'no transaction is even opened once the budget is spent');
    seen.length = 0;
    assert.equal(await run(0, TABLE_STATE_WRITE_DEADLINE_MS - 100).put(ctx, 't1', body()), 'saved');
    assert.deepEqual([...seen], [TABLE_STATE_MIN_COMMIT_MS], 'the bound never goes below the floor');
    // The budget is spent between the deletion and the replacement (a stalled count): the replacement is not written.
    writes.length = 0;
    const slow = repository({ deleteLegacy: async () => (writes.push('delete'), 0), count: async () => { clock.now += TABLE_STATE_WRITE_DEADLINE_MS + 1; return 0; }, replace: async () => { writes.push('replace'); } });
    await assert.rejects(timedService(clock, slow, (work) => work()).service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.deepEqual([...writes], ['delete'], 'the replacement is not written (the transaction that held the deletion aborts)');
  });

  it('retries a transient transaction error only while the deadline has not passed, each time with the budget left', async () => {
    const clock = { now: 1_000 };
    const bounds: number[] = [];
    const transient = timedService(clock, repository(), async (work, bound, n) => {
      bounds.push(bound);
      if (n <= 2) { clock.now += 1_000; throw labelled('TransientTransactionError'); }
      return work();
    });
    assert.equal(await transient.service.put(ctx, 't1', body()), 'saved');
    assert.deepEqual([...bounds], [20_000, 19_000, 18_000]);
    clock.now = 1_000;
    let tries = 0;
    const forever = timedService(clock, repository(), async () => { tries += 1; clock.now += 7_000; throw labelled('TransientTransactionError'); });
    await assert.rejects(forever.service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(tries, 3, 'the fourth attempt would start past the deadline');
    assert.equal(forever.logs.events.length, 1);
  });

  it('never retries an uncertain commit or any other failure of the database: 503, logged; other errors pass through', async () => {
    const clock = { now: 1_000 };
    let tries = 0;
    const uncertain = timedService(clock, repository(), async () => { tries += 1; throw labelled('UnknownTransactionCommitResult'); });
    await assert.rejects(uncertain.service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(tries, 1);
    assert.equal(uncertain.logs.events.length, 1);
    const plain = timedService(clock, repository(), async () => { throw new MongoError('network'); });
    await assert.rejects(plain.service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    const bug = timedService(clock, repository(), async () => { throw new TypeError('bug'); });
    await assert.rejects(bug.service.put(ctx, 't1', body()), TypeError);
  });

  it('by default opens one attempt of a transaction of the group over the session, and reports a failed abort without hiding the error', async () => {
    const groupId = new ObjectId();
    const calls: string[] = [];
    const session = {
      startTransaction: (options: unknown) => calls.push(`start ${JSON.stringify(options)}`),
      commitTransaction: async () => { calls.push('commit'); },
      abortTransaction: async () => { calls.push('abort'); throw new Error('abort failed'); },
    };
    const databases = { group: () => ({ client: { withSession: (callback: (given: unknown) => Promise<unknown>) => callback(session) } }) } as never;
    const logs = memoryLogger();
    const repo = repository({ findSavedAt: async () => { throw new Error('read failed'); } });
    const service = createStoreTableStatesService({ databases, indexes: { ensure: async () => true }, now: () => 1_000, repositoryOver: () => repo, logger: logs.logger });
    const real = { store: { ...(store as object), scope: { kind: 'store', groupId, placeIds: [placeId] } } as never, access: (await accessFor(principalOf('SA', { groupId }), groupId, 'c1'))! };
    await assert.rejects(service.put(real, 't1', body()), /read failed/);
    assert.equal(calls[0], 'start {"readConcern":{"level":"snapshot"},"writeConcern":{"w":"majority"},"maxCommitTimeMS":20000}');
    assert.deepEqual(calls.slice(1), ['abort']);
    assert.equal(logs.events.length, 1);
    const ok = createStoreTableStatesService({ databases, indexes: { ensure: async () => true }, now: () => 1_000, repositoryOver: () => repository(), logger: logs.logger });
    calls.length = 0;
    assert.equal(await ok.put(real, 't1', body()), 'saved');
    assert.equal(calls[1], 'commit');
  });

  it('logs the code of the failure of the database when it has one, and a name only for an abort that failed with something that is not an Error', async () => {
    const clock = { now: 1_000 };
    const coded = Object.assign(new MongoError('db'), { code: 91 });
    const failing = timedService(clock, repository(), async () => { throw coded; });
    await assert.rejects(failing.service.put(ctx, 't1', body()), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(failing.logs.events.length, 1);
    assert.deepEqual([failing.logs.events[0]!['code'], failing.logs.events[0]!['msg']], ['91', 'the write of a bill of a table failed']);
    const groupId = new ObjectId();
    const session = { startTransaction: () => undefined, commitTransaction: async () => undefined, abortTransaction: async () => { throw 'not an error'; } };
    const databases = { group: () => ({ client: { withSession: (callback: (given: unknown) => Promise<unknown>) => callback(session) } }) } as never;
    const logs = memoryLogger();
    const service = createStoreTableStatesService({ databases, indexes: { ensure: async () => true }, now: () => 1_000, repositoryOver: () => repository({ findSavedAt: async () => { throw new Error('read failed'); } }), logger: logs.logger });
    const real = { store: { ...(store as object), scope: { kind: 'store', groupId, placeIds: [placeId] } } as never, access: (await accessFor(principalOf('SA', { groupId }), groupId, 'c1'))! };
    await assert.rejects(service.put(real, 't1', body()), /read failed/);
    assert.equal(logs.events.length, 1);
    assert.equal(logs.events[0]!['msg'], 'the abort of a transaction of the state of the tables failed');
  });

  it('by default deletes the bills of a table through the repository over the databases, and the repository it is given replaces it', async () => {
    const groupId = new ObjectId();
    const filters: unknown[] = [];
    const databases = { group: () => ({ collection: () => ({ deleteMany: async (filter: unknown) => (filters.push(filter), { deletedCount: 1 }) }) }) } as never;
    const real = { store: { ...(store as object), scope: { kind: 'store', groupId, placeIds: [placeId] } } as never, access: (await accessFor(principalOf('SA', { groupId }), groupId, 'c1'))! };
    const service = createStoreTableStatesService({ databases, indexes: { ensure: async () => true }, now: () => 1_000, logger: memoryLogger().logger });
    await service.remove(real, 't1');
    assert.equal(filters.length, 1);
    const removed: string[] = [];
    await build(repository({ remove: async (_c, _a, _p, tableId) => (removed.push(tableId), 0) })).remove(ctx, 't9');
    assert.deepEqual(removed, ['t9']);
  });

  it('pages the recovery by one more document than the page, and skips the bills it cannot return', async () => {
    const ids = [1, 2, 3].map((n) => ObjectId.createFromTime(n));
    const table = (id: string) => ({ originalTable: { id } });
    const documents: Document[] = [{ _id: ids[0], table: table('a') }, { _id: ids[1], table: { originalTable: { id: 'No Good' } } }, { _id: ids[2], table: table('c') }];
    const asked: unknown[] = [];
    const service = build(repository({ list: async (_c, _a, _p, after, limit) => (asked.push([after, limit]), documents) }));
    const page = await service.list(ctx, { limit: 2 });
    assert.deepEqual([page.items.map((item) => item.tableId), page.next], [['a'], ids[1]]);
    assert.deepEqual(asked, [[null, 3]]);
    const last = await service.list(ctx, { cursor: ids[0]! });
    assert.deepEqual([last.items.map((item) => item.tableId), last.next], [['a', 'c'], null]);
    assert.deepEqual(asked[1], [ids[0], 21]);
  });
});
