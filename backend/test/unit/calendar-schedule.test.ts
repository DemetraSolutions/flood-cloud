import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openingOf, shiftWindows, slotInterval } from '../../src/modules/calendar/calendar.schedule.ts';
import { parseDay } from '../../src/modules/calendar/calendar.time.ts';
import type { ShiftDay, ShiftTime, ShiftWeek } from '../../src/modules/users/shift-time.ts';

const day = (text: string) => parseDay(text)!;
const H = (hours: number, minutes = 0): number => hours * 60 + minutes;
const slot = (start: string, end: string) => ({ start, end });
const DAYS = ['0', '1', '2', '3', '4', '5', '6'] as const;

function week(active: readonly string[], slots: Array<{ start: string; end: string }>, dates: { from?: Date; to?: Date } = {}): ShiftWeek {
  const days = Object.fromEntries(DAYS.map((key) => [key, { active: active.includes(key), slots: active.includes(key) ? slots : [] } satisfies ShiftDay])) as unknown as ShiftWeek['days'];
  return { from: dates.from ?? null, to: dates.to ?? null, days };
}

const shift = (weeks: ShiftWeek[], specialDays: ShiftTime['specialDays'] = [], enabled = true): ShiftTime => ({ enabled, weeks, specialDays });

describe('calendar schedule: slots', () => {
  it('reads a slot, midnight as the end of the day, and rejects what is not a time', () => {
    assert.deepEqual(slotInterval('09:00', '18:30'), { start: H(9), end: H(18, 30) });
    assert.deepEqual(slotInterval('9:00', '24:00'), { start: H(9), end: 1440 });
    assert.deepEqual(slotInterval('20:00', '00:00'), { start: H(20), end: 1440 });
    assert.deepEqual(slotInterval('00:00', '00:00'), { start: 0, end: 1440 });
    assert.deepEqual(slotInterval('22:00', '02:00'), { start: H(22), end: 1440 });
    assert.equal(slotInterval('', ''), null);
    assert.equal(slotInterval('09:00', ''), null);
    assert.equal(slotInterval('09:00', 5), null);
    assert.equal(slotInterval('24:00', '24:00'), null);
    assert.equal(slotInterval('09:75', '10:00'), null);
    assert.equal(slotInterval('09:00', '25:00'), null);
  });
});

describe('calendar schedule: opening hours of a place', () => {
  const opening = {
    weekGeneric: {
      0: { active: false, values: [{ start: '', end: '' }] },
      1: { active: true, values: [{ start: '09:00', end: '13:00' }, { start: '15:00', end: '19:00' }, { start: '', end: '' }] },
      2: { active: true, values: [{ start: '09:00', end: '18:00' }] },
      3: { active: true, values: 'broken' },
      4: 'broken',
    },
    daySpecial: {
      '2026-12-14': { closed: true, values: [{ start: '09:00', end: '12:00' }] },
      '2026-12-15': { closed: false, values: [{ start: '10:00', end: '12:00' }, null, { start: 'x', end: 'y' }] },
      '2026-12-16': { closed: false, values: [] },
    },
  };

  it('uses the weekday when the day is active, ignoring placeholders', () => {
    assert.deepEqual(openingOf(opening, day('2026-12-21')), [{ start: H(9), end: H(13) }, { start: H(15), end: H(19) }]);
    assert.deepEqual(openingOf(opening, day('2026-12-22')), [{ start: H(9), end: H(18) }]);
  });

  it('is closed on an inactive, irregular or missing weekday', () => {
    assert.deepEqual(openingOf(opening, day('2026-12-20')), []);
    assert.deepEqual(openingOf(opening, day('2026-12-23')), []);
    assert.deepEqual(openingOf(opening, day('2026-12-24')), []);
    assert.deepEqual(openingOf(opening, day('2026-12-25')), []);
  });

  it('a special day wins: closed, with slots, or without any', () => {
    assert.deepEqual(openingOf(opening, day('2026-12-14')), []);
    assert.deepEqual(openingOf(opening, day('2026-12-15')), [{ start: H(10), end: H(12) }]);
    assert.deepEqual(openingOf(opening, day('2026-12-16')), []);
  });

  it('reads a week held as a list, and nothing from a document without hours', () => {
    assert.deepEqual(openingOf({ weekGeneric: [{ active: false }, { active: true, values: [{ start: '08:00', end: '12:00' }] }] }, day('2026-12-14')), [{ start: H(8), end: H(12) }]);
    assert.deepEqual(openingOf(undefined, day('2026-12-14')), []);
    assert.deepEqual(openingOf({ weekGeneric: 3, daySpecial: 3 }, day('2026-12-14')), []);
    assert.deepEqual(openingOf({}, day('2026-12-14')), []);
  });
});

describe('calendar schedule: shifts of an operator', () => {
  const ROME = 'Europe/Rome';
  const monday = day('2026-12-14');

  it('shifts that are not enabled leave the opening hours as they are', () => {
    assert.equal(shiftWindows(shift([week(['1'], [slot('09:00', '18:00')])], [], false), ROME, monday), null);
  });

  it('a single 9-18 shift', () => {
    assert.deepEqual(shiftWindows(shift([week(['1', '2'], [slot('09:00', '18:00')])]), ROME, monday), [{ start: H(9), end: H(18) }]);
  });

  it('a weekday that is not active is a day off, and so is no block at all', () => {
    assert.deepEqual(shiftWindows(shift([week(['2'], [slot('09:00', '18:00')])]), ROME, monday), []);
    assert.deepEqual(shiftWindows(shift([]), ROME, monday), []);
  });

  it('a special day beats the week: day off, or its own slots', () => {
    const base = week(['1'], [slot('09:00', '18:00')]);
    assert.deepEqual(shiftWindows(shift([base], [{ date: '2026-12-14', dayOff: true, slots: [] }]), ROME, monday), []);
    assert.deepEqual(shiftWindows(shift([base], [{ date: '2026-12-14', dayOff: false, slots: [slot('14:00', '16:00')] }]), ROME, monday), [{ start: H(14), end: H(16) }]);
    assert.deepEqual(shiftWindows(shift([base], [{ date: '2026-12-14', dayOff: false, slots: [] }]), ROME, monday), []);
    assert.deepEqual(shiftWindows(shift([base], [{ date: '2026-12-15', dayOff: true, slots: [] }]), ROME, monday), [{ start: H(9), end: H(18) }]);
  });

  it('a week block with dates beats the default one, and decides the day entirely', () => {
    const holiday = week(['1'], [slot('10:00', '12:00')], { from: new Date('2026-12-14T00:00:00Z'), to: new Date('2026-12-20T00:00:00Z') });
    const base = week(['1', '2'], [slot('09:00', '18:00')]);
    assert.deepEqual(shiftWindows(shift([base, holiday]), ROME, monday), [{ start: H(10), end: H(12) }]);
    // Outside the dates the default applies.
    assert.deepEqual(shiftWindows(shift([base, holiday]), ROME, day('2026-12-21')), [{ start: H(9), end: H(18) }]);
    assert.deepEqual(shiftWindows(shift([base, holiday]), ROME, day('2026-12-13')), []);
    // Inside the dates but on an inactive weekday of the dated block: day off, even if the default works.
    assert.deepEqual(shiftWindows(shift([base, holiday]), ROME, day('2026-12-15')), []);
  });

  it('a block with only one date is open on that side', () => {
    const from = week(['1'], [slot('10:00', '12:00')], { from: new Date('2026-12-14T00:00:00Z') });
    const to = week(['1'], [slot('11:00', '13:00')], { to: new Date('2026-12-13T00:00:00Z') });
    assert.deepEqual(shiftWindows(shift([from]), ROME, monday), [{ start: H(10), end: H(12) }]);
    assert.deepEqual(shiftWindows(shift([from]), ROME, day('2026-12-07')), []);
    assert.deepEqual(shiftWindows(shift([to]), ROME, day('2026-12-07')), [{ start: H(11), end: H(13) }]);
    assert.deepEqual(shiftWindows(shift([to]), ROME, monday), []);
  });

  it('the dates of a block are days of the time zone of the place', () => {
    // 2026-12-13T23:30Z is already the 14th in Rome.
    const block = week(['1'], [slot('09:00', '10:00')], { from: new Date('2026-12-13T23:30:00Z'), to: new Date('2026-12-13T23:30:00Z') });
    assert.deepEqual(shiftWindows(shift([block]), ROME, monday), [{ start: H(9), end: H(10) }]);
    assert.deepEqual(shiftWindows(shift([block]), 'America/New_York', day('2026-12-13')), []);
  });

  it('slots that are not times, and an end of midnight, are read as the opening hours are', () => {
    assert.deepEqual(shiftWindows(shift([week(['1'], [slot('20:00', '00:00'), slot('x', 'y')])]), ROME, monday), [{ start: H(20), end: 1440 }]);
  });
});
