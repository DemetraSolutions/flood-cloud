import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountingInterval } from '../../src/semantic/accounting-day.ts';
import type { PlaceCalendar } from '../../src/semantic/scope.ts';
import { INITIAL_SLICE_DAYS, SLICE_DAYS, TARGET_SLICE_MS, nextSliceDays, periodDays, sliceCalendars } from '../../src/semantic/slices.ts';
import type { ActiveCalendar } from '../../src/semantic/slices.ts';

const calendar = (from: string, to: string, extra: Partial<PlaceCalendar> & { fromTime?: string; toTime?: string; timezone?: string; dayStartMinutes?: number } = {}): ActiveCalendar => {
  const timezone = extra.timezone ?? 'Europe/Rome';
  const dayStartMinutes = extra.dayStartMinutes ?? 300;
  const interval = accountingInterval({ from, to, fromTime: extra.fromTime, toTime: extra.toTime }, dayStartMinutes, timezone);
  return { id: '1'.repeat(24), name: null, companyId: null, timezone, dayStart: '05:00', dayStartMinutes, dayStartSource: 'place', days: { from, to }, paymentTypes: [], interval: interval as NonNullable<typeof interval> };
};

test('the size of the next slice follows the time of the last one: days that take 15 s, between 1 and 31, at most twice the last', () => {
  assert.equal(INITIAL_SLICE_DAYS, 7);
  assert.equal(TARGET_SLICE_MS, 15_000);
  assert.equal(SLICE_DAYS, 31);
  assert.equal(nextSliceDays(7, 15_000), 7); // exactly on target
  assert.equal(nextSliceDays(7, 30_000), 4); // twice too slow: half (3.5 rounds to 4)
  assert.equal(nextSliceDays(14, 60_000), 4); // four times too slow
  assert.equal(nextSliceDays(7, 1000), 14); // fast: the days grow, but at most twice
  assert.equal(nextSliceDays(20, 1000), 31); // never more than a month
  assert.equal(nextSliceDays(7, 0), 14); // a slice that took no time at all
  assert.equal(nextSliceDays(1, 600_000), 1); // never less than one day
  assert.equal(nextSliceDays(31, 15_000), 31);
});

test('the runs of a place tile its interval exactly: same boundary instants, first start and last end kept, summer time included', () => {
  for (const place of [calendar('2026-03-26', '2026-04-03'), calendar('2026-05-01', '2026-05-20', { timezone: 'America/New_York', dayStartMinutes: 0 }), calendar('2026-03-26', '2026-04-03', { fromTime: '07:30', toTime: '02:15' })]) {
    const days = periodDays(place);
    for (const size of [1, 2, 3, 100]) {
      const ranges = Array.from({ length: Math.ceil(days / size) }, (_, index) => ({ from: index * size, to: Math.min((index + 1) * size, days) }));
      const runs = ranges.flatMap((range) => sliceCalendars([place], range));
      assert.equal(runs.length, Math.ceil(days / size));
      assert.equal(runs[0]?.interval.start.getTime(), place.interval.start.getTime());
      assert.equal(runs.at(-1)?.interval.end.getTime(), place.interval.end.getTime());
      runs.slice(1).forEach((run, position) => assert.equal(run.interval.start.getTime(), (runs[position] as ActiveCalendar).interval.end.getTime()));
      assert.ok(runs.every((run) => run.interval.end.getTime() > run.interval.start.getTime()), 'a run is never empty');
    }
  }
  // the accounting day that spans the change to summer time lasts 23 hours in Rome: 2026-03-28 from 05:00 (04:00Z, offset +1) to 2026-03-29 05:00 (03:00Z, offset +2)
  const rome = calendar('2026-03-27', '2026-03-30');
  const [day] = sliceCalendars([rome], { from: 1, to: 2 });
  assert.deepEqual([day?.interval.start.toISOString(), day?.interval.end.toISOString()], ['2026-03-28T04:00:00.000Z', '2026-03-29T03:00:00.000Z']);
});

test('a place whose period is shorter than the run leaves it out', () => {
  const short = calendar('2026-05-01', '2026-05-03');
  const long = { ...calendar('2026-05-01', '2026-05-10'), id: '2'.repeat(24) };
  assert.deepEqual(sliceCalendars([short, long], { from: 0, to: 5 }).map((place) => place.id), ['1'.repeat(24), '2'.repeat(24)]);
  const later = sliceCalendars([short, long], { from: 5, to: 8 });
  assert.deepEqual(later.map((place) => place.id), ['2'.repeat(24)]);
  assert.equal(later[0]?.interval.end.getTime(), long.interval.start.getTime() + 8 * 86_400_000 - 0);
  // a period that ends inside its last day: the last run keeps the narrowed end
  const narrowed = calendar('2026-05-01', '2026-05-02', { toTime: '05:00' });
  assert.equal(sliceCalendars([narrowed], { from: 1, to: 2 })[0]?.interval.end.getTime(), narrowed.interval.end.getTime());
});
