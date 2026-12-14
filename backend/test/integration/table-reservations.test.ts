import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPlacesWorld } from '../helpers/places.ts';
import type { PlacesWorld } from '../helpers/places.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/table-reservations`;
const reservations = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0').collection('table_reservation');
const rid = (n: number): ObjectId => ObjectId.createFromHexString(`0c${n.toString(16).padStart(22, '0')}`);
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const nums = (...numbers: number[]) => numbers.map((n) => hex(rid(n)));
const okay = (reply: Awaited<ReturnType<typeof call>>) => assert.equal(reply.status, 200, JSON.stringify(reply.body));
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });
const notFound = { status: 404, code: 'NOT_FOUND', details: undefined };

const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const SECRETS = ['SECRET-CONTACT', 'SECRET-TIMESTAMP', 'SECRET-TABLE-EXTRA', 'SECRET-PREFERENCE-OBJECT', 'secret-birthday'];
const customerId = ObjectId.createFromHexString('0d0000000000000000000001');
const at = (iso: string) => new Date(iso);

/** The reservations of the group: a complete one, one a provider wrote (text place, `refused`, tables the place does not know), one of another place, a junk one, a tie, and one with nothing. */
const reservationsOfGroup = (): Document[] => [
  {
    _id: rid(1),
    placeId: p1,
    dateFrom: at('2026-12-04T19:30:00.000Z'),
    duration: 5_400_000,
    seats: 4,
    status: 'confirmed',
    provider: 'manually',
    tables: [{ tableId: 'tab1', tableName: 'Ignorato', extra: 'SECRET-TABLE-EXTRA' }, { tableId: 'tab2' }],
    contact: { name: 'Mario', surname: 'Rossi', aggregatedName: 'Mario Rossi', telephone: '+39 333 1234567', email: 'mario@example.test', birthday: 'secret-birthday', note: 'SECRET-CONTACT' },
    customerId,
    notes: 'Compleanno',
    preferences: ['Vegano', 5, { text: 'SECRET-PREFERENCE-OBJECT' }, 'Seggiolone'],
    reference: 'ref-1',
    timestampId: 'SECRET-TIMESTAMP',
    received: true,
    insertDate: at('2026-12-01T10:00:00.000Z'),
    updateDate: at('2026-12-02T10:00:00.000Z'),
  },
  {
    _id: rid(2),
    placeId: hex(p1),
    dateFrom: at('2026-12-04T12:00:00.000Z'),
    duration: 3_600_000,
    seats: 2,
    status: 'refused',
    provider: 'plateform',
    tables: [{ tableId: 'ext-1', tableName: 'Esterno', roomName: 'Veranda' }, { tableId: 'tab9' }],
    contact: { aggregatedName: 'Anna Verdi' },
    received: false,
  },
  { _id: rid(3), placeId: p2, dateFrom: at('2026-12-05T20:00:00.000Z'), seats: 6, status: 'unconfirmed', provider: 'flood', tables: [{ tableId: 'tabX' }], contact: { name: 'Luca', surname: 'Neri' } },
  { _id: rid(4), placeId: p1, dateFrom: 'not a date', seats: 'x', status: 5, tables: 'junk', contact: 'junk', duration: NaN, preferences: 'junk', customerId: 'junk', received: 'yes' },
  { _id: rid(5), placeId: p1, dateFrom: at('2026-12-04T19:30:00.000Z'), seats: 1, status: 'rejected', provider: 'google', contact: { name: 'Sara' } },
  { _id: rid(6), placeId: p1, status: 'weirdstatus', provider: 'pienissimo' },
];

const seed = async () => {
  await reservations().deleteMany({});
  await reservations(1).deleteMany({});
  await reservations().insertMany(reservationsOfGroup());
  // Another group of the same dealer: never mixed in.
  await reservations(1).insertOne({ _id: rid(20), placeId: p3, dateFrom: at('2026-12-04T19:30:00.000Z'), seats: 99, status: 'confirmed' });
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPlacesWorld(ctx);
  const common = ctx.databases.common();
  await common.collection('groups').updateMany({ _id: { $in: [g(0).groupId, g(1).groupId] } }, { $set: { 'settings.rooms': true } });
  // The rooms and tables of the places live in the copies the names are read from.
  await common.collection('places').updateOne(
    { _id: p1 },
    { $set: { rooms: [{ id: 'room1', name: 'Sala', tables: [{ id: 'tab1', name: 'T1', seats: 4 }, { id: 'tab2', name: 'T2' }, { id: 'bad', name: 5 }] }, { id: 'room2', name: 'Terrazza', tables: [{ id: 'tab9', name: 'T9' }] }, 'junk'] } },
  );
  await common.collection('places').updateOne({ _id: p2 }, { $set: { rooms: [{ id: 'roomX', name: 'Altra', tables: [{ id: 'tabX', name: 'TX' }] }] } });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(seed);

const userOf = async (role: 'CA' | 'PA', scope: Document, modules: Record<string, Document> = { places: { r: true, w: false } }) =>
  (await addUser(ctx, world.office, { role, ...scope, permissions: legacyPermissions({ status: false, modules }) })).id;

describe('table reservations: the index', () => {
  // This runs first: the guard asks once per group and process, so the first list of the group in this file is the one that creates the index.
  it('is created by the first list of a group, without stopping the read, and not by the detail or the totals', async () => {
    const collection = reservations();
    const names = async () => (await collection.indexes()).map((index) => index.name);
    assert.deepEqual(await names(), ['_id_']);
    okay(await call(g().sa, 'GET', `${base()}/summary`));
    okay(await call(g().sa, 'GET', `${base()}/${hex(rid(1))}`));
    assert.deepEqual(await names(), ['_id_']);
    const reply = await call(g().sa, 'GET', base());
    okay(reply);
    assert.deepEqual(ids(reply), nums(3, 5, 1, 2, 6, 4));
    // The creation is not waited for by the request: wait for it here.
    const deadline = Date.now() + 10_000;
    while (!(await names()).includes('placeId_1_dateFrom_-1') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const index = (await collection.indexes()).find((candidate) => candidate.name === 'placeId_1_dateFrom_-1')!;
    assert.deepEqual([index.key, index.unique ?? false], [{ placeId: 1, dateFrom: -1 }, false]);
    // A second read is no problem for an index that exists.
    okay(await call(g().sa, 'GET', base()));
  });
});

describe('table reservations: access', () => {
  it('lets PSA, dealer, SA, CA and PA read, keeps the groups apart and refuses the anonymous, a key and the other dealer', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
        okay(await call(actor, 'GET', path));
      }
    }
    assert.equal((await world.office.call('GET', base(), undefined)).status, 401);
    assert.equal((await world.office.call('GET', base(), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
        assert.deepEqual(failure(await call(actor, 'GET', path)), notFound, path);
      }
    }
    assert.deepEqual(failure(await call(g().sa, 'GET', '/groups/x/table-reservations')), notFound);
  });

  it('refuses an employee, who cannot sign in, and a user whose matrix lacks places.r', async () => {
    const employee = (await addUser(ctx, world.office, { role: 'E', placeId: p1, placesId: [p1], permissions: legacyPermissions({ status: false, modules: { places: { r: true, w: true } } }) })).id;
    await assert.rejects(world.as.tokenOf(employee), /answered 401/);
    const blind = await userOf('CA', { companyId: c1 }, { places: { r: false, w: false }, documents: { r: true, w: true } });
    const reader = await userOf('CA', { companyId: c1 });
    for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
      assert.deepEqual(failure(await call(blind, 'GET', path)), { status: 403, code: 'FORBIDDEN', details: undefined }, path);
      okay(await call(reader, 'GET', path));
    }
  });

  it('answers 403 FEATURE_DISABLED to every role in a group without the rooms feature, for every route', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerB, g(2).sa]) {
      for (const path of [base(2), `${base(2)}/summary`, `${base(2)}/${hex(rid(1))}`]) {
        assert.deepEqual(failure(await call(actor, 'GET', path)), { status: 403, code: 'FEATURE_DISABLED', details: undefined }, path);
      }
    }
  });

  it('is closed to a store key, to every method but GET, and not published on the public API', async () => {
    const code = (await world.as.call(world.office.cluster.psa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(p1)}/store-key/activation-codes`, { confirmReplaceActiveKey: true })).body.data.code as string;
    const done = await world.office.call('POST', '/store-activations', undefined, { activationCode: code });
    const key = ((await done.json()) as { data: { key: string } }).data.key;
    for (const path of [base(), `${base()}/summary`, `${base()}/${hex(rid(1))}`]) {
      assert.equal((await world.office.call('GET', path, key)).status, 403, path);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      assert.ok([404, 405].includes((await call(g().sa, method, base(), {})).status), method);
    }
    assert.equal(await reservations().countDocuments({}), 6);
  });
});

describe('table reservations: list', () => {
  it('lists the reservations newest first with the names resolved and a tolerant read of the legacy documents', async () => {
    const reply = await call(g().sa, 'GET', base());
    okay(reply);
    assert.deepEqual(ids(reply), nums(3, 5, 1, 2, 6, 4));
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    const [third, , first, second, , junk] = reply.body.data;
    assert.deepEqual(first, {
      id: hex(rid(1)),
      placeId: hex(p1),
      placeName: first.placeName,
      date: '2026-12-04T19:30:00.000Z',
      durationMinutes: 90,
      seats: 4,
      status: 'confirmed',
      provider: 'manually',
      tables: [{ id: 'tab1', name: 'T1', roomName: 'Sala' }, { id: 'tab2', name: 'T2', roomName: 'Sala' }],
      customerName: 'Mario Rossi',
      phone: '+39 333 1234567',
      notes: 'Compleanno',
      origin: null,
      delivered: null,
    });
    assert.equal(typeof first.placeName, 'string');
    // A place stored as text, `refused` read as `rejected`, a table of the place (in another room) and one the place does not know.
    assert.deepEqual([second.placeId, second.status, second.provider, second.tables, second.customerName, second.phone, second.notes], [hex(p1), 'rejected', 'plateform', [{ id: 'ext-1', name: 'Esterno', roomName: 'Veranda' }, { id: 'tab9', name: 'T9', roomName: 'Terrazza' }], 'Anna Verdi', null, null]);
    // The name of the contact when there is no aggregated name, and a table of another place.
    assert.deepEqual([third.customerName, third.placeId, third.tables, third.status], ['Luca Neri', hex(p2), [{ id: 'tabX', name: 'TX', roomName: 'Altra' }], 'unconfirmed']);
    // Everything is read tolerantly: nothing is a 500.
    assert.deepEqual(junk, { id: hex(rid(4)), placeId: hex(p1), placeName: first.placeName, date: null, durationMinutes: null, seats: null, status: null, provider: null, tables: [], customerName: null, phone: null, notes: null, origin: null, delivered: null });
    assert.equal(reply.body.data[4].status, 'weirdstatus');
    const text = JSON.stringify(reply.body);
    for (const secret of [...SECRETS, 'mario@example.test', 'Vegano', 'ref-1']) {
      assert.ok(!text.includes(secret), secret);
    }
    // Only the documented fields.
    assert.deepEqual(Object.keys(first).sort(), ['customerName', 'date', 'delivered', 'durationMinutes', 'id', 'notes', 'origin', 'phone', 'placeId', 'placeName', 'provider', 'seats', 'status', 'tables']);
  });

  it('orders by date or by seats, in both directions, and continues from a cursor without repeating or skipping a reservation', async () => {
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
    assert.deepEqual(await order('-date'), nums(3, 5, 1, 2, 6, 4));
    assert.deepEqual(await order('date'), nums(4, 6, 2, 1, 5, 3));
    assert.deepEqual(await order('seats'), nums(4, 6, 5, 2, 1, 3));
    assert.deepEqual(await order('-seats'), nums(3, 1, 2, 5, 6, 4));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base()}?limit=1`)), nums(3));
    const cursor = (await call(g().sa, 'GET', `${base()}?limit=1&sort=seats`)).body.page.next as string;
    // A cursor is only good for the order it was issued for.
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?limit=1&sort=date&cursor=${cursor}`)), issues(['cursor', 'format']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?cursor=not-a-cursor!`)), issues(['cursor', 'format']));
  });

  it('filters by company, place, state and period (both ends included), always inside the group', async () => {
    const found = async (query: string) => ids(await call(g().sa, 'GET', `${base()}?${query}`));
    assert.deepEqual(await found(`companyId=${hex(c1)}`), nums(5, 1, 2, 6, 4));
    assert.deepEqual(await found(`companyId=${hex(c2)}`), nums(3));
    // A company the group does not have, and a company of another group: no place, no reservation.
    assert.deepEqual(await found(`companyId=${hex(new ObjectId())}`), []);
    assert.deepEqual(await found(`companyId=${hex(fixtureId('company', 3))}`), []);
    assert.deepEqual(await found(`placeId=${hex(p1)}`), nums(5, 1, 2, 6, 4));
    assert.deepEqual(await found(`placeId=${hex(p2)}`), nums(3));
    assert.deepEqual(await found(`placeId=${hex(p3)}`), []);
    assert.deepEqual(await found('status=confirmed'), nums(1));
    assert.deepEqual(await found('status=unconfirmed'), nums(3));
    assert.deepEqual(await found('status=rejected'), nums(5, 2));
    assert.deepEqual(await found('status=waitingList'), []);
    assert.deepEqual(await found('from=2026-12-04T19:30:00.000Z'), nums(3, 5, 1));
    assert.deepEqual(await found('to=2026-12-04T19:30:00.000Z'), nums(5, 1, 2));
    assert.deepEqual(await found('from=2026-12-04T19:30:00.000Z&to=2026-12-04T19:30:00.000Z'), nums(5, 1));
    assert.deepEqual(await found('from=2026-12-05'), nums(3));
    assert.deepEqual(await found('from=2026-12-04&to=2026-12-05'), nums(5, 1, 2));
    assert.deepEqual(await found(`companyId=${hex(c1)}&placeId=${hex(p1)}&status=rejected&from=2026-12-04&to=2026-12-05&sort=seats`), nums(5, 2));
    assert.deepEqual(await found(`companyId=${hex(c1)}&placeId=${hex(p2)}`), []);
  });

  it('refuses unknown parameters, operators, a period that runs backwards and values out of the lists, with 422', async () => {
    const query = async (text: string) => failure(await call(g().sa, 'GET', `${base()}${text}`));
    for (const text of ['?status[$ne]=x', '?placeId[$gt]=x', '?companyId[$in]=x', '?from[$gt]=2026-12-01', '?$where=1', '?sort[$ne]=1']) {
      assert.equal((await query(text)).status, 422, text);
    }
    assert.deepEqual(await query('?unknown=1'), issues(['unknown', 'unknown']));
    assert.deepEqual(await query('?q=x'), issues(['q', 'unknown']));
    assert.deepEqual(await query('?status=refused'), issues(['status', 'enum']));
    assert.deepEqual(await query('?status=Confirmed'), issues(['status', 'enum']));
    assert.deepEqual(await query('?sort=place'), issues(['sort', 'enum']));
    assert.deepEqual(await query('?limit=101'), issues(['limit', 'maximum']));
    assert.deepEqual(await query('?limit=0'), issues(['limit', 'minimum']));
    assert.deepEqual(await query('?placeId=nope'), issues(['placeId', 'format']));
    assert.deepEqual(await query('?companyId=nope'), issues(['companyId', 'format']));
    assert.deepEqual(await query('?from=yesterday'), issues(['from', 'format']));
    assert.deepEqual(await query('?from=2026-02-30'), issues(['from', 'format']));
    assert.deepEqual(await query('?from=2026-12-05&to=2026-12-04'), issues(['to', 'incorrect']));
    okay(await call(g().sa, 'GET', `${base()}?limit=100`));
    assert.deepEqual((await query('/summary?sort=date')).details, [{ field: 'sort', issue: 'unknown' }]);
    assert.deepEqual((await query('/summary?limit=1')).details, [{ field: 'limit', issue: 'unknown' }]);
    assert.deepEqual(await query('/summary?from=2026-12-05&to=2026-12-04'), issues(['to', 'incorrect']));
  });
});

describe('table reservations: perimeter and totals', () => {
  it('shows a company administrator the places of his companies and a place administrator his own, whatever the filters ask', async () => {
    const { ca, pa } = g();
    assert.deepEqual(ids(await call(ca, 'GET', base())), nums(5, 1, 2, 6, 4));
    assert.deepEqual(ids(await call(pa, 'GET', base())), nums(5, 1, 2, 6, 4));
    const other = await userOf('PA', { companyId: c2, placeId: p2, placesId: [p2] });
    assert.deepEqual(ids(await call(other, 'GET', base())), nums(3));
    for (const actor of [ca, pa]) {
      // The place and the company of somebody else, alone or with his own: nothing, never a 403 and never a reservation.
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?placeId=${hex(p2)}`)), []);
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?companyId=${hex(c2)}`)), []);
      assert.deepEqual(ids(await call(actor, 'GET', `${base()}?companyId=${hex(c2)}&placeId=${hex(p1)}`)), []);
      assert.deepEqual((await call(actor, 'GET', `${base()}/summary?placeId=${hex(p2)}`)).body.data, { count: 0, seats: 0 });
      assert.deepEqual((await call(actor, 'GET', `${base()}/summary?companyId=${hex(c2)}`)).body.data, { count: 0, seats: 0 });
    }
    assert.deepEqual(ids(await call(ca, 'GET', `${base()}?companyId=${hex(c1)}`)), nums(5, 1, 2, 6, 4));
    assert.deepEqual(ids(await call(other, 'GET', `${base()}?placeId=${hex(p1)}`)), []);
    // The detail of a reservation of somebody else is the answer of one that does not exist.
    const missing = await call(pa, 'GET', `${base()}/${hex(rid(3))}`);
    const nothing = await call(pa, 'GET', `${base()}/${hex(rid(99))}`);
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, nothing.body);
    assert.deepEqual(failure(await call(ca, 'GET', `${base()}/${hex(rid(3))}`)), notFound);
    // A reservation of another group is not found through this one, nor this one through the other.
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(20))}`)), notFound);
    assert.deepEqual(failure(await call(g(1).sa, 'GET', `${base(1)}/${hex(rid(1))}`)), notFound);
    assert.deepEqual(failure(await call(g(1).sa, 'GET', `/groups/${hex(g(0).groupId)}/table-reservations/${hex(rid(20))}`)), notFound);
    okay(await call(g(1).sa, 'GET', `${base(1)}/${hex(rid(20))}`));
    assert.deepEqual(ids(await call(g(1).sa, 'GET', base(1))), nums(20));
  });

  it('ignores a reservation whose id is not an ObjectId, in the list and in the totals alike', async () => {
    await reservations().insertOne({ _id: 'abc' as unknown as ObjectId, placeId: p1, dateFrom: at('2026-12-06T10:00:00.000Z'), seats: 50 });
    assert.deepEqual(ids(await call(g().sa, 'GET', base())), nums(3, 5, 1, 2, 6, 4));
    assert.deepEqual((await call(g().sa, 'GET', `${base()}/summary`)).body.data, { count: 6, seats: 13 });
    assert.deepEqual(ids(await call(g().pa, 'GET', base())), nums(5, 1, 2, 6, 4));
  });

  it('counts the reservations and adds up the seats of the whole filter, not of a page, and counts a seat that is not a number as none', async () => {
    const summary = async (query = '') => (await call(g().sa, 'GET', `${base()}/summary${query}`)).body.data;
    assert.deepEqual(await summary(), { count: 6, seats: 13 });
    assert.deepEqual(await summary(`?companyId=${hex(c1)}`), { count: 5, seats: 7 });
    assert.deepEqual(await summary(`?companyId=${hex(c2)}`), { count: 1, seats: 6 });
    assert.deepEqual(await summary(`?companyId=${hex(new ObjectId())}`), { count: 0, seats: 0 });
    assert.deepEqual(await summary('?status=rejected'), { count: 2, seats: 3 });
    assert.deepEqual(await summary('?from=2026-12-04T19:30:00.000Z&to=2026-12-04T19:30:00.000Z'), { count: 2, seats: 5 });
    assert.deepEqual(await summary(`?placeId=${hex(p3)}`), { count: 0, seats: 0 });
    assert.deepEqual((await call(g().pa, 'GET', `${base()}/summary`)).body.data, { count: 5, seats: 7 });
    assert.deepEqual((await call(g(1).sa, 'GET', `${base(1)}/summary`)).body.data, { count: 1, seats: 99 });
    await reservations().insertOne({ _id: rid(7), placeId: p1, seats: Infinity });
    await reservations().insertOne({ _id: rid(8), placeId: p1, seats: NaN });
    assert.deepEqual(await summary(), { count: 8, seats: 13 });
  });
});

describe('table reservations: detail', () => {
  it('shows an allowlist: the contact data, the customer, the preferences that are texts, the reference and the technical dates', async () => {
    const reply = await call(g().ca, 'GET', `${base()}/${hex(rid(1))}`);
    okay(reply);
    const { data } = reply.body;
    assert.deepEqual(Object.keys(data).sort(), ['canceledBy', 'createdAt', 'customerId', 'customerName', 'date', 'delivered', 'durationMinutes', 'email', 'firstName', 'id', 'lastName', 'notes', 'origin', 'phone', 'placeId', 'placeName', 'preferences', 'provider', 'received', 'reference', 'seats', 'status', 'tables', 'updatedAt']);
    assert.deepEqual([data.firstName, data.lastName, data.email, data.customerId, data.preferences, data.reference, data.received, data.createdAt, data.updatedAt], ['Mario', 'Rossi', 'mario@example.test', hex(customerId), ['Vegano', 'Seggiolone'], 'ref-1', true, '2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z']);
    assert.deepEqual([data.customerName, data.tables.length, data.durationMinutes], ['Mario Rossi', 2, 90]);
    const text = JSON.stringify(reply.body);
    for (const secret of SECRETS) {
      assert.ok(!text.includes(secret), secret);
    }
    // A reservation a provider wrote has no contact data beyond the name, and was not received.
    const second = (await call(g().sa, 'GET', `${base()}/${hex(rid(2))}`)).body.data;
    assert.deepEqual([second.firstName, second.email, second.customerId, second.preferences, second.reference, second.received, second.createdAt], [null, null, null, [], null, false, null]);
    // A junk document is a reservation with nothing in it, not an error.
    const junk = (await call(g().sa, 'GET', `${base()}/${hex(rid(4))}`)).body.data;
    assert.deepEqual([junk.customerName, junk.status, junk.preferences, junk.customerId, junk.received, junk.tables], [null, null, [], null, false, []]);
  });

  it('keeps the preferences to a limit and the tables to a limit', async () => {
    const preferences = Array.from({ length: 80 }, (_, index) => `p${String(index)}`);
    const tables = Array.from({ length: 80 }, (_, index) => ({ tableId: `t${String(index)}`, tableName: `Tavolo ${String(index)}` }));
    await reservations().insertOne({ _id: rid(30), placeId: p1, preferences: [...preferences.slice(0, 2), 5, 'x'.repeat(500), ...preferences], tables });
    const data = (await call(g().sa, 'GET', `${base()}/${hex(rid(30))}`)).body.data;
    assert.equal(data.preferences.length, 50);
    assert.equal(data.preferences[2].length, 200);
    assert.equal(data.tables.length, 50);
    assert.equal((await call(g().sa, 'GET', base())).body.data.find((row: { id: string }) => row.id === hex(rid(30))).tables.length, 50);
  });

  it('refuses a malformed id and any parameter with 422, and a reservation that does not exist with 404', async () => {
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/nope`)), issues(['reservationId', 'format']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(1))}?x=1`)), issues(['x', 'unknown']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/${hex(rid(99))}`)), notFound);
  });
});

describe('table reservations: the budget of the reads', () => {
  it('answers 429 with Retry-After on the list, the totals and the detail once a user is over the requests of a minute, apart for each user', async () => {
    const other = await openTestDatabases();
    const limited = await startPlacesWorld(other, { env: { RATE_LIMIT_API_PER_USER: '2' } });
    try {
      await other.databases.common().collection('groups').updateMany({ _id: limited.group(0).groupId }, { $set: { 'settings.rooms': true } });
      const root = `/groups/${hex(limited.group(0).groupId)}/table-reservations`;
      const actors = [limited.group(0).sa, limited.group(0).ca, limited.group(0).pa];
      const paths = [root, `${root}/summary`, `${root}/${hex(rid(1))}`];
      for (const [position, path] of paths.entries()) {
        const actor = actors[position]!;
        const first = await limited.as.call(actor, 'GET', path);
        assert.notEqual(first.status, 429, path);
        await limited.as.call(actor, 'GET', path);
        const refused = await limited.as.call(actor, 'GET', path);
        assert.equal(refused.status, 429, path);
        assert.equal(limited.as.failure(refused).code, 'RATE_LIMITED');
        assert.ok(Number(refused.headers.get('retry-after')) > 0, path);
      }
    } finally {
      await limited.office.close();
      await other.cleanup();
    }
  });
});

/** Reservations of the public API as the backend stores them: preferences as `{ name, active }` and the contract in `floodCloud`. */
const publicReservation = (n: number, cloud: Document, overrides: Document = {}): Document => ({
  _id: rid(n),
  placeId: p1,
  dateFrom: at('2026-12-06T20:00:00.000Z'),
  duration: 5_400_000,
  seats: 2,
  status: 'confirmed',
  contact: { name: 'Anna', surname: 'Verdi', telephone: '+39 333 2', email: 'anna@example.test' },
  preferences: [{ name: 'Vegano', active: true }, { name: 'Spento', active: false }, { name: 'Senza stato' }, { name: 5, active: true }, { active: true }, 'Testo', { name: 'Seggiolone', active: true, secret: 'SECRET-PREFERENCE-FIELD' }],
  reference: `PUB-${n}`,
  insertDate: at('2026-12-01T10:00:00.000Z'),
  floodCloud: { origin: 'public', apiKeyId: new ObjectId(), publicKey: 'SECRET-PUBLIC-KEY', version: 3, revision: 4, eventSeq: 1, ...cloud },
  ...overrides,
});

describe('table reservations: public API reservations', () => {
  beforeEach(async () => {
    await reservations().insertMany([
      publicReservation(40, { eventSeq: 2 }),
      publicReservation(41, { eventSeq: 9, canceledBy: 'integrator' }, { status: 'deleted', placeId: p2 }),
      publicReservation(42, { eventSeq: 1, canceledBy: 'store' }, { status: 'rejected' }),
      publicReservation(43, { eventSeq: 'x', canceledBy: 'someone' }),
      publicReservation(44, {}, { placeId: undefined, preferences: 'junk' }),
    ].map((document) => Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))));
    const channels = ctx.databases.common().collection('storeChannels');
    await channels.deleteMany({ _id: { $in: [p1, p2, p3] } });
    await channels.insertMany([{ _id: p1, groupId: g().groupId, ackedSeq: 2, seenAt: new Date() }, { _id: p2, groupId: g().groupId, ackedSeq: 5, seenAt: new Date() }]);
  });

  it('shows origin and delivery in the list, null for the reservations of the others', async () => {
    const reply = await call(g().sa, 'GET', `${base()}?limit=100`);
    okay(reply);
    const of = (n: number) => reply.body.data.find((row: { id: string }) => row.id === hex(rid(n)));
    assert.deepEqual([40, 41, 42, 43].map((n) => [of(n).origin, of(n).delivered]), [['public', true], ['public', false], ['public', true], ['public', false]]);
    assert.deepEqual([of(1).origin, of(1).delivered, of(3).origin, of(3).delivered], [null, null, null, null]);
    assert.deepEqual([of(44).origin, of(44).delivered], ['public', false], 'a reservation with no place has no position to be confirmed');
    const text = JSON.stringify(reply.body);
    for (const leaked of ['SECRET-PUBLIC-KEY', 'apiKeyId', 'publicKey', 'eventSeq', 'revision', 'anna@example.test']) {
      assert.ok(!text.includes(leaked), leaked);
    }
  });

  it('never delivered when the server never confirmed a position', async () => {
    await ctx.databases.common().collection('storeChannels').deleteMany({});
    const reply = await call(g().sa, 'GET', `${base()}?origin=public`);
    assert.deepEqual(reply.body.data.map((row: { delivered: boolean }) => row.delivered), [false, false, false, false, false]);
  });

  it('shows who canceled and the preferences stored as objects as their names, without the ones switched off', async () => {
    const detail = async (n: number) => (await call(g().sa, 'GET', `${base()}/${hex(rid(n))}`)).body.data;
    const one = await detail(40);
    assert.deepEqual(one.preferences, ['Vegano', 'Senza stato', 'Testo', 'Seggiolone']);
    assert.deepEqual([one.origin, one.delivered, one.canceledBy], ['public', true, null]);
    assert.deepEqual([(await detail(41)).canceledBy, (await detail(42)).canceledBy, (await detail(43)).canceledBy, (await detail(44)).preferences], ['integrator', 'store', null, []]);
    const own = await detail(1);
    assert.deepEqual([own.origin, own.delivered, own.canceledBy, own.preferences], [null, null, null, ['Vegano', 'Seggiolone']]);
    const text = JSON.stringify(one);
    for (const leaked of ['SECRET-PREFERENCE-FIELD', 'SECRET-PUBLIC-KEY', 'publicKey', 'apiKeyId', 'floodCloud']) {
      assert.ok(!text.includes(leaked), leaked);
    }
    const many = Array.from({ length: 80 }, (_, index) => ({ name: `n${String(index)}`, active: true }));
    await reservations().insertOne({ _id: rid(45), placeId: p1, preferences: many, floodCloud: { origin: 'public' } });
    assert.equal((await detail(45)).preferences.length, 50);
  });

  it('filters the list and the totals by origin, always inside the perimeter', async () => {
    const list = async (actor: ObjectId, query: string, index = 0) => ids(await call(actor, 'GET', `${base(index)}?limit=100&${query}`)).sort();
    const summary = async (actor: ObjectId, query: string, index = 0) => (await call(actor, 'GET', `${base(index)}/summary?${query}`)).body.data;
    assert.deepEqual(await list(g().sa, 'origin=public'), nums(40, 41, 42, 43, 44).sort());
    assert.deepEqual(await list(g().sa, 'origin=public&status=rejected'), nums(42));
    assert.deepEqual(await list(g().sa, `origin=public&placeId=${hex(p2)}`), nums(41));
    assert.deepEqual(await summary(g().sa, 'origin=public'), { count: 5, seats: 10 });
    assert.deepEqual(await summary(g().sa, 'origin=public&status=deleted'), { count: 1, seats: 2 });
    assert.deepEqual(await summary(g().sa, ''), { count: 11, seats: 23 });
    const [ca, pa] = [await userOf('CA', { companyId: c1, companiesId: [c1] }), await userOf('PA', { companyId: c2, placeId: p2, placesId: [p2] })];
    assert.deepEqual(await list(ca, 'origin=public'), nums(40, 42, 43).sort());
    assert.deepEqual(await list(pa, 'origin=public'), nums(41));
    assert.deepEqual(await summary(pa, 'origin=public'), { count: 1, seats: 2 });
    assert.deepEqual(await summary(ca, `origin=public&placeId=${hex(p2)}`), { count: 0, seats: 0 });
    assert.deepEqual(await list(g(1).sa, 'origin=public', 1), []);
    assert.deepEqual(await summary(g(1).sa, 'origin=public', 1), { count: 0, seats: 0 });
    assert.equal(failure(await call(g(1).sa, 'GET', `${base(1)}/${hex(rid(40))}`)).status, 404);
    assert.deepEqual(failure(await call(pa, 'GET', `${base()}/${hex(rid(40))}`)), notFound);
  });

  it('refuses an origin that is not in the list, in the list and in the totals', async () => {
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}?origin=provider`)), issues(['origin', 'enum']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/summary?origin=provider`)), issues(['origin', 'enum']));
  });
});
