import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import type { AdvancedAnswer, ReportBlock, ReportItem, ReportRow } from '../../src/advanced/blocks.ts';
import { prepareAdvanced } from '../../src/advanced/execute.ts';
import { parseAdvancedRequest as parseAdvancedRequestWith } from '../../src/advanced/schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseAdvancedRequest = (body: Record<string, unknown>): ReturnType<typeof parseAdvancedRequestWith> => parseAdvancedRequestWith(body, 'full');
import { createRouter } from '../../src/http/router.ts';
import type { Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { createRoutes } from '../../src/routes.ts';
import { ProcessBudget } from '../../src/semantic/merge.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { allLines, call, callBytes, postStream, receiveFile } from '../helpers/harness.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { S10, seedSt10Fixture } from '../helpers/st10-fixture.ts';
import { unzip } from '../helpers/unzip.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
let server: StatsServer;
let base: string;
const clock = { now: Date.parse(NOW) };

before(async () => {
  fixture = await openFixtureClient();
  await seedSt10Fixture(fixture, prefix);
  stats = await openStats(prefix);
  server = createStatsServer({
    router: createRouter(createRoutes(stats.databases, { queryMaxTimeMs: 60_000 }, () => clock.now) as Route[]),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${String(await server.listen(0, '127.0.0.1'))}`;
});
after(async () => {
  await server.close(1000);
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = (overrides = {}): ReturnType<typeof context> => context({ groupId: S10.group, ...overrides });
const period = { from: '2026-05-04', to: '2026-05-05' };

/** Runs the advanced report in the process. */
async function report(body: Record<string, unknown> = {}, sliceDays: number | undefined = undefined, now: number = clock.now, maxGroups: number | undefined = undefined, maxInjected: number | undefined = undefined): Promise<AdvancedAnswer> {
  const prepared = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest({ ...period, ...body }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => now, pool: new ProcessBudget(), sliceDays, maxGroups, maxInjected });
  return prepared.run();
}
const item = (block: ReportBlock, id: string): ReportItem => block.items.find((entry) => entry.id === id) as ReportItem;
const row = (block: ReportBlock, id: string, key: string | null = null): ReportRow => item(block, id).rows.find((entry) => entry.key === key) as ReportRow;
const value = (block: ReportBlock, id: string, measure: string, key: string | null = null): number | undefined => row(block, id, key).values[measure];

test('the grand total, the companies and the places: every number from the exact sums of its own level', async () => {
  const answer = await report({ logs: true });
  const { grand, companies, places } = answer.blocks;
  assert.deepEqual(item(grand, 'sales').rows[0]?.values, { revenue: 55, salesCount: 5, averageTicket: 11 });
  assert.deepEqual(item(grand, 'settlement').rows[0]?.values, { revenue: 55, unpaid: 0, collected: 55 });
  assert.deepEqual(item(grand, 'canceled').rows[0]?.values, { canceledAmount: 7, canceledCount: 1 });
  assert.deepEqual(item(grand, 'taxTotals').rows[0]?.values, { taxable: 50, tax: 5 });
  assert.deepEqual(item(grand, 'creditNotes').rows[0]?.values, { creditNotesAmount: 5, creditNotesCount: 1 });
  assert.deepEqual(item(grand, 'deferredInvoices').rows[0]?.values, { deferredInvoicesAmount: 40, deferredInvoicesCount: 1 });
  // companies: the average is 43 / 4, not the average of the averages
  assert.deepEqual(companies.map((company) => [company.id, company.label, value(company.block, 'sales', 'revenue'), value(company.block, 'sales', 'salesCount'), value(company.block, 'sales', 'averageTicket')]), [
    [S10.alfa, 'Alfa', 43, 4, 10.75],
    [S10.beta, 'Beta', 12, 1, 12],
  ]);
  assert.deepEqual(places.map((place) => [place.id, place.name, place.companyId, value(place.block, 'sales', 'revenue'), value(place.block, 'sales', 'averageTicket')]), [
    [S10.p1, 'Uno', S10.alfa, 35, 11.67],
    [S10.p2, 'Due', S10.alfa, 8, 8],
    [S10.p3, 'Tre', S10.beta, 12, 12],
  ]);
  // the places add up to the company and the companies to the grand total, for every additive number of every item
  const additive = (block: ReportBlock): Array<[string, string | null, string, number]> =>
    block.items.flatMap((entry) => entry.rows.flatMap((one) => entry.columns.filter((measure) => !/average/.test(measure)).map((measure): [string, string | null, string, number] => [entry.id, one.key, measure, one.values[measure] as number])));
  const sum = (blocks: ReportBlock[]): Map<string, number> => {
    const total = new Map<string, number>();
    for (const block of blocks) {
      for (const [id, key, measure, number] of additive(block)) {
        total.set(`${id}|${String(key)}|${measure}`, Math.round(((total.get(`${id}|${String(key)}|${measure}`) ?? 0) + number) * 100) / 100);
      }
    }
    return total;
  };
  const exactItems = new Set(['sales', 'settlement', 'covers', 'tips', 'discounts', 'refunds', 'canceled', 'taxTotals', 'documentTypes', 'paymentMethods', 'channels', 'operatorsTakings', 'creditNotes', 'deferredInvoices', 'logs']);
  const comparable = (map: Map<string, number>): Array<[string, number]> => [...map].filter(([key]) => exactItems.has(key.split('|')[0] as string)).sort();
  assert.deepEqual(comparable(sum(places.map((place) => place.block))), comparable(sum(companies.map((company) => company.block))));
  assert.deepEqual(comparable(sum(companies.map((company) => company.block))), comparable(sum([grand])));
});

test('the items by dimension: channels, rooms with their names, the operators of every role, the kinds, the rates', async () => {
  const { grand, places } = (await report()).blocks;
  assert.deepEqual(item(grand, 'channels').rows.map((one) => [one.key, one.values['salesCount'], one.values['revenue']]), [['counter', 3, 25], ['delivery', 1, 20], ['table', 1, 10]]);
  // the room is named by the place that has it; a sale without a room is the row with no key
  assert.deepEqual(item(grand, 'rooms').rows.map((one) => [one.key, one.label, one.values['revenue']]), [[null, null, 45], ['r1', 'Sala 1', 10]]);
  assert.deepEqual(item(grand, 'operatorsTakings').rows.map((one) => [one.key, one.label, one.hidden ?? false, one.values['salesCount'], one.values['revenue']]), [
    [S10.u1, 'Rossi Mario', false, 3, 38],
    [S10.u2, 'Verdi Luca', false, 1, 5],
    [S10.hidden, null, true, 1, 12],
  ]);
  assert.deepEqual(item(grand, 'operatorsTable').rows.map((one) => [one.key, one.label, one.values['revenue']]), [[null, null, 45], [S10.u2, 'Verdi Luca', 10]]);
  assert.deepEqual(item(grand, 'operatorsDelivery').rows.map((one) => [one.key, one.label, one.values['revenue']]), [[null, null, 35], [S10.u3, 'Neri Sara', 20]]);
  assert.deepEqual(item(grand, 'operatorsSent').rows.map((one) => [one.key, one.values]), [[null, { lineRevenue: 55, commission: 0 }]]);
  assert.deepEqual(item(grand, 'productKinds').rows.map((one) => [one.key, one.values]), [['other', { lineRevenue: 55, quantity: 7 }]]);
  assert.equal(item(grand, 'tgm'), undefined); // no line of tobacco, games or monopoly: the item is not there
  assert.deepEqual(item(grand, 'vat').rows.map((one) => [one.key, one.values]), [
    ['10', { lineRevenue: 13, lineNet: 11.82, lineTax: 1.18 }],
    ['22', { lineRevenue: 42, lineNet: 34.43, lineTax: 7.57 }],
  ]);
  assert.deepEqual(item(grand, 'documentTypes').rows[0]?.values, { salesCount: 5, revenue: 55, cash: 50, electronic: 5, cheque: 0, tickets: 0, unpaid: 0, fidelityCredit: 0 });
  assert.deepEqual(item(grand, 'paymentMethods').rows.map((one) => [one.key, one.values['paymentAmount']]), [['cash', 50], ['electronic', 5]]);
  // the same room id in another place is another room: in the block of place 2 nothing is sold in it, in the place 1 block it is "Sala 1"
  assert.equal(row(places[0]?.block as ReportBlock, 'rooms', 'r1').label, 'Sala 1');
});

test('the reconciliation with the sale totals: shown only when the lines and the sales disagree, from the totals of the lines', async () => {
  const { grand, places, companies } = (await report()).blocks;
  // 50.00 taxable and 5.00 tax in the sales, 46.24 and 8.76 in the lines (not the sum of the rounded rows: 46.25)
  assert.deepEqual(item(grand, 'taxReconciliation').rows[0]?.values, { taxableDifference: 3.76, taxDifference: -3.76 });
  assert.deepEqual(item(places[0]?.block as ReportBlock, 'taxReconciliation').rows[0]?.values, { taxableDifference: 2.68, taxDifference: -2.68 });
  assert.equal(item(places[1]?.block as ReportBlock, 'taxReconciliation'), undefined); // the sales and the lines agree there
  assert.equal(item((companies[0] as { block: ReportBlock }).block, 'taxReconciliation') !== undefined, true);
});

test('the categories and the products of every place, and the logs of the rooms', async () => {
  const { blocks, logs } = await report({ categories: true, products: true, logs: true });
  const [one, two, three] = blocks.places;
  assert.deepEqual(one?.categories?.rows.map((entry) => [entry.key, entry.label, entry.level, entry.values]), [[S10.cat, 'Tutto', 0, { lineRevenue: 35, quantity: 4 }]]);
  assert.deepEqual(one?.products?.rows.map((entry) => [entry.key, entry.label, entry.code, entry.name, entry.values]), [
    [S10.pa, 'PA - Prodotto A', 'PA', 'Prodotto A', { lineRevenue: 30, quantity: 3 }],
    [S10.pb, 'PB - Prodotto B', 'PB', 'Prodotto B', { lineRevenue: 5, quantity: 1 }],
  ]);
  assert.equal(two?.categories?.rows[0]?.values['lineRevenue'], 8);
  assert.equal(three?.products?.rows.length, 1);
  assert.deepEqual(item((one as { block: ReportBlock }).block, 'logs').rows[0]?.values, {
    logQuantityChanges: 1, logPriceChanges: 2, logDeletedProductsSentCount: 1, logDeletedProductsSentAmount: 6, logDeletedProductsUnsentCount: 1, logDeletedProductsUnsentAmount: 4,
    logDeletedTablesSentCount: 0, logDeletedTablesSentAmount: 0, logDeletedTablesUnsentCount: 0, logDeletedTablesUnsentAmount: 0, logDeletedTablesPrebillingAmount: 0, logDiscountOnTotal: 2,
    logDeliveryDeletedCount: 1, logDeliveryDeletedAmount: 9, logDeliveryDeletedProductsCount: 1, logDeliveryDeletedProductsAmount: 6,
  });
  // a quantity that is not a number is worth nothing, the event is still counted
  assert.deepEqual([value((two as { block: ReportBlock }).block, 'logs', 'logDeletedProductsSentCount'), value((two as { block: ReportBlock }).block, 'logs', 'logDeletedProductsSentAmount')], [1, 0]);
  const beta = (blocks.companies[1] as { block: ReportBlock }).block;
  assert.deepEqual(item(beta, 'logs').rows[0]?.values, {
    logQuantityChanges: 0, logPriceChanges: 0, logDeletedProductsSentCount: 0, logDeletedProductsSentAmount: 0, logDeletedProductsUnsentCount: 0, logDeletedProductsUnsentAmount: 0,
    logDeletedTablesSentCount: 1, logDeletedTablesSentAmount: 30, logDeletedTablesUnsentCount: 2, logDeletedTablesUnsentAmount: 15, logDeletedTablesPrebillingAmount: 30, logDiscountOnTotal: 0,
    logDeliveryDeletedCount: 0, logDeliveryDeletedAmount: 0, logDeliveryDeletedProductsCount: 0, logDeliveryDeletedProductsAmount: 0,
  });
  assert.equal(value(blocks.grand, 'logs', 'logDeletedProductsSentCount'), 2);
  assert.deepEqual(logs, { included: true, retentionDays: 30, beyondRetention: false });
  // the period starts before the days the logs are kept
  assert.equal((await report({ logs: true }, undefined, Date.parse('2026-07-01T00:00:00Z'))).logs.beyondRetention, true);
  assert.equal((await report({}, undefined, Date.parse('2026-07-01T00:00:00Z'))).logs.beyondRetention, false);
  assert.equal((await report()).blocks.grand.items.some((entry) => entry.id === 'logs'), false);
});

test('the days: a block per place and day with something in it; the days of a place add up to the place', async () => {
  const answer = await report({ days: true });
  const days = answer.blocks.days as NonNullable<AdvancedAnswer['blocks']['days']>;
  assert.deepEqual(days.map((entry) => [entry.place, entry.day]), [[S10.p1, '2026-05-04'], [S10.p1, '2026-05-05'], [S10.p2, '2026-05-04'], [S10.p3, '2026-05-05']]);
  assert.deepEqual(days.map((entry) => [value(entry.block, 'sales', 'revenue'), value(entry.block, 'sales', 'salesCount'), value(entry.block, 'sales', 'averageTicket')]), [[30, 2, 15], [5, 1, 5], [8, 1, 8], [12, 1, 12]]);
  assert.equal(value(days[1]?.block as ReportBlock, 'canceled', 'canceledAmount'), 7);
  assert.equal(value(days[0]?.block as ReportBlock, 'creditNotes', 'creditNotesAmount'), 5);
  assert.equal(row(days[0]?.block as ReportBlock, 'channels', 'delivery').values['revenue'], 20);
  // the place blocks are the same with or without the days (they come from the same exact sums)
  assert.deepEqual(answer.blocks.places, (await report({})).blocks.places);
  assert.deepEqual(answer.blocks.grand, (await report({})).blocks.grand);
  const noDays = await report({});
  assert.equal(noDays.blocks.days, undefined);
});

test('a period read in slices of a day gives the same answer as one read', async () => {
  const body = { days: true, categories: true, products: true, logs: true };
  assert.deepEqual(await report(body, 1), await report(body, 1000));
});

test('the filters: operators narrow the sales and the logs and leave out the documents; customers narrow the sales', async () => {
  const operators = await report({ filters: { operators: [S10.u2] }, logs: true });
  assert.deepEqual(operators.omitted, ['creditNotes', 'deferredInvoices']);
  assert.equal(item(operators.blocks.grand, 'creditNotes'), undefined);
  assert.equal(value(operators.blocks.grand, 'sales', 'revenue'), 5);
  assert.deepEqual(operators.meta.filters?.operators, ['Verdi Luca']);
  // the logs of the operation of that user only: 1 quantity change, 1 price change, the others are not counted as products
  assert.equal(value(operators.blocks.grand, 'logs', 'logQuantityChanges'), 1);
  assert.equal(value(operators.blocks.grand, 'logs', 'logPriceChanges'), 1);
  const customers = await report({ filters: { customers: [S10.customerA, S10.customerB] } });
  assert.equal(value(customers.blocks.grand, 'sales', 'revenue'), 15);
  assert.equal(value(customers.blocks.grand, 'sales', 'salesCount'), 2);
  assert.equal(customers.meta.filters?.customers, 2);
  assert.deepEqual(customers.omitted, ['creditNotes', 'deferredInvoices']);
  assert.equal(value((await report({ filters: { customers: [S10.customerA] } })).blocks.grand, 'sales', 'revenue'), 10);
});

test('a perimeter with nothing to read answers every item with zeros', async () => {
  const empty = await report({ from: '2026-04-01', to: '2026-04-02', days: true });
  assert.equal(value(empty.blocks.grand, 'sales', 'revenue'), 0);
  assert.deepEqual(empty.blocks.days, []);
  assert.equal(item(empty.blocks.grand, 'channels').rows.length, 0);
});

test('the generic layer: lineTax, collected, the users of the table and of the delivery, the rooms and the customers filter', async () => {
  const { results } = await run(stats.databases, { ...period, queries: [
    { id: 'rates', measures: ['lineRevenue', 'lineNet', 'lineTax'], dimensions: ['taxRate'] },
    { id: 'table', measures: ['revenue'], dimensions: ['tableUser'] },
    { id: 'delivery', measures: ['revenue', 'collected'], dimensions: ['deliveryUser'] },
    { id: 'rooms', measures: ['revenue'], dimensions: ['place', 'room'], sort: { measure: 'revenue', direction: 'desc' } },
    { id: 'roomsOnly', measures: ['revenue'], dimensions: ['room'] },
  ] }, ctx());
  assert.deepEqual(results['rates']?.rows.map((one) => [one['taxRate'], one['lineTax']]), [[22, 7.57], [10, 1.18]]);
  assert.equal(results['rates']?.totals['lineTax'], 8.76);
  assert.deepEqual(results['table']?.rows.map((one) => [one['tableUser'], one['tableUserLabel'], one['revenue']]), [[null, undefined, 45], [S10.u2, 'Verdi Luca', 10]]);
  assert.deepEqual(results['delivery']?.rows.map((one) => [one['deliveryUserLabel'], one['collected']]), [[undefined, 35], ['Neri Sara', 20]]);
  // with the place in the query the room is named by its own place; where nothing was sold in a room there is no row of it
  assert.deepEqual(results['rooms']?.rows.map((one) => [one['placeLabel'], one['room'], one['roomLabel']]), [['Uno', null, undefined], ['Tre', null, undefined], ['Uno', 'r1', 'Sala 1'], ['Due', null, undefined]]);
  assert.equal(results['roomsOnly']?.rows.find((one) => one['room'] === 'r1')?.['roomLabel'], 'Sala 1');
  const filtered = await run(stats.databases, { ...period, filters: { customers: [S10.customerA] }, queries: [{ id: 'a', measures: ['revenue', 'salesCount'] }] }, ctx());
  assert.deepEqual(filtered.results['a']?.totals, { revenue: 10, salesCount: 1 });
  const lines = await run(stats.databases, { ...period, filters: { customers: [S10.customerB] }, queries: [{ id: 'l', measures: ['lineRevenue'] }] }, ctx());
  assert.equal(lines.results['l']?.totals['lineRevenue'], 5);
});

test('the log level of the generic query: measures by place and day, the operator named, the combinations and filters refused', async () => {
  const { results } = await run(stats.databases, { ...period, queries: [
    { id: 'byUser', measures: ['logPriceChanges', 'logDeletedProductsSentAmount'], dimensions: ['operator'], sort: { measure: 'logPriceChanges', direction: 'desc' } },
    { id: 'byDay', measures: ['logDiscountOnTotal'], dimensions: ['place', 'day'] },
  ] }, ctx());
  assert.deepEqual(results['byUser']?.rows.map((one) => [one['operatorLabel'], one['logPriceChanges'], one['logDeletedProductsSentAmount']]), [['Rossi Mario', 1, 6], ['Verdi Luca', 1, 0]]);
  assert.equal(results['byDay']?.totals['logDiscountOnTotal'], 2);
  const refuse = async (body: Record<string, unknown>): Promise<unknown> => run(stats.databases, { ...period, ...body }, ctx()).then(() => 'accepted', (error: { details?: unknown }) => error.details);
  assert.deepEqual(await refuse({ queries: [{ id: 'x', measures: ['logPriceChanges'], dimensions: ['device'] }] }), [{ field: 'queries.0.dimensions', issue: 'notForLogs' }]);
  assert.deepEqual(await refuse({ filters: { customers: [S10.customerA] }, queries: [{ id: 'x', measures: ['logPriceChanges'] }] }), [{ field: 'filters.customers', issue: 'notForLogs' }]);
  assert.deepEqual(await refuse({ filters: { customers: [S10.customerA] }, queries: [{ id: 'x', measures: ['creditNotesAmount'] }] }), [{ field: 'filters.customers', issue: 'notForDocuments' }]);
  assert.deepEqual(await refuse({ filters: { customers: [S10.customerA] }, queries: [{ id: 'x', measures: ['winsAmount'] }] }), [{ field: 'filters.customers', issue: 'notForWins' }]);
  assert.equal(await refuse({ filters: { operators: [S10.u1] }, queries: [{ id: 'x', measures: ['logPriceChanges'] }] }), 'accepted');
});

test('POST /internal/v1/advanced-report, its stream and its exports on the real routes', async () => {
  const path = '/internal/v1/advanced-report';
  const body = JSON.stringify({ ...period, days: true, categories: true, logs: true });
  const send = (target: string, payload: string) => call({ base, clock }, target, { body: payload, token: { target, body: payload, ctx: { groupId: S10.group, places: 'all' } } });
  const answer = await send(path, body);
  assert.equal(answer.status, 200);
  const data = (answer.json as { data: AdvancedAnswer }).data;
  assert.equal(value(data.blocks.grand, 'sales', 'revenue'), 55);
  assert.equal(data.blocks.days?.length, 4);
  // the scope comes from the token
  const scoped = await call({ base, clock }, path, { body, token: { target: path, body, ctx: { groupId: S10.group, places: [S10.p2] } } });
  assert.equal(value((scoped.json as { data: AdvancedAnswer }).data.blocks.grand, 'sales', 'revenue'), 8);
  assert.equal((await send(path, JSON.stringify({ ...period, places: [S10.p1], hidden: 1 }))).status, 422);
  // the stream
  const lines = await allLines(await postStream({ base, clock }, `${path}/stream`, body, { ctx: { groupId: S10.group, places: 'all' } }));
  assert.equal(lines[0]?.['type'], 'progress');
  assert.equal(lines[lines.length - 1]?.['type'], 'result');
  // the exports: CSV in long format
  const exportBody = JSON.stringify({ format: 'csv', query: { ...period, days: true, categories: true, logs: true }, report: { anything: 1 } });
  const csv = await callBytes({ base, clock }, `${path}/export`, { body: exportBody, token: { target: `${path}/export`, body: exportBody, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(csv.status, 200);
  const text = csv.body.toString('utf8');
  assert.ok(text.includes('"Azienda";"Punto vendita";"Giorno";"Voce";"Valore";"Aliquota"'));
  assert.ok(text.includes('"Totale";"";"";"Venduto › Venduto";55,00;'));
  assert.ok(text.includes('"Alfa";"Uno";"04/05/26";"Canali › Consegna › Venduto";20,00;'));
  assert.ok(text.includes('"Beta";"Totale";"";"Fatture differite (TD24) › Importo fatture differite";40,00;'));
  assert.ok(text.includes('"Imponibile e IVA per aliquota › 22% › IVA";7,57;22'));
  assert.ok(text.includes('"Categorie › Tutto › Venduto";35,00;'));
  assert.ok(text.includes('"Rossi Mario"') === false && text.includes('Operatori per incasso › Rossi Mario › Venduto'));
  assert.ok(text.includes('Operatori per incasso › (sconosciuto) › Venduto'));
  assert.ok(!text.includes(S10.hidden));
  // XLSX and PDF
  const xlsxBody = JSON.stringify({ format: 'xlsx', query: { ...period } });
  const xlsx = await callBytes({ base, clock }, `${path}/export`, { body: xlsxBody, token: { target: `${path}/export`, body: xlsxBody, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(xlsx.status, 200);
  assert.ok((unzip(xlsx.body).get('xl/worksheets/sheet1.xml') as Buffer).toString().includes('Venduto › Venduto'));
  const pdfBody = JSON.stringify({ format: 'pdf', query: { ...period, logs: true } });
  const pdf = await callBytes({ base, clock }, `${path}/export`, { body: pdfBody, token: { target: `${path}/export`, body: pdfBody, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  // the export stream
  const fileLines = await allLines(await postStream({ base, clock }, `${path}/export/stream`, exportBody, { ctx: { groupId: S10.group, places: 'all' } }));
  const received = receiveFile(fileLines);
  assert.equal(received.contentType, 'text/csv; charset=utf-8');
  assert.equal(received.bytes.toString('utf8'), text);
  assert.ok(received.others.length > 0 && received.others.every((line) => line['type'] === 'progress'));
  // invalid exports and an unknown place
  const refused = await callBytes({ base, clock }, `${path}/export`, { body: JSON.stringify({ format: 'docx', query: { ...period, days: 'yes' } }), token: { target: `${path}/export`, body: JSON.stringify({ format: 'docx', query: { ...period, days: 'yes' } }), ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(refused.status, 422);
  assert.deepEqual((JSON.parse(refused.body.toString()) as { error: { details: unknown } }).error.details, [{ field: 'format', issue: 'unknown' }, { field: 'query.days', issue: 'type' }]);
  const streamRefused = await postStream({ base, clock }, `${path}/export/stream`, JSON.stringify({ format: 'csv', query: { ...period, places: [S10.p1] } }), { ctx: { groupId: S10.group, places: [S10.p2] } });
  assert.equal(streamRefused.status, 404);
});

test('the routes: a file too large is 503, a writer that fails is not hidden, a refusal before the stream gives the slot back, no slot is 503 BUSY', async () => {
  const { createAdvancedRoutes } = await import('../../src/advanced/route.ts');
  const { ExportSlots } = await import('../../src/export/slots.ts');
  const { ExportTooLargeError } = await import('../../src/export/model.ts');
  const slots = new ExportSlots(1);
  let mode: 'large' | 'broken' | 'ok' = 'large';
  const routes = createAdvancedRoutes(stats.databases, {
    config: { queryMaxTimeMs: 60_000 },
    now: () => clock.now,
    pool: new ProcessBudget(),
    slots,
    render: async () => {
      if (mode === 'large') {
        throw new ExportTooLargeError();
      }
      if (mode === 'broken') {
        throw new Error('writer broke');
      }
      return Buffer.from('file');
    },
  });
  const handler = (path: string) => (routes.find((route) => route.path === path) as Route).handler;
  const input = (body: Record<string, unknown>, places: 'all' | string[] = 'all') => ({ context: ctx({ places }), body, signal: new AbortController().signal, requestId: 'r1' });
  const body = { format: 'pdf', query: period };
  await assert.rejects(handler('/internal/v1/advanced-report/export')(input(body)), { status: 503, code: 'STATS_TOO_HEAVY' });
  mode = 'broken';
  await assert.rejects(handler('/internal/v1/advanced-report/export')(input(body)), { message: 'writer broke' });
  // the slot came back every time: another export can start
  mode = 'ok';
  const file = (await handler('/internal/v1/advanced-report/export')(input(body))) as { body: Buffer };
  assert.equal(file.body.toString(), 'file');
  // the stream: a failing writer is an error line, a missing place is refused before the stream and gives the slot back
  mode = 'large';
  const stream = (await handler('/internal/v1/advanced-report/export/stream')(input(body))) as { produce: (emit: (line: unknown) => void, signal: AbortSignal) => Promise<void> };
  await assert.rejects(stream.produce(() => undefined, new AbortController().signal), { status: 503, code: 'STATS_TOO_HEAVY' });
  await assert.rejects(handler('/internal/v1/advanced-report/export/stream')(input({ format: 'pdf', query: { ...period, places: [S10.p1] } }, [S10.p2])), { status: 404 });
  // a taken slot: BUSY before anything is read
  const held = slots.reserve();
  await assert.rejects(handler('/internal/v1/advanced-report/export')(input(body)), { status: 503, code: 'BUSY' });
  held();
  // a report without a pool and a request id of its own still runs
  const prepared = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest(period), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now });
  assert.equal(value((await prepared.run()).blocks.grand, 'sales', 'revenue'), 55);
});

test('the report in English: the names of the closed lists and the header lines of the filters', async () => {
  const body = JSON.stringify({ format: 'csv', query: { ...period, filters: { customers: [S10.customerA] }, logs: false } });
  const target = '/internal/v1/advanced-report/export';
  const answer = await callBytes({ base, clock }, target, { body, token: { target, body, ctx: { groupId: S10.group, places: 'all', lang: 'en' } } });
  const text = answer.body.toString('utf8');
  assert.ok(text.includes('"Customers";"1"'));
  assert.ok(text.includes('"Total";"";"";"Sales › Sales";10.00;'));
  assert.ok(text.includes('Document types › Receipt › Receipts'));
  assert.ok(text.includes('Credit notes and deferred invoices cannot be narrowed'));
});

test('the days place by place: the keys budget is that of a pass, a place that passes it alone is read in parts, the answer does not change', async () => {
  const body = { days: true };
  const whole = await report(body);
  // a budget the whole request could never fit: every place is its own pass, and place 1 (two days) is read a day at a time
  const events: Array<{ done: number; total: number }> = [];
  const prepared = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest({ ...period, ...body }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now, maxGroups: 80 });
  const parts = await prepared.run((progress) => events.push(progress));
  assert.deepEqual(parts, whole);
  assert.deepEqual(events[0], { done: 0, total: 3000 });
  assert.deepEqual(events[events.length - 1], { done: 4000, total: 4000 }); // three places and one split
  assert.ok(events.every((event) => event.done <= event.total));
  // a single day that passes the budget is refused, as every request is
  await assert.rejects(report(body, undefined, clock.now, 20), { status: 503, code: 'STATS_TOO_HEAVY' });
  // the hours that narrow the first and the last day stay with their part
  const narrowed = { ...body, fromTime: '09:00', toTime: '11:00' };
  assert.deepEqual(await report(narrowed, undefined, clock.now, 80), await report(narrowed));
});

test('the blocks of the days go to the sink place by place and stay out of the answer', async () => {
  const prepared = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest({ ...period, days: true }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now });
  const sunk: string[][] = [];
  const answer = await prepared.run(undefined, (blocks) => void sunk.push(blocks.map((block) => `${block.place.slice(0, 2)}|${block.day}`)));
  assert.deepEqual(sunk, [['a1|2026-05-04', 'a1|2026-05-05'], ['a2|2026-05-04'], ['a3|2026-05-05']]);
  assert.equal(answer.blocks.days, undefined);
  assert.deepEqual([...prepared.companies], [[S10.alfa, 'Alfa'], [S10.beta, 'Beta']]);
  assert.deepEqual([prepared.companyLabel(S10.alfa), prepared.companyLabel(null), prepared.companyLabel('f'.repeat(24))], ['Alfa', '(sconosciuto)', '(sconosciuto)']);
  assert.deepEqual([prepared.placeLabel({ id: 'x', name: 'Uno', companyId: null }), prepared.placeLabel({ id: 'x', name: null, companyId: null })], ['Uno', '(sconosciuto)']);
  // a report that was aborted stops before the next place
  const stopping = new AbortController();
  const again = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest({ ...period, days: true }), maxTimeMs: 60_000, signal: stopping.signal, now: () => clock.now });
  await assert.rejects(again.run(undefined, () => stopping.abort()));
});

test('the page asks the days for a short period only; the files for any', async () => {
  const path = '/internal/v1/advanced-report';
  const long = JSON.stringify({ from: '2026-01-01', to: '2026-05-05', days: true });
  const refused = await call({ base, clock }, path, { body: long, token: { target: path, body: long, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(refused.status, 422);
  assert.deepEqual((refused.json as { error: { details: unknown } }).error.details, [{ field: 'days', issue: 'tooManyDays' }]);
  const without = JSON.stringify({ from: '2026-01-01', to: '2026-05-05' });
  assert.equal((await call({ base, clock }, path, { body: without, token: { target: path, body: without, ctx: { groupId: S10.group, places: 'all' } } })).status, 200);
  const file = JSON.stringify({ format: 'csv', query: { from: '2026-01-01', to: '2026-05-05', days: true } });
  const exported = await callBytes({ base, clock }, `${path}/export`, { body: file, token: { target: `${path}/export`, body: file, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(exported.status, 200);
  assert.ok(exported.body.toString('utf8').includes('"Alfa";"Uno";"04/05/26";"Vendite'.replace('Vendite', 'Canali › Consegna › Venduto')));
});

test('a period that leaves nothing to read (the hours cut it away) gives every pass and the final merge an empty answer', async () => {
  const empty = await report({ from: '2026-05-04', to: '2026-05-04', fromTime: '12:00', toTime: '11:00', days: true });
  assert.deepEqual(empty.blocks.days, []);
  assert.equal(value(empty.blocks.grand, 'sales', 'revenue'), 0);
  // the files of such a period have the lines above the table only
  const path = '/internal/v1/advanced-report/export';
  const body = JSON.stringify({ format: 'csv', query: { from: '2026-04-01', to: '2026-04-02', days: true } });
  const file = await callBytes({ base, clock }, path, { body, token: { target: path, body, ctx: { groupId: S10.group, places: 'all' } } });
  assert.equal(file.status, 200);
  assert.ok(file.body.toString('utf8').includes('"Totale";"";"";"Venduto › Venduto";0,00;'));
  assert.ok(!file.body.toString('utf8').includes('04/05/26'));
});

test('a streamed export: many chunks reassemble to the bytes of the file answered whole; a file over the cap is an error line', async () => {
  const { createAdvancedRoutes } = await import('../../src/advanced/route.ts');
  const { ExportSlots } = await import('../../src/export/slots.ts');
  const make = (extra: Record<string, unknown>): Route => createAdvancedRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots: new ExportSlots(), render: async () => Buffer.from('%PDF-x'), ...extra }).find((route) => route.path === '/internal/v1/advanced-report/export/stream') as Route;
  const input = (body: Record<string, unknown>) => ({ context: ctx(), body, signal: new AbortController().signal, requestId: 'r' });
  const collect = async (route: Route, body: Record<string, unknown>): Promise<Array<Record<string, unknown>>> => {
    const result = (await route.handler(input(body))) as { produce: (emit: (line: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void> };
    const lines: Array<Record<string, unknown>> = [];
    await result.produce((line) => void lines.push(line), new AbortController().signal);
    return lines;
  };
  for (const format of ['csv', 'xlsx'] as const) {
    const body = { format, query: { ...period, days: true, categories: true, logs: true } };
    const lines = await collect(make({ fileChunkBytes: 64 }), body);
    const received = receiveFile(lines);
    assert.ok(received.chunks > 5 && received.largest <= 64);
    const whole = (await createAdvancedRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots: new ExportSlots(), render: async () => Buffer.alloc(0) }).find((route) => route.path === '/internal/v1/advanced-report/export')?.handler(input(body))) as { body: Buffer };
    if (format === 'csv') {
      assert.ok(received.bytes.equals(whole.body));
    } else {
      // deflate of the same pieces is the same bytes
      assert.ok(received.bytes.equals(whole.body));
      assert.ok(unzip(received.bytes).has('xl/worksheets/sheet1.xml'));
    }
  }
  // the PDF goes out in chunks too
  assert.equal(receiveFile(await collect(make({ fileChunkBytes: 2 }), { format: 'pdf', query: period })).bytes.toString(), '%PDF-x');
  // over the cap: the last line is the error (nothing after it), whatever was sent before is to be discarded
  for (const format of ['csv', 'xlsx'] as const) {
    const route = make({ maxStreamFileBytes: 300, fileChunkBytes: 64 });
    const result = (await route.handler(input({ format, query: { ...period, days: true } }))) as { produce: (emit: (line: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void> };
    const lines: Array<Record<string, unknown>> = [];
    await assert.rejects(result.produce((line) => void lines.push(line), new AbortController().signal), { status: 503, code: 'STATS_TOO_HEAVY', message: 'The export is too large: choose the CSV format or a shorter period' });
    assert.ok(lines.every((line) => line['type'] !== 'fileEnd'));
  }
});

test('a file answered whole keeps its cap; an export of a period the hours cut away streams an empty table', async () => {
  const { createAdvancedRoutes } = await import('../../src/advanced/route.ts');
  const { ExportSlots } = await import('../../src/export/slots.ts');
  const routes = createAdvancedRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots: new ExportSlots(), render: async () => Buffer.alloc(0), maxFileBytes: 200 });
  const input = (body: Record<string, unknown>) => ({ context: ctx(), body, signal: new AbortController().signal, requestId: 'r' });
  const route = (path: string): Route => routes.find((entry) => entry.path === path) as Route;
  await assert.rejects(route('/internal/v1/advanced-report/export').handler(input({ format: 'csv', query: period })), { status: 503, code: 'STATS_TOO_HEAVY' });
  const none = { format: 'csv', query: { from: '2026-05-04', to: '2026-05-04', fromTime: '12:00', toTime: '11:00', days: true } };
  const result = (await route('/internal/v1/advanced-report/export/stream').handler(input(none))) as { produce: (emit: (line: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void> };
  const lines: Array<Record<string, unknown>> = [];
  await result.produce((line) => void lines.push(line), new AbortController().signal);
  assert.ok(lines.some((line) => line['type'] === 'progress' && line['done'] === 1000 && line['total'] === 4000));
  assert.ok(receiveFile(lines).bytes.toString('utf8').includes('"Totale";"";"";"Venduto › Venduto";0,00;'));
});

test('a slow client: the file is written as fast as the client reads it, the buffer of the response stays small and the work lasts as long as the client', async () => {
  const { ServerResponse } = await import('node:http');
  const { StreamResult } = await import('../../src/http/router.ts');
  const { FileSender } = await import('../../src/export/file-stream.ts');
  const total = 24 * 1024 * 1024;
  let finishedAt = 0;
  const routes: Route[] = [
    {
      method: 'POST',
      path: '/internal/v1/big',
      handler: async () =>
        new StreamResult(async (emit, signal) => {
          const sender = new FileSender(emit, signal, 'application/octet-stream');
          const piece = Buffer.alloc(256 * 1024, 97);
          for (let sent = 0; sent < total; sent += piece.length) {
            await sender.write(piece);
          }
          await sender.end();
          finishedAt = Date.now();
        }),
    },
  ];
  const big = createStatsServer({
    router: createRouter(routes),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: stats.databases.pingCommon,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 70_000,
    now: () => clock.now,
  });
  const url = `http://127.0.0.1:${String(await big.listen(0, '127.0.0.1'))}`;
  let highest = 0;
  const original = ServerResponse.prototype.write;
  ServerResponse.prototype.write = function (this: InstanceType<typeof ServerResponse>, ...args: Parameters<typeof original>): boolean {
    const ready = (original as (...rest: unknown[]) => boolean).apply(this, args);
    highest = Math.max(highest, this.writableLength);
    return ready;
  } as typeof original;
  try {
    const response = await postStream({ base: url, clock }, '/internal/v1/big', '{}', { target: '/internal/v1/big', body: '{}', ctx: { groupId: S10.group, places: 'all' } });
    const startedReading = Date.now();
    let size = 0;
    let last: Array<Record<string, unknown>> = [];
    let pending = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      pending += Buffer.from(chunk).toString('utf8');
      const complete = pending.split('\n');
      pending = complete.pop() as string;
      last = complete.map((line) => JSON.parse(line) as Record<string, unknown>);
      size += chunk.length;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.ok(size > total);
    assert.equal(last.at(-1)?.['type'], 'fileEnd');
    assert.equal(last.at(-1)?.['bytes'], total);
    // the server did not run ahead of the reader: the whole file cannot have been waiting in the response (it is 32 MB of text)
    assert.ok(highest < 4 * 1024 * 1024, `the buffer of the response reached ${String(highest)} bytes`);
    assert.ok(finishedAt >= startedReading + 100, 'the work ended before the client had read');
  } finally {
    ServerResponse.prototype.write = original;
    await big.close(1000);
  }
});

test('the passes hold a bounded number of groups; the tables of a place are finalized in its own pass and equal those of a report without the days', async () => {
  const flat = await report({ categories: true, products: true });
  for (const flags of [{ categories: true, products: true }, { categories: true }, { products: true }]) {
    const withDays = await report({ days: true, ...flags });
    const without = await report(flags);
    assert.deepEqual(withDays.blocks.places, without.blocks.places);
    assert.deepEqual(withDays.blocks.grand, without.blocks.grand);
  }
  assert.deepEqual((await report({ days: true, categories: true, products: true })).blocks.places, flat.blocks.places);
  // a place read in parts keeps its tables exact: the parts of the period are added up inside the place
  const budget = { days: true, categories: true, products: true };
  const events: Array<{ done: number; total: number }> = [];
  const parts = await prepareAdvanced({ databases: stats.databases, context: ctx(), request: parseAdvancedRequest({ ...period, ...budget }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now, maxGroups: 100 });
  assert.deepEqual((await parts.run((progress) => events.push(progress))).blocks, (await report(budget)).blocks);
  assert.deepEqual(events.at(-1), { done: 4000, total: 4000 }); // three places and one part of a period
  // more groups than the passes may hold together, or more rows of tables than that: refused as soon as it is clear
  await assert.rejects(report({ days: true }, undefined, clock.now, undefined, 5), { status: 503, code: 'STATS_TOO_HEAVY', message: 'Too many rows: reduce the period or the filters' });
});

test('the page asks the days for a bounded number of place-days; a file does not', async () => {
  const { createAdvancedRoutes } = await import('../../src/advanced/route.ts');
  const { ExportSlots } = await import('../../src/export/slots.ts');
  const routes = createAdvancedRoutes(stats.databases, { config: { queryMaxTimeMs: 60_000 }, now: () => clock.now, pool: new ProcessBudget(), slots: new ExportSlots(), render: async () => Buffer.alloc(0), maxPagePlaceDays: 5 });
  const handler = (routes.find((route) => route.path === '/internal/v1/advanced-report') as Route).handler;
  const input = (body: Record<string, unknown>) => ({ context: ctx(), body, signal: new AbortController().signal, requestId: 'r' });
  // 2 days of 3 places: 6 place-days
  await assert.rejects(handler(input({ ...period, days: true })), { status: 422 });
  assert.ok(await handler(input({ ...period, from: '2026-05-04', to: '2026-05-04', days: true })));
});

test('the passes of a report read the settings, the places and the categories once', async () => {
  const reads = new Map<string, number>();
  const counting = (name: string, db: ReturnType<typeof stats.databases.common>): ReturnType<typeof stats.databases.common> => ({
    collection: (collection) => {
      const real = db.collection(collection);
      return { ...real, find: (...args: Parameters<typeof real.find>) => (reads.set(`${name}.${collection}`, (reads.get(`${name}.${collection}`) ?? 0) + 1), real.find(...args)), aggregate: real.aggregate.bind(real), countDocuments: real.countDocuments.bind(real), distinct: real.distinct.bind(real) };
    },
  });
  const databases = { ...stats.databases, common: () => counting('common', stats.databases.common()), group: (group: string, cluster: null) => counting('group', stats.databases.group(group, cluster)) } as typeof stats.databases;
  const prepared = await prepareAdvanced({ databases, context: ctx(), request: parseAdvancedRequest({ ...period, days: true, categories: true }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => clock.now });
  await prepared.run();
  // three places and their tables were read in passes: the group, the places and the categories were each read once (the users are read by the answers that name them)
  assert.equal(reads.get('common.groups'), 1);
  assert.equal(reads.get('group.places'), 1);
  assert.equal(reads.get('group.products_categories'), 1);
});
