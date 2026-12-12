import {
  addDays,
  addMonths,
  clipToDay,
  dateOf,
  dayInterval,
  firstOfMonth,
  hasForbiddenCharacters,
  isBeyondHorizon,
  isDateString,
  isTimeString,
  maxBookingDate,
  MINUTES_PER_DAY,
  minutesOfDay,
  minutesToTime,
  monthWeeks,
  snapMinutes,
  startOfWeek,
  timeOf,
  timeToMinutes,
  todayIn,
  weekDates,
  weekdayOf,
  zonedParts,
  zonedToInstant,
} from './calendar-time';

const ROME = 'Europe/Rome';
const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min);

describe('calendar time validation', () => {
  it('accepts only real days', () => {
    expect(isDateString('2027-03-15')).toBe(true);
    expect(isDateString('2028-02-29')).toBe(true);
    expect(isDateString('2027-02-30')).toBe(false);
    expect(isDateString('2027-13-01')).toBe(false);
    expect(isDateString('2027-3-15')).toBe(false);
    expect(isDateString(20270315)).toBe(false);
    expect(isDateString(null)).toBe(false);
  });

  it('accepts only valid HH:mm times', () => {
    expect(isTimeString('00:00')).toBe(true);
    expect(isTimeString('23:59')).toBe(true);
    expect(isTimeString('24:00')).toBe(false);
    expect(isTimeString('12:60')).toBe(false);
    expect(isTimeString('9:30')).toBe(false);
    expect(isTimeString(930)).toBe(false);
  });
});

describe('calendar zoned conversions', () => {
  it('reads the local parts of an instant in several zones', () => {
    const instant = utc(2027, 1, 15, 20, 0);
    expect(zonedParts(instant, ROME)).toEqual({ year: 2027, month: 1, day: 15, hour: 21, minute: 0 });
    expect(zonedParts(instant, 'America/New_York')).toEqual({
      year: 2027,
      month: 1,
      day: 15,
      hour: 15,
      minute: 0,
    });
    expect(zonedParts(instant, 'Pacific/Auckland')).toEqual({
      year: 2027,
      month: 1,
      day: 16,
      hour: 9,
      minute: 0,
    });
    expect(zonedParts(instant, 'Asia/Kolkata')).toEqual({ year: 2027, month: 1, day: 16, hour: 1, minute: 30 });
  });

  it('reads midnight as hour 0', () => {
    expect(zonedParts(utc(2027, 1, 14, 23, 0), ROME).hour).toBe(0);
  });

  it('formats day, minutes and time of an instant in the zone, not in the browser one', () => {
    const instant = utc(2027, 1, 15, 23, 30);
    expect(dateOf(instant, ROME)).toBe('2027-01-16');
    expect(dateOf(instant, 'America/New_York')).toBe('2027-01-15');
    expect(minutesOfDay(instant, ROME)).toBe(30);
    expect(timeOf(instant, ROME)).toBe('00:30');
    expect(timeOf(instant, 'Asia/Kolkata')).toBe('05:00');
    expect(todayIn(instant, 'Pacific/Auckland')).toBe('2027-01-16');
  });

  it('pads years below 1000', () => {
    expect(dateOf(Date.UTC(999, 0, 2, 12), 'UTC')).toBe('0999-01-02');
  });

  it('converts a local day and time to an instant in several zones', () => {
    expect(zonedToInstant('2027-03-15', '09:30', ROME)).toBe(utc(2027, 3, 15, 8, 30));
    expect(zonedToInstant('2027-07-15', '09:30', ROME)).toBe(utc(2027, 7, 15, 7, 30));
    expect(zonedToInstant('2027-01-15', '12:00', 'America/New_York')).toBe(utc(2027, 1, 15, 17, 0));
    expect(zonedToInstant('2027-01-15', '12:00', 'Pacific/Auckland')).toBe(utc(2027, 1, 14, 23, 0));
    expect(zonedToInstant('2027-01-15', '12:00', 'Asia/Kolkata')).toBe(utc(2027, 1, 15, 6, 30));
  });

  it('resolves a time skipped by the clocks going forward to the instant after the gap', () => {
    // 2027-03-28 02:00 -> 03:00 in Rome: 02:30 does not exist.
    expect(zonedToInstant('2027-03-28', '02:30', ROME)).toBe(utc(2027, 3, 28, 1, 30));
    expect(zonedToInstant('2027-03-28', '01:59', ROME)).toBe(utc(2027, 3, 28, 0, 59));
    expect(zonedToInstant('2027-03-28', '03:00', ROME)).toBe(utc(2027, 3, 28, 1, 0));
  });

  it('resolves a time repeated by the clocks going back to the first occurrence', () => {
    // 2027-10-31 03:00 -> 02:00 in Rome: 02:30 happens twice.
    expect(zonedToInstant('2027-10-31', '02:30', ROME)).toBe(utc(2027, 10, 31, 0, 30));
    expect(zonedToInstant('2027-10-31', '03:30', ROME)).toBe(utc(2027, 10, 31, 2, 30));
  });

  it('round-trips an ordinary instant', () => {
    const instant = zonedToInstant('2027-06-20', '18:45', 'America/New_York');
    expect(dateOf(instant, 'America/New_York')).toBe('2027-06-20');
    expect(timeOf(instant, 'America/New_York')).toBe('18:45');
  });
});

describe('calendar minutes', () => {
  it('converts minutes and time both ways', () => {
    expect(minutesToTime(0)).toBe('00:00');
    expect(minutesToTime(75)).toBe('01:15');
    expect(minutesToTime(MINUTES_PER_DAY)).toBe('24:00');
    expect(timeToMinutes('01:15')).toBe(75);
    expect(timeToMinutes('23:59')).toBe(1439);
  });

  it('snaps to the nearest step', () => {
    expect(snapMinutes(7, 15)).toBe(0);
    expect(snapMinutes(8, 15)).toBe(15);
    expect(snapMinutes(30, 15)).toBe(30);
    expect(snapMinutes(44, 30)).toBe(30);
  });
});

describe('calendar day arithmetic', () => {
  it('adds days across months, years and leap days', () => {
    expect(addDays('2027-03-31', 1)).toBe('2027-04-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-15', 0)).toBe('2027-03-15');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
  });

  it('adds months keeping the day or clamping it to the last one', () => {
    expect(addMonths('2027-01-15', 1)).toBe('2027-02-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-03-31', -1)).toBe('2027-02-28');
    expect(addMonths('2027-12-10', 1)).toBe('2028-01-10');
    expect(addMonths('2027-01-10', -1)).toBe('2026-12-10');
    expect(addMonths('2027-05-31', 13)).toBe('2028-06-30');
    expect(addMonths('2027-05-10', 0)).toBe('2027-05-10');
  });

  it('gives the weekday with Monday as 0', () => {
    expect(weekdayOf('2027-03-15')).toBe(0);
    expect(weekdayOf('2027-03-20')).toBe(5);
    expect(weekdayOf('2027-03-21')).toBe(6);
  });

  it('finds the Monday of a week and its seven days', () => {
    expect(startOfWeek('2027-03-15')).toBe('2027-03-15');
    expect(startOfWeek('2027-03-21')).toBe('2027-03-15');
    expect(startOfWeek('2027-03-01')).toBe('2027-03-01');
    expect(startOfWeek('2027-02-01')).toBe('2027-02-01');
    expect(weekDates('2027-03-18')).toEqual([
      '2027-03-15',
      '2027-03-16',
      '2027-03-17',
      '2027-03-18',
      '2027-03-19',
      '2027-03-20',
      '2027-03-21',
    ]);
  });

  it('lists the weeks that cover a month', () => {
    const february = monthWeeks('2027-02-10');
    expect(february).toHaveLength(4);
    expect(february[0]![0]).toBe('2027-02-01');
    expect(february[3]![6]).toBe('2027-02-28');

    const may = monthWeeks('2027-05-31');
    expect(may).toHaveLength(6);
    expect(may[0]![0]).toBe('2027-04-26');
    expect(may[5]![0]).toBe('2027-05-31');
    expect(may[5]![6]).toBe('2027-06-06');

    expect(monthWeeks('2027-03-15')).toHaveLength(5);
  });

  it('builds the first day of a month', () => {
    expect(firstOfMonth(2027, 3)).toBe('2027-03-01');
    expect(firstOfMonth(2027, 11)).toBe('2027-11-01');
    expect(firstOfMonth(999, 1)).toBe('0999-01-01');
  });
});

describe('calendar day intervals', () => {
  const hours = (day: string, zone: string) => {
    const { from, to } = dayInterval(day, zone);
    return (to - from) / 3_600_000;
  };

  it('has 24 hours on an ordinary day', () => {
    expect(hours('2027-03-15', ROME)).toBe(24);
    expect(hours('2027-01-15', 'Asia/Kolkata')).toBe(24);
    expect(dayInterval('2027-03-15', ROME)).toEqual({
      from: utc(2027, 3, 14, 23, 0),
      to: utc(2027, 3, 15, 23, 0),
    });
  });

  it('has 23 hours when the clocks go forward and 25 when they go back', () => {
    expect(hours('2027-03-28', ROME)).toBe(23);
    expect(hours('2027-10-31', ROME)).toBe(25);
    expect(hours('2027-03-14', 'America/New_York')).toBe(23);
    expect(hours('2027-11-07', 'America/New_York')).toBe(25);
    expect(hours('2027-09-26', 'Pacific/Auckland')).toBe(23);
    expect(hours('2027-04-04', 'Pacific/Auckland')).toBe(25);
  });
});

describe('clipping an event to a day', () => {
  const at = (date: string, time: string) => zonedToInstant(date, time, ROME);

  it('is null when the event does not touch the day', () => {
    expect(clipToDay(at('2027-03-14', '10:00'), at('2027-03-14', '11:00'), '2027-03-15', ROME)).toBeNull();
    expect(clipToDay(at('2027-03-16', '10:00'), at('2027-03-16', '11:00'), '2027-03-15', ROME)).toBeNull();
    // Ends exactly at the midnight that starts the day / starts at the one that ends it.
    expect(clipToDay(at('2027-03-14', '23:00'), at('2027-03-15', '00:00'), '2027-03-15', ROME)).toBeNull();
    expect(clipToDay(at('2027-03-16', '00:00'), at('2027-03-16', '01:00'), '2027-03-15', ROME)).toBeNull();
  });

  it('gives the wall-clock minutes of an event inside the day', () => {
    expect(clipToDay(at('2027-03-15', '09:30'), at('2027-03-15', '10:15'), '2027-03-15', ROME)).toEqual({
      startMin: 570,
      endMin: 615,
    });
  });

  it('clips an event that crosses midnight on each side', () => {
    const start = at('2027-03-15', '23:30');
    const end = at('2027-03-16', '00:30');
    expect(clipToDay(start, end, '2027-03-15', ROME)).toEqual({ startMin: 1410, endMin: MINUTES_PER_DAY });
    expect(clipToDay(start, end, '2027-03-16', ROME)).toEqual({ startMin: 0, endMin: 30 });
  });

  it('clips an event that covers the whole day', () => {
    expect(clipToDay(at('2027-03-14', '12:00'), at('2027-03-16', '12:00'), '2027-03-15', ROME)).toEqual({
      startMin: 0,
      endMin: MINUTES_PER_DAY,
    });
  });

  it('clips on the days the clocks change', () => {
    // 01:30 CET to 03:30 CEST on 2027-03-28 is one hour of real time.
    expect(clipToDay(utc(2027, 3, 28, 0, 30), utc(2027, 3, 28, 1, 30), '2027-03-28', ROME)).toEqual({
      startMin: 90,
      endMin: 210,
    });
    // 02:30 CEST then 02:30 CET on 2027-10-31.
    expect(clipToDay(utc(2027, 10, 31, 0, 30), utc(2027, 10, 31, 1, 30), '2027-10-31', ROME)).toEqual({
      startMin: 150,
      endMin: 150,
    });
  });
});

describe('the booking horizon', () => {
  it('is 24 months from today, keeping the day of the month', () => {
    expect(maxBookingDate('2026-12-11')).toBe('2028-12-11');
    expect(maxBookingDate('2027-01-01')).toBe('2029-01-01');
  });

  it('falls on the last day of a shorter month and across leap years', () => {
    expect(maxBookingDate('2026-08-31')).toBe('2028-08-31');
    expect(maxBookingDate('2026-02-28')).toBe('2028-02-28');
    expect(maxBookingDate('2026-02-27')).toBe('2028-02-27');
    expect(maxBookingDate('2028-02-29')).toBe('2030-02-28');
    expect(maxBookingDate('2026-04-30')).toBe('2028-04-30');
    expect(maxBookingDate('2024-02-29')).toBe('2026-02-28');
  });

  it('tells a day beyond the horizon from the last allowed day, ignoring what is not a day', () => {
    expect(isBeyondHorizon('2028-12-11', '2026-12-11')).toBe(false);
    expect(isBeyondHorizon('2028-12-12', '2026-12-11')).toBe(true);
    expect(isBeyondHorizon('2026-01-01', '2026-12-11')).toBe(false);
    expect(isBeyondHorizon('', '2026-12-11')).toBe(false);
    expect(isBeyondHorizon('2099-02-30', '2026-12-11')).toBe(false);
  });

  it('finds < and > in a text', () => {
    expect(hasForbiddenCharacters('a<b')).toBe(true);
    expect(hasForbiddenCharacters('a>b')).toBe(true);
    expect(hasForbiddenCharacters('a & b "c"')).toBe(false);
  });
});
