import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoServerError } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { ReadOnlyCollection, ReadOnlyDb, StatsDatabases } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { DIMENSIONS } from '../../src/semantic/catalog.ts';
import { DOCUMENT_PROJECTION } from '../../src/semantic/normalize.ts';
import { loadPlaces } from '../../src/semantic/scope.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const period = { from: '2026-05-04', to: '2026-05-05' };
const both = [IDS.place1, IDS.place2];
const only1 = [IDS.place1];

/** Runs one query and returns its result. */
async function one(query: Document, body: Document = {}, ctx = context()): Promise<QueryResult> {
  const response = await run(stats.databases, { ...period, places: both, ...body, queries: [{ id: 'q', ...query }] }, ctx);
  return response.results['q'] as QueryResult;
}

/** The rows of a result reduced to some keys. */
const pick = (result: QueryResult, ...keys: string[]): unknown[] => result.rows.map((row) => Object.fromEntries(keys.map((key) => [key, row[key]])));

test('sale measures of place 1, checked by hand; the totals of a query without dimensions are its single row', async () => {
  const measures = ['revenue', 'salesCount', 'averageTicket', 'refundAmount', 'refundCount', 'canceledAmount', 'canceledCount', 'taxable', 'tax', 'cash', 'electronic', 'cheque', 'tickets', 'unpaid', 'fidelityCredit', 'receiptDiscount', 'surcharge', 'lineDiscount', 'discountLines', 'discount', 'covers', 'coversAmount', 'averagePerCover', 'tips', 'serviceCharge', 'paymentAnomalies'];
  const response = await run(stats.databases, { ...period, places: only1, queries: [{ id: 'q', measures }] });
  const expected = {
    revenue: 128.6, // 2 + 24 + 10 + 12.6 + 6 + 20 + 20 + (20 - 10 refunded) + 15 + 9; the canceled sale, the parent bill, the quote and the sales outside the period are out
    salesCount: 10,
    averageTicket: 12.86,
    refundAmount: 10,
    refundCount: 1, // the second entry of refund[] is canceled: it counts for nothing
    canceledAmount: 10,
    canceledCount: 1,
    taxable: 116.9,
    tax: 11.7,
    cash: 117.6,
    electronic: 10,
    cheque: 0,
    tickets: 0,
    unpaid: 6,
    fidelityCredit: 0,
    receiptDiscount: 1.4,
    surcharge: 0,
    lineDiscount: 1, // 50% on a 2.00 line
    discountLines: 2, // the 000-discount line
    discount: 4.4,
    covers: 2,
    coversAmount: 2,
    averagePerCover: 12, // 24 / 2: the revenue of the only sale that has covers
    tips: 2,
    serviceCharge: 3,
    paymentAnomalies: 1, // 15 sold, 10 paid
  };
  const result = response.results['q'] as QueryResult;
  assert.deepEqual(result.rows, [expected]);
  assert.deepEqual(result.totals, expected);
  assert.equal(result.truncated, false);
  assert.deepEqual(response.meta, {
    source: 'raw',
    timezone: 'Europe/Rome',
    places: [{ id: IDS.place1, name: 'Roma', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' }],
    period: { from: '2026-05-04', to: '2026-05-05' },
    range: { start: '2026-05-04T03:00:00.000Z', end: '2026-05-06T03:00:00.000Z' },
    um: false,
  });
});

test('modality UM includes the non-fiscal sales and calls them quotes', async () => {
  const plain = await one({ measures: ['revenue', 'salesCount'], dimensions: ['documentType'] }, { places: only1 });
  assert.deepEqual(pick(plain, 'documentType', 'revenue', 'salesCount'), [
    { documentType: 'receipt', revenue: 112.6, salesCount: 8 },
    { documentType: 'invoice', revenue: 10, salesCount: 1 },
    { documentType: 'charge', revenue: 6, salesCount: 1 },
  ]);
  const um = await one({ measures: ['revenue', 'salesCount'], dimensions: ['documentType'] }, { places: only1 }, context({ um: true }));
  assert.deepEqual(pick(um, 'documentType', 'revenue', 'salesCount'), [
    { documentType: 'receipt', revenue: 112.6, salesCount: 8 },
    { documentType: 'invoice', revenue: 10, salesCount: 1 },
    { documentType: 'quote', revenue: 10, salesCount: 1 }, // same revenue as the invoice: the order falls back to the key
    { documentType: 'charge', revenue: 6, salesCount: 1 },
  ]);
  assert.equal(um.totals['revenue'], 138.6);
  const response = await run(stats.databases, { ...period, places: only1, queries: [{ id: 'q', measures: ['revenue'] }] }, context({ um: true }));
  assert.equal(response.meta.um, true);
});

test('line measures by product: the products add up to the revenue of the sales (parent bills in, their parts without the full-meal lines)', async () => {
  const measures = ['lineRevenue', 'quantity', 'lineGross', 'lineNet', 'averageCost', 'simpleCost', 'marginAverage', 'marginSimple', 'commission', 'lineNetWithAverageCost', 'lineNetWithSimpleCost'];
  const result = await one({ measures, dimensions: ['product'] }, { places: only1 });
  assert.deepEqual(result.rows, [
    {
      product: IDS.pizza,
      productLabel: 'PIZ - Pizza',
      productCode: 'PIZ',
      productName: 'Pizza',
      lineRevenue: 107.18, // 20 + 10 + 9 (receipt discount 10%) + 40 (the parent bill) + 10 (2 sold, 1 refunded) + 10 + 10 x 9/11 (000-discount)
      quantity: 11,
      lineGross: 120,
      lineNet: 97.44, // / 1.10
      averageCost: 33, // 11 x 3
      simpleCost: 27.5, // 11 x 2.5
      marginAverage: 64.44,
      marginSimple: 69.94,
      commission: 9.74, // 10% of the net
      lineNetWithAverageCost: 97.44,
      lineNetWithSimpleCost: 97.44,
    },
    {
      product: IDS.beer,
      productLabel: 'BIR - Birra',
      productCode: 'BIR',
      productName: 'Birra',
      lineRevenue: 14.42, // 2 + 2 + 3.6 + 6 + 1 x 9/11
      quantity: 8,
      lineGross: 15,
      lineNet: 13.11,
      averageCost: 0, // no cost on the line: it adds nothing to the margins either
      simpleCost: 0,
      marginAverage: 0,
      marginSimple: 0,
      commission: 0,
      lineNetWithAverageCost: 0,
      lineNetWithSimpleCost: 0,
    },
    { product: 'code:000-service', productLabel: '000-service - 000-service', productCode: '000-service', productName: '000-service', lineRevenue: 3, quantity: 1, lineGross: 3, lineNet: 3, averageCost: 0, simpleCost: 0, marginAverage: 0, marginSimple: 0, commission: 0, lineNetWithAverageCost: 0, lineNetWithSimpleCost: 0 },
    { product: 'code:000-seats', productLabel: '000-seats - 000-seats', productCode: '000-seats', productName: '000-seats', lineRevenue: 2, quantity: 2, lineGross: 2, lineNet: 2, averageCost: 0, simpleCost: 0, marginAverage: 0, marginSimple: 0, commission: 0, lineNetWithAverageCost: 0, lineNetWithSimpleCost: 0 },
    { product: 'code:000-tip', productLabel: '000-tip - 000-tip', productCode: '000-tip', productName: '000-tip', lineRevenue: 2, quantity: 1, lineGross: 2, lineNet: 2, averageCost: 0, simpleCost: 0, marginAverage: 0, marginSimple: 0, commission: 0, lineNetWithAverageCost: 0, lineNetWithSimpleCost: 0 },
  ]);
  assert.equal(result.totals['lineRevenue'], 128.6);
  const sales = await one({ measures: ['revenue'] }, { places: only1 });
  assert.equal(sales.totals['revenue'], result.totals['lineRevenue']);
  // the same identity day by day
  const byDay = await one({ measures: ['lineRevenue'], dimensions: ['day'] }, { places: only1 });
  assert.deepEqual(pick(byDay, 'day', 'lineRevenue'), [
    { day: '2026-05-04', lineRevenue: 48.6 },
    { day: '2026-05-05', lineRevenue: 80 },
  ]);
});

test('time dimensions: the accounting day starts at the opening time, in the zone of each place', async () => {
  const days = await one({ measures: ['revenue', 'salesCount'], dimensions: ['day'] });
  assert.deepEqual(pick(days, 'day', 'revenue', 'salesCount'), [
    { day: '2026-05-04', revenue: 52.6, salesCount: 5 }, // place 1: 01:30 on May 5 still belongs to May 4; place 2: 01:00 local on May 5 (opening 03:00)
    { day: '2026-05-05', revenue: 92, salesCount: 8 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['hour'] }), 'hour', 'revenue', 'salesCount'), [
    { hour: 1, revenue: 16.6, salesCount: 2 },
    { hour: 2, revenue: 2, salesCount: 1 },
    { hour: 5, revenue: 2, salesCount: 1 },
    { hour: 6, revenue: 10, salesCount: 1 },
    { hour: 10, revenue: 6, salesCount: 1 },
    { hour: 12, revenue: 64, salesCount: 3 },
    { hour: 14, revenue: 10, salesCount: 1 },
    { hour: 15, revenue: 15, salesCount: 1 },
    { hour: 16, revenue: 9, salesCount: 1 },
    { hour: 20, revenue: 10, salesCount: 1 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['weekday'] }), 'weekday', 'revenue', 'salesCount'), [
    { weekday: 1, revenue: 52.6, salesCount: 5 },
    { weekday: 2, revenue: 92, salesCount: 8 },
  ]);
  // slots of the group: 09-12 (to 13:00) and one across midnight 22-02 (to 03:00); the other hours have no slot
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['timeSlot'] }), 'timeSlot', 'revenue'), [
    { timeSlot: null, revenue: 56 },
    { timeSlot: '09:00-13:00', revenue: 70 },
    { timeSlot: '22:00-03:00', revenue: 18.6 },
  ]);
  const response = await run(stats.databases, { ...period, places: both, queries: [{ id: 'q', measures: ['revenue'] }] });
  assert.equal(response.meta.timezone, 'Europe/Rome');
  assert.deepEqual(
    response.meta.places.map(({ id, timezone, dayStart, dayStartSource }) => [id, timezone, dayStart, dayStartSource]),
    [
      [IDS.place1, 'Europe/Rome', '05:00', 'place'],
      [IDS.place2, 'America/New_York', '03:00', 'group'],
    ],
  );
  assert.deepEqual(response.meta.range, { start: '2026-05-04T03:00:00.000Z', end: '2026-05-06T07:00:00.000Z' });
});

test('sale dimensions, with names copied from the sale or read once from the perimeter', async () => {
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['place'] }), 'place', 'placeLabel', 'revenue', 'salesCount'), [
    { place: IDS.place1, placeLabel: 'Roma', revenue: 128.6, salesCount: 10 },
    { place: IDS.place2, placeLabel: 'New York', revenue: 16, salesCount: 3 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['company'] }), 'company', 'companyLabel', 'revenue'), [
    { company: IDS.company1, companyLabel: 'Alfa', revenue: 128.6 },
    { company: IDS.company2, companyLabel: 'Beta', revenue: 16 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['company'] }, {}, context({ lang: 'en' })), 'companyLabel'), [{ companyLabel: 'Alfa' }, { companyLabel: 'Beta EN' }]);
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['operator'] }), 'operator', 'revenue', 'salesCount'), [
    { operator: IDS.user2, revenue: 80, salesCount: 6 },
    { operator: IDS.user1, revenue: 48.6, salesCount: 4 },
    { operator: null, revenue: 16, salesCount: 3 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['device'] }), 'device', 'deviceLabel', 'revenue'), [
    { device: null, deviceLabel: undefined, revenue: 98 },
    { device: 'dev1', deviceLabel: 'Cassa 1', revenue: 36.6 },
    { device: 'dev2', deviceLabel: 'Cassa 2', revenue: 10 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['documentType'] }), 'documentType', 'revenue', 'salesCount'), [
    { documentType: 'receipt', revenue: 128.6, salesCount: 11 },
    { documentType: 'invoice', revenue: 10, salesCount: 1 },
    { documentType: 'charge', revenue: 6, salesCount: 1 },
  ]);
  // delivery > reservation > table > counter, each sale in exactly one
  assert.deepEqual(pick(await one({ measures: ['revenue', 'salesCount'], dimensions: ['channel'] }), 'channel', 'revenue', 'salesCount'), [
    { channel: 'counter', revenue: 64.6, salesCount: 8 },
    { channel: 'table', revenue: 64, salesCount: 3 },
    { channel: 'delivery', revenue: 10, salesCount: 1 },
    { channel: 'reservation', revenue: 6, salesCount: 1 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['orderType'] }), 'orderType', 'revenue'), [
    { orderType: null, revenue: 134.6 },
    { orderType: 'delivery', revenue: 10 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['room'] }), 'room', 'revenue'), [
    { room: null, revenue: 80.6 },
    { room: 'room1', revenue: 64 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['posTerminal'] }), 'posTerminal', 'revenue'), [
    { posTerminal: null, revenue: 134.6 },
    { posTerminal: 'pos1', revenue: 10 },
  ]);
  // the customer name is the copy in the sale; an encrypted legacy name is never shown
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['customer'] }), 'customer', 'customerLabel', 'revenue'), [
    { customer: null, customerLabel: undefined, revenue: 116 },
    { customer: IDS.customerMario, customerLabel: 'Mario Rossi', revenue: 12.6 },
    { customer: IDS.customerAcme, customerLabel: 'Acme Srl', revenue: 10 },
    { customer: IDS.customerHidden, customerLabel: undefined, revenue: 6 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['revenue'], dimensions: ['day', 'place'] }), 'day', 'place', 'revenue'), [
    { day: '2026-05-04', place: IDS.place1, revenue: 48.6 },
    { day: '2026-05-04', place: IDS.place2, revenue: 4 },
    { day: '2026-05-05', place: IDS.place1, revenue: 80 },
    { day: '2026-05-05', place: IDS.place2, revenue: 12 },
  ]);
});

test('payment channels and specific payments expand the sale; the amounts are the ones paid', async () => {
  const channels = await one({ measures: ['paymentAmount', 'salesCount'], dimensions: ['paymentChannel'] }, { places: only1 });
  assert.deepEqual(pick(channels, 'paymentChannel', 'paymentAmount', 'salesCount'), [
    { paymentChannel: 'cash', paymentAmount: 117.6, salesCount: 8 },
    { paymentChannel: 'electronic', paymentAmount: 10, salesCount: 1 },
    { paymentChannel: 'unpaid', paymentAmount: 6, salesCount: 1 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['paymentAmount'], dimensions: ['documentType', 'paymentChannel'], sort: { measure: 'paymentAmount', direction: 'desc' } }, { places: only1 }), 'documentType', 'paymentChannel', 'paymentAmount'), [
    { documentType: 'receipt', paymentChannel: 'cash', paymentAmount: 117.6 },
    { documentType: 'invoice', paymentChannel: 'electronic', paymentAmount: 10 },
    { documentType: 'charge', paymentChannel: 'unpaid', paymentAmount: 6 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['specificPaymentAmount'], dimensions: ['specificPayment'] }, { places: only1 }), 'specificPayment', 'specificPaymentType', 'specificPaymentAmount'), [
    { specificPayment: 'Contanti', specificPaymentType: 'cash', specificPaymentAmount: 20 },
    { specificPayment: 'Visa', specificPaymentType: 'electronic', specificPaymentAmount: 10 },
  ]);
});

test('line dimensions: categories sum their sub-categories, kinds come from the categories of the catalog', async () => {
  const category = await one({ measures: ['lineRevenue', 'quantity'], dimensions: ['category'] }, { places: only1 });
  assert.deepEqual(pick(category, 'category', 'categoryLevel', 'categoryLabel', 'lineRevenue', 'quantity'), [
    { category: IDS.catRoot, categoryLevel: 0, categoryLabel: 'Cibo', lineRevenue: 107.18, quantity: 11 },
    { category: IDS.catSub, categoryLevel: 1, categoryLabel: 'Pizze', lineRevenue: 107.18, quantity: 11 },
    { category: IDS.catDrinks, categoryLevel: 0, categoryLabel: 'Bevande', lineRevenue: 14.42, quantity: 8 },
    { category: null, categoryLevel: null, categoryLabel: undefined, lineRevenue: 7, quantity: 4 },
  ]);
  assert.equal(category.totals['lineRevenue'], 128.6); // the totals count each line once
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['rootCategory'] }, { places: only1 }), 'rootCategory', 'rootCategoryLabel', 'lineRevenue'), [
    { rootCategory: IDS.catRoot, rootCategoryLabel: 'Cibo', lineRevenue: 107.18 },
    { rootCategory: IDS.catDrinks, rootCategoryLabel: 'Bevande', lineRevenue: 14.42 },
    { rootCategory: null, rootCategoryLabel: undefined, lineRevenue: 7 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['productKind'] }, { places: only1 }), 'productKind', 'lineRevenue'), [
    { productKind: 'food', lineRevenue: 107.18 }, // the deepest category with a kind: "Pizze" has none ("other"), its parent is food
    { productKind: 'beverage', lineRevenue: 14.42 },
    { productKind: 'other', lineRevenue: 7 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['tgmKind'] }, { places: only1 }), 'tgmKind', 'lineRevenue'), [
    { tgmKind: 'monopoly', lineRevenue: 107.18 },
    { tgmKind: 'tobacco', lineRevenue: 14.42 },
    { tgmKind: null, lineRevenue: 7 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['department'] }, { places: only1 }), 'department', 'lineRevenue'), [
    { department: 'dep1', lineRevenue: 107.18 },
    { department: 'dep2', lineRevenue: 14.42 },
    { department: null, lineRevenue: 7 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['productType'] }, { places: only1 }), 'productType', 'lineRevenue'), [{ productType: 'product', lineRevenue: 128.6 }]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['sentBy'] }, { places: only1 }), 'sentBy', 'lineRevenue'), [
    { sentBy: IDS.waiter1, lineRevenue: 107.18 },
    { sentBy: IDS.waiter2, lineRevenue: 14.42 },
    { sentBy: null, lineRevenue: 7 },
  ]);
  assert.deepEqual(pick(await one({ measures: ['lineRevenue'], dimensions: ['taxRate'] }, { places: only1 }), 'taxRate', 'lineRevenue'), [
    { taxRate: 10, lineRevenue: 121.6 },
    { taxRate: 0, lineRevenue: 7 },
  ]);
  // names copied in the line follow the language of the token, else the first one the copy has
  const english = await one({ measures: ['lineRevenue'], dimensions: ['product'], limit: 2 }, { places: only1 }, context({ lang: 'en' }));
  assert.deepEqual(pick(english, 'productLabel'), [{ productLabel: 'PIZ - Pizza EN' }, { productLabel: 'BIR - Birra' }, { productLabel: undefined }]);
});

test('the limit keeps the first rows and sums the rest in __others__; the averages are recomputed, not summed', async () => {
  const hours = await one({ measures: ['revenue', 'salesCount', 'averageTicket'], dimensions: ['hour'], limit: 2 }, { places: only1 });
  assert.deepEqual(hours.rows, [
    { hour: 1, revenue: 12.6, salesCount: 1, averageTicket: 12.6 },
    { hour: 5, revenue: 2, salesCount: 1, averageTicket: 2 },
    { hour: '__others__', revenue: 114, salesCount: 8, averageTicket: 14.25 },
  ]);
  assert.equal(hours.truncated, true);
  assert.deepEqual(hours.totals, { revenue: 128.6, salesCount: 10, averageTicket: 12.86 });
  const products = await one({ measures: ['lineRevenue', 'quantity', 'marginAverage', 'commission'], dimensions: ['product'], limit: 1 }, { places: only1 });
  assert.deepEqual(products.rows, [
    { product: IDS.pizza, productLabel: 'PIZ - Pizza', productCode: 'PIZ', productName: 'Pizza', lineRevenue: 107.18, quantity: 11, marginAverage: 64.44, commission: 9.74 },
    { product: '__others__', lineRevenue: 21.42, quantity: 12, marginAverage: 0, commission: 0 },
  ]);
  const exact = await one({ measures: ['revenue'], dimensions: ['hour'], limit: 8 }, { places: only1 });
  assert.equal(exact.truncated, false);
  assert.equal(exact.rows.length, 8);
  // the rows of overlapping categories: the rest is the sum of the rows beyond the limit
  const categories = await one({ measures: ['lineRevenue'], dimensions: ['category'], limit: 1 }, { places: only1 });
  assert.deepEqual(pick(categories, 'category', 'categoryLevel', 'lineRevenue'), [
    { category: IDS.catRoot, categoryLevel: 0, lineRevenue: 107.18 },
    { category: '__others__', categoryLevel: null, lineRevenue: 128.6 },
  ]);
  assert.equal(categories.totals['lineRevenue'], 128.6);
});

test('sorting: by a measure of the query in both directions, by the first measure descending when no time dimension is asked', async () => {
  const desc = await one({ measures: ['revenue', 'salesCount'], dimensions: ['hour'], limit: 3, sort: { measure: 'revenue', direction: 'desc' } }, { places: only1 });
  assert.deepEqual(pick(desc, 'hour', 'revenue'), [
    { hour: 12, revenue: 64 },
    { hour: 15, revenue: 15 },
    { hour: 1, revenue: 12.6 },
    { hour: '__others__', revenue: 37 },
  ]);
  const asc = await one({ measures: ['revenue', 'salesCount'], dimensions: ['hour'], limit: 2, sort: { measure: 'revenue', direction: 'asc' } }, { places: only1 });
  assert.deepEqual(pick(asc, 'hour', 'revenue'), [
    { hour: 5, revenue: 2 },
    { hour: 10, revenue: 6 },
    { hour: '__others__', revenue: 120.6 },
  ]);
  const byDefault = await one({ measures: ['revenue'], dimensions: ['place'] });
  assert.deepEqual(pick(byDefault, 'place'), [{ place: IDS.place1 }, { place: IDS.place2 }]);
  const byCount = await one({ measures: ['revenue', 'salesCount'], dimensions: ['place'], sort: { measure: 'salesCount', direction: 'asc' } });
  assert.deepEqual(pick(byCount, 'place'), [{ place: IDS.place2 }, { place: IDS.place1 }]);
});

test('several queries are answered by one aggregation on the sales, with the time limit and disk use set', async () => {
  const calls: Array<{ collection: string; pipeline: Document[]; options: Document }> = [];
  const spied: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            calls.push({ collection: name, pipeline, options: { ...options } });
            return db.collection(name).aggregate(pipeline, options);
          },
        }),
      } satisfies ReadOnlyDb;
    },
  };
  const response = await run(
    spied,
    {
      ...period,
      places: only1,
      queries: [
        { id: 'a', measures: ['revenue'] },
        { id: 'b', measures: ['lineRevenue'], dimensions: ['product'], limit: 1 },
        { id: 'c', measures: ['revenue'], dimensions: ['day'] },
      ],
    },
    context(),
    12_345,
  );
  assert.deepEqual(Object.keys(response.results), ['a', 'b', 'c']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.collection, 'sales');
  assert.equal(calls[0]?.options['maxTimeMS'], 12_345);
  assert.equal(calls[0]?.options['allowDiskUse'], true);
  assert.ok(calls[0]?.options['signal'] instanceof AbortSignal);
  assert.ok('$match' in (calls[0]?.pipeline[0] as Document));
  assert.ok('$facet' in (calls[0]?.pipeline.at(-1) as Document));
  // what the aggregation reads of a sale never includes what must not leave it
  const projected = JSON.stringify(calls[0]?.pipeline[1]);
  assert.ok(!projected.includes('fidelityCard') && !projected.includes('SECRET') && !projected.includes('"device.settings"'));
});

test('a period with no sale gives empty results with zero totals', async () => {
  const empty = await one({ measures: ['revenue', 'salesCount'], dimensions: ['day'] }, { from: '2026-06-01', to: '2026-06-02' });
  assert.deepEqual(empty, { rows: [], totals: { revenue: 0, salesCount: 0 }, truncated: false });
});

test('fromTime and toTime narrow the first and the last accounting day; times that leave nothing read nothing', async () => {
  const noon = await one({ measures: ['revenue', 'salesCount'] }, { from: '2026-05-04', to: '2026-05-04', places: only1, fromTime: '12:00', toTime: '12:59' });
  assert.deepEqual(noon.rows, [{ revenue: 24, salesCount: 1 }]);
  const afterMidnight = await one({ measures: ['revenue'] }, { from: '2026-05-04', to: '2026-05-04', places: only1, fromTime: '01:00', toTime: '04:59' });
  assert.deepEqual(afterMidnight.rows, [{ revenue: 12.6 }]); // 01:30 on May 5 is the end of the accounting day of May 4
  const response = await run(stats.databases, { from: '2026-05-04', to: '2026-05-04', places: only1, fromTime: '20:00', toTime: '10:00', queries: [{ id: 'q', measures: ['revenue'] }] });
  assert.equal(response.meta.range, null);
  assert.deepEqual(response.results['q'], { rows: [], totals: { revenue: 0 }, truncated: false });
  assert.equal(response.meta.places.length, 1);
});

test('the perimeter is the scope of the token narrowed by the request; a place outside it is 404, never a silent filter', async () => {
  const notFound = async (promise: Promise<unknown>, code: string): Promise<void> =>
    assert.rejects(promise, (error: unknown) => error instanceof HttpError && error.status === 404 && error.code === code);
  const body = (places?: string[]): Document => ({ ...period, ...(places === undefined ? {} : { places }), queries: [{ id: 'q', measures: ['revenue'] }] });
  // the scope of the token
  const scoped = context({ places: [IDS.place1] });
  assert.equal(((await run(stats.databases, body(), scoped)).results['q'] as QueryResult).totals['revenue'], 128.6);
  assert.equal(((await run(stats.databases, body([IDS.place1]), scoped)).results['q'] as QueryResult).totals['revenue'], 128.6);
  await notFound(run(stats.databases, body([IDS.place2]), scoped), 'PLACE_NOT_FOUND');
  await notFound(run(stats.databases, body([IDS.place1, IDS.place2]), scoped), 'PLACE_NOT_FOUND');
  // the whole group: every place that is not in the trash
  assert.equal(((await run(stats.databases, body())).results['q'] as QueryResult).totals['revenue'], 144.6);
  await notFound(run(stats.databases, body(['9'.repeat(24)])), 'PLACE_NOT_FOUND'); // does not exist
  await notFound(run(stats.databases, body([IDS.place4])), 'PLACE_NOT_FOUND'); // in the trash
  await notFound(run(stats.databases, body([IDS.place1, '9'.repeat(24)])), 'PLACE_NOT_FOUND');
  // a scope with places that do not exist reads nothing
  const ghosts = await run(stats.databases, body(), context({ places: ['9'.repeat(24)] }));
  assert.equal(ghosts.meta.timezone, 'Europe/Rome');
  assert.deepEqual([ghosts.meta.places, ghosts.meta.range], [[], null]);
  assert.deepEqual(ghosts.results['q'], { rows: [], totals: { revenue: 0 }, truncated: false });
  // another group: the data of group A is invisible
  await assert.rejects(run(stats.databases, body(), context({ groupId: '7'.repeat(24) })), (error: unknown) => error instanceof HttpError && error.status === 404 && error.code === 'GROUP_NOT_FOUND');
  const other = await run(stats.databases, body([IDS.place3]), context({ groupId: IDS.groupB }));
  assert.equal((other.results['q'] as QueryResult).totals['revenue'], 7); // only its own place and sales
});

test('summer-time days last 23 hours; a time that does not exist is skipped; an invalid time zone and a missing opening time use the defaults', async () => {
  const dst = async (query: Document, body: Document): Promise<QueryResult> =>
    ((await run(stats.databases, { places: [IDS.place3], queries: [{ id: 'q', ...query }], ...body }, context({ groupId: IDS.groupB }))).results['q'] as QueryResult);
  const day = await dst({ measures: ['revenue', 'salesCount'], dimensions: ['day'] }, { from: '2026-03-29', to: '2026-03-29' });
  assert.deepEqual(pick(day, 'day', 'revenue', 'salesCount'), [{ day: '2026-03-29', revenue: 9, salesCount: 3 }]); // 23:00Z, 01:30Z and 21:59Z; 22:59Z and 22:00Z are other days
  const hours = await dst({ measures: ['revenue'], dimensions: ['hour'] }, { from: '2026-03-29', to: '2026-03-29' });
  assert.deepEqual(pick(hours, 'hour', 'revenue'), [
    { hour: 0, revenue: 2 },
    { hour: 3, revenue: 3 }, // 01:30 UTC is 03:30 local: hour 2 does not exist that day
    { hour: 23, revenue: 4 },
  ]);
  const response = await run(stats.databases, { places: [IDS.place3], from: '2026-03-29', to: '2026-03-29', queries: [{ id: 'q', measures: ['revenue'] }] }, context({ groupId: IDS.groupB }));
  assert.deepEqual(response.meta.range, { start: '2026-03-28T23:00:00.000Z', end: '2026-03-29T22:00:00.000Z' });
  assert.deepEqual(response.meta.places, [{ id: IDS.place3, name: null, timezone: 'Europe/Rome', dayStart: '00:00', dayStartSource: 'default' }]);
  const may = await dst({ measures: ['revenue'], dimensions: ['day'] }, { from: '2026-05-04', to: '2026-05-04' });
  assert.deepEqual(pick(may, 'day', 'revenue'), [{ day: '2026-05-04', revenue: 7 }]); // 00:30 local belongs to May 4 with the opening at midnight
  // an opening at 05:00 on the day the clocks change: 05:00 local is the start of the day even though 5 hours before it is the day before in UTC terms
  const opening = await run(stats.databases, { places: [IDS.place5], from: '2026-03-28', to: '2026-03-29', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'] }] }, context({ groupId: IDS.groupB }));
  assert.deepEqual(pick(opening.results['q'] as QueryResult, 'day', 'revenue'), [
    { day: '2026-03-28', revenue: 100 }, // 04:59 local
    { day: '2026-03-29', revenue: 200 }, // 05:00 local
  ]);
});

test('a read that passes the time limit is 503 STATS_TOO_HEAVY; any other error is not hidden; an aborted request stops', async () => {
  const failing = (error: unknown): StatsDatabases => ({
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            const cursor = db.collection(name).aggregate(pipeline, options);
            cursor.toArray = () => Promise.reject(error);
            return cursor;
          },
        }),
      };
    },
  });
  const body = { ...period, places: only1, queries: [{ id: 'q', measures: ['revenue'] }] };
  const heavy = new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });
  await assert.rejects(run(failing(heavy), body), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /reduce the period/.test(error.message));
  const other = new MongoServerError({ message: 'boom', code: 11 });
  await assert.rejects(run(failing(other), body), (error: unknown) => error === other);
  const gone = new AbortController();
  gone.abort(new Error('the client left'));
  await assert.rejects(run(stats.databases, body, context(), 60_000, gone.signal), /the client left/);
});

test('reference data that is incomplete is tolerated: no name, no company, a group without statistics settings', async () => {
  const inB = (ctx = context({ groupId: IDS.groupB })) => ctx;
  const places = await run(stats.databases, { from: '2026-05-04', to: '2026-05-04', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['place'] }, { id: 'c', measures: ['revenue'], dimensions: ['company'] }] }, inB());
  assert.deepEqual(pick(places.results['q'] as QueryResult, 'place', 'placeLabel', 'revenue'), [{ place: IDS.place3, placeLabel: undefined, revenue: 7 }]);
  // the company of the place has no name: the dimension is there, its label is not
  assert.deepEqual(pick(places.results['c'] as QueryResult, 'company', 'companyLabel', 'revenue'), [{ company: IDS.company1, companyLabel: undefined, revenue: 7 }]);
  const alone = await run(stats.databases, { places: [IDS.place3], from: '2026-05-04', to: '2026-05-04', queries: [{ id: 'c', measures: ['revenue'], dimensions: ['company'] }] }, inB());
  assert.deepEqual(pick(alone.results['c'] as QueryResult, 'company', 'companyLabel', 'revenue'), [{ company: IDS.company1, companyLabel: undefined, revenue: 7 }]);
  // a group document with no settings at all is read as no opening time and no slots (its scope here has no place that exists)
  const bare = await run(stats.databases, { from: '2026-05-04', to: '2026-05-04', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['timeSlot'] }] }, context({ groupId: IDS.groupC, places: [IDS.place1] }));
  assert.deepEqual(bare.meta.places, []);
  assert.equal(bare.meta.range, null);
});

test('a refund on a discounted sale is subtracted at its discounted value, so the products add up to the revenue; a refund naming no line keeps its value', async () => {
  const ctx = context({ groupId: IDS.groupB });
  const body = { from: '2026-04-10', to: '2026-04-10', places: [IDS.place3] };
  const response = await run(
    stats.databases,
    {
      ...body,
      queries: [
        { id: 's', measures: ['revenue', 'refundAmount', 'refundCount', 'taxable', 'tax', 'salesCount'] },
        { id: 'l', measures: ['lineRevenue', 'quantity'], dimensions: ['product'] },
      ],
    },
    ctx,
  );
  // sale 1: 18 - 10 x 0.9 = 9 (taxable 16.36 - 9.09 x 0.9, tax 1.64 - 0.91 x 0.9); sale 2: 10 - 10 = 0
  assert.deepEqual((response.results['s'] as QueryResult).totals, { revenue: 9, refundAmount: 19, refundCount: 2, taxable: 16.36 + 9.09 - 8.18 - 9.09, tax: 1.64 + 0.91 - 0.82 - 0.91, salesCount: 2 });
  const lines = response.results['l'] as QueryResult;
  assert.deepEqual(pick(lines, 'product', 'lineRevenue', 'quantity'), [{ product: IDS.pizza, lineRevenue: 9, quantity: 2 }]);
});

test('a split bill is counted through its parts: each fiscal part takes its share of the parent lines, covers and discount; a part without parent keeps its line', async () => {
  const body = { from: '2026-04-11', to: '2026-04-11', places: [IDS.place3] };
  const queries = [
    { id: 's', measures: ['revenue', 'salesCount', 'covers', 'receiptDiscount'] },
    { id: 'l', measures: ['lineRevenue', 'quantity'], dimensions: ['product'] },
  ];
  const fiscal = await run(stats.databases, { ...body, queries }, context({ groupId: IDS.groupB }));
  // the non-fiscal part (20) is not counted: the fiscal part takes 10/30 of the parent; the orphan part (15) keeps its full-meal line
  // the covers of the bill are the people served, counted whole on the parent; the average per cover reads the revenue of the bills with covers (the fiscal part, 10)
  assert.deepEqual((fiscal.results['s'] as QueryResult).totals, { revenue: 25, salesCount: 2, covers: 3, receiptDiscount: 1 });
  const perCover = await run(stats.databases, { ...body, queries: [{ id: 'c', measures: ['averagePerCover', 'covers', 'salesCount'], dimensions: ['day'] }] }, context({ groupId: IDS.groupB }));
  assert.deepEqual(pick(perCover.results['c'] as QueryResult, 'day', 'averagePerCover', 'covers', 'salesCount'), [{ day: '2026-04-11', averagePerCover: 3.33, covers: 3, salesCount: 2 }]);
  assert.deepEqual(pick(fiscal.results['l'] as QueryResult, 'product', 'lineRevenue', 'quantity'), [
    { product: 'code:000-fullMeal', lineRevenue: 15, quantity: 1 },
    { product: IDS.pizza, lineRevenue: 10, quantity: 1 },
    { product: 'code:000-seats', lineRevenue: 0, quantity: 1 }, // the lines of the parent keep the share
  ]);
  const um = await run(stats.databases, { ...body, queries }, context({ groupId: IDS.groupB, um: true }));
  assert.deepEqual((um.results['s'] as QueryResult).totals, { revenue: 45, salesCount: 3, covers: 3, receiptDiscount: 3 });
  assert.deepEqual(pick(um.results['l'] as QueryResult, 'product', 'lineRevenue', 'quantity'), [
    { product: IDS.pizza, lineRevenue: 30, quantity: 3 },
    { product: 'code:000-fullMeal', lineRevenue: 15, quantity: 1 },
    { product: 'code:000-seats', lineRevenue: 0, quantity: 3 },
  ]);
});

// --- the accounting day 2026-05-10 (see `paymentSales` and `fixtureDocuments`)
const may10 = { from: '2026-05-10', to: '2026-05-10' };

test('the new sale measures, checked by hand: covers, discounted sales counted once, surcharges apart, the canceled sale out', async () => {
  const measures = ['revenue', 'salesCount', 'revenueWithCovers', 'covers', 'averagePerCover', 'discountedSales', 'averageDiscount', 'discount', 'receiptDiscount', 'lineDiscount', 'discountLines', 'surcharge', 'surchargeCount'];
  const result = await one({ measures }, may10);
  const expected = {
    revenue: 76, // 30 + 16 + 12 + 4 + 6 in Rome, 8 in New York; the canceled 50 is out
    salesCount: 6,
    revenueWithCovers: 12, // only the sale with the two covers
    covers: 2,
    averagePerCover: 6,
    discountedSales: 1, // 16: a receipt discount AND a line discount, once; the surcharge is not a discount; the canceled one has a discount too and is out
    averageDiscount: 4, // (2 + 2) / 1
    discount: 4,
    receiptDiscount: 2,
    lineDiscount: 2,
    discountLines: 0,
    surcharge: 3,
    surchargeCount: 1,
  };
  assert.deepEqual(result.rows, [expected]);
  assert.deepEqual(result.totals, expected);
  const none = await one({ measures: ['discountedSales', 'averageDiscount', 'surchargeCount', 'revenueWithCovers'] }, { from: '2026-05-04', to: '2026-05-04', places: only1 });
  // on May 4: the 12.6 sale has a receipt discount only, the others none; no surcharge; covers on the 24 sale
  assert.deepEqual(none.rows, [{ discountedSales: 1, averageDiscount: 1.4, surchargeCount: 0, revenueWithCovers: 24 }]);
  const empty = await one({ measures: ['discountedSales', 'averageDiscount', 'surchargeCount'] }, { from: '2026-05-10', to: '2026-05-10', places: [IDS.place2] });
  assert.deepEqual(empty.rows, [{ discountedSales: 0, averageDiscount: 0, surchargeCount: 0 }]); // no discounted sale: the average is 0, not a division by zero
});

test('discounted sales: a sale with several forms counts once whatever the form; the rows, the totals and the others row come from the same sums', async () => {
  // May 5 of place 1: the 9 sale has a line discount AND a discount line (two forms, one sale); nothing else is discounted
  const may5 = await one({ measures: ['discountedSales', 'lineDiscount', 'discountLines', 'discount', 'averageDiscount'] }, { from: '2026-05-05', to: '2026-05-05', places: only1 });
  assert.deepEqual(may5.rows, [{ discountedSales: 1, lineDiscount: 1, discountLines: 2, discount: 3, averageDiscount: 3 }]);
  // by place over May 10: Rome 1 discounted sale (the 16), New York none; limit 1 keeps Rome and sums New York in the others row
  const byPlace = await one({ measures: ['discountedSales', 'averageDiscount', 'surchargeCount', 'discount'], dimensions: ['place'], limit: 1, sort: { measure: 'discount', direction: 'desc' } }, may10);
  assert.deepEqual(pick(byPlace, 'place', 'discountedSales', 'averageDiscount', 'surchargeCount', 'discount'), [
    { place: IDS.place1, discountedSales: 1, averageDiscount: 4, surchargeCount: 1, discount: 4 },
    { place: '__others__', discountedSales: 0, averageDiscount: 0, surchargeCount: 0, discount: 0 },
  ]);
  assert.deepEqual(byPlace.totals, { discountedSales: 1, averageDiscount: 4, surchargeCount: 1, discount: 4 });
  assert.equal(byPlace.truncated, true);
  // a split bill is counted through its parts: the parent never counts as a sale; the fiscal part takes 1 of the 3 of discount
  const bill = { from: '2026-04-11', to: '2026-04-11', places: [IDS.place3] };
  const fiscal = await run(stats.databases, { ...bill, queries: [{ id: 'q', measures: ['discountedSales', 'averageDiscount', 'salesCount'] }] }, context({ groupId: IDS.groupB }));
  assert.deepEqual((fiscal.results['q'] as QueryResult).rows, [{ discountedSales: 1, averageDiscount: 1, salesCount: 2 }]);
  const um = await run(stats.databases, { ...bill, queries: [{ id: 'q', measures: ['discountedSales', 'averageDiscount', 'salesCount'] }] }, context({ groupId: IDS.groupB, um: true }));
  assert.deepEqual((um.results['q'] as QueryResult).rows, [{ discountedSales: 2, averageDiscount: 1.5, salesCount: 3 }]); // the non-fiscal part takes 2 of the 3
});

test('the payment type dimension: one row per id, the name from the CURRENT configuration of the first place, none for a deleted or missing id', async () => {
  const result = await one({ measures: ['revenue', 'salesCount'], dimensions: ['paymentType'] }, may10);
  assert.deepEqual(pick(result, 'paymentType', 'paymentTypeLabel', 'revenue', 'salesCount'), [
    { paymentType: 'pt1', paymentTypeLabel: 'Sala', revenue: 54, salesCount: 3 }, // Rome (first by id) names it; the canceled sale is out
    { paymentType: 'ptGone', paymentTypeLabel: undefined, revenue: 12, salesCount: 1 }, // the id the place no longer has
    { paymentType: null, paymentTypeLabel: undefined, revenue: 6, salesCount: 1 }, // no payment type at all
    { paymentType: 'pt2', paymentTypeLabel: 'Asporto', revenue: 4, salesCount: 1 }, // a localized name
  ]);
  assert.deepEqual(result.totals, { revenue: 76, salesCount: 6 });
  // the same id in a place alone is named by that place
  const ny = await one({ measures: ['revenue'], dimensions: ['paymentType'] }, { ...may10, places: [IDS.place2] });
  assert.deepEqual(pick(ny, 'paymentType', 'paymentTypeLabel', 'revenue'), [{ paymentType: 'pt1', paymentTypeLabel: 'Carta NY', revenue: 8 }]);
  // the entries that are not payment types (no name, no text id, not objects) name nothing
  const odd = await one({ measures: ['salesCount'], dimensions: ['paymentType'] }, may10);
  assert.ok(odd.rows.every((row) => !['pt3', '5'].includes(String(row['paymentType']))));
  // a place and its payment types; the limit sums the rest and the totals stay the same
  const grid = await one({ measures: ['revenue'], dimensions: ['place', 'paymentType'] }, may10);
  assert.deepEqual(
    pick(grid, 'place', 'paymentType', 'revenue').sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    [
      { place: IDS.place1, paymentType: 'pt1', revenue: 46 },
      { place: IDS.place1, paymentType: 'pt2', revenue: 4 },
      { place: IDS.place1, paymentType: 'ptGone', revenue: 12 },
      { place: IDS.place1, paymentType: null, revenue: 6 },
      { place: IDS.place2, paymentType: 'pt1', revenue: 8 },
    ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
  const top = await one({ measures: ['revenue', 'salesCount'], dimensions: ['paymentType'], limit: 2 }, may10);
  assert.deepEqual(pick(top, 'paymentType', 'revenue', 'salesCount'), [
    { paymentType: 'pt1', revenue: 54, salesCount: 3 },
    { paymentType: 'ptGone', revenue: 12, salesCount: 1 },
    { paymentType: '__others__', revenue: 10, salesCount: 2 },
  ]);
  assert.equal(top.rows[2]?.['paymentTypeLabel'], undefined);
  assert.deepEqual(top.totals, { revenue: 76, salesCount: 6 });
  // it is not an expansion: it shares a query with any sale measure and dimension
  const withType = await one({ measures: ['revenue', 'discountedSales'], dimensions: ['paymentType', 'documentType'] }, may10);
  assert.equal(withType.totals['revenue'], 76);
});

const documentMeasures = ['creditNotesAmount', 'creditNotesCount', 'deferredInvoicesAmount', 'deferredInvoicesCount'];

test('document measures, checked by hand: credit notes and TD24 invoices apart, by the accounting day of each place', async () => {
  const result = await one({ measures: documentMeasures }, may10);
  const expected = {
    creditNotesAmount: 27.5, // Rome 12.5 + 7.5 (04:00 of May 11: still May 10, its id kept as text) + 2.5 (a negative total is a magnitude) + 0 (no number); New York 5
    creditNotesCount: 5,
    deferredInvoicesAmount: 55, // Rome 40 + New York 15; the ordinary invoices (TD01, no type) and a receipt are not counted
    deferredInvoicesCount: 2,
  };
  assert.deepEqual(result.rows, [expected]);
  assert.deepEqual(result.totals, expected);
  assert.equal(result.truncated, false);
  // the places: Rome first by its amount; the labels come from the places
  const byPlace = await one({ measures: documentMeasures, dimensions: ['place'] }, may10);
  assert.deepEqual(pick(byPlace, 'place', 'placeLabel', ...documentMeasures), [
    { place: IDS.place1, placeLabel: 'Roma', creditNotesAmount: 22.5, creditNotesCount: 4, deferredInvoicesAmount: 40, deferredInvoicesCount: 1 },
    { place: IDS.place2, placeLabel: 'New York', creditNotesAmount: 5, creditNotesCount: 1, deferredInvoicesAmount: 15, deferredInvoicesCount: 1 },
  ]);
  assert.deepEqual(byPlace.totals, expected);
  // the companies
  const byCompany = await one({ measures: documentMeasures, dimensions: ['company'] }, may10);
  assert.deepEqual(pick(byCompany, 'company', 'companyLabel', 'creditNotesAmount', 'deferredInvoicesAmount'), [
    { company: IDS.company1, companyLabel: 'Alfa', creditNotesAmount: 22.5, deferredInvoicesAmount: 40 },
    { company: IDS.company2, companyLabel: 'Beta', creditNotesAmount: 5, deferredInvoicesAmount: 15 },
  ]);
  // each document type alone reads only its own type
  const onlyDeferred = await one({ measures: ['deferredInvoicesAmount'] }, may10);
  assert.deepEqual(onlyDeferred.rows, [{ deferredInvoicesAmount: 55 }]);
  const onlyNotes = await one({ measures: ['creditNotesCount'] }, may10);
  assert.deepEqual(onlyNotes.rows, [{ creditNotesCount: 5 }]);
  // the modality UM changes nothing (a document has no fiscal flag: the sales that are not fiscal never have one)
  assert.deepEqual((await one({ measures: documentMeasures }, may10, context({ um: true }))).rows, [expected]);
});

test('document measures by day, hour and weekday: the same accounting day as the sales, the borders of each place', async () => {
  const byDay = await one({ measures: ['creditNotesAmount', 'creditNotesCount'], dimensions: ['day'] }, { from: '2026-05-09', to: '2026-05-11' });
  assert.deepEqual(pick(byDay, 'day', 'creditNotesAmount', 'creditNotesCount'), [
    { day: '2026-05-09', creditNotesAmount: 133, creditNotesCount: 2 }, // Rome 04:59 of May 10 (100) and New York 02:59 of May 10 (33)
    { day: '2026-05-10', creditNotesAmount: 27.5, creditNotesCount: 5 },
    { day: '2026-05-11', creditNotesAmount: 100, creditNotesCount: 1 }, // Rome 05:00 of May 11
  ]);
  assert.deepEqual(byDay.totals, { creditNotesAmount: 260.5, creditNotesCount: 8 });
  const byHour = await one({ measures: ['creditNotesAmount', 'creditNotesCount'], dimensions: ['hour'] }, may10);
  assert.deepEqual(pick(byHour, 'hour', 'creditNotesAmount', 'creditNotesCount'), [
    { hour: 4, creditNotesAmount: 12.5, creditNotesCount: 2 }, // Rome 04:00 of May 11 and New York 04:00
    { hour: 12, creditNotesAmount: 12.5, creditNotesCount: 1 },
    { hour: 13, creditNotesAmount: 0, creditNotesCount: 1 },
    { hour: 17, creditNotesAmount: 2.5, creditNotesCount: 1 },
  ]);
  const byWeekday = await one({ measures: ['creditNotesAmount', 'deferredInvoicesAmount'], dimensions: ['weekday'] }, may10);
  assert.deepEqual(pick(byWeekday, 'weekday', 'creditNotesAmount', 'deferredInvoicesAmount'), [{ weekday: 7, creditNotesAmount: 27.5, deferredInvoicesAmount: 55 }]); // a Sunday
  const placeDay = await one({ measures: ['creditNotesCount'], dimensions: ['place', 'day'] }, { from: '2026-05-09', to: '2026-05-10' });
  assert.equal(placeDay.rows.length, 4);
  assert.equal(placeDay.totals['creditNotesCount'], 7);
});

test('document queries: the limit sums the rest in the others row; the scope and the trash are respected', async () => {
  const top = await one({ measures: documentMeasures, dimensions: ['place'], limit: 1 }, may10);
  assert.deepEqual(pick(top, 'place', 'placeLabel', ...documentMeasures), [
    { place: IDS.place1, placeLabel: 'Roma', creditNotesAmount: 22.5, creditNotesCount: 4, deferredInvoicesAmount: 40, deferredInvoicesCount: 1 },
    { place: '__others__', placeLabel: undefined, creditNotesAmount: 5, creditNotesCount: 1, deferredInvoicesAmount: 15, deferredInvoicesCount: 1 },
  ]);
  assert.equal(top.truncated, true);
  assert.deepEqual(top.totals, { creditNotesAmount: 27.5, creditNotesCount: 5, deferredInvoicesAmount: 55, deferredInvoicesCount: 2 });
  // a token scoped to place 1 sees only its documents; a place of nobody's scope is 404; the trashed place's documents are never read
  const scoped = await one({ measures: documentMeasures }, { ...may10, places: undefined }, context({ places: [IDS.place1] }));
  assert.deepEqual(scoped.rows, [{ creditNotesAmount: 22.5, creditNotesCount: 4, deferredInvoicesAmount: 40, deferredInvoicesCount: 1 }]);
  await assert.rejects(one({ measures: documentMeasures }, { ...may10, places: [IDS.place2] }, context({ places: [IDS.place1] })), (error: unknown) => error instanceof HttpError && error.status === 404);
  const all = await run(stats.databases, { ...may10, queries: [{ id: 'q', measures: ['creditNotesAmount'] }] });
  assert.equal((all.results['q'] as QueryResult).totals['creditNotesAmount'], 27.5); // the 1000 of the trashed place is out
  // nothing written: no document, zero totals
  const none = await one({ measures: documentMeasures, dimensions: ['place'] }, { from: '2026-06-01', to: '2026-06-02' });
  assert.deepEqual(none, { rows: [], totals: { creditNotesAmount: 0, creditNotesCount: 0, deferredInvoicesAmount: 0, deferredInvoicesCount: 0 }, truncated: false });
});

test('one request may hold sale and document queries; each aggregation runs only when it is needed; a heavy read of the documents is 503', async () => {
  const calls: string[] = [];
  const spying = (error?: unknown): StatsDatabases => ({
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            calls.push(name);
            const cursor = db.collection(name).aggregate(pipeline, options);
            if (error !== undefined && name === 'documents') {
              cursor.toArray = () => Promise.reject(error);
            }
            return cursor;
          },
        }),
      };
    },
  });
  const mixed = { ...may10, queries: [{ id: 's', measures: ['revenue', 'discountedSales'], dimensions: ['place'] }, { id: 'd', measures: ['creditNotesAmount'], dimensions: ['place'] }, { id: 't', measures: ['salesCount'] }] };
  const response = await run(spying(), mixed);
  assert.deepEqual(calls.sort(), ['documents', 'sales']);
  assert.deepEqual((response.results['s'] as QueryResult).totals, { revenue: 76, discountedSales: 1 });
  assert.equal((response.results['d'] as QueryResult).totals['creditNotesAmount'], 27.5);
  assert.equal((response.results['t'] as QueryResult).totals['salesCount'], 6);
  calls.length = 0;
  await run(spying(), { ...may10, queries: [{ id: 'd', measures: ['creditNotesAmount'] }] });
  assert.deepEqual(calls, ['documents']);
  calls.length = 0;
  await run(spying(), { ...may10, queries: [{ id: 's', measures: ['revenue'] }] });
  assert.deepEqual(calls, ['sales']);
  // the documents take the same maxTimeMS, disk use and signal as the sales
  const heavy = new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });
  await assert.rejects(run(spying(heavy), mixed), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY');
  const other = new MongoServerError({ message: 'boom', code: 11 });
  await assert.rejects(run(spying(other), mixed), (error: unknown) => error === other);
});

test('what the aggregation of the documents reads never includes the XML or the customer', async () => {
  let pipeline: Document[] = [];
  const spying: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return { collection: (name): ReadOnlyCollection => ({ ...db.collection(name), aggregate: (stages, options) => { pipeline = stages; return db.collection(name).aggregate(stages, options); } }) };
    },
  };
  await run(spying, { ...may10, queries: [{ id: 'd', measures: ['creditNotesAmount'] }] });
  // of the XML only the two fields of each payment are projected, and the XML is dropped as soon as the entries are read
  const text = JSON.stringify(pipeline).replaceAll('XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.', '');
  assert.ok(!text.includes('counterpart') && !text.includes('SECRET') && !text.includes('IBAN') && !text.includes('Header') && !text.includes('Cessionario'));
  assert.deepEqual(
    JSON.stringify(pipeline[1]).match(/XML[^"]*/g),
    ['XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ModalitaPagamento', 'XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ImportoPagamento'],
  );
  assert.ok('$match' in (pipeline[0] as Document) && '$project' in (pipeline[1] as Document));
});

test('the relative periods are resolved per place with its time zone and opening, and equal the days given', async () => {
  const at = (iso: string): (() => number) => () => Date.parse(iso);
  const days = async (period: string, now: string, places = both): Promise<{ from: string; to: string }> => {
    const response = await run(stats.databases, { period, places, queries: [{ id: 'q', measures: ['revenue'] }] }, context(), 60_000, new AbortController().signal, at(now));
    return response.meta.period;
  };
  // 2026-05-05 is a Tuesday; 11:00 in Rome, 05:00 in New York: both past their opening
  assert.deepEqual(await days('today', NOW), { from: '2026-05-05', to: '2026-05-05' });
  assert.deepEqual(await days('yesterday', NOW), { from: '2026-05-04', to: '2026-05-04' });
  assert.deepEqual(await days('thisWeek', NOW), { from: '2026-05-04', to: '2026-05-10' });
  assert.deepEqual(await days('lastWeek', NOW), { from: '2026-04-27', to: '2026-05-03' });
  assert.deepEqual(await days('thisMonth', NOW), { from: '2026-05-01', to: '2026-05-31' });
  assert.deepEqual(await days('previousMonth', NOW), { from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(await days('thisYear', NOW), { from: '2026-01-01', to: '2026-12-31' });
  // 04:00 in Rome: it is still the accounting day of the day before (opening 05:00)
  assert.deepEqual(await days('today', '2026-05-05T02:00:00Z', only1), { from: '2026-05-04', to: '2026-05-04' });
  // a Monday at 04:00 belongs to the Sunday before: the week of the day before
  assert.deepEqual(await days('thisWeek', '2026-05-11T02:00:00Z', only1), { from: '2026-05-04', to: '2026-05-10' });
  assert.deepEqual(await days('thisWeek', '2026-05-11T03:00:00Z', only1), { from: '2026-05-11', to: '2026-05-17' });
  // the first of the month at 04:00 is still the last day of the month before
  assert.deepEqual(await days('thisMonth', '2026-06-01T02:00:00Z', only1), { from: '2026-05-01', to: '2026-05-31' });

  // the results equal those of the days given
  const compare = async (period: string, from: string, to: string, now: string): Promise<void> => {
    const queries = [{ id: 'q', measures: ['revenue', 'salesCount', 'covers'], dimensions: ['day'] }];
    const relative = await run(stats.databases, { period, places: both, queries }, context(), 60_000, new AbortController().signal, at(now));
    const explicit = await run(stats.databases, { from, to, places: both, queries }, context());
    assert.deepEqual(relative.results, explicit.results, period);
    assert.deepEqual(relative.meta.range, explicit.meta.range, period);
  };
  await compare('thisWeek', '2026-05-04', '2026-05-10', NOW);
  await compare('today', '2026-05-05', '2026-05-05', NOW);
  await compare('yesterday', '2026-05-04', '2026-05-04', NOW);
  // days given come back as they are
  const given = await run(stats.databases, { ...period, places: both, queries: [{ id: 'q', measures: ['revenue'] }] });
  assert.deepEqual(given.meta.period, period);
  // the times still narrow a relative period
  const narrow = await run(stats.databases, { period: 'today', places: only1, fromTime: '12:00', toTime: '12:59', queries: [{ id: 'q', measures: ['revenue'] }] }, context(), 60_000, new AbortController().signal, at('2026-05-04T14:00:00Z'));
  assert.deepEqual((narrow.results['q'] as QueryResult).rows, [{ revenue: 24 }]);
});

test('places on different accounting days: each one is read for its own "today"; the meta tells the days of the first place', async () => {
  // 2026-05-05T05:30Z: 07:30 in Rome (day of May 5, opening 05:00) but 01:30 in New York (still the accounting day of May 4, opening 03:00)
  const now = (): number => Date.parse('2026-05-05T05:30:00Z');
  const response = await run(stats.databases, { period: 'today', places: both, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['place'] }] }, context(), 60_000, new AbortController().signal, now);
  assert.deepEqual(response.meta.period, { from: '2026-05-05', to: '2026-05-05' });
  // Rome: the sales of its May 5 (as the days given say), New York: the one sale of its May 4 (01:00 of May 5)
  const rows = (response.results['q'] as QueryResult).rows;
  const ny = rows.find((row) => row['place'] === IDS.place2);
  assert.equal(ny?.['revenue'], 4);
  const rome = await run(stats.databases, { from: '2026-05-05', to: '2026-05-05', places: only1, queries: [{ id: 'q', measures: ['revenue'] }] });
  assert.equal(rows.find((row) => row['place'] === IDS.place1)?.['revenue'], (rome.results['q'] as QueryResult).totals['revenue']);
  // no place at all: the period is resolved with the default zone and the opening of the group, and the answer is empty
  const empty = await run(stats.databases, { period: 'thisMonth', queries: [{ id: 'q', measures: ['revenue'] }] }, context({ groupId: IDS.groupC }), 60_000, new AbortController().signal, now);
  assert.deepEqual(empty.meta.period, { from: '2026-05-01', to: '2026-05-31' });
  assert.equal(empty.meta.range, null);
  assert.deepEqual(empty.results['q'], { rows: [], totals: { revenue: 0 }, truncated: false });
});

const may20 = { from: '2026-05-20', to: '2026-05-20' };
const methodMeasures = ['invoicePaymentAmount', 'invoicePaymentCount'];

test('invoices by payment method, checked by hand: the entries of the XML, the invoice without any worth its total, nothing else read', async () => {
  // MP05 60 + 10 + 9 (place 1) + 12 (place 2) = 91 in 4 entries; MP08 40; MP12 5.5; MP01 0 (the amount is NaN); no method 30 + 20 (|total| of an invoice whose XML is not an object) + 0 (the code EVIL is not a code, its amount is not a number) in 3 entries
  const result = await one({ measures: methodMeasures, dimensions: ['invoicePaymentMethod'] }, may20);
  assert.deepEqual(pick(result, 'invoicePaymentMethod', ...methodMeasures), [
    { invoicePaymentMethod: 'MP05', invoicePaymentAmount: 91, invoicePaymentCount: 4 },
    { invoicePaymentMethod: null, invoicePaymentAmount: 50, invoicePaymentCount: 3 },
    { invoicePaymentMethod: 'MP08', invoicePaymentAmount: 40, invoicePaymentCount: 1 },
    { invoicePaymentMethod: 'MP12', invoicePaymentAmount: 5.5, invoicePaymentCount: 1 },
    { invoicePaymentMethod: 'MP01', invoicePaymentAmount: 0, invoicePaymentCount: 1 },
  ]);
  assert.deepEqual(result.totals, { invoicePaymentAmount: 186.5, invoicePaymentCount: 10 });
  // without a dimension the measures still sum the entries (the same totals as the rows above)
  assert.deepEqual((await one({ measures: methodMeasures }, may20)).rows, [{ invoicePaymentAmount: 186.5, invoicePaymentCount: 10 }]);
  // the places: the credit note, the receipt and the invoice of the place nobody may see are not there
  const byPlace = await one({ measures: methodMeasures, dimensions: ['place', 'invoicePaymentMethod'], sort: { measure: 'invoicePaymentAmount', direction: 'desc' } }, may20);
  assert.deepEqual(pick(byPlace, 'place', 'invoicePaymentMethod', 'invoicePaymentAmount', 'invoicePaymentCount'), [
    { place: IDS.place1, invoicePaymentMethod: 'MP05', invoicePaymentAmount: 79, invoicePaymentCount: 3 },
    { place: IDS.place1, invoicePaymentMethod: null, invoicePaymentAmount: 50, invoicePaymentCount: 3 },
    { place: IDS.place1, invoicePaymentMethod: 'MP08', invoicePaymentAmount: 40, invoicePaymentCount: 1 },
    { place: IDS.place2, invoicePaymentMethod: 'MP05', invoicePaymentAmount: 12, invoicePaymentCount: 1 },
    { place: IDS.place1, invoicePaymentMethod: 'MP12', invoicePaymentAmount: 5.5, invoicePaymentCount: 1 },
    { place: IDS.place1, invoicePaymentMethod: 'MP01', invoicePaymentAmount: 0, invoicePaymentCount: 1 },
  ]);
  assert.deepEqual(byPlace.totals, result.totals);
  // the credit note of the same day has an MP05 payment too: only the invoices count
  assert.deepEqual(pick(await one({ measures: methodMeasures, dimensions: ['invoicePaymentMethod'] }, { ...may20, places: [IDS.place2] }), 'invoicePaymentMethod', 'invoicePaymentAmount'), [{ invoicePaymentMethod: 'MP05', invoicePaymentAmount: 12 }]);
});

test('invoices by type and by method: the type is the code TDxx, anything else is no type; the rows, the totals and the others row come from the same sums', async () => {
  const byType = await one({ measures: methodMeasures, dimensions: ['invoiceType'] }, may20);
  assert.deepEqual(pick(byType, 'invoiceType', ...methodMeasures), [
    { invoiceType: 'TD01', invoicePaymentAmount: 162, invoicePaymentCount: 7 },
    { invoiceType: 'TD02', invoicePaymentAmount: 15.5, invoicePaymentCount: 2 },
    { invoiceType: null, invoicePaymentAmount: 9, invoicePaymentCount: 1 }, // the type 'weird' is not a code
  ]);
  assert.deepEqual(byType.totals, { invoicePaymentAmount: 186.5, invoicePaymentCount: 10 });
  const both = await one({ measures: methodMeasures, dimensions: ['invoiceType', 'invoicePaymentMethod'] }, may20);
  assert.deepEqual(pick(both, 'invoiceType', 'invoicePaymentMethod', 'invoicePaymentAmount', 'invoicePaymentCount').sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), [
    { invoiceType: 'TD01', invoicePaymentMethod: 'MP01', invoicePaymentAmount: 0, invoicePaymentCount: 1 },
    { invoiceType: 'TD01', invoicePaymentMethod: 'MP05', invoicePaymentAmount: 72, invoicePaymentCount: 2 },
    { invoiceType: 'TD01', invoicePaymentMethod: 'MP08', invoicePaymentAmount: 40, invoicePaymentCount: 1 },
    { invoiceType: 'TD01', invoicePaymentMethod: null, invoicePaymentAmount: 50, invoicePaymentCount: 3 },
    { invoiceType: 'TD02', invoicePaymentMethod: 'MP05', invoicePaymentAmount: 10, invoicePaymentCount: 1 },
    { invoiceType: 'TD02', invoicePaymentMethod: 'MP12', invoicePaymentAmount: 5.5, invoicePaymentCount: 1 },
    { invoiceType: null, invoicePaymentMethod: 'MP05', invoicePaymentAmount: 9, invoicePaymentCount: 1 },
  ]);
  assert.deepEqual(both.totals, byType.totals);
  // limit 2 by method: the rest is summed in the others row, and rows + others = totals
  const limited = await one({ measures: methodMeasures, dimensions: ['invoicePaymentMethod'], limit: 2 }, may20);
  assert.equal(limited.truncated, true);
  assert.deepEqual(pick(limited, 'invoicePaymentMethod', ...methodMeasures), [
    { invoicePaymentMethod: 'MP05', invoicePaymentAmount: 91, invoicePaymentCount: 4 },
    { invoicePaymentMethod: null, invoicePaymentAmount: 50, invoicePaymentCount: 3 },
    { invoicePaymentMethod: '__others__', invoicePaymentAmount: 45.5, invoicePaymentCount: 3 },
  ]);
  assert.deepEqual(limited.totals, { invoicePaymentAmount: 186.5, invoicePaymentCount: 10 });
});

test('invoices counted once each: by type, place, company, day, weekday and hour, never across the payments', async () => {
  const count = { measures: ['invoiceCount'] };
  assert.deepEqual((await one(count, may20)).rows, [{ invoiceCount: 7 }]);
  assert.deepEqual(pick(await one({ ...count, dimensions: ['invoiceType'] }, may20), 'invoiceType', 'invoiceCount'), [
    { invoiceType: 'TD01', invoiceCount: 5 },
    { invoiceType: null, invoiceCount: 1 }, // a tie is ordered by the value, null first
    { invoiceType: 'TD02', invoiceCount: 1 },
  ]);
  const byPlace = await one({ ...count, dimensions: ['place'] }, may20);
  assert.deepEqual(pick(byPlace, 'place', 'placeLabel', 'invoiceCount'), [
    { place: IDS.place1, placeLabel: 'Roma', invoiceCount: 6 },
    { place: IDS.place2, placeLabel: 'New York', invoiceCount: 1 },
  ]);
  assert.deepEqual(byPlace.totals, { invoiceCount: 7 });
  assert.deepEqual(pick(await one({ ...count, dimensions: ['company'] }, may20), 'company', 'companyLabel', 'invoiceCount'), [
    { company: IDS.company1, companyLabel: 'Alfa', invoiceCount: 6 },
    { company: IDS.company2, companyLabel: 'Beta', invoiceCount: 1 },
  ]);
  assert.deepEqual(pick(await one({ ...count, dimensions: ['day'] }, { from: '2026-05-19', to: '2026-05-20' }), 'day', 'invoiceCount'), [{ day: '2026-05-20', invoiceCount: 7 }]);
  assert.deepEqual(pick(await one({ ...count, dimensions: ['weekday'] }, may20), 'weekday', 'invoiceCount'), [{ weekday: 3, invoiceCount: 7 }]); // a Wednesday
  assert.deepEqual(pick(await one({ ...count, dimensions: ['hour'] }, may20), 'hour', 'invoiceCount'), [
    { hour: 12, invoiceCount: 3 },
    { hour: 13, invoiceCount: 3 },
    { hour: 14, invoiceCount: 1 },
  ]);
  // the method and the type with the day of each place: two dimensions
  assert.deepEqual(pick(await one({ measures: methodMeasures, dimensions: ['day', 'invoicePaymentMethod'], limit: 1 }, may20), 'day', 'invoicePaymentMethod', 'invoicePaymentAmount')[0], { day: '2026-05-20', invoicePaymentMethod: null, invoicePaymentAmount: 50 });
});

test('invoiceCount next to the per-entry measures: each invoice once, whatever its entries (2, 1 or the synthetic one)', async () => {
  const all = ['invoiceCount', 'invoicePaymentAmount', 'invoicePaymentCount'];
  assert.deepEqual((await one({ measures: all }, may20)).rows, [{ invoiceCount: 7, invoicePaymentAmount: 186.5, invoicePaymentCount: 10 }]);
  assert.deepEqual(pick(await one({ measures: all, dimensions: ['invoiceType'] }, may20), 'invoiceType', ...all), [
    { invoiceType: 'TD01', invoiceCount: 5, invoicePaymentAmount: 162, invoicePaymentCount: 7 },
    { invoiceType: null, invoiceCount: 1, invoicePaymentAmount: 9, invoicePaymentCount: 1 },
    { invoiceType: 'TD02', invoiceCount: 1, invoicePaymentAmount: 15.5, invoicePaymentCount: 2 },
  ]);
  assert.deepEqual(pick(await one({ measures: all, dimensions: ['place'], sort: { measure: 'invoiceCount', direction: 'desc' } }, may20), 'place', ...all), [
    { place: IDS.place1, invoiceCount: 6, invoicePaymentAmount: 174.5, invoicePaymentCount: 9 },
    { place: IDS.place2, invoiceCount: 1, invoicePaymentAmount: 12, invoicePaymentCount: 1 },
  ]);
  const both = await one({ measures: all, dimensions: ['place', 'invoiceType'] }, may20);
  const rows = both.rows;
  // every row adds up to the totals, and the counts match the per-type and per-place results above
  assert.equal(rows.reduce((sum, row) => sum + (row['invoiceCount'] as number), 0), 7);
  assert.equal(rows.reduce((sum, row) => sum + (row['invoicePaymentAmount'] as number), 0), 186.5);
  assert.equal(rows.reduce((sum, row) => sum + (row['invoicePaymentCount'] as number), 0), 10);
  assert.deepEqual(both.totals, { invoiceCount: 7, invoicePaymentAmount: 186.5, invoicePaymentCount: 10 });
  const place2 = pick(both, 'place', 'invoiceCount', 'invoicePaymentAmount', 'invoicePaymentCount').filter((row) => (row as { place: unknown }).place === IDS.place2);
  assert.deepEqual(place2, [{ place: IDS.place2, invoiceCount: 1, invoicePaymentAmount: 12, invoicePaymentCount: 1 }]);
});

test('a request with credit notes and invoices: a query never gets a row of a document type it did not ask for', async () => {
  const response = await run(stats.databases, {
    ...may20,
    places: both,
    queries: [
      { id: 'notes', measures: ['creditNotesAmount', 'creditNotesCount'], dimensions: ['place'] },
      { id: 'invoices', measures: ['invoiceCount'], dimensions: ['place'] },
      { id: 'methods', measures: ['invoicePaymentAmount'], dimensions: ['invoicePaymentMethod'] },
    ],
  });
  const notes = response.results['notes'] as QueryResult;
  assert.deepEqual(pick(notes, 'place', 'creditNotesAmount', 'creditNotesCount'), [{ place: IDS.place1, creditNotesAmount: 7, creditNotesCount: 1 }]); // place 2 has invoices that day, no credit notes: no row
  assert.deepEqual(notes.totals, { creditNotesAmount: 7, creditNotesCount: 1 });
  assert.deepEqual((response.results['invoices'] as QueryResult).totals, { invoiceCount: 7 });
  assert.deepEqual((response.results['methods'] as QueryResult).totals, { invoicePaymentAmount: 186.5 });
});

test('of an invoice only the method and the amount of each payment leave the first stage', async () => {
  const documents = stats.databases.group(IDS.groupA, null).collection('documents');
  const invoices = await documents.aggregate([{ $match: { type: 'invoice', date: { $gte: new Date('2026-05-20T10:00:00Z'), $lt: new Date('2026-05-20T10:45:00Z') } } }, { $project: { ...DOCUMENT_PROJECTION } }, { $sort: { total: 1 } }], { maxTimeMS: 60_000 }).toArray();
  assert.equal(invoices.length, 2);
  const json = JSON.stringify(invoices);
  for (const secret of ['SECRET', 'IBAN', 'IstitutoFinanziario', 'Cessionario', 'CondizioniPagamento', 'counterpart', 'number']) {
    assert.ok(!json.includes(secret), secret);
  }
  assert.deepEqual(invoices[1]?.['XML'], { FatturaElettronicaBody: { DatiPagamento: { DettaglioPagamento: [{ ModalitaPagamento: 'MP05', ImportoPagamento: '60.00' }, { ModalitaPagamento: 'MP08', ImportoPagamento: '40.00' }] } } });
  assert.deepEqual(Object.keys(invoices[1] as Document).sort(), ['XML', '_id', 'companyId', 'date', 'fattura_elettronica', 'placeId', 'total', 'type']);
  assert.deepEqual(invoices[1]?.['fattura_elettronica'], { tipo: 'TD01' });
  // and the answer of a query has neither
  const response = JSON.stringify(await run(stats.databases, { ...may20, places: both, queries: [{ id: 'q', measures: methodMeasures, dimensions: ['invoicePaymentMethod'] }] }));
  assert.ok(!response.includes('SECRET') && !response.includes('IBAN'));
});

const june15 = { from: '2026-06-15', to: '2026-06-15' };

test('the order channel: one value per sale with the priority delivery, reservation, table, counter; a delivery is told apart by its type', async () => {
  const byChannel = await one({ measures: ['revenue', 'salesCount'], dimensions: ['orderChannel'] }, june15);
  const rows = Object.fromEntries(byChannel.rows.map((row) => [row['orderChannel'] as string, [row['revenue'], row['salesCount']]]));
  assert.deepEqual(rows, {
    counter: [10, 2], // 1 + 9 (a delivery type with no delivery date is not a delivery)
    table: [2, 1],
    reservation: [15, 2], // 3 + 12 (a reservation with a table is a reservation)
    delivery: [15, 2], // 4 + 11 (a delivery with a reservation and a table is a delivery)
    pickup: [5, 1],
    eatHere: [6, 1],
    deliveryOther: [15, 2], // a type that is none of the three (7) and no type at all (8)
  });
  // no sale twice, none lost, the canceled one out: the totals are the plain ones
  assert.deepEqual(byChannel.totals, { revenue: 68, salesCount: 11 });
  assert.deepEqual((await one({ measures: ['revenue', 'salesCount'] }, june15)).totals, { revenue: 68, salesCount: 11 });
  // the old dimensions are what they were
  const channel = await one({ measures: ['revenue'], dimensions: ['channel'] }, june15);
  assert.deepEqual(Object.fromEntries(channel.rows.map((row) => [row['channel'] as string, row['revenue']])), { delivery: 41, reservation: 15, table: 2, counter: 10 });
  // two dimensions: the place and the channel
  const withPlace = await one({ measures: ['revenue'], dimensions: ['place', 'orderChannel'] }, june15);
  assert.equal(withPlace.rows.length, 7);
  assert.deepEqual(withPlace.totals, { revenue: 68 });
});

const june16 = { from: '2026-06-16', to: '2026-06-16' };

test('the POS terminals: the name comes from the devices of the places, an empty id is no terminal, the first place wins, nothing else of a device is read', async () => {
  const byTerminal = await one({ measures: ['revenue', 'salesCount'], dimensions: ['posTerminal'] }, june16);
  assert.deepEqual(Object.fromEntries(byTerminal.rows.map((row) => [row['posTerminal'] as string | null, [row['revenue'], row['salesCount'], row['posTerminalLabel']]])), {
    pos1: [257, 2, 'Cassa Nexi'], // place 1 (first in the perimeter) names it, place 2 has the same id; the canceled sale of 128 is out
    msp1: [2, 1, 'MSP uno'],
    '7': [4, 1, 'Config sette'], // a number in the configuration
    ghost: [8, 1, undefined], // nobody names it
    null: [48, 2, undefined], // '' and null: no terminal
    dojo9: [64, 1, 'Dojo 9'],
    n2: [512, 1, 'Nexi NY'],
  });
  assert.deepEqual(byTerminal.totals, { revenue: 895, salesCount: 8 + 1 }); // the sales of both places
  // the perimeter decides: in place 2 alone pos1 is the name that place gives it
  const second = await one({ measures: ['revenue'], dimensions: ['posTerminal'] }, { ...june16, places: [IDS.place2] });
  assert.deepEqual(pick(second, 'posTerminal', 'posTerminalLabel', 'revenue'), [
    { posTerminal: 'n2', posTerminalLabel: 'Nexi NY', revenue: 512 },
    { posTerminal: 'pos1', posTerminalLabel: 'Altro nome', revenue: 256 },
  ]);
  const withPlace = await one({ measures: ['revenue'], dimensions: ['place', 'posTerminal'], limit: 1 }, june16);
  assert.equal(withPlace.rows.at(-1)?.['posTerminal'], '__others__');
  assert.equal(withPlace.rows.at(-1)?.['posTerminalLabel'], undefined);
  assert.ok(!JSON.stringify(byTerminal).includes('SECRET'));
  // what is read of the devices: the terminals, in the stored order, and no credentials
  const places = await loadPlaces(stats.databases.group(IDS.groupA, null), 'all', [IDS.place1], 'it', { maxTimeMs: 60_000, signal: new AbortController().signal });
  assert.deepEqual(places[0]?.terminals, [
    { id: 'pos1', name: 'Cassa Nexi' },
    { id: 'dojo9', name: 'Dojo 9' },
    { id: '7', name: 'Config sette' },
    { id: 'msp1', name: 'MSP uno' },
  ]);
  assert.ok(!JSON.stringify(places).includes('SECRET'));
});

test('the time slots: a group without any uses four of six hours (whole day covered), the end of a slot is its last hour, the label closes at the next one', async () => {
  const ctxB = context({ groupId: IDS.groupB, places: [IDS.place3] });
  const bySlot = async (days: { from: string; to: string }): Promise<unknown[]> => pick(await run(stats.databases, { ...days, places: [IDS.place3], queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['timeSlot'] }] }, ctxB).then((response) => response.results['q'] as QueryResult), 'timeSlot', 'revenue', 'salesCount');
  assert.deepEqual(await bySlot({ from: '2026-05-04', to: '2026-05-04' }), [{ timeSlot: '00:00-06:00', revenue: 7, salesCount: 1 }]); // 00:30
  // March 28 23:59 and 29 23:59 (18:00-24:00: 1 + 4); March 29 00:00 and 03:30 (00:00-06:00: 2 + 3): no sale is outside a slot
  assert.deepEqual(await bySlot({ from: '2026-03-28', to: '2026-03-29' }), [
    { timeSlot: '00:00-06:00', revenue: 5, salesCount: 2 },
    { timeSlot: '18:00-24:00', revenue: 5, salesCount: 2 },
  ]);
  // a group with its own slots keeps them: a sale in none of them has no slot ("Fuori fascia" in the pages)
  assert.ok((await one({ measures: ['revenue'], dimensions: ['timeSlot'] }, period)).rows.some((row) => row['timeSlot'] === null));
});

test('the slot expression: the first slot that matches wins, a slot across midnight covers both sides, an hour in no slot is null', async () => {
  const expression = DIMENSIONS.timeSlot.fields({ lang: 'it', timeSlots: [{ start: 9, end: 12 }, { start: 10, end: 14 }, { start: 22, end: 2 }], categories: { foodIds: [], beverageIds: [], tgmIds: {} } })['timeSlot'];
  const hours = Array.from({ length: 24 }, (_, hour) => ({ _lh: hour }));
  const db = fixture.db(`${prefix}slots`);
  const found = await db.aggregate([{ $documents: hours }, { $project: { _id: 0, h: '$_lh', s: expression } }]).toArray();
  const label = (hour: number): unknown => found.find((entry) => entry['h'] === hour)?.['s'];
  assert.deepEqual([8, 9, 10, 12, 13, 14, 15, 21, 22, 23, 0, 2, 3].map(label), [null, '09:00-13:00', '09:00-13:00', '09:00-13:00', '10:00-15:00', '10:00-15:00', null, null, '22:00-03:00', '22:00-03:00', '22:00-03:00', '22:00-03:00', null]);
});
