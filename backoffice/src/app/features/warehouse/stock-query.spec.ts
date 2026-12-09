import { MAX_PRINT_DAYS, printPeriod, printRequest, stockRequest, validAtDateFilters, validPrintFilters, validStockFilters } from './stock-query';

const PLACE = '665f1c2e9b1d4a0012ab34b3';
const STORAGE = '665f1c2e9b1d4a0012ab3601';

describe('validStockFilters', () => {
  it('keeps the valid values, trimmed, and drops the others', () => {
    expect(validStockFilters({ placeId: PLACE, storageId: STORAGE, categoryId: 'nope', quantity: 'belowMin', valuation: 'bad', q: ' birra ' })).toEqual({
      placeId: PLACE,
      storageId: STORAGE,
      quantity: 'belowMin',
      q: 'birra',
    });
  });

  it('drops a search that is empty or too long, and absent values', () => {
    expect(validStockFilters({ q: '   ', valuation: 'none' })).toEqual({ valuation: 'none' });
    expect(validStockFilters({ q: 'x'.repeat(101) })).toEqual({});
    expect(validStockFilters({})).toEqual({});
  });
});

describe('validAtDateFilters', () => {
  it('keeps a real day and drops an impossible one', () => {
    expect(validAtDateFilters({ date: '2026-02-28', placeId: PLACE, quantity: 'all' })).toEqual({ date: '2026-02-28', placeId: PLACE });
    expect(validAtDateFilters({ date: '2026-02-30' })).toEqual({});
  });
});

describe('stockRequest', () => {
  it('asks only once the storage is chosen (and the date, when needed)', () => {
    expect(stockRequest({ placeId: PLACE }, false)).toBeNull();
    expect(stockRequest({ storageId: STORAGE }, false)).toBeNull();
    expect(stockRequest({ placeId: PLACE, storageId: STORAGE, q: 'a' }, false)).toEqual({ placeId: PLACE, storageId: STORAGE, q: 'a' });
    expect(stockRequest({ placeId: PLACE, storageId: STORAGE }, true)).toBeNull();
    expect(stockRequest({ placeId: PLACE, storageId: STORAGE, date: '2026-12-01' }, true)).toEqual({ placeId: PLACE, storageId: STORAGE, date: '2026-12-01' });
  });
});

describe('printPeriod', () => {
  it('has no default: both days are needed', () => {
    expect(printPeriod({})).toBeNull();
    expect(printPeriod({ from: '2026-12-01' })).toBeNull();
    expect(printPeriod({ to: '2026-12-01' })).toBeNull();
  });

  it('accepts one day and the longest period (366 days, both ends included)', () => {
    expect(printPeriod({ from: '2026-12-01', to: '2026-12-01' })?.problem).toBeNull();
    expect(printPeriod({ from: '2026-01-01', to: '2026-12-31' })?.problem).toBeNull();
    expect(printPeriod({ from: '2024-01-01', to: '2024-12-31' })?.problem).toBeNull();
    expect(MAX_PRINT_DAYS).toBe(366);
  });

  it('refuses a period that is back to front or longer than 366 days', () => {
    expect(printPeriod({ from: '2026-12-02', to: '2026-12-01' })?.problem).toBe('WAREHOUSE.PRINT.PERIOD_ORDER');
    expect(printPeriod({ from: '2024-01-01', to: '2025-01-01' })?.problem).toBe('WAREHOUSE.PRINT.PERIOD_LONG');
  });
});

describe('printRequest', () => {
  it('asks nothing while the period is missing or wrong', () => {
    expect(printRequest({}, null)).toBeNull();
    expect(printRequest({}, { from: 'a', to: 'b', problem: 'WAREHOUSE.PRINT.PERIOD_ORDER' })).toBeNull();
  });

  it('turns the period into instants (the last day made exclusive) and keeps the filters', () => {
    const filters = validPrintFilters({ from: '2026-12-01', to: '2026-12-03', type: 'L', placeId: PLACE });
    const request = printRequest(filters, printPeriod(filters));
    expect(request).toEqual({
      type: 'L',
      placeId: PLACE,
      dateFrom: new Date('2026-12-01T00:00:00').toISOString(),
      dateTo: new Date('2026-12-04T00:00:00').toISOString(),
    });
  });
});
