import { signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { documentText, formatDateTime } from './warehouse-format';

function i18n(language: string | null): I18nService {
  return { locale: signal(language ?? 'it').asReadonly() } as unknown as I18nService;
}

describe('formatDateTime', () => {
  it('shows a date with its time', () => {
    const text = formatDateTime(i18n('it'), '2026-12-04T10:30:00.000Z');
    expect(text).toContain('2026');
    expect(text).toMatch(/\d{1,2}:\d{2}/);
  });

  it('falls back to the default language', () => {
    expect(formatDateTime(i18n(null), '2026-12-04T10:30:00.000Z')).toContain('2026');
  });

  it('shows a dash for a missing or invalid value', () => {
    expect(formatDateTime(i18n('it'), null)).toBe('—');
    expect(formatDateTime(i18n('it'), 'x')).toBe('—');
  });
});

describe('documentText', () => {
  const row = (documentType: string | null, documentNumber: string | null, documentDate: string | null) => ({ documentType, documentNumber, documentDate });

  it('joins type, number and day', () => {
    const text = documentText(i18n('it'), row('DDT', '12', '2026-12-03T00:00:00.000Z'));
    expect(text).toContain('DDT 12 · ');
    expect(text).toContain('2026');
  });

  it('shows the name alone, the day alone or a dash', () => {
    expect(documentText(i18n('it'), row('DDT', null, null))).toBe('DDT');
    expect(documentText(i18n('it'), row(null, null, '2026-12-03T00:00:00.000Z'))).toContain('2026');
    expect(documentText(i18n('it'), row(null, null, null))).toBe('—');
  });
});
