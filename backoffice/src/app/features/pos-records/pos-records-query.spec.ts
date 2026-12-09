import { posFiltersOf, posRequest, TICKET_FILTERS, validPosFilters } from './pos-records-query';

const ID = '665f1c2e9b1d4a0012ab34a1';

describe('pos records query', () => {
  it('lists the filters of each kind', () => {
    expect(posFiltersOf('closures')).toEqual(['companyId', 'placeId', 'from', 'to', 'userId']);
    expect(posFiltersOf('shifts')).toContain('closed');
    expect(posFiltersOf('workshifts')).toContain('open');
    expect(TICKET_FILTERS).toContain('supplierId');
  });

  it('keeps the valid values and drops the others', () => {
    const raw = { companyId: ID, placeId: 'x', from: '2026-11-01', to: '2026-13-01', userId: ID, closed: 'true', open: 'maybe', supplierId: 'a b', stray: 'x' };
    expect(validPosFilters(['companyId', 'placeId', 'from', 'to', 'userId', 'closed', 'open', 'supplierId'], raw)).toEqual({ companyId: ID, from: '2026-11-01', userId: ID, closed: 'true' });
    expect(validPosFilters(['supplierId'], { supplierId: ' ABC-1.2:x ' })).toEqual({ supplierId: 'ABC-1.2:x' });
    expect(validPosFilters(['closed', 'open'], { closed: 'false', open: 'true' })).toEqual({ closed: 'false', open: 'true' });
  });

  it('builds the request with the instants of the period, or nothing when it is not valid', () => {
    expect(posRequest({ placeId: ID }, { from: '2026-11-05', to: '2026-11-05', problem: null })).toEqual({
      placeId: ID,
      from: new Date(2026, 10, 5).toISOString(),
      to: new Date(2026, 10, 6).toISOString(),
    });
    expect(posRequest({}, { from: '2026-11-05', to: '2026-11-01', problem: 'DOCUMENTS.PERIOD.ORDER' })).toBeNull();
  });
});
