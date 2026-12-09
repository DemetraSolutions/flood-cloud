import { ApiError } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { failureMessage } from '../../shared/forms/form-errors';
import { DAY_MS, elapsedMs } from './table-state.types';

/** Shown for a missing value. */
export const DASH = '—';

/** Milliseconds in a minute and in an hour, for {@link formatElapsed}. */
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * An amount in a currency, in the language of the user.
 *
 * @param i18n Translation service.
 * @param value The amount, `null` when unknown.
 * @param currency ISO 4217 code of the currency of the group.
 */
export function formatAmount(i18n: I18nService, value: number | null, currency: string): string {
  return value === null
    ? DASH
    : formatNumber(value, i18n.language() ?? DEFAULT_LANGUAGE, { style: 'currency', currency });
}

/**
 * A plain number (quantities, covers), in the language of the user.
 *
 * @param i18n Translation service.
 * @param value The number, `null` when unknown.
 */
export function formatCount(i18n: I18nService, value: number | null): string {
  return value === null ? DASH : formatNumber(value, i18n.language() ?? DEFAULT_LANGUAGE);
}

/**
 * How long a table has been open: "meno di un minuto", "45 min", "2 h 5 min", "3 g 4 h".
 *
 * @param i18n Translation service.
 * @param elapsed Milliseconds, `null` when the opening is unknown.
 */
export function formatElapsed(i18n: I18nService, elapsed: number | null): string {
  if (elapsed === null) {
    return DASH;
  }
  const days = Math.floor(elapsed / DAY_MS);
  const hours = Math.floor((elapsed % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((elapsed % HOUR_MS) / MINUTE_MS);
  if (days > 0) {
    return i18n.t('TABLE_STATES.DURATION.DAYS', { days, hours });
  }
  if (hours > 0) {
    return i18n.t('TABLE_STATES.DURATION.HOURS', { hours, minutes });
  }
  return minutes > 0
    ? i18n.t('TABLE_STATES.DURATION.MINUTES', { minutes })
    : i18n.t('TABLE_STATES.DURATION.NOW');
}

/**
 * A date and time in a time zone. An unknown or invalid zone falls back to the one of the
 * browser, which is why the caller states the zone it actually got.
 *
 * @param i18n Translation service.
 * @param instant ISO 8601 instant, `null` when unknown.
 * @param timeZone IANA zone of the point of sale, `null` for the one of the browser.
 * @returns The text and the zone used (`null` for the browser's).
 */
export function formatDateTime(
  i18n: I18nService,
  instant: string | null,
  timeZone: string | null,
): { readonly text: string; readonly zone: string | null } {
  if (instant === null || Number.isNaN(Date.parse(instant))) {
    return { text: DASH, zone: timeZone };
  }
  const language = i18n.language() ?? DEFAULT_LANGUAGE;
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  if (timeZone !== null) {
    try {
      return { text: formatDate(instant, language, { ...options, timeZone }), zone: timeZone };
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
    }
  }
  return { text: formatDate(instant, language, options), zone: null };
}

/**
 * The message for a failed read: a read the server could not finish in time (`503`) asks to try
 * again or narrow the filters; the rest follows the central mapping (the wait of a `429` included).
 *
 * @param i18n Translation service.
 * @param error The API error, `null` when the failure was not one.
 */
export function readErrorMessage(i18n: I18nService, error: ApiError | null): string {
  if (error === null) {
    return i18n.t('ERRORS.GENERIC.MESSAGE');
  }
  return error.code === 'SERVICE_UNAVAILABLE'
    ? i18n.t('TABLE_STATES.TOO_SLOW')
    : failureMessage(i18n, error);
}

/**
 * The message for a failed clean-up of the checks of a place.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function clearErrorMessage(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return i18n.t('TABLE_STATES.CLEAR.NOT_FOUND');
    }
    if (error.code === 'SERVICE_UNAVAILABLE') {
      return i18n.t('TABLE_STATES.CLEAR.INTERRUPTED');
    }
  }
  return failureMessage(i18n, error);
}

/**
 * How long a table has been open at a given time, as text.
 *
 * @param i18n Translation service.
 * @param openedAt ISO 8601 instant of the opening, `null` when unknown.
 * @param nowMs Current time in epoch milliseconds.
 */
export function elapsedLabel(i18n: I18nService, openedAt: string | null, nowMs: number): string {
  return formatElapsed(i18n, elapsedMs(openedAt, nowMs));
}
