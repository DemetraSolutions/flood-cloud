import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** Reads of the closures, shifts and work shifts of the group (step DOC10a): perimeter, period, paging, filters and the data a till or the legacy left malformed. */
let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const base = (kind: string, index = 0) => `/groups/${hex(g(index).groupId)}/${kind}`;
const rid = (n: number): ObjectId => ObjectId.createFromHexString(`0d${n.toString(16).padStart(22, '0')}`);
const ids = (reply: Awaited<ReturnType<typeof call>>): string[] => reply.body.data.map((row: { id: string }) => row.id);
const nums = (...numbers: number[]) => numbers.map((n) => hex(rid(n)));
const day = (text: string) => new Date(`2026-05-${text}Z`);
const Q = '?from=2026-05-01T00:00:00.000Z&to=2026-05-31T23:59:59.999Z';
const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const taxes = [{ value: 22, natura: '', tax: 22.1, taxable: 100.5 }, { value: 22, natura: '', tax: 0.2, taxable: 0.1 }, { value: 0, natura: 'N4', tax: 0, taxable: 5 }];

const closures = (): Document[] => [
  { _id: rid(1), date: day('10T20:00:00.000'), userId: g().sa, groupId: g().groupId, companyId: c1, placeId: p1, settings: { id: 'd1', name: 'Cassa 1', secret: 'S' }, amount: 100, receiptsTotal: 100, receiptsNumber: 4, refoundedReceiptsTotal: 5, canceledReceiptsNumber: 1, canceledReceiptsTotal: 2, taxDetails: taxes, refoundedTaxDetails: [], canceledTaxDetails: [{ value: 10, tax: 0.1, taxable: 1 }], companyData: { secret: 'SECRET-COMPANY' }, placeData: { secret: 'SECRET-PLACE' } },
  { _id: rid(2), date: day('09T20:00:00.000'), userId: new ObjectId(), companyId: c1, placeId: p3, amount: 50, taxDetails: 'junk' },
  { _id: rid(3), date: day('08T20:00:00.000'), userId: g().pa, companyId: c2, placeId: p2, amount: 'abc', taxDetails: [null, 'x', { value: 'a', tax: NaN }] },
  { _id: rid(4), date: day('07T20:00:00.000'), companyId: hex(c1), placeId: hex(p1), amount: 7 },
  { _id: rid(5), date: new Date('2025-01-01T00:00:00.000Z'), companyId: c1, placeId: p1, amount: 1 },
  { _id: rid(6), date: '2026-05-05', companyId: c1, placeId: p1, amount: 1 },
  { _id: 'legacy-string-id', date: day('06T20:00:00.000'), companyId: c1, placeId: p1, amount: 1 },
];
const shifts = (): Document[] => [
  { _id: rid(11), start: day('10T08:00:00.000'), end: day('10T16:00:00.000'), closed: true, userId: g().sa, companyId: c1, placeId: p1, settings: { name: 'Cassa 1' }, startCashFound: 100, cashFound: 150, endCashFound: 140.1, cashDetails: { '50': 2, '20': 2, '0.5': 3, '7': 1, '0.01': null }, details: [{ date: day('10T09:00:00.000'), description: 'In', type: 'entry', value: 10.1, print: true }, { type: 'exit', value: 0.2 }, { type: 'other', value: 3 }, { type: 'entry', value: null }, 'junk', { type: 'entry', value: NaN }] },
  { _id: rid(12), start: day('09T08:00:00.000'), end: null, closed: false, userId: g().pa, companyId: c1, placeId: p3, cashDetails: 'junk', details: 'junk' },
  { _id: rid(13), start: day('08T08:00:00.000'), end: new Date(0), closed: false, userId: g().pa, companyId: c2, placeId: p2 },
  { _id: rid(14), start: day('07T08:00:00.000'), companyId: c1, placeId: p1 },
];
const workshifts = (): Document[] => [
  { _id: rid(21), start: day('10T08:00:00.000'), end: day('10T12:30:00.000'), companyId: c1, placeId: p1, name: 'Mattino' },
  { _id: rid(22), start: day('09T08:00:00.000'), end: null, companyId: c1, placeId: p3, name: 'Pranzo' },
  { _id: rid(23), start: day('08T08:00:00.000'), end: new Date(0), companyId: c2, placeId: p2 },
  { _id: rid(24), start: day('07T08:00:00.000'), end: day('06T08:00:00.000'), companyId: c1, placeId: p1, name: 'Broken' },
];

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '40' } });
  await db().collection('pos_clousures').insertMany(closures());
  await db().collection('pos_shift').insertMany(shifts());
  await db().collection('pos_workshift').insertMany(workshifts());
  // Another group: never mixed in.
  await db(1).collection('pos_clousures').insertOne({ _id: rid(90), date: day('10T20:00:00.000'), companyId: fixtureId('company', 3), placeId: fixtureId('place', 3), amount: 999 });
  await db(1).collection('pos_shift').insertOne({ _id: rid(91), start: day('10T08:00:00.000'), companyId: fixtureId('company', 3), placeId: fixtureId('place', 3) });
  await db(1).collection('pos_workshift').insertOne({ _id: rid(92), start: day('10T08:00:00.000'), companyId: fixtureId('company', 3), placeId: fixtureId('place', 3) });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});

const KINDS = ['closures', 'shifts', 'workshifts'] as const;
const first = { closures: rid(1), shifts: rid(11), workshifts: rid(21) };

describe('access', () => {
  it('follows documents.r, keeps the groups apart and is closed to a store key and a public API key', async () => {
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { documents: { r: false, w: true }, stats: { r: true, w: true } } }) })).id;
    const key = await world.activate(g().ownPlaceId);
    for (const kind of KINDS) {
      for (const path of [`${base(kind)}${Q}`, `${base(kind)}/${hex(first[kind])}`]) {
        for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, reader]) {
          assert.equal((await call(actor, 'GET', path)).status, 200, `${kind} ${path}`);
        }
        assert.equal((await call(blind, 'GET', path)).status, 403, path);
        assert.equal((await world.office.call('GET', path, undefined)).status, 401);
        assert.equal((await world.office.call('GET', path, `fc_pk_${'a'.repeat(43)}`)).status, 401);
        assert.equal((await world.asStore(key.key, 'GET', path)).status, 403, 'a store key');
        assert.equal((await call(world.office.cluster.dealerB, 'GET', path)).status, 404);
        assert.equal((await call(g(1).sa, 'GET', path)).status, 404);
      }
      assert.equal((await call(g().sa, 'GET', `/groups/x/${kind}${Q}`)).status, 404);
      // Writes have no route in the backoffice.
      for (const method of ['POST', 'PUT', 'DELETE']) {
        assert.ok([404, 405].includes((await call(g().sa, method, `${base(kind)}/${hex(first[kind])}`, {})).status));
      }
    }
  });
});

describe('closures', () => {
  it('lists the newest first with the perimeter of the role, tolerates malformed data and never exposes the copies of the company and the place', async () => {
    const all = await call(g().sa, 'GET', `${base('closures')}${Q}&limit=100`);
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.deepEqual(ids(all), nums(1, 2, 3, 4));
    assert.equal(JSON.stringify(all.body).includes('SECRET'), false);
    assert.deepEqual(all.body.page, { limit: 100, next: null });
    const row = all.body.data[0];
    assert.equal(row.date, '2026-05-10T20:00:00.000Z');
    assert.equal(row.companyId, hex(c1));
    assert.equal(row.placeId, hex(p1));
    assert.deepEqual(ids(await call(g().ca, 'GET', `${base('closures')}${Q}`)), nums(1, 2, 4));
    assert.deepEqual(ids(await call(g().pa, 'GET', `${base('closures')}${Q}`)), nums(1, 4));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('closures')}${Q}&companyId=${hex(c2)}`)), nums(3));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('closures')}${Q}&placeId=${hex(p3)}`)), nums(2));
    assert.deepEqual(ids(await call(g().ca, 'GET', `${base('closures')}${Q}&companyId=${hex(c2)}`)), []);
    assert.deepEqual(ids(await call(g().pa, 'GET', `${base('closures')}${Q}&placeId=${hex(p3)}`)), []);
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('closures')}${Q}&userId=${hex(g().sa)}`)), nums(1));
  });

  it('pages with a cursor, and refuses a bad cursor, a period that is missing, longer than a year or reversed, and unknown parameters', async () => {
    const one = await call(g().sa, 'GET', `${base('closures')}${Q}&limit=2`);
    assert.deepEqual(ids(one), nums(1, 2));
    assert.ok(one.body.page.next);
    const two = await call(g().sa, 'GET', `${base('closures')}${Q}&limit=2&cursor=${encodeURIComponent(one.body.page.next)}`);
    assert.deepEqual(ids(two), nums(3, 4));
    assert.equal(two.body.page.next, null);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}${Q}&cursor=bad`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}?from=2024-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}${Q}&limit=101`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}${Q}&$where=1`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}${Q}&userId=x`)).status, 422);
  });

  it('reads the detail with the tax details to the cent, and answers 404 outside the perimeter, in another group, for a malformed id and for a record without a usable id', async () => {
    const reply = await call(g().sa, 'GET', `${base('closures')}/${hex(rid(1))}`);
    assert.equal(reply.status, 200);
    const data = reply.body.data;
    assert.equal(data.refundedReceiptsTotal, 5);
    assert.deepEqual(data.taxDetails.map((detail: Document) => [detail['rate'], detail['nature'], detail['taxable'], detail['tax']]), [[22, null, 100.5, 22.1], [22, null, 0.1, 0.2], [0, 'N4', 5, 0]]);
    assert.deepEqual(data.taxTotals ?? data.totals, { taxable: 105.6, tax: 22.3 });
    assert.equal(JSON.stringify(reply.body).includes('SECRET'), false);
    const junk = await call(g().sa, 'GET', `${base('closures')}/${hex(rid(3))}`);
    assert.equal(junk.status, 200);
    assert.equal((await call(g().ca, 'GET', `${base('closures')}/${hex(rid(3))}`)).status, 404);
    assert.equal((await call(g().pa, 'GET', `${base('closures')}/${hex(rid(2))}`)).status, 404);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}/${hex(rid(90))}`)).status, 404);
    assert.equal((await call(g(1).sa, 'GET', `${base('closures', 1)}/${hex(rid(1))}`)).status, 404);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}/zzz`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('closures')}/${hex(rid(99))}`)).status, 404);
    assert.equal((await call(g(1).sa, 'GET', `${base('closures', 1)}/${hex(rid(90))}`)).status, 200);
  });
});

describe('GET /v1/groups/{groupId}/closures.csv', () => {
  const csv = async (query: string, actor = g().sa) => {
    const response = await world.office.call('GET', `${base('closures')}.csv?${query}`, await world.as.tokenOf(actor));
    // `Response.text()` drops the byte order mark: it is part of what is checked.
    return { status: response.status, headers: response.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  const rows = (text: string): string[] => text.slice(1).split('\r\n').slice(0, -1);
  const PERIOD = Q.slice(1);

  it('exports the closures of the list, with the same filters and perimeter, the legacy columns and exact figures', async () => {
    const reply = await csv(PERIOD);
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['text/csv; charset=utf-8', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="closures_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith('\uFEFFID;DATA;IMPORTO;AZIENDA;PUNTO VENDITA;DISPOSITIVO;UTENTE\r\n'));
    const lines = rows(reply.text);
    assert.deepEqual(lines.slice(1).map((line) => line.split(';')[0]), nums(1, 2, 3, 4));
    assert.ok(lines.every((line) => line.split(';').length === 7));
    assert.deepEqual(lines[1]!.split(';').slice(1, 3), ['10-05-2026 22:00:00', '100,00']);
    assert.equal(lines[1]!.split(';')[5], 'Cassa 1');
    assert.equal(lines[3]!.split(';')[2], '0,00', 'a stored amount that is not a number');
    assert.equal(reply.text.includes('SECRET'), false);
    assert.deepEqual(rows((await csv(`${PERIOD}&userId=${hex(g().sa)}`)).text).slice(1).map((line) => line.split(';')[0]), nums(1));
    assert.deepEqual(rows((await csv(PERIOD, g().ca)).text).slice(1).map((line) => line.split(';')[0]), nums(1, 2, 4));
    assert.deepEqual(rows((await csv(PERIOD, g().pa)).text).slice(1).map((line) => line.split(';')[0]), nums(1, 4));
    assert.deepEqual(rows((await csv(`${PERIOD}&companyId=${hex(c2)}`, g().ca)).text), [rows(reply.text)[0]]);
    assert.equal(rows((await csv(`${PERIOD}&placeId=${hex(p3)}`)).text).length, 2);
  });

  it('writes a closure that names no company, place or user with empty cells and reads no name for it', async () => {
    await db().collection('pos_clousures').insertOne({ _id: rid(8), date: new Date('2026-04-20T10:00:00.000Z'), amount: 3 });
    try {
      const reply = await csv('from=2026-04-19T00:00:00.000Z&to=2026-04-21T00:00:00.000Z');
      assert.deepEqual(rows(reply.text).slice(1), [`${hex(rid(8))};20-04-2026 12:00:00;3,00;;;;`]);
    } finally {
      await db().collection('pos_clousures').deleteOne({ _id: rid(8) });
    }
  });

  it('writes no name for a company or a place whose copy has no usable name', async () => {
    const common = ctx.databases.common();
    const company = (await common.collection('companies').findOne({ _id: c1 }))!['name'];
    const place = (await common.collection('places').findOne({ _id: p1 }))!['name'];
    await common.collection('companies').updateOne({ _id: c1 }, { $set: { name: 7 } });
    await common.collection('places').updateOne({ _id: p1 }, { $set: { name: '' } });
    try {
      const line = rows((await csv(`${PERIOD}&userId=${hex(g().sa)}`)).text)[1]!.split(';');
      assert.deepEqual([line[3], line[4]], ['', '']);
    } finally {
      await common.collection('companies').updateOne({ _id: c1 }, { $set: { name: company } });
      await common.collection('places').updateOne({ _id: p1 }, { $set: { name: place } });
    }
  });

  it('refuses what the list refuses and what is not allowed to the caller', async () => {
    for (const query of ['', 'from=2024-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z', `${PERIOD}&limit=5`, `${PERIOD}&cursor=x`, `${PERIOD}&$where=1`, `${PERIOD}&userId=x`]) {
      assert.equal((await csv(query)).status, 422, query);
    }
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { documents: { r: false, w: true }, stats: { r: true, w: true } } }) })).id;
    assert.equal((await csv(PERIOD, blind)).status, 403);
    assert.equal((await csv(PERIOD, g(1).sa)).status, 404);
    assert.equal((await csv(PERIOD, world.office.cluster.dealerB)).status, 404);
    assert.equal((await world.office.call('GET', `${base('closures')}.csv?${PERIOD}`, undefined)).status, 401);
    const key = await world.activate(g().ownPlaceId);
    assert.equal((await world.asStore(key.key, 'GET', `${base('closures')}.csv?${PERIOD}`)).status, 403);
  });

  it('has the rate limit of the exports of the documents, per user', async () => {
    const user = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((await csv(PERIOD, user)).status, 200, String(attempt));
    }
    assert.equal((await csv(PERIOD, user)).status, 429);
    assert.equal((await call(user, 'GET', `${base('closures')}${Q}`)).status, 200);
  });
});

describe('shifts', () => {
  it('lists with the perimeter and the closed and operator filters, and tolerates what the legacy left malformed', async () => {
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('shifts')}${Q}`)), nums(11, 12, 13, 14));
    assert.deepEqual(ids(await call(g().ca, 'GET', `${base('shifts')}${Q}`)), nums(11, 12, 14));
    assert.deepEqual(ids(await call(g().pa, 'GET', `${base('shifts')}${Q}`)), nums(11, 14));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('shifts')}${Q}&closed=true`)), nums(11));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('shifts')}${Q}&closed=false`)), nums(12, 13, 14));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('shifts')}${Q}&userId=${hex(g().pa)}`)), nums(12, 13));
    const paged = await call(g().sa, 'GET', `${base('shifts')}${Q}&limit=3`);
    const rest = await call(g().sa, 'GET', `${base('shifts')}${Q}&limit=3&cursor=${encodeURIComponent(paged.body.page.next)}`);
    assert.deepEqual([...ids(paged), ...ids(rest)], nums(11, 12, 13, 14));
    assert.equal((await call(g().sa, 'GET', `${base('shifts')}${Q}&closed=maybe`)).status, 422);
    const row = (await call(g().sa, 'GET', `${base('shifts')}${Q}`)).body.data[0];
    assert.equal(row.entries, 10.1);
    assert.equal(row.exits, 0.2);
  });

  it('reads the detail with the cash counted by denomination and the movements', async () => {
    const reply = await call(g().sa, 'GET', `${base('shifts')}/${hex(rid(11))}`);
    assert.equal(reply.status, 200);
    const data = reply.body.data;
    assert.equal(data.others, 3);
    assert.equal(data.cashCounted, 50 * 2 + 20 * 2 + 0.5 * 3);
    assert.deepEqual(data.cashCounts.map((cut: Document) => [cut['denomination'], cut['count'], cut['amount']]), [[50, 2, 100], [20, 2, 40], [0.5, 3, 1.5]]);
    assert.equal(data.movementsCount, data.movements.length);
    for (const n of [12, 13, 14]) {
      assert.equal((await call(g().sa, 'GET', `${base('shifts')}/${hex(rid(n))}`)).status, 200, `malformed shift ${n}`);
    }
    assert.equal((await call(g().pa, 'GET', `${base('shifts')}/${hex(rid(12))}`)).status, 404);
    assert.equal((await call(g().sa, 'GET', `${base('shifts')}/${hex(rid(91))}`)).status, 404);
  });
});

describe('work shifts', () => {
  it('lists with the perimeter and the open filter, with the duration and without 1970 ends', async () => {
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('workshifts')}${Q}`)), nums(21, 22, 23, 24));
    assert.deepEqual(ids(await call(g().ca, 'GET', `${base('workshifts')}${Q}`)), nums(21, 22, 24));
    assert.deepEqual(ids(await call(g().pa, 'GET', `${base('workshifts')}${Q}`)), nums(21, 24));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('workshifts')}${Q}&open=true`)), nums(22));
    assert.deepEqual(ids(await call(g().sa, 'GET', `${base('workshifts')}${Q}&open=false`)), nums(21, 23, 24));
    const rows = (await call(g().sa, 'GET', `${base('workshifts')}${Q}`)).body.data;
    assert.deepEqual([rows[0].name, rows[0].open, rows[0].durationMinutes], ['Mattino', false, 270]);
    assert.deepEqual([rows[1].open, rows[1].durationMinutes], [true, null]);
    assert.equal((await call(g().sa, 'GET', `${base('workshifts')}${Q}&open=maybe`)).status, 422);
    assert.equal((await call(g().sa, 'GET', `${base('workshifts')}/${hex(rid(21))}`)).status, 200);
    assert.equal((await call(g().pa, 'GET', `${base('workshifts')}/${hex(rid(22))}`)).status, 404);
    assert.equal((await call(g().sa, 'GET', `${base('workshifts')}/${hex(rid(92))}`)).status, 404);
  });
});
