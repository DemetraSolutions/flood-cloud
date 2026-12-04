import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { ReadOnlyCollection, StatsDatabases } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { executeQuery } from '../../src/semantic/execute.ts';
import { ProcessBudget } from '../../src/semantic/merge.ts';
import { parseQueryRequest as parseQueryRequestWith } from '../../src/semantic/query.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseQueryRequest = (body: Record<string, unknown>): ReturnType<typeof parseQueryRequestWith> => parseQueryRequestWith(body, { customerData: 'full' });
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';
import { S9, seedSt9Fixture } from '../helpers/st9-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;
const bigGroup = 'ef'.repeat(12);

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  await seedSt9Fixture(fixture, prefix);
  // a group with more TGM categories than a pipeline may carry
  const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
  await fixture.db(`${prefix}development_common`).collection('groups').insertOne({ _id: oid(bigGroup), name: 'F', settings: { stats: { openingTime: null } } });
  const db = fixture.db(`${prefix}development_${bigGroup}`);
  await db.collection('places').insertOne({ _id: oid(S9.rome), name: 'Roma', timezone: 'Europe/Rome', trash: false });
  await db.collection('products_categories').insertMany(Array.from({ length: 5001 }, (_, position) => ({ _id: oid(position.toString(16).padStart(24, '0')), tgm: { type: true }, roomsSettings: { type: 'food' } })));
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = (): ReturnType<typeof context> => context({ groupId: S9.group });
const period = { from: '2026-05-01', to: '2026-05-12' };
const ask = async (queries: Document[], extra: Document = {}, sliceDays = 1000): ReturnType<typeof run> =>
  executeQuery({ databases: stats.databases, context: ctx(), request: parseQueryRequest({ ...period, ...extra, queries }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW), sliceDays });

test('the distinct customers: each customer once over the whole period, however many sales and days; canceled sales and copies without id count nobody', async () => {
  const { results } = await ask([{ id: 't', measures: ['customersCount', 'revenue', 'salesCount'] }]);
  // four customers (the one written as text is the same as the one written as ObjectId); 14 normal sales, 144 of revenue
  assert.deepEqual(results['t'], { rows: [{ customersCount: 4, revenue: 144, salesCount: 14 }], totals: { customersCount: 4, revenue: 144, salesCount: 14 }, truncated: false });
});

test('the distinct customers by day and by place: the rows are distinct counts and the totals are NOT their sum', async () => {
  const { results } = await ask([
    { id: 'day', measures: ['customersCount', 'salesCount'], dimensions: ['day'] },
    { id: 'place', measures: ['customersCount'], dimensions: ['place'], sort: { measure: 'customersCount', direction: 'desc' } },
  ]);
  assert.deepEqual(
    results['day']?.rows.map((row) => [row['day'], row['customersCount'], row['salesCount']]),
    [
      ['2026-05-01', 1, 2],
      ['2026-05-02', 2, 2],
      ['2026-05-03', 1, 2],
      ['2026-05-04', 1, 2],
      ['2026-05-05', 1, 2],
      ['2026-05-06', 0, 1],
      ['2026-05-09', 1, 1],
      ['2026-05-10', 1, 1],
      ['2026-05-12', 1, 1],
    ],
  );
  assert.equal(results['day']?.totals['customersCount'], 4); // the sum of the rows is 9
  assert.deepEqual(results['place']?.rows.map((row) => [row['placeLabel'], row['customersCount']]), [['Roma', 3], ['New York', 3]]);
  assert.equal(results['place']?.totals['customersCount'], 4);
});

test('the customer dimension: no customer (null) is not a copy without id (unregistered); a name belongs only to a customer with an id and is clear text', async () => {
  const { results } = await ask([
    { id: 'all', measures: ['revenue', 'customersCount'], dimensions: ['customer'], sort: { measure: 'revenue', direction: 'desc' } },
    { id: 'cut', measures: ['revenue', 'customersCount'], dimensions: ['customer'], limit: 2, sort: { measure: 'revenue', direction: 'desc' } },
  ]);
  assert.deepEqual(results['all']?.rows, [
    { customer: S9.acme, customerLabel: 'Acme Srl', revenue: 44, customersCount: 1 },
    { customer: S9.mario, customerLabel: 'Mario Rossi', revenue: 35, customersCount: 1 },
    { customer: S9.nyOnly, customerLabel: `Solo NY ${'x'.repeat(72)}`, revenue: 20, customersCount: 1 }, // control and bidi characters out, 80 characters
    { customer: null, revenue: 19, customersCount: 0 }, // no customer
    { customer: 'unregistered', revenue: 14, customersCount: 0 }, // a copy with no id, an empty id, an empty copy: three people, no name
    { customer: S9.hidden, revenue: 12, customersCount: 1 }, // the name is still encrypted: no label
  ]);
  assert.deepEqual(results['all']?.totals, { revenue: 144, customersCount: 4 });
  // the others row is the union of the customers beyond the limit
  assert.deepEqual(results['cut']?.rows.at(-1), { customer: '__others__', revenue: 65, customersCount: 2 });
  assert.deepEqual(results['cut']?.totals, { revenue: 144, customersCount: 4 });
  assert.equal(results['cut']?.truncated, true);
});

test('chunked == single pass: customers by day, customer and place, the others row and the totals, and the winnings', async () => {
  const queries = [
    { id: 'a', measures: ['customersCount', 'revenue'], dimensions: ['day'], limit: 3 },
    { id: 'b', measures: ['customersCount', 'revenue'], dimensions: ['customer', 'place'], limit: 4, sort: { measure: 'customersCount', direction: 'desc' } },
    { id: 'c', measures: ['customersCount'] },
    { id: 'd', measures: ['winsAmount', 'winsCount'], dimensions: ['winProduct'], limit: 2 },
    { id: 'e', measures: ['winsAmount'], dimensions: ['place', 'day'], limit: 3 },
  ];
  const single = await ask(queries, {}, 1000);
  for (const days of [1, 2, 3, 5]) {
    assert.deepStrictEqual(await ask(queries, {}, days), single, String(days));
  }
});

test('the winnings: the amount and the number, by game with its name from the current catalog, by place, company and day', async () => {
  const { results } = await ask([
    { id: 't', measures: ['winsAmount', 'winsCount'] },
    { id: 'game', measures: ['winsAmount', 'winsCount'], dimensions: ['winProduct'], sort: { measure: 'winsAmount', direction: 'desc' } },
    { id: 'place', measures: ['winsAmount', 'winsCount'], dimensions: ['place'], sort: { measure: 'winsAmount', direction: 'desc' } },
    { id: 'company', measures: ['winsAmount', 'winsCount'], dimensions: ['company'], sort: { measure: 'winsAmount', direction: 'desc' } },
    { id: 'day', measures: ['winsAmount', 'winsCount'], dimensions: ['day'] },
  ]);
  // the winnings of 04-30 (before) and of a place that is not of the group are never counted; 0.1 + 0.2 is exactly 0.3; an amount that is not a number is 0
  assert.deepEqual(results['t']?.totals, { winsAmount: 194.95, winsCount: 12 });
  assert.deepEqual(results['game']?.rows, [
    { winProduct: S9.game1, winProductLabel: 'GM1 - Gratta e vinci', winsAmount: 100.3, winsCount: 3 },
    { winProduct: S9.game2, winProductLabel: 'GM2', winsAmount: 50, winsCount: 2 },
    { winProduct: S9.game3, winProductLabel: 'Lotto', winsAmount: 30.35, winsCount: 1 },
    { winProduct: null, winsAmount: 7.3, winsCount: 4 }, // no product, a null product, an empty one
    { winProduct: S9.goneGame, winsAmount: 7, winsCount: 1 }, // a game that is not in the catalog any more: no label
    { winProduct: 'z'.repeat(64), winsAmount: 0, winsCount: 1 }, // not an id: cut at 64 characters, never named
  ]);
  assert.deepEqual(results['place']?.rows, [
    { place: S9.rome, placeLabel: 'Roma', winsAmount: 159.6, winsCount: 10 },
    { place: S9.newYork, placeLabel: 'New York', winsAmount: 35.35, winsCount: 2 },
  ]);
  assert.deepEqual(results['company']?.rows, [
    { company: IDS.company1, companyLabel: 'Alfa', winsAmount: 159.6, winsCount: 10 },
    { company: null, winsAmount: 35.35, winsCount: 2 }, // a place with no company
  ]);
  assert.deepEqual(
    results['day']?.rows.map((row) => [row['day'], row['winsAmount'], row['winsCount']]),
    [
      ['2026-05-01', 100.3, 2],
      ['2026-05-02', 50, 1],
      ['2026-05-03', 35.35, 2],
      ['2026-05-04', 0.3, 2],
      ['2026-05-05', 7, 2],
      ['2026-05-06', 2, 1],
      ['2026-05-12', 0, 2],
    ],
  );
});

test('the winnings follow the places and the days asked for; hours and weekdays come from the accounting day of the place', async () => {
  const winsOf = async (extra: Document): Promise<unknown> => (await ask([{ id: 't', measures: ['winsAmount', 'winsCount'] }], extra)).results['t']?.totals;
  assert.deepEqual(await winsOf({ places: [S9.newYork] }), { winsAmount: 35.35, winsCount: 2 });
  assert.deepEqual(await winsOf({ from: '2026-05-02', to: '2026-05-03' }), { winsAmount: 85.35, winsCount: 3 });
  assert.deepEqual(await winsOf({ from: '2026-05-13', to: '2026-05-20' }), { winsAmount: 0, winsCount: 0 });
  const { results } = await ask([
    { id: 'hour', measures: ['winsCount'], dimensions: ['hour'] },
    { id: 'weekday', measures: ['winsCount', 'winsAmount'], dimensions: ['weekday'] },
  ]);
  // 2026-05-01 is a Friday (5); the hours are the local ones (Rome is two hours ahead of UTC in May, New York four behind)
  assert.deepEqual(results['hour']?.rows.map((row) => [row['hour'], row['winsCount']]), [[8, 1], [9, 1], [12, 6], [13, 4]]);
  assert.equal(results['hour']?.totals['winsCount'], 12);
  assert.deepEqual(results['weekday']?.rows.map((row) => [row['weekday'], row['winsCount']]), [[1, 2], [2, 4], [3, 1], [5, 2], [6, 1], [7, 2]]);
  assert.equal(results['weekday']?.totals['winsAmount'], 194.95);
});

test('the winnings read only the place, the game, the amount and the date, and nothing leaves of the rest of the document', async () => {
  const pipelines: Document[][] = [];
  const spying: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            if (name === 'pos_gameswin') {
              pipelines.push(pipeline);
            }
            return db.collection(name).aggregate(pipeline, options);
          },
        }),
      };
    },
  };
  const request = parseQueryRequest({ ...period, queries: [{ id: 'g', measures: ['winsAmount'], dimensions: ['winProduct'] }, { id: 'r', measures: ['revenue'] }] });
  const response = await executeQuery({ databases: spying, context: ctx(), request, maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW), sliceDays: 1000 });
  assert.equal(pipelines.length, 1); // only the win query reads the collection, the sales query never does
  assert.deepEqual(pipelines[0]?.[1], { $project: { _id: 0, placeId: 1, productId: 1, amount: 1, date: 1 } });
  assert.ok(!JSON.stringify(response).includes('SECRET'));
});

test('the filters.tgm: only the lines with a TGM category in the path or a product type of the three, in the numbers of every query', async () => {
  const { results, meta } = await ask(
    [
      { id: 'type', measures: ['lineRevenue', 'quantity'], dimensions: ['productType'], sort: { measure: 'lineRevenue', direction: 'desc' } },
      { id: 'kind', measures: ['lineRevenue'], dimensions: ['tgmKind'], sort: { measure: 'lineRevenue', direction: 'desc' } },
      { id: 'total', measures: ['lineRevenue', 'marginAverage'] },
    ],
    { filters: { tgm: true } },
  );
  assert.deepEqual(results['type']?.rows, [
    { productType: 'tobaccos', lineRevenue: 25, quantity: 4 },
    { productType: 'games', lineRevenue: 22, quantity: 2 },
    { productType: 'product', lineRevenue: 16, quantity: 2 }, // a product of the TGM categories that is not of a TGM type
    { productType: 'monopoly', lineRevenue: 5, quantity: 1 },
  ]);
  assert.deepEqual(results['kind']?.rows, [
    { tgmKind: null, lineRevenue: 32 }, // the lines that are in no TGM category but have a TGM product type
    { tgmKind: 'tobacco', lineRevenue: 26 },
    { tgmKind: 'games', lineRevenue: 10 },
  ]);
  assert.equal(results['total']?.totals['lineRevenue'], 68);
  assert.deepEqual(meta.filters, { tgm: true });
  // without the filter, the food lines are there too (76 more)
  const wide = await ask([{ id: 'total', measures: ['lineRevenue'] }]);
  assert.equal(wide.results['total']?.totals['lineRevenue'], 144);
  // a group with no TGM category keeps the lines of the three product types only
  const none = await run(stats.databases, { from: '2026-03-26', to: '2026-04-14', filters: { tgm: true }, queries: [{ id: 'q', measures: ['lineRevenue'] }] }, context({ groupId: IDS.groupB }));
  assert.deepEqual(none.results['q']?.totals, { lineRevenue: 0 });
});

test('filters.tgm in one request with line and win queries: it narrows the lines, the winnings are TGM by nature and stay as they are', async () => {
  const queries = [
    { id: 'sold', measures: ['lineRevenue'], dimensions: ['productType'], sort: { measure: 'lineRevenue', direction: 'desc' } },
    { id: 'wins', measures: ['winsAmount', 'winsCount'] },
  ];
  const withFilter = await ask(queries, { filters: { tgm: true } });
  const without = await ask(queries);
  assert.equal(withFilter.results['sold']?.totals['lineRevenue'], 68);
  assert.equal(without.results['sold']?.totals['lineRevenue'], 144);
  assert.deepEqual(withFilter.results['wins'], without.results['wins']);
  assert.deepEqual(withFilter.results['wins']?.totals, { winsAmount: 194.95, winsCount: 12 });
  assert.deepEqual(withFilter.meta.filters, { tgm: true });
});

test('a group with too many TGM categories to carry in a pipeline is 503 STATS_TOO_HEAVY, before anything is read', async () => {
  await assert.rejects(
    run(stats.databases, { ...period, filters: { tgm: true }, queries: [{ id: 'q', measures: ['lineRevenue'] }] }, context({ groupId: bigGroup })),
    (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /TGM/.test(error.message),
  );
});

test('the kinds of the lines (TGM, food) carry the ids of the categories in every slice: too many is 503 too; the filter reads no category for a request with no line query', async () => {
  const heavy = (error: unknown): boolean => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY';
  const on = (queries: Document[], filters?: Document): ReturnType<typeof run> => run(stats.databases, { ...period, ...(filters === undefined ? {} : { filters }), queries }, context({ groupId: bigGroup }));
  await assert.rejects(on([{ id: 'q', measures: ['lineRevenue'], dimensions: ['tgmKind'] }]), heavy);
  await assert.rejects(on([{ id: 'q', measures: ['lineRevenue'], dimensions: ['productKind'] }]), heavy);
  // winnings alone with the filter: nothing to narrow, no category read, no refusal
  assert.deepEqual((await on([{ id: 'w', measures: ['winsCount'] }], { tgm: true })).results['w']?.totals, { winsCount: 0 });
});

test('the distinct sets are held within the budget of the request and of the process: too many elements is 503 STATS_TOO_HEAVY and the memory always goes back', async () => {
  const request = parseQueryRequest({ ...period, queries: [{ id: 'q', measures: ['customersCount'], dimensions: ['day'] }] });
  const input = { databases: stats.databases, context: ctx(), request, maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW), sliceDays: 3 };
  const pool = new ProcessBudget();
  await assert.rejects(executeQuery({ ...input, maxElements: 2, pool }), (error: unknown) => error instanceof HttpError && error.code === 'STATS_TOO_HEAVY' && /distinct/.test(error.message));
  assert.equal(pool.used, 0);
  assert.equal((await executeQuery({ ...input, maxElements: 100, pool })).results['q']?.totals['customersCount'], 4);
  assert.equal(pool.used, 0);
  const tiny = new ProcessBudget(15);
  await assert.rejects(executeQuery({ ...input, pool: tiny }), (error: unknown) => error instanceof HttpError && error.code === 'STATS_TOO_HEAVY');
  assert.equal(tiny.used, 0);
});

test('a token scoped to one place: the winnings, the games, the customers and the sales of the other place are never seen; a place outside the scope is 404', async () => {
  const scoped = context({ groupId: S9.group, places: [S9.rome], actor: { kind: 'user', id: IDS.user1, role: 'PA' } });
  const mine = async (queries: Document[], extra: Document = {}): ReturnType<typeof run> => run(stats.databases, { ...period, ...extra, queries }, scoped);
  const { results } = await mine([
    { id: 'games', measures: ['winsAmount', 'winsCount'], dimensions: ['winProduct'], sort: { measure: 'winsAmount', direction: 'desc' } },
    { id: 'places', measures: ['winsAmount'], dimensions: ['place'] },
    { id: 'total', measures: ['customersCount', 'revenue'] },
    { id: 'customers', measures: ['revenue', 'customersCount'], dimensions: ['customer'], sort: { measure: 'revenue', direction: 'desc' } },
  ]);
  // the game played only in New York has no row and no name anywhere in the answer
  assert.deepEqual(results['games']?.rows, [
    { winProduct: S9.game1, winProductLabel: 'GM1 - Gratta e vinci', winsAmount: 100.3, winsCount: 3 },
    { winProduct: S9.game2, winProductLabel: 'GM2', winsAmount: 50, winsCount: 2 },
    { winProduct: S9.goneGame, winsAmount: 7, winsCount: 1 },
    { winProduct: null, winsAmount: 2.3, winsCount: 3 },
    { winProduct: 'z'.repeat(64), winsAmount: 0, winsCount: 1 },
  ]);
  assert.deepEqual(results['games']?.totals, { winsAmount: 159.6, winsCount: 10 });
  assert.deepEqual(results['places']?.rows.map((row) => row['place']), [S9.rome]);
  assert.ok(!JSON.stringify(results).includes('Lotto') && !JSON.stringify(results).includes(S9.game3) && !JSON.stringify(results).includes(S9.nyOnly) && !JSON.stringify(results).includes('Solo'));
  // the customers seen only in New York are nobody's here
  assert.deepEqual(results['total']?.totals, { customersCount: 3, revenue: 74 });
  assert.deepEqual(results['customers']?.rows.map((row) => [row['customer'], row['revenue'], row['customersCount']]), [
    [S9.acme, 31, 1],
    [S9.hidden, 12, 1],
    [S9.mario, 11, 1],
    [null, 10, 0],
    ['unregistered', 10, 0],
  ]);
  for (const outside of [[S9.newYork], [S9.rome, S9.newYork], [S9.foreignPlace]]) {
    await assert.rejects(mine([{ id: 'q', measures: ['winsAmount'] }], { places: outside }), (error: unknown) => error instanceof HttpError && error.status === 404 && error.code === 'PLACE_NOT_FOUND');
  }
});

test('every name copied in the sale is cleaned: control and bidi characters out, at most 80 characters (the device name too)', async () => {
  const { results } = await ask([{ id: 'dev', measures: ['revenue'], dimensions: ['device'], sort: { measure: 'revenue', direction: 'asc' } }]);
  assert.deepEqual(results['dev']?.rows.map((row) => [row['device'], row['deviceLabel'], row['revenue']]), [
    ['d1', `Cassa 1${'y'.repeat(73)}`, 13],
    [null, undefined, 131],
  ]);
});
