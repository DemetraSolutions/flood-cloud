import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, addMonths, dayBounds, dayKey, daysBetween, formatMinutes, isValidTimeZone, offsetAt, parseDay, parseMinutes, relativeMinutes, skippedMinutes, wallOf, wallToUtc, weekdayOf } from '../../src/modules/calendar/calendar.time.ts';

const ROME = 'Europe/Rome';
const day = (text: string) => parseDay(text)!;

describe('calendar time', () => {
  it('parses real days only', () => {
    assert.deepEqual(parseDay('2026-03-29'), { year: 2026, month: 3, day: 29 });
    assert.equal(parseDay('2026-02-30'), null);
    assert.equal(parseDay('2026-2-3'), null);
    assert.equal(parseDay('nope'), null);
    assert.equal(dayKey({ year: 2026, month: 3, day: 9 }), '2026-03-09');
  });

  it('moves and counts days, and knows the weekday', () => {
    assert.equal(dayKey(addDays(day('2026-12-31'), 1)), '2027-01-01');
    assert.equal(dayKey(addDays(day('2026-03-01'), -1)), '2026-02-28');
    assert.equal(daysBetween(day('2026-03-28'), day('2026-03-30')), 2);
    assert.equal(daysBetween(day('2026-03-30'), day('2026-03-28')), -2);
    // Months are calendar months: the same day, or the last one the month has.
    assert.deepEqual(addMonths(day('2026-12-11'), 24), day('2028-12-11'));
    assert.deepEqual(addMonths(day('2028-02-29'), 24), day('2030-02-28'));
    assert.deepEqual(addMonths(day('2026-02-28'), 24), day('2028-02-28'));
    assert.deepEqual(addMonths(day('2026-08-31'), 1), day('2026-09-30'));
    assert.deepEqual(addMonths(day('2026-11-30'), 3), day('2027-02-28'));
    assert.deepEqual(addMonths(day('2026-05-15'), 0), day('2026-05-15'));
    assert.equal(weekdayOf(day('2026-12-13')), 0);
    assert.equal(weekdayOf(day('2026-12-14')), 1);
  });

  it('validates time zones', () => {
    assert.equal(isValidTimeZone('Europe/Rome'), true);
    assert.equal(isValidTimeZone('Mars/Olympus'), false);
    assert.equal(isValidTimeZone(''), false);
    assert.equal(isValidTimeZone(3), false);
  });

  it('formats and parses minutes', () => {
    assert.equal(formatMinutes(9 * 60 + 5), '09:05');
    assert.equal(parseMinutes('09:05'), 545);
    assert.equal(parseMinutes('24:00'), null);
    assert.equal(parseMinutes('9:00'), null);
  });

  it('gives the offset of a zone, winter and summer', () => {
    assert.equal(offsetAt(ROME, Date.UTC(2026, 0, 15, 12)), 3_600_000);
    assert.equal(offsetAt(ROME, Date.UTC(2026, 6, 15, 12)), 7_200_000);
    assert.equal(offsetAt('Asia/Kolkata', Date.UTC(2026, 0, 15, 12)), 19_800_000);
  });

  it('converts a wall time to an instant and back on an ordinary day', () => {
    const summer = wallToUtc(ROME, day('2026-07-15'), 9 * 60 + 30);
    assert.deepEqual(summer, { utc: Date.UTC(2026, 6, 15, 7, 30), exists: true });
    assert.deepEqual(wallOf(ROME, summer.utc), { day: day('2026-07-15'), minutes: 570 });
    const winter = wallToUtc(ROME, day('2026-01-15'), 0);
    assert.equal(winter.utc, Date.UTC(2026, 0, 14, 23));
    // Minutes beyond the day continue on the following days.
    assert.equal(wallToUtc(ROME, day('2026-01-15'), 1440 + 60).utc, Date.UTC(2026, 0, 16, 0));
    const tokyo = wallToUtc('Asia/Tokyo', day('2026-01-15'), 600);
    assert.equal(tokyo.utc, Date.UTC(2026, 0, 15, 1));
  });

  it('knows the length of the days around the changes of Europe/Rome', () => {
    const spring = dayBounds(ROME, day('2026-03-29'));
    assert.equal((spring.end - spring.start) / 3_600_000, 23);
    const autumn = dayBounds(ROME, day('2026-10-25'));
    assert.equal((autumn.end - autumn.start) / 3_600_000, 25);
    const plain = dayBounds(ROME, day('2026-05-05'));
    assert.equal((plain.end - plain.start) / 3_600_000, 24);
  });

  it('skipped hour (spring): the wall time does not exist and moves forward', () => {
    assert.deepEqual(skippedMinutes(ROME, day('2026-03-29')), { start: 120, end: 180 });
    assert.equal(skippedMinutes(ROME, day('2026-03-28')), null);
    const missing = wallToUtc(ROME, day('2026-03-29'), 150);
    assert.equal(missing.exists, false);
    // 02:30 does not exist: the clock reaches 03:30 (summer time), which is 01:30 UTC.
    assert.equal(missing.utc, Date.UTC(2026, 2, 29, 1, 30));
    assert.equal(wallToUtc(ROME, day('2026-03-29'), 119).exists, true);
    assert.equal(wallToUtc(ROME, day('2026-03-29'), 180).exists, true);
    assert.equal(wallToUtc(ROME, day('2026-03-29'), 180).utc, Date.UTC(2026, 2, 29, 1));
  });

  it('repeated hour (autumn): the first occurrence wins and nothing is skipped', () => {
    assert.equal(skippedMinutes(ROME, day('2026-10-25')), null);
    const first = wallToUtc(ROME, day('2026-10-25'), 150);
    assert.deepEqual(first, { utc: Date.UTC(2026, 9, 25, 0, 30), exists: true });
    // The second occurrence of 02:30 (01:30 UTC) reads as the same wall minutes.
    assert.deepEqual(wallOf(ROME, Date.UTC(2026, 9, 25, 1, 30)), { day: day('2026-10-25'), minutes: 150 });
    assert.deepEqual(wallOf(ROME, Date.UTC(2026, 9, 25, 0, 30)), { day: day('2026-10-25'), minutes: 150 });
    // 04:00 is the 5th hour of the day in real time.
    assert.equal(wallToUtc(ROME, day('2026-10-25'), 240).utc, Date.UTC(2026, 9, 25, 3));
  });

  it('counts wall minutes from another day', () => {
    assert.equal(relativeMinutes(ROME, day('2026-07-15'), Date.UTC(2026, 6, 15, 7, 30)), 570);
    assert.equal(relativeMinutes(ROME, day('2026-07-15'), Date.UTC(2026, 6, 14, 21, 0)), -60);
    assert.equal(relativeMinutes(ROME, day('2026-07-15'), Date.UTC(2026, 6, 16, 8, 0)), 1440 + 600);
  });

  it('keeps its cache of formatters bounded', () => {
    for (const zone of Intl.supportedValuesOf('timeZone').slice(0, 80)) {
      assert.equal(typeof offsetAt(zone, Date.UTC(2026, 0, 1)), 'number');
    }
    assert.equal(offsetAt(ROME, Date.UTC(2026, 0, 15, 12)), 3_600_000);
  });

  it('works for a zone with a half hour offset and one east of the date line', () => {
    assert.equal(skippedMinutes('Asia/Kolkata', day('2026-03-29')), null);
    assert.deepEqual(wallOf('Pacific/Auckland', Date.UTC(2026, 0, 15, 12)), { day: day('2026-01-16'), minutes: 60 });
  });
});
