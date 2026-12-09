import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  formatDuration,
  listProviderLabel,
  providerLabel,
  readErrorMessage,
  statusLabel,
  tableNames,
} from './table-reservation-format';

function error(status: number, code: ApiError['code'], retryAfterSeconds: number | null = null) {
  return new ApiError({ status, code, message: code, retryAfterSeconds });
}

describe('table reservation formats', () => {
  let i18n: I18nService;

  beforeEach(() => {
    i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
  });

  afterEach(() => vi.restoreAllMocks());

  it('translates a known state and shows any other one as it is', () => {
    expect(statusLabel(i18n, 'confirmed')).toBe('TABLE_RESERVATIONS.STATUS.confirmed');
    expect(statusLabel(i18n, 'brand-new')).toBe('brand-new');
    expect(statusLabel(i18n, null)).toBe('TABLE_RESERVATIONS.STATUS_NONE');
  });

  it('translates a known source and shows any other one as it is', () => {
    expect(providerLabel(i18n, 'manually')).toBe('TABLE_RESERVATIONS.PROVIDER.manually');
    expect(providerLabel(i18n, 'plateform')).toBe('TABLE_RESERVATIONS.PROVIDER.plateform');
    expect(providerLabel(i18n, 'newbooking')).toBe('newbooking');
    expect(providerLabel(i18n, null)).toBe('—');
  });

  it('names the source in the list only when it is not the point of sale', () => {
    expect(listProviderLabel(i18n, 'manually')).toBe('—');
    expect(listProviderLabel(i18n, null)).toBe('—');
    expect(listProviderLabel(i18n, 'google')).toBe('TABLE_RESERVATIONS.PROVIDER.google');
    expect(listProviderLabel(i18n, 'newbooking')).toBe('newbooking');
  });

  it('lists the names of the tables, with a dash for none', () => {
    expect(tableNames([])).toBe('—');
    expect(tableNames([{ id: 'a', name: null, roomName: 'Sala' }])).toBe('—');
    expect(
      tableNames([
        { id: 'a', name: 'T1', roomName: null },
        { id: 'b', name: null, roomName: null },
        { id: 'c', name: 'T2', roomName: 'Sala' },
      ]),
    ).toBe('T1, T2');
  });

  it.each([
    [null, '—'],
    [45, 'TABLE_RESERVATIONS.DURATION.MINUTES {"minutes":45}'],
    [120, 'TABLE_RESERVATIONS.DURATION.HOURS {"hours":2}'],
    [90, 'TABLE_RESERVATIONS.DURATION.HOURS_MINUTES {"hours":1,"minutes":30}'],
  ])('formats a duration of %s minutes', (minutes, text) => {
    expect(formatDuration(i18n, minutes)).toBe(text);
  });

  describe('readErrorMessage', () => {
    it('asks to narrow the filters when the server was too slow', () => {
      expect(readErrorMessage(i18n, error(503, 'SERVICE_UNAVAILABLE'))).toBe(
        'TABLE_RESERVATIONS.TOO_SLOW',
      );
    });

    it('follows the central mapping for the rest', () => {
      expect(readErrorMessage(i18n, error(403, 'FEATURE_DISABLED'))).toBe(
        'ERRORS.API.FEATURE_DISABLED',
      );
      expect(readErrorMessage(i18n, error(429, 'RATE_LIMITED', 90))).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
    });

    it('is generic when the failure was not an API error', () => {
      expect(readErrorMessage(i18n, null)).toBe('ERRORS.GENERIC.MESSAGE');
    });
  });
});
