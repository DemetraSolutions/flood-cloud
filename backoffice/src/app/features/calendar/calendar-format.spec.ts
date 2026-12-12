import { TestBed } from '@angular/core/testing';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  calendarFailure,
  customerName,
  dateTimeIn,
  longDate,
  monthName,
  periodTitle,
  shortDate,
  timeRange,
  weekdayName,
} from './calendar-format';
import { CalendarCustomer } from './calendar.types';

const ROME = 'Europe/Rome';

function apiError(status: number, code: ApiError['code'], retryAfterSeconds: number | null = null) {
  return new ApiError({ status, code, message: code, retryAfterSeconds });
}

describe('calendar names and dates', () => {
  it('names the days of the week', () => {
    expect(weekdayName('2027-03-15', 'it', 'long')).toBe('lunedì');
    expect(weekdayName('2027-03-15', 'it', 'short')).toBe('lun');
    expect(weekdayName('2027-03-15', 'en', 'long')).toBe('Monday');
  });

  it('names the months, long by default', () => {
    expect(monthName(3, 'it')).toBe('marzo');
    expect(monthName(3, 'it', 'short')).toBe('mar');
    expect(monthName(12, 'en', 'long')).toBe('December');
  });

  it('writes a day out in full and in short', () => {
    expect(longDate('2027-03-15', 'it')).toBe('lunedì 15 marzo 2027');
    expect(shortDate('2027-03-15', 'it')).toBe('15 mar');
  });

  it('titles every view', () => {
    expect(periodTitle('day', '2027-03-15', 'it')).toBe('lunedì 15 marzo 2027');
    expect(periodTitle('staff', '2027-03-15', 'it')).toBe('lunedì 15 marzo 2027');
    expect(periodTitle('month', '2027-03-15', 'it')).toBe('marzo 2027');
    expect(periodTitle('year', '2027-03-15', 'it')).toBe('2027');
    expect(periodTitle('week', '2027-03-17', 'it')).toBe('15 mar – 21 mar 2027');
    expect(periodTitle('week', '2027-12-29', 'it')).toBe('27 dic – 2 gen 2028');
  });

  it('writes an instant as day and time of the point of sale', () => {
    expect(dateTimeIn(Date.UTC(2027, 2, 15, 8, 30), ROME, 'it')).toBe('15/03/2027, 09:30');
    expect(dateTimeIn(Date.UTC(2027, 2, 15, 23, 30), ROME, 'it')).toBe('16/03/2027, 00:30');
  });

  it('writes an interval, with the day when it ends on another one', () => {
    const start = Date.UTC(2027, 2, 15, 8, 0);
    expect(timeRange(start, Date.UTC(2027, 2, 15, 8, 30), ROME, 'it')).toBe('09:00 – 09:30');
    expect(timeRange(start, Date.UTC(2027, 2, 16, 8, 30), ROME, 'it')).toBe('09:00 – 16/03/2027, 09:30');
  });
});

describe('customerName', () => {
  const customer = (name: string, surname: string): CalendarCustomer => ({
    id: 'c1',
    name,
    surname,
    telephone: '',
    email: '',
  });

  it('puts the surname first and trims the missing parts', () => {
    expect(customerName(null)).toBe('');
    expect(customerName(customer('Mario', 'Rossi'))).toBe('Rossi Mario');
    expect(customerName(customer('Mario', ''))).toBe('Mario');
    expect(customerName(customer('', 'Rossi'))).toBe('Rossi');
    expect(customerName(customer('', ''))).toBe('');
  });
});

describe('calendarFailure', () => {
  let i18n: I18nService;

  beforeEach(() => {
    i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
  });

  afterEach(() => vi.restoreAllMocks());

  it('asks to narrow the period when the read took too long', () => {
    expect(calendarFailure(i18n, apiError(503, 'SERVICE_UNAVAILABLE'))).toBe('CALENDAR.TOO_SLOW');
  });

  it('recognises the error of a resource that wraps it', () => {
    const wrapped = new Error('resource', { cause: apiError(503, 'SERVICE_UNAVAILABLE') });
    expect(calendarFailure(i18n, wrapped)).toBe('CALENDAR.TOO_SLOW');
  });

  it('follows the central mapping for the other API errors', () => {
    const forbidden = apiError(403, 'FEATURE_DISABLED');
    expect(calendarFailure(i18n, forbidden)).toBe(apiErrorMessageKey(forbidden));
    expect(calendarFailure(i18n, apiError(429, 'RATE_LIMITED', 30))).toContain('ERRORS.API.RATE_LIMITED_WAIT');
  });

  it('shows the generic message for an error that is not from the API', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(calendarFailure(i18n, new Error('boom'))).toBe('ERRORS.GENERIC.MESSAGE');
    expect(log).toHaveBeenCalled();
  });
});
