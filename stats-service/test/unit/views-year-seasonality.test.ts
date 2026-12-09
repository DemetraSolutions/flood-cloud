import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import type { QueryMeta, QueryResult } from '../../src/semantic/execute.ts';
import { VIEWS } from '../../src/views/registry.ts';
import type { TodayReadResult } from '../../src/views/registry-types.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { TodayViewRequest } from '../../src/views/schema.ts';
import { YEAR_SEASONALITY_VIEW, monthBefore, seasonalityOf, soldByMonth } from '../../src/views/year-seasonality.ts';
import type { SeasonalityResult } from '../../src/views/year-seasonality.ts';

const PLACE = '1'.repeat(24);
const result = (rows: Array<Record<string, unknown>>): QueryResult => ({ rows, totals: {}, truncated: false });
const read = (to: string, rows: Array<Record<string, unknown>>, cut?: string): TodayReadResult => ({
  meta: { source: 'raw', timezone: 'Europe/Rome', places: [], period: { from: '2026-01-01', to }, range: null, um: false, ...(cut === undefined ? {} : { cut }) } satisfies QueryMeta,
  results: { byMonth: result(rows) },
});

function issuesOf(body: Record<string, unknown>): ErrorDetail[] {
  try {
    parseViewRequest(body);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    return [...(error.details ?? [])];
  }
  return assert.fail('the body was accepted');
}

test('the view: the last twelve months and the same days a year before, cut at the hour of today, with the places of the client only', () => {
  assert.ok(VIEWS.includes(YEAR_SEASONALITY_VIEW));
  const parsed = parseViewRequest({ view: 'yearSeasonality', places: [PLACE] }) as TodayViewRequest;
  assert.deepEqual([parsed.sides, parsed.tables, parsed.request.period, parsed.request.places], ['today', false, 'last12Months', [PLACE]]);
  assert.deepEqual(parsed.request.queries.map((query) => [query.id, query.measures, query.dimensions]), [['byMonth', ['revenue'], ['month']]]);
  assert.deepEqual(parsed.reads.map((one) => [one.id, one.reference, one.whole, one.request.reference, one.request.period, one.request.places, one.request.queries.map((query) => query.id)]), [['previousYear', 'previousYear', false, 'previousYear', undefined, [PLACE], ['byMonth']]]);
  assert.deepEqual([YEAR_SEASONALITY_VIEW.maxLines, YEAR_SEASONALITY_VIEW.guides], [12, ['sales.seasonality']]);
});

test('the view refuses everything but view, params and places: no period (the internal one included), days, hours, reference, tables or queries', () => {
  for (const key of ['from', 'to', 'period', 'fromTime', 'toTime', 'reference', 'tables', 'a', 'b', 'queries', 'filters']) {
    assert.deepEqual(issuesOf({ view: 'yearSeasonality', [key]: key === 'a' || key === 'b' ? {} : 'today' }), [{ field: key, issue: 'unknown' }], key);
  }
  assert.deepEqual(issuesOf({ view: 'yearSeasonality', period: 'last12Months' }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'abc', period: 'last12Months' }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'yearSeasonality', params: { x: 'y' } }), [{ field: 'params.x', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'yearSeasonality', places: 'x' }), [{ field: 'places', issue: 'type' }]);
});

test('monthBefore: calendar months back, across the years', () => {
  assert.equal(monthBefore('2026-12', 0), '2026-12');
  assert.equal(monthBefore('2026-12', 11), '2026-01');
  assert.equal(monthBefore('2026-03', 3), '2025-12');
  assert.equal(monthBefore('2026-01', 12), '2025-01');
  assert.equal(monthBefore('2026-01', 1), '2025-12');
});

test('soldByMonth: the months of the answer, summed; a row with no real month is left out and a value that is not a number is 0', () => {
  const sold = soldByMonth(result([{ month: '2026-11', revenue: 5 }, { month: '2026-11', revenue: 2 }, { month: '2026-10', revenue: 'x' }, { month: '__others__', revenue: 9 }, { month: '2026-11-01', revenue: 9 }, { month: 5, revenue: 1 }, { revenue: 1 }]));
  assert.deepEqual([...sold], [['2026-11', 7], ['2026-10', 0]]);
});

test('seasonalityOf: twelve months from the oldest, the same month a year before, the change, the partial month and the totals', () => {
  const period = result([{ month: '2026-12', revenue: 50.005 }, { month: '2026-11', revenue: 200 }, { month: '2026-01', revenue: 10 }, { month: '2025-12', revenue: 999 }]);
  const reference = result([{ month: '2025-12', revenue: 40 }, { month: '2025-11', revenue: 0 }, { month: '2025-01', revenue: 20 }, { month: '2024-12', revenue: 999 }]);
  const out = seasonalityOf(period, reference, '2026-12', '2025-12-09T10:00:00.000Z') as SeasonalityResult;
  assert.equal(out.measure, 'revenue');
  assert.deepEqual(out.months.map((one) => one.month), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(out.months[0], { month: '2026-01', value: 10, previous: 20, change: -0.5, partial: false });
  // no sales in the month: 0 (not a gap), and 0 over 0 has no change
  assert.deepEqual(out.months[1], { month: '2026-02', value: 0, previous: 0, change: null, partial: false });
  // a month that sold against a month that sold nothing a year before has no change either
  assert.deepEqual(out.months[10], { month: '2026-11', value: 200, previous: 0, change: null, partial: false });
  assert.deepEqual(out.months[11], { month: '2026-12', value: 50.01, previous: 40, change: (50.01 - 40) / 40, partial: true });
  assert.deepEqual(out.totals, { value: 260.01, previous: 60, change: (260.01 - 60) / 60 });
  assert.equal(out.cut, '2025-12-09T10:00:00.000Z');
});

test('seasonalityOf: no row a year before means no previous (null, not 0), no change and no total; no row at all is null; only the year before is a result', () => {
  const out = seasonalityOf(result([{ month: '2026-12', revenue: 10 }]), result([]), '2026-12', null) as SeasonalityResult;
  assert.ok(out.months.every((one) => one.previous === null && one.change === null));
  assert.deepEqual(out.totals, { value: 10, previous: null, change: null });
  assert.equal(out.cut, null);
  assert.equal(seasonalityOf(result([]), result([]), '2026-12', null), null);
  const only = seasonalityOf(result([]), result([{ month: '2025-12', revenue: 7 }]), '2026-12', null) as SeasonalityResult;
  assert.deepEqual(only.totals, { value: 0, previous: 7, change: -1 });
});

test('the view derives from the period read and the read of the year before, the months ending where the period ends', () => {
  const out = YEAR_SEASONALITY_VIEW.derive({ today: read('2027-02-28', [{ month: '2027-02', revenue: 5 }]), cut: [read('2026-02-28', [{ month: '2026-02', revenue: 4 }], '2026-02-20T08:00:00.000Z')], whole: [] }, {}) as SeasonalityResult;
  assert.deepEqual([out.months[0]?.month, out.months[11]?.month, out.cut], ['2026-03', '2027-02', '2026-02-20T08:00:00.000Z']);
  assert.deepEqual(out.months[11], { month: '2027-02', value: 5, previous: 4, change: 0.25, partial: true });
  // a read without a cut says none
  const without = YEAR_SEASONALITY_VIEW.derive({ today: read('2027-02-28', [{ month: '2027-02', revenue: 5 }]), cut: [read('2026-02-28', [])], whole: [] }, {}) as SeasonalityResult;
  assert.equal(without.cut, null);
});
