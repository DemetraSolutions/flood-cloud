import { ApiError } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { PublicOrderAddress } from './integration-order.types';

/** Shown for a missing value. */
export const DASH = '—';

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
    : formatNumber(value, i18n.locale(), { style: 'currency', currency });
}

/**
 * A plain number (quantities, counts), in the language of the user.
 *
 * @param i18n Translation service.
 * @param value The number, `null` when unknown.
 */
export function formatCount(i18n: I18nService, value: number | null): string {
  return value === null ? DASH : formatNumber(value, i18n.locale());
}

/**
 * A date and time in the time zone of the browser.
 *
 * @param i18n Translation service.
 * @param instant ISO 8601 instant, `null` when unknown.
 * @returns The text, a dash when the instant is missing or not a date.
 */
export function formatDateTime(i18n: I18nService, instant: string | null): string {
  return instant === null || Number.isNaN(Date.parse(instant))
    ? DASH
    : formatDate(instant, i18n.locale(), {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
}

/**
 * Text of a value the integration wrote: a dash when it is missing or empty.
 *
 * @param value The text, `null` when unknown.
 */
export function textOrDash(value: string | null): string {
  return value === null || value === '' ? DASH : value;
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
    ? i18n.t('INTEGRATION_ORDERS.TOO_SLOW')
    : failureMessage(i18n, error);
}

/**
 * The delivery address of an order of the public API as one line ("street, postcode city (province),
 * country"), skipping the parts that are missing.
 *
 * @param address The address, `null` when the order has none.
 * @returns The text, `null` when there is nothing to show.
 */
export function addressText(address: PublicOrderAddress | null): string | null {
  if (address === null) {
    return null;
  }
  const place = [address.postcode, address.city]
    .filter((part): part is string => part !== null && part !== '')
    .join(' ');
  const province =
    address.province === null || address.province === '' ? '' : ` (${address.province})`;
  const parts = [address.street, `${place}${province}`.trim(), address.country].filter(
    (part): part is string => part !== null && part !== '',
  );
  return parts.length === 0 ? null : parts.join(', ');
}
