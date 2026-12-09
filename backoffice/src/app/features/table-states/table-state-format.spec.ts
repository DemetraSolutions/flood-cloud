import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  clearErrorMessage,
  elapsedLabel,
  formatAmount,
  formatCount,
  formatDateTime,
  formatElapsed,
  readErrorMessage,
} from './table-state-format';

function error(status: number, code: ApiError['code'], retryAfterSeconds: number | null = null) {
  return new ApiError({ status, code, message: code, retryAfterSeconds });
}

describe('table state formats', () => {
  let i18n: I18nService;

  beforeEach(() => {
    i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
  });

  afterEach(() => vi.restoreAllMocks());

  it('formats amounts and counts, with a dash for an unknown value', () => {
    expect(formatAmount(i18n, 12.5, 'EUR')).toMatch(/12,50\s€/);
    expect(formatAmount(i18n, null, 'EUR')).toBe('—');
    expect(formatCount(i18n, 12345)).toBe('12.345');
    expect(formatCount(i18n, null)).toBe('—');
  });

  describe('formatElapsed', () => {
    it.each([
      [null, '—'],
      [0, 'TABLE_STATES.DURATION.NOW'],
      [59_000, 'TABLE_STATES.DURATION.NOW'],
      [45 * 60_000, 'TABLE_STATES.DURATION.MINUTES {"minutes":45}'],
      [(2 * 60 + 5) * 60_000, 'TABLE_STATES.DURATION.HOURS {"hours":2,"minutes":5}'],
      [(3 * 24 + 4) * 3_600_000, 'TABLE_STATES.DURATION.DAYS {"days":3,"hours":4}'],
    ])('says how long %s ms is', (elapsed, expected) => {
      expect(formatElapsed(i18n, elapsed)).toBe(expected);
    });

    it('counts a table open since an instant', () => {
      const now = Date.parse('2026-12-04T12:00:00.000Z');
      expect(elapsedLabel(i18n, '2026-12-04T11:15:00.000Z', now)).toBe(
        'TABLE_STATES.DURATION.MINUTES {"minutes":45}',
      );
      expect(elapsedLabel(i18n, null, now)).toBe('—');
    });
  });

  describe('formatDateTime', () => {
    const instant = '2026-12-04T23:30:00.000Z';

    it('uses the time zone of the place when it is valid', () => {
      const rome = formatDateTime(i18n, instant, 'Europe/Rome');
      expect(rome.zone).toBe('Europe/Rome');
      expect(rome.text).toContain('00:30');
      const utc = formatDateTime(i18n, instant, 'UTC');
      expect(utc.text).toContain('23:30');
    });

    it('falls back to the browser time zone when there is none or it is invalid', () => {
      expect(formatDateTime(i18n, instant, null).zone).toBeNull();
      const invalid = formatDateTime(i18n, instant, 'Mars/Olympus');
      expect(invalid.zone).toBeNull();
      expect(invalid.text).not.toBe('—');
    });

    it('gives a dash for a missing or unreadable instant', () => {
      expect(formatDateTime(i18n, null, null)).toEqual({ text: '—', zone: null });
      expect(formatDateTime(i18n, 'garbage', 'UTC')).toEqual({ text: '—', zone: 'UTC' });
    });

    it('does not hide an unexpected failure', () => {
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
        throw new TypeError('boom');
      });
      expect(() => formatDateTime(i18n, instant, 'UTC')).toThrow('boom');
    });
  });

  describe('messages', () => {
    it('asks to narrow the filters when the server is too slow', () => {
      expect(readErrorMessage(i18n, error(503, 'SERVICE_UNAVAILABLE'))).toBe(
        'TABLE_STATES.TOO_SLOW',
      );
    });

    it('uses the central mapping, with the wait of a 429', () => {
      expect(readErrorMessage(i18n, error(403, 'FEATURE_DISABLED'))).toBe(
        'ERRORS.API.FEATURE_DISABLED',
      );
      expect(readErrorMessage(i18n, error(429, 'RATE_LIMITED', 30))).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
      expect(readErrorMessage(i18n, null)).toBe('ERRORS.GENERIC.MESSAGE');
    });

    it('explains the failures of the clean-up', () => {
      expect(clearErrorMessage(i18n, error(404, 'NOT_FOUND'))).toBe('TABLE_STATES.CLEAR.NOT_FOUND');
      expect(clearErrorMessage(i18n, error(503, 'SERVICE_UNAVAILABLE'))).toBe(
        'TABLE_STATES.CLEAR.INTERRUPTED',
      );
      expect(clearErrorMessage(i18n, error(429, 'RATE_LIMITED', 600))).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
      expect(clearErrorMessage(i18n, error(403, 'FORBIDDEN'))).toBe('ERRORS.API.FORBIDDEN');
    });

    it('reports an unexpected failure generically and logs it', () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(clearErrorMessage(i18n, new Error('x'))).toBe('ERRORS.GENERIC.MESSAGE');
      expect(log).toHaveBeenCalled();
    });
  });
});
