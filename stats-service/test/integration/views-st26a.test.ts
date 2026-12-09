import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { HttpError } from '../../src/http/errors.ts';
import { prepareView } from '../../src/views/execute.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import { shownProducts } from '../../src/views/products-places.ts';
import { PRICE_TREND_VIEW } from '../../src/views/product-price-trend.ts';
import type { PriceTrendResult } from '../../src/views/product-price-trend.ts';
import type { ProductsByPlaceResult } from '../../src/views/products-places.ts';
import type { ViewDefinition } from '../../src/views/registry-types.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats, run as runQuery } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { line, sale } from '../helpers/stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const GROUP = '26'.repeat(12);
const P1 = 'c4'.repeat(12);
const P2 = 'c5'.repeat(12);
const P3 = 'c6'.repeat(12); // no sales
const PIZZA = 'e1'.repeat(12);
const BEER = 'e2'.repeat(12);
const WATER = 'e3'.repeat(12);
const QUOTED = 'e9'.repeat(12);
const FOOD = 'f1'.repeat(12);
const DRINKS = 'f3'.repeat(12);

// the exactness: twenty best sellers with a big cell in place 1 and a tiny one in place 2, among eleven hundred other products that sell more in a cell
const P4 = 'c7'.repeat(12);
const BEST = Array.from({ length: 20 }, (_, index) => `d${(index + 1).toString(16).padStart(2, '0')}`.repeat(1).padEnd(24, 'd'));
const OTHERS_IDS = Array.from({ length: 1100 }, (_, index) => `a${(index + 1).toString(16).padStart(23, '0')}`);
// the stores beyond the fifty columns: fifty-five stores sell one product, the nth for n
const MANY_PLACES = Array.from({ length: 55 }, (_, index) => `b${(index + 1).toString(16).padStart(23, '0')}`);
const WIDE = 'c0'.repeat(12);

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

/** A sale of one line of one product (the price is the amount taxed and the total the same). */
const one = (place: string, date: string, id: string | undefined, code: string, qt: number, amount: number, categories?: string[]): Document => sale({ placeId: oid(place), date, total: amount, cash: amount, products: [line({ ...(id === undefined ? {} : { id }), code, qt, taxed: amount, tax: 10, ...(categories === undefined ? {} : { categories }) })] });

before(async () => {
  fixture = await openFixtureClient();
  await fixture.db(`${prefix}development_common`).collection('groups').insertOne({ _id: oid(GROUP), name: 'T', settings: { stats: { openingTime: null } } });
  const group = fixture.db(`${prefix}development_${GROUP}`);
  await group.collection('places').insertMany([P1, P2, P3, P4, ...MANY_PLACES].map((id, index) => ({ _id: oid(id), name: ['Uno', 'Due', 'Tre', 'Quattro'][index] ?? `M${String(index)}`, timezone: 'Europe/Rome', general: { operatingTime: null }, trash: false })));
  await group.collection('sales').insertMany([
    // November 2026: the pizza sells 4 for 40 in place 1 on the 2nd, 6 for 90 in place 1 and 2 for 20 in place 2 on the 3rd (so 12 pieces, 150 in all)
    one(P1, '2026-11-02T10:00:00Z', PIZZA, 'PIZ', 4, 40, [FOOD]),
    one(P1, '2026-11-03T10:00:00Z', PIZZA, 'PIZ', 6, 90, [FOOD]),
    one(P2, '2026-11-03T11:00:00Z', PIZZA, 'PIZ', 2, 20, [FOOD]),
    // the beer sells in place 2 only, evening of the 2nd (20:00 Rome)
    one(P2, '2026-11-02T19:00:00Z', BEER, 'BIR', 5, 25, [DRINKS]),
    // the water: one piece for 3 on the 3rd, at 03:00 Rome (night slot)
    one(P1, '2026-11-03T02:00:00Z', WATER, 'ACQ', 1, 3, [DRINKS]),
    // a line with no quantity: its amount has no line to be put on, and is not a product
    one(P2, '2026-11-02T08:00:00Z', WATER, 'ACQ', 0, 7, [DRINKS]),
    // a non-fiscal sale (a quote): only the context of the reserved mode reads it
    sale({ placeId: oid(P1), date: '2026-11-04T10:00:00Z', total: 1, cash: 1, products: [line({ id: QUOTED, code: 'QUO', qt: 1, taxed: 1, tax: 10, categories: [FOOD] })], extra: { sType: true } }),
    // a free-text line is left out of the products
    one(P1, '2026-11-02T12:00:00Z', undefined, 'FREE', 1, 500),
    // outside the period
    one(P1, '2026-12-05T10:00:00Z', PIZZA, 'PIZ', 1, 10, [FOOD]),
    // January 2027: fifty-five stores sell the same product, the nth for n
    ...MANY_PLACES.map((place, index) => one(place, '2027-01-12T10:00:00Z', WIDE, 'WID', 1, index + 1, [FOOD])),
  ]);
  // 7 to 13 December 2026: in place 1 the best sellers sell ten pieces for 100 each on the 8th, and eleven hundred other products one piece for 5 (the product of the
  // smallest cell of each best seller is the 10th, 1 piece for 0.01, in place 4); the cells of the others are all larger than the ones of the best sellers in place 4
  const lines = (ids: readonly string[], qt: number, amount: number): Document[] => ids.map((id, index) => line({ id, code: `L${String(index)}`, qt, taxed: amount, tax: 10, categories: [FOOD] }));
  const wide = (place: string, date: string, products: Document[], total: number): Document => sale({ placeId: oid(place), date, total, cash: total, products });
  await group.collection('sales').insertMany([
    wide(P1, '2026-12-08T10:00:00Z', lines(BEST, 10, 100), 2000),
    ...Array.from({ length: 11 }, (_, chunk) => wide(P1, '2026-12-08T11:00:00Z', lines(OTHERS_IDS.slice(chunk * 100, chunk * 100 + 100), 1, 5), 500)),
    wide(P4, '2026-12-10T11:00:00Z', lines(BEST, 1, 0.01), 0.2),
    ...Array.from({ length: 11 }, (_, chunk) => wide(P4, '2026-12-11T11:00:00Z', lines(OTHERS_IDS.slice(chunk * 100, chunk * 100 + 100), 1, 5), 500)),
  ]);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: GROUP, places: 'all' });

/** Runs a view over November 2026. */
async function run(body: Record<string, unknown>, scope = ctx): Promise<ViewResponse> {
  const prepared = await prepareView({ databases: stats.databases, context: scope, request: parseViewRequest({ from: '2026-11-01', to: '2026-11-30', ...body }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse('2026-12-09T10:00:00Z') });
  return prepared.run();
}

test('productsByPlace: the products by what they sold, the stores by what they sold of them, the share of the product made in each store, null where it did not sell; free-text lines are left out', async () => {
  const answer = await run({ view: 'productsByPlace' });
  const result = answer.result as ProductsByPlaceResult;
  assert.deepEqual([result.measure, result.limit, result.truncatedPlaces], ['lineRevenue', 20, false]);
  assert.deepEqual(result.products.map((row) => [row.key['product'], row.key['productCode'], row.revenue, row.quantity]), [[PIZZA, 'PIZ', 150, 12], [BEER, 'BIR', 25, 5], [WATER, 'ACQ', 3, 1]]);
  assert.deepEqual(result.places.map((place) => [place.key['place'], place.key['placeLabel'], place.revenue, place.quantity]), [[P1, 'Uno', 133, 11], [P2, 'Due', 45, 7]]);
  assert.deepEqual(result.products[0]?.cells, [{ revenue: 130, quantity: 10, share: 130 / 150 }, { revenue: 20, quantity: 2, share: 20 / 150 }]);
  assert.deepEqual(result.products[1]?.cells, [null, { revenue: 25, quantity: 5, share: 1 }]);
  assert.deepEqual(result.products[2]?.cells, [{ revenue: 3, quantity: 1, share: 1 }, null]);
  assert.equal(answer.tables, undefined);
  assert.equal((await run({ view: 'productsByPlace', places: [P2] })).result !== null, true);
  const onlyTwo = (await run({ view: 'productsByPlace', places: [P2] })).result as ProductsByPlaceResult;
  assert.deepEqual(onlyTwo.places.map((place) => place.key['place']), [P2]);
  assert.deepEqual(onlyTwo.products.map((row) => row.key['product']), [BEER, PIZZA, WATER]);
  assert.equal((await run({ view: 'productsByPlace', places: [P3] })).result, null);
  assert.equal((await run({ view: 'productsByPlace', from: '2026-03-01', to: '2026-03-31' })).result, null);
});

test('productPriceTrend: the price of each period is its revenue over its quantity, none where nothing was sold, at the grain asked for', async () => {
  const day = (await run({ view: 'productPriceTrend' })).result as PriceTrendResult;
  assert.deepEqual([day.grain, day.limit, day.times, day.cut], ['day', 20, ['2026-11-02', '2026-11-03'], false]);
  assert.deepEqual(day.lines.map((row) => row.key['product']), [PIZZA, BEER, WATER]);
  const [pizza, beer, water] = day.lines;
  // the 2nd: 40 over 4; the 3rd: 110 over 8
  assert.deepEqual([pizza?.revenue, pizza?.quantity, pizza?.averagePrice, pizza?.prices, pizza?.quantities, pizza?.first, pizza?.last], [150, 12, 12.5, [10, 13.75], [4, 8], 10, 13.75]);
  assert.equal(pizza?.change, 0.375);
  assert.deepEqual([beer?.prices, beer?.quantities, beer?.change], [[5, null], [5, 0], null]);
  assert.deepEqual([water?.averagePrice, water?.prices, water?.quantities, water?.change], [3, [null, 3], [0, 1], null]);
  const month = (await run({ view: 'productPriceTrend', params: { grain: 'month' } })).result as PriceTrendResult;
  assert.deepEqual([month.times, month.lines[0]?.prices], [['2026-11'], [12.5]]);
  const week = (await run({ view: 'productPriceTrend', params: { grain: 'week' } })).result as PriceTrendResult;
  assert.deepEqual([week.times, week.lines[0]?.prices], [['2026-11-02'], [12.5]]);
  assert.equal((await run({ view: 'productPriceTrend', places: [P3] })).result, null);
});

test('productsByPlace and productPriceTrend: a non-fiscal sale is read only with the context of the reserved mode', async () => {
  const reserved = context({ groupId: GROUP, places: 'all', um: true });
  const productsOf = (answer: ViewResponse): unknown[] => (answer.result as ProductsByPlaceResult).products.map((row) => row.key['product']);
  assert.ok(!productsOf(await run({ view: 'productsByPlace' })).includes(QUOTED));
  assert.ok(productsOf(await run({ view: 'productsByPlace' }, reserved)).includes(QUOTED));
  const linesOf = (answer: ViewResponse): unknown[] => (answer.result as PriceTrendResult).lines.map((one) => one.key['product']);
  assert.ok(!linesOf(await run({ view: 'productPriceTrend' })).includes(QUOTED));
  assert.ok(linesOf(await run({ view: 'productPriceTrend' }, reserved)).includes(QUOTED));
});

test('productsByPlace and productPriceTrend: a body with a filter, a query, a reference, tables or products is refused with 422, and so is a key that starts with $', () => {
  const bodies: Array<Record<string, unknown>> = [{ filters: {} }, { filters: { products: [PIZZA] } }, { filters: { $where: '1' } }, { queries: [] }, { reference: 'previous' }, { tables: true }, { products: [PIZZA] }, { $gt: 1 }, { $where: 'x' }];
  for (const view of ['productsByPlace', 'productPriceTrend']) {
    for (const body of bodies) {
      assert.throws(() => parseViewRequest({ view, from: '2026-11-01', to: '2026-11-30', ...body }), (error: unknown) => error instanceof HttpError && error.status === 422, `${view} ${JSON.stringify(body)}`);
    }
  }
});

test('category by time slot: the query of the two dimensions and the two line measures is accepted and reads the revenue and the quantity of each cell', async () => {
  const answer = await runQuery(stats.databases, { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'q', measures: ['lineRevenue', 'quantity'], dimensions: ['rootCategory', 'timeSlot'], sort: { measure: 'lineRevenue', direction: 'desc' } }] }, ctx, 60_000, undefined, () => Date.parse('2026-12-09T10:00:00Z'));
  const cells = (answer.results['q']?.rows ?? []).map((row) => [row['rootCategory'], row['timeSlot'], row['lineRevenue'], row['quantity']]);
  assert.deepEqual(cells, [
    [null, '12:00-18:00', 500, 1],
    [FOOD, '06:00-12:00', 130, 10],
    [DRINKS, '18:00-24:00', 25, 5],
    [FOOD, '12:00-18:00', 20, 2],
    [null, '06:00-12:00', 7, 0],
    [DRINKS, '00:00-06:00', 3, 1],
    // the line with no quantity: its amount went to the unallocated product and the line itself stays at 0
    [DRINKS, '06:00-12:00', 0, 0],
  ]);
  assert.deepEqual(answer.results['q']?.totals, { lineRevenue: 685, quantity: 19 });
  assert.equal(answer.results['q']?.truncated, false);
});

test('productsByPlace: exact whatever the rest of the catalog sells: eleven hundred other products with larger cells take nothing from the cells of the twenty shown', async () => {
  const result = (await run({ view: 'productsByPlace', from: '2026-12-07', to: '2026-12-13' })).result as ProductsByPlaceResult;
  assert.deepEqual(result.products.map((row) => row.key['product']), BEST);
  assert.deepEqual(result.places.map((place) => [place.key['place'], place.revenue, place.quantity]), [[P1, 2000, 200], [P4, 0.2, 20]]);
  for (const row of result.products) {
    assert.deepEqual([row.revenue, row.quantity], [100.01, 11]);
    assert.deepEqual(row.cells, [{ revenue: 100, quantity: 10, share: 100 / 100.01 }, { revenue: 0.01, quantity: 1, share: 0.01 / 100.01 }]);
  }
  assert.equal(result.truncatedPlaces, false);
});

test('productsByPlace: more than fifty stores sell the products: the largest fifty are the columns, with their exact cells, and the matrix says it is cut', async () => {
  const result = (await run({ view: 'productsByPlace', from: '2027-01-01', to: '2027-01-31' })).result as ProductsByPlaceResult;
  assert.equal(result.truncatedPlaces, true);
  assert.deepEqual(result.places.map((place) => place.revenue), Array.from({ length: 50 }, (_, index) => 55 - index));
  assert.deepEqual(result.products[0]?.cells.map((cell) => cell?.revenue), Array.from({ length: 50 }, (_, index) => 55 - index));
  assert.equal(result.products[0]?.cells[0]?.share, 55 / 1540);
});

test('productPriceTrend: exact whatever the rest of the catalog sells: the twenty shown keep their small days among eleven hundred other products', async () => {
  const result = (await run({ view: 'productPriceTrend', from: '2026-12-07', to: '2026-12-13' })).result as PriceTrendResult;
  assert.deepEqual(result.times, ['2026-12-08', '2026-12-10']);
  assert.deepEqual(result.lines.map((row) => row.key['product']), BEST);
  for (const row of result.lines) {
    assert.deepEqual([row.prices, row.quantities, row.averagePrice, row.change], [[10, 0.01], [10, 1], 9.09, (0.01 - 10) / 10]);
  }
  assert.equal(result.cut, false);
});

/** A view of the registry changed for a test, asked for over December 2026. */
async function runChanged(view: ViewDefinition, onProgress?: (progress: { done: number; total: number }) => void): Promise<ViewResponse> {
  const prepared = await prepareView({ databases: stats.databases, context: ctx, request: parseViewRequest({ view: view.id, from: '2026-12-07', to: '2026-12-13' }, [view]), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse('2026-12-14T10:00:00Z') });
  return prepared.run(onProgress);
}
const SERIES_QUERY = { id: 'series', measures: ['lineRevenue', 'quantity'], dimensions: ['day', 'product'], sort: { measure: 'lineRevenue', direction: 'desc' } };
const changed = (followUp: Record<string, unknown>): ViewDefinition => ({ ...PRICE_TREND_VIEW, followUps: [followUp as never] });

test('a dependent read without a narrowing reads the whole perimeter, and the progress of all the reads goes from 0 to the end', async () => {
  const calls: Array<{ done: number; total: number }> = [];
  const answer = await runChanged(changed({ queries: () => [{ ...SERIES_QUERY, limit: 5000 }] }), (progress) => calls.push({ ...progress }));
  assert.equal((answer.result as PriceTrendResult).lines.length, 20);
  // with no limit of its own a query keeps the one of any query, a thousand rows, which the twenty products fit
  const narrowed = await runChanged(changed({ products: (read: Record<string, never>) => shownProducts(read), queries: () => [SERIES_QUERY] }));
  assert.equal((narrowed.result as PriceTrendResult).times.length, 2);
  assert.ok(calls.length > 2);
  assert.ok(calls.every((call, position) => call.done <= call.total && (position === 0 || call.done >= (calls[position - 1] as { done: number }).done)));
  assert.deepEqual(calls.at(-1), { done: (calls.at(-1) as { total: number }).total, total: (calls.at(-1) as { total: number }).total });
});

test('a view that fixes no filter has its dependent reads validated all the same', async () => {
  const answer = await runChanged({ ...changed({ products: (read: Record<string, never>) => shownProducts(read), queries: () => [SERIES_QUERY] }), filters: { allowed: [] } });
  assert.equal((answer.result as PriceTrendResult).lines.length, 20);
});

test('a dependent read that comes back cut is a refusal, never a cell missing', async () => {
  await assert.rejects(runChanged(changed({ queries: () => [{ ...SERIES_QUERY, limit: 5 }] })), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY');
});

test('a dependent read that is not sound is a defect of the view, not an error of the client', async () => {
  const defect = (error: unknown): boolean => error instanceof Error && !(error instanceof HttpError);
  await assert.rejects(runChanged(changed({ queries: () => [{ ...SERIES_QUERY, measures: ['nope'] }] })), defect);
  for (const limit of [0, 1.5, 20_001, '5']) {
    await assert.rejects(runChanged(changed({ queries: () => [{ ...SERIES_QUERY, limit }] })), defect, String(limit));
  }
  for (const products of [['PIZ'], ['code:ok', 'x'], [5], Array.from({ length: 201 }, (_, index) => `a${index.toString(16).padStart(23, '0')}`)]) {
    await assert.rejects(runChanged(changed({ products: () => products, queries: () => [SERIES_QUERY] })), defect, JSON.stringify(products));
  }
});
