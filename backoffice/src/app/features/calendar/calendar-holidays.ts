import { addDays, DateString } from './calendar-time';

/**
 * The Italian public holidays shown as labels on the days of the calendar. They block nothing:
 * the opening hours of the point of sale decide whether a day is open.
 * @module
 */

/** Fixed holidays: month, day and the key of the name (`CALENDAR.HOLIDAY.<key>`). */
const FIXED: readonly (readonly [number, number, string])[] = [
  [1, 1, 'NEW_YEAR'],
  [1, 6, 'EPIPHANY'],
  [4, 25, 'LIBERATION'],
  [5, 1, 'LABOUR'],
  [6, 2, 'REPUBLIC'],
  [8, 15, 'ASSUMPTION'],
  [11, 1, 'ALL_SAINTS'],
  [12, 8, 'IMMACULATE'],
  [12, 25, 'CHRISTMAS'],
  [12, 26, 'ST_STEPHEN'],
  [12, 31, 'NEW_YEARS_EVE'],
];

/**
 * The day of Easter Sunday of a year (Gregorian calendar, "Anonymous" algorithm).
 *
 * @param year Year.
 */
export function easterSunday(year: number): DateString {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dayOf(year, month, day);
}

function dayOf(year: number, month: number, day: number): DateString {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const cache = new Map<number, ReadonlyMap<DateString, string>>();

/**
 * The holidays of a year, by day.
 *
 * @param year Year.
 * @returns Day to the key of the name (`CHRISTMAS`, `EASTER`…).
 */
export function holidaysOf(year: number): ReadonlyMap<DateString, string> {
  let holidays = cache.get(year);
  if (holidays === undefined) {
    const easter = easterSunday(year);
    const entries = new Map<DateString, string>([
      [addDays(easter, -2), 'GOOD_FRIDAY'],
      [easter, 'EASTER'],
      [addDays(easter, 1), 'EASTER_MONDAY'],
    ]);
    for (const [month, day, key] of FIXED) {
      entries.set(dayOf(year, month, day), key);
    }
    holidays = entries;
    cache.set(year, holidays);
  }
  return holidays;
}

/**
 * The key of the holiday of a day, `null` on an ordinary day.
 *
 * @param date Local day.
 * @returns For example `CHRISTMAS`; the name is the dictionary text `CALENDAR.HOLIDAY.<key>`.
 */
export function holidayOf(date: DateString): string | null {
  return holidaysOf(Number(date.slice(0, 4))).get(date) ?? null;
}
