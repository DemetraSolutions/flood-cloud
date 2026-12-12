import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPlacesWorld } from '../helpers/places.ts';
import { sheetsOf } from '../helpers/export-file.ts';
import type { PlacesWorld } from '../helpers/places.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
const limiter = memoryRateLimiter();
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/rooms-log`;
const logs = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('logs_rooms');
const lid = (n: number): ObjectId => ObjectId.createFromHexString(`0c${n.toString(16).padStart(22, '0')}`);
const nums = (...numbers: number[]) => numbers.map((n) => hex(lid(n)));
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const okay = (reply: Awaited<ReturnType<typeof call>>) => assert.equal(reply.status, 200, JSON.stringify(reply.body));
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });

const FROM = '2026-12-04T00:00:00.000Z';
const TO = '2026-12-05T00:00:00.000Z';
const PERIOD = `from=${FROM}&to=${TO}`;
const at = (minutes: number): Date => new Date(Date.UTC(2026, 11, 4, 10, minutes));
const list = (query = '', index = 0) => `${base(index)}?${PERIOD}${query === '' ? '' : `&${query}`}`;
const exportPath = (query = '', index = 0) => `${base(index)}/export?${PERIOD}${query === '' ? '' : `&${query}`}`;
const xlsxPath = (query = '', index = 0) => `${base(index)}/export.xlsx?${PERIOD}${query === '' ? '' : `&${query}`}`;

const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const ROOM1 = 'room1abcdefghijklmnopqrstu';
const SECRETS = ['SECRET-PAYMENT', 'secret@example.test', 'SECRET-CARD', 'SECRET-DELIVERY', 'SECRET-DEVICE', 'SECRET-LINE', 'SECRET-NOTE', 'Via Segreta', 'SECRET-RESERVATION', 'SECRET-MOVED-EXTRA', 'SECRET-LOG'];

/** The whole bill of the point of sale as a log keeps it: the lines, the customer with his data, the payments and the device, all of which must stay in the database. */
const checkout = (overrides: Document = {}): Document => ({
  table: { status: 'BUSY', note: 'SECRET-NOTE', originalTable: { id: 'tab1abcdefghijklmnopqrstuv', name: 'T1', roomId: ROOM1, seats: 4 } },
  finalTotalCheckout: 10,
  finalTotalCheckoutWithoutDiscount: 12,
  discountPercentage: 16.67,
  discountValue: 2,
  customerType: 1,
  customer: { name: 'Mario', surname: 'Rossi', companyName: 'Acme Srl', email: ['secret@example.test'], address: 'Via Segreta 1' },
  payments: [{ method: 'SECRET-PAYMENT' }],
  fidelityCard: { code: 'SECRET-CARD' },
  delivery: { date: new Date('2026-12-04T19:00:00.000Z'), address: 'SECRET-DELIVERY' },
  orderingSequentialNumber: 7,
  products: [{ name: { it: 'SECRET-LINE' }, qt: 1, price: { taxed: 100 } }],
  device: { settings: { name: 'SECRET-DEVICE' } },
  ...overrides,
});

/** A log as the legacy writes it. */
function entry(n: number, overrides: Document = {}, log: Document = {}): Document {
  return {
    _id: lid(n),
    groupId: g().groupId,
    companyId: c1,
    placeId: p1,
    userId: g().sa,
    date: at(n),
    device: { settings: { name: 'SECRET-DEVICE' } },
    log: { operation: 'closing_table', checkout: checkout(), secret: 'SECRET-LOG', ...log },
    ...overrides,
  };
}

const moved = Array.from({ length: 60 }, (_, index) => ({ name: { it: `Prodotto ${String(index)}` }, qt: index + 1, price: { taxed: 9 }, extra: 'SECRET-MOVED-EXTRA' }));
const table = (id: string, name: string, roomId: string) => ({ table: { status: 'BUSY', originalTable: { id, name, roomId } }, products: [{ name: 'SECRET-LINE' }] });

const seed = async () => {
  await logs().deleteMany({});
  await logs(1).deleteMany({});
  await logs().insertMany([
    entry(1, {}, { operation: 'delete_product', message: 'Errore di battitura', product: { name: { it: 'Pizza', en: 'Pizza en' }, qt: 2, sent: true, price: { taxed: 4 } } }),
    entry(2, {}, { operation: 'delete_product', product: { name: 'Birra', qt: 1, sent: false, price: { taxed: 5 } } }),
    entry(3, {}, { operation: 'delete_product', product: { name: 'Dolce', qt: 1, price: { taxed: 3 } } }),
    entry(4, {}, { operation: 'quantity_change', modification: 3, product: { name: { it: 'Pizza' }, qt: 2, sent: true, price: { taxed: 4 } } }),
    entry(5, { companyId: hex(c1), placeId: hex(p1), userId: hex(g().ca) }, { operation: 'move_products', checkout: null, fromCheckout: table('tab1abcdefghijklmnopqrstuv', 'T1', ROOM1), toCheckout: table('tab2x', 'T2', 'room2abc'), products: moved }),
    entry(6, {}, { operation: 'table_reservation_delete', checkout: null, reservation: { dateFrom: new Date('2026-12-05T20:00:00.000Z'), seats: 4, name: 'SECRET-RESERVATION' } }),
    entry(7, { companyId: c2, placeId: p2, userId: new ObjectId() }, { operation: 'delete_table', checkout: checkout({ table: { status: 'FREE', originalTable: { id: 'tab9', name: 'T9', roomId: 'room9' } } }) }),
    entry(8, {}, { operation: 'discount_on_total' }),
    entry(9, { userId: 'not an id', companyId: 5, placeId: 'junk', log: 'junk' }),
    entry(10, { date: new Date('2026-12-04T00:00:00.000Z') }, { operation: 'future_operation', checkout: 7, product: 'x', message: 5 }),
    entry(11, { date: new Date('2026-12-05T00:00:00.000Z') }, { operation: 'closing_table' }),
    entry(12, { date: new Date('2026-12-03T23:59:59.999Z') }, { operation: 'closing_table' }),
    entry(13, { date: 'not a date' }, { operation: 'closing_table' }),
    { ...entry(14), _id: 'abc' as unknown as ObjectId },
  ]);
  // The same moments in another group of the same dealer: never mixed in.
  await logs(1).insertOne(entry(20, { groupId: g(1).groupId, companyId: fixtureId('company', 3), placeId: p3, userId: g(1).sa }, { operation: 'closing_table' }));
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPlacesWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_ROOMS_LOG_EXPORT_PER_USER: '6', RATE_LIMIT_ROOMS_LOG_PER_USER: '30' } });
  const common = ctx.databases.common();
  await common.collection('groups').updateMany({ _id: { $in: [g(0).groupId, g(1).groupId] } }, { $set: { 'settings.rooms': true } });
  await common.collection('places').updateOne({ _id: p1 }, { $set: { rooms: [{ id: ROOM1, name: 'Sala', tables: [{ id: 'secret-table' }] }, { id: 'room2abc', name: 'Terrazza' }, { id: 'bad', name: 5 }, 'junk'] } });
  await common.collection('places').updateOne({ _id: p2 }, { $set: { rooms: [{ id: 'room9', name: 'Altra' }] } });
  await common.collection('users').updateOne({ _id: g().sa }, { $set: { name: 'Mario', surname: 'Bianchi' } });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await seed();
});

/** The CSV of a request as a user: status, headers and text (the byte order mark is kept). */
async function csv(actor: ObjectId, path = exportPath()): Promise<{ status: number; headers: Headers; text: string; lines: string[] }> {
  const response = await world.office.call('GET', path, await world.as.tokenOf(actor));
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, text, lines: text.split('\r\n').slice(0, -1) };
}

/** The XLSX of a request as a user: status, headers and the rows of the worksheet. */
async function xlsx(actor: ObjectId, path = xlsxPath()): Promise<{ status: number; headers: Headers; rows: readonly (readonly unknown[])[] }> {
  const response = await world.office.call('GET', path, await world.as.tokenOf(actor));
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, rows: response.status === 200 ? sheetsOf(bytes, ['Registro sale'])['Registro sale']! : [] };
}

const userOf = async (role: 'CA' | 'PA', scope: Document, modules: Record<string, Document> = { logs: { r: true } }) => (await addUser(ctx, world.office, { role, ...scope, permissions: legacyPermissions({ status: false, modules }) })).id;
const placeName = async (id: ObjectId) => (await ctx.databases.common().collection('places').findOne({ _id: id }))!['name'] as string;
const companyName = async (id: ObjectId) => (await ctx.databases.common().collection('companies').findOne({ _id: id }))!['name'] as string;

describe('rooms log: access', () => {
  it('lets PSA, dealer, SA, CA and PA read the list and the export, keeps the groups apart and refuses the anonymous', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      okay(await call(actor, 'GET', list()));
      assert.equal((await csv(actor)).status, 200);
    }
    assert.equal((await world.office.call('GET', list(), undefined)).status, 401);
    assert.equal((await world.office.call('GET', exportPath(), undefined)).status, 401);
    assert.equal((await world.office.call('GET', list(), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      assert.equal(failure(await call(actor, 'GET', list())).status, 404);
      assert.equal((await csv(actor)).status, 404);
    }
    assert.equal(failure(await call(g().sa, 'GET', '/groups/x/rooms-log')).status, 404);
  });

  it('refuses an employee, who cannot sign in, and a user whose matrix lacks logs.r', async () => {
    const employee = (await addUser(ctx, world.office, { role: 'E', placeId: p1, placesId: [p1], permissions: legacyPermissions({ status: false, modules: { logs: { r: true } } }) })).id;
    await assert.rejects(world.as.tokenOf(employee), /answered 401/);
    const blind = await userOf('CA', { companyId: c1 }, { logs: { r: false }, places: { r: true, w: true }, documents: { r: true, w: true } });
    const reader = await userOf('CA', { companyId: c1 }, { logs: { r: true } });
    assert.deepEqual(failure(await call(blind, 'GET', list())), { status: 403, code: 'FORBIDDEN', details: undefined });
    assert.equal((await csv(blind)).status, 403);
    okay(await call(reader, 'GET', list()));
    assert.equal((await csv(reader)).status, 200);
  });

  it('answers 403 FEATURE_DISABLED to every role in a group without the rooms feature, for both routes', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerB, g(2).sa]) {
      assert.deepEqual(failure(await call(actor, 'GET', list('', 2))), { status: 403, code: 'FEATURE_DISABLED', details: undefined });
      assert.equal((await csv(actor, exportPath('', 2))).status, 403);
    }
  });

  it('is closed to a store key and not published on the public API', async () => {
    const code = (await world.as.call(world.office.cluster.psa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(p1)}/store-key/activation-codes`, { confirmReplaceActiveKey: true })).body.data.code as string;
    const done = await world.office.call('POST', '/store-activations', undefined, { activationCode: code });
    const key = ((await done.json()) as { data: { key: string } }).data.key;
    for (const path of [list(), exportPath()]) {
      assert.equal((await world.office.call('GET', path, key)).status, 403, path);
    }
    for (const path of ['/public/v1/rooms-log', `/public/v1/groups/${hex(g().groupId)}/rooms-log`]) {
      assert.ok([401, 404].includes((await world.office.call('GET', path, `fc_pk_${'a'.repeat(43)}`)).status), path);
    }
  });
});

describe('rooms log: list', () => {
  it('lists the events of the period, newest first, from the first instant included to the last excluded, with the names of the place, the room and the operator', async () => {
    const reply = await call(g().sa, 'GET', list());
    okay(reply);
    assert.deepEqual(ids(reply), nums(9, 8, 7, 6, 5, 4, 3, 2, 1, 10));
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    const place = await placeName(p1);
    const [, , , , , , , , first] = reply.body.data;
    assert.deepEqual(first, {
      id: hex(lid(1)),
      date: '2026-12-04T10:01:00.000Z',
      operation: 'delete_product',
      companyId: hex(c1),
      placeId: hex(p1),
      placeName: place,
      operator: { id: hex(g().sa), name: 'Mario Bianchi' },
      table: { id: 'tab1abcdefghijklmnopqrstuv', name: 'T1', roomId: ROOM1, roomName: 'Sala', status: 'BUSY' },
      total: 10,
      totalWithoutDiscount: 12,
      discountPercentage: 16.67,
      discountValue: 2,
      customerName: 'Mario Rossi',
      product: { name: 'Pizza', quantity: 2, price: 4, sent: true },
      modification: null,
      message: 'Errore di battitura',
      move: null,
      reservation: null,
      delivery: { date: '2026-12-04T19:00:00.000Z', orderNumber: 7 },
    });
    assert.deepEqual(Object.keys(first).sort(), ['companyId', 'customerName', 'date', 'delivery', 'discountPercentage', 'discountValue', 'id', 'message', 'modification', 'move', 'operation', 'operator', 'placeId', 'placeName', 'product', 'reservation', 'table', 'total', 'totalWithoutDiscount']);
  });

  it('shows a move with both tables and the first fifty lines, a deleted reservation, a change, an operator of nobody and every malformed log', async () => {
    const rows = new Map((await call(g().sa, 'GET', list())).body.data.map((row: { id: string }) => [row.id, row]));
    const row = (n: number) => rows.get(hex(lid(n))) as Document;
    const move = row(5)['move'] as Document;
    assert.equal(move['productsCount'], 60);
    assert.equal(move['products'].length, 50);
    assert.deepEqual(move['products'][0], { name: 'Prodotto 0', quantity: 1 });
    assert.deepEqual(move['from'], { id: 'tab1abcdefghijklmnopqrstuv', name: 'T1', roomId: ROOM1, roomName: 'Sala' });
    assert.deepEqual(move['to'], { id: 'tab2x', name: 'T2', roomId: 'room2abc', roomName: 'Terrazza' });
    assert.deepEqual([row(5)['table'], row(5)['total'], row(5)['companyId'], (row(5)['operator'] as Document)['id']], [null, null, hex(c1), hex(g().ca)]);
    assert.deepEqual(row(6)['reservation'], { dateFrom: '2026-12-05T20:00:00.000Z', seats: 4 });
    assert.deepEqual([row(6)['table'], row(6)['customerName'], row(6)['delivery']], [null, null, null]);
    assert.deepEqual([row(4)['modification'], row(4)['operation']], [3, 'quantity_change']);
    assert.deepEqual([row(2)['product'], row(3)['product']], [{ name: 'Birra', quantity: 1, price: 5, sent: false }, { name: 'Dolce', quantity: 1, price: 3, sent: false }]);
    // Somebody who is not a user of the group has an id and no name; a place of another company shows its own rooms.
    assert.equal((row(7)['operator'] as Document)['name'], null);
    assert.deepEqual([row(7)['placeName'], (row(7)['table'] as Document)['roomName'], (row(7)['table'] as Document)['status']], [await placeName(p2), 'Altra', 'FREE']);
    assert.equal(row(8)['discountValue'], 2);
    // Everything is read tolerantly: nothing is a 500.
    assert.deepEqual(row(9), { id: hex(lid(9)), date: '2026-12-04T10:09:00.000Z', operation: null, companyId: null, placeId: null, placeName: null, operator: null, table: null, total: null, totalWithoutDiscount: null, discountPercentage: null, discountValue: null, customerName: null, product: null, modification: null, message: null, move: null, reservation: null, delivery: null });
    assert.deepEqual([row(10)['operation'], row(10)['table'], row(10)['product'], row(10)['message']], ['future_operation', null, null, null]);
  });

  it('never lets out the bill, the payments, the customer beyond his name, the card, the device, the lines or the reservation data', async () => {
    const reply = await call(g().sa, 'GET', list());
    const text = JSON.stringify(reply.body);
    for (const secret of [...SECRETS, 'secret-table', 'Acme', 'Prodotto 50', 'Prodotto 59']) {
      assert.ok(!text.includes(secret), secret);
    }
    // The database never hands the application more than the allowlist: the same read as the repository makes, without the mapper.
    const read = await logs().aggregate([{ $match: { _id: lid(1) } }, { $project: { 'log.product.name': 1 } }]).toArray();
    assert.ok(JSON.stringify(read).includes('Pizza') && !JSON.stringify(read).includes('SECRET-LINE'));
  });

  it('shows nothing of a message, a customer name or a product name that is an object, whatever fields it carries', async () => {
    const hostile = ['SECRET-OBJ-MESSAGE', 'SECRET-OBJ-CUSTOMER', 'SECRET-OBJ-SURNAME', 'SECRET-OBJ-COMPANY', 'SECRET-OBJ-PRODUCT', 'SECRET-OBJ-NESTED', 'SECRET-OBJ-MOVED'];
    await logs().insertMany([
      entry(50, { date: at(50) }, { operation: 'delete_product', message: { text: 'SECRET-OBJ-MESSAGE', $ne: 1 }, product: { name: { secret: { deep: 'SECRET-OBJ-PRODUCT' }, it: { deep: 'SECRET-OBJ-NESTED' } }, qt: 1, sent: true, price: { taxed: 1 } }, checkout: checkout({ customer: { name: { first: 'SECRET-OBJ-CUSTOMER' }, surname: { last: 'SECRET-OBJ-SURNAME' }, companyName: { it: 'SECRET-OBJ-COMPANY' } } }) }),
      entry(51, { date: at(51) }, { operation: 'move_products', checkout: null, fromCheckout: table('tab1abcdefghijklmnopqrstuv', 'T1', ROOM1), toCheckout: table('tab2x', 'T2', 'room2abc'), products: [{ name: { it: { deep: 'SECRET-OBJ-MOVED' }, secret: { deep: 'SECRET-OBJ-MOVED' } }, qt: 1 }, { name: ['SECRET-OBJ-MOVED'], qt: 2 }] }),
    ]);
    const fromList = JSON.stringify((await call(g().sa, 'GET', list('limit=200'))).body);
    const fromFile = (await csv(g().sa)).text;
    assert.ok(fromList.includes(hex(lid(50))) && fromList.includes(hex(lid(51))));
    for (const secret of hostile) {
      assert.ok(!fromList.includes(secret) && !fromFile.includes(secret), secret);
    }
  });

  it('continues from a cursor without repeating or skipping an event, in the order of the date and then of the id', async () => {
    await logs().insertMany([entry(30, { date: at(5) }), entry(31, { date: at(5) })]);
    const walk = async (size: number) => {
      const found: string[] = [];
      let next: string | null = null;
      do {
        const reply = await call(g().sa, 'GET', list(`limit=${String(size)}${next === null ? '' : `&cursor=${next}`}`));
        okay(reply);
        assert.ok(reply.body.data.length <= size);
        found.push(...ids(reply));
        next = reply.body.page.next;
      } while (next !== null);
      return found;
    };
    const everything = nums(9, 8, 7, 6, 31, 30, 5, 4, 3, 2, 1, 10);
    assert.deepEqual(await walk(2), everything);
    assert.deepEqual(await walk(5), everything);
    assert.deepEqual(await walk(200), everything);
    assert.deepEqual(failure(await call(g().sa, 'GET', list('cursor=not-a-cursor!'))), issues(['cursor', 'format']));
    const cursor = (await call(g().sa, 'GET', list('limit=1'))).body.page.next as string;
    assert.deepEqual(failure(await call(g().sa, 'GET', list(`cursor=${cursor}x`))), issues(['cursor', 'format']));
  });

  it('filters by company, place, operator (stored as an id or as text), operation, room and table, always inside the group', async () => {
    const found = async (query: string) => ids(await call(g().sa, 'GET', list(query)));
    assert.deepEqual(await found(`companyId=${hex(c2)}`), nums(7));
    assert.deepEqual(await found(`placeId=${hex(p2)}`), nums(7));
    assert.deepEqual(await found(`placeId=${hex(p3)}`), []);
    assert.deepEqual(await found(`operatorId=${hex(g().ca)}`), nums(5));
    assert.deepEqual(await found(`operatorId=${hex(g().sa)}`), nums(8, 6, 4, 3, 2, 1, 10));
    assert.deepEqual(await found('operation=quantity_change'), nums(4));
    assert.deepEqual(await found('operation=delete_product'), nums(3, 2, 1));
    assert.deepEqual(await found('operation=sent_delete_product'), nums(1));
    assert.deepEqual(await found('operation=notsent_delete_product'), nums(3, 2));
    assert.deepEqual(await found('operation=move_products'), nums(5));
    assert.deepEqual(await found('operation=table_reservation_delete'), nums(6));
    // The room and the table are found in the bill of the operation and in both bills of a move.
    assert.deepEqual(await found(`roomId=${ROOM1}`), nums(8, 4, 3, 2, 1, 5).sort((a, b) => nums(9, 8, 7, 6, 5, 4, 3, 2, 1, 10).indexOf(a) - nums(9, 8, 7, 6, 5, 4, 3, 2, 1, 10).indexOf(b)));
    assert.deepEqual(await found('roomId=room2abc'), nums(5));
    assert.deepEqual(await found('roomId=room9'), nums(7));
    assert.deepEqual(await found('tableId=tab2x'), nums(5));
    assert.deepEqual(await found('tableId=tab9'), nums(7));
    assert.deepEqual(await found('tableId=tab1abcdefghijklmnopqrstuv'), nums(8, 5, 4, 3, 2, 1));
    assert.deepEqual(await found(`roomId=room2abc&tableId=tab1abcdefghijklmnopqrstuv`), []);
    assert.deepEqual(await found(`roomId=${ROOM1}&tableId=tab9`), []);
    assert.deepEqual(await found(`companyId=${hex(c1)}&placeId=${hex(p1)}&operation=delete_product&roomId=${ROOM1}`), nums(3, 2, 1));
    assert.deepEqual(await found(`operation=closing_table&operatorId=${hex(new ObjectId())}`), []);
  });

  it('narrows the period, whose ends are half open', async () => {
    const only = async (from: string, to: string) => ids(await call(g().sa, 'GET', `${base()}?from=${from}&to=${to}`));
    assert.deepEqual(await only('2026-12-04T10:01:00.000Z', '2026-12-04T10:03:00.000Z'), nums(2, 1));
    assert.deepEqual(await only('2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z'), nums(11));
    assert.deepEqual(await only('2026-12-03', '2026-12-04'), nums(12));
    assert.deepEqual(await only('2026-11-04T00:00:00.000Z', '2026-12-05T00:00:00.000Z'), nums(9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 12));
    assert.deepEqual(await only('2026-11-05T00:00:00.000Z', '2026-12-05T00:00:00.001Z'), nums(11, 9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 12));
  });

  it('refuses a period that is missing, inverted or longer than 31 days, unknown parameters, operators and values out of the lists, with 422', async () => {
    const query = async (text: string) => failure(await call(g().sa, 'GET', `${base()}${text}`));
    assert.deepEqual(await query(''), issues(['from', 'required'], ['to', 'required']));
    assert.deepEqual(await query(`?from=${FROM}`), issues(['to', 'required']));
    assert.deepEqual(await query(`?to=${TO}`), issues(['from', 'required']));
    assert.deepEqual(await query(`?from=${TO}&to=${FROM}`), issues(['to', 'incorrect']));
    assert.deepEqual(await query(`?from=${FROM}&to=${FROM}`), issues(['to', 'incorrect']));
    assert.deepEqual(await query('?from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.001Z'), issues(['to', 'maximum']));
    assert.deepEqual(await query('?from=yesterday&to=today'), issues(['from', 'format'], ['to', 'format']));
    okay(await call(g().sa, 'GET', `${base()}?from=2026-12-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z`));
    for (const [text, expected] of [
      ['&sort=date', issues(['sort', 'unknown'])],
      ['&q=x', issues(['q', 'unknown'])],
      ['&unknown=1', issues(['unknown', 'unknown'])],
      ['&operation=nope', issues(['operation', 'enum'])],
      ['&operation=DELETE_PRODUCT', issues(['operation', 'enum'])],
      ['&limit=201', issues(['limit', 'maximum'])],
      ['&limit=0', issues(['limit', 'minimum'])],
      ['&placeId=nope', issues(['placeId', 'format'])],
      ['&companyId=nope', issues(['companyId', 'format'])],
      ['&operatorId=nope', issues(['operatorId', 'format'])],
      ['&roomId=Sala!', issues(['roomId', 'pattern'])],
      [`&roomId=${'a'.repeat(41)}`, issues(['roomId', 'maxLength'])],
      ['&tableId=a-1234', issues(['tableId', 'pattern'])],
      ['&tableId=A1', issues(['tableId', 'pattern'])],
    ] as const) {
      assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?${PERIOD}${text}`)), expected, text);
    }
    for (const text of ['&operatorId[$ne]=x', '&operatorId[$gt]=', '&operatorId=$ne', '&placeId[$in]=x', '&operation[$ne]=x', '&$where=1', '&from=2026-12-04T00:00:00.000Z']) {
      assert.equal(failure(await call(g().sa, 'GET', `${base()}?${PERIOD}${text}`)).status, 422, text);
    }
    okay(await call(g().sa, 'GET', list('limit=200&tableId=tab1-12')));
  });
});

describe('rooms log: perimeter', () => {
  it('shows a company administrator the events of his companies and a place administrator those of his places, whatever the filters ask', async () => {
    const ca = g().ca;
    const pa = g().pa;
    const mine = nums(9, 8, 7, 6, 5, 4, 3, 2, 1, 10).filter((id) => ![hex(lid(7))].includes(id) && ![hex(lid(9))].includes(id));
    assert.deepEqual(ids(await call(ca, 'GET', list())), mine);
    assert.deepEqual(ids(await call(pa, 'GET', list())), mine);
    const other = await userOf('PA', { companyId: c2, placeId: p2, placesId: [p2] });
    assert.deepEqual(ids(await call(other, 'GET', list())), nums(7));
    for (const actor of [ca, pa]) {
      assert.deepEqual(ids(await call(actor, 'GET', list(`placeId=${hex(p2)}`))), []);
      assert.deepEqual(ids(await call(actor, 'GET', list(`companyId=${hex(c2)}`))), []);
      assert.deepEqual(ids(await call(actor, 'GET', list(`companyId=${hex(c2)}&placeId=${hex(p1)}`))), []);
      assert.deepEqual(ids(await call(actor, 'GET', list('roomId=room9'))), []);
      assert.deepEqual(ids(await call(actor, 'GET', list('tableId=tab9'))), []);
      assert.deepEqual(ids(await call(actor, 'GET', list('operation=delete_table'))), []);
    }
    assert.deepEqual(ids(await call(other, 'GET', list(`placeId=${hex(p1)}`))), []);
    // The same limits apply to the pages and to the export.
    const page = await call(pa, 'GET', list('limit=3'));
    assert.deepEqual(ids(page), nums(8, 6, 5));
    assert.ok(page.body.page.next);
    assert.deepEqual(ids(await call(pa, 'GET', list(`limit=3&cursor=${page.body.page.next as string}`))), nums(4, 3, 2));
  });

  it('keeps the logs of another group out of every answer, in the list and in the export', async () => {
    assert.ok(!ids(await call(g().sa, 'GET', list())).includes(hex(lid(20))));
    assert.ok(!(await csv(g().sa)).text.includes(g(1).sa.toHexString()));
    assert.deepEqual(ids(await call(g(1).sa, 'GET', list('', 1))), nums(20));
    assert.deepEqual(ids(await call(world.office.cluster.psa, 'GET', list('', 1))), nums(20));
    assert.equal(failure(await call(g().sa, 'GET', list('', 1))).status, 404);
  });
});

describe('rooms log: export', () => {
  it('writes the file with the byte order mark, the header, the headings of the legacy file and the events oldest first, named by date', async () => {
    const file = await csv(g().sa);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.match(file.headers.get('content-disposition')!, /^attachment; filename="registro-sale-\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.ok(file.text.startsWith('﻿Data;Azienda;Punto vendita;Operatore;Evento;Sala;Tavolo;Stato tavolo;Dettagli;Totale;Cliente;Motivazione\r\n'));
    assert.equal(file.lines.length, 1 + 10);
    const [, ...rows] = file.lines.map((line) => line.split(';'));
    assert.deepEqual(rows.map((row) => row[0]), ['2026-12-04T00:00:00.000Z', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => at(n).toISOString())]);
    const first = rows[1]!;
    assert.deepEqual(first, [at(1).toISOString(), await companyName(c1), await placeName(p1), 'Mario Bianchi', 'Cancellazione prodotto', 'Sala', 'T1', 'BUSY', 'Pizza x2 a 4,00, inviato | Sconto: 16,67% 2,00 | Consegna: 2026-12-04T19:00:00.000Z, ordine 7', '10,00', 'Mario Rossi', 'Errore di battitura']);
    assert.ok(rows[2]![8]!.startsWith('Birra x1 a 5,00, non inviato | Sconto'));
    assert.deepEqual(rows[5]!.slice(4, 9), ['Spostamento prodotti', 'Sala', 'T1', '', `Da T1 (Sala) a T2 (Terrazza) | Prodotti (60): ${moved.slice(0, 50).map((_line, index) => `Prodotto ${String(index)} x${String(index + 1)}`).join(', ')}`.slice(0, 2000)]);
    assert.equal(rows[6]![4], 'Cancellazione prenotazione');
    assert.equal(rows[6]![8], 'Prenotazione: 2026-12-05T20:00:00.000Z, 4 coperti');
    // A company the copies do not know, a user that is not of the group and a malformed log leave their cells empty.
    assert.deepEqual([rows[7]![1], rows[7]![3], rows[7]![5]], [await companyName(c2), '', 'Altra']);
    assert.deepEqual(rows[9], [at(9).toISOString(), '', '', '', '', '', '', '', '', '', '', '']);
    assert.deepEqual(rows[0]!.slice(4, 5), ['future_operation']);
  });

  it('applies the filters, the perimeter and the period of the list', async () => {
    const dates = async (actor: ObjectId, query = '') => (await csv(actor, exportPath(query))).lines.slice(1).map((line) => line.split(';')[0]);
    assert.deepEqual(await dates(g().sa, 'operation=sent_delete_product'), [at(1).toISOString()]);
    assert.deepEqual(await dates(g().sa, 'operation=notsent_delete_product'), [at(2).toISOString(), at(3).toISOString()]);
    assert.deepEqual(await dates(g().sa, `roomId=room2abc`), [at(5).toISOString()]);
    assert.deepEqual(await dates(g().sa, `placeId=${hex(p2)}`), [at(7).toISOString()]);
    assert.deepEqual(await dates(g().sa, `operatorId=${hex(g().ca)}`), [at(5).toISOString()]);
    assert.equal((await dates(g().ca)).length, 8);
    assert.equal((await dates(g().pa)).length, 8);
    assert.ok(!(await dates(g().ca)).includes(at(7).toISOString()));
    assert.deepEqual(await dates(g().pa, `companyId=${hex(c2)}`), []);
    assert.deepEqual((await csv(g().pa, exportPath(`placeId=${hex(p2)}`))).lines.length, 1);
  });

  it('writes a file with the header alone when nothing matches', async () => {
    const file = await csv(g().sa, `${base()}/export?from=2026-01-01T00:00:00.000Z&to=2026-01-02T00:00:00.000Z`);
    assert.equal(file.status, 200);
    assert.equal(file.lines.length, 1);
  });

  it('never lets out the bill, the payments, the customer beyond his name, the card, the device, the lines or the reservation data', async () => {
    const text = (await csv(world.office.cluster.psa)).text;
    for (const secret of [...SECRETS, 'secret-table', 'Acme', 'Prodotto 50', 'Prodotto 59']) {
      assert.ok(!text.includes(secret), secret);
    }
  });

  it('neutralises what a spreadsheet would run in the text cells, and quotes what holds the separator', async () => {
    await logs().insertMany([
      entry(40, { date: at(40), userId: g().pa }, { operation: 'delete_product', message: '=HYPERLINK("x")', product: { name: '=cmd|calc', qt: 1, sent: true, price: { taxed: 1 } }, checkout: checkout({ customer: { name: '@SUM(A1)', surname: 'x' }, table: { status: 'BUSY', originalTable: { id: 't', name: '+1', roomId: ROOM1 } } }) }),
      entry(41, { date: at(41) }, { operation: 'delete_product', message: '-5', product: { name: 'a;b', qt: 1, sent: false, price: { taxed: 1 } }, checkout: checkout({ customer: { name: 'ok' }, table: { status: 'BUSY', originalTable: { id: 't', name: '@t', roomId: ROOM1 } } }) }),
    ]);
    await ctx.databases.common().collection('users').updateOne({ _id: g().pa }, { $set: { name: '-Pino', surname: 'x' } });
    const first = (await csv(g().sa, exportPath(`operatorId=${hex(g().pa)}`))).lines[1]!;
    assert.ok(first.includes(`;'-Pino x;`), first);
    assert.ok(first.includes(";'+1;"), first);
    assert.ok(first.includes(";'=cmd|calc x1 a 1,00, inviato | Sconto"), first);
    assert.ok(first.includes(";'@SUM(A1) x;"), first);
    assert.ok(first.endsWith(`;"'=HYPERLINK(""x"")"`), first);
    const second = (await csv(g().sa, `${base()}/export?from=2026-12-04T10:41:00.000Z&to=2026-12-04T10:42:00.000Z&operation=notsent_delete_product`)).lines[1]!;
    assert.ok(second.endsWith(";'-5"), second);
    assert.ok(second.includes(';"a;b x1 a 1,00, non inviato | Sconto'), second);
    assert.ok(second.includes(";'@t;"), second);
  });

  it('refuses with 413 a result of more than 50000 events, before the first byte, and writes nothing', async () => {
    const lean = (index: number): Document => ({ _id: new ObjectId(), groupId: g().groupId, companyId: c1, placeId: p1, userId: g().sa, date: at(index % 600), log: { operation: 'closing_table' } });
    await logs().insertMany(Array.from({ length: 50_000 }, (_, index) => lean(index)));
    const reply = await world.office.call('GET', exportPath(), await world.as.tokenOf(g().sa));
    assert.equal(reply.status, 413);
    assert.match(reply.headers.get('content-type') ?? '', /json/);
    assert.equal((await reply.json()).error.code, 'PAYLOAD_TOO_LARGE');
    // A narrower period fits.
    assert.equal((await csv(g().sa, `${base()}/export?from=${FROM}&to=2026-12-04T10:02:00.000Z`)).status, 200);
  });

  it('refuses invalid filters, a missing period and a page, with 422', async () => {
    // The rate limit runs before the validation, so every request of this test starts from a fresh budget.
    const call = async (...args: Parameters<PlacesWorld['as']['call']>) => (limiter.reset(), world.as.call(...args));
    assert.deepEqual(failure(await call(g().sa, 'GET', exportPath('limit=5'))), issues(['limit', 'unknown']));
    assert.deepEqual(failure(await call(g().sa, 'GET', exportPath('cursor=x'))), issues(['cursor', 'unknown']));
    assert.deepEqual(failure(await call(g().sa, 'GET', exportPath('operation=x'))), issues(['operation', 'enum']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/export`)), issues(['from', 'required'], ['to', 'required']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/export?from=${TO}&to=${FROM}`)), issues(['to', 'incorrect']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/export?from=2026-10-01&to=2026-12-01`)), issues(['to', 'maximum']));
    assert.equal(failure(await call(g().sa, 'GET', exportPath('operatorId[$ne]=1'))).status, 422);
  });

  it('rate limits the list per user, with its own budget shared with the export, and keeps the users apart', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 32; attempt += 1) {
      statuses.push((await call(g().sa, 'GET', list('limit=1'))).status);
    }
    assert.deepEqual([statuses.slice(0, 30).every((status) => status === 200), statuses.slice(30)], [true, [429, 429]]);
    const limited = await call(g().sa, 'GET', list());
    assert.deepEqual([failure(limited).status, failure(limited).code], [429, 'RATE_LIMITED']);
    assert.equal((await csv(g().sa)).status, 429);
    okay(await call(world.office.cluster.psa, 'GET', list()));
  });

  it('is rate limited per user, apart from the list', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      statuses.push((await csv(g().sa)).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429, 429]);
    assert.equal((await csv(world.office.cluster.psa)).status, 200);
    okay(await call(g().sa, 'GET', list()));
  });
});

describe('rooms log: XLSX export', () => {
  it('writes the same table as the CSV, with the total as a number, named by date, as a download', async () => {
    const file = await xlsx(g().sa);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(file.headers.get('content-disposition')!, /^attachment; filename="registro-sale-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.deepEqual(file.rows[0], ['Data', 'Azienda', 'Punto vendita', 'Operatore', 'Evento', 'Sala', 'Tavolo', 'Stato tavolo', 'Dettagli', 'Totale', 'Cliente', 'Motivazione']);
    const table = (await csv(g().sa)).lines.map((line) => line.split(';'));
    assert.equal(file.rows.length, table.length);
    assert.deepEqual(file.rows.map((row) => row[0]), table.map((row) => row[0]!.replace('\uFEFF', '')));
    const first = file.rows[2]!;
    assert.deepEqual(first.slice(0, 8), [at(1).toISOString(), await companyName(c1), await placeName(p1), 'Mario Bianchi', 'Cancellazione prodotto', 'Sala', 'T1', 'BUSY']);
    assert.deepEqual(first.slice(9), [10, 'Mario Rossi', 'Errore di battitura']);
    assert.equal(typeof first[9], 'number');
  });

  it('keeps the same access as the CSV: 401, 403 without logs.r, 404 in another group, FEATURE_DISABLED, a store key', async () => {
    assert.equal((await world.office.call('GET', xlsxPath(), undefined)).status, 401);
    const blind = await userOf('CA', { companyId: c1 }, { logs: { r: false }, places: { r: true, w: true }, documents: { r: true, w: true } });
    assert.equal((await xlsx(blind)).status, 403);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      assert.equal((await xlsx(actor)).status, 404);
    }
    for (const actor of [world.office.cluster.psa, g(2).sa]) {
      assert.equal((await xlsx(actor, xlsxPath('', 2))).status, 403);
    }
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().ca, g().pa]) {
      assert.equal((await xlsx(actor)).status, 200);
    }
    const code = (await world.as.call(world.office.cluster.psa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(p1)}/store-key/activation-codes`, { confirmReplaceActiveKey: true })).body.data.code as string;
    const key = ((await (await world.office.call('POST', '/store-activations', undefined, { activationCode: code })).json()) as { data: { key: string } }).data.key;
    assert.equal((await world.office.call('GET', xlsxPath(), key)).status, 403);
  });

  it('refuses with 413 a result of more than 50000 events, before the first byte, and invalid filters with 422', async () => {
    const lean = (index: number): Document => ({ _id: new ObjectId(), groupId: g().groupId, companyId: c1, placeId: p1, userId: g().sa, date: at(index % 600), log: { operation: 'closing_table' } });
    await logs().insertMany(Array.from({ length: 50_000 }, (_, index) => lean(index)));
    const reply = await world.office.call('GET', xlsxPath(), await world.as.tokenOf(g().sa));
    assert.equal(reply.status, 413);
    assert.match(reply.headers.get('content-type') ?? '', /json/);
    assert.equal((await reply.json()).error.code, 'PAYLOAD_TOO_LARGE');
    assert.equal((await xlsx(g().sa, `${base()}/export.xlsx?from=${FROM}&to=2026-12-04T10:02:00.000Z`)).status, 200);
    limiter.reset();
    assert.equal((await world.as.call(g().sa, 'GET', xlsxPath('limit=5'))).status, 422);
    limiter.reset();
    assert.equal((await world.as.call(g().sa, 'GET', `${base()}/export.xlsx`)).status, 422);
  });

  it('shares the budget of the CSV, per user', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      statuses.push((attempt % 2 === 0 ? await csv(g().sa) : await xlsx(g().sa)).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429, 429]);
    assert.equal((await xlsx(world.office.cluster.psa)).status, 200);
  });
});
