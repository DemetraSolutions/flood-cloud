import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { sheetsOf } from '../helpers/export-file.ts';

/** The reports of the warehouse (step MG4) over a real MongoDB: the current stock, its totals and its CSV, the stock at a date and the movements with their lines, with the roles, the perimeter and the numbers of a small, fully known warehouse. */
let w: WarehouseWorld;
let ctx: TestDatabases;
/** The exports a user may make in a minute (the CSV and the XLSX share it): the tests make many, so it is higher than the default. */
const EXPORTS_PER_MINUTE = 12;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
const sa = () => w.world.group(0).sa;
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const get = (path: string, actor = sa()) => w.call(actor, 'GET', `${root()}/${path}`);
const names = (reply: { body: { data: Array<{ name: string | null }> } }): Array<string | null> => reply.body.data.map((row) => row.name);

const [pA, pB, pC, pD, pE, pH, pTrash, pNoStock, pOnlyOther] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()] as const;
const category = new ObjectId();

/** The text and the header of a CSV, with the byte order mark kept. */
let exports = 0;
const exporters = () => [sa(), w.world.office.cluster.psa, w.world.office.cluster.dealerA, w.world.group(0).ca];
async function csv(path: string, actor = exporters()[exports++ % 4]!): Promise<{ status: number; headers: Headers; text: string }> {
  const response = await w.world.office.call('GET', `${root()}/${path}`, await w.world.as.tokenOf(actor));
  return { status: response.status, headers: response.headers, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
}
/** The worksheet of an XLSX export: the rows as the file holds them (header first, numbers as numbers). */
async function xlsx(path: string, sheet: string, actor = exporters()[exports++ % 4]!): Promise<{ status: number; headers: Headers; rows: readonly (readonly unknown[])[] }> {
  const response = await w.world.office.call('GET', `${root()}/${path}`, await w.world.as.tokenOf(actor));
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, rows: response.status === 200 ? sheetsOf(bytes, [sheet])[sheet]! : [] };
}
const linesOf = (text: string): string[][] => text.slice(1).split('\r\n').filter((line) => line !== '').map((line) => line.split(';'));

const costs = (weighted: number, average = weighted, last = weighted) => ({ total: { weightedAveragePrice: weighted, averagePrice: average, lastPrice: last } });
const entry = (value: unknown, min: unknown = null, max: unknown = null) => ({ [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value, min, max } } });

/** A movement of the storage in the shape the legacy and this backend write; `lines` are the records. */
const movement = (date: string, type: 'L' | 'D', records: Document[], extra: Document = {}): Document => ({
  _id: new ObjectId(),
  date: new Date(date),
  type,
  rule: { id: type === 'L' ? 'ls' : 'dc', name: type === 'L' ? 'Load from suppliers' : 'Unload to customers', type, quantity: type === 'L' ? '+' : '-' },
  companyId: w.company,
  placeId: w.place,
  storageId: w.cashStorage,
  records,
  ...extra,
});
const record = (product: ObjectId | string, name: string, fields: Document): Document => ({ product: { _id: product, code: name.slice(0, 3).toUpperCase(), name: { it: name }, type: 'product', measureLoad: 'cs' }, ...fields });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx, { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: String(EXPORTS_PER_MINUTE) });
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureLoad: 'cs', measureDownload: 'pz', measureConversionRatio: 1, trash: false };
  await w.db().collection('products').insertMany([
    // 50 cases of 24 pieces each, below its minimum of 60; costs 2.5 (weighted), 3 (average), 4 (last).
    { ...shared, _id: pA, code: 'A-1', name: { it: 'Birra' }, barcode: [{ value: '800', qtLoad: 24 }, { value: '801', qtLoad: 1 }], measureConversionRatio: 24, quantity: entry(50, 60, 100), lastAveragePrice: costs(2.5, 3, 4) },
    // -3 with a ratio that is not a number (read as 1), below a minimum of 1.
    { ...shared, _id: pB, code: 'B-1', name: { it: 'Acqua' }, measureConversionRatio: 'abc', quantity: entry(-3, 1, null), lastAveragePrice: costs(1.2) },
    // A historical NaN stock, with a ratio of 0 (read as 1).
    { ...shared, _id: pC, code: 'C-1', name: { it: 'Cola' }, measureConversionRatio: 0, quantity: entry(Number.NaN, 2, 5), lastAveragePrice: costs(1) },
    // Never moved in the storage.
    { ...shared, _id: pD, code: 'D-1', name: { it: 'Dolce' }, quantity: {} },
    // Exactly zero.
    { ...shared, _id: pE, code: 'E-1', name: { it: 'Estratto' }, quantity: entry(0, 0, 0) },
    // 7 in a category, no minimum.
    { ...shared, _id: pH, code: 'H-1', name: { it: 'Hamburger' }, categories: [category], quantity: entry(7), lastAveragePrice: costs(10) },
    { ...shared, _id: pTrash, code: 'T-1', name: { it: 'Cestino' }, trash: true, quantity: entry(10) },
    { ...shared, _id: pNoStock, code: 'N-1', name: { it: 'Nessuna giacenza' }, availability: { pos: true, warehouse: false }, quantity: entry(10) },
    // Stock in a storage of another place only.
    { ...shared, _id: pOnlyOther, code: 'O-1', name: { it: 'Altrove' }, quantity: { [`__${hex(w.sisterPlace)}`]: { [`__${hex(w.sisterStorage)}`]: { value: 99, min: 0, max: null } } } },
  ]);
});

const stockQuery = (extra = '') => `placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}${extra}`;


/** The movements of the small warehouse, by key. */
type Seeded = Record<'L1' | 'L2' | 'D1' | 'L4' | 'L5' | 'R5' | 'S1' | 'L3' | 'D2' | 'SB' | 'SIS' | 'BM', ObjectId>;

/**
 * Seeds the movements the numbers of the tests are made of (the storage is the cash one of the point of sale unless said):
 * - L1 2026-01-10, a load of 10 of Birra at 2, with a supplier (legacy);
 * - L2 2026-01-20, a legacy load of 2 packs of 24 (barcode 800) at 48 a pack, with a supplier, the product id written as text; its `value` has no `qtLoad` in it;
 * - D1 2026-02-01, an unload of 5 Birra and 1 Acqua;
 * - L4 2026-02-15, a load of 100 with no supplier;
 * - L5 2026-02-16 09:00, a load of 7 with a supplier that was cancelled, and R5 10:00 its reversal;
 * - S1 2026-02-20, a sale of 3;
 * - L3 2026-03-01 00:00:00 (the very instant), a load of this backend of 2 packs of 24 at 60 a pack (value 48, `qtLoad` 24);
 * - D2 2026-04-01, an unload of 20 at 3 with 10% off;
 * - SB 2026-02-10 in the other storage (1000) and SIS 2026-02-11 in a storage of another point of sale (5000);
 * - BM 2026-01-05, loads of 4 Acqua (id as text) and of a record whose value is not a number.
 */
async function seed(): Promise<Seeded> {
  const ids = {} as Seeded;
  const add = (key: keyof Seeded, document: Document): Document => {
    ids[key] = document['_id'] as ObjectId;
    return document;
  };
  const supplierId = w.supplier;
  await w.db().collection('warehouse').insertMany([
    add('L1', movement('2026-01-10T10:00:00Z', 'L', [record(pA, 'Birra', { quantity: 10, value: 10, price: 2, discountedPrice: 2 })], { supplierId })),
    add('L2', movement('2026-01-20T10:00:00Z', 'L', [record(hex(pA), 'Birra', { barcode: { value: '800', qtLoad: 24 }, quantity: 2, value: 2, price: 48, discountedPrice: 48 })], { supplierId })),
    add('D1', movement('2026-02-01T10:00:00Z', 'D', [record(pA, 'Birra', { quantity: 5, value: -5 }), record(pB, 'Acqua', { quantity: 1, value: -1 })])),
    add('L4', movement('2026-02-15T10:00:00Z', 'L', [record(pA, 'Birra', { quantity: 100, value: 100 })])),
    add('L5', movement('2026-02-16T09:00:00Z', 'L', [record(pA, 'Birra', { quantity: 7, value: 7, price: 9, discountedPrice: 9 })], { supplierId, floodCloud: { v: 1, canceled: { at: new Date(), userId: null, reversalId: null } } })),
    add('R5', movement('2026-02-16T10:00:00Z', 'D', [record(pA, 'Birra', { quantity: 7, value: -7 })], { floodCloud: { v: 1, cancels: new ObjectId() } })),
    add('S1', movement('2026-02-20T10:00:00Z', 'D', [record(pA, 'Birra', { quantity: 3, value: -3 })], { origin: { kind: 'sale', id: new ObjectId() } })),
    add('L3', movement('2026-03-01T00:00:00Z', 'L', [record(pA, 'Birra', { barcode: '800', qtLoad: 24, quantity: 48, value: 48, price: 60, discountedPrice: 60 })], { supplierId, origin: { kind: 'manual', id: new ObjectId() } })),
    add('D2', movement('2026-04-01T10:00:00Z', 'D', [record(pA, 'Birra', { quantity: 20, value: -20, price: 3, discount1: 10, discountedPrice: 2.7 })], { documentType: 'DDT', documentNumber: '12', note: 'uno; due' })),
    add('SB', movement('2026-02-10T10:00:00Z', 'L', [record(pA, 'Birra', { quantity: 1000, value: 1000 })], { storageId: w.secondStorage })),
    add('SIS', movement('2026-02-11T10:00:00Z', 'L', [record(pA, 'Birra', { quantity: 5000, value: 5000 })], { placeId: w.sisterPlace, storageId: w.sisterStorage })),
    add('BM', movement('2026-01-05T10:00:00Z', 'L', [record(hex(pB), 'Acqua', { quantity: 4, value: 4 }), record(pB, 'Acqua', { quantity: 2, value: 'junk' })])),
  ]);
  return ids;
}
const placeName = async (): Promise<string> => (await w.ctx.databases.common().collection('places').findOne({ _id: w.place }))!['name'] as string;

describe('the current stock', () => {
  const row = (fields: Document): Document => ({ min: null, max: null, anomaly: false, ...fields });
  const expectedAll = (): Document[] => [
    row({ id: hex(pB), name: 'Acqua', code: 'B-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, min: 1, quantityLoad: -3, quantitySale: -3, unitCost: 1.2, value: -3.6 }),
    row({ id: hex(pOnlyOther), name: 'Altrove', code: 'O-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, quantityLoad: 0, quantitySale: 0, unitCost: 0, value: 0 }),
    row({ id: hex(pA), name: 'Birra', code: 'A-1', barcode: '800', loadUnit: 'cs', saleUnit: 'pz', ratio: 24, min: 60, max: 100, quantityLoad: 50, quantitySale: 1200, unitCost: 2.5, value: 125 }),
    row({ id: hex(pC), name: 'Cola', code: 'C-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, min: 2, max: 5, quantityLoad: null, quantitySale: null, unitCost: 1, value: null, anomaly: true }),
    row({ id: hex(pD), name: 'Dolce', code: 'D-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, quantityLoad: 0, quantitySale: 0, unitCost: 0, value: 0 }),
    row({ id: hex(pE), name: 'Estratto', code: 'E-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, min: 0, max: 0, quantityLoad: 0, quantitySale: 0, unitCost: 0, value: 0 }),
    row({ id: hex(pH), name: 'Hamburger', code: 'H-1', barcode: null, loadUnit: 'cs', saleUnit: 'pz', ratio: 1, quantityLoad: 7, quantitySale: 7, unitCost: 10, value: 70 }),
  ];

  it('lists the products kept in the warehouse by name, in both units, valued at the weighted cost; the trash, the products not kept in the warehouse and the stock of another point of sale are not in it', async () => {
    const reply = await get(`stock?${stockQuery()}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data, expectedAll());
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
  });

  it('values the stock at the average or the last cost, or not at all', async () => {
    const pick = (reply: { body: { data: Document[] } }) => reply.body.data.filter((entry) => entry['id'] === hex(pA)).map((entry) => [entry['unitCost'], entry['value']]);
    assert.deepEqual(pick(await get(`stock?${stockQuery('&valuation=average')}`)), [[3, 150]]);
    assert.deepEqual(pick(await get(`stock?${stockQuery('&valuation=last')}`)), [[4, 200]]);
    assert.deepEqual(pick(await get(`stock?${stockQuery('&valuation=none')}`)), [[null, null]]);
    assert.deepEqual(pick(await get(`stock?${stockQuery('&valuation=weighted')}`)), [[2.5, 125]]);
  });

  it('filters by the stock of the product: positive, negative, zero, not negative and below the minimum; a stock that is not a number is only in the unfiltered list', async () => {
    const by = async (quantity: string) => names(await get(`stock?${stockQuery(`&quantity=${quantity}`)}`));
    assert.deepEqual(await by('all'), ['Acqua', 'Altrove', 'Birra', 'Cola', 'Dolce', 'Estratto', 'Hamburger']);
    assert.deepEqual(await by('positive'), ['Birra', 'Hamburger']);
    assert.deepEqual(await by('negative'), ['Acqua']);
    assert.deepEqual(await by('zero'), ['Altrove', 'Dolce', 'Estratto']);
    assert.deepEqual(await by('nonNegative'), ['Altrove', 'Birra', 'Dolce', 'Estratto', 'Hamburger']);
    assert.deepEqual(await by('belowMin'), ['Acqua', 'Birra']);
  });

  it('filters by category and by text: the name contains it (without regard to case), the code starts with it, the barcode is it; the text is literal', async () => {
    const by = async (extra: string) => names(await get(`stock?${stockQuery(extra)}`));
    assert.deepEqual(await by(`&categoryId=${hex(category)}`), ['Hamburger']);
    assert.deepEqual(await by('&q=IRR'), ['Birra']);
    assert.deepEqual(await by('&q=a-1'), ['Birra']);
    assert.deepEqual(await by('&q=801'), ['Birra']);
    assert.deepEqual(await by('&q=-1'), []);
    assert.deepEqual(await by('&q=.*'), []);
    assert.deepEqual(await by(`&q=Bir&categoryId=${hex(category)}`), []);
  });

  it('is read a page at a time with a cursor, whatever the limit, and refuses a cursor it did not issue', async () => {
    const seen: Array<string | null> = [];
    let cursor = '';
    for (let pages = 0; pages < 10; pages += 1) {
      const reply = await get(`stock?${stockQuery(`&limit=3${cursor}`)}`);
      assert.equal(reply.status, 200);
      seen.push(...names(reply));
      if (reply.body.page.next === null) {
        break;
      }
      cursor = `&cursor=${reply.body.page.next as string}`;
    }
    assert.deepEqual(seen, ['Acqua', 'Altrove', 'Birra', 'Cola', 'Dolce', 'Estratto', 'Hamburger']);
    assert.deepEqual(failure(await get(`stock?${stockQuery('&cursor=nonsense')}`)), invalid(['cursor', 'format']));
    assert.equal((await get(`stock?${stockQuery('&limit=201')}`)).status, 422);
    assert.equal((await get(`stock?${stockQuery('&limit=0')}`)).status, 422);
  });

  it('shows an empty storage as products with no stock, and orders by the name in the language of the user', async () => {
    const reply = await get(`stock?placeId=${hex(w.place)}&storageId=${hex(w.secondStorage)}`);
    assert.deepEqual(reply.body.data.map((entry: Document) => [entry['name'], entry['quantityLoad'], entry['value']]), [['Acqua', 0, 0], ['Altrove', 0, 0], ['Birra', 0, 0], ['Cola', 0, 0], ['Dolce', 0, 0], ['Estratto', 0, 0], ['Hamburger', 0, 0]]);
    await w.db().collection('products').updateOne({ _id: pD }, { $set: { name: { en: 'Dessert', de: 'Nachtisch' } } });
    await w.db().collection('products').updateOne({ _id: pE }, { $set: { name: 7 } });
    const odd = await get(`stock?${stockQuery()}`);
    assert.deepEqual(names(odd), [null, 'Acqua', 'Altrove', 'Birra', 'Cola', 'Dessert', 'Hamburger']);
  });

  it('refuses a point of sale or a storage that is missing, unknown, of another group or not of the point of sale, and the parameters it does not know', async () => {
    assert.deepEqual(failure(await get(`stock?storageId=${hex(w.cashStorage)}`)), invalid(['placeId', 'required']));
    assert.deepEqual(failure(await get(`stock?placeId=${hex(w.place)}`)), invalid(['storageId', 'required']));
    assert.deepEqual(failure(await get(`stock?placeId=${hex(new ObjectId())}&storageId=${hex(w.cashStorage)}`)), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await get(`stock?placeId=${hex(w.place)}&storageId=${hex(w.sisterStorage)}`)), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await get(`stock?placeId=${hex(w.place)}&storageId=${hex(new ObjectId())}`)), invalid(['storageId', 'incorrect']));
    assert.equal((await get(`stock?${stockQuery('&quantity=many')}`)).status, 422);
    assert.equal((await get(`stock?${stockQuery('&valuation=cheap')}`)).status, 422);
    assert.equal((await get(`stock?${stockQuery('&nope=1')}`)).status, 422);
    assert.equal((await get(`stock?${stockQuery(`&q=${'x'.repeat(65)}`)}`)).status, 422);
  });
});

describe('the totals of the current stock', () => {
  const totals = async (extra = '') => {
    const reply = await get(`stock/summary?${stockQuery(extra)}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body.data as Document;
  };

  it('add up the products, the anomalies, the stock in both units, the value, the ones below the minimum and the negative ones; an anomaly is in no sum', async () => {
    assert.deepEqual(await totals(), { products: 7, anomalies: 1, quantityLoad: 54, quantitySale: 1204, value: 191.4, belowMin: 2, negative: 1 });
    assert.deepEqual(await totals('&quantity=positive'), { products: 2, anomalies: 0, quantityLoad: 57, quantitySale: 1207, value: 195, belowMin: 1, negative: 0 });
    assert.deepEqual(await totals('&valuation=average'), { products: 7, anomalies: 1, quantityLoad: 54, quantitySale: 1204, value: 216.4, belowMin: 2, negative: 1 });
    assert.deepEqual(await totals('&valuation=none'), { products: 7, anomalies: 1, quantityLoad: 54, quantitySale: 1204, value: null, belowMin: 2, negative: 1 });
    assert.deepEqual(await totals(`&categoryId=${hex(category)}`), { products: 1, anomalies: 0, quantityLoad: 7, quantitySale: 7, value: 70, belowMin: 0, negative: 0 });
  });

  it('are all zero for a filter that selects nothing', async () => {
    assert.deepEqual(await totals('&q=zzz'), { products: 0, anomalies: 0, quantityLoad: 0, quantitySale: 0, value: 0, belowMin: 0, negative: 0 });
  });
});

describe('the CSV of the current stock', () => {
  const HEADER = 'NOME;CODICE;BARCODE;UMC;UMS;RAPPORTO;PUNTO VENDITA;DEPOSITO;QT MIN;QT MAX;QT UMC;QT UMS;COSTO;VALORE';

  it('has the columns of the legacy file, a line for each product, Italian numbers, empty cells for a stock that is not a number, and a byte order mark', async () => {
    const reply = await csv(`stock.csv?${stockQuery()}`);
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['text/csv; charset=utf-8', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="warehouse_stock_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith(`﻿${HEADER}\r\n`));
    const place = await placeName();
    const storage = 'Shop';
    const rows = linesOf(reply.text);
    assert.equal(rows.length, 8);
    assert.deepEqual(rows[1], ['Acqua', 'B-1', '', 'cs', 'pz', '1', place, storage, '1', '', '-3', '-3', '1,20', '-3,60']);
    assert.deepEqual(rows[3], ['Birra', 'A-1', '800', 'cs', 'pz', '24', place, storage, '60', '100', '50', '1200', '2,50', '125,00']);
    assert.deepEqual(rows[4], ['Cola', 'C-1', '', 'cs', 'pz', '1', place, storage, '2', '5', '', '', '1,00', '']);
  });

  it('applies the filters of the list, and writes a name that starts like a formula as text and one with the separator or a quote in quotation marks', async () => {
    await w.db().collection('products').updateOne({ _id: pB }, { $set: { name: { it: '=SUM(1)' }, code: '@cmd' } });
    await w.db().collection('products').updateOne({ _id: pD }, { $set: { name: { it: '+a;"b"' } } });
    const reply = await csv(`stock.csv?${stockQuery('&valuation=none')}`);
    assert.ok(reply.text.includes("\r\n'=SUM(1);'@cmd;"));
    assert.ok(reply.text.includes("\r\n\"'+a;\"\"b\"\"\";"));
    const zero = await csv(`stock.csv?${stockQuery('&quantity=zero&valuation=none')}`);
    assert.equal(zero.text.split('\r\n').filter((line) => line !== '').length, 4);
  });
});

describe('the XLSX of the current stock', () => {
  it('holds the same table as the CSV, with the numbers as numbers, and the headers of an attachment', async () => {
    const reply = await xlsx(`stock.xlsx?${stockQuery()}`, 'Giacenze');
    assert.equal(reply.status, 200);
    assert.deepEqual([reply.headers.get('content-type'), reply.headers.get('cache-control')], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'no-store']);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="warehouse_stock_\d{4}-\d{2}-\d{2}\.xlsx"$/);
    const place = await placeName();
    assert.deepEqual(reply.rows[0], ['NOME', 'CODICE', 'BARCODE', 'UMC', 'UMS', 'RAPPORTO', 'PUNTO VENDITA', 'DEPOSITO', 'QT MIN', 'QT MAX', 'QT UMC', 'QT UMS', 'COSTO', 'VALORE']);
    assert.equal(reply.rows.length, 8);
    assert.deepEqual(reply.rows[1], ['Acqua', 'B-1', null, 'cs', 'pz', 1, place, 'Shop', 1, null, -3, -3, 1.2, -3.6]);
    assert.deepEqual(reply.rows[3], ['Birra', 'A-1', '800', 'cs', 'pz', 24, place, 'Shop', 60, 100, 50, 1200, 2.5, 125]);
    assert.deepEqual(reply.rows[4], ['Cola', 'C-1', null, 'cs', 'pz', 1, place, 'Shop', 2, 5, null, null, 1]);
    const text = (await csv(`stock.csv?${stockQuery()}`)).text;
    assert.equal(linesOf(text).length, reply.rows.length);
  });

  it('refuses a query that is not valid', async () => {
    assert.equal((await csv(`stock.xlsx?${stockQuery('&nope=1')}`)).status, 422);
  });
});

describe('the stock at a date', () => {
  const at = (date: string, extra = '') => get(`stock-at-date?${stockQuery(`&date=${date}${extra}`)}`);
  const of = (reply: { body: { data: Document[] } }, product: ObjectId): Document => reply.body.data.find((entry) => entry['id'] === hex(product))!;
  beforeEach(async () => {
    await seed();
  });

  it('adds up the movements of the storage up to the date, valued at the weighted average cost of the loads with a supplier up to it', async () => {
    // Up to 2026-02-28: 10 + 2 packs of 24 (the legacy `value` has no `qtLoad` in it) - 5 + 100 + 7 - 7 (cancelled and reversed) - 3 (a sale) = 150; the loads that cost: 10 at 2 and 48 at 2 (2 packs at 48) = 116 / 58 = 2.
    const february = await at('2026-02-28');
    assert.equal(february.status, 200, JSON.stringify(february.body));
    assert.deepEqual(of(february, pA), { id: hex(pA), name: 'Birra', code: 'A-1', barcode: '800', loadUnit: 'cs', saleUnit: 'pz', ratio: 24, quantityLoad: 150, quantitySale: 3600, unitCost: 2, value: 300 });
    // Up to the end of the year: + 48 (this backend, `qtLoad` already in) - 20 = 178; the cost adds 48 at 60 a pack of 24: (20 + 96 + 120) / (10 + 48 + 48) = 2.23.
    const year = await at('2026-12-31');
    assert.deepEqual(of(year, pA), { id: hex(pA), name: 'Birra', code: 'A-1', barcode: '800', loadUnit: 'cs', saleUnit: 'pz', ratio: 24, quantityLoad: 178, quantitySale: 4272, unitCost: 2.23, value: 396.94 });
    // The other storage and the other point of sale are never in it; the id written as text and a record whose value is not a number count as the stock they hold (4 - 1).
    assert.deepEqual([of(year, pB)['quantityLoad'], of(year, pB)['unitCost'], of(year, pB)['value']], [3, 0, 0]);
    assert.deepEqual(year.body.data.filter((entry: Document) => entry['quantityLoad'] === 0).map((entry: Document) => entry['name']), ['Altrove', 'Cola', 'Dolce', 'Estratto', 'Hamburger']);
    assert.deepEqual(year.body.page, { limit: 50, next: null });
  });

  it('includes the movement at the very instant of a date-time, and the whole day of a calendar date', async () => {
    assert.equal(of(await at('2026-03-01T00:00:00Z'), pA)['quantityLoad'], 198);
    assert.equal(of(await at('2026-02-28T23:59:59Z'), pA)['quantityLoad'], 150);
    assert.equal(of(await at('2026-03-01T00:00:00.000Z'), pA)['quantityLoad'], 198);
    assert.equal(of(await at('2026-03-01'), pA)['quantityLoad'], 198);
    assert.equal(of(await at('2026-04-01'), pA)['quantityLoad'], 178);
    assert.deepEqual([of(await at('2026-01-01'), pA)['quantityLoad'], of(await at('2026-01-01'), pA)['value']], [0, 0]);
  });

  it('says when the storage was reset after the date asked for: the history before the reset is gone', async () => {
    const storage = { placeId: w.place, storageId: w.cashStorage };
    assert.deepEqual([(await at('2026-03-01')).body.complete, (await at('2026-03-01')).body.resetAt], [true, null]);
    const finishedAt = new Date('2026-06-01T10:00:00.000Z');
    await w.db().collection('warehouse_storage_resets').insertOne({ _id: new ObjectId(), ...storage, state: 'completed', finishedAt });
    const before = await at('2026-03-01');
    assert.deepEqual([before.body.complete, before.body.resetAt], [false, finishedAt.toISOString()]);
    const after = await at('2026-07-01');
    assert.deepEqual([after.body.complete, after.body.resetAt], [true, null]);
    assert.equal((await at('2026-06-01T10:00:00.000Z')).body.complete, true);
    await w.db().collection('warehouse_storage_resets').deleteMany({});
  });

  it('reads the storage that has nothing as zeros, and filters the products by category and text', async () => {
    const empty = await get(`stock-at-date?placeId=${hex(w.place)}&storageId=${hex(w.secondStorage)}&date=2026-01-05`);
    assert.deepEqual(empty.body.data.map((entry: Document) => entry['quantityLoad']), [0, 0, 0, 0, 0, 0, 0]);
    const second = await get(`stock-at-date?placeId=${hex(w.place)}&storageId=${hex(w.secondStorage)}&date=2026-12-31`);
    assert.deepEqual(of(second, pA)['quantityLoad'], 1000);
    assert.deepEqual(names(await at('2026-12-31', `&categoryId=${hex(category)}`)), ['Hamburger']);
    assert.deepEqual(names(await at('2026-12-31', '&q=bir')), ['Birra']);
  });

  it('is read a page at a time: each page adds up only the movements of its own products', async () => {
    const seen: Array<[string | null, number]> = [];
    let cursor = '';
    for (let pages = 0; pages < 10; pages += 1) {
      const reply = await at('2026-12-31', `&limit=2${cursor}`);
      seen.push(...reply.body.data.map((entry: Document): [string | null, number] => [entry['name'] as string | null, entry['quantityLoad'] as number]));
      if (reply.body.page.next === null) {
        break;
      }
      cursor = `&cursor=${reply.body.page.next as string}`;
    }
    assert.deepEqual(seen, [['Acqua', 3], ['Altrove', 0], ['Birra', 178], ['Cola', 0], ['Dolce', 0], ['Estratto', 0], ['Hamburger', 0]]);
  });

  it('reads a calendar date as the end of that day in Italy, with the summer or the winter time of the day', async () => {
    const summer = await csv(`stock-at-date.csv?${stockQuery('&date=2026-07-15&q=bir')}`);
    assert.ok(linesOf(summer.text)[1]!.includes('15-07-2026 23:59:59'), summer.text);
    const winter = await csv(`stock-at-date.csv?${stockQuery('&date=2026-01-15&q=bir')}`, w.world.office.cluster.dealerA);
    assert.ok(linesOf(winter.text)[1]!.includes('15-01-2026 23:59:59'), winter.text);
    // 2026-02-28 in Italy ends at 22:59:59 UTC: the movement of 2026-03-01 00:00 UTC (01:00 in Italy) is not in it, the one an hour earlier would be.
    assert.equal(of(await at('2026-02-28'), pA)['quantityLoad'], 150);
  });

  it('refuses a date that is missing, impossible, of another form or out of the years of the warehouse', async () => {
    assert.deepEqual(failure(await get(`stock-at-date?${stockQuery()}`)), invalid(['date', 'required']));
    for (const date of ['2026-02-30', '2026-13-01', 'yesterday', '2026-03-01T10:00:00', '2026-03-01T10:00:00+02:00', '1999-12-31', '2101-01-01', '2026-03-01T25:00:00Z']) {
      assert.deepEqual(failure(await at(encodeURIComponent(date))), invalid(['date', 'format']), date);
    }
    assert.equal((await at('2026-03-01', '&quantity=positive')).status, 422);
    assert.deepEqual(failure(await get(`stock-at-date?placeId=${hex(w.place)}&storageId=${hex(w.sisterStorage)}&date=2026-03-01`)), invalid(['storageId', 'incorrect']));
  });

  it('exports the same stock as a CSV with the date and the names', async () => {
    const reply = await csv(`stock-at-date.csv?${stockQuery('&date=2026-12-31&q=bir')}`);
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="warehouse_stock_at_date_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith('﻿NOME;CODICE;BARCODE;UMC;UMS;RAPPORTO;PUNTO VENDITA;DEPOSITO;DATA;QT UMC;QT UMS;COSTO;VALORE\r\n'));
    assert.deepEqual(linesOf(reply.text).slice(1), [['Birra', 'A-1', '800', 'cs', 'pz', '24', await placeName(), 'Shop', '31-12-2026 23:59:59', '178', '4272', '2,23', '396,94']]);
  });
});

describe('the movements with their lines', () => {
  const period = 'dateFrom=2026-01-01&dateTo=2026-05-01';
  let ids: Seeded;
  beforeEach(async () => {
    ids = await seed();
  });
  const order = (...keys: Array<keyof Seeded>) => keys.map((key) => hex(ids[key]));
  const idsOf = (reply: { body: { data: Array<{ id: string }> } }) => reply.body.data.map((item) => item.id);

  it('lists the movements of the period with all their lines, newest first, in the shape of the detail', async () => {
    const reply = await get(`movements/lines?${period}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(idsOf(reply), order('D2', 'L3', 'S1', 'R5', 'L5', 'L4', 'SIS', 'SB', 'D1', 'L2', 'L1', 'BM'));
    const [first] = reply.body.data;
    assert.equal(first.type, 'D');
    assert.equal(first.documentNumber, '12');
    assert.equal(first.note, 'uno; due');
    assert.equal(first.rule.name, 'Unload to customers');
    assert.deepEqual(first.lines, [{ product: { id: hex(pA), code: 'BIR', name: { it: 'Birra' }, type: 'product', measureLoad: 'cs' }, barcode: null, listId: null, code: null, name: null, quantity: 20, price: 3, tax: null, discount1: 10, discount2: null, discount3: null, discountedPrice: 2.7, value: -20, amount: 54 }]);
    assert.equal(first.totalAmount, 54);
    const d1 = reply.body.data.find((item: { id: string }) => item.id === hex(ids.D1));
    assert.deepEqual(d1.lines.map((line: Document) => [(line['product'] as Document)['code'], line['quantity']]), [['BIR', 5], ['ACQ', 1]]);
    // No price: no amount, and nothing in the total.
    assert.deepEqual([d1.lines.map((line: Document) => line['amount']), d1.totalAmount], [[null, null], 0]);
    // The amounts the costs would give: 2 packs of 24 at 60 of this backend (the quantity has the 24 in: 48 / 24 x 60), 2 packs at 48 of the legacy (no `qtLoad` in the record: 2 x 48).
    const amounts = (key: keyof Seeded) => reply.body.data.find((item: { id: string }) => item.id === hex(ids[key])).lines.map((line: Document) => line['amount']);
    assert.deepEqual([amounts('L3'), amounts('L2'), amounts('L1')], [[120], [96], [20]]);
    assert.deepEqual(reply.body.data.find((item: { id: string }) => item.id === hex(ids.L3)).totalAmount, 120);
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
  });

  it('keeps the filters of the list of the movements, and with a product only the lines of that product', async () => {
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}`)), order('D2', 'L3', 'S1', 'R5', 'L5', 'L4', 'D1', 'L2', 'L1', 'BM'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&placeId=${hex(w.sisterPlace)}`)), order('SIS'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&type=D&origin=sale`)), order('S1'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&origin=manual`)), order('L3'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&supplierId=${hex(w.supplier)}`)), order('L3', 'L5', 'L2', 'L1'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&ruleId=dc&companyId=${hex(w.company)}`)), order('D2', 'S1', 'R5', 'D1'));
    const inventory = new ObjectId();
    await w.db().collection('warehouse').updateOne({ _id: ids.L1 }, { $set: { 'floodCloud.inventory': { id: inventory, block: 1 } } });
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&inventoryId=${hex(inventory)}`)), order('L1'));
    assert.deepEqual(idsOf(await get(`movements/lines?${period}&inventoryId=${hex(new ObjectId())}`)), []);
    assert.deepEqual(failure(await get(`movements/lines?${period}&inventoryId=zz`)), invalid(['inventoryId', 'format']));
    const withB = await get(`movements/lines?${period}&productId=${hex(pB)}`);
    assert.deepEqual(idsOf(withB), order('D1', 'BM'));
    assert.deepEqual(withB.body.data.map((item: { lines: Document[] }) => item.lines.map((line) => [(line['product'] as Document)['code'], line['quantity']])), [[['ACQ', 1]], [['ACQ', 4], ['ACQ', 2]]]);
    assert.deepEqual(idsOf(await get(`movements/lines?dateFrom=2026-02-01&dateTo=2026-02-16T10:00:00Z`)), order('L5', 'L4', 'SIS', 'SB', 'D1'));
  });

  it('is read a page at a time with a cursor', async () => {
    const seen: string[] = [];
    let cursor = '';
    for (let pages = 0; pages < 10; pages += 1) {
      const reply = await get(`movements/lines?${period}&limit=5${cursor}`);
      seen.push(...idsOf(reply));
      if (reply.body.page.next === null) {
        break;
      }
      cursor = `&cursor=${reply.body.page.next as string}`;
    }
    assert.deepEqual(seen, order('D2', 'L3', 'S1', 'R5', 'L5', 'L4', 'SIS', 'SB', 'D1', 'L2', 'L1', 'BM'));
    assert.deepEqual(failure(await get(`movements/lines?${period}&cursor=nonsense`)), invalid(['cursor', 'format']));
    assert.equal((await get(`movements/lines?${period}&limit=101`)).status, 422);
  });

  it('needs a period that runs forward and is at most 366 days, and refuses what it does not know', async () => {
    assert.deepEqual(failure(await get('movements/lines?dateTo=2026-05-01')), invalid(['dateFrom', 'required']));
    assert.deepEqual(failure(await get('movements/lines?dateFrom=2026-01-01')), invalid(['dateTo', 'required']));
    assert.deepEqual(failure(await get('movements/lines?dateFrom=2026-05-01&dateTo=2026-05-01')), invalid(['dateTo', 'incorrect']));
    assert.deepEqual(failure(await get('movements/lines?dateFrom=2026-05-02&dateTo=2026-05-01')), invalid(['dateTo', 'incorrect']));
    assert.equal((await get('movements/lines?dateFrom=2026-01-01&dateTo=2027-01-02')).status, 200);
    assert.deepEqual(failure(await get('movements/lines?dateFrom=2026-01-01&dateTo=2027-01-03')), invalid(['dateTo', 'incorrect']));
    assert.equal((await get(`movements/lines?${period}&type=X`)).status, 422);
    assert.equal((await get(`movements/lines?${period}&nope=1`)).status, 422);
  });

  it('exports a line for each line of each movement as a CSV, with Italian dates and numbers and the names of the points of sale', async () => {
    const reply = await csv(`movements/lines.csv?${period}&placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}&type=D&productId=${hex(pA)}`);
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-disposition')!, /^attachment; filename="warehouse_movements_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.ok(reply.text.startsWith('﻿DATA;ORA;TIPO;CAUSALE;PUNTO VENDITA;DEPOSITO;DOCUMENTO;NOTE;CODICE;NOME;BARCODE;QUANTITÀ;PREZZO;SCONTO 1;SCONTO 2;SCONTO 3;SCONTATO;VALORE;IMPORTO\r\n'));
    const place = await placeName();
    const storage = 'Shop';
    assert.ok(reply.text.includes(`01-04-2026;12:00:00;D;Unload to customers;${place};${storage};DDT 12;"uno; due";BIR;Birra;;20;3,00;10,00;;;2,70;-20;54,00\r\n`));
    assert.deepEqual(linesOf(reply.text).slice(1).map((cells) => [cells[0], cells.at(-2), cells.at(-1)]), [['01-04-2026', '-20', '54,00'], ['20-02-2026', '-3', ''], ['16-02-2026', '-7', ''], ['01-02-2026', '-5', '']]);
  });

  it('writes a note that starts like a formula as text', async () => {
    await w.db().collection('warehouse').updateOne({ _id: ids.D2 }, { $set: { note: '=HYPERLINK("x")' } });
    const reply = await csv(`movements/lines.csv?${period}&type=D&productId=${hex(pA)}`);
    assert.ok(reply.text.includes(`;"'=HYPERLINK(""x"")";`));
  });
});

describe('the XLSX of the stock at a date and of the movements', () => {
  beforeEach(async () => {
    await seed();
  });

  it('hold the same tables as their CSV', async () => {
    const period = 'dateFrom=2026-01-01&dateTo=2026-05-01';
    const atDate = await xlsx(`stock-at-date.xlsx?${stockQuery('&date=2026-12-31&q=bir')}`, 'Giacenze alla data');
    assert.equal(atDate.status, 200);
    assert.match(atDate.headers.get('content-disposition')!, /^attachment; filename="warehouse_stock_at_date_\d{4}-\d{2}-\d{2}\.xlsx"$/);
    assert.deepEqual(atDate.rows[0], ['NOME', 'CODICE', 'BARCODE', 'UMC', 'UMS', 'RAPPORTO', 'PUNTO VENDITA', 'DEPOSITO', 'DATA', 'QT UMC', 'QT UMS', 'COSTO', 'VALORE']);
    assert.deepEqual(atDate.rows.slice(1), [['Birra', 'A-1', '800', 'cs', 'pz', 24, await placeName(), 'Shop', '31-12-2026 23:59:59', 178, 4272, 2.23, 396.94]]);
    const query = `${period}&placeId=${hex(w.place)}&storageId=${hex(w.cashStorage)}&type=D&productId=${hex(pA)}`;
    const lines = await xlsx(`movements/lines.xlsx?${query}`, 'Movimenti');
    assert.equal(lines.status, 200);
    assert.match(lines.headers.get('content-disposition')!, /^attachment; filename="warehouse_movements_\d{4}-\d{2}-\d{2}\.xlsx"$/);
    assert.equal(lines.rows[0]!.length, 19);
    assert.deepEqual(lines.rows[1], ['01-04-2026', '12:00:00', 'D', 'Unload to customers', await placeName(), 'Shop', 'DDT 12', 'uno; due', 'BIR', 'Birra', null, 20, 3, 10, null, null, 2.7, -20, 54]);
    assert.equal(lines.rows.length, linesOf((await csv(`movements/lines.csv?${query}`)).text).length);
  });

  it('refuse a query that is not valid', async () => {
    assert.equal((await csv(`stock-at-date.xlsx?${stockQuery()}`)).status, 422);
    assert.equal((await csv('movements/lines.xlsx?dateFrom=2026-01-01')).status, 422);
  });
});

describe('who reads the reports', () => {
  const paths = (): string[] => [
    `stock?${stockQuery()}`,
    `stock/summary?${stockQuery()}`,
    `stock-at-date?${stockQuery('&date=2026-12-31')}`,
    'movements/lines?dateFrom=2026-01-01&dateTo=2026-05-01',
  ];
  const exportPaths = (extension: 'csv' | 'xlsx'): string[] => [`stock.${extension}?${stockQuery()}`, `stock-at-date.${extension}?${stockQuery('&date=2026-12-31')}`, `movements/lines.${extension}?dateFrom=2026-01-01&dateTo=2026-05-01`];
  const csvPaths = (): string[] => exportPaths('csv');
  const isExport = (path: string): boolean => path.includes('.csv') || path.includes('.xlsx');
  const as = (actor: ObjectId) => async (path: string) => (isExport(path) ? csv(path, actor) : get(path, actor));
  beforeEach(async () => {
    await seed();
  });

  for (const extension of ['csv', 'xlsx'] as const) {
    it(`${extension}: need warehouse:read, are closed to the anonymous, to another group and to a store key, and are not reachable with the id of a movement`, async () => {
      for (const path of [...paths(), ...exportPaths(extension)]) {
        assert.equal((await as(w.reader)(path)).status, 200, path);
        assert.equal((await as(w.writer)(path)).status, 403, path);
        assert.equal((await w.world.office.call('GET', `${root()}/${path}`, undefined)).status, 401, path);
        assert.equal((await as(w.world.office.cluster.dealerB)(path)).status, 404, path);
        assert.equal((await as(w.world.group(1).sa)(path)).status, 404, path);
        const key = await w.world.activate(w.place);
        assert.equal((await w.world.asStore(key.key, 'GET', `${root()}/${path}`)).status, 403, path);
      }
    });
  }

  it('are open to the platform, a dealer, the administrators of the group, of the company and of the point of sale', async () => {
    for (const actor of [w.world.office.cluster.psa, w.world.office.cluster.dealerA, sa(), w.world.group(0).ca, w.world.group(0).pa]) {
      for (const path of paths()) {
        assert.equal((await as(actor)(path)).status, 200, `${path} ${hex(actor)}`);
      }
    }
  });

  it('keep the perimeter of the caller: the stock of a point of sale outside it is not found, and the movements are only those inside it', async () => {
    for (const actor of [w.caOther, w.paOther]) {
      assert.deepEqual(failure(await get(`stock?${stockQuery()}`, actor)), invalid(['placeId', 'incorrect']));
      assert.deepEqual(failure(await get(`stock/summary?${stockQuery()}`, actor)), invalid(['placeId', 'incorrect']));
      assert.deepEqual(failure(await get(`stock-at-date?${stockQuery('&date=2026-12-31')}`, actor)), invalid(['placeId', 'incorrect']));
      assert.deepEqual((await get('movements/lines?dateFrom=2026-01-01&dateTo=2026-05-01', actor)).body.data, []);
    }
    // A place administrator reads his own point of sale and not a sister one of the same company; a company administrator reads both.
    const pa = w.world.group(0).pa;
    assert.equal((await get(`stock?placeId=${hex(w.sisterPlace)}&storageId=${hex(w.sisterStorage)}`, pa)).status, 422);
    assert.equal((await get(`stock?placeId=${hex(w.sisterPlace)}&storageId=${hex(w.sisterStorage)}`, w.world.group(0).ca)).status, 200);
    const lines = (actor: ObjectId) => get('movements/lines?dateFrom=2026-01-01&dateTo=2026-05-01', actor).then((reply) => reply.body.data.length as number);
    assert.deepEqual([await lines(pa), await lines(w.world.group(0).ca), await lines(sa())], [11, 12, 12]);
    assert.deepEqual((await get(`movements/lines?dateFrom=2026-01-01&dateTo=2026-05-01&placeId=${hex(w.sisterPlace)}`, pa)).body.data, []);
  });

  for (const extension of ['csv', 'xlsx'] as const) {
    it(`${extension}: are refused with 403 FEATURE_DISABLED whatever the role when the group has not the module`, async () => {
      await w.ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.warehouse': false } });
      for (const path of [...paths(), ...exportPaths(extension)]) {
        for (const actor of [w.world.office.cluster.psa, sa()]) {
          const reply = await as(actor)(path);
          assert.equal(reply.status, 403, path);
          assert.equal((isExport(path) ? JSON.parse((reply as { text: string }).text) : (reply as { body: unknown }).body).error.code, 'FEATURE_DISABLED', path);
        }
      }
    });
  }

  it('give the CSV and XLSX exports, which share it, the rate limit of the exports of the documents, per user', async () => {
    const path = csvPaths()[0]!;
    for (let attempt = 0; attempt < EXPORTS_PER_MINUTE; attempt += 1) {
      assert.equal((await csv(path, w.world.group(0).pa)).status, 200);
    }
    assert.equal((await csv(path, w.world.group(0).pa)).status, 429);
    assert.equal((await csv(exportPaths('xlsx')[0]!, w.world.group(0).pa)).status, 429);
    assert.equal((await get(`stock?${stockQuery()}`, w.world.group(0).pa)).status, 200);
  });
});
