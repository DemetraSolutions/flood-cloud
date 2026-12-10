import { I18nService } from '../../core/i18n/i18n.service';
import { DASH, formatAmount, formatDay, formatQuantity, textOrDash } from './documents-format';

const i18n = (language: string | null) => ({ locale: () => language ?? 'it' }) as unknown as I18nService;
const plain = (text: string) => text.replace(/ /g, ' ');

describe('documents format', () => {
  it('writes an amount in the currency and the language of the user', () => {
    expect(plain(formatAmount(i18n('it'), 12345.5, 'EUR'))).toBe('12.345,50 €');
    expect(plain(formatAmount(i18n(null), 12345.5, 'EUR'))).toBe('12.345,50 €');
    expect(formatAmount(i18n('it'), null, 'EUR')).toBe(DASH);
  });

  it('writes a quantity with at most three decimals', () => {
    expect(formatQuantity(i18n('it'), 1.23456)).toBe('1,235');
    expect(formatQuantity(i18n(null), 2)).toBe('2');
    expect(formatQuantity(i18n('it'), null)).toBe(DASH);
  });

  it('writes a day, and the dash for a missing or invalid value', () => {
    expect(formatDay(i18n('it'), '2026-12-04')).toContain('2026');
    expect(formatDay(i18n(null), '2026-12-04T10:00:00.000Z')).toContain('2026');
    expect(formatDay(i18n('it'), null)).toBe(DASH);
    expect(formatDay(i18n('it'), 'garbage')).toBe(DASH);
  });

  it('shows the dash for a missing text', () => {
    expect(textOrDash(null)).toBe(DASH);
    expect(textOrDash(undefined)).toBe(DASH);
    expect(textOrDash('')).toBe(DASH);
    expect(textOrDash('abc')).toBe('abc');
  });
});
