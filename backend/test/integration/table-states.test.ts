import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser, userName } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPlacesWorld } from '../helpers/places.ts';
import type { PlacesWorld } from '../helpers/places.ts';
import { TABLE_STATES_CLEAR_PER_HOUR } from '../../src/shared/security/rate-limit/rules.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/table-states`;
const clearPath = (placeId: ObjectId, index = 0, query = '?confirm=true') => `/groups/${hex(g(index).groupId)}/places/${hex(placeId)}/table-states${query}`;
const rooms = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('rooms');
const rid = (n: number): ObjectId => ObjectId.createFromHexString(`0b${n.toString(16).padStart(22, '0')}`);
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const nums = (...numbers: number[]) => numbers.map((n) => hex(rid(n)));
const okay = (reply: Awaited<ReturnType<typeof call>>) => assert.equal(reply.status, 200, JSON.stringify(reply.body));
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });

const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const SECRETS = ['SECRET-PAYMENT', 'secret@example.test', 'SECRET-CARD', 'SECRET-DELIVERY', 'SECRET-DEVICE', 'SECRET-HOTEL', 'SECRET-KEY', 'SECRET-RESERVATION', 'SECRET-APPOINTMENT', 'Via Segreta'];

/** The lines of a full bill: covers, service, three products (one locked), a line of a variant (hidden) and junk. */
const lines = (): unknown[] => [
  { code: '000-seats', name: { it: 'Coperti' }, qt: 2, price: { taxed: 2 } },
  { code: '000-seats', qt: 1, price: { taxed: 2 } },
  { code: '000-service', name: { it: 'Servizio' }, qt: 1, price: { taxed: 1.5 } },
  {
    code: 'PZ',
    name: { it: 'Pizza', en: 'Pizza en', 'x y': 'bad language key', de: 5 },
    qt: 2,
    price: { taxed: 4 },
    exit: 1,
    sent: true,
    selectedVariants: { plus: [{ name: { it: 'Extra' }, qt: 2, price: { taxed: 1 } }, 'junk'], minus: [{ name: { it: 'Cipolla' }, qt: 1, price: { taxed: 0 } }], info: [{ name: { it: 'Ben cotta' } }] },
  },
  { code: 'BV', name: { it: 'Birra' }, qt: 1, price: { taxed: 5 }, exit: '2', sent: null },
  { code: 'DL', name: { it: 'Dolce' }, qt: 1, price: { taxed: 3 }, sent: false },
  { code: 'NO', name: { it: 'Senza stato' }, qt: 1, price: { taxed: 1 } },
  { code: 'VV', name: { it: 'Variante' }, qt: 1, price: { taxed: 100 }, variant: { status: true }, sent: true },
  'junk',
];

/** A bill as the legacy point of sale writes it, with data the backoffice must never show. */
function bill(n: number, overrides: Document = {}): Document {
  return {
    _id: rid(n),
    companyId: c1,
    placeId: p1,
    finalTotalCheckout: 10,
    savedTimestamp: 1_764_844_800_000,
    customerType: 1,
    customer: { name: 'Mario', surname: 'Rossi', companyName: 'Acme Srl', email: ['secret@example.test'], address: 'Via Segreta 1' },
    payments: [{ method: 'SECRET-PAYMENT' }],
    fidelityCard: { code: 'SECRET-CARD' },
    delivery: { address: 'SECRET-DELIVERY' },
    hotel: { room: 'SECRET-HOTEL' },
    reservation: { name: 'SECRET-RESERVATION' },
    appointment: { name: 'SECRET-APPOINTMENT' },
    device: { settings: { name: 'SECRET-DEVICE' } },
    floodCloud: { key: 'SECRET-KEY' },
    products: lines(),
    table: {
      userId: g().sa,
      startDate: '2026-12-04T10:00:00.000Z',
      note: 'Senza glutine',
      status: 'BUSY',
      subtables: [{ id: 'tab1-1' }, { id: 'tab1-2' }],
      originalTable: { id: 'tab1abcdefghijklmnopqrstuv', roomId: 'room1abcdefghijklmnopqrstu', name: 'T1', seats: 4 },
    },
    ...overrides,
  };
}

const named = (name: string, extra: Document = {}) => ({ table: { ...(bill(0)['table'] as Document), originalTable: { id: `${name}x`, roomId: 'room1abcdefghijklmnopqrstu', name, seats: 2 }, ...extra } });

const billsOfGroup = (): Document[] => [
  bill(1),
  bill(2, { companyId: hex(c1), placeId: hex(p1), finalTotalCheckout: 20.5, products: [{ code: '000-seats', qt: 4 }], customerType: 2, ...named('T10', { status: 'PREBILLING', startDate: new Date('2026-12-04T11:00:00.000Z'), subtables: undefined }) }),
  bill(3, { companyId: c2, placeId: p2, finalTotalCheckout: 0, products: [], customer: undefined, ...named('T2', { status: 'FREE', userId: new ObjectId() }) }),
  bill(4, { finalTotalCheckout: 'abc', savedTimestamp: 'x', products: 'junk', customer: 'junk', customerType: 1, table: { startDate: 'not a date', status: 'WEIRD', subtables: 'z', originalTable: { name: 7, seats: 'x' } } }),
  bill(6, { finalTotalCheckout: 5, products: [{ code: '000-seats', qt: NaN }, { code: '000-seats', qt: 'x' }, { code: '000-seats', qt: 3 }], table: { originalTable: { id: 'tabyyy', roomId: 'x', name: 'T3', seats: 2 }, status: 'RESERVED' }, savedTimestamp: 1_000 }),
];

const strip = (document: Document): Document => Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined));
const seed = async () => {
  await rooms().deleteMany({});
  await rooms(1).deleteMany({});
  await rooms().insertMany(billsOfGroup().map(strip));
  // The same tables in another group of the same dealer, and in another group: never mixed in.
  await rooms(1).insertOne(strip(bill(20, { companyId: fixtureId('company', 3), placeId: p3, finalTotalCheckout: 999 })));
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPlacesWorld(ctx);
  const common = ctx.databases.common();
  await common.collection('groups').updateMany({ _id: { $in: [g(0).groupId, g(1).groupId] } }, { $set: { 'settings.rooms': true } });
  // The rooms of the places live in the copies the names are read from.
  await common.collection('places').updateOne({ _id: p1 }, { $set: { rooms: [{ id: 'room1abcdefghijklmnopqrstu', name: 'Sala', tables: [{ id: 'secret-table' }] }, { id: 'room2', name: 'Terrazza' }, { id: 'bad', name: 5 }, 'junk'] } });
  await common.collection('places').updateOne({ _id: p2 }, { $set: { rooms: [{ id: 'room9', name: 'Altra' }] } });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(seed);

const userOf = async (role: 'CA' | 'PA', scope: Document, modules: Record<string, Document> = { places: { r: true, w: true } }) =>
  (await addUser(ctx, world.office, { role, ...scope, permissions: legacyPermissions({ status: false, modules }) })).id;
/** A group administrator of his own, so the hourly budget of the cleanings is not shared between the tests. */
const adminOf = async () => (await addUser(ctx, world.office, { role: 'SA', permissions: legacyPermissions({ status: false, modules: { places: { r: true, w: true } } }) })).id;
const paOf = (placeId: ObjectId, companyId: ObjectId, modules?: Record<string, Document>) => userOf('PA', { companyId, placeId, placesId: [placeId] }, modules);

describe('table states: access', () => {
  it('lets PSA, dealer, SA, CA and PA read, keeps the groups apart and refuses the anonymous and the other dealer', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
        okay(await call(actor, 'GET', path));
      }
    }
    assert.equal((await world.office.call('GET', base(), undefined)).status, 401);
    assert.equal((await world.office.call('DELETE', clearPath(p1), undefined)).status, 401);
    assert.equal((await world.office.call('GET', base(), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
        assert.equal(failure(await call(actor, 'GET', path)).status, 404, path);
      }
      assert.equal(failure(await call(actor, 'DELETE', clearPath(p1))).status, 404);
    }
    assert.equal(failure(await call(g().sa, 'GET', '/groups/x/table-states')).status, 404);
  });

  it('refuses an employee, who cannot sign in, and a user whose matrix lacks the permission', async () => {
    const employee = (await addUser(ctx, world.office, { role: 'E', placeId: p1, placesId: [p1], permissions: legacyPermissions({ status: false, modules: { places: { r: true, w: true } } }) })).id;
    await assert.rejects(world.as.tokenOf(employee), /answered 401/);
    const blind = await userOf('CA', { companyId: c1 }, { places: { r: false, w: false }, documents: { r: true, w: true } });
    const reader = await userOf('CA', { companyId: c1 }, { places: { r: true, w: false } });
    for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
      assert.equal(failure(await call(blind, 'GET', path)).status, 403, path);
      okay(await call(reader, 'GET', path));
    }
    assert.equal(failure(await call(blind, 'DELETE', clearPath(p1))).status, 403);
    // places.r reads but does not clean: tableStates:clear follows places.w.
    assert.deepEqual(failure(await call(reader, 'DELETE', clearPath(p1))), { status: 403, code: 'FORBIDDEN', details: undefined });
    assert.equal(await rooms().countDocuments({}), 5);
  });

  it('answers 403 FEATURE_DISABLED to every role in a group without the rooms feature, for every route', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerB, g(2).sa]) {
      for (const [method, path] of [
        ['GET', base(2)],
        ['GET', `${base(2)}/summary`],
        ['GET', `${base(2)}/${hex(rid(1))}`],
        ['DELETE', clearPath(p1, 2)],
      ] as const) {
        assert.deepEqual(failure(await call(actor, method, path)), { status: 403, code: 'FEATURE_DISABLED', details: undefined }, `${method} ${path}`);
      }
    }
  });

  it('is closed to a store key and not published on the public API', async () => {
    const key = await (async () => {
      const code = (await world.as.call(world.office.cluster.psa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(p1)}/store-key/activation-codes`, { confirmReplaceActiveKey: true })).body.data.code as string;
      const done = await world.office.call('POST', '/store-activations', undefined, { activationCode: code });
      return ((await done.json()) as { data: { key: string } }).data.key;
    })();
    for (const [method, path] of [['GET', base()], ['GET', `${base()}/summary`], ['GET', `${base()}/${hex(rid(1))}`], ['DELETE', clearPath(p1)]] as const) {
      assert.equal((await world.office.call(method, path, key)).status, 403, `${method} ${path}`);
    }
    assert.equal(await rooms().countDocuments({}), 5);
  });
});

describe('table states: list', () => {
  it('lists the bills by table name with the names of the place and room, the covers computed on the server and a tolerant read of the legacy documents', async () => {
    const reply = await call(g().sa, 'GET', base());
    okay(reply);
    assert.deepEqual(ids(reply), nums(4, 1, 2, 3, 6));
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    const [junk, first, second, third, fourth] = reply.body.data;
    assert.deepEqual(first, {
      id: hex(rid(1)),
      placeId: hex(p1),
      placeName: ctx.databases ? first.placeName : null,
      roomId: 'room1abcdefghijklmnopqrstu',
      roomName: 'Sala',
      tableId: 'tab1abcdefghijklmnopqrstuv',
      tableName: 'T1',
      configuredSeats: 4,
      covers: 3,
      status: 'BUSY',
      total: 10,
      openedAt: '2026-12-04T10:00:00.000Z',
      updatedAt: '2025-12-04T10:40:00.000Z',
      subtablesCount: 2,
    });
    assert.equal(typeof first.placeName, 'string');
    // A place and a company stored as text, a date stored as a Date, a table with no subtables.
    assert.equal(second.placeId, hex(p1));
    assert.equal(second.covers, 4);
    assert.equal(second.openedAt, '2026-12-04T11:00:00.000Z');
    assert.equal(second.subtablesCount, 0);
    assert.equal(second.total, 20.5);
    // A place without rooms read, a room the place does not have, a covers list with numbers that cannot be added.
    assert.deepEqual([third.placeId, third.roomName, third.status, third.total, third.covers], [hex(p2), null, 'FREE', 0, 0]);
    assert.deepEqual([fourth.roomId, fourth.roomName, fourth.covers, fourth.updatedAt], ['x', null, 3, '1970-01-01T00:00:01.000Z']);
    // Everything is read tolerantly: nothing is a 500.
    assert.deepEqual(junk, { id: hex(rid(4)), placeId: hex(p1), placeName: first.placeName, roomId: null, roomName: null, tableId: null, tableName: null, configuredSeats: null, covers: 0, status: null, total: 0, openedAt: null, updatedAt: null, subtablesCount: 0 });
    const text = JSON.stringify(reply.body);
    for (const secret of [...SECRETS, 'secret-table', 'Mario', 'Pizza']) {
      assert.ok(!text.includes(secret), secret);
    }
    // Only the documented fields.
    assert.deepEqual(Object.keys(first).sort(), ['configuredSeats', 'covers', 'id', 'openedAt', 'placeId', 'placeName', 'roomId', 'roomName', 'status', 'subtablesCount', 'tableId', 'tableName', 'total', 'updatedAt']);
  });

  it('orders by name or by total, in both directions, and continues from a cursor without repeating or skipping a bill', async () => {
    const order = async (sort: string) => {
      const found: string[] = [];
      let next: string | null = null;
      do {
        const reply = await call(g().sa, 'GET', `${base()}?sort=${sort}&limit=2${next === null ? '' : `&cursor=${next}`}`);
        okay(reply);
        assert.ok(reply.body.data.length <= 2);
        found.push(...ids(reply));
        next = reply.body.page.next;
      } while (next !== null);
      return found;
    };
    assert.deepEqual(await order('name'), nums(4, 1, 2, 3, 6));
    assert.deepEqual(await order('-name'), nums(6, 3, 2, 1, 4));
    assert.deepEqual(await order('total'), nums(4, 3, 6, 1, 2));
    assert.deepEqual(await order('-total'), nums(2, 1, 6, 3, 4));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base()}?limit=1`)), nums(4));
    const cursor = (await call(g().sa, 'GET', `${base()}?limit=1&sort=total`)).body.page.next as string;
    // A cursor is only good for the order it was issued for.
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?limit=1&sort=name&cursor=${cursor}`)), issues(['cursor', 'format']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?cursor=not-a-cursor!`)), issues(['cursor', 'format']));
  });

  it('filters by company, place, room and state, always inside the group', async () => {
    const found = async (query: string) => ids(await call(g().sa, 'GET', `${base()}?${query}`));
    assert.deepEqual(await found(`companyId=${hex(c2)}`), nums(3));
    assert.deepEqual(await found(`placeId=${hex(p1)}`), nums(4, 1, 2, 6));
    assert.deepEqual(await found(`placeId=${hex(p3)}`), []);
    assert.deepEqual(await found('roomId=room1abcdefghijklmnopqrstu'), nums(1, 2, 3));
    assert.deepEqual(await found('roomId=x'), nums(6));
    assert.deepEqual(await found('status=PREBILLING'), nums(2));
    assert.deepEqual(await found(`status=FREE&companyId=${hex(c1)}`), []);
    assert.deepEqual(await found(`companyId=${hex(c1)}&placeId=${hex(p1)}&status=BUSY&roomId=room1abcdefghijklmnopqrstu&sort=-total`), nums(1));
  });

  it('refuses unknown parameters, operators, values out of the lists and a page above the maximum, with 422', async () => {
    const query = async (text: string) => failure(await call(g().sa, 'GET', `${base()}${text}`));
    assert.equal((await query('?status[$ne]=x')).status, 422);
    assert.equal((await query('?placeId[$gt]=x')).status, 422);
    assert.equal((await query('?companyId[$in]=x')).status, 422);
    assert.equal((await query('?$where=1')).status, 422);
    assert.deepEqual(await query('?unknown=1'), issues(['unknown', 'unknown']));
    assert.deepEqual(await query('?status=ENDMEA'), issues(['status', 'enum']));
    assert.deepEqual(await query('?status=busy'), issues(['status', 'enum']));
    assert.deepEqual(await query('?sort=place'), issues(['sort', 'enum']));
    assert.deepEqual(await query('?limit=101'), issues(['limit', 'maximum']));
    assert.deepEqual(await query('?limit=0'), issues(['limit', 'minimum']));
    assert.deepEqual(await query('?placeId=nope'), issues(['placeId', 'format']));
    assert.deepEqual(await query('?companyId=nope'), issues(['companyId', 'format']));
    assert.deepEqual(await query('?roomId=Sala!'), issues(['roomId', 'pattern']));
    assert.deepEqual(await query(`?roomId=${'a'.repeat(41)}`), issues(['roomId', 'maxLength']));
    assert.deepEqual(await query('?q=x'), issues(['q', 'unknown']));
    okay(await call(g().sa, 'GET', `${base()}?limit=100`));
    assert.deepEqual(
      (await query('/summary?sort=name')).details,
      [{ field: 'sort', issue: 'unknown' }],
    );
  });
});

describe('table states: perimeter', () => {
  it('shows a company administrator the bills of his companies and a place administrator those of his places, whatever the filters ask', async () => {
    const ca = g().ca;
    const pa = g().pa;
    assert.deepEqual(ids(await call(ca, 'GET', base())), nums(4, 1, 2, 6));
    assert.deepEqual(ids(await call(pa, 'GET', base())), nums(4, 1, 2, 6));
    const other = await paOf(p2, c2);
    assert.deepEqual(ids(await call(other, 'GET', base())), nums(3));
    for (const actor of [ca, pa]) {
      // The place and the company of somebody else, alone or with his own: nothing, never a 403 and never a bill.
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?placeId=${hex(p2)}`)), []);
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?companyId=${hex(c2)}`)), []);
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?companyId=${hex(c2)}&placeId=${hex(p1)}`)), []);
      assert.deepEqual((await call(actor, 'GET', `${base()}/summary?placeId=${hex(p2)}`)).body.data, { covers: 0, total: 0 });
    }
    assert.deepEqual(ids(await call(other, 'GET', `${base()}?placeId=${hex(p1)}`)), []);
    assert.deepEqual(ids(await call(other, 'GET', `${base()}?placeId=${hex(p2)}`)), nums(3));
    // Their totals stay inside the perimeter (the whole group has more).
    assert.deepEqual((await call(other, 'GET', `${base()}/summary`)).body.data, { covers: 0, total: 0 });
    assert.deepEqual((await call(pa, 'GET', `${base()}/summary`)).body.data, { covers: 10, total: 35.5 });
    assert.deepEqual((await call(g().sa, 'GET', `${base()}/summary`)).body.data, { covers: 10, total: 35.5 });
    // The detail of a bill of somebody else is the answer of a bill that does not exist.
    const missing = await call(pa, 'GET', `${base()}/${hex(rid(3))}`);
    const nothing = await call(pa, 'GET', `${base()}/${hex(rid(99))}`);
    const elsewhere = await call(pa, 'GET', `/groups/${hex(g(1).groupId)}/table-states/${hex(rid(20))}`);
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, nothing.body);
    assert.deepEqual(failure(elsewhere), { status: 404, code: 'NOT_FOUND', details: undefined });
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(20))}`)), { status: 404, code: 'NOT_FOUND', details: undefined });
    assert.deepEqual(failure(await call(g(1).sa, 'GET', `${base(1)}/${hex(rid(1))}`)), { status: 404, code: 'NOT_FOUND', details: undefined });
    okay(await call(g(1).sa, 'GET', `${base(1)}/${hex(rid(20))}`));
    // A company administrator, too, gets the 404 of a bill that does not exist for a bill of another company.
    assert.deepEqual(failure(await call(g().ca, 'GET', `${base()}/${hex(rid(3))}`)), { status: 404, code: 'NOT_FOUND', details: undefined });
  });

  it('ignores a bill whose id is not an ObjectId, in the list and in the totals alike', async () => {
    await rooms().insertOne({ _id: 'abc' as unknown as ObjectId, companyId: c1, placeId: p1, finalTotalCheckout: 1000, products: [{ code: '000-seats', qt: 50 }], table: { status: 'BUSY', originalTable: { name: 'T0' } } });
    assert.deepEqual(ids(await call(g().sa, 'GET', base())), nums(4, 1, 2, 3, 6));
    assert.deepEqual((await call(g().sa, 'GET', `${base()}/summary`)).body.data, { covers: 10, total: 35.5 });
    assert.deepEqual(ids(await call(g().pa, 'GET', base())), nums(4, 1, 2, 6));
  });

  it('adds up the covers and the amount of the whole filter, not of a page', async () => {
    const summary = async (query = '') => (await call(g().sa, 'GET', `${base()}/summary${query}`)).body.data;
    assert.deepEqual(await summary(), { covers: 10, total: 35.5 });
    assert.deepEqual(await summary(`?companyId=${hex(c2)}`), { covers: 0, total: 0 });
    assert.deepEqual(await summary('?status=PREBILLING'), { covers: 4, total: 20.5 });
    assert.deepEqual(await summary(`?placeId=${hex(p3)}`), { covers: 0, total: 0 });
    assert.deepEqual(await summary('?roomId=room1abcdefghijklmnopqrstu&status=BUSY'), { covers: 3, total: 10 });
    assert.deepEqual((await call(g(1).sa, 'GET', `${base(1)}/summary`)).body.data, { covers: 3, total: 999 });
  });
});

describe('table states: detail', () => {
  it('shows an allowlist: the note, the operator, the customer name, what was consumed, the service and the lines with their variants', async () => {
    const operatorName = 'Mario Bianchi';
    await ctx.databases.common().collection('users').updateOne({ _id: g().sa }, { $set: { name: 'Mario', surname: 'Bianchi' } });
    const reply = await call(g().ca, 'GET', `${base()}/${hex(rid(1))}`);
    okay(reply);
    const { data } = reply.body;
    assert.deepEqual(Object.keys(data).sort(), ['configuredSeats', 'consumed', 'covers', 'customerName', 'id', 'lines', 'linesCount', 'note', 'openedAt', 'operator', 'placeId', 'placeName', 'roomId', 'roomName', 'service', 'status', 'subtablesCount', 'tableId', 'tableName', 'total', 'updatedAt']);
    assert.deepEqual([data.note, data.operator, data.customerName, data.consumed, data.service, data.total, data.covers, data.linesCount], ['Senza glutine', { id: hex(g().sa), name: operatorName }, 'Mario Rossi', 117, 1.5, 10, 3, 4]);
    assert.deepEqual(data.lines[0], {
      code: 'PZ',
      name: { it: 'Pizza', en: 'Pizza en' },
      qt: 2,
      price: 4,
      exit: 1,
      sendState: 'sent',
      variants: { plus: [{ name: { it: 'Extra' }, qt: 2, price: 1 }], minus: [{ name: { it: 'Cipolla' }, qt: 1, price: 0 }], info: [{ name: { it: 'Ben cotta' }, qt: 0, price: 0 }] },
    });
    assert.deepEqual(data.lines.slice(1).map((line: Document) => [line['code'], line['sendState'], line['exit']]), [['BV', 'locked', 2], ['DL', 'notSent', null], ['NO', 'notSent', null]]);
    const text = JSON.stringify(reply.body);
    for (const secret of [...SECRETS, 'secret-table', 'Acme', 'Variante']) {
      assert.ok(!text.includes(secret), secret);
    }
    // The company name is the customer name of a customer that is not a person, and nothing for a bill with no customer.
    assert.equal((await call(g().sa, 'GET', `${base()}/${hex(rid(2))}`)).body.data.customerName, 'Acme Srl');
    const empty = (await call(g().sa, 'GET', `${base()}/${hex(rid(3))}`)).body.data;
    assert.deepEqual([empty.customerName, empty.operator?.name, empty.lines, empty.linesCount, empty.consumed, empty.service], [null, null, [], 0, 0, 0]);
    // A junk document is a bill with nothing in it, not an error.
    const junk = (await call(g().sa, 'GET', `${base()}/${hex(rid(4))}`)).body.data;
    assert.deepEqual([junk.customerName, junk.operator, junk.note, junk.lines, junk.total], [null, null, null, [], 0]);
  });

  it('never shows a customer in the encrypted format of the legacy, keeps the lines to a limit and does not know a user of another group', async () => {
    const encrypted = `${'ab'.repeat(16)}$${'cd'.repeat(16)}`;
    const many = Array.from({ length: 520 }, (_, index) => ({ code: `P${String(index)}`, name: { it: 'x' }, qt: 1, price: { taxed: 1 } }));
    await rooms().insertOne({ ...bill(30, { customerType: 1, customer: { name: encrypted, surname: encrypted }, products: [...many, { code: '000-seats', qt: 2 }] }), table: { ...(bill(0)['table'] as Document), userId: g(2).sa } });
    const data = (await call(g().sa, 'GET', `${base()}/${hex(rid(30))}`)).body.data;
    assert.equal(data.customerName, null);
    assert.equal(data.lines.length, 500);
    assert.equal(data.linesCount, 520);
    assert.equal(data.consumed, 520);
    assert.deepEqual(data.operator, { id: hex(g(2).sa), name: null });
    // A user with no first name and surname is shown by his user name.
    await ctx.databases.common().collection('users').updateOne({ _id: g().pa }, { $set: { name: '', surname: '' } });
    await rooms().insertOne({ ...bill(31), table: { ...(bill(0)['table'] as Document), userId: g().pa } });
    assert.equal((await call(g().sa, 'GET', `${base()}/${hex(rid(31))}`)).body.data.operator.name, userName(g().pa));
  });

  it('refuses a malformed id and any parameter with 422', async () => {
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/nope`)), issues(['tableStateId', 'format']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(1))}?x=1`)), issues(['x', 'unknown']));
    assert.equal(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(99))}`)).status, 404);
  });
});

describe('table states: cleaning', () => {
  it('asks for the confirmation and for nothing else, with 422, before touching anything', async () => {
    const admin = await adminOf();
    for (const query of ['', '?confirm=false', '?confirm=1', '?confirm=true&confirm=true', '?confirm=true&x=1', '?x=1']) {
      assert.equal(failure(await call(admin, 'DELETE', clearPath(p1, 0, query))).status, 422, query);
    }
    assert.deepEqual(failure(await call(admin, 'DELETE', clearPath(p1, 0, ''))), issues(['confirm', 'required']));
    assert.deepEqual(failure(await call(admin, 'DELETE', `/groups/${hex(g().groupId)}/places/nope/table-states?confirm=true`)), issues(['placeId', 'format']));
    assert.equal(await rooms().countDocuments({}), 5);
  });

  it('deletes only the bills of the place, kept as an id or as text, answers 204 with no body and records the number in the activity log', async () => {
    const admin = await adminOf();
    const mark = world.office.activity.entries.length;
    const reply = await call(admin, 'DELETE', clearPath(p1));
    assert.equal(reply.status, 204);
    assert.equal(reply.body, undefined);
    assert.deepEqual(await rooms().find({}).map((document) => document['_id']).toArray(), [rid(3)]);
    assert.equal(await rooms(1).countDocuments({}), 1);
    const entries = world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'tableStates.cleared');
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0]!.category, entries[0]!.outcome, entries[0]!.actor, entries[0]!.groupId, entries[0]!.resource], ['data', 'success', { kind: 'user', id: admin, role: 'SA' }, g().groupId, { type: 'place', id: hex(p1) }]);
    assert.deepEqual(entries[0]!.metadata, { placeId: hex(p1), companyId: hex(c1), deleted: 4 });
    // Cleaning a place that has nothing is not an error: the number is zero.
    assert.equal((await call(admin, 'DELETE', clearPath(p1))).status, 204);
    assert.equal(world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'tableStates.cleared').at(-1)!.metadata!['deleted'], 0);
  });

  it('lets a place administrator and a company administrator clean their own places and refuses a place of somebody else, of another group or that does not exist with the same 404', async () => {
    const admin = await adminOf();
    const reference = failure(await call(admin, 'DELETE', clearPath(new ObjectId())));
    assert.deepEqual(reference, { status: 404, code: 'NOT_FOUND', details: undefined });
    // The other company, the other group (alone or with the id of a place of his own group) and a place that does not exist.
    assert.deepEqual(failure(await call(g().pa, 'DELETE', clearPath(p2))), reference);
    assert.deepEqual(failure(await call(g().ca, 'DELETE', clearPath(p2))), reference);
    assert.deepEqual(failure(await call(admin, 'DELETE', clearPath(p3))), reference);
    assert.deepEqual(failure(await call(g(1).sa, 'DELETE', clearPath(p1, 1))), reference);
    assert.deepEqual(failure(await call(g().pa, 'DELETE', clearPath(new ObjectId()))), reference);
    assert.equal(await rooms().countDocuments({}), 5);
    assert.equal(await rooms(1).countDocuments({}), 1);
    assert.equal((await call(g().pa, 'DELETE', clearPath(p1))).status, 204);
    assert.equal(await rooms().countDocuments({}), 1);
    await seed();
    assert.equal((await call(g().ca, 'DELETE', clearPath(p1))).status, 204);
    assert.deepEqual(await rooms().find({}).map((document) => document['_id']).toArray(), [rid(3)]);
    await seed();
    assert.equal((await call(world.office.cluster.psa, 'DELETE', clearPath(p2))).status, 204);
    assert.equal((await call(world.office.cluster.dealerA, 'DELETE', clearPath(p1))).status, 204);
    assert.equal(await rooms().countDocuments({}), 0);
  });

  it('answers 404 to a place administrator for a place in the trash outside his perimeter', async () => {
    const common = ctx.databases.common().collection('places');
    await common.updateOne({ _id: p2 }, { $set: { trash: true } });
    try {
      assert.deepEqual(failure(await call(g().pa, 'DELETE', clearPath(p2))), { status: 404, code: 'NOT_FOUND', details: undefined });
      assert.equal(await rooms().countDocuments({ companyId: c2 }), 1);
    } finally {
      await common.updateOne({ _id: p2 }, { $unset: { trash: '' } });
    }
  });

  it('cleans a place in the trash', async () => {
    const admin = await adminOf();
    const common = ctx.databases.common().collection('places');
    await common.updateOne({ _id: p2 }, { $set: { trash: true } });
    try {
      assert.equal((await call(admin, 'DELETE', clearPath(p2))).status, 204);
      assert.deepEqual(await rooms().find({ companyId: c2 }).toArray(), []);
    } finally {
      await common.updateOne({ _id: p2 }, { $unset: { trash: '' } });
    }
  });

  it('answers 429 after ten cleanings of a user in an hour, and counts them for each user apart', async () => {
    const admin = await adminOf();
    for (let index = 0; index < TABLE_STATES_CLEAR_PER_HOUR; index += 1) {
      assert.equal((await call(admin, 'DELETE', clearPath(p2))).status, 204, String(index));
    }
    const refused = await call(admin, 'DELETE', clearPath(p2));
    assert.equal(refused.status, 429);
    assert.equal(world.as.failure(refused).code, 'RATE_LIMITED');
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    // The refusal comes before the work: the bills are still there. Another user is not affected.
    assert.equal(await rooms().countDocuments({ placeId: { $in: [p1, hex(p1)] } }), 4);
    assert.equal((await call(await adminOf(), 'DELETE', clearPath(p2))).status, 204);
  });
});
