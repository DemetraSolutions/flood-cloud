import { isMonth, monthOf, receiptsRequest, RECEIPTS_FILTERS, validReceiptsFilters } from './receipts-invoices-query';

const ID = '665f1c2e9b1d4a0012ab34a1';

describe('receipts and invoices query', () => {
  it('names the three parameters the server accepts', () => {
    expect(RECEIPTS_FILTERS).toEqual(['month', 'companyId', 'placeId']);
  });

  it.each([
    ['2026-11', true],
    ['2020-01', true],
    ['2099-12', true],
    ['2019-12', false],
    ['2026-13', false],
    ['2026-00', false],
    ['2026-1', false],
    ['2026-11-01', false],
    ['', false],
  ])('judges the month %j: %s', (text, valid) => {
    expect(isMonth(text)).toBe(valid);
  });

  it('gives the month of an instant in the local calendar', () => {
    expect(monthOf(new Date(2026, 11, 4, 12).getTime() / 1000)).toBe('2026-12');
    expect(monthOf(new Date(2026, 0, 31, 23).getTime() / 1000)).toBe('2026-01');
  });

  it('keeps the valid values and drops the others', () => {
    expect(validReceiptsFilters({ month: ' 2026-10 ', companyId: ID, placeId: ID, stray: 'x' })).toEqual({ month: '2026-10', companyId: ID, placeId: ID });
    expect(validReceiptsFilters({ month: '2026-13', companyId: 'x', placeId: ' ' })).toEqual({});
    expect(validReceiptsFilters({})).toEqual({});
  });

  it('asks for the current month when the URL has none', () => {
    expect(receiptsRequest({}, '2026-12')).toEqual({ month: '2026-12' });
    expect(receiptsRequest({ month: '2026-10', placeId: ID }, '2026-12')).toEqual({ month: '2026-10', placeId: ID });
  });
});
