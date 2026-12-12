import { candidatesFileQuery, candidatesRequest, deferredPeriod, isDeferredSource, pageSizeOf, validDeferredFilters } from './deferred-invoices-query';

const ID = '665f1c2e9b1d4a0012ab34a1';

describe('deferred invoices query', () => {
  it.each([
    ['receipts', true],
    ['deliveries', true],
    ['charges', true],
    ['other', false],
    ['', false],
    [undefined, false],
  ])('judges the tab %j: %s', (text, valid) => {
    expect(isDeferredSource(text)).toBe(valid);
  });

  it('keeps the valid filters and drops the others', () => {
    expect(validDeferredFilters({ from: ' 2026-11-01 ', to: '2026-11-30', companyId: ID, placeId: ID, contactId: ID, stray: 'x' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
      companyId: ID,
      placeId: ID,
      contactId: ID,
    });
    expect(validDeferredFilters({ from: '2026-13-01', to: 'x', companyId: 'x', placeId: ' ', contactId: undefined })).toEqual({});
  });

  it('defaults the period to the last 30 days', () => {
    expect(deferredPeriod({}, '2026-12-04')).toEqual({ from: '2026-11-05', to: '2026-12-04', problem: null });
  });

  it('keeps the days chosen', () => {
    expect(deferredPeriod({ from: '2026-01-01', to: '2026-12-31' }, '2026-12-04')).toEqual({ from: '2026-01-01', to: '2026-12-31', problem: null });
    expect(deferredPeriod({ from: '2026-01-01' }, '2026-12-04').to).toBe('2026-12-04');
    expect(deferredPeriod({ to: '2026-06-30' }, '2026-12-04').from).toBe('2026-06-01');
  });

  it('refuses an end before the start', () => {
    expect(deferredPeriod({ from: '2026-05-02', to: '2026-05-01' }, '2026-12-04').problem).toBe('DEFERRED_INVOICES.PERIOD.ORDER');
  });

  it('refuses a period longer than a year, the last day being included', () => {
    expect(deferredPeriod({ from: '2025-12-01', to: '2026-11-30' }, '2026-12-04').problem).toBeNull();
    expect(deferredPeriod({ from: '2025-12-01', to: '2026-12-01' }, '2026-12-04').problem).toBe('DEFERRED_INVOICES.PERIOD.TOO_LONG');
  });

  it('asks for the end day made exclusive, with the filters, the page size and the cursor', () => {
    const period = deferredPeriod({ from: '2026-11-01', to: '2026-11-30' }, '2026-12-04');
    expect(candidatesRequest('deliveries', { companyId: ID }, period, 20, undefined)).toEqual({ companyId: ID, source: 'deliveries', from: '2026-11-01', to: '2026-12-01', limit: 20 });
    expect(candidatesRequest('charges', {}, period, 10, 'abc')).toEqual({ source: 'charges', from: '2026-11-01', to: '2026-12-01', limit: 10, cursor: 'abc' });
    expect(candidatesRequest('charges', {}, period, 10, '')).not.toHaveProperty('cursor');
  });

  it('asks for nothing while the period is wrong', () => {
    const period = deferredPeriod({ from: '2026-05-02', to: '2026-05-01' }, '2026-12-04');
    expect(candidatesRequest('receipts', {}, period, 20, undefined)).toBeNull();
    expect(candidatesFileQuery('receipts', {}, period)).toBeNull();
  });

  it('asks for the files with the query of the list and without the page', () => {
    const period = deferredPeriod({ from: '2026-11-01', to: '2026-11-30' }, '2026-12-04');
    expect(candidatesFileQuery('deliveries', { companyId: ID }, period)).toEqual({ companyId: ID, source: 'deliveries', from: '2026-11-01', to: '2026-12-01' });
  });

  it('takes the page size offered or the default one', () => {
    expect(pageSizeOf('50')).toBe(50);
    expect(pageSizeOf('10')).toBe(10);
    expect(pageSizeOf('7')).toBe(20);
    expect(pageSizeOf(undefined)).toBe(20);
  });
});
