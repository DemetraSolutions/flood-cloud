import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { sheetsOf } from '../helpers/export-file.ts';
import { PRODUCT_TRACKING_INDEXES, createProductTrackingIndexes } from '../../src/modules/products/products.indexes.ts';
import { trackedProductsFilter } from '../../src/modules/warehouse/warehouse-lot-reports.repository.ts';
import { memoryLogger } from '../helpers/app.ts';

/** The reports by lot and by serial number (D-42, step LT4) over a real MongoDB: the stock by lot, the lots that expire, the serial numbers and the traceability, with their exports, the perimeter and the indexes. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const EXPORTS_PER_MINUTE = 40;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
const sa = () => w.world.group(0).sa;
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const get = (path: string, actor = sa()) => w.call(actor, 'GET', `${root()}/${path}`);
let exports = 0;
const exporters = () => [sa(), w.world.office.cluster.psa, w.world.office.cluster.dealerA, w.world.group(0).ca];
async function csv(path: string, actor = exporters()[exports++ % 4]!): Promise<{ status: number; headers: Headers; text: string }> {
  const response = await w.world.office.call('GET', `${root()}/${path}`, await w.world.as.tokenOf(actor));
  return { status: response.status, headers: response.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
}
async function xlsx(path: string, sheet: string, actor = exporters()[exports++ % 4]!): Promise<{ status: number; rows: readonly (readonly unknown[])[] }> {
  const response = await w.world.office.call('GET', `${root()}/${path}`, await w.world.as.tokenOf(actor));
  return { status: response.status, rows: response.status === 200 ? sheetsOf(Buffer.from(await response.arrayBuffer()), [sheet])[sheet]! : [] };
}
const linesOf = (text: string): string[][] => text.slice(1).split('\r\n').filter((line) => line !== '').map((line) => line.split(';'));

const today = new Date();
const day = (offset: number): string => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset)).toISOString().slice(0, 10);
const lotOf = (_id: ObjectId, code: string, expiry: string | null): Document => ({ _id, code, expiry: expiry === null ? null : new Date(`${expiry}T00:00:00.000Z`), supplierId: null, insertDate: new Date('2026-01-01'), updateDate: new Date('2026-01-01') });
const [milk, flour, phone, plain, ghost, other, category] = Array.from({ length: 7 }, () => new ObjectId()) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
const [lotA, lotB, lotC, lotD, lotX] = Array.from({ length: 5 }, () => new ObjectId()) as [ObjectId, ObjectId, ObjectId, ObjectId, ObjectId];
const leaves = (entries: Array<[ObjectId, ObjectId, number, Record<string, number>]>): Document => {
  const quantity: Document = {};
  for (const [place, storage, value, lots] of entries) {
    quantity[`__${hex(place)}`] = { ...(quantity[`__${hex(place)}`] ?? {}), [`__${hex(storage)}`]: { value, min: 1, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([id, amount]) => [`__${id}`, amount])) }) } };
  }
  return quantity;
};
const serialOf = (number: string, place: ObjectId, storage: ObjectId, at: string): Document => ({ number, placeId: place, storageId: storage, insertDate: new Date(at) });
const movement = (date: string, type: string, records: Document[], extra: Document = {}): Document => ({ _id: new ObjectId(), date: new Date(date), type, companyId: w.company, placeId: w.place, storageId: w.cashStorage, origin: { kind: 'manual' }, records, ...extra });
const record = (productId: ObjectId, code: string, value: number, extra: Document = {}): Document => ({ product: { _id: productId, code, name: code }, value, quantity: Math.abs(value), ...extra });
const lotMark = (id: ObjectId, code: string, expiry: string | null): Document => ({ lot: { id, code, expiry: expiry === null ? null : new Date(expiry) } });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx, { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: String(EXPORTS_PER_MINUTE), RATE_LIMIT_LOT_REPORTS_PER_USER: '100000' });
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': true } });
  await w.db().collection('products_categories').deleteMany({});
  await w.db().collection('products_categories').insertOne({ _id: category, name: { it: 'Latticini' } });
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, measureLoad: 'cs' };
  await w.db().collection('products').insertMany([
    {
      ...shared,
      _id: milk,
      code: 'M-1',
      name: { it: 'Latte', en: 'Milk' },
      categories: [category],
      tracking: 'lotExpiry',
      lots: [lotOf(lotA, 'A', day(-10)), lotOf(lotB, 'B', day(10)), lotOf(lotC, 'C', day(400)), lotOf(lotD, 'D', day(20))],
      quantity: leaves([
        [w.place, w.cashStorage, 11, { [hex(lotA)]: 3, [hex(lotB)]: 5, [hex(lotC)]: 1, [hex(lotD)]: 0 }],
        [w.place, w.secondStorage, 2, { [hex(lotB)]: 2 }],
        [w.sisterPlace, w.sisterStorage, 4, { [hex(lotB)]: 4 }],
      ]),
    },
    { ...shared, _id: flour, code: 'F-1', name: { it: 'Farina' }, tracking: 'lot', lots: [lotOf(lotX, 'X', null)], quantity: leaves([[w.place, w.cashStorage, 6, { [hex(lotX)]: 4 }]]) },
    {
      ...shared,
      _id: phone,
      code: 'S-1',
      name: { it: 'Telefono' },
      tracking: 'serial',
      serials: [serialOf('S2', w.place, w.cashStorage, '2026-01-02'), serialOf('S1', w.place, w.cashStorage, '2026-01-01'), serialOf('S3', w.place, w.secondStorage, '2026-01-03'), serialOf('S4', w.sisterPlace, w.sisterStorage, '2026-01-04')],
      quantity: leaves([[w.place, w.cashStorage, 2, {}], [w.place, w.secondStorage, 1, {}], [w.sisterPlace, w.sisterStorage, 1, {}]]),
    },
    { ...shared, _id: plain, code: 'P-1', name: { it: 'Semplice' }, quantity: leaves([[w.place, w.cashStorage, 20, {}]]) },
    { ...shared, _id: ghost, code: 'G-1', name: { it: 'Cestinato' }, trash: true, tracking: 'lot', lots: [lotOf(new ObjectId(), 'G', day(5))], quantity: leaves([[w.place, w.cashStorage, 9, {}]]) },
    { ...shared, _id: other, code: 'O-1', name: { it: 'Altro' }, tracking: 'lot', lots: [lotOf(new ObjectId(), 'O', day(5))], quantity: leaves([[w.otherPlace, w.foreignStorage, 3, {}]]) },
  ]);
});

const rowsOf = (reply: Awaited<ReturnType<typeof get>>): Document[] => reply.body.data as Document[];
const pairs = (rows: Document[]): string[] => rows.map((row) => `${(row['product'] as Document)['code'] as string}/${(row['lot'] as Document | null)?.['code'] ?? '-'}/${(row['storage'] as Document)['name'] as string}/${String(row['quantity'])}`).sort();

describe('the stock by lot', () => {
  it('lists every lot with some stock and the part with no lot, with the name of the point of sale and of the storage', async () => {
    const reply = await get('lots/stock');
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(pairs(rowsOf(reply)), ['F-1/-/Shop/2', 'F-1/X/Shop/4', 'M-1/-/Shop/2', 'M-1/A/Shop/3', 'M-1/B/Back/2', 'M-1/B/Shop/5', 'M-1/B/Sister/4', 'M-1/C/Shop/1', 'O-1/-/Other/3'].sort());
    const a = rowsOf(reply).find((row) => (row['lot'] as Document | null)?.['code'] === 'A')!;
    assert.deepEqual(a, { product: { id: hex(milk), code: 'M-1', name: 'Latte' }, place: { id: hex(w.place), name: a['place']['name'] }, storage: { id: hex(w.cashStorage), name: 'Shop' }, lot: { id: hex(lotA), code: 'A', expiry: day(-10) }, quantity: 3, expired: true });
    const free = rowsOf(reply).find((row) => row['lot'] === null && (row['product'] as Document)['code'] === 'M-1')!;
    assert.deepEqual([free['expired'], free['quantity']], [false, 2]);
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
    // A product that is not tracked or in the trash never appears.
    assert.ok(!pairs(rowsOf(reply)).some((row) => /^(P-1|G-1)/.test(row)));
  });

  it('narrows by point of sale, storage, product, category, expiry and zero stock', async () => {
    const codes = async (query: string) => pairs(rowsOf(await get(`lots/stock?${query}`)));
    assert.deepEqual(await codes(`storageId=${hex(w.secondStorage)}&placeId=${hex(w.place)}`), ['M-1/B/Back/2']);
    assert.deepEqual(await codes(`placeId=${hex(w.sisterPlace)}`), ['M-1/B/Sister/4']);
    assert.deepEqual(await codes(`productId=${hex(flour)}`), ['F-1/-/Shop/2', 'F-1/X/Shop/4']);
    assert.deepEqual(await codes(`categoryId=${hex(category)}&placeId=${hex(w.sisterPlace)}`), ['M-1/B/Sister/4']);
    assert.deepEqual(await codes('expired=true'), ['M-1/A/Shop/3']);
    assert.deepEqual((await codes('expired=false')).includes('M-1/A/Shop/3'), false);
    assert.deepEqual(await codes(`expiringBefore=${day(15)}&placeId=${hex(w.place)}`), ['M-1/A/Shop/3', 'M-1/B/Back/2', 'M-1/B/Shop/5']);
    assert.ok((await codes(`productId=${hex(milk)}&includeZero=true&placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`)).includes('M-1/D/Shop/0'));
    assert.ok(!(await codes(`productId=${hex(milk)}&includeZero=false&placeId=${hex(w.place)}`)).includes('M-1/D/Shop/0'));
    // An unknown or foreign id gives no rows, not an error.
    assert.deepEqual(await codes(`productId=${hex(new ObjectId())}`), []);
    assert.deepEqual(await codes(`placeId=${hex(new ObjectId())}`), []);
  });

  it('is read page by page, with the rows of a product that go on from one page to the next', async () => {
    const all: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const reply = await get(`lots/stock?limit=3${cursor === null ? '' : `&cursor=${cursor}`}`);
      all.push(...pairs(rowsOf(reply)));
      cursor = reply.body.page.next as string | null;
      pages += 1;
    } while (cursor !== null);
    assert.equal(pages, 3);
    assert.deepEqual(all.sort(), pairs(rowsOf(await get('lots/stock'))));
    assert.deepEqual(failure(await get('lots/stock?cursor=%25%25')), [422, 'VALIDATION_ERROR', [{ field: 'cursor', issue: 'format' }]]);
    const forged = Buffer.from(JSON.stringify({ ver: 1, p: 'zz', n: 1 })).toString('base64url');
    assert.equal((await get(`lots/stock?cursor=${forged}`)).status, 422);
    assert.deepEqual(failure(await get(`lots/stock?storageId=${hex(w.cashStorage)}`)), invalid(['placeId', 'incorrect']));
  });

  it('gives the CSV and the XLSX of the same rows', async () => {
    const reply = await csv(`lots/stock.csv?placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`);
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="warehouse_lots_stock_\d{4}-\d{2}-\d{2}\.csv"$/);
    const lines = linesOf(reply.text);
    assert.deepEqual(lines[0], ['CODICE', 'NOME', 'PUNTO VENDITA', 'DEPOSITO', 'LOTTO', 'SCADENZA', 'QUANTITA', 'SCADUTO']);
    assert.deepEqual(lines.find((line) => line[4] === 'A'), ['M-1', 'Latte', lines.find((line) => line[4] === 'A')![2]!, 'Shop', 'A', day(-10), '3', 'SI']);
    assert.equal(lines.length, 1 + 6);
    const book = await xlsx(`lots/stock.xlsx?placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`, 'Giacenze per lotto');
    assert.equal(book.status, 200);
    assert.equal(book.rows.length, 7);
    assert.deepEqual(book.rows.find((row) => row[4] === 'A')!.slice(0, 2).concat(book.rows.find((row) => row[4] === 'A')!.slice(4)), ['M-1', 'Latte', 'A', day(-10), 3, 'SI']);
    assert.equal((await csv('lots/stock.csv?nope=1')).status, 422);
  });
});

describe('the lots that expire', () => {
  it('lists the lots that expire on or before a date and still have stock, the soonest first, with their storages and total', async () => {
    const reply = await get(`lots/expiring?before=${day(30)}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(
      rowsOf(reply).map((row) => [(row['lot'] as Document)['code'], (row['lot'] as Document)['expiry'], row['expired'], row['total'], (row['storages'] as Document[]).length]),
      [['A', day(-10), true, 3, 1], ['B', day(10), false, 11, 3]],
    );
    const b = rowsOf(reply)[1]!;
    assert.deepEqual((b['storages'] as Document[]).map((storage) => [(storage['storage'] as Document)['name'], storage['quantity']]).sort(), [['Back', 2], ['Shop', 5], ['Sister', 4]].sort());
    assert.deepEqual((await get(`lots/expiring?before=${day(30)}&placeId=${hex(w.sisterPlace)}`)).body.data.map((row: Document) => [row['lot']['code'], row['total']]), [['B', 4]]);
    assert.deepEqual((await get(`lots/expiring?before=${day(-20)}`)).body.data, []);
    assert.deepEqual((await get(`lots/expiring?before=${day(30)}&productId=${hex(flour)}`)).body.data, []);
    assert.equal((await get(`lots/expiring?before=${day(30)}&categoryId=${hex(category)}&storageId=${hex(w.cashStorage)}&placeId=${hex(w.place)}`)).body.data.length, 2);
  });

  it('is read page by page and refuses a date that is missing or too far', async () => {
    const first = await get(`lots/expiring?before=${day(30)}&limit=1`);
    assert.deepEqual([first.body.data.length, first.body.data[0].lot.code, typeof first.body.page.next], [1, 'A', 'string']);
    const second = await get(`lots/expiring?before=${day(30)}&limit=1&cursor=${first.body.page.next}`);
    assert.deepEqual([second.body.data[0].lot.code, second.body.page.next], ['B', null]);
    assert.deepEqual(failure(await get('lots/expiring')), invalid(['before', 'required']));
    assert.deepEqual(failure(await get(`lots/expiring?before=${day(900)}`)), invalid(['before', 'incorrect']));
    assert.equal((await get(`lots/expiring?before=${day(30)}&cursor=%25%25`)).status, 422);
    const forged = Buffer.from(JSON.stringify({ ver: 2, k: 'x' })).toString('base64url');
    assert.equal((await get(`lots/expiring?before=${day(30)}&cursor=${forged}`)).status, 422);
  });

  it('gives the CSV and the XLSX with a row for each storage of a lot', async () => {
    const reply = await csv(`lots/expiring.csv?before=${day(30)}`);
    assert.equal(reply.status, 200);
    const lines = linesOf(reply.text);
    assert.deepEqual(lines[0], ['SCADENZA', 'CODICE', 'NOME', 'LOTTO', 'PUNTO VENDITA', 'DEPOSITO', 'QUANTITA', 'TOTALE LOTTO', 'SCADUTO']);
    assert.equal(lines.length, 1 + 4);
    assert.equal((await xlsx(`lots/expiring.xlsx?before=${day(30)}`, 'Lotti in scadenza')).rows.length, 5);
    assert.equal((await csv(`lots/expiring.csv?before=${day(900)}`)).status, 422);
  });
});

describe('the serial numbers', () => {
  it('lists the serial numbers in stock by product and number, with their filters', async () => {
    const reply = await get('serials');
    assert.equal(reply.status, 200);
    assert.deepEqual(rowsOf(reply).map((row) => [row['number'], row['storage']['name']]), [['S1', 'Shop'], ['S2', 'Shop'], ['S3', 'Back'], ['S4', 'Sister']]);
    assert.deepEqual(rowsOf(reply)[0], { product: { id: hex(phone), code: 'S-1', name: 'Telefono' }, place: { id: hex(w.place), name: rowsOf(reply)[0]!['place']['name'] }, storage: { id: hex(w.cashStorage), name: 'Shop' }, number: 'S1', insertDate: '2026-01-01T00:00:00.000Z' });
    const numbers = async (query: string) => rowsOf(await get(`serials?${query}`)).map((row) => row['number']);
    assert.deepEqual(await numbers('number=S3'), ['S3']);
    assert.deepEqual(await numbers('number=s3'), []);
    assert.deepEqual(await numbers(`placeId=${hex(w.sisterPlace)}`), ['S4']);
    assert.deepEqual(await numbers(`storageId=${hex(w.cashStorage)}&placeId=${hex(w.place)}`), ['S1', 'S2']);
    assert.deepEqual(await numbers(`productId=${hex(phone)}&categoryId=${hex(category)}`), []);
    assert.deepEqual(await numbers(`productId=${hex(phone)}`), ['S1', 'S2', 'S3', 'S4']);
    const first = await get('serials?limit=3');
    const second = await get(`serials?limit=3&cursor=${first.body.page.next}`);
    assert.deepEqual([rowsOf(first).length, rowsOf(second).map((row) => row['number']), second.body.page.next], [3, ['S4'], null]);
  });

  it('shows a serial number with no entry date, and a storage or a product with no name', async () => {
    await w.db().collection('products').insertOne({ _id: new ObjectId(), type: 'product', code: 'N-1', availability: { warehouse: true }, tracking: 'serial', serials: [{ number: 'Q1', placeId: w.place, storageId: new ObjectId() }, { number: 'Q2', placeId: w.place, storageId: w.cashStorage, insertDate: 'bad' }], quantity: {} });
    const rows = rowsOf(await get('serials?number=Q1'));
    assert.deepEqual(rows.map((row) => [row['product'], row['storage']['name'], row['insertDate']]), [[{ id: rows[0]!['product']['id'], code: 'N-1', name: null }, null, null]]);
    assert.deepEqual(rowsOf(await get('serials?number=Q2')).map((row) => row['insertDate']), [null]);
    const zed = new ObjectId();
    await w.db().collection('products').insertOne({ _id: new ObjectId(), type: 'product', code: 'N-2', availability: { warehouse: true }, tracking: 'lot', lots: [lotOf(zed, 'Z', day(1))], quantity: { [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value: 2, lots: { [`__${hex(zed)}`]: 2 } } } } });
    const stockless = await get('lots/expiring?before=' + day(30));
    assert.ok(rowsOf(stockless).some((row) => row['product']['name'] === null && row['lot']['code'] === 'Z'));
  });

  it('gives the CSV and the XLSX', async () => {
    const lines = linesOf((await csv('serials.csv')).text);
    assert.deepEqual(lines[0], ['CODICE', 'NOME', 'PUNTO VENDITA', 'DEPOSITO', 'MATRICOLA', 'DATA CARICO']);
    assert.deepEqual(lines.slice(1).map((line) => line[4]), ['S1', 'S2', 'S3', 'S4']);
    assert.equal((await xlsx('serials.xlsx?number=S1', 'Matricole')).rows.length, 2);
  });
});

describe('the traceability', () => {
  const when = (offset: number): string => `${day(offset)}T10:00:00.000Z`;
  const inventoryId = new ObjectId();
  const saleId = new ObjectId();
  const documentId = new ObjectId();
  beforeEach(async () => {
    await w.db().collection('warehouse').insertMany([
      movement(when(-30), 'L', [record(milk, 'M-1', 5, lotMark(lotB, 'B', day(10)))]),
      movement(when(-20), 'D', [record(milk, 'M-1', -1, lotMark(lotB, 'B', day(10))), record(milk, 'M-1', -2, lotMark(lotC, 'C', day(400)))], { floodCloud: { inventory: { id: inventoryId, block: 1 } } }),
      movement(when(-10), 'D', [record(milk, 'M-1', -1, lotMark(lotB, 'B', day(10)))], { origin: { kind: 'sale' }, saleId }),
      movement(when(-5), 'LT', [record(milk, 'M-1', 2, lotMark(lotB, 'B', day(10)))], { origin: { kind: 'document' }, documentId, documentNumber: '2026/12' }),
      movement(when(-4), 'L', [record(milk, 'M-1', 4, lotMark(lotB, 'B', day(10)))], { placeId: w.sisterPlace, storageId: w.sisterStorage }),
      movement(when(-3), 'L', [record(phone, 'S-1', 2, { serials: ['S1', 'S2'] })]),
      movement(when(-2), 'D', [record(phone, 'S-1', -1, { serials: ['S1'] })], { origin: { kind: 'sale' }, saleId }),
      { ...movement(when(-1), 'L', [record(milk, 'M-1', 1)]), origin: undefined },
    ]);
  });

  it('lists the movements of a lot by its id, newest first, with where they came from', async () => {
    const reply = await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(
      rowsOf(reply).map((row) => [row['date'], row['type'], row['origin']['kind'], row['quantity'], row['storage']['name'], row['lot']['code'], row['serials']]),
      [
        [when(-5), 'LT', 'document', 2, 'Shop', 'B', []],
        [when(-4), 'L', 'manual', 4, 'Sister', 'B', []],
        [when(-10), 'D', 'sale', -1, 'Shop', 'B', []],
        [when(-20), 'D', 'inventory', -1, 'Shop', 'B', []],
        [when(-30), 'L', 'manual', 5, 'Shop', 'B', []],
      ].sort((a, b) => (a[0]! < b[0]! ? 1 : -1)),
    );
    const byKind = Object.fromEntries(rowsOf(reply).map((row) => [row['origin']['kind'], row['origin']]));
    assert.deepEqual([byKind['document'], byKind['sale'], byKind['inventory']], [{ kind: 'document', id: hex(documentId), number: '2026/12' }, { kind: 'sale', id: hex(saleId), number: null }, { kind: 'inventory', id: hex(inventoryId), number: null }]);
    assert.deepEqual(rowsOf(reply)[0]!['product'], { id: hex(milk), code: 'M-1', name: 'M-1' });
    assert.equal(typeof rowsOf(reply)[0]!['movementId'], 'string');
  });

  it('finds a lot by its current code and nothing for a code the product no longer has', async () => {
    const byCode = await get(`traceability?productId=${hex(milk)}&lotCode=b`);
    assert.equal(rowsOf(byCode).length, 5);
    assert.deepEqual((await get(`traceability?productId=${hex(milk)}&lotCode=NOPE`)).body, { data: [], page: { limit: 50, next: null } });
    assert.equal((await get(`traceability?productId=${hex(new ObjectId())}&lotCode=B`)).body.data.length, 0);
    assert.deepEqual((await get(`traceability?productId=${hex(milk)}&lotId=${hex(new ObjectId())}`)).body.data, []);
    // Only the record of the lot is listed, not the other records of the movement.
    assert.deepEqual(rowsOf(await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotC)}`)).map((row) => [row['quantity'], row['origin']['kind']]), [[-2, 'inventory']]);
  });

  it('reads a movement of the legacy tolerantly: ids written as text, a record without name, code, expiry or quantity, an origin it does not know', async () => {
    await w.db().collection('warehouse').insertMany([
      {
        _id: new ObjectId(),
        date: new Date(when(-40)),
        type: 7,
        placeId: hex(w.place),
        storageId: hex(w.cashStorage),
        origin: { kind: 'unknown' },
        records: [{ product: { _id: hex(milk) }, lot: { id: lotB }, value: 'x' }, null, 'text', { product: { _id: hex(flour) }, lot: { id: lotB }, value: 1 }],
      },
      { _id: new ObjectId(), date: new Date(when(-41)), type: 'L', origin: { kind: 'sale' }, records: [{ product: { _id: milk, code: 5, name: { it: 'Latte' } }, lot: { id: lotB, code: 3, expiry: 'x' }, value: 1 }] },
      { _id: new ObjectId(), date: new Date(when(-42)), type: 'L', origin: { kind: 'document' }, records: [{ product: { _id: milk }, lot: { id: lotB, code: 'B', expiry: new Date('2026-01-01') }, value: 1 }] },
      { _id: new ObjectId(), date: new Date(when(-43)), type: 'L', records: 'junk' },
      { _id: new ObjectId(), date: new Date(when(-44)), type: 'L', records: { product: { _id: milk }, lot: { id: lotB }, value: 1 } },
      { _id: new ObjectId(), date: new Date(when(-45)), type: 'L', placeId: new ObjectId(), storageId: new ObjectId(), records: [{ product: { _id: milk }, lot: { id: lotB, code: 'B' }, value: 1 }] },
    ]);
    const rows = rowsOf(await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}&limit=200`)).filter((row) => row['date'] < `${day(-39)}T00:00:00.000Z`);
    assert.deepEqual(
      rows.map((row) => [row['type'], row['quantity'], row['place']?.['name'] ?? null, row['lot']['code'], row['lot']['expiry'], row['origin']['kind']]),
      [
        [null, null, null, '', null, 'legacy'],
        ['L', 1, null, '', null, 'sale'],
        ['L', 1, null, 'B', '2026-01-01', 'document'],
        ['L', 1, null, 'B', null, 'legacy'],
      ],
    );
    assert.equal(rows[3]!['place']['name'], null);
    assert.deepEqual(rowsOf(await get(`traceability?productId=${hex(flour)}&lotId=${hex(lotB)}`)).map((row) => row['quantity']), [1]);
  });

  it('lists the movements of a serial number, with the number traced', async () => {
    const reply = await get('traceability?serial=S1');
    assert.deepEqual(rowsOf(reply).map((row) => [row['type'], row['quantity'], row['serials']]), [['D', -1, ['S1']], ['L', 2, ['S1']]]);
    assert.equal(rowsOf(reply)[0]!['lot'], null);
    assert.equal(rowsOf(await get(`traceability?serial=S1&productId=${hex(phone)}`)).length, 2);
    assert.deepEqual((await get(`traceability?serial=S1&productId=${hex(milk)}`)).body.data, []);
    assert.deepEqual((await get('traceability?serial=S9')).body.data, []);
  });

  it('is read page by page and refuses the ways to name what is traced that are not one', async () => {
    const first = await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}&limit=2`);
    assert.equal(first.body.data.length, 2);
    const second = await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}&limit=2&cursor=${first.body.page.next}`);
    const third = await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}&limit=2&cursor=${second.body.page.next}`);
    assert.deepEqual([second.body.data.length, third.body.data.length, third.body.page.next], [2, 1, null]);
    for (const query of ['', `productId=${hex(milk)}`, `lotId=${hex(lotB)}`, `productId=${hex(milk)}&lotId=${hex(lotB)}&lotCode=B`, `productId=${hex(milk)}&lotId=${hex(lotB)}&serial=S1`, 'lotCode=B']) {
      assert.deepEqual(failure(await get(`traceability?${query}`)), invalid(['productId', 'incorrect']), query);
    }
    assert.equal((await get(`traceability?serial=S1&cursor=%25%25`)).status, 422);
  });

  it('gives the CSV and the XLSX, a row for each record traced', async () => {
    const reply = await csv(`traceability.csv?productId=${hex(milk)}&lotId=${hex(lotB)}`);
    assert.equal(reply.status, 200);
    const lines = linesOf(reply.text);
    assert.deepEqual(lines[0], ['DATA', 'TIPO', 'ORIGINE', 'NUMERO', 'PUNTO VENDITA', 'DEPOSITO', 'CODICE', 'NOME', 'LOTTO', 'SCADENZA', 'QUANTITA', 'MATRICOLA']);
    assert.equal(lines.length, 6);
    assert.equal((await xlsx('traceability.xlsx?serial=S1', 'Tracciabilita')).rows.length, 3);
    assert.equal((await csv('traceability.csv')).status, 422);
  });

  it('is limited to the perimeter of the caller', async () => {
    const pa = w.world.group(0).pa;
    assert.equal(rowsOf(await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}`, pa)).length, 4);
    assert.deepEqual((await get(`traceability?productId=${hex(milk)}&lotId=${hex(lotB)}`, w.caOther)).body.data, []);
    assert.deepEqual((await get('traceability?serial=S1', w.paOther)).body.data, []);
  });
});

describe('the roles, the perimeter and the feature', () => {
  const paths = ['lots/stock', `lots/expiring?before=${day(30)}`, 'serials', `traceability?serial=S1`];

  it('shows a company administrator and a place administrator only what is in their perimeter', async () => {
    const pa = w.world.group(0).pa;
    const ca = w.world.group(0).ca;
    assert.ok(!pairs(rowsOf(await get('lots/stock', pa))).some((row) => row.includes('Sister')));
    assert.ok(pairs(rowsOf(await get('lots/stock', ca))).some((row) => row.includes('Sister')));
    assert.deepEqual(rowsOf(await get('serials', pa)).map((row) => row['number']), ['S1', 'S2', 'S3']);
    assert.deepEqual(rowsOf(await get(`lots/expiring?before=${day(30)}`, pa)).map((row) => row['total']), [3, 7]);
    assert.equal(linesOf((await csv(`lots/expiring.csv?before=${day(30)}`, pa)).text).length, 4);
    // The administrators of the other company see the stock of their own point of sale, and nothing of the others.
    for (const actor of [w.caOther, w.paOther]) {
      assert.deepEqual(pairs(rowsOf(await get('lots/stock', actor))), ['O-1/-/Other/3']);
      for (const path of paths.slice(1)) {
        assert.deepEqual((await get(path, actor)).body.data, [], path);
      }
    }
    assert.equal((await get('lots/stock', w.writer)).status, 403);
    assert.equal((await get('lots/stock', w.reader)).status, 200);
  });

  it('is empty in a group with nothing tracked, and never shows the products of another group', async () => {
    await w.db().collection('products').deleteMany({});
    for (const path of paths) {
      assert.deepEqual((await get(path)).body, { data: [], page: { limit: 50, next: null } }, path);
    }
    await ctx.databases.group(new ObjectId(), 'cluster0').collection('products').insertOne({ _id: new ObjectId(), type: 'product', code: 'X-1', name: { it: 'Altro gruppo' }, availability: { warehouse: true }, tracking: 'serial', serials: [serialOf('Z1', w.place, w.cashStorage, '2026-01-01')], quantity: leaves([[w.place, w.cashStorage, 1, {}]]) });
    assert.deepEqual((await get('serials?number=Z1')).body.data, []);
  });

  for (const extension of ['', '.csv', '.xlsx']) {
    it(`${extension === '' ? 'list' : extension}: is refused with 403 FEATURE_DISABLED whatever the role when the group does not track lots`, async () => {
      await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
      for (const path of ['lots/stock', 'lots/expiring', 'serials', 'traceability']) {
        const response = await w.world.office.call('GET', `${root()}/${path}${extension}?before=${day(30)}&serial=S1`, await w.world.as.tokenOf(sa()));
        assert.equal(response.status, 403, path);
        assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'FEATURE_DISABLED', path);
      }
    });
  }

  it('gives the exports the rate limit of the exports of the documents, per user', async () => {
    const pa = w.world.group(0).pa;
    let allowed = 0;
    while ((await csv('serials.csv', pa)).status === 200) {
      allowed += 1;
      assert.ok(allowed <= EXPORTS_PER_MINUTE);
    }
    assert.ok(allowed > 0);
    assert.equal((await xlsx('lots/stock.xlsx', 'Giacenze per lotto', pa)).status, 429);
    assert.equal((await get('serials', pa)).status, 200);
  });
});

describe('the indexes', () => {
  const explain = async (collection: string, filter: Document, sort?: Document): Promise<string> => {
    const cursor = w.db().collection(collection).find(filter, sort === undefined ? {} : { sort });
    return JSON.stringify(((await cursor.explain('queryPlanner')) as Document)['queryPlanner']['winningPlan']);
  };

  it('are created on the products and the movements by the reports, never twice, and used by their queries', async () => {
    await get('serials');
    await get(`traceability?serial=S1`);
    await get('lots/stock');
    // The reports create them in the background: wait for them.
    for (let attempt = 0; attempt < 50 && (await w.db().collection('warehouse').indexes()).length < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const names = async (collection: string) => (await w.db().collection(collection).indexes()).map((index) => index.name);
    assert.ok((await names('products')).includes('lots.expiry_1_partial'));
    assert.ok((await names('products')).includes('serials.number_1_partial'));
    assert.ok((await names('products')).includes('tracking_1__id_1_partial'));
    assert.ok((await names('warehouse')).includes('records.lot.id_1_date_-1__id_-1_partial'));
    assert.ok((await names('warehouse')).includes('records.serials_1_date_-1__id_-1_partial'));
    const logger = memoryLogger();
    assert.equal(await createProductTrackingIndexes(w.db(), w.world.group(0).groupId, logger.logger), true);
    assert.equal(await createProductTrackingIndexes(w.db(), w.world.group(0).groupId, logger.logger), true);
    const request = { language: 'it', from: null, limit: 201 } as const;
    const plan = async (filter: Document, hint?: string): Promise<string> => {
      const cursor = w.db().collection('products').find(filter, { sort: { _id: 1 }, ...(hint === undefined ? {} : { hint }) });
      return JSON.stringify(((await cursor.explain('queryPlanner')) as Document)['queryPlanner']['winningPlan']);
    };
    const indexesOf = (text: string): string[] => [...text.matchAll(/"indexName":"([^"]+)"/g)].map((match) => match[1]!);
    const trackingIndexes = PRODUCT_TRACKING_INDEXES.map((index) => index.name);
    const requests: Array<[string, Document, string]> = [
      ['serial number', trackedProductsFilter({ ...request, trackings: ['serial'], fields: 'serials', serial: 'S1' }), 'serials.number_1_partial'],
      ['expiry', trackedProductsFilter({ ...request, trackings: ['lot', 'lotExpiry'], fields: 'lots', expiryUpTo: new Date() }), 'lots.expiry_1_partial'],
      ['scan', trackedProductsFilter({ ...request, trackings: ['lot', 'lotExpiry'], fields: 'lots' }), 'tracking_1__id_1_partial'],
      ['place', trackedProductsFilter({ ...request, trackings: ['lot', 'lotExpiry'], fields: 'lots', placeId: w.place }), 'tracking_1__id_1_partial'],
      ['serial scan', trackedProductsFilter({ ...request, trackings: ['serial'], fields: 'serials' }), 'tracking_1__id_1_partial'],
    ];
    for (const [what, filter, index] of requests) {
      // What the planner chooses reads an index of the tracked products, never the whole collection ...
      const chosen = await plan(filter);
      assert.ok(!chosen.includes('COLLSCAN'), what);
      assert.ok(indexesOf(chosen).length > 0 && indexesOf(chosen).every((name) => trackingIndexes.includes(name)), `${what}: ${chosen}`);
      // ... and the index meant for the request can serve the very filter of the report (a partial index that could not would refuse the hint).
      assert.ok(indexesOf(await plan(filter, index)).includes(index), what);
    }
    assert.match(await explain('warehouse', { $and: [{ 'records.lot.id': lotB }, { date: { $type: 'date' } }] }, { date: -1, _id: -1 }), /records\.lot\.id_1_date_-1__id_-1_partial/);
    assert.match(await explain('warehouse', { $and: [{ 'records.serials': 'S1' }, { date: { $type: 'date' } }] }, { date: -1, _id: -1 }), /records\.serials_1_date_-1__id_-1_partial/);
  });
});
