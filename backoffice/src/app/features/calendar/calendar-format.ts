import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { apiErrorOf } from '../profile/sessions';
import { CalendarCustomer, CalendarView } from './calendar.types';
import { DateString, startOfWeek, addDays, timeOf, dateOf } from './calendar-time';

/**
 * Text of the calendar: names of days and months, dates and times in the zone of the point of
 * sale, the title of the period on screen and the messages of a failed call.
 * @module
 */

/** A day as a `Date` at noon UTC, so that formatting it in UTC never changes its day. */
function noon(date: DateString): Date {
  return new Date(`${date}T12:00:00Z`);
}

/**
 * The name of a day of the week.
 *
 * @param date Any day.
 * @param locale Language of the names.
 * @param style `short` (`lun`) or `long` (`lunedì`).
 */
export function weekdayName(date: DateString, locale: string, style: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: style }).format(noon(date));
}

/**
 * The name of a month.
 *
 * @param month 1 to 12.
 * @param locale Language of the names.
 * @param style `long` (`marzo`) or `short` (`mar`).
 */
export function monthName(month: number, locale: string, style: 'short' | 'long' = 'long'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: style }).format(
    new Date(Date.UTC(2000, month - 1, 15)),
  );
}

/**
 * A day written out: `lunedì 15 marzo 2027`.
 *
 * @param date The day.
 * @param locale Language of the names.
 */
export function longDate(date: DateString, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(noon(date));
}

/**
 * A day with the month: `15 mar`.
 *
 * @param date The day.
 * @param locale Language of the names.
 */
export function shortDate(date: DateString, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(
    noon(date),
  );
}

/**
 * The title of the period a view shows: the day, the week (`15 – 21 marzo 2027`), the month or the year.
 *
 * @param view The view.
 * @param date A day of the period.
 * @param locale Language of the names.
 */
export function periodTitle(view: CalendarView, date: DateString, locale: string): string {
  const year = date.slice(0, 4);
  const month = monthName(Number(date.slice(5, 7)), locale);
  if (view === 'day' || view === 'staff') {
    return longDate(date, locale);
  }
  if (view === 'month') {
    return `${month} ${year}`;
  }
  if (view === 'year') {
    return year;
  }
  const first = startOfWeek(date);
  const last = addDays(first, 6);
  return `${shortDate(first, locale)} – ${shortDate(last, locale)} ${last.slice(0, 4)}`;
}

/**
 * An instant written as day and time of the point of sale: `15/03/2027, 09:30`.
 *
 * @param instant Milliseconds since the epoch.
 * @param timeZone Zone of the point of sale.
 * @param locale Language of the format.
 */
export function dateTimeIn(instant: number, timeZone: string, locale: string): string {
  return `${new Intl.DateTimeFormat(locale, { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    instant,
  )}, ${timeOf(instant, timeZone)}`;
}

/**
 * The hours of an interval: `09:00 – 09:30`; with the day when it ends on another day.
 *
 * @param start Start (ms).
 * @param end End (ms).
 * @param timeZone Zone of the point of sale.
 * @param locale Language of the format.
 */
export function timeRange(start: number, end: number, timeZone: string, locale: string): string {
  const to =
    dateOf(start, timeZone) === dateOf(end, timeZone)
      ? timeOf(end, timeZone)
      : dateTimeIn(end, timeZone, locale);
  return `${timeOf(start, timeZone)} – ${to}`;
}

/**
 * The name of a customer, surname first; empty when the customer has no name.
 *
 * @param customer The customer, `null` when there is none.
 */
export function customerName(customer: CalendarCustomer | null): string {
  return customer === null ? '' : `${customer.surname} ${customer.name}`.trim();
}

/**
 * The message of a failed call of the calendar: a read that took too long asks to narrow the
 * period, the rest follows the central mapping (`403 FEATURE_DISABLED`, the wait of a `429`…).
 *
 * @param i18n Translation service.
 * @param error The caught error, or the error of a resource.
 */
export function calendarFailure(i18n: I18nService, error: unknown): string {
  const api = apiErrorOf(error);
  return api?.code === 'SERVICE_UNAVAILABLE'
    ? i18n.t('CALENDAR.TOO_SLOW')
    : failureMessage(i18n, api ?? error);
}
