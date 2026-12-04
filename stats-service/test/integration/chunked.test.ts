import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoServerError } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { ReadOnlyCollection, StatsDatabases } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { DIMENSION_NAMES, MEASURE_NAMES, dimensionOf, measureOf } from '../../src/semantic/catalog.ts';
import type { DimensionName, MeasureName } from '../../src/semantic/catalog.ts';
import { executeQuery, prepareQuery } from '../../src/semantic/execute.ts';
import type { Progress, QueryResponse } from '../../src/semantic/execute.ts';
import { parseQueryRequest as parseQueryRequestWith } from '../../src/semantic/query.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseQueryRequest = (body: Record<string, unknown>): ReturnType<typeof parseQueryRequestWith> => parseQueryRequestWith(body, { customerData: 'full' });
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { ProcessBudget, createBudget, releaseBudget } from '../../src/semantic/merge.ts';
import { IDS, line, sale, seedStatsFixture } from '../helpers/stats-fixture.ts';
import { S8, seedSt8Fixture } from '../helpers/st8-fixture.ts';
import { S9, seedSt9Fixture } from '../helpers/st9-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  await seedSt8Fixture(fixture, prefix);
  await seedSt9Fixture(fixture, prefix);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

interface Options {
  readonly ctx?: ReturnType<typeof context>;
  readonly databases?: StatsDatabases;
  readonly sliceDays?: number;
  readonly maxGroups?: number;
  readonly signal?: AbortSignal;
  readonly pool?: ProcessBudget;
}

/** Runs a body with the given slice size and records the progress. */
async function slices(body: Document, options: Options = {}): Promise<{ response: QueryResponse; progress: Progress[] }> {
  const progress: Progress[] = [];
  const response = await executeQuery(
    {
      databases: options.databases ?? stats.databases,
      context: options.ctx ?? context(),
      request: parseQueryRequest(body),
      maxTimeMs: 60_000,
      signal: options.signal ?? new AbortController().signal,
      now: () => Date.parse(NOW),
      ...(options.sliceDays === undefined ? {} : { sliceDays: options.sliceDays }),
      ...(options.maxGroups === undefined ? {} : { maxGroups: options.maxGroups }),
      ...(options.pool === undefined ? {} : { pool: options.pool }),
    },
    (step) => progress.push(step),
  );
  return { response, progress };
}

/** The measures that make sense on a dimension, from the rules of the catalog. */
function measuresFor(dimension: DimensionName): MeasureName[] {
  const definition = dimensionOf(dimension);
  if (dimension === 'paymentChannel') {
    return ['paymentAmount', 'salesCount'];
  }
  if (dimension === 'specificPayment') {
    return ['specificPaymentAmount', 'salesCount'];
  }
  if (dimension === 'invoicePaymentMethod') {
    return ['invoicePaymentAmount', 'invoicePaymentCount'];
  }
  if (dimension === 'invoiceType') {
    return ['invoiceCount', 'deferredInvoicesAmount'];
  }
  if (definition.level === 'win') {
    return ['winsAmount', 'winsCount'];
  }
  // a distinct count goes with the sale dimensions that do not expand a sale (the expanding ones returned above)
  return definition.level === 'line' ? ['lineRevenue', 'marginAverage', 'quantity'] : ['revenue', 'salesCount', 'averageTicket', 'customersCount'];
}

/** The queries of the equivalence test: every measure and every dimension of the catalog, with cuts that force the `__others__` row. */
function catalogQueries(): Document[] {
  const queries: Document[] = [];
  const documentMeasure = (measure: MeasureName): boolean => measureOf(measure).level === 'document';
  for (const measure of MEASURE_NAMES) {
    const definition = measureOf(measure);
    const dimension: DimensionName[] =
      measure === 'paymentAmount' ? ['paymentChannel'] : measure === 'specificPaymentAmount' ? ['specificPayment'] : definition.perEntry === true ? ['invoicePaymentMethod'] : definition.level === 'line' ? ['product'] : ['day'];
    queries.push({ id: `${measure}_total`, measures: [measure], dimensions: measure === 'paymentAmount' || measure === 'specificPaymentAmount' ? dimension : [] });
    queries.push({ id: `${measure}_cut`, measures: [measure], dimensions: dimension, limit: 2 });
  }
  for (const dimension of DIMENSION_NAMES) {
    const [first, second] = measuresFor(dimension) as [MeasureName, MeasureName];
    queries.push({ id: `${dimension}_all`, measures: measuresFor(dimension), dimensions: [dimension] });
    queries.push({ id: `${dimension}_cut`, measures: measuresFor(dimension), dimensions: [dimension], limit: 1, sort: { measure: second, direction: 'asc' } });
    queries.push({ id: `${dimension}_top`, measures: measuresFor(dimension), dimensions: [dimension], limit: 2, sort: { measure: first, direction: 'desc' } });
    if (dimensionOf(dimension).document === true && dimensionOf(dimension).documentType === undefined) {
      queries.push({ id: `${dimension}_documents`, measures: ['creditNotesAmount', 'deferredInvoicesCount'], dimensions: [dimension], limit: 2 });
    }
    if (dimensionOf(dimension).win === true) {
      queries.push({ id: `${dimension}_wins`, measures: ['winsAmount', 'winsCount'], dimensions: [dimension], limit: 2 });
    }
  }
  const pairs: Array<[string, DimensionName[], MeasureName[]]> = [
    ['placeDay', ['place', 'day'], ['revenue', 'averageTicket']],
    ['productPlace', ['product', 'place'], ['lineRevenue', 'quantity']],
    ['categoryDay', ['category', 'day'], ['lineRevenue']],
    ['companyWeekday', ['company', 'weekday'], ['revenue', 'discount']],
    ['paymentTypeHour', ['paymentType', 'hour'], ['revenue', 'salesCount']],
    ['deviceChannel', ['device', 'channel'], ['revenue', 'tips']],
    ['channelPayment', ['paymentChannel', 'documentType'], ['paymentAmount']],
    ['invoicesPlace', ['invoicePaymentMethod', 'place'], ['invoicePaymentAmount']],
    ['customerPlace', ['customer', 'place'], ['revenue', 'customersCount']],
    ['customerDay', ['day', 'customer'], ['customersCount', 'salesCount']],
    ['placeWinsDay', ['place', 'day'], ['winsAmount', 'winsCount']],
    ['gamePlace', ['winProduct', 'place'], ['winsAmount', 'winsCount']],
  ];
  for (const [id, dimensions, measures] of pairs) {
    queries.push({ id, measures, dimensions, limit: 3 });
  }
  assert.ok(queries.every((query) => !documentMeasure((query['measures'] as MeasureName[])[0] as MeasureName) || query['dimensions'] === undefined || (query['dimensions'] as DimensionName[]).every((name) => dimensionOf(name).document === true)));
  return queries;
}

const groupA = { from: '2026-05-01', to: '2026-06-20' };
const groupB = { from: '2026-03-26', to: '2026-04-14' };

/** Runs the queries ten at a time, single pass (one slice for the whole period) and in slices of one day, and compares every answer. */
async function equivalence(body: Document, ctx: ReturnType<typeof context>, days: number): Promise<{ rows: number; others: number }> {
  const queries = catalogQueries();
  let rows = 0;
  let others = 0;
  for (let start = 0; start < queries.length; start += 10) {
    const request = { ...body, queries: queries.slice(start, start + 10) };
    const single = await slices(request, { ctx, sliceDays: 1000 });
    const chunked = await slices(request, { ctx, sliceDays: 1 });
    assert.deepEqual(single.progress, [{ done: 0, total: 1 }, { done: 1, total: 1 }]);
    assert.equal(chunked.progress.length, days + 1);
    assert.deepEqual(chunked.progress.at(-1), { done: days, total: days });
    assert.deepStrictEqual(chunked.response.meta, single.response.meta);
    for (const query of request.queries) {
      const id = query['id'] as string;
      assert.deepStrictEqual(chunked.response.results[id], single.response.results[id], id);
      const result = single.response.results[id];
      rows += result?.rows.length ?? 0;
      others += result?.rows.filter((row) => Object.values(row).includes('__others__')).length ?? 0;
    }
  }
  return { rows, others };
}

test('chunked == single pass: every measure and every dimension of the catalog, the others row and the totals included (group A, with and without UM)', async () => {
  const days = 51;
  const [plain, um] = await Promise.all([equivalence(groupA, context(), days), equivalence(groupA, context({ um: true }), days)]);
  // the test is not empty: many rows, and the cut forced the others row for many queries
  assert.ok(plain.rows > 300 && um.rows > 300, `${String(plain.rows)} ${String(um.rows)}`);
  assert.ok(plain.others > 30 && um.others > 30, `${String(plain.others)} ${String(um.others)}`);
});

test('chunked == single pass on the group with the summer-time change and a place with its own opening time (group B)', async () => {
  const result = await equivalence(groupB, context({ groupId: IDS.groupB }), 20);
  assert.ok(result.rows > 50);
});

test('chunked == single pass on the group with names, fees, bundle costs and tips (group D): every measure and dimension, the others row and the totals included', async () => {
  const result = await equivalence({ from: '2026-05-02', to: '2026-05-11' }, context({ groupId: S8.group }), 10);
  assert.ok(result.rows > 100 && result.others > 10, `${String(result.rows)} ${String(result.others)}`);
});

test('chunked == single pass on the group of the customers, the TGM lines and the winnings (group E): distinct customers, wins, the others row and the totals included', async () => {
  const result = await equivalence({ from: '2026-05-01', to: '2026-05-12' }, context({ groupId: S9.group }), 12);
  assert.ok(result.rows > 60 && result.others > 5, `${String(result.rows)} ${String(result.others)}`);
});

test('chunked == single pass with the TGM filter, on the group with TGM categories (A) and on the group of ST9 (E)', async () => {
  const queries = [
    { id: 'product', measures: ['lineRevenue', 'quantity', 'marginAverage'], dimensions: ['product'], limit: 2 },
    { id: 'type', measures: ['lineRevenue', 'quantity'], dimensions: ['productType'] },
    { id: 'kind', measures: ['lineRevenue'], dimensions: ['tgmKind'], limit: 1 },
    { id: 'category', measures: ['lineRevenue'], dimensions: ['category'] },
    { id: 'day', measures: ['lineRevenue', 'lineNet'], dimensions: ['day', 'productType'], limit: 5 },
    { id: 'total', measures: ['lineRevenue'] },
  ];
  for (const [ctx, from, to, days] of [
    [context(), '2026-05-01', '2026-06-20', 51],
    [context({ groupId: S9.group }), '2026-05-01', '2026-05-12', 12],
  ] as const) {
    const body = { from, to, filters: { tgm: true }, queries };
    const single = await slices(body, { ctx, sliceDays: 1000 });
    const chunked = await slices(body, { ctx, sliceDays: 1 });
    assert.equal(chunked.progress.at(-1)?.total, days);
    assert.deepStrictEqual(chunked.response, single.response);
    assert.deepStrictEqual(single.response.meta.filters, { tgm: true });
    // the filter narrows: fewer lines than the same query without it
    const wide = await slices({ from, to, queries: [{ id: 'total', measures: ['lineRevenue'] }] }, { ctx, sliceDays: 1000 });
    assert.ok((single.response.results['total']?.totals['lineRevenue'] ?? 0) < (wide.response.results['total']?.totals['lineRevenue'] ?? 0));
  }
});

test('the slices follow the accounting day of each place: a relative period of places on different days, and a time that narrows the first and the last day', async () => {
  const body = { period: 'thisMonth', places: [IDS.place1, IDS.place2], queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place', 'day'] }] };
  // `now` is 2026-05-05 11:00 in Rome: May 1 to May 31 is 31 days, a single slice by default and 31 of one day
  const single = await slices(body, { sliceDays: 1000 });
  const chunked = await slices(body, { sliceDays: 1 });
  assert.equal(chunked.progress.at(-1)?.total, 31);
  assert.deepStrictEqual(chunked.response, single.response);
  const narrow = { from: '2026-05-04', to: '2026-05-10', fromTime: '06:00', toTime: '02:30', queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['day', 'hour'] }] };
  assert.deepStrictEqual((await slices(narrow, { sliceDays: 1 })).response, (await slices(narrow, { sliceDays: 1000 })).response);
  assert.deepStrictEqual((await slices(narrow, { sliceDays: 3 })).response, (await slices(narrow, { sliceDays: 1000 })).response);
});

test('the size of the slices is adaptive: 7 days first, then what takes about 15 s at the speed measured, at most twice the last and 31 at most; the progress is a recomputed estimate', async () => {
  const durations = [1000, 30_000, 7500, 1000, 1000, 1000, 1000];
  let calls = 0;
  let now = 0;
  const clock = (): number => {
    const call = calls;
    calls += 1;
    if (call % 2 === 0) {
      return now;
    }
    now += durations[(call - 1) / 2] ?? 1000;
    return now;
  };
  const seen: number[] = [];
  const progress: Progress[] = [];
  const body = { from: '2026-01-01', to: '2026-04-30', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'], limit: 3 }] };
  const response = await executeQuery(
    { databases: failingAbove(1000, heavy, seen), context: context(), request: parseQueryRequest(body), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW), clock },
    (step) => progress.push(step),
  );
  // 120 days: 7 (took 1 s: next 14), 14 (30 s: next 7), 7 (7.5 s: next 14), 14 (1 s: 28), 28 (1 s: 31), 31, and the 19 that remain
  assert.deepEqual(seen, [7, 14, 7, 14, 28, 31, 19]);
  assert.deepEqual(progress[0], { done: 0, total: 18 }); // ceil(120 / 7)
  assert.deepEqual(progress[1], { done: 1, total: 10 }); // 1 + ceil(113 / 14)
  assert.deepEqual(progress.at(-1), { done: 7, total: 7 });
  assert.ok(progress.every((step, position) => position === 0 || (progress[position - 1] as Progress).done <= step.done), 'done never decreases');
  assert.ok(progress.some((step, position) => position > 0 && step.total > (progress[position - 1] as Progress).total), 'the estimate can go up');
  assert.deepStrictEqual(response, (await slices(body, { sliceDays: 1000 })).response);
  // with the real clock the first slice of a short period is the whole period
  assert.deepEqual((await slices({ ...body, to: '2026-01-05' })).progress, [{ done: 0, total: 1 }, { done: 1, total: 1 }]);
});

/** The days a pipeline reads, from its first `$match` (the sales wrap the perimeter in an `$and`). */
function spanDays(pipeline: Document[]): number {
  const first = (pipeline[0] as { $match: { $or?: Array<{ date: { $gte: Date; $lt: Date } }>; $and?: Array<{ $or: Array<{ date: { $gte: Date; $lt: Date } }> }> } }).$match;
  const dates = (first.$or ?? (first.$and as Array<{ $or: Array<{ date: { $gte: Date; $lt: Date } }> }>)[0]?.$or ?? []).map((clause) => clause.date);
  return Math.round((Math.max(...dates.map((date) => date.$lt.getTime())) - Math.min(...dates.map((date) => date.$gte.getTime()))) / 86_400_000);
}

/** The databases of the fixture where an aggregation that reads more than `limit` days fails with `error`. */
function failingAbove(limit: number, error: () => unknown, seen: number[] = []): StatsDatabases {
  return {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            const days = spanDays(pipeline);
            seen.push(days);
            const cursor = db.collection(name).aggregate(pipeline, options);
            if (days > limit) {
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

test('a slice that passes its time limit is halved and read again: the answer is the same, the plan and the progress grow, the next slices keep the smaller size', async () => {
  const body = { ...groupA, queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place', 'day'], limit: 4 }, { id: 'd', measures: ['creditNotesAmount'], dimensions: ['day'], limit: 4 }] };
  const expected = await slices(body, { sliceDays: 1000 });
  const seen: number[] = [];
  const result = await slices(body, { databases: failingAbove(10, heavy, seen), sliceDays: 31 });
  assert.deepStrictEqual(result.response, expected.response);
  // 51 days: the first 31 days fail (one sale read and one document read, the second cancelled), 16 + 15 days fail again (10 is the limit), 8 + 8 + 8 + 7...
  assert.ok(seen.some((days) => days === 31) && seen.some((days) => days === 16) && seen.some((days) => days === 8));
  assert.ok(seen.every((days) => days <= 31));
  const totals = result.progress.map((step) => step.total);
  assert.equal(totals[0], 2);
  assert.ok(Math.max(...totals) > 2, 'the estimate grows when a slice is halved');
  assert.deepEqual(result.progress.at(-1), { done: totals.at(-1), total: totals.at(-1) });
  assert.ok(result.progress.every((step, position) => position === 0 || (result.progress[position - 1] as Progress).done <= step.done));
  // after the first failure the later slices are never read at the size that failed
  const afterFirst = seen.slice(seen.indexOf(16));
  assert.ok(afterFirst.every((days) => days <= 16));
});

test('a single day that is still too heavy is 503 STATS_TOO_HEAVY; the codes of a too big answer split too; any other error goes through', async () => {
  const body = { from: '2026-05-04', to: '2026-05-06', queries: [{ id: 'q', measures: ['revenue'] }] };
  const tooHeavy = (error: unknown): boolean => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /reduce the period/.test(error.message);
  await assert.rejects(slices(body, { databases: failingAbove(0, heavy), sliceDays: 31 }), tooHeavy);
  for (const code of [4031700, 10334]) {
    const big = (): MongoServerError => new MongoServerError({ message: 'too big', code });
    const seen: number[] = [];
    const { response } = await slices(body, { databases: failingAbove(1, big, seen), sliceDays: 31 });
    assert.deepStrictEqual(response, (await slices(body, { sliceDays: 1000 })).response);
    assert.deepEqual(seen, [3, 2, 1, 1, 1]);
    await assert.rejects(slices(body, { databases: failingAbove(0, big), sliceDays: 31 }), tooHeavy);
  }
  const other = new MongoServerError({ message: 'boom', code: 11 });
  await assert.rejects(slices(body, { databases: failingAbove(1, () => other) }), (error: unknown) => error === other);
  const plain = new Error('boom');
  await assert.rejects(slices(body, { databases: failingAbove(1, () => plain) }), (error: unknown) => error === plain);
});

test('too many group keys over all the queries of a request is 503 STATS_TOO_HEAVY', async () => {
  const body = { ...groupA, queries: [{ id: 'a', measures: ['revenue'], dimensions: ['day'] }, { id: 'b', measures: ['revenue'], dimensions: ['place', 'day'] }] };
  await assert.rejects(slices(body, { maxGroups: 5, sliceDays: 7 }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /Too many rows/.test(error.message));
  const wide = await slices(body, { maxGroups: 1000, sliceDays: 7 });
  assert.ok((wide.response.results['b']?.rows.length ?? 0) > 5);
});

test('a client that leaves between the slices stops the run; progress tells every slice; a period with no place reports 0 of 0', async () => {
  const gone = new AbortController();
  const prepared = await prepareQuery({
    databases: stats.databases,
    context: context(),
    request: parseQueryRequest({ ...groupA, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'] }] }),
    maxTimeMs: 60_000,
    signal: gone.signal,
    now: () => Date.parse(NOW),
    sliceDays: 5,
  });
  const steps: Progress[] = [];
  await assert.rejects(
    prepared.run((step) => {
      steps.push(step);
      if (step.done === 2) {
        gone.abort(new Error('the client left'));
      }
    }),
    /the client left/,
  );
  assert.deepEqual(steps.at(-1), { done: 2, total: 11 });
  const none = await slices({ from: '2026-05-04', to: '2026-05-04', places: [IDS.place1], fromTime: '10:00', toTime: '09:00', queries: [{ id: 'q', measures: ['revenue'] }] });
  assert.deepEqual(none.progress, [{ done: 0, total: 0 }]);
  assert.deepEqual(none.response.results['q'], { rows: [], totals: { revenue: 0 }, truncated: false });
});

test('places whose periods have different lengths: the slices past the end of the shorter one skip it', async () => {
  // the relative "thisWeek" of two places on different accounting days can span two months; here the same is made with the days of each place
  const body = { period: 'thisMonth', queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place'] }] };
  const single = await slices(body, { sliceDays: 1000 });
  const chunked = await slices(body, { sliceDays: 2 });
  assert.deepStrictEqual(chunked.response, single.response);
});

test('a NaN or an infinity in the data is a zero in the sums, never a failure of the period (and never poisons the other sales)', async () => {
  const db = fixture.db(`${prefix}development_${IDS.groupA}`);
  await db.collection('sales').insertOne(
    sale({
      placeId: IDS.place1,
      date: '2026-07-01T10:00:00Z',
      total: 5,
      cash: 5,
      products: [line({ id: IDS.pizza, code: 'HUGE', qt: 1e200, taxed: 1e200, tax: 10 }), line({ id: IDS.beer, code: 'BIR', qt: Number.NaN, taxed: 2, tax: 10 })],
    }),
  );
  const body = { from: '2026-07-01', to: '2026-07-01', places: [IDS.place1], queries: [{ id: 'l', measures: ['lineGross', 'quantity', 'lineRevenue', 'lineNet', 'commission', 'marginAverage'], dimensions: ['product'] }, { id: 's', measures: ['revenue', 'salesCount', 'tax', 'receiptDiscount'], dimensions: ['day'] }] };
  const { response } = await slices(body);
  for (const result of Object.values(response.results)) {
    for (const row of result.rows) {
      assert.ok(Object.values(row).every((value) => typeof value !== 'number' || Number.isFinite(value)), JSON.stringify(row));
    }
    assert.ok(Object.values(result.totals).every((value) => Number.isFinite(value)));
  }
  assert.equal(response.results['s']?.totals['revenue'], 5);
  assert.equal(response.results['s']?.totals['salesCount'], 1);
  assert.deepStrictEqual((await slices(body, { sliceDays: 1000 })).response, response);
});

test('the memory of the merged groups is one budget for the process: BUSY up front when it is all taken, a started request waits for it, too heavy alone, always given back', async () => {
  const body = { ...groupA, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['place', 'day'] }] };
  const pool = new ProcessBudget();
  const first = await slices(body, { pool });
  assert.ok((first.response.results['q']?.rows.length ?? 0) > 3);
  assert.equal(pool.used, 0, 'given back when the run ends');
  // an older request holds all the memory: this one is refused before it reads anything
  const crowded = new ProcessBudget(100);
  const holder = createBudget(100, crowded);
  assert.ok(crowded.take(holder, 100));
  holder.units = 100;
  await assert.rejects(slices(body, { pool: crowded }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'BUSY' && error.headers?.['Retry-After'] === '1');
  assert.equal(crowded.used, 100);
  // an older request holds most of it: this one starts, waits for memory, and goes on (same answer) when the older one ends
  const partly = new ProcessBudget(400);
  const older = createBudget(100, partly);
  assert.ok(partly.take(older, 395));
  older.units = 395;
  const running = slices(body, { pool: partly });
  await new Promise((resolve) => setTimeout(resolve, 100));
  releaseBudget(older);
  const resumed = await running;
  assert.deepStrictEqual(resumed.response, first.response);
  assert.equal(partly.used, 0);
  // the wait ends with the abort of the request, and gives back what it had
  const waiting = new ProcessBudget(400);
  const holding = createBudget(100, waiting);
  assert.ok(waiting.take(holding, 399));
  holding.units = 399;
  const gone = new AbortController();
  const aborted = assert.rejects(slices(body, { pool: waiting, signal: gone.signal }), /left/);
  await new Promise((resolve) => setTimeout(resolve, 100));
  gone.abort(new Error('left'));
  await aborted;
  assert.equal(waiting.used, 399);
  releaseBudget(holding);
  // the same request alone in a process too small for it is too heavy, not busy
  const tiny = new ProcessBudget(20);
  await assert.rejects(slices(body, { pool: tiny }), (error: unknown) => error instanceof HttpError && error.code === 'STATS_TOO_HEAVY');
  assert.equal(tiny.used, 0);
  // an abort in the middle of the run gives the units back too
  const left = new AbortController();
  const prepared = await prepareQuery({ databases: stats.databases, context: context(), request: parseQueryRequest(body), maxTimeMs: 60_000, signal: left.signal, now: () => Date.parse(NOW), sliceDays: 5, pool });
  await assert.rejects(prepared.run((step) => step.done === 2 && left.abort(new Error('left'))), /left/);
  assert.equal(pool.used, 0);
});

test('every aggregation carries the id of the request as its comment', async () => {
  const comments: unknown[] = [];
  const spying: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => ({
          ...db.collection(name),
          aggregate: (pipeline, options) => {
            comments.push(options?.comment);
            return db.collection(name).aggregate(pipeline, options);
          },
        }),
      };
    },
  };
  const body = { from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'q', measures: ['revenue'] }, { id: 'd', measures: ['creditNotesCount'] }] };
  await executeQuery({ databases: spying, context: context(), request: parseQueryRequest(body), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW), requestId: 'req-12345678' });
  assert.deepEqual(comments, ['stats-service req-12345678', 'stats-service req-12345678']);
  comments.length = 0;
  await slices(body, { databases: spying });
  assert.deepEqual(comments, ['stats-service no-request-id', 'stats-service no-request-id']);
});
