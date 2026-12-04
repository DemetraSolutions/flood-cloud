import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comparison, CompareResult, CompareRow } from '../../src/compare/compare.merge.ts';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { COMPARE_QUERIES, WATERFALLS_VIEW, WATERFALL_QUERIES, contributionWaterfall, roundedQuotient, ticketWaterfall, waterfallsOf } from '../../src/views/waterfall.ts';
import type { Waterfall } from '../../src/views/waterfall.ts';

// The vectors of `backoffice/src/app/features/stats/compare/waterfall.spec.ts`, with the same inputs and the same expected outputs. The page gave the names of
// the steps with their values; the view gives the kind of each step (the texts stay with the clients).

/** A comparison as the backoffice tests build it (`testing/compare.ts`). */
const cmp = (a: number, b: number): Comparison => ({ a, b, diff: b - a, pct: a === 0 ? null : Math.round(((b - a) / a) * 10000) / 100 });

const totals = (ra: number, rb: number, na: number, nb: number): Record<string, Comparison> => ({ revenue: cmp(ra, rb), salesCount: cmp(na, nb) });

const values = (waterfall: Waterfall | null): number[] => {
  assert.ok(waterfall !== null);
  return waterfall.steps.map((step) => step.value);
};

test('roundedQuotient rounds half away from zero on whole numbers, whatever the signs', () => {
  assert.equal(roundedQuotient(5n, 2n), 3n);
  assert.equal(roundedQuotient(-5n, 2n), -3n);
  assert.equal(roundedQuotient(5n, -2n), -3n);
  assert.equal(roundedQuotient(-5n, -2n), 3n);
  assert.equal(roundedQuotient(7n, 3n), 2n);
  assert.equal(roundedQuotient(-7n, 3n), -2n);
  assert.equal(roundedQuotient(0n, 9n), 0n);
});

test('ticket: the difference split in the effect of the sales and the one of the average ticket', () => {
  // tA = 100, tB = 75: volume = 10 * 87.5 = 875, ticket = -25 * 15 = -375
  const waterfall = ticketWaterfall(totals(1000, 1500, 10, 20));
  assert.deepEqual(
    waterfall?.steps.map((step) => step.kind),
    ['start', 'volume', 'ticket', 'end'],
  );
  assert.deepEqual(values(waterfall), [1000, 875, -375, 1500]);
});

test('ticket: the volume effect is rounded half away from zero, also when it is negative', () => {
  // volume = -(100 + 2 * 1) / 4 cents = -25.5 -> -26; ticket = -99 + 26 = -73
  assert.deepEqual(values(ticketWaterfall(totals(1, 0.01, 2, 1))), [1, -0.26, -0.73, 0.01]);
});

test('ticket: a positive half is rounded up', () => {
  assert.deepEqual(values(ticketWaterfall(totals(1, 0.02, 1, 2))), [1, 0.51, -1.49, 0.02]);
});

test('ticket: the steps add up to the end exactly to the cent', () => {
  const [start, volume, ticket, end] = values(ticketWaterfall(totals(1234.56, 987.65, 37, 41))).map((value) => Math.round(value * 100));
  assert.equal((start as number) + (volume as number) + (ticket as number), end);
});

test('ticket: the whole difference goes to the sales when one side has none', () => {
  assert.deepEqual(values(ticketWaterfall(totals(0, 500, 0, 5))), [0, 500, 0, 500]);
  assert.deepEqual(values(ticketWaterfall(totals(300, 0, 3, 0))), [300, -300, 0, 0]);
});

test('ticket: only the ticket changes', () => {
  assert.deepEqual(values(ticketWaterfall(totals(100, 200, 10, 10))), [100, 0, 100, 200]);
});

test('ticket: nothing to show without sales and revenue, or without the totals', () => {
  assert.equal(ticketWaterfall(totals(0, 0, 0, 0)), null);
  assert.equal(ticketWaterfall({}), null);
  assert.equal(ticketWaterfall({ revenue: cmp(1, 2) }), null);
  assert.equal(ticketWaterfall({ salesCount: cmp(1, 2) }), null);
});

test('ticket: revenue without sales (a refund-only side)', () => {
  assert.deepEqual(values(ticketWaterfall(totals(0, 50, 0, 0))), [0, 50, 0, 50]);
});

const row = (key: string, a: number, b: number, extra: Partial<CompareRow> = {}): CompareRow => ({ place: key, values: { revenue: cmp(a, b) }, presence: 'both', others: false, ...extra });
const result = (rows: CompareRow[], total: { a: number; b: number }): CompareResult => ({ rows, totals: { revenue: cmp(total.a, total.b) }, truncated: { a: false, b: false } });
const names = (waterfall: Waterfall | null): string[] => {
  assert.ok(waterfall !== null);
  return waterfall.steps.map((step) => (step.kind === 'row' ? String(step.key?.['place']) : step.kind));
};

test('contribution: the rows by the size of the difference, adding up to the end', () => {
  const waterfall = contributionWaterfall(result([row('x', 10, 15), row('y', 10, 2), row('z', 10, 11)], { a: 30, b: 28 }), 'revenue', ['place']);
  assert.deepEqual(names(waterfall), ['start', 'y', 'x', 'z', 'end']);
  assert.deepEqual(values(waterfall), [30, -8, 5, 1, 28]);
});

test('contribution: the order of the server on ties, the rows that did not change skipped', () => {
  const waterfall = contributionWaterfall(result([row('x', 10, 12), row('same', 5, 5), row('y', 10, 8), row('z', 3, 5)], { a: 28, b: 30 }), 'revenue', ['place']);
  assert.deepEqual(names(waterfall), ['start', 'x', 'y', 'z', 'end']);
});

test('contribution: the others row, the rows after the tenth and what is cut folded in one step', () => {
  const rows = Array.from({ length: 12 }, (_, index) => row(`r${String(index)}`, 0, 12 - index));
  const waterfall = contributionWaterfall(result([...rows, row('o', 5, 9, { others: true })], { a: 105, b: 200 }), 'revenue', ['place']);
  // top ten diffs: 12..3 = 75; total diff = 95 -> rest = 20 (the two rows after the tenth, the others row and what the server cut)
  const all = values(waterfall);
  assert.equal(all.length, 13);
  assert.equal(names(waterfall).at(-2), 'others');
  assert.equal(all.at(-2), 20);
  assert.deepEqual(all.slice(1, -2), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  assert.equal((all[0] as number) + all.slice(1, -1).reduce((sum, value) => sum + value, 0), 200);
});

test('contribution: no rest when the rows explain the whole difference', () => {
  assert.deepEqual(names(contributionWaterfall(result([row('x', 1, 4)], { a: 1, b: 4 }), 'revenue', ['place'])), ['start', 'x', 'end']);
});

test('contribution: the running total crosses zero, with exact cents', () => {
  const all = values(contributionWaterfall(result([row('x', 0.3, -0.1), row('y', 0, 0.1)], { a: 0.3, b: 0 }), 'revenue', ['place']));
  assert.deepEqual(all, [0.3, -0.4, 0.1, 0]);
  assert.equal(Math.round(all.slice(0, -1).reduce((sum, value) => sum + value * 100, 0)), 0);
});

test('contribution: nothing to show without the measure or any money', () => {
  assert.equal(contributionWaterfall(result([], { a: 0, b: 0 }), 'lineRevenue', ['place']), null);
  assert.equal(contributionWaterfall(result([], { a: 0, b: 0 }), 'revenue', ['place']), null);
});

test('contribution: the totals when nothing changed row by row but A and B differ', () => {
  const waterfall = contributionWaterfall(result([], { a: 0, b: 5 }), 'revenue', ['place']);
  assert.deepEqual(names(waterfall), ['start', 'others', 'end']);
  assert.deepEqual(values(waterfall), [0, 5, 5]);
});

test('contribution: a row step carries only the fields of its dimension', () => {
  const rows = [row('x', 1, 2, { placeLabel: 'Roma', placeHidden: true, customer: 'c1' } as Partial<CompareRow>)];
  const waterfall = contributionWaterfall(result(rows, { a: 1, b: 2 }), 'revenue', ['place', 'placeLabel']);
  assert.deepEqual(waterfall?.steps[1], { kind: 'row', value: 1, key: { place: 'x', placeLabel: 'Roma' } });
});

test('the three waterfalls of a comparison: the ticket from the totals, the categories by line revenue, the stores by revenue', () => {
  const categories: CompareResult = {
    rows: [{ category: 'c1', categoryLabel: 'Cibo', categoryLevel: 0, values: { lineRevenue: cmp(1, 3) }, presence: 'both', others: false }],
    totals: { lineRevenue: cmp(1, 3) },
    truncated: { a: false, b: false },
  };
  const waterfalls = waterfallsOf({ total: { rows: [], totals: totals(10, 20, 1, 2), truncated: { a: false, b: false } }, categories, places: result([row('p', 10, 20, { placeLabel: 'Roma' })], { a: 10, b: 20 }) });
  assert.deepEqual(values(waterfalls.ticket), [10, 10, 0, 20]);
  assert.deepEqual(waterfalls.categories?.steps[1], { kind: 'row', value: 2, key: { category: 'c1', categoryLabel: 'Cibo' } });
  assert.deepEqual(waterfalls.places?.steps[1], { kind: 'row', value: 10, key: { place: 'p', placeLabel: 'Roma' } });
  assert.deepEqual(WATERFALLS_VIEW.derive({ total: { rows: [], totals: {}, truncated: { a: false, b: false } }, categories, places: result([], { a: 0, b: 0 }) }, {}), { ticket: null, categories: waterfalls.categories, places: null });
});

test('the queries: the eight of the comparison page with the tables, the three of the waterfalls without, with the same definitions and the limits of the page', () => {
  assert.equal(COMPARE_QUERIES.length, 8);
  assert.deepEqual(
    COMPARE_QUERIES.map((query) => query['id']),
    ['total', 'byDay', 'products', 'categories', 'departments', 'companies', 'places', 'operators'],
  );
  assert.deepEqual(COMPARE_QUERIES[0], { id: 'total', measures: ['revenue', 'salesCount', 'averageTicket', 'covers', 'refundAmount', 'discount'] });
  assert.deepEqual(COMPARE_QUERIES[1], { id: 'byDay', measures: ['revenue'], dimensions: ['day'], limit: 400 });
  assert.deepEqual(COMPARE_QUERIES[3], { id: 'categories', measures: ['lineRevenue'], dimensions: ['category'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } });
  assert.deepEqual(COMPARE_QUERIES[6], { id: 'places', measures: ['revenue'], dimensions: ['place'], limit: 200, sort: { measure: 'revenue', direction: 'desc' } });
  assert.deepEqual(WATERFALLS_VIEW.queries({}, true), COMPARE_QUERIES);
  assert.deepEqual(WATERFALLS_VIEW.queries({}, false), WATERFALL_QUERIES);
  assert.deepEqual(
    WATERFALL_QUERIES.map((query) => query['id']),
    ['total', 'categories', 'places'],
  );
  for (const query of WATERFALL_QUERIES) {
    assert.equal(COMPARE_QUERIES.find((one) => one['id'] === query['id']), query);
  }
  // every one passes the validation, with the operators of a side
  assert.equal(parseQueryRequest({ period: 'today', filters: { operators: ['a'.repeat(24)] }, queries: COMPARE_QUERIES }).queries.length, 8);
});
