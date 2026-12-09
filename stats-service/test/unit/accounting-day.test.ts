import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_TIME_ZONE,
  INTERNAL_PERIODS,
  PERIODS,
  PERIOD_MAX_DAYS,
  currentAccountingDay,
  resolvePeriod,
  accountingInterval,
  addDays,
  countDays,
  formatClock,
  isCalendarDay,
  isValidTimeZone,
  localToUtc,
  parseClock,
  resolveDayStart,
  resolveTimeZone,
} from '../../src/semantic/accounting-day.ts';

const iso = (date: Date): string => date.toISOString();

test('time zones: valid names, invalid ones fall back to the default', () => {
  assert.equal(isValidTimeZone('Europe/Rome'), true);
  assert.equal(isValidTimeZone('America/New_York'), true);
  for (const bad of ['Mars/Phobos', '', 42, null, undefined]) {
    assert.equal(isValidTimeZone(bad), false);
  }
  assert.equal(resolveTimeZone('America/New_York'), 'America/New_York');
  assert.equal(resolveTimeZone('Mars/Phobos'), DEFAULT_TIME_ZONE);
  assert.equal(resolveTimeZone(undefined), 'Europe/Rome');
});

test('clock times and calendar days', () => {
  assert.equal(parseClock('05:00'), 300);
  assert.equal(parseClock('23:59'), 1439);
  for (const bad of ['5:00', '24:00', '12:60', '', 'ab:cd', 5, null, undefined]) {
    assert.equal(parseClock(bad), null);
  }
  assert.equal(formatClock(300), '05:00');
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(1439), '23:59');
  assert.equal(isCalendarDay('2026-02-28'), true);
  for (const bad of ['2026-02-30', '2026-13-01', '26-01-01', '2026-1-1', 5, null]) {
    assert.equal(isCalendarDay(bad), false);
  }
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(countDays('2026-05-04', '2026-05-04'), 1);
  assert.equal(countDays('2026-05-04', '2026-05-10'), 7);
  assert.equal(countDays('2026-05-05', '2026-05-04'), 0);
});

test('localToUtc: ordinary days, the 23-hour and the 25-hour days of Europe/Rome', () => {
  assert.equal(iso(localToUtc('2026-05-04', 5 * 60, 'Europe/Rome')), '2026-05-04T03:00:00.000Z');
  assert.equal(iso(localToUtc('2026-01-10', 0, 'Europe/Rome')), '2026-01-09T23:00:00.000Z');
  // spring forward: 29 March 2026, 02:00 CET becomes 03:00 CEST
  assert.equal(iso(localToUtc('2026-03-29', 0, 'Europe/Rome')), '2026-03-28T23:00:00.000Z');
  assert.equal(iso(localToUtc('2026-03-30', 0, 'Europe/Rome')), '2026-03-29T22:00:00.000Z');
  assert.equal(iso(localToUtc('2026-03-29', 3 * 60, 'Europe/Rome')), '2026-03-29T01:00:00.000Z');
  // fall back: 25 October 2026, 03:00 CEST becomes 02:00 CET
  assert.equal(iso(localToUtc('2026-10-25', 0, 'Europe/Rome')), '2026-10-24T22:00:00.000Z');
  assert.equal(iso(localToUtc('2026-10-26', 0, 'Europe/Rome')), '2026-10-25T23:00:00.000Z');
});

test('localToUtc: a time that does not exist goes to the next valid instant, an ambiguous one takes the first occurrence', () => {
  assert.equal(iso(localToUtc('2026-03-29', 2 * 60 + 30, 'Europe/Rome')), '2026-03-29T01:00:00.000Z');
  assert.equal(iso(localToUtc('2026-03-29', 2 * 60, 'Europe/Rome')), '2026-03-29T01:00:00.000Z');
  assert.equal(iso(localToUtc('2026-10-25', 2 * 60 + 30, 'Europe/Rome')), '2026-10-25T00:30:00.000Z');
  assert.equal(iso(localToUtc('2026-10-25', 2 * 60, 'Europe/Rome')), '2026-10-25T00:00:00.000Z');
});

test('localToUtc: America/New_York', () => {
  assert.equal(iso(localToUtc('2026-05-04', 3 * 60, 'America/New_York')), '2026-05-04T07:00:00.000Z');
  assert.equal(iso(localToUtc('2026-01-04', 3 * 60, 'America/New_York')), '2026-01-04T08:00:00.000Z');
  assert.equal(iso(localToUtc('2026-03-08', 2 * 60 + 30, 'America/New_York')), '2026-03-08T07:00:00.000Z');
  assert.equal(iso(localToUtc('2026-11-01', 1 * 60 + 30, 'America/New_York')), '2026-11-01T05:30:00.000Z');
});

test('accountingInterval: whole days, with the length of the day in summer-time changes', () => {
  const hours = (interval: { start: Date; end: Date } | null): number => ((interval as { start: Date; end: Date }).end.getTime() - (interval as { start: Date; end: Date }).start.getTime()) / 3_600_000;
  assert.equal(hours(accountingInterval({ from: '2026-03-29', to: '2026-03-29' }, 0, 'Europe/Rome')), 23);
  assert.equal(hours(accountingInterval({ from: '2026-10-25', to: '2026-10-25' }, 0, 'Europe/Rome')), 25);
  assert.equal(hours(accountingInterval({ from: '2026-05-04', to: '2026-05-05' }, 0, 'Europe/Rome')), 48);
  const rome = accountingInterval({ from: '2026-05-04', to: '2026-05-05' }, 300, 'Europe/Rome');
  assert.deepEqual([iso(rome?.start as Date), iso(rome?.end as Date)], ['2026-05-04T03:00:00.000Z', '2026-05-06T03:00:00.000Z']);
  // the day opens at 05:00 and spans the change
  const dst = accountingInterval({ from: '2026-03-28', to: '2026-03-28' }, 300, 'Europe/Rome');
  assert.deepEqual([iso(dst?.start as Date), iso(dst?.end as Date)], ['2026-03-28T04:00:00.000Z', '2026-03-29T03:00:00.000Z']);
  const newYork = accountingInterval({ from: '2026-05-04', to: '2026-05-05' }, 180, 'America/New_York');
  assert.deepEqual([iso(newYork?.start as Date), iso(newYork?.end as Date)], ['2026-05-04T07:00:00.000Z', '2026-05-06T07:00:00.000Z']);
});

test('accountingInterval: fromTime and toTime narrow the first and the last day on the accounting timeline', () => {
  const at = (range: { from: string; to: string; fromTime?: string; toTime?: string }, dayStart: number) => {
    const interval = accountingInterval(range, dayStart, 'Europe/Rome');
    return interval === null ? null : [iso(interval.start), iso(interval.end)];
  };
  // opening at midnight: plain clock times, the minute of toTime is included
  assert.deepEqual(at({ from: '2026-05-04', to: '2026-05-04', fromTime: '10:00', toTime: '11:59' }, 0), ['2026-05-04T08:00:00.000Z', '2026-05-04T10:00:00.000Z']);
  // opening at 05:00: 02:00 is still the accounting day, on the next calendar day
  assert.deepEqual(at({ from: '2026-05-04', to: '2026-05-04', fromTime: '02:00' }, 300), ['2026-05-05T00:00:00.000Z', '2026-05-05T03:00:00.000Z']);
  assert.deepEqual(at({ from: '2026-05-04', to: '2026-05-04', toTime: '04:59' }, 300), ['2026-05-04T03:00:00.000Z', '2026-05-05T03:00:00.000Z']);
  assert.deepEqual(at({ from: '2026-05-04', to: '2026-05-05', fromTime: '12:00', toTime: '23:59' }, 300), ['2026-05-04T10:00:00.000Z', '2026-05-05T22:00:00.000Z']);
  // nothing left
  assert.equal(at({ from: '2026-05-04', to: '2026-05-04', fromTime: '20:00', toTime: '10:00' }, 0), null);
});

test('resolveDayStart: the place, else the group, else midnight; invalid values count as absent', () => {
  assert.deepEqual(resolveDayStart('05:00', '03:00'), { minutes: 300, source: 'place' });
  assert.deepEqual(resolveDayStart(null, '03:00'), { minutes: 180, source: 'group' });
  assert.deepEqual(resolveDayStart('25:00', '03:00'), { minutes: 180, source: 'group' });
  assert.deepEqual(resolveDayStart(undefined, null), { minutes: 0, source: 'default' });
  assert.deepEqual(resolveDayStart('x', 'y'), { minutes: 0, source: 'default' });
});

test('the accounting day a place is in: before the opening it is still the day before, in the time zone of the place', () => {
  const at = (iso: string): number => Date.parse(iso);
  // Rome, opening 05:00: 11:00 local is the same day, 04:59 local is the day before
  assert.equal(currentAccountingDay(at('2026-05-05T09:00:00Z'), 300, 'Europe/Rome'), '2026-05-05');
  assert.equal(currentAccountingDay(at('2026-05-05T02:59:00Z'), 300, 'Europe/Rome'), '2026-05-04');
  assert.equal(currentAccountingDay(at('2026-05-05T03:00:00Z'), 300, 'Europe/Rome'), '2026-05-05');
  // midnight opening: the calendar day; the year and month borders
  assert.equal(currentAccountingDay(at('2026-12-31T23:30:00Z'), 0, 'Europe/Rome'), '2027-01-01');
  assert.equal(currentAccountingDay(at('2026-01-01T00:30:00Z'), 300, 'Europe/Rome'), '2025-12-31');
  // New York is five hours behind Rome in summer: the same instant is another calendar day
  assert.equal(currentAccountingDay(at('2026-05-05T05:30:00Z'), 180, 'America/New_York'), '2026-05-04');
  assert.equal(currentAccountingDay(at('2026-05-05T07:00:00Z'), 180, 'America/New_York'), '2026-05-05');
  // summer time: 00:30Z of the day it starts is 01:30 local, 01:30Z is already 03:30 local
  assert.equal(currentAccountingDay(at('2026-03-29T00:30:00Z'), 0, 'Europe/Rome'), '2026-03-29');
  assert.equal(currentAccountingDay(at('2026-03-29T00:30:00Z'), 300, 'Europe/Rome'), '2026-03-28');
  assert.equal(currentAccountingDay(at('2026-03-29T03:30:00Z'), 300, 'Europe/Rome'), '2026-03-29');
});

test('the relative periods: weeks from Monday to Sunday, calendar months and year, every day of a week as the current one', () => {
  assert.deepEqual([...PERIODS], ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'previousMonth', 'thisYear']);
  assert.deepEqual(resolvePeriod('today', '2026-05-05'), { from: '2026-05-05', to: '2026-05-05' });
  assert.deepEqual(resolvePeriod('yesterday', '2026-05-01'), { from: '2026-04-30', to: '2026-04-30' });
  assert.deepEqual(resolvePeriod('yesterday', '2026-01-01'), { from: '2025-12-31', to: '2025-12-31' });
  // 2026-05-04 is a Monday: every day of that week gives the same week, and the next Monday starts the following one
  for (const day of ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08', '2026-05-09', '2026-05-10']) {
    assert.deepEqual(resolvePeriod('thisWeek', day), { from: '2026-05-04', to: '2026-05-10' }, day);
    assert.deepEqual(resolvePeriod('lastWeek', day), { from: '2026-04-27', to: '2026-05-03' }, day);
  }
  assert.deepEqual(resolvePeriod('thisWeek', '2026-05-11'), { from: '2026-05-11', to: '2026-05-17' });
  // a week across the year border, and the one before it
  assert.deepEqual(resolvePeriod('thisWeek', '2026-12-31'), { from: '2026-12-28', to: '2027-01-03' });
  assert.deepEqual(resolvePeriod('lastWeek', '2027-01-02'), { from: '2026-12-21', to: '2026-12-27' });
  assert.deepEqual(resolvePeriod('thisMonth', '2026-05-05'), { from: '2026-05-01', to: '2026-05-31' });
  assert.deepEqual(resolvePeriod('thisMonth', '2026-02-28'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(resolvePeriod('thisMonth', '2028-02-15'), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(resolvePeriod('previousMonth', '2026-05-05'), { from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(resolvePeriod('previousMonth', '2026-03-31'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(resolvePeriod('previousMonth', '2026-01-15'), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(resolvePeriod('thisYear', '2026-05-05'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(resolvePeriod('thisYear', '2028-12-31'), { from: '2028-01-01', to: '2028-12-31' });
  // the longest length of each period is the bound the schema uses
  for (const period of [...PERIODS, ...INTERNAL_PERIODS]) {
    for (const day of ['2026-01-31', '2026-05-05', '2028-02-29', '2028-12-31']) {
      const { from, to } = resolvePeriod(period, day);
      assert.ok(countDays(from, to) <= PERIOD_MAX_DAYS[period], `${period} ${day}`);
    }
  }
  assert.equal(countDays('2028-01-01', '2028-12-31'), PERIOD_MAX_DAYS.thisYear);
  // the last twelve months: the month in progress and the eleven before it, whole; no client can name it
  assert.deepEqual([...INTERNAL_PERIODS], ['last12Months']);
  assert.ok(!(PERIODS as readonly string[]).includes('last12Months'));
  assert.deepEqual(resolvePeriod('last12Months', '2026-12-09'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(resolvePeriod('last12Months', '2026-01-15'), { from: '2025-02-01', to: '2026-01-31' });
  assert.deepEqual(resolvePeriod('last12Months', '2028-03-31'), { from: '2027-04-01', to: '2028-03-31' });
  // the longest is 366 days (a leap day inside), the bound of a period
  assert.equal(countDays('2027-04-01', '2028-03-31'), PERIOD_MAX_DAYS.last12Months);
});
