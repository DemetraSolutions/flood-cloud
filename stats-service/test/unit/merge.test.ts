import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Document } from 'mongodb';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import { HttpError } from '../../src/http/errors.ts';
import { parseDecimal, toNumber } from '../../src/semantic/decimal.ts';
import type { Decimal } from '../../src/semantic/decimal.ts';
import { KEY_UNITS, MAX_GROUPS, PROCESS_UNITS, ProcessBudget, QueryMerge, YIELD_EVERY, compareValues, admit, createBudget, evaluate, releaseBudget } from '../../src/semantic/merge.ts';

const query = (overrides: Partial<CompiledQuery> = {}): CompiledQuery => ({ id: 'q', measures: ['revenue'], dimensions: [], limit: 1000, ...overrides });
const group = (id: Record<string, unknown> | null, sums: Record<string, number>, labels: Record<string, unknown> = {}): Document => ({ _id: id, ...labels, ...Object.fromEntries(Object.entries(sums).map(([name, value]) => [`a_${name}`, value])) });
const merged = async (q: CompiledQuery, slices: Document[][], max?: number): ReturnType<QueryMerge['finish']> => {
  const merge = new QueryMerge(q, createBudget(max));
  for (const slice of slices) {
    await merge.add(slice);
  }
  return merge.finish();
};

const D = (text: string): Decimal => parseDecimal(text);
const N = (value: Decimal | boolean): number => toNumber(value as Decimal);

test('evaluate: the operators the catalog uses, exactly, and nothing else', async () => {
  const values: Record<string, Decimal> = { a: D('10'), b: D('4'), zero: D('0.00'), third: D('0.1'), other: D('0.2') };
  const read = (name: string): Decimal => values[name] as Decimal;
  assert.equal(N(evaluate({ $add: ['$a', '$b', 2] }, read)), 16);
  assert.equal(N(evaluate({ $add: ['$third', '$other', 0.3] }, read)), 0.6); // exactly, not 0.6000000000000001
  assert.equal(N(evaluate({ $subtract: ['$a', '$b'] }, read)), 6);
  assert.equal(N(evaluate({ $divide: ['$a', '$b'] }, read)), 2.5);
  assert.equal(evaluate({ $eq: ['$zero', 0] }, read), true);
  assert.equal(evaluate({ $eq: ['$a', 0] }, read), false);
  assert.equal(N(evaluate({ $cond: [{ $eq: ['$zero', 0] }, 7, 8] }, read)), 7);
  assert.equal(N(evaluate({ $cond: [{ $eq: ['$a', 0] }, 7, 8] }, read)), 8);
  assert.equal(N(evaluate({ $round: [{ $divide: ['$a', 3] }, 2] }, read)), 3.33);
  assert.equal(evaluate(true, read), true);
  for (const unsupported of [{ $multiply: [1, 2] }, { $add: 5 }, { $add: [1], $subtract: [1, 1] }, {}, 'text', null, [1, 2]]) {
    assert.throws(() => evaluate(unsupported as never, read), /Unsupported finalize/, JSON.stringify(unsupported));
  }
});

test('compareValues: the order of MongoDB for nulls, numbers, texts and booleans; texts by code point', async () => {
  const ordered = [null, -5, 0, 2.5, 10, '', 'A', 'a', 'a\u0000', 'ab', '', '\u{1f600}', false, true];
  for (let first = 0; first < ordered.length; first += 1) {
    for (let second = 0; second < ordered.length; second += 1) {
      assert.equal(Math.sign(compareValues(ordered[first], ordered[second])), Math.sign(first - second), `${String(first)} ${String(second)}`);
    }
  }
  // anything else is compared by its text, after the known types
  assert.ok(compareValues(new Date(0), true) > 0);
  assert.equal(compareValues(new Date(0), new Date(0)), 0);
  assert.ok(compareValues({ toString: () => 'a' }, { toString: () => 'b' }) < 0);
  // an astral character sorts after a character of the private use area, although its first UTF-16 unit is smaller
  assert.ok(compareValues('\u{10000}', '￿') > 0);
  assert.ok(compareValues('￿', '\u{10000}') < 0);
});

test('the budget of keys is shared; a key already held costs nothing; the default is 200 000', async () => {
  assert.equal(MAX_GROUPS, 200_000);
  assert.equal(createBudget().max, 200_000);
  const budget = createBudget(2);
  const first = new QueryMerge(query({ dimensions: ['day'] }), budget);
  const second = new QueryMerge(query({ id: 'r', dimensions: ['place'] }), budget);
  await first.add([group({ day: '2026-05-01' }, { revenue: 1 }), group({ day: '2026-05-02' }, { revenue: 1 })]);
  await first.add([group({ day: '2026-05-01' }, { revenue: 1 })]);
  assert.equal(first.size, 2);
  assert.equal(budget.count, 2);
  await assert.rejects(second.add([group({ place: 'x' }, { revenue: 1 })]), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /Too many rows/.test(error.message));
});

test('the slices add up per key; the label is the first that is not null; nothing added gives null', async () => {
  assert.equal(await new QueryMerge(query(), createBudget()).finish(), null);
  const result = await merged(query({ measures: ['lineRevenue', 'quantity'], dimensions: ['product'] }), [
    [group({ product: 'p1' }, { lineRevenue: 10.1, quantity: 1 }, { l_product: null }), group({ product: 'p2' }, { lineRevenue: 5, quantity: 1 }, { l_product: 'Two' })],
    [group({ product: 'p1' }, { lineRevenue: 20.2, quantity: 2 }, { l_product: 'One' }), group({ product: 'p2' }, { lineRevenue: 1, quantity: 1 }, { l_product: 'Other' })],
    [group({ product: 'p1' }, { lineRevenue: 0.3, quantity: 1 }, { l_product: 42 })],
  ]);
  assert.deepEqual(result, {
    rows: [
      { product: 'p1', productLabel: 'One', productCode: null, productName: null, lineRevenue: 30.6, quantity: 4 },
      { product: 'p2', productLabel: 'Two', productCode: null, productName: null, lineRevenue: 6, quantity: 2 },
    ],
    totals: { lineRevenue: 36.6, quantity: 6 },
    truncated: false,
  });
});

test('the same values in any order and cut into slices in any way give the same answer, to the last cent', async () => {
  const values = ['1.665', '1.665', '1.665', '0.1', '0.2', '0.3', '1e-7', '1.5E+3', '-0.045', '33.335', '0.015'];
  const asGroups = (list: string[]): Document[][] => list.map((value) => [group({ day: 'd' }, { revenue: Number(value) })]);
  const reference = await merged(query({ dimensions: ['day'] }), [asGroups(values).flat()]);
  assert.equal(reference?.rows[0]?.['revenue'], 1538.9); // 1538.9000001
  const orders = [values, [...values].reverse(), [...values.slice(5), ...values.slice(0, 5)], [...values].sort()];
  for (const order of orders) {
    assert.deepEqual(await merged(query({ dimensions: ['day'] }), asGroups(order)), reference);
    assert.deepEqual(await merged(query({ dimensions: ['day'] }), [asGroups(order).flat()]), reference);
  }
  // the half cent is rounded away from zero whatever the cut: three slices of 1.665 are 4.995
  assert.equal((await merged(query({ dimensions: ['day'] }), asGroups(['1.665', '1.665', '1.665'])))?.rows[0]?.['revenue'], 5);
});

test('order and limit: the measure descending by default, the key breaks ties, the rest is the others row; the totals count every group', async () => {
  const slices = [
    [group({ place: 'b' }, { revenue: 10 }), group({ place: 'a' }, { revenue: 10 }), group({ place: 'c' }, { revenue: 3 }), group({ place: 'd' }, { revenue: 1.01 })],
    [group({ place: 'e' }, { revenue: 0.5 }), group({ place: 'c' }, { revenue: 3 })],
  ];
  const result = await merged(query({ dimensions: ['place'], limit: 2 }), slices);
  assert.deepEqual(result, {
    rows: [
      { place: 'a', revenue: 10 },
      { place: 'b', revenue: 10 },
      { place: '__others__', revenue: 7.51 }, // 6 + 1.01 + 0.5
    ],
    totals: { revenue: 27.51 },
    truncated: true,
  });
  assert.deepEqual((await merged(query({ dimensions: ['place'], limit: 3, sort: { measure: 'revenue', direction: 'asc' } }), slices))?.rows.map((row) => row['place']), ['e', 'd', 'c', '__others__']);
  assert.deepEqual((await merged(query({ dimensions: ['place'], limit: 5, sort: { measure: 'revenue', direction: 'desc' } }), slices))?.rows.map((row) => row['place']), ['a', 'b', 'c', 'd', 'e']);
  assert.equal((await merged(query({ dimensions: ['place'], limit: 5 }), slices))?.truncated, false);
});

test('a time dimension orders ascending by its value (null first) unless a sort is asked for; the others row names the first field only', async () => {
  const slices = [[group({ hour: 13 }, { revenue: 1 }), group({ hour: null }, { revenue: 2 }), group({ hour: 2 }, { revenue: 3 }), group({ hour: 9 }, { revenue: 4 })]];
  assert.deepEqual((await merged(query({ dimensions: ['hour'], limit: 3 }), slices))?.rows.map((row) => row['hour']), [null, 2, 9, '__others__']);
  assert.deepEqual((await merged(query({ dimensions: ['hour'], limit: 2, sort: { measure: 'revenue', direction: 'desc' } }), slices))?.rows.map((row) => row['hour']), [9, 2, '__others__']);
  const two = await merged(query({ dimensions: ['specificPayment', 'day'], measures: ['revenue'], limit: 1 }), [[group({ specificPayment: 'a', specificPaymentType: 't', day: 'd1' }, { revenue: 1 }), group({ specificPayment: 'b', specificPaymentType: 't', day: 'd1' }, { revenue: 2 })]]);
  assert.deepEqual(two?.rows.at(-1), { specificPayment: '__others__', specificPaymentType: null, day: '__others__', revenue: 2 });
});

test('a query without dimensions has one group; the measures are finalized from the sums and rounded', async () => {
  const result = await merged(query({ measures: ['revenue', 'salesCount', 'averageTicket'] }), [[group(null, { revenue: 10, sales: 3 })], [group(null, { revenue: 5.005, sales: 0 })]]);
  assert.deepEqual(result, { rows: [{ revenue: 15.01, salesCount: 3, averageTicket: 5 }], totals: { revenue: 15.01, salesCount: 3, averageTicket: 5 }, truncated: false });
  const zero = await merged(query({ measures: ['averageTicket'] }), [[group(null, { revenue: 5, sales: 0 })]]);
  assert.deepEqual(zero?.rows, [{ averageTicket: 0 }]);
});

test('the categories overlap: the totals count only the roots, the others row the rows themselves', async () => {
  const rows = [
    group({ category: 'root', categoryLevel: 0 }, { lineRevenue: 10 }),
    group({ category: 'sub', categoryLevel: 1 }, { lineRevenue: 6 }),
    group({ category: 'free', categoryLevel: null }, { lineRevenue: 2 }),
    group({ category: 'deep', categoryLevel: 2 }, { lineRevenue: 1 }),
  ];
  const result = await merged(query({ measures: ['lineRevenue'], dimensions: ['category'], limit: 2 }), [rows]);
  assert.deepEqual(result?.totals, { lineRevenue: 12 });
  assert.deepEqual(result?.rows, [
    { category: 'root', categoryLevel: 0, categoryLabel: undefined, lineRevenue: 10 },
    { category: 'sub', categoryLevel: 1, categoryLabel: undefined, lineRevenue: 6 },
    { category: '__others__', categoryLevel: null, lineRevenue: 3 },
  ].map(({ categoryLabel: _label, ...row }) => row));
  assert.equal(result?.truncated, true);
});

const settled = async (promise: Promise<unknown>): Promise<boolean> => {
  const marker = Symbol('pending');
  return (await Promise.race([promise.then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(marker), 30))])) !== marker;
};

test('the process budget is shared by every request: a key costs its units, a request that started waits for memory, too heavy alone, everything given back once', async () => {
  assert.ok(PROCESS_UNITS > 0 && KEY_UNITS > 0);
  const unit = KEY_UNITS + 1; // one accumulator
  const pool = new ProcessBudget(4 * unit);
  assert.equal(pool.capacity, 4 * unit);
  const first = createBudget(100, pool);
  const second = createBudget(100, pool);
  const q = query({ dimensions: ['day'] });
  await new QueryMerge(q, first).add([group({ day: 'a' }, { revenue: 1 }), group({ day: 'b' }, { revenue: 1 }), group({ day: 'c' }, { revenue: 1 })]);
  assert.equal(first.units, 3 * unit);
  assert.equal(pool.used, 3 * unit);
  assert.ok(pool.isOldest(first) && !pool.isOldest(second));
  const other = new QueryMerge(q, second);
  await other.add([group({ day: 'a' }, { revenue: 1 })]);
  assert.equal(pool.saturated, true);
  // the second request (not the oldest) does not fail: it waits until the first gives its memory back
  const waiting = other.add([group({ day: 'b' }, { revenue: 1 })]);
  assert.equal(await settled(waiting), false);
  releaseBudget(first);
  releaseBudget(first);
  await waiting;
  assert.equal(pool.used, 2 * unit);
  assert.equal(first.units, 0);
  releaseBudget(second);
  assert.equal(pool.used, 0);
  // a request that alone passes the whole budget of the process can never be served: too heavy, not waiting
  const small = createBudget(100, new ProcessBudget(unit));
  const alone = new QueryMerge(q, small);
  await alone.add([group({ day: 'a' }, { revenue: 1 })]);
  await assert.rejects(alone.add([group({ day: 'b' }, { revenue: 1 })]), (error: unknown) => error instanceof HttpError && error.code === 'STATS_TOO_HEAVY');
  // more accumulators cost more units
  const wide = createBudget(100, new ProcessBudget(1000));
  await new QueryMerge(query({ measures: ['averageDiscount', 'revenue'], dimensions: ['day'] }), wide).add([{ _id: { day: 'a' }, a_receiptDiscount: 1, a_lineDiscount: 1, a_discountLines: 1, a_discountedSales: 1, a_revenue: 1 }]);
  assert.equal(wide.units, KEY_UNITS + 5);
});

test('no deadlock: the oldest request never waits (it may pass the capacity within its own limits), so it finishes and the next one goes on', async () => {
  const unit = KEY_UNITS + 1;
  const pool = new ProcessBudget(4 * unit);
  const q = query({ dimensions: ['day'] });
  const oldest = createBudget(100, pool);
  const younger = createBudget(100, pool);
  const mergeOldest = new QueryMerge(q, oldest);
  const mergeYounger = new QueryMerge(q, younger);
  await mergeOldest.add([group({ day: 'a' }, { revenue: 1 }), group({ day: 'b' }, { revenue: 1 }), group({ day: 'c' }, { revenue: 1 })]);
  await mergeYounger.add([group({ day: 'a' }, { revenue: 1 })]); // the memory is full
  // both want more: the younger waits, the oldest goes on above the capacity (4 keys held by it, 1 by the other)
  const waiting = mergeYounger.add([group({ day: 'b' }, { revenue: 1 })]);
  await mergeOldest.add([group({ day: 'd' }, { revenue: 1 })]);
  assert.equal(oldest.units, 4 * unit);
  assert.equal(pool.used, 5 * unit);
  assert.ok(pool.used <= 2 * pool.capacity, 'never more than twice the capacity');
  assert.equal(await settled(waiting), false);
  // when the oldest ends, the other is the oldest and goes on
  releaseBudget(oldest);
  await waiting;
  await mergeYounger.add([group({ day: 'c' }, { revenue: 1 }), group({ day: 'd' }, { revenue: 1 })]);
  assert.equal(pool.used, 4 * unit);
  assert.ok(pool.isOldest(younger));
  releaseBudget(younger);
  assert.equal(pool.used, 0);
});

test('a wait for memory ends with the signal of the request (the client left, the 15 minutes ran out) and leaves no waiter behind', async () => {
  const unit = KEY_UNITS + 1;
  const pool = new ProcessBudget(unit);
  const q = query({ dimensions: ['day'] });
  const oldest = createBudget(100, pool);
  await new QueryMerge(q, oldest).add([group({ day: 'a' }, { revenue: 1 })]);
  const controller = new AbortController();
  const young = createBudget(100, pool, controller.signal);
  const waiting = new QueryMerge(q, young).add([group({ day: 'a' }, { revenue: 1 })]);
  const outcome = assert.rejects(waiting, /gone/);
  controller.abort(new Error('gone'));
  await outcome;
  // already aborted: it does not even start to wait
  const done = new AbortController();
  done.abort(new Error('before'));
  await assert.rejects(new QueryMerge(q, createBudget(100, pool, done.signal)).add([group({ day: 'a' }, { revenue: 1 })]), /before/);
  releaseBudget(young);
  releaseBudget(oldest);
  assert.equal(pool.used, 0);
});

test('a request that starts while the memory is all taken by older ones is BUSY up front; the oldest never is', () => {
  const pool = new ProcessBudget(10);
  const holder = createBudget(100, pool);
  const late = createBudget(100, pool);
  assert.doesNotThrow(() => admit(holder));
  assert.ok(pool.take(holder, 10));
  assert.doesNotThrow(() => admit(holder));
  assert.throws(() => admit(late), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'BUSY' && error.headers?.['Retry-After'] === '1');
  releaseBudget(holder);
  assert.doesNotThrow(() => admit(late));
  releaseBudget(late);
});

test('a large merge yields to the event loop: timers run while the groups are added and while they are finalized', async () => {
  assert.equal(YIELD_EVERY, 5000);
  const groups = Array.from({ length: 12_000 }, (_, index) => group({ place: `p${String(index)}` }, { revenue: (index * 7919) % 12_000 }));
  const merge = new QueryMerge(query({ dimensions: ['place'], limit: 3 }), createBudget(100_000, new ProcessBudget(10_000_000)));
  // a task of ours goes round the event loop once per turn: the merge must give it turns
  let ticks = 0;
  let running = true;
  const turn = (): void => {
    ticks += 1;
    if (running) {
      setImmediate(turn);
    }
  };
  setImmediate(turn);
  try {
    await merge.add(groups);
    const afterAdd = ticks;
    assert.ok(afterAdd >= 2, `the loop turned while adding: ${String(afterAdd)}`);
    const result = await merge.finish();
    assert.ok(ticks - afterAdd >= 2, `the loop turned while finalizing: ${String(ticks - afterAdd)}`);
    assert.deepEqual(result?.rows.map((row) => row['revenue']), [11_999, 11_998, 11_997, 71_958_006]);
    assert.equal(result?.truncated, true);
    assert.equal(result?.totals['revenue'], 71_994_000);
  } finally {
    running = false;
  }
});
