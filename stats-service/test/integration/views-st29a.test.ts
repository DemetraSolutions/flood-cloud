import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { StatsDatabases, ReadOnlyCollection } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { ProcessBudget, chargeKey, createBudget, releaseBudget } from '../../src/semantic/merge.ts';
import type { Progress } from '../../src/semantic/execute.ts';
import type { CategoryAttachResult } from '../../src/views/category-attach.ts';
import { prepareView } from '../../src/views/execute.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import type { ProductPairsResult } from '../../src/views/product-pairs.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { StoppedProductsResult } from '../../src/views/stopped-products.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats, run as runQuery } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { line, sale } from '../helpers/stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const GROUP = '29'.repeat(12);
const OTHER_GROUP = '2a'.repeat(12);
// the places: the main one has two stores (the first starts its accounting day at 04:00), the others hold one dataset each
const P1 = 'a1'.repeat(12);
const P2 = 'a2'.repeat(12);
const P3 = 'a3'.repeat(12);
const P4 = 'a4'.repeat(12);
const P5 = 'a5'.repeat(12);
const P6 = 'a6'.repeat(12);
const P7 = 'a7'.repeat(12);
const P8 = 'a8'.repeat(12);
const P9 = 'a9'.repeat(12);
const QA = 'b8'.repeat(12);
// the products of the main dataset
const PIZZA = 'e1'.repeat(12);
const BEER = 'e2'.repeat(12);
const COLA = 'e3'.repeat(12);
const DESSERT = 'e4'.repeat(12);
const NOCAT = 'e5'.repeat(12);
const PC = 'e6'.repeat(12);
const PJ = 'e7'.repeat(12);
// the products of the period before
const PA = 'b1'.repeat(12);
const PB = 'b2'.repeat(12);
const PF = 'b3'.repeat(12);
const PH = 'b4'.repeat(12);
const PD = 'b5'.repeat(12);
const PG = 'b6'.repeat(12);
const PL = 'b7'.repeat(12);
// the categories (the last one is not in the catalog any more)
const FOOD = 'f1'.repeat(12);
const DRINKS = 'f3'.repeat(12);
const SWEET = 'f4'.repeat(12);
const GONE = 'f9'.repeat(12);
const OPERATOR = 'd1'.repeat(12);
const CUSTOMER = '81'.repeat(12);
/** The id of the nth product of a family of products (hex, fixed width: the order of the ids is the order of n). */
const numbered = (family: string, n: number): string => `${family}${n.toString(16).padStart(22, '0')}`;

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

/** A line of a product, with its category and a name in Italian (the price is the taxed price, with no tax). */
const product = (id: string, code: string, name: string, qt: number, price: number, categories?: string[]): Document => line({ id, code, name: { it: name }, qt, taxed: price, tax: 0, ...(categories === undefined ? {} : { categories }) });
const pizza = (qt = 1): Document => product(PIZZA, 'PIZ', 'Pizza', qt, 10, [FOOD]);
const beer = (qt = 1): Document => product(BEER, 'BIR', 'Birra', qt, 4, [DRINKS]);
const cola = (): Document => product(COLA, 'COL', 'Cola', 1, 3, [DRINKS]);
const dessert = (qt = 1): Document => product(DESSERT, 'DOL', 'Dolce', qt, 5, [SWEET]);
const nocat = (): Document => product(NOCAT, 'NOC', 'Senza categoria', 1, 2);
const tip = (): Document => line({ code: '000-tip', qt: 1, taxed: 1, tax: 0 });
/** The cover charge the point of sale adds to a sale: a special line (its code starts with `000-`), never an item of a basket. */
const cover = (): Document => line({ code: '000-seats', name: { it: 'Coperto' }, qt: 2, taxed: 2, tax: 0 });
/** A product of the catalog with a special code (the service). */
const SERVICE = 'e9'.repeat(12);
const service = (): Document => product(SERVICE, '000-service', 'Servizio', 1, 3, [FOOD]);

/** A sale of the given lines; the total is the sum of the lines. */
function sold(place: string, date: string, products: Document[], extra: Document = {}): Document {
  const total = products.reduce((sum, one) => sum + (one['qt'] as number) * ((one['price'] as Document)['taxed'] as number), 0);
  return sale({ placeId: oid(place), date, total, cash: total, products, extra });
}
const many = (count: number, make: (index: number) => Document): Document[] => Array.from({ length: count }, (_, index) => make(index));
/** A split bill: two parts of half the bill each, paid first, and the parent with the real lines, written after the last part. */
function splitBill(place: string, day: string, table: string, products: Document[]): Document[] {
  const bill = products.reduce((sum, one) => sum + (one['qt'] as number) * ((one['price'] as Document)['taxed'] as number), 0);
  const seat = { table: { originalTable: { id: table }, startDate: `S-${table}` } };
  const part = (minute: string): Document => sale({ placeId: oid(place), date: `${day}T12:${minute}:00Z`, total: bill / 2, cash: bill / 2, products: [line({ code: '000-fullMeal', qt: 1, taxed: bill / 2 })], extra: seat });
  return [part('00'), part('05'), sale({ placeId: oid(place), date: `${day}T12:10:00Z`, total: bill, receiptType: 'partitioned', products, extra: seat })];
}

before(async () => {
  fixture = await openFixtureClient();
  const common = fixture.db(`${prefix}development_common`);
  await common.collection('groups').insertMany([
    { _id: oid(GROUP), name: 'T', settings: { stats: { openingTime: null } } },
    { _id: oid(OTHER_GROUP), name: 'U', settings: { stats: { openingTime: null } } },
  ]);
  const group = fixture.db(`${prefix}development_${GROUP}`);
  await group.collection('places').insertMany(
    [
      [P1, 'Uno', '04:00'],
      [P2, 'Due', null],
      [P3, 'Tre', null],
      [P4, 'Quattro', null],
      [P5, 'Cinque', null],
      [P6, 'Sei', null],
      [P7, 'Sette', null],
      [P8, 'Otto', null],
      [P9, 'Nove', null],
    ].map(([id, name, start]) => ({ _id: oid(id as string), name, timezone: 'Europe/Rome', general: { operatingTime: start }, trash: false })),
  );
  await group.collection('products_categories').insertMany([
    { _id: oid(FOOD), name: { it: 'Cibo' } },
    { _id: oid(DRINKS), name: { it: 'Bevande' } },
    { _id: oid(SWEET), name: 'Dolci' },
  ]);
  const customer = { customer: { _id: oid(CUSTOMER), name: 'Mario', surname: 'Rossi' }, device: { settings: { id: 'dev1', name: 'Cassa 1' } } };
  await group.collection('sales').insertMany([
    // --- the chosen period, 10 to 16 November 2026, stores one and two: thirty sales with a product (the accounting day of the first store starts at 04:00)
    ...many(6, (i) => sold(P2, `2026-11-1${String(i % 3)}T12:00:00Z`, [pizza(), beer(), cover(), service()], i === 0 ? { ...customer, userId: oid(OPERATOR) } : {})), // pizza and beer, with the cover charge and the service: special lines
    sold(P2, '2026-11-12T19:00:00Z', [cover()]), // the cover charge alone: no sale of a product
    ...many(3, (i) => sold(P2, `2026-11-1${String(i)}T13:00:00Z`, [pizza(), cola()])), // pizza and cola
    ...many(2, (i) => sold(P1, `2026-11-1${String(i + 1)}T12:00:00Z`, [pizza(), beer(), dessert()])), // pizza, beer and dessert
    ...many(4, (i) => sold(P1, `2026-11-1${String(i + 1)}T14:00:00Z`, [beer(), tip()])), // beer alone, and a tip
    sold(P1, '2026-11-15T14:00:00Z', [beer(), pizza(0)]), // beer alone: the pizza has no quantity
    sold(P2, '2026-11-16T12:00:00Z', [pizza(1), pizza(2)]), // a product repeated in a sale
    ...many(2, (i) => sold(P2, `2026-11-1${String(i + 4)}T12:00:00Z`, [pizza()])),
    ...many(5, (i) => sold(P2, `2026-11-1${String(i + 1)}T15:00:00Z`, [dessert(), nocat()])), // dessert and a product with no category
    sold(P2, '2026-11-14T16:00:00Z', [beer(), cola()]), // two products of the same category
    sold(P2, '2026-11-15T16:00:00Z', [pizza(), dessert()]),
    ...splitBill(P2, '2026-11-13', 't1', [product(PIZZA, 'PIZ', 'Pizza', 2, 10, [FOOD]), product(DESSERT, 'DOL', 'Dolce', 2, 5, [SWEET])]), // two sales with pizza and dessert
    sold(P2, '2026-11-12T16:00:00Z', [product(PC, 'PCC', 'Gamma', 1, 6, [GONE])]), // a category that is not in the catalog
    sold(P1, '2026-11-10T03:30:00Z', [product(PJ, 'PJJ', 'Iota', 1, 4, [SWEET])]), // 04:30 in the first store: the first accounting day of the period
    // left out: canceled, free text only, and the sale of a store that is not asked for
    sold(P2, '2026-11-11T17:00:00Z', [pizza(), beer()], { fiscalState: 'canceled' }),
    sold(P2, '2026-11-11T18:00:00Z', [line({ code: 'FREE', qt: 1, taxed: 5, tax: 0 })]),
    // --- the period before, 3 to 9 November
    sold(P1, '2026-11-04T12:00:00Z', [product(PA, 'PA', 'Alfa', 2, 5)]),
    sold(P2, '2026-11-08T12:00:00Z', [product(PA, 'PA', 'Alfa', 1, 5), product(PL, 'PL', 'Lambda', 0, 5)]), // a line with no quantity is no sale of the product
    sold(P2, '2026-11-05T12:00:00Z', [product(PB, 'PB', 'Beta', 1, 10), product(PB, 'PB', 'Beta', 3, 10)]), // a product repeated in a sale
    ...splitBill(P2, '2026-11-06', 't2', [product(PF, 'PF', 'Foxtrot', 4, 10)]),
    sold(P1, '2026-11-10T02:30:00Z', [product(PH, 'PH', 'Eta', 1, 7)]), // 03:30 in the first store: still the accounting day of the 9th
    sold(P1, '2026-11-03T02:30:00Z', [product(PG, 'PG', 'Gamma G', 1, 9)]), // the accounting day of the 2nd: not in the period before
    sold(P2, '2026-11-06T16:00:00Z', [product(PC, 'PCC', 'Gamma', 1, 6, [GONE])]), // sells again in the chosen period
    sold(P2, '2026-11-07T12:00:00Z', [product(PJ, 'PJJ', 'Iota', 1, 4, [SWEET])]), // sells again in the chosen period
    sold(P2, '2026-11-07T13:00:00Z', [product(PD, 'PD', 'Delta', 1, 5)], { fiscalState: 'canceled' }),
    sold(P2, '2026-11-07T14:00:00Z', [line({ code: 'FREE', qt: 1, taxed: 5, tax: 0 })]),
    sold(P2, '2026-11-05T13:00:00Z', [service(), cover()]), // special lines of the period before: never a stopped product
    // --- the third store: five sales of pizza and beer in the chosen period, one of pizza in the period before
    ...many(5, () => sold(P3, '2026-11-11T12:00:00Z', [pizza(), beer()])),
    sold(P3, '2026-11-04T12:00:00Z', [pizza()]),
    // --- the eighth store: eight categories in five sales together (56 ordered pairs, fewer than 30 categories)
    ...many(5, () => sold(P8, '2026-11-12T12:00:00Z', Array.from({ length: 8 }, (_, k) => product(numbered('c4', k + 1), `M${String(k + 1)}`, `Gruppo ${String(k + 1)}`, 1, 1, [numbered('d2', k + 1)])))),
    // --- the ninth store: non-fiscal sales (quotes), read only by the context of the reserved mode: one in the period before, a pair in the chosen one
    sold(P9, '2026-11-05T12:00:00Z', [product(QA, 'QA', 'Quote A', 1, 3)], { sType: true }),
    sold(P9, '2026-11-12T12:00:00Z', [pizza(), beer()], { sType: true }),
    // --- the seventh store: five sales of one product
    ...many(5, () => sold(P7, '2026-11-11T12:00:00Z', [pizza()])),
    // --- the fourth store: 205 products sold only in the period before, the nth for n
    ...many(205, (i) => sold(P4, '2026-11-05T12:00:00Z', [product(numbered('c1', i + 1), `W${String(i + 1)}`, `Prodotto ${String(i + 1)}`, 1, i + 1)])),
    // --- the fifth store: a ring of 205 products, each sold with the next in five sales
    ...Array.from({ length: 204 }, (_, k) => many(5, () => sold(P5, '2026-11-12T12:00:00Z', [product(numbered('c2', k + 1), `R${String(k + 1)}`, `Anello ${String(k + 1)}`, 1, 1), product(numbered('c2', k + 2), `R${String(k + 2)}`, `Anello ${String(k + 2)}`, 1, 1)]))).flat(),
    // --- the sixth store: eight categories in five sales together, twenty-three more in one sale each
    ...many(5, () => sold(P6, '2026-11-12T12:00:00Z', Array.from({ length: 8 }, (_, k) => product(numbered('c3', k + 1), `K${String(k + 1)}`, `Categoria ${String(k + 1)}`, 1, 1, [numbered('d1', k + 1)])))),
    ...Array.from({ length: 23 }, (_, k) => sold(P6, '2026-11-13T12:00:00Z', [product(numbered('c3', k + 9), `K${String(k + 9)}`, `Categoria ${String(k + 9)}`, 1, 1, [numbered('d1', k + 9)])])),
  ]);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: GROUP, places: 'all' });
const NOW = Date.parse('2026-12-09T10:00:00Z');
/** The two stores of the main dataset. */
const MAIN = [P1, P2];

interface Options {
  readonly ctx?: ReturnType<typeof context>;
  readonly databases?: StatsDatabases;
  readonly sliceDays?: number;
  readonly maxGroups?: number;
  readonly pool?: ProcessBudget;
  readonly signal?: AbortSignal;
  readonly progress?: Progress[];
}

/** Runs a view over 10 to 16 November 2026 in the stores of the main dataset. */
async function run(view: string, body: Record<string, unknown> = {}, options: Options = {}): Promise<ViewResponse> {
  // `places: null` asks for no `places` at all: the stores the token reaches
  const { places, ...rest } = body;
  const prepared = await prepareView({
    databases: options.databases ?? stats.databases,
    context: options.ctx ?? ctx,
    request: parseViewRequest({ view, from: '2026-11-10', to: '2026-11-16', ...(places === null ? {} : { places: places ?? MAIN }), ...rest }),
    maxTimeMs: 60_000,
    signal: options.signal ?? new AbortController().signal,
    now: () => NOW,
    ...(options.sliceDays === undefined ? {} : { sliceDays: options.sliceDays }),
    ...(options.maxGroups === undefined ? {} : { maxGroups: options.maxGroups }),
    ...(options.pool === undefined ? {} : { pool: options.pool }),
  });
  return prepared.run(options.progress === undefined ? undefined : (progress) => options.progress?.push(progress));
}

const STOPPED = {
  previousDays: { from: '2026-11-03', to: '2026-11-09' },
  products: [
    { key: { product: PB, productCode: 'PB', productName: 'Beta' }, previousRevenue: 40, previousQuantity: 4, previousSales: 1, lastSoldDay: '2026-11-05' },
    { key: { product: PF, productCode: 'PF', productName: 'Foxtrot' }, previousRevenue: 40, previousQuantity: 4, previousSales: 2, lastSoldDay: '2026-11-06' },
    { key: { product: PA, productCode: 'PA', productName: 'Alfa' }, previousRevenue: 15, previousQuantity: 3, previousSales: 2, lastSoldDay: '2026-11-08' },
    { key: { product: PH, productCode: 'PH', productName: 'Eta' }, previousRevenue: 7, previousQuantity: 1, previousSales: 1, lastSoldDay: '2026-11-09' },
  ],
  totals: { products: 4, previousRevenue: 102 },
  soldProducts: 7,
  truncated: false,
};

test('stoppedProducts: the products of the period before that did not sell in the chosen one, by what they sold, with the last day; the day starts at 04:00 in the first store', async () => {
  const answer = await run('stoppedProducts');
  assert.deepEqual(answer.result, STOPPED);
  // the answer says nothing but the view, the parameters, the meta of the chosen period and the result
  assert.deepEqual(Object.keys(answer), ['view', 'params', 'meta', 'result']);
  assert.deepEqual((answer.meta as { period: unknown }).period, { from: '2026-11-10', to: '2026-11-16' });
  assert.ok(!('um' in answer.meta));
});

test('stoppedProducts: a canceled sale, a free-text line, a line with no quantity and a day outside the period before are no sale of a product; a product repeated in a sale counts one sale; a split bill counts its parts', async () => {
  const result = (await run('stoppedProducts')).result as StoppedProductsResult;
  const keys = result.products.map((one) => one.key.product);
  for (const left of [PD, PG, PL, PC, PJ]) {
    assert.ok(!keys.includes(left));
  }
  assert.ok(!JSON.stringify(result).includes('FREE'));
  const [beta, foxtrot] = result.products;
  assert.deepEqual([beta?.previousSales, beta?.previousQuantity], [1, 4]);
  assert.deepEqual([foxtrot?.previousSales, foxtrot?.previousQuantity, foxtrot?.previousRevenue], [2, 4, 40]);
});

test('stoppedProducts: a store that sold the products again, a perimeter with nothing, and a period with no sale of products in the period before', async () => {
  // the third store sold pizza in the period before and in the chosen one: nothing stopped, but there is a result
  const none = (await run('stoppedProducts', { places: [P3] })).result;
  assert.deepEqual(none, { previousDays: { from: '2026-11-03', to: '2026-11-09' }, products: [], totals: { products: 0, previousRevenue: 0 }, soldProducts: 2, truncated: false });
  // the fifth store sold nothing in the period before: there is nothing that could have stopped
  assert.equal((await run('stoppedProducts', { places: [P5] })).result, null);
  assert.equal((await run('stoppedProducts', { from: '2026-03-10', to: '2026-03-16' })).result, null);
});

test('stoppedProducts: more than 200 stopped products: the 200 largest are listed, the totals are over all of them and the result says it is cut', async () => {
  const result = (await run('stoppedProducts', { places: [P4] })).result as StoppedProductsResult;
  assert.deepEqual([result.products.length, result.truncated, result.soldProducts, result.totals], [200, true, 0, { products: 205, previousRevenue: (205 * 206) / 2 }]);
  assert.deepEqual(result.products.slice(0, 2).map((one) => [one.key.productCode, one.previousRevenue]), [['W205', 205], ['W204', 204]]);
  assert.deepEqual(result.products.at(-1)?.key.productCode, 'W6');
});

const CATEGORY_RESULT = {
  sales: 30,
  categories: [
    { key: { rootCategory: FOOD, rootCategoryLabel: 'Cibo' }, sales: 17, share: 0.5667 },
    { key: { rootCategory: DRINKS, rootCategoryLabel: 'Bevande' }, sales: 17, share: 0.5667 },
    { key: { rootCategory: SWEET, rootCategoryLabel: 'Dolci' }, sales: 11, share: 0.3667 },
    { key: { rootCategory: null, rootCategoryLabel: null }, sales: 5, share: 0.1667 },
    { key: { rootCategory: GONE, rootCategoryLabel: null }, sales: 1, share: 0.0333 },
  ],
  cells: [
    [null, 0.6471, 0.2941, 0, 0],
    [0.6471, null, 0.1176, 0, 0],
    [0.4545, 0.1818, null, 0.4545, 0],
    [0, 0, 1, null, 0],
    [0, 0, 0, 0, null],
  ],
  pairs: [
    { a: 3, b: 2, together: 5, attach: 1, lift: 2.7273 },
    { a: 0, b: 1, together: 11, attach: 0.6471, lift: 1.1419 },
    { a: 1, b: 0, together: 11, attach: 0.6471, lift: 1.1419 },
    { a: 2, b: 0, together: 5, attach: 0.4545, lift: 0.8021 },
    { a: 2, b: 3, together: 5, attach: 0.4545, lift: 2.7273 },
    { a: 0, b: 2, together: 5, attach: 0.2941, lift: 0.8021 },
  ],
  minTogether: 5,
  truncated: false,
};

test('categoryAttach: the sales by first-level category, the share of the sales of a category that hold another, the pairs with at least five sales together, the lift; one sale counts a category once', async () => {
  const answer = await run('categoryAttach');
  assert.deepEqual(answer.result, CATEGORY_RESULT);
  // 17 sales with pizza and 1 with a product of the category that is gone: the canceled sale, the free-text sale and the line with no quantity do not count
  const result = answer.result as CategoryAttachResult;
  assert.equal(result.cells.length, result.categories.length);
  // the pairs with together = 4 or less are not told (the food and sweet pair has 5: exactly the threshold; drinks and sweet have 2)
  assert.ok(!result.pairs.some((pair) => pair.together < result.minTogether));
});

test('categoryAttach: a store, the sales of one store only, and nothing', async () => {
  const third = (await run('categoryAttach', { places: [P3] })).result as CategoryAttachResult;
  assert.deepEqual(third.categories.map((one) => [one.key.rootCategoryLabel, one.sales, one.share]), [['Cibo', 5, 1], ['Bevande', 5, 1]]);
  assert.deepEqual(third.cells, [[null, 1], [1, null]]);
  assert.deepEqual(third.pairs, [{ a: 0, b: 1, together: 5, attach: 1, lift: 1 }, { a: 1, b: 0, together: 5, attach: 1, lift: 1 }]);
  assert.equal((await run('categoryAttach', { places: [P4] })).result, null);
  assert.equal((await run('categoryAttach', { from: '2026-03-10', to: '2026-03-16' })).result, null);
});

test('categoryAttach: more than 50 pairs with enough sales together cut the list and say so, even with few categories', async () => {
  const result = (await run('categoryAttach', { places: [P8] })).result as CategoryAttachResult;
  assert.deepEqual([result.categories.length, result.pairs.length, result.truncated], [8, 50, true]);
  // seven categories make 42 pairs: nothing is cut
  assert.equal(((await run('categoryAttach', { places: [P3] })).result as CategoryAttachResult).truncated, false);
});

test('categoryAttach: more than 30 categories and more than 50 pairs: the 30 in the most sales and the 50 pairs with the highest attach are listed, and the result says the categories are cut', async () => {
  const result = (await run('categoryAttach', { places: [P6] })).result as CategoryAttachResult;
  assert.deepEqual([result.sales, result.categories.length, result.truncated, result.pairs.length], [28, 30, true, 50]);
  // the eight categories of the five sales together come first, then the others by id: the last one is left out
  assert.deepEqual(result.categories.slice(0, 8).map((one) => one.sales), Array(8).fill(5));
  assert.equal(result.categories.at(-1)?.key.rootCategory, numbered('d1', 30));
  assert.ok(!result.categories.some((one) => one.key.rootCategory === numbered('d1', 31)));
  // all the 56 ordered pairs of the eight are alike (attach 1, lift 28 over 5): the first fifty by index
  assert.deepEqual(result.pairs.slice(0, 2), [{ a: 0, b: 1, together: 5, attach: 1, lift: 5.6 }, { a: 0, b: 2, together: 5, attach: 1, lift: 5.6 }]);
  assert.deepEqual([result.pairs.at(-1)?.a, result.pairs.at(-1)?.b], [7, 0]);
});

const PAIRS_RESULT = {
  sales: 30,
  consideredProducts: 7,
  minTogether: 5,
  pairs: [
    {
      a: { product: PIZZA, productCode: 'PIZ', productName: 'Pizza', sales: 17 },
      b: { product: BEER, productCode: 'BIR', productName: 'Birra', sales: 14 },
      together: 8,
      support: 0.2667,
      confidenceAB: 0.4706,
      confidenceBA: 0.5714,
      lift: 1.0084,
    },
    {
      a: { product: DESSERT, productCode: 'DOL', productName: 'Dolce', sales: 10 },
      b: { product: NOCAT, productCode: 'NOC', productName: 'Senza categoria', sales: 5 },
      together: 5,
      support: 0.1667,
      confidenceAB: 0.5,
      confidenceBA: 1,
      lift: 3,
    },
    {
      a: { product: PIZZA, productCode: 'PIZ', productName: 'Pizza', sales: 17 },
      b: { product: DESSERT, productCode: 'DOL', productName: 'Dolce', sales: 10 },
      together: 5,
      support: 0.1667,
      confidenceAB: 0.2941,
      confidenceBA: 0.5,
      lift: 0.8824,
    },
  ],
  truncated: false,
};

test('productPairs: the sales of each pair of products, support, confidence in both directions and lift; the first product is the one in more sales; the pairs below five are not told', async () => {
  const answer = await run('productPairs');
  assert.deepEqual(answer.result, PAIRS_RESULT);
  // pizza and cola (3 sales), beer and dessert (2) and beer and cola (1) are below the threshold
  const text = JSON.stringify(answer.result);
  assert.ok(!text.includes('Cola'));
});

test('productPairs: a store, ties in the order of the ids, and nothing', async () => {
  const third = (await run('productPairs', { places: [P3] })).result as ProductPairsResult;
  assert.deepEqual(third, {
    sales: 5,
    consideredProducts: 2,
    minTogether: 5,
    pairs: [{ a: { product: PIZZA, productCode: 'PIZ', productName: 'Pizza', sales: 5 }, b: { product: BEER, productCode: 'BIR', productName: 'Birra', sales: 5 }, together: 5, support: 1, confidenceAB: 1, confidenceBA: 1, lift: 1 }],
    truncated: false,
  });
  assert.equal((await run('productPairs', { places: [P4] })).result, null);
  assert.equal((await run('productPairs', { places: [P5], from: '2026-03-10', to: '2026-03-16' })).result, null);
  // a single product in all the sales: no second pass is needed and no pair is made
  const progress: Progress[] = [];
  assert.deepEqual((await run('productPairs', { places: [P7] }, { progress })).result, { sales: 5, consideredProducts: 1, minTogether: 5, pairs: [], truncated: false });
  assert.deepEqual(progress.at(-1), { done: (progress.at(-1) as Progress).total, total: (progress.at(-1) as Progress).total });
  const alone = (await run('categoryAttach', { places: [P7] })).result as CategoryAttachResult;
  assert.deepEqual([alone.sales, alone.categories.length, alone.cells, alone.pairs, alone.truncated], [5, 1, [[null]], [], false]);
});

test('productPairs: more than 200 products and more than 100 pairs: the pairs are made among the 200 in the most sales, the first 100 are listed and the result says it is cut', async () => {
  const progress: Progress[] = [];
  const result = (await run('productPairs', { places: [P5] }, { progress })).result as ProductPairsResult;
  assert.deepEqual([result.sales, result.consideredProducts, result.pairs.length, result.truncated], [1020, 200, 100, true]);
  // the 203 products in the middle of the ring are in ten sales, the two ends in five: the 200 with the smaller ids of the middle are the ones considered
  const firstA = result.pairs[0];
  assert.deepEqual([firstA?.a.productCode, firstA?.b.productCode, firstA?.a.sales, firstA?.together, firstA?.lift], ['R2', 'R3', 10, 5, 51]);
  assert.equal(result.pairs[99]?.a.productCode, 'R101');
  // a pair with a product that is not considered is never made: the last considered product is R201, so R201 and R202 are no pair
  assert.ok(result.pairs.every((pair) => pair.a.productCode !== 'R1' && pair.b.productCode !== 'R202'));
  assert.ok(progress.length > 2 && progress.every((step, at) => step.done <= step.total && (at === 0 || step.done >= (progress[at - 1] as Progress).done)));
  assert.deepEqual(progress.at(-1), { done: (progress.at(-1) as Progress).total, total: (progress.at(-1) as Progress).total });
});

test('the same numbers whatever the size of the slices, and the progress goes from nothing to the end', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const whole = await run(view, {}, { sliceDays: 1000 });
    const progress: Progress[] = [];
    const days = await run(view, {}, { sliceDays: 1, progress });
    assert.deepEqual(days.result, whole.result, view);
    // the two reads of a view are counted together: the second is assumed as long as the first
    assert.deepEqual(progress[0], { done: 0, total: view === 'categoryAttach' ? 7 : 14 }, view);
    assert.deepEqual(progress.at(-1), { done: (progress.at(-1) as Progress).total, total: (progress.at(-1) as Progress).total }, view);
  }
});

/** The first and last day a pipeline reads, in days: the aggregations are told apart by it. */
function spanDays(pipeline: Document[]): number {
  const first = (pipeline[0] as { $match: { $and: Array<{ $or: Array<{ date: { $gte: Date; $lt: Date } }> }> } }).$match;
  const dates = (first.$and[0]?.$or ?? []).map((clause) => clause.date);
  return Math.round((Math.max(...dates.map((date) => date.$lt.getTime())) - Math.min(...dates.map((date) => date.$gte.getTime()))) / 86_400_000);
}

/** The databases where an aggregation that reads more than `limit` days fails with `error`, and the days of every aggregation. */
function failingAbove(limit: number, error: () => unknown, seen: number[] = []): StatsDatabases {
  return {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            seen.push(name === 'sales' ? spanDays(pipeline) : 0);
            const cursor = db.collection(name).aggregate(pipeline, options);
            if (name === 'sales' && spanDays(pipeline) > limit) {
              cursor.toArray = () => Promise.reject(error());
            }
            return cursor;
          },
        }),
      };
    },
  };
}
const heavy = (): MongoServerError => new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });

test('a slice that passes its time limit is read again in halves, down to one day, with the same answer; a single day that is still too heavy is 503 STATS_TOO_HEAVY; any other error goes through', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const whole = await run(view, {}, { sliceDays: 1000 });
    const seen: number[] = [];
    const halved = await run(view, {}, { databases: failingAbove(3, heavy, seen), sliceDays: 7 });
    assert.deepEqual(halved.result, whole.result, view);
    assert.ok(seen.includes(7) && seen.includes(4) && seen.includes(2), `${view}: ${seen.join(',')}`);
    await assert.rejects(run(view, {}, { databases: failingAbove(0, heavy), sliceDays: 7 }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /reduce the period/.test(error.message), view);
    await assert.rejects(run(view, {}, { databases: failingAbove(0, () => new Error('boom')), sliceDays: 7 }), /boom/, view);
  }
});

test('too many keys is 503 STATS_TOO_HEAVY: a read that would hold more than the limit is refused, never cut', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    await assert.rejects(run(view, {}, { maxGroups: 3 }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /Too many rows/.test(error.message), view);
    assert.notEqual((await run(view, {}, { maxGroups: 5000 })).result, null, view);
  }
});

test('the memory of the process is shared with the queries: BUSY when it is all taken by an older request, and always given back', async () => {
  const pool = new ProcessBudget(10);
  const older = createBudget(100, pool);
  await chargeKey(older, 4);
  assert.ok(pool.saturated);
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    await assert.rejects(run(view, {}, { pool }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'BUSY', view);
  }
  releaseBudget(older);
  assert.equal(pool.used, 0);
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    assert.notEqual((await run(view, {}, { pool: new ProcessBudget() })).result, null, view);
  }
  const shared = new ProcessBudget();
  await run('productPairs', {}, { pool: shared });
  assert.equal(shared.used, 0);
});

test('a client that leaves stops the read', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const left = new AbortController();
    const prepared = await prepareView({ databases: stats.databases, context: ctx, request: parseViewRequest({ view, from: '2026-11-10', to: '2026-11-16', places: MAIN }), maxTimeMs: 60_000, signal: left.signal, now: () => NOW });
    left.abort(new Error('gone'));
    await assert.rejects(prepared.run(), /gone/, view);
  }
});

test('the perimeter: the stores the token reaches, the group of the token, the hours; a store the token does not reach is 404, a group that does not exist is 404', async () => {
  const onlyThree = context({ groupId: GROUP, places: [P3] });
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    await assert.rejects(run(view, { places: [P2] }, { ctx: onlyThree }), (error: unknown) => error instanceof HttpError && error.status === 404 && error.code === 'PLACE_NOT_FOUND', view);
    await assert.rejects(run(view, {}, { ctx: context({ groupId: '2b'.repeat(12), places: 'all' }) }), (error: unknown) => error instanceof HttpError && error.status === 404, view);
  }
  // without `places` the token reaches only the third store
  const scoped = (await run('productPairs', { places: null }, { ctx: onlyThree })).result as ProductPairsResult;
  assert.equal(scoped.sales, 5);
  // another group has none of these sales
  assert.equal((await run('categoryAttach', { places: null }, { ctx: context({ groupId: OTHER_GROUP, places: 'all' }) })).result, null);
  // hours that leave nothing in the period: nothing is read, in the chosen period and in the one before
  const none = { from: '2026-11-10', to: '2026-11-10', fromTime: '10:00', toTime: '09:00' };
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const progress: Progress[] = [];
    assert.equal((await run(view, none, { progress })).result, null, view);
    assert.deepEqual(progress[0], { done: 0, total: 0 }, view);
  }
  // hours are one continuous window on the accounting timeline, as in a query: on 13 November only the two parts of the split bill fall between 12:30 and 13:30 (13:00 and 13:05 in Rome), each with half of the bill
  const hours = (await run('categoryAttach', { places: [P2], from: '2026-11-13', to: '2026-11-13', fromTime: '12:30', toTime: '13:30' })).result as CategoryAttachResult;
  assert.deepEqual([hours.sales, hours.categories.map((one) => [one.key.rootCategoryLabel, one.sales])], [2, [['Cibo', 2], ['Dolci', 2]]]);
});

test('the product keys are the ones of the dimension product, and the products of the views are the ones of the queries but the special lines', async () => {
  const answer = await runQuery(stats.databases, { from: '2026-11-10', to: '2026-11-16', places: MAIN, filters: { freeProduct: 'exclude' }, queries: [{ id: 'q', measures: ['quantity'], dimensions: ['product'] }] }, ctx, 60_000, undefined, () => NOW);
  const queried = new Set((answer.results['q']?.rows ?? []).map((row) => row['product']));
  const pairs = (await run('productPairs')).result as ProductPairsResult;
  for (const pair of pairs.pairs) {
    assert.ok(queried.has(pair.a.product) && queried.has(pair.b.product));
  }
  const stopped = (await run('stoppedProducts')).result as StoppedProductsResult;
  assert.ok(stopped.products.every((one) => !queried.has(one.key.product)));
  // the queries count the special lines (the service) as products, the baskets do not
  assert.ok(queried.has(SERVICE));
  assert.equal([...queried].filter((key) => typeof key === 'string' && !key.startsWith('code:') && key !== SERVICE).length, stopped.soldProducts);
});

test('the special lines (a code that starts with 000-: cover charge, service) are no item: no product, no category, no pair and no stopped product comes from them', async () => {
  const special = (product: string, code: string | null): boolean => (code ?? '').startsWith('000-') || product === SERVICE || product.startsWith('code:000-');
  const pairs = (await run('productPairs')).result as ProductPairsResult;
  assert.ok(pairs.pairs.length > 0);
  assert.ok(pairs.pairs.every((pair) => !special(pair.a.product, pair.a.productCode) && !special(pair.b.product, pair.b.productCode)));
  const stopped = (await run('stoppedProducts')).result as StoppedProductsResult;
  assert.ok(stopped.products.length > 0);
  assert.ok(stopped.products.every((one) => !special(one.key.product, one.key.productCode)));
  // the six sales with pizza, beer, cover charge and service count as sales of pizza and beer; the sale of the cover charge alone is no sale at all
  const withCover = (await run('categoryAttach', { places: [P2] })).result as CategoryAttachResult;
  const without = JSON.stringify(withCover);
  assert.ok(!without.includes(SERVICE) && !without.includes('000-'));
});

test('nothing of a customer, an operator or a device leaves with the result: only products and categories', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const text = JSON.stringify(await run(view));
    for (const word of ['Mario', 'Rossi', CUSTOMER, OPERATOR, 'dev1', 'Cassa', 'SECRET', 'customer', 'userId', 'operator', 'device']) {
      assert.ok(!text.includes(word), `${view}: ${word}`);
    }
    assert.ok(!/NaN|Infinity|BigInt/.test(text));
  }
});

test('a non-fiscal sale is read only with the context of the reserved mode', async () => {
  const reserved = context({ groupId: GROUP, places: 'all', um: true });
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    assert.equal((await run(view, { places: [P9] })).result, null, view);
  }
  const stopped = (await run('stoppedProducts', { places: [P9] }, { ctx: reserved })).result as StoppedProductsResult;
  assert.deepEqual([stopped.products.map((one) => one.key.product), stopped.soldProducts], [[QA], 2]);
  assert.equal(((await run('categoryAttach', { places: [P9] }, { ctx: reserved })).result as CategoryAttachResult).sales, 1);
  const pairs = (await run('productPairs', { places: [P9] }, { ctx: reserved })).result as ProductPairsResult;
  assert.deepEqual([pairs.sales, pairs.consideredProducts, pairs.pairs], [1, 2, []]);
});

test('a body with a filter, a query, a reference, tables or products is refused with 422, and so is a key that starts with $', () => {
  const bodies: Array<Record<string, unknown>> = [{ filters: {} }, { filters: { products: [PIZZA] } }, { filters: { $where: '1' } }, { queries: [] }, { queries: [{ id: 'q', measures: ['revenue'] }] }, { reference: 'previous' }, { tables: true }, { products: [PIZZA] }, { $gt: 1 }, { $where: 'x' }];
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    for (const body of bodies) {
      assert.throws(() => parseViewRequest({ view, from: '2026-11-10', to: '2026-11-16', ...body }), (error: unknown) => error instanceof HttpError && error.status === 422, `${view} ${JSON.stringify(body)}`);
    }
  }
});

test('every slice is asked for at most one row more than the request may hold, and a slice with more is refused before anything is held', async () => {
  for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs']) {
    const seen: Document[][] = [];
    const spied: StatsDatabases = {
      ...stats.databases,
      group: (groupId, cluster) => {
        const db = stats.databases.group(groupId, cluster);
        return { collection: (name): ReadOnlyCollection => ({ ...db.collection(name), aggregate: (pipeline, options) => (seen.push(pipeline), db.collection(name).aggregate(pipeline, options)) }) };
      },
    };
    await assert.rejects(run(view, {}, { databases: spied, maxGroups: 3 }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY', view);
    const sales = seen.filter((pipeline) => pipeline.some((stage) => '$match' in stage));
    assert.ok(sales.length > 0 && sales.every((pipeline) => JSON.stringify(pipeline.at(-1)) === '{"$limit":4}'), view);
  }
  // exactly the limit is allowed, one more is not: the fifth store of the main dataset has 205 products in a read of 205 rows
  await assert.rejects(run('stoppedProducts', { places: [P4] }, { maxGroups: 204 }), (error: unknown) => error instanceof HttpError && error.status === 503, 'over');
  assert.notEqual((await run('stoppedProducts', { places: [P4] }, { maxGroups: 205 })).result, null);
});
