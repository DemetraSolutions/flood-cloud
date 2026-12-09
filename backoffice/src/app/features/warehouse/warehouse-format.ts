import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { DASH, formatDay } from '../documents/documents-format';
import { MovementRow } from './warehouse.types';

/**
 * A date with its time, in the language of the user.
 *
 * @param i18n Translation service.
 * @param value ISO 8601 date-time, `null` when unknown.
 * @returns The text; the dash for a missing or invalid value.
 */
export function formatDateTime(i18n: I18nService, value: string | null): string {
  if (value === null || Number.isNaN(Date.parse(value))) {
    return DASH;
  }
  return formatDate(value, i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The document a movement was written for: its type and number, and its date.
 *
 * @param i18n Translation service.
 * @param row The movement.
 * @returns The text; the dash when the movement has no document.
 */
export function documentText(i18n: I18nService, row: Pick<MovementRow, 'documentType' | 'documentNumber' | 'documentDate'>): string {
  const name = [row.documentType, row.documentNumber].filter((part) => part !== null).join(' ');
  const day = row.documentDate === null ? null : formatDay(i18n, row.documentDate);
  if (name === '') {
    return day ?? DASH;
  }
  return day === null ? name : `${name} · ${day}`;
}
