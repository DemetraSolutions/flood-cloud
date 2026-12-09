import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ReadOnlyDb } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { ACCUMULATORS, DIMENSIONS, DISTINCT_ACCUMULATORS, MEASURES, MEASURE_NAMES, UNREGISTERED_CUSTOMER, isDistinct, measureOf } from '../../src/semantic/catalog.ts';
import type { DimensionContext } from '../../src/semantic/catalog.ts';
import { TGM_PRODUCT_TYPES, compilePipeline, compileWinPipeline, lineFilter, winPerimeterMatch } from '../../src/semantic/compile.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import { createFormatting, headerLines, measureKind } from '../../src/export/format.ts';
import { ELEMENT_UNITS, KEY_UNITS, MAX_DISTINCT_ELEMENTS, ProcessBudget, QueryMerge, SET_UNITS, TOO_MANY_DISTINCT, chargeElements, chargeUnion, createBudget, releaseBudget } from '../../src/semantic/merge.ts';
import { WIN_PROJECTION, winNormalizationStages } from '../../src/semantic/normalize.ts';
import { parseQueryRequest as parseWith } from '../../src/semantic/query.schema.ts';

/** The statistics of the backoffice read the customers: these tests are for a token with `customerData: 'full'`. */
const parseQueryRequest = (body: Record<string, unknown>): ReturnType<typeof parseWith> => parseWith(body, { customerData: 'full' });
import { loadProductLabels } from '../../src/semantic/reference.ts';
import type { PlaceCalendar } from '../../src/semantic/scope.ts';

const hex = (digit: string): string => digit.repeat(24);
const oid = (digit: string): ObjectId => ObjectId.createFromHexString(hex(digit));
const query = (overrides: Partial<CompiledQuery> = {}): CompiledQuery => ({ id: 'q', measures: ['customersCount'], dimensions: [], limit: 1000, ...overrides });
const group = (id: Record<string, unknown> | null, customers: unknown[], revenue = 0): Document => ({ _id: id, a_customers: customers, a_revenue: revenue });
const tooHeavy = (error: unknown): boolean => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY';

const settled = async (promise: Promise<unknown>): Promise<boolean> => {
  const marker = Symbol('pending');
  return (await Promise.race([promise.then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(marker), 30))])) !== marker;
};

// ---------- catalog ----------

test('the distinct accumulators are not sums: customersCount collects the customer ids, the others are in ACCUMULATORS', () => {
  assert.ok(isDistinct('customers') && !isDistinct('revenue') && !isDistinct('toString'));
  assert.deepEqual(Object.keys(DISTINCT_ACCUMULATORS), ['customers']);
  assert.ok(!('customers' in ACCUMULATORS));
  for (const name of MEASURE_NAMES) {
    assert.ok(measureOf(name).accumulators.every((accumulator) => accumulator in ACCUMULATORS || isDistinct(accumulator)), name);
  }
  assert.deepEqual(MEASURES.customersCount.accumulators, ['customers']);
  // counted once per sale: never safe on a dimension that expands a sale
  assert.equal((MEASURES.customersCount as { expansionSafe?: true }).expansionSafe, undefined);
  assert.equal(JSON.stringify(DISTINCT_ACCUMULATORS['customers']).includes('$$REMOVE'), true);
});

test('the customer dimension: no customer (null) is not a copy without id (unregistered); the label belongs to a customer that has an id', () => {
  assert.equal(UNREGISTERED_CUSTOMER, 'unregistered');
  const text = JSON.stringify(DIMENSIONS.customer.fields({ lang: 'it', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } }));
  assert.ok(text.includes('"unregistered"') && text.includes('$_cid') && text.includes('$customer'));
  assert.ok(JSON.stringify(DIMENSIONS.customer.label()).includes('$_cid'));
});

// ---------- compile ----------

const calendar = (id: string, start: string | null, end: string | null, companyId: string | null = null): PlaceCalendar => ({
  id: id.repeat(24),
  name: null,
  companyId,
  timezone: 'Europe/Rome',
  dayStart: '05:00',
  dayStartMinutes: 300,
  dayStartSource: 'place',
  days: { from: '2026-05-04', to: '2026-05-05' },
  paymentTypes: [],
  interval: start === null || end === null ? null : { start: new Date(start), end: new Date(end) },
});
const context: DimensionContext = { lang: 'it', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: { tobacco: [hex('a')], games: [hex('b'), hex('c')] } } };

test('a distinct accumulator is a set in the slice pipeline, and a sum stays a sum', () => {
  const pipeline = compilePipeline({ calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')], um: false, context, queries: [query({ measures: ['customersCount', 'revenue'], dimensions: ['day'] })] });
  const facet = (pipeline.at(-1) as { $facet: Record<string, Document[]> }).$facet;
  const grouped = (facet['q'] as Document[]).at(-1)?.['$group'] as Document;
  assert.deepEqual(Object.keys(grouped), ['_id', 'a_customers', 'a_revenue']);
  assert.deepEqual(grouped['a_customers'], { $addToSet: DISTINCT_ACCUMULATORS['customers'] });
  assert.ok('$sum' in (grouped['a_revenue'] as Document));
  assert.deepEqual((facet['q'] as Document[])[0], { $match: { _normal: true } });
  // the id of the customer is computed once per sale
  assert.ok(JSON.stringify(pipeline).includes('"_cid"'));
});

test('the TGM filter keeps the lines with a TGM category in their path or a product type of the three; it mixes with the other filters', () => {
  assert.deepEqual([...TGM_PRODUCT_TYPES], ['tobaccos', 'games', 'monopoly']);
  assert.deepEqual(lineFilter(undefined), {});
  assert.deepEqual(lineFilter({ tgm: true }, [hex('a')]), { $or: [{ '_lines.cats': { $in: [hex('a')] } }, { '_lines.ptype': { $in: ['tobaccos', 'games', 'monopoly'] } }] });
  // a group without TGM categories still keeps the lines of the three product types
  assert.deepEqual(lineFilter({ tgm: true }), { $or: [{ '_lines.cats': { $in: [] } }, { '_lines.ptype': { $in: ['tobaccos', 'games', 'monopoly'] } }] });
  assert.deepEqual(Object.keys(lineFilter({ tgm: true, freeProduct: 'only', sentBy: [hex('1')], categories: [hex('2')] }, [])).sort(), ['$or', '_lines.cats', '_lines.free', '_lines.sentBy']);
  const pipeline = compilePipeline({ calendars: [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z')], um: false, context, queries: [query({ measures: ['lineRevenue'], dimensions: ['productType'] })], filters: { tgm: true } });
  const stages = ((pipeline.at(-1) as { $facet: Record<string, Document[]> }).$facet['q'] as Document[]).slice(0, 3);
  assert.deepEqual(stages[2], { $match: { '_lines.excl': false, $or: [{ '_lines.cats': { $in: [hex('a'), hex('b'), hex('c')] } }, { '_lines.ptype': { $in: ['tobaccos', 'games', 'monopoly'] } }] } });
});

test('the pipeline of the winnings: the perimeter, a strict projection, the normalization, one branch per query and nothing of the sales', () => {
  const calendars = [calendar('1', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z', hex('c')), calendar('2', '2026-05-04T03:00:00Z', '2026-05-06T03:00:00Z'), calendar('3', '2026-05-05T03:00:00Z', '2026-05-07T03:00:00Z'), calendar('4', null, null)];
  const { $match } = winPerimeterMatch(calendars) as { $match: { $or: Array<{ placeId: { $in: unknown[] }; date: { $gte: Date; $lt: Date } }> } };
  assert.deepEqual(Object.keys($match), ['$or']);
  assert.equal($match.$or.length, 2);
  assert.ok(!('type' in ($match.$or[0] as object)));
  assert.equal($match.$or[0]?.placeId.$in.length, 4);
  assert.ok($match.$or[0]?.placeId.$in[0] instanceof ObjectId);
  assert.equal($match.$or[0]?.placeId.$in[1], '1'.repeat(24));
  const pipeline = compileWinPipeline({ calendars, queries: [query({ id: 'a', measures: ['winsAmount', 'winsCount'], dimensions: ['winProduct'] }), query({ id: 'b', measures: ['winsCount'], dimensions: ['company', 'day'] })] });
  assert.deepEqual(pipeline[1], { $project: { ...WIN_PROJECTION } });
  // the allowlist: the place, the game, the amount and the date, nothing else (never the barcode, the user, the stamp)
  assert.deepEqual(Object.keys(WIN_PROJECTION), ['_id', 'placeId', 'productId', 'amount', 'date']);
  assert.deepEqual(Object.values(WIN_PROJECTION), [0, 1, 1, 1, 1]);
  const facet = (pipeline.at(-1) as { $facet: Record<string, Document[]> }).$facet;
  assert.deepEqual(Object.keys(facet), ['a', 'b']);
  // no population to narrow: the branch only groups
  for (const stages of Object.values(facet)) {
    assert.equal(stages.length, 1);
    assert.ok('$group' in (stages[0] as Document));
  }
  // the name of the game comes from the catalog once the rows are known: no label in the group
  assert.deepEqual(Object.keys((facet['a']?.[0] as { $group: Document }).$group), ['_id', 'a_winsAmount', 'a_winsCount']);
  const all = JSON.stringify(pipeline);
  for (const forbidden of ['$where', '$function', '$accumulator', '$out', '$merge', '$lookup', '$unionWith', '$graphLookup', 'barcode', 'timestampId', 'userId', 'SECRET']) {
    assert.ok(!all.includes(forbidden), forbidden);
  }
});

test('the winnings carry no company: it comes from the place (a constant when the places agree, null when none has one)', () => {
  const timing = (id: string, companyId?: string | null): { id: string; timezone: string; startMinutes: number; companyId?: string | null } => ({ id: id.repeat(24), timezone: 'Europe/Rome', startMinutes: 0, ...(companyId === undefined ? {} : { companyId }) });
  const company = (places: Array<ReturnType<typeof timing>>): string => JSON.stringify((winNormalizationStages(places)[1] as { $addFields: { companyId: Document } }).$addFields.companyId);
  assert.ok(company([timing('1', hex('c'))]).includes(`"$literal":"${hex('c')}"`));
  assert.ok(company([timing('1', null)]).includes('"$literal":""'));
  assert.ok(company([timing('1')]).includes('"$literal":""'));
  const mixed = company([timing('1', hex('c')), timing('2', null)]);
  assert.ok(mixed.includes('$switch') && mixed.includes(hex('c')));
  assert.ok(winNormalizationStages([timing('1')]).length >= 5);
});

// ---------- merge ----------

test('distinct sets: the keys, the totals and the others row are UNIONS of what the slices saw, never sums of counts', async () => {
  const merge = new QueryMerge(query({ measures: ['customersCount', 'revenue'], dimensions: ['day'], limit: 1 }), createBudget());
  // an element that is not a text is not a customer; a repeated one counts once
  await merge.add([group({ day: 'd1' }, ['a', 'b'], 10), group({ day: 'd2' }, ['b', 'c'], 5), group({ day: 'd3' }, ['a', 'b'], 1)]);
  await merge.add([group({ day: 'd1' }, ['b', 'z', 'z', null, 7], 1), group({ day: 'd3' }, [], 1)]);
  const result = await merge.finish();
  assert.deepEqual(result, {
    rows: [
      { day: 'd1', customersCount: 3, revenue: 11 }, // {a, b, z}
      { day: '__others__', customersCount: 3, revenue: 7 }, // {b, c, a}: 3, not 2 + 2
    ],
    totals: { customersCount: 4, revenue: 18 }, // {a, b, c, z}: 4, not 3 + 2 + 2
    truncated: true,
  });
  // the same sets cut into slices in any other way give the same answer
  const single = new QueryMerge(query({ measures: ['customersCount', 'revenue'], dimensions: ['day'], limit: 1 }), createBudget());
  await single.add([group({ day: 'd3' }, ['b', 'a'], 2), group({ day: 'd2' }, ['c', 'b'], 5), group({ day: 'd1' }, ['z', 'a', 'b'], 11)]);
  assert.deepEqual(await single.finish(), result);
});

test('distinct sets: the order by a distinct measure and a query without dimensions', async () => {
  const slices = [group({ place: 'x' }, ['a']), group({ place: 'y' }, ['a', 'b', 'c']), group({ place: 'z' }, ['b', 'c'])];
  const sorted = new QueryMerge(query({ dimensions: ['place'], limit: 2, sort: { measure: 'customersCount', direction: 'desc' } }), createBudget());
  await sorted.add(slices);
  const result = await sorted.finish();
  assert.deepEqual(result?.rows, [
    { place: 'y', customersCount: 3 },
    { place: 'z', customersCount: 2 },
    { place: '__others__', customersCount: 1 },
  ]);
  assert.deepEqual(result?.totals, { customersCount: 3 });
  const whole = new QueryMerge(query(), createBudget());
  await whole.add([group(null, ['a', 'b'])]);
  await whole.add([group(null, ['b', 'c'])]);
  assert.deepEqual(await whole.finish(), { rows: [{ customersCount: 3 }], totals: { customersCount: 3 }, truncated: false });
  // a group with an empty set is a key with zero customers
  const empty = new QueryMerge(query({ dimensions: ['place'] }), createBudget());
  await empty.add([group({ place: 'x' }, [])]);
  assert.deepEqual((await empty.finish())?.rows, [{ place: 'x', customersCount: 0 }]);
});

test('distinct sets with overlapping categories: the totals are the union of the roots, the others row the union of the rows beyond the limit', async () => {
  // not a combination the schema allows (a distinct count is sale-level); the merge stays right whatever it is given
  const merge = new QueryMerge(query({ dimensions: ['category'], limit: 2 }), createBudget());
  await merge.add([
    group({ category: 'r', categoryLevel: 0 }, ['a', 'b']),
    group({ category: 'sub', categoryLevel: 1 }, ['b', 'c']),
    group({ category: 'free', categoryLevel: null }, ['d']),
    group({ category: 'deep', categoryLevel: 2 }, ['e', 'd']),
  ]);
  const result = await merge.finish();
  assert.deepEqual(result?.totals, { customersCount: 3 }); // {a, b, d}
  assert.deepEqual(result?.rows.map((row) => [row['category'], row['customersCount']]), [
    ['deep', 2], // the three of two customers tie: the key breaks it
    ['r', 2],
    ['__others__', 3], // {b, c} and {d}
  ]);
});

test('the elements of the sets are charged to the process budget: a key costs its sets, a new element its units, a known one nothing', async () => {
  assert.equal(MAX_DISTINCT_ELEMENTS, 500_000);
  assert.equal(createBudget().maxElements, MAX_DISTINCT_ELEMENTS);
  assert.ok(ELEMENT_UNITS > 0 && SET_UNITS > 0);
  const pool = new ProcessBudget(10_000);
  const budget = createBudget(100, pool);
  const merge = new QueryMerge(query({ measures: ['customersCount', 'revenue'], dimensions: ['day'] }), budget);
  await merge.add([group({ day: 'a' }, ['x', 'y']), group({ day: 'b' }, ['x'])]);
  const key = KEY_UNITS + 2 + SET_UNITS;
  assert.equal(budget.elements, 3);
  assert.equal(budget.units, 2 * key + 3 * ELEMENT_UNITS);
  assert.equal(pool.used, budget.units);
  // the same elements again (another slice) cost nothing, a new one costs its units
  await merge.add([group({ day: 'a' }, ['x', 'y']), group({ day: 'b' }, ['x', 'w'])]);
  assert.equal(budget.elements, 4);
  assert.equal(budget.units, 2 * key + 4 * ELEMENT_UNITS);
  releaseBudget(budget);
  assert.equal(pool.used, 0);
  // a query with no distinct accumulator pays no set
  const plain = createBudget(100, new ProcessBudget(1000));
  await new QueryMerge(query({ measures: ['revenue'], dimensions: ['day'] }), plain).add([{ _id: { day: 'a' }, a_revenue: 1 }]);
  assert.equal(plain.units, KEY_UNITS + 1);
  assert.equal(plain.elements, 0);
});

test('too many elements in the sets of a request is 503 STATS_TOO_HEAVY; so is a request that alone passes the memory of the process', async () => {
  const capped = createBudget(100, new ProcessBudget(10_000), new AbortController().signal, 3);
  const merge = new QueryMerge(query({ dimensions: ['day'] }), capped);
  await merge.add([group({ day: 'a' }, ['x', 'y']), group({ day: 'b' }, ['x'])]);
  await assert.rejects(merge.add([group({ day: 'b' }, ['y'])]), (error: unknown) => tooHeavy(error) && error instanceof HttpError && error.message === TOO_MANY_DISTINCT);
  // the elements count for every key that holds them (the key `b` holds `x` too)
  assert.equal(capped.elements, 4);
  const key = KEY_UNITS + 1 + SET_UNITS;
  const small = createBudget(100, new ProcessBudget(key + 2 * ELEMENT_UNITS));
  const alone = new QueryMerge(query({ dimensions: ['day'] }), small);
  await alone.add([group({ day: 'a' }, ['x', 'y'])]);
  await assert.rejects(alone.add([group({ day: 'a' }, ['z'])]), tooHeavy);
  assert.throws(() => chargeElements(createBudget(1, new ProcessBudget(100), new AbortController().signal, 0), 1), tooHeavy);
});

test('a request that started waits for memory when its sets grow, and goes on when an older one gives it back; an abort ends the wait', async () => {
  const key = KEY_UNITS + 1 + SET_UNITS;
  const q = query({ dimensions: ['day'] });
  for (const abort of [false, true]) {
    const pool = new ProcessBudget(2 * key + 2 * ELEMENT_UNITS);
    const older = createBudget(100, pool); // registered first: the oldest, it never waits
    const controller = new AbortController();
    const young = createBudget(100, pool, controller.signal);
    await new QueryMerge(q, older).add([group({ day: 'a' }, ['x', 'y'])]);
    const merge = new QueryMerge(q, young);
    await merge.add([group({ day: 'b' }, [])]);
    assert.equal(pool.used, 2 * key + 2 * ELEMENT_UNITS);
    // the memory is all taken: the new element waits (it is not refused)
    const waiting = merge.add([group({ day: 'b' }, ['w'])]);
    assert.equal(await settled(waiting), false);
    if (abort) {
      const ended = assert.rejects(waiting, /gone/);
      controller.abort(new Error('gone'));
      await ended;
      assert.equal(young.elements, 1);
    } else {
      releaseBudget(older);
      await waiting;
      assert.equal(young.units, key + ELEMENT_UNITS);
      assert.deepEqual((await merge.finish())?.rows, [{ day: 'b', customersCount: 1 }]);
    }
    releaseBudget(young);
    releaseBudget(older);
    assert.equal(pool.used, 0);
  }
});

test('the unions built when a merge finishes are charged to the budget: a single key is its own union (no copy), a bigger one pays, too heavy alone, waits like any other', async () => {
  const key = KEY_UNITS + 1 + SET_UNITS;
  // one key: totals are its own set, nothing to pay; no truncation: no rest to build
  const single = createBudget(100, new ProcessBudget(10_000));
  const one = new QueryMerge(query({ dimensions: ['day'] }), single);
  await one.add([group({ day: 'a' }, ['x', 'y'])]);
  const before = single.units;
  assert.deepEqual((await one.finish())?.totals, { customersCount: 2 });
  assert.equal(single.units, before);
  // two keys: the total union (3 elements) is charged, and the rest of a truncated answer (1 key: its own set, no copy)
  const pool = new ProcessBudget(10_000);
  const budget = createBudget(100, pool);
  const two = new QueryMerge(query({ dimensions: ['day'], limit: 1 }), budget);
  await two.add([group({ day: 'a' }, ['x', 'y']), group({ day: 'b' }, ['y', 'z'])]);
  const held = budget.units;
  assert.deepEqual((await two.finish())?.totals, { customersCount: 3 });
  assert.equal(budget.units - held, 3 * ELEMENT_UNITS);
  assert.equal(budget.elements, 4, 'the union is memory, not elements of the request');
  releaseBudget(budget);
  assert.equal(pool.used, 0);
  // a union that does not fit the process alone is too heavy
  const small = createBudget(100, new ProcessBudget(2 * key + 4 * ELEMENT_UNITS + 2 * ELEMENT_UNITS));
  const heavy = new QueryMerge(query({ dimensions: ['day'] }), small);
  await heavy.add([group({ day: 'a' }, ['x', 'y']), group({ day: 'b' }, ['z', 'w'])]);
  await assert.rejects(heavy.finish(), tooHeavy);
  assert.throws(() => chargeUnion(createBudget(1, new ProcessBudget(1)), 1), tooHeavy);
  // a large union lets the event loop run
  const big = createBudget(100, new ProcessBudget(10_000_000));
  const wide = new QueryMerge(query({ dimensions: ['day'] }), big);
  await wide.add([group({ day: 'a' }, Array.from({ length: 6000 }, (_, i) => `a${String(i)}`)), group({ day: 'b' }, Array.from({ length: 6000 }, (_, i) => `a${String(i + 3000)}`))]);
  assert.deepEqual((await wide.finish())?.totals, { customersCount: 9000 });
});

test('a request that finishes waits for memory for its unions, and an abort ends the wait', async () => {
  const key = KEY_UNITS + 1 + SET_UNITS;
  const q = query({ dimensions: ['day'] });
  for (const abort of [false, true]) {
    const pool = new ProcessBudget(2 * key + 2 * ELEMENT_UNITS + 4);
    const older = createBudget(100, pool);
    const controller = new AbortController();
    const young = createBudget(100, pool, controller.signal);
    assert.ok(pool.take(older, 4));
    older.units = 4;
    const merge = new QueryMerge(q, young);
    await merge.add([group({ day: 'a' }, ['x']), group({ day: 'b' }, ['y'])]);
    const finishing = merge.finish();
    assert.equal(await settled(finishing), false);
    if (abort) {
      const ended = assert.rejects(finishing, /gone/);
      controller.abort(new Error('gone'));
      await ended;
    } else {
      releaseBudget(older);
      assert.deepEqual((await finishing)?.totals, { customersCount: 2 });
    }
    releaseBudget(young);
    releaseBudget(older);
    assert.equal(pool.used, 0);
  }
});

// ---------- the labels of the games ----------

function stub(handler: (filter: Document) => Document[], calls: Array<{ collection: string; filter: Document; options: Document }> = []): ReadOnlyDb {
  return {
    collection: (name) =>
      ({
        find: (filter: Document, find: Document) => {
          calls.push({ collection: name, filter, options: find });
          return { toArray: async () => handler(filter) };
        },
      }) as never,
  };
}

test('loadProductLabels: code - name, the name or the code alone, cleaned; only the ids asked for; no id, no read', async () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const db = stub(
    () => [
      { _id: oid('1'), code: ' GM1 ', name: { it: 'Gratta', en: 'Scratch' }, secret: 'never projected' },
      { _id: oid('2'), code: 'GM2‮' },
      { _id: oid('3'), code: '', name: 'Lotto' },
      { _id: oid('4'), code: 5, name: '\u0001' },
      { _id: oid('5') },
    ],
    calls,
  );
  const labels = await loadProductLabels(db, [hex('1'), hex('1'), hex('2'), hex('3'), hex('4'), hex('5'), '__others__', 'x'], 'it', { maxTimeMs: 1000, signal: new AbortController().signal });
  assert.deepEqual([...labels], [
    [hex('1'), 'GM1 - Gratta'],
    [hex('2'), 'GM2'],
    [hex('3'), 'Lotto'],
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.collection, 'products');
  assert.deepEqual(calls[0]?.options['projection'], { code: 1, name: 1 });
  assert.equal(calls[0]?.options['limit'], 5);
  assert.equal((calls[0]?.filter['_id'] as { $in: ObjectId[] }).$in.length, 5);
  assert.equal((await loadProductLabels(db, ['__others__'], 'it', { maxTimeMs: 1000, signal: new AbortController().signal })).size, 0);
  assert.equal(calls.length, 1);
});

// ---------- schema ----------

const body = (queries: unknown[], filters?: unknown): Record<string, unknown> => ({ from: '2026-05-04', to: '2026-05-05', queries, ...(filters === undefined ? {} : { filters }) });
const refused = (value: Record<string, unknown>): Array<{ field: string; issue: string }> => {
  try {
    parseQueryRequest(value);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    return [...(error.details ?? [])];
  }
  return assert.fail('refused');
};
const one = (measures: string[], dimensions: string[] = []): Record<string, unknown> => body([{ id: 'q', measures, dimensions }]);

test('filters.tgm: only true, only on line measures', () => {
  const line = [{ id: 'q', measures: ['lineRevenue'], dimensions: ['productType'] }];
  assert.deepEqual(parseQueryRequest(body(line, { tgm: true })).filters, { categories: undefined, operators: undefined, sentBy: undefined, freeProduct: undefined, tgm: true });
  assert.equal(parseQueryRequest(body(line, { tgm: undefined })).filters, undefined);
  for (const bad of [false, 'true', 1, null, {}]) {
    assert.deepEqual(refused(body(line, { tgm: bad })), [{ field: 'filters.tgm', issue: 'unknown' }], String(bad));
  }
  for (const measures of [['revenue'], ['creditNotesCount'], ['customersCount']]) {
    assert.deepEqual(refused(body([{ id: 'q', measures }], { tgm: true })), [{ field: 'filters.tgm', issue: 'needsLineMeasures' }], measures.join());
  }
});

test('filters.tgm mixes line and win queries (the winnings are TGM by nature); sales and documents are refused; the other line filters stay strict', () => {
  const mixed = [{ id: 'l', measures: ['lineRevenue'], dimensions: ['product'] }, { id: 'w', measures: ['winsAmount'], dimensions: ['winProduct'] }];
  assert.equal(parseQueryRequest(body(mixed, { tgm: true })).filters?.tgm, true);
  assert.doesNotThrow(() => parseQueryRequest(body([{ id: 'w', measures: ['winsCount'] }], { tgm: true })));
  assert.deepEqual(refused(body([...mixed, { id: 's', measures: ['revenue'] }], { tgm: true })), [{ field: 'filters.tgm', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refused(body([...mixed, { id: 'd', measures: ['creditNotesCount'] }], { tgm: true })), [{ field: 'filters.tgm', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refused(body(mixed, { freeProduct: 'only' })), [{ field: 'filters.freeProduct', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refused(body(mixed, { categories: [hex('1')] })), [{ field: 'filters.categories', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refused(body(mixed, { sentBy: [hex('1')] })), [{ field: 'filters.sentBy', issue: 'needsLineMeasures' }]);
});

test('the unnamed text of a dimension column: a value that is there but has no values entry and no label; values and labels win, null and others are not touched', () => {
  const it = createFormatting('it');
  const cell = (row: Record<string, unknown>, values?: Record<string, string>, isOthers = false): string => it.dimension('customer', row, values, isOthers, 'Cliente', 'Senza nome');
  assert.equal(cell({ customer: 'abc' }), 'Senza nome');
  assert.equal(cell({ customer: 'abc', customerLabel: 'Acme' }), 'Acme');
  assert.equal(cell({ customer: 'abc' }, { abc: 'Valore' }), 'Valore');
  assert.equal(cell({ customer: null }), 'Cliente');
  assert.equal(cell({ customer: '__others__' }, undefined, true), 'Altri');
  assert.equal(it.dimension('customer', { customer: 'abc' }, undefined, false), 'abc');
});

test('the customers: a distinct count of a sale dimension, never across an expanded dimension, never with lines or documents', () => {
  for (const dimensions of [[], ['customer'], ['day'], ['place', 'customer'], ['operator']]) {
    assert.doesNotThrow(() => parseQueryRequest(one(['customersCount', 'revenue', 'averageTicket'], dimensions)), dimensions.join());
  }
  assert.deepEqual(refused(one(['customersCount'], ['paymentChannel'])), [{ field: 'queries.0.measures', issue: 'notSummableByDimension' }]);
  assert.deepEqual(refused(one(['customersCount', 'paymentAmount'], ['paymentChannel'])), [{ field: 'queries.0.measures', issue: 'notSummableByDimension' }]);
  assert.deepEqual(refused(one(['customersCount'], ['specificPayment'])), [{ field: 'queries.0.measures', issue: 'notSummableByDimension' }]);
  assert.deepEqual(refused(one(['customersCount'], ['product'])), [{ field: 'queries.0.dimensions', issue: 'lineDimensionNeedsLineMeasures' }]);
  assert.deepEqual(refused(one(['customersCount', 'lineRevenue'])), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  assert.deepEqual(refused(one(['customersCount', 'creditNotesCount'])), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
});

test('the winnings: a place, a company, a date and the game; never mixed with sales or documents; no filter on the operators', () => {
  for (const dimensions of [[], ['place'], ['company'], ['day'], ['weekday'], ['hour'], ['winProduct'], ['place', 'winProduct'], ['day', 'place']]) {
    assert.doesNotThrow(() => parseQueryRequest(one(['winsAmount', 'winsCount'], dimensions)), dimensions.join());
  }
  for (const dimension of ['timeSlot', 'operator', 'customer', 'documentType', 'paymentType', 'channel', 'product', 'category', 'paymentChannel', 'invoiceType']) {
    assert.deepEqual(refused(one(['winsAmount'], [dimension])), [{ field: 'queries.0.dimensions', issue: 'notForWins' }], dimension);
  }
  assert.deepEqual(refused(one(['winsAmount', 'revenue'])), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  assert.deepEqual(refused(one(['winsCount', 'lineRevenue'])), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  assert.deepEqual(refused(one(['winsCount', 'creditNotesCount'])), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  // the game means nothing for the sales, the lines or the documents
  for (const measures of [['revenue'], ['lineRevenue']]) {
    assert.deepEqual(refused(one(measures, ['winProduct'])), [{ field: 'queries.0.dimensions', issue: 'winDimensionNeedsWinMeasures' }], measures.join());
  }
  assert.deepEqual(refused(one(['creditNotesCount'], ['winProduct'])), [{ field: 'queries.0.dimensions', issue: 'notForDocuments' }]);
  assert.deepEqual(refused(body([{ id: 'q', measures: ['winsAmount'] }], { operators: [hex('1')] })), [{ field: 'filters.operators', issue: 'notForWins' }]);
  // one request may hold a query of each level
  assert.doesNotThrow(() => parseQueryRequest(body([{ id: 'a', measures: ['revenue'] }, { id: 'b', measures: ['winsAmount'], dimensions: ['winProduct'] }, { id: 'c', measures: ['creditNotesCount'] }])));
});

// ---------- export format ----------

test('the counts of the customers and of the winnings are counts, the amount of the winnings an amount; the header names the TGM filter', () => {
  assert.equal(measureKind('customersCount'), 'count');
  assert.equal(measureKind('winsCount'), 'count');
  assert.equal(measureKind('winsAmount'), 'amount');
  const meta = { source: 'raw', timezone: 'Europe/Rome', places: [], period: { from: '2026-05-04', to: '2026-05-05' }, range: null, um: false, filters: { tgm: true } } as const;
  const request = { from: '2026-05-04', to: '2026-05-05', queries: [] };
  assert.deepEqual(headerLines(createFormatting('it'), request, meta).slice(3), [{ label: 'Filtro', value: 'solo tabacchi, giochi e monopolio' }]);
  assert.deepEqual(headerLines(createFormatting('en'), request, meta).slice(3), [{ label: 'Filter', value: 'tobacco, games and monopoly only' }]);
  assert.equal(headerLines(createFormatting('en'), request, { ...meta, filters: {} }).length, 3);
});
