import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';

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
  return value === null ? DASH : formatNumber(value, i18n.language() ?? DEFAULT_LANGUAGE, { style: 'currency', currency });
}

/**
 * A quantity or a rate, in the language of the user, with at most three decimals.
 *
 * @param i18n Translation service.
 * @param value The number, `null` when unknown.
 */
export function formatQuantity(i18n: I18nService, value: number | null): string {
  return value === null ? DASH : formatNumber(value, i18n.language() ?? DEFAULT_LANGUAGE, { maximumFractionDigits: 3 });
}

/**
 * A date (the day of a document), in the language of the user.
 *
 * @param i18n Translation service.
 * @param value ISO 8601 date or date-time, `null` when unknown.
 * @returns The day; the dash for a missing or invalid value.
 */
export function formatDay(i18n: I18nService, value: string | null): string {
  if (value === null || Number.isNaN(Date.parse(value))) {
    return DASH;
  }
  return formatDate(value, i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium' });
}

/**
 * A text of the document or `—`: the texts of a document come from the stored copy and are shown as plain text.
 *
 * @param value The text, `null` or empty when missing.
 */
export function textOrDash(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? DASH : value;
}
