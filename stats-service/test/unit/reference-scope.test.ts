import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCalendars, resolveDays } from '../../src/semantic/scope.ts';
import type { PlaceRecord } from '../../src/semantic/scope.ts';
import { periodDays, sliceCalendars } from '../../src/semantic/slices.ts';
import type { ActiveCalendar } from '../../src/semantic/slices.ts';

const rome = (overrides: Partial<PlaceRecord> = {}): PlaceRecord => ({ id: '1'.repeat(24), name: 'Roma', companyId: null, timezone: 'Europe/Rome', operatingTime: '05:00', paymentTypes: [], terminals: [], rooms: [], ...overrides });
const newYork = (overrides: Partial<PlaceRecord> = {}): PlaceRecord => ({ id: '2'.repeat(24), name: 'New York', companyId: null, timezone: 'America/New_York', operatingTime: null, paymentTypes: [], terminals: [], rooms: [], ...overrides });
const settings = { openingTime: '03:00', timeSlots: [] };
const iso = (date: Date | undefined): string | undefined => date?.toISOString();

test('the days of a reference derive from the days of B in the same place, whatever the request itself says', () => {
  const at = Date.parse('2026-05-06T04:00:00Z'); // 06:00 in Rome (May 6), 00:00 in New York (still May 5: the day starts at 03:00)
  assert.deepEqual(resolveDays({}, 300, 'Europe/Rome', at, { name: 'previous', base: { period: 'today' } }), { from: '2026-04-29', to: '2026-04-29' });
  assert.deepEqual(resolveDays({}, 180, 'America/New_York', at, { name: 'previous', base: { period: 'today' } }), { from: '2026-04-28', to: '2026-04-28' });
  assert.deepEqual(resolveDays({}, 300, 'Europe/Rome', at, { name: 'previous', base: { from: '2026-05-01', to: '2026-05-04' } }), { from: '2026-04-27', to: '2026-04-30' });
  assert.deepEqual(resolveDays({}, 300, 'Europe/Rome', at, { name: 'previousYear', base: { period: 'thisMonth' } }), { from: '2025-05-01', to: '2025-05-06' });
});

test('B on the day in progress: A reads its last day only for as long as the day of B has lasted, in every place on its own clock', () => {
  const at = Date.parse('2026-05-06T10:00:00Z'); // Rome 12:00 on May 6 (day from 03:00Z, 7 h elapsed); New York 06:00 on May 6 (day from 07:00Z, 3 h elapsed)
  const [roma, ny] = buildCalendars([rome(), newYork()], settings, {}, at, { name: 'previous', base: { period: 'today' } });
  assert.deepEqual(roma?.days, { from: '2026-04-29', to: '2026-04-29' });
  assert.equal(iso(roma?.interval?.start), '2026-04-29T03:00:00.000Z');
  assert.equal(iso(roma?.interval?.end), '2026-04-29T10:00:00.000Z');
  assert.equal(iso(roma?.cut), '2026-04-29T10:00:00.000Z');
  assert.equal(iso(ny?.interval?.start), '2026-04-29T07:00:00.000Z');
  assert.equal(iso(ny?.interval?.end), '2026-04-29T10:00:00.000Z');
  assert.equal(iso(ny?.cut), '2026-04-29T10:00:00.000Z');
});

test('the cut is on real instants: the days of A and B have different offsets from UTC when summer time changes between them', () => {
  const at = Date.parse('2026-03-30T10:00:00Z'); // Rome 12:00 CEST; the day began at 03:00Z. A is March 23, still CET: its day begins at 04:00Z
  const [roma] = buildCalendars([rome()], settings, {}, at, { name: 'previous', base: { period: 'today' } });
  assert.equal(iso(roma?.interval?.start), '2026-03-23T04:00:00.000Z');
  assert.equal(iso(roma?.cut), '2026-03-23T11:00:00.000Z');
  assert.equal(iso(roma?.interval?.end), '2026-03-23T11:00:00.000Z');
});

test('the days before the last one of A are read whole: only the last day is cut', () => {
  const at = Date.parse('2026-05-06T10:00:00Z');
  const [roma] = buildCalendars([rome()], settings, {}, at, { name: 'previous', base: { from: '2026-05-04', to: '2026-05-06' } });
  assert.deepEqual(roma?.days, { from: '2026-05-01', to: '2026-05-03' });
  assert.equal(iso(roma?.interval?.start), '2026-05-01T03:00:00.000Z');
  assert.equal(iso(roma?.interval?.end), '2026-05-03T10:00:00.000Z');
  // previous year of a period that ends today: the same dates a year before, the last day cut
  const [year] = buildCalendars([rome()], settings, {}, at, { name: 'previousYear', base: { from: '2026-05-04', to: '2026-05-06' } });
  assert.deepEqual(year?.days, { from: '2025-05-04', to: '2025-05-06' });
  assert.equal(iso(year?.interval?.end), '2025-05-06T10:00:00.000Z');
});

test('no cut when the last day of B is over or not yet reached', () => {
  const at = Date.parse('2026-05-06T10:00:00Z');
  for (const base of [{ period: 'yesterday' }, { period: 'lastWeek' }, { from: '2026-05-01', to: '2026-05-05' }, { from: '2026-05-07', to: '2026-05-08' }] as const) {
    const [roma] = buildCalendars([rome()], settings, {}, at, { name: 'previous', base });
    assert.equal(roma?.cut, undefined, JSON.stringify(base));
    assert.ok(!('cut' in (roma as object)));
  }
  // the whole day of A is read
  const [yesterday] = buildCalendars([rome()], settings, {}, at, { name: 'previous', base: { period: 'yesterday' } });
  assert.equal(iso(yesterday?.interval?.start), '2026-04-28T03:00:00.000Z');
  assert.equal(iso(yesterday?.interval?.end), '2026-04-29T03:00:00.000Z');
});

test('a request that is not by reference is as before: no cut', () => {
  const [roma] = buildCalendars([rome()], settings, { period: 'today' }, Date.parse('2026-05-06T10:00:00Z'));
  assert.ok(!('cut' in (roma as object)));
  assert.equal(iso(roma?.interval?.end), '2026-05-07T03:00:00.000Z');
});

test('the cut combines with the hours: the earlier end wins, and a start after the cut leaves nothing to read', () => {
  const at = Date.parse('2026-05-06T10:00:00Z'); // the cut of A is 2026-04-29T10:00Z = 12:00 local
  const base = { period: 'today' } as const;
  // toTime before the cut (accounting timeline 05:00..09:00 local, the minute included): the hours decide, the cut still applies
  const [early] = buildCalendars([rome()], settings, { fromTime: '06:00', toTime: '09:00' }, at, { name: 'previous', base });
  assert.equal(iso(early?.interval?.start), '2026-04-29T04:00:00.000Z');
  assert.equal(iso(early?.interval?.end), '2026-04-29T07:01:00.000Z');
  assert.equal(iso(early?.cut), '2026-04-29T10:00:00.000Z');
  // toTime after the cut: the cut decides
  const [late] = buildCalendars([rome()], settings, { fromTime: '06:00', toTime: '23:00' }, at, { name: 'previous', base });
  assert.equal(iso(late?.interval?.end), '2026-04-29T10:00:00.000Z');
  // an hours window that begins after the cut: nothing to read, the cut is still told
  const [none] = buildCalendars([rome()], settings, { fromTime: '14:00' }, at, { name: 'previous', base });
  assert.equal(none?.interval, null);
  assert.equal(iso(none?.cut), '2026-04-29T10:00:00.000Z');
  // hours that leave nothing by themselves (a single day whose end precedes its start)
  const [empty] = buildCalendars([rome()], settings, { fromTime: '14:00', toTime: '08:00' }, at, { name: 'previous', base });
  assert.equal(empty?.interval, null);
  assert.equal(iso(empty?.cut), '2026-04-29T10:00:00.000Z');
});

test('the cut at the very start of the day of B leaves nothing of a single day of A', () => {
  const at = Date.parse('2026-05-06T03:00:00Z'); // Rome 05:00: the day of May 6 has just begun
  const [roma] = buildCalendars([rome()], settings, {}, at, { name: 'previous', base: { period: 'today' } });
  assert.equal(roma?.interval, null);
  assert.equal(iso(roma?.cut), '2026-04-29T03:00:00.000Z');
});

test('the slices of a period whose last day is cut tile it exactly: the last slice ends at the cut, the others at the start of a day', () => {
  const at = Date.parse('2026-05-12T10:00:00Z'); // B: May 3 to May 12 (today), 10 days; A: the 10 days before, the last one cut at 12:00 local
  const [roma] = buildCalendars([rome({ operatingTime: '05:00' })], settings, { fromTime: '07:00' }, at, { name: 'previous', base: { from: '2026-05-03', to: '2026-05-12' } });
  const calendar = roma as ActiveCalendar;
  assert.deepEqual(calendar.days, { from: '2026-04-23', to: '2026-05-02' });
  assert.equal(iso(calendar.interval.end), '2026-05-02T10:00:00.000Z');
  const days = periodDays(calendar);
  for (const size of [1, 3, 4, 100]) {
    const runs = Array.from({ length: Math.ceil(days / size) }, (_, index) => sliceCalendars([calendar], { from: index * size, to: Math.min((index + 1) * size, days) })).flat();
    assert.equal(runs[0]?.interval.start.getTime(), calendar.interval.start.getTime());
    assert.equal(runs.at(-1)?.interval.end.getTime(), Date.parse('2026-05-02T10:00:00Z'));
    runs.slice(1).forEach((run, position) => assert.equal(run.interval.start.getTime(), (runs[position] as ActiveCalendar).interval.end.getTime()));
    assert.ok(runs.every((run) => run.interval.end.getTime() > run.interval.start.getTime()));
  }
});

test('B counts only up to the accounting day in progress of each place: the days still to come have nothing to compare to', () => {
  const at = Date.parse('2026-05-13T10:00:00Z'); // Wednesday May 13: Rome 12:00 (day from 03:00Z, 7 h elapsed); New York 06:00 (day from 07:00Z, 3 h elapsed)
  const daysOf = (base: Parameters<typeof resolveDays>[0], name: 'previous' | 'previousYear', place = rome()) => buildCalendars([place], settings, {}, at, { name, base })[0];
  // this week is Monday May 11 to Wednesday May 13: the same weekdays of the week before, the last one cut
  const week = daysOf({ period: 'thisWeek' }, 'previous');
  assert.deepEqual(week?.days, { from: '2026-05-04', to: '2026-05-06' });
  assert.equal(iso(week?.cut), '2026-05-06T10:00:00.000Z');
  assert.equal(iso(week?.interval?.start), '2026-05-04T03:00:00.000Z');
  assert.equal(iso(week?.interval?.end), '2026-05-06T10:00:00.000Z');
  // this month is the 1st to the 13th: the 1st to the 13th of the month before
  const month = daysOf({ period: 'thisMonth' }, 'previous');
  assert.deepEqual(month?.days, { from: '2026-04-01', to: '2026-04-13' });
  assert.equal(iso(month?.cut), '2026-04-13T10:00:00.000Z');
  // this year: 1 January to the same date of the year before
  const year = daysOf({ period: 'thisYear' }, 'previous');
  assert.deepEqual(year?.days, { from: '2025-01-01', to: '2025-05-13' });
  assert.ok(year?.cut !== undefined);
  // previous year of the same: the dates of the days reached; a single day goes back 364 days
  assert.deepEqual(daysOf({ period: 'thisMonth' }, 'previousYear')?.days, { from: '2025-05-01', to: '2025-05-13' });
  assert.deepEqual(daysOf({ period: 'thisWeek' }, 'previousYear')?.days, { from: '2025-05-11', to: '2025-05-13' });
  assert.deepEqual(daysOf({ period: 'today' }, 'previousYear')?.days, { from: '2025-05-14', to: '2025-05-14' });
  // the first day of the month: one day reached
  const first = buildCalendars([rome()], settings, {}, Date.parse('2026-06-01T10:00:00Z'), { name: 'previous', base: { period: 'thisMonth' } })[0];
  assert.deepEqual(first?.days, { from: '2026-05-01', to: '2026-05-01' });
  // a month that is longer than the one before: 31 March reads all of February
  const march = buildCalendars([rome()], settings, {}, Date.parse('2026-03-31T10:00:00Z'), { name: 'previous', base: { period: 'thisMonth' } })[0];
  assert.deepEqual(march?.days, { from: '2026-02-01', to: '2026-02-28' });
});

test('explicit days of B that reach the day in progress, or lie wholly ahead of it', () => {
  const at = Date.parse('2026-05-13T10:00:00Z');
  const of = (base: Parameters<typeof resolveDays>[0]) => buildCalendars([rome()], settings, {}, at, { name: 'previous', base })[0];
  // May 10 to May 20 has been reached up to the 13th: four days, so the four days before May 10, the last one cut
  const reaching = of({ from: '2026-05-10', to: '2026-05-20' });
  assert.deepEqual(reaching?.days, { from: '2026-05-06', to: '2026-05-09' });
  assert.equal(iso(reaching?.cut), '2026-05-09T10:00:00.000Z');
  // ending today: the same
  assert.deepEqual(of({ from: '2026-05-10', to: '2026-05-13' })?.days, { from: '2026-05-06', to: '2026-05-09' });
  // wholly in the future: B's full length (three days) right before it, no cut
  const ahead = of({ from: '2026-05-14', to: '2026-05-16' });
  assert.deepEqual(ahead?.days, { from: '2026-05-11', to: '2026-05-13' });
  assert.ok(!('cut' in (ahead as object)));
  assert.equal(iso(ahead?.interval?.end), '2026-05-14T03:00:00.000Z');
  // wholly in the past: unchanged
  assert.deepEqual(of({ from: '2026-05-01', to: '2026-05-03' })?.days, { from: '2026-04-28', to: '2026-04-30' });
});

test('places whose accounting day in progress differs reach different days of B', () => {
  const at = Date.parse('2026-05-31T04:00:00Z'); // Rome 06:00 on May 31; New York 00:00 on May 31, before its 03:00 start: still May 30
  const [roma, ny] = buildCalendars([rome(), newYork()], settings, {}, at, { name: 'previous', base: { period: 'thisMonth' } });
  assert.deepEqual(roma?.days, { from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(ny?.days, { from: '2026-04-01', to: '2026-04-30' });
  assert.equal(iso(roma?.cut), '2026-04-30T04:00:00.000Z');
  // New York is on its May 30, begun 21 hours ago: April 30 is read for 21 hours, which ends on May 1
  assert.equal(iso(ny?.cut), '2026-05-01T04:00:00.000Z');
  // this week (Mon May 25 to Sun May 31) at the same instant: Rome has reached the Sunday, New York the Saturday
  const [weekRome, weekNy] = buildCalendars([rome(), newYork()], settings, {}, at, { name: 'previous', base: { period: 'thisWeek' } });
  assert.deepEqual(weekRome?.days, { from: '2026-05-18', to: '2026-05-24' });
  assert.deepEqual(weekNy?.days, { from: '2026-05-18', to: '2026-05-23' });
  assert.equal(iso(weekRome?.cut), '2026-05-24T04:00:00.000Z');
  assert.equal(iso(weekNy?.cut), '2026-05-24T04:00:00.000Z'); // 21 hours into its day
});
