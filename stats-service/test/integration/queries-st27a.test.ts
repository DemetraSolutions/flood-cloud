import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { line, sale } from '../helpers/stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const GROUP = '27'.repeat(12);
const P1 = 'd1'.repeat(12);
const P2 = 'd2'.repeat(12);
const COMPANY = 'd3'.repeat(12);
const U1 = 'b1'.repeat(12); // an operator
const HIDDEN = 'b2'.repeat(12); // an operator hidden in the statistics
const COURIER = 'b3'.repeat(12);
const COURIER2 = 'b4'.repeat(12);

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

/** One line that is a product and, when asked, one that is a tip. */
const lines = (product: number, tip = 0): Document[] => [line({ code: 'P', qt: 1, taxed: product, tax: 10 }), ...(tip === 0 ? [] : [line({ code: '000-tip', qt: 1, taxed: tip })])];
const at = (day: string, hour: number): string => `2026-11-${day}T${String(hour).padStart(2, '0')}:00:00Z`;
const delivery = (type: string, userId: string): Document => ({ delivery: { type, date: new Date('2026-11-20T20:00:00Z'), userId: oid(userId) } });
const log = (placeId: string, date: string, userId: string, body: Document): Document => ({ placeId: oid(placeId), date: new Date(date), userId: oid(userId), log: body });
const document = (type: string, placeId: string, date: string, total: number, extra: Document = {}): Document => ({ type, placeId: oid(placeId), companyId: oid(COMPANY), date: new Date(date), total, ...extra });

before(async () => {
  fixture = await openFixtureClient();
  const common = fixture.db(`${prefix}development_common`);
  await common.collection('groups').insertOne({ _id: oid(GROUP), name: 'T', settings: { stats: { openingTime: null } } });
  const user = (id: string, name: string, extra: Document = {}): Document => ({ _id: oid(id), groupId: oid(GROUP), name, surname: 'Test', userName: name.toLowerCase(), ...extra });
  await common.collection('users').insertMany([user(U1, 'Anna'), user(HIDDEN, 'Hide', { settings: { hiddenInStats: true } }), user(COURIER, 'Carlo'), user(COURIER2, 'Dario')]);
  const group = fixture.db(`${prefix}development_${GROUP}`);
  await group.collection('places').insertMany([
    { _id: oid(P1), name: 'Uno', companyId: oid(COMPANY), timezone: 'Europe/Rome', trash: false },
    { _id: oid(P2), name: 'Due', companyId: oid(COMPANY), timezone: 'Europe/Rome', trash: false },
  ]);
  const withUser = (placeId: string, date: string, userId: string, total: number, extra: Document & { cash?: number; electronic?: number; unpaid?: number; products?: Document[] }): Document => {
    const { cash, electronic, unpaid, products, ...rest } = extra;
    return sale({ placeId: oid(placeId), date, total, userId, products: products ?? lines(total), ...(cash === undefined ? {} : { cash }), ...(electronic === undefined ? {} : { electronic }), ...(unpaid === undefined ? {} : { unpaid }), extra: { companyId: oid(COMPANY), ...rest } });
  };
  // November 2026 is CET (UTC+1): 10:00Z is the hour 11, 12:00Z the 13, 19:00Z the 20. The 2nd and the 3rd are the Monday and the Tuesday of one week, the 10th is in the next one.
  await group.collection('sales').insertMany([
    withUser(P1, at('02', 10), U1, 20, { cash: 20, products: lines(18, 2) }), // a tip of 2
    withUser(P1, at('02', 12), U1, 30, { cash: 10, unpaid: 20, ...delivery('delivery', COURIER) }), // 20 unpaid, a delivery
    withUser(P1, at('03', 10), HIDDEN, 40, { electronic: 40, posTerminalId: 'pos1', ...delivery('pickup', COURIER) }), // the hidden operator, a delivery taken away
    withUser(P2, at('03', 19), U1, 50, { cash: 30, posTerminalId: 'pos1', products: lines(47, 3), ...delivery('delivery', COURIER2) }), // 20 that no payment covers: an anomaly; a tip of 3
    withUser(P1, at('10', 10), U1, 5, { cash: 5 }),
    withUser(P1, at('03', 12), U1, 99, { cash: 99, fiscalState: 'canceled' }), // canceled: in no measure
  ]);
  await group.collection('documents').insertMany([
    document('credit-note', P1, at('02', 10), 12),
    document('credit-note', P2, at('03', 10), 5),
    document('invoice', P1, at('03', 10), 40, { fattura_elettronica: { tipo: 'TD24' } }),
    document('invoice', P2, at('02', 10), 15, { fattura_elettronica: { tipo: 'TD24' } }),
    document('invoice', P1, at('02', 10), 99, { fattura_elettronica: { tipo: 'TD01' } }), // an ordinary invoice
  ]);
  await group.collection('logs_rooms').insertMany([
    log(P1, at('02', 10), U1, { operation: 'quantity_change', product: { qt: 1 } }),
    log(P1, at('03', 10), HIDDEN, { operation: 'price_change' }),
    log(P1, at('03', 11), U1, { operation: 'delete_product', product: { qt: 2, price: { taxed: 3 }, sent: true } }),
    log(P2, at('03', 12), U1, { operation: 'delete_product', product: { qt: 1, price: { taxed: 4 }, sent: false } }),
    log(P1, at('10', 10), U1, { operation: 'delete_table', checkout: { finalTotalCheckout: 30, products: [{ sent: true }] } }),
    log(P2, at('10', 11), HIDDEN, { operation: 'auto_delete_table', checkout: { finalTotalCheckout: 15, products: [{ sent: false }] } }),
  ]);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: GROUP, places: 'all' });
const NOW = (): number => Date.parse('2026-12-09T10:00:00Z');

/** Runs one simple query over November 2026. */
async function ask(measures: string[], dimensions: string[]): Promise<QueryResult> {
  const answer = await run(stats.databases, { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'q', measures, dimensions }] }, ctx, 60_000, undefined, NOW);
  return answer.results['q'] as QueryResult;
}

/** The rows as `key|key: value, value`, sorted, so the order of the rows does not matter. */
const cells = (result: { rows: readonly Readonly<Document>[] }, dimensions: string[], measures: string[]): string[] =>
  result.rows.map((row) => `${dimensions.map((dimension) => String(row[dimension])).join('|')}: ${measures.map((measure) => String(row[measure])).join(',')}`).sort();

test('operators by hour: revenue and sales of each operator in each hour, the hidden operator flagged and kept in the totals', async () => {
  const result = await ask(['revenue', 'salesCount'], ['operator', 'hour']);
  assert.deepEqual(cells(result, ['operator', 'hour'], ['revenue', 'salesCount']), [`${U1}|11: 25,2`, `${U1}|13: 30,1`, `${U1}|20: 50,1`, `${HIDDEN}|11: 40,1`]);
  assert.equal(result.rows.find((row) => row['operator'] === HIDDEN)?.['operatorHidden'], true);
  assert.equal(Object.hasOwn(result.rows.find((row) => row['operator'] === U1) as Document, 'operatorHidden'), false);
  assert.deepEqual(result.totals, { revenue: 145, salesCount: 5 });
});

test('tips over time: the tips and their count by day, week and month', async () => {
  assert.deepEqual(cells(await ask(['tips', 'tipsCount'], ['day']), ['day'], ['tips', 'tipsCount']).filter((cell) => !cell.endsWith(' 0,0')), ['2026-11-02: 2,1', '2026-11-03: 3,1']);
  assert.deepEqual(cells(await ask(['tips', 'tipsCount'], ['week']), ['week'], ['tips', 'tipsCount']), ['2026-11-02: 5,2', '2026-11-09: 0,0']);
  assert.deepEqual(cells(await ask(['tips', 'tipsCount'], ['month']), ['month'], ['tips', 'tipsCount']), ['2026-11: 5,2']);
});

test('change logs over time: the six log measures by day, week and month', async () => {
  const measures = ['logQuantityChanges', 'logPriceChanges', 'logDeletedProductsSentCount', 'logDeletedProductsUnsentCount', 'logDeletedTablesSentCount', 'logDeletedTablesUnsentCount'];
  assert.deepEqual(cells(await ask(measures, ['day']), ['day'], measures), ['2026-11-02: 1,0,0,0,0,0', '2026-11-03: 0,1,1,1,0,0', '2026-11-10: 0,0,0,0,1,1']);
  assert.deepEqual(cells(await ask(measures, ['week']), ['week'], measures), ['2026-11-02: 1,1,1,1,0,0', '2026-11-09: 0,0,0,0,1,1']);
  assert.deepEqual(cells(await ask(measures, ['month']), ['month'], measures), ['2026-11: 1,1,1,1,1,1']);
});

test('unpaid over time, by place and by operator: the unpaid amount beside the revenue', async () => {
  assert.deepEqual(cells(await ask(['unpaid', 'revenue'], ['month']), ['month'], ['unpaid', 'revenue']), ['2026-11: 20,145']);
  assert.deepEqual(cells(await ask(['unpaid', 'revenue'], ['day']), ['day'], ['unpaid', 'revenue']), ['2026-11-02: 20,50', '2026-11-03: 0,90', '2026-11-10: 0,5']);
  assert.deepEqual(cells(await ask(['unpaid', 'revenue'], ['place']), ['place'], ['unpaid', 'revenue']), [`${P1}: 20,95`, `${P2}: 0,50`]);
  assert.deepEqual(cells(await ask(['unpaid', 'revenue'], ['operator']), ['operator'], ['unpaid', 'revenue']), [`${U1}: 20,105`, `${HIDDEN}: 0,40`]);
});

test('payment anomalies over time, by place and by operator: the sales whose payments do not cover the total', async () => {
  assert.deepEqual(cells(await ask(['paymentAnomalies', 'salesCount'], ['week']), ['week'], ['paymentAnomalies', 'salesCount']), ['2026-11-02: 1,4', '2026-11-09: 0,1']);
  assert.deepEqual(cells(await ask(['paymentAnomalies', 'salesCount'], ['place']), ['place'], ['paymentAnomalies', 'salesCount']), [`${P1}: 0,4`, `${P2}: 1,1`]);
  assert.deepEqual(cells(await ask(['paymentAnomalies', 'salesCount'], ['operator']), ['operator'], ['paymentAnomalies', 'salesCount']), [`${U1}: 1,4`, `${HIDDEN}: 0,1`]);
});

test('credit notes and deferred invoices over time and by place: the document level, on its own, with an ordinary invoice left out', async () => {
  const measures = ['creditNotesAmount', 'creditNotesCount', 'deferredInvoicesAmount', 'deferredInvoicesCount'];
  assert.deepEqual(cells(await ask(measures, ['month']), ['month'], measures), ['2026-11: 17,2,55,2']);
  assert.deepEqual(cells(await ask(measures, ['day']), ['day'], measures), ['2026-11-02: 12,1,15,1', '2026-11-03: 5,1,40,1']);
  assert.deepEqual(cells(await ask(measures, ['week']), ['week'], measures), ['2026-11-02: 17,2,55,2']);
  assert.deepEqual(cells(await ask(measures, ['place']), ['place'], measures), [`${P1}: 12,1,40,1`, `${P2}: 5,1,15,1`]);
});

test('the electronic takings by POS terminal, alone and by terminal and place (the reads of the terminals tab)', async () => {
  assert.deepEqual(cells(await ask(['electronic'], ['posTerminal']), ['posTerminal'], ['electronic']), ['null: 0', 'pos1: 40']);
  assert.deepEqual(cells(await ask(['electronic'], ['posTerminal', 'place']), ['posTerminal', 'place'], ['electronic']), [`null|${P1}: 0`, `pos1|${P1}: 40`, `pos1|${P2}: 0`]);
});

test('delivery users: the sales, revenue and average ticket of each courier, the sales with no delivery under none', async () => {
  const result = await ask(['salesCount', 'revenue', 'averageTicket'], ['deliveryUser']);
  assert.deepEqual(cells(result, ['deliveryUser'], ['salesCount', 'revenue', 'averageTicket']), [`${COURIER}: 2,70,35`, `${COURIER2}: 1,50,50`, 'null: 2,25,12.5']);
});

test('order type by hour: the sales and revenue of each type of order in each hour', async () => {
  const result = await ask(['salesCount', 'revenue'], ['orderType', 'hour']);
  assert.deepEqual(cells(result, ['orderType', 'hour'], ['salesCount', 'revenue']), ['delivery|13: 1,30', 'delivery|20: 1,50', 'null|11: 2,25', 'pickup|11: 1,40']);
});
