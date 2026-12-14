import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  addressText,
  formatAmount,
  formatCount,
  formatDateTime,
  readErrorMessage,
  textOrDash,
} from './integration-order-format';

describe('integration order formats', () => {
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

  it('formats an instant in the browser zone, with a dash when it is missing or unreadable', () => {
    expect(formatDateTime(i18n, '2026-12-04T10:30:00.000Z')).toMatch(/2026/);
    expect(formatDateTime(i18n, null)).toBe('—');
    expect(formatDateTime(i18n, 'not a date')).toBe('—');
  });

  it('shows a dash for text that is missing or empty', () => {
    expect(textOrDash('yellgo')).toBe('yellgo');
    expect(textOrDash('')).toBe('—');
    expect(textOrDash(null)).toBe('—');
  });

  it('explains a failed read', () => {
    expect(readErrorMessage(i18n, null)).toBe('ERRORS.GENERIC.MESSAGE');
    const slow = new ApiError({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'x',
      retryAfterSeconds: null,
    });
    expect(readErrorMessage(i18n, slow)).toBe('INTEGRATION_ORDERS.TOO_SLOW');
    const failed = new ApiError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'x',
      retryAfterSeconds: null,
    });
    expect(readErrorMessage(i18n, failed)).toBe('ERRORS.API.INTERNAL_ERROR');
  });

  describe('addressText', () => {
    const none = {
      street: null,
      postcode: null,
      city: null,
      province: null,
      country: null,
      notes: null,
      latitude: null,
      longitude: null,
    };

    it('writes the whole address on one line', () => {
      expect(
        addressText({
          ...none,
          street: 'Via Roma 1',
          postcode: '20100',
          city: 'Milano',
          province: 'MI',
          country: 'IT',
        }),
      ).toBe('Via Roma 1, 20100 Milano (MI), IT');
    });

    it('skips the parts that are missing or empty', () => {
      expect(addressText({ ...none, city: 'Milano' })).toBe('Milano');
      expect(addressText({ ...none, street: 'Via Roma 1', postcode: '20100' })).toBe(
        'Via Roma 1, 20100',
      );
      expect(addressText({ ...none, street: '', postcode: '', city: '', province: '' })).toBeNull();
      expect(addressText({ ...none, province: 'MI', country: '' })).toBe('(MI)');
    });

    it('has nothing to write without an address or without any part of it', () => {
      expect(addressText(null)).toBeNull();
      expect(addressText({ ...none, notes: 'Citofono', latitude: 1, longitude: 2 })).toBeNull();
    });
  });
});
