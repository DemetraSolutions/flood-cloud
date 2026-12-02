import { formatDate } from '../../core/i18n/format';
import { Language } from '../../core/i18n/language';

/**
 * A day `YYYY-MM-DD` of the server as a medium date (the day is a calendar day, never moved by
 * a time zone).
 *
 * @param day The day.
 * @param language Language of the output.
 */
export function formatDay(day: string, language: Language): string {
  return formatDate(`${day}T00:00:00Z`, language, { dateStyle: 'medium', timeZone: 'UTC' });
}

/**
 * A month `YYYY-MM` of the server as "nov 2026".
 *
 * @param month The month.
 * @param language Language of the output.
 */
export function formatMonth(month: string, language: Language): string {
  return formatDate(`${month}-01T00:00:00Z`, language, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The day and month of a birthday ("12 marzo"): never the year, which the server does not tell.
 *
 * @param month Month, 1 to 12.
 * @param day Day of the month.
 * @param language Language of the output.
 */
export function formatBirthday(month: number, day: number, language: Language): string {
  // 2000 is a leap year: 29 February is a valid day.
  return formatDate(Date.UTC(2000, month - 1, day), language, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}
