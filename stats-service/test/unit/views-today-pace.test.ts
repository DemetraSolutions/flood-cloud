import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { OTHERS } from '../../src/semantic/compile.ts';
import type { QueryMeta, QueryResult } from '../../src/semantic/execute.ts';
import { referenceDays } from '../../src/semantic/reference-period.ts';
import { buildCalendars } from '../../src/semantic/scope.ts';
import type { PlaceRecord } from '../../src/semantic/scope.ts';
import { VIEWS } from '../../src/views/registry.ts';
import type { TodayReadResult, TodayResults } from '../../src/views/registry-types.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { TodayViewRequest } from '../../src/views/schema.ts';
import { TODAY_PACE_VIEW, hoursOf, placeReferences, sumsByHour, sumsByPlace, todayPaceOf, totalsOf } from '../../src/views/today-pace.ts';
import type { Sums } from '../../src/views/today-pace.ts';

const PLACE = '1'.repeat(24);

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

const sums = (revenue: number, salesCount: number, covers = 0, revenueWithCovers = 0): Sums => ({ revenue, salesCount, covers, revenueWithCovers });
const result = (rows: Array<Record<string, unknown>>): QueryResult => ({ rows, totals: {}, truncated: false });
const meta = (from: string, cut?: string): QueryMeta => ({ source: 'raw', timezone: 'Europe/Rome', places: [], period: { from, to: from }, range: null, um: false, ...(cut === undefined ? {} : { cut }) });

test('the view of the day in progress: the keys it admits and the reads the server fixes', () => {
  assert.ok(VIEWS.includes(TODAY_PACE_VIEW));
  const parsed = parseViewRequest({ view: 'todayPace' }) as TodayViewRequest;
  assert.equal(parsed.sides, 'today');
  assert.equal(parsed.tables, false);
  assert.equal(parsed.request.period, 'today');
  assert.deepEqual(
    parsed.reads.map((read) => [read.id, read.weeksBack, read.whole, read.request.reference, read.reference, read.request.period, read.request.queries.map((query) => query.id)]),
    [
      ['cut1', 1, false, 'previous', 'previous', undefined, ['perPlace']],
      ['cut2', 2, false, 'previous', 'previous', undefined, ['perPlace']],
      ['cut3', 3, false, 'previous', 'previous', undefined, ['perPlace']],
      ['cut4', 4, false, 'previous', 'previous', undefined, ['perPlace']],
      ['whole1', 1, true, 'previous', 'previous', undefined, ['perPlace', 'byHour']],
      ['whole2', 2, true, 'previous', 'previous', undefined, ['perPlace', 'byHour']],
      ['whole3', 3, true, 'previous', 'previous', undefined, ['perPlace', 'byHour']],
      ['whole4', 4, true, 'previous', 'previous', undefined, ['perPlace', 'byHour']],
    ],
  );
  assert.deepEqual(parsed.request.queries.map((query) => query.id), ['perPlace', 'byHour']);
  const placed = parseViewRequest({ view: 'todayPace', params: {}, places: [PLACE] }) as TodayViewRequest;
  assert.deepEqual(placed.request.places, [PLACE]);
  assert.ok(placed.reads.every((read) => read.request.places?.[0] === PLACE));
});

test('the view of the day in progress refuses everything but view, params and places', () => {
  for (const key of ['from', 'to', 'period', 'fromTime', 'toTime', 'reference', 'tables', 'a', 'b', 'queries', 'filters']) {
    assert.deepEqual(issuesOf({ view: 'todayPace', [key]: key === 'a' || key === 'b' ? {} : 'today' }), [{ field: key, issue: 'unknown' }], key);
  }
  // `places` stays a place list even beside `a`
  assert.deepEqual(issuesOf({ view: 'todayPace', a: {}, places: [PLACE] }), [{ field: 'a', issue: 'unknown' }]);
  assert.deepEqual(issuesOf({ view: 'todayPace', places: 'x' }), [{ field: 'places', issue: 'type' }]);
  assert.deepEqual(issuesOf({ view: 'todayPace', params: { x: 'y' } }), [{ field: 'params.x', issue: 'unknown' }]);
});

test('referenceDays moves back by weeksBack weeks (1 by default) and calendars read the day whole with `whole`', () => {
  assert.deepEqual(referenceDays('previous', 'today', { from: '2026-05-12', to: '2026-05-12' }), { from: '2026-05-05', to: '2026-05-05' });
  for (const [weeks, day] of [[1, '2026-05-05'], [2, '2026-04-28'], [3, '2026-04-21'], [4, '2026-04-14']] as const) {
    assert.deepEqual(referenceDays('previous', 'today', { from: '2026-05-12', to: '2026-05-12' }, weeks), { from: day, to: day });
  }
  assert.deepEqual(referenceDays('previousYear', 'today', { from: '2026-05-12', to: '2026-05-12' }, 3), { from: '2025-05-13', to: '2025-05-13' });
  const place: PlaceRecord = { id: PLACE, name: 'Roma', companyId: null, timezone: 'Europe/Rome', operatingTime: '04:00', paymentTypes: [], terminals: [], rooms: [] };
  const settings = { openingTime: null, timeSlots: [] };
  const now = Date.parse('2026-05-12T14:00:00Z');
  const base = { period: 'today' } as const;
  const [cut] = buildCalendars([place], settings, {}, now, { name: 'previous', base, weeksBack: 2 });
  assert.deepEqual(cut?.days, { from: '2026-04-28', to: '2026-04-28' });
  assert.equal(cut?.cut?.toISOString(), '2026-04-28T14:00:00.000Z');
  assert.equal(cut?.interval?.end.toISOString(), '2026-04-28T14:00:00.000Z');
  const [whole] = buildCalendars([place], settings, {}, now, { name: 'previous', base, weeksBack: 2, whole: true });
  assert.deepEqual(whole?.days, { from: '2026-04-28', to: '2026-04-28' });
  assert.equal(whole?.cut, undefined);
  assert.equal(whole?.interval?.start.toISOString(), '2026-04-28T02:00:00.000Z');
  assert.equal(whole?.interval?.end.toISOString(), '2026-04-29T02:00:00.000Z');
});

test('the sums by place and by hour skip the others, the rows without a place and the hours that are not hours', () => {
  const byPlace = sumsByPlace(result([{ place: 'p1', revenue: 10, salesCount: 1 }, { place: 'p1', revenue: 5, salesCount: 1, covers: 2, revenueWithCovers: 5 }, { place: OTHERS, revenue: 99 }, { place: null, revenue: 7 }, { place: 'p2', revenue: 'x' }]));
  assert.deepEqual([...byPlace.keys()], ['p1', 'p2']);
  assert.deepEqual(byPlace.get('p1'), sums(15, 2, 2, 5));
  assert.deepEqual(byPlace.get('p2'), sums(0, 0));
  const byHour = sumsByHour(result([{ hour: 9, revenue: 3, salesCount: 1 }, { hour: 9, revenue: 2, salesCount: 1 }, { hour: 24, revenue: 1 }, { hour: OTHERS, revenue: 1 }, { hour: 0, revenue: 4, salesCount: 1 }]));
  assert.deepEqual([...byHour.keys()], [9, 0]);
  assert.deepEqual(byHour.get(9), sums(5, 2));
});

test('the totals: two decimals, the ratios recomputed from the sums and null over a zero denominator', () => {
  assert.deepEqual(totalsOf(sums(100, 3, 4, 80)), { revenue: 100, salesCount: 3, averageTicket: 33.33, revenueWithCovers: 80, covers: 4, averagePerCover: 20 });
  assert.deepEqual(totalsOf(sums(0, 0)), { revenue: 0, salesCount: 0, averageTicket: null, revenueWithCovers: 0, covers: 0, averagePerCover: null });
  assert.equal(totalsOf(sums(10.005, 1.005)).revenue, 10.01);
});

test('the reference of a place: only the days it sold on, measure by measure, cut and whole; none without a day', () => {
  const cut = [new Map([['a', sums(10, 1)], ['b', sums(5, 1)]]), new Map([['a', sums(30, 3)]]), new Map<string, Sums>(), new Map([['a', sums(20, 2)]])];
  const whole = [new Map([['a', sums(20, 2)], ['b', sums(10, 2)]]), new Map([['a', sums(40, 4)], ['b', sums(0, 0)]]), new Map([['c', sums(0, 0)]]), new Map([['a', sums(60, 6)]])];
  const references = placeReferences(cut, whole);
  assert.deepEqual([...references.keys()].sort(), ['a', 'b']);
  // a: days 1, 2, 4 (day 3 has no row)
  assert.deepEqual(references.get('a'), { cut: sums(20, 2), whole: sums(40, 4) });
  // b: day 1 only (day 2 has a row of no sales: closed); day 3 has a row of no cut
  assert.deepEqual(references.get('b'), { cut: sums(5, 1), whole: sums(10, 2) });
  assert.equal(references.has('c'), false);
});

test('the hours: every hour of today or of a reference day, the average over the days the perimeter sold on, 0 where a day has no row', () => {
  const today = new Map([[10, sums(8, 1)]]);
  const whole = [new Map([[10, sums(10, 1)], [12, sums(20, 2)]]), new Map<number, Sums>(), new Map([[12, sums(40, 4)]])];
  assert.deepEqual(hoursOf(today, whole, [true, false, true]), [
    { hour: 10, today: totalsOf(sums(8, 1)), reference: totalsOf(sums(5, 0.5)) },
    { hour: 12, today: totalsOf(sums(0, 0)), reference: totalsOf(sums(30, 3)) },
  ]);
  assert.deepEqual(hoursOf(today, [new Map()], [false]), [{ hour: 10, today: totalsOf(sums(8, 1)), reference: null }]);
});

/** A read of a view of the day in progress. */
const read = (from: string, perPlace: Array<Record<string, unknown>>, byHour: Array<Record<string, unknown>> = [], cut?: string): TodayReadResult => ({ meta: meta(from, cut), results: { perPlace: result(perPlace), byHour: result(byHour) } });

test('todayPaceOf: additive projection never goes below what was sold, a new place keeps its sold, a place alone with a reference', () => {
  const results: TodayResults = {
    today: read('2026-05-12', [{ place: 'a', revenue: 100, salesCount: 4, covers: 2, revenueWithCovers: 50 }, { place: 'n', revenue: 10, salesCount: 1 }], [{ hour: 10, revenue: 110, salesCount: 5, covers: 2, revenueWithCovers: 50 }]),
    cut: [read('2026-05-05', [{ place: 'a', revenue: 80, salesCount: 4, covers: 4, revenueWithCovers: 80 }], [], '2026-05-05T14:00:00.000Z'), read('2026-04-28', []), read('2026-04-21', []), read('2026-04-14', [])],
    whole: [
      read('2026-05-05', [{ place: 'a', revenue: 70, salesCount: 5, covers: 3, revenueWithCovers: 70 }], [{ hour: 10, revenue: 70, salesCount: 5 }]),
      read('2026-04-28', []),
      read('2026-04-21', []),
      read('2026-04-14', []),
    ],
  };
  const pace = todayPaceOf(results);
  assert.ok(pace !== null);
  // after the hour the reference sold 1 sale more and, in revenue, covers and amount with covers, less (impossible with real data): each measure is never below what was sold
  assert.deepEqual(pace.today, totalsOf(sums(110, 5, 2, 50)));
  assert.deepEqual(pace.reference, totalsOf(sums(80, 4, 4, 80)));
  assert.deepEqual(pace.projection, totalsOf(sums(110, 6, 2, 50)));
  assert.equal(pace.daysCounted, 1);
  assert.equal(pace.cut, '2026-05-05T14:00:00.000Z');
  assert.deepEqual(pace.referenceDays, ['2026-05-05', '2026-04-28', '2026-04-21', '2026-04-14']);
});

test('todayPaceOf: no row anywhere is null; only the reads have rows, today is 0; a cut that is absent is null', () => {
  const empty = (from: string): TodayReadResult => read(from, []);
  const days = ['2026-05-05', '2026-04-28', '2026-04-21', '2026-04-14'];
  const none: TodayResults = { today: empty('2026-05-12'), cut: days.map(empty), whole: days.map(empty) };
  assert.equal(todayPaceOf(none), null);
  const only = todayPaceOf({ ...none, today: read('2026-05-12', [], [{ hour: 3, revenue: 1, salesCount: 1 }]) });
  assert.equal(only?.cut, null);
  assert.equal(only?.reference, null);
  assert.deepEqual(only?.today, totalsOf(sums(0, 0)));
  assert.equal(only?.daysCounted, 0);
  assert.equal(only?.hours[0]?.reference, null);
  assert.equal(TODAY_PACE_VIEW.derive(none, {}), null);
});
