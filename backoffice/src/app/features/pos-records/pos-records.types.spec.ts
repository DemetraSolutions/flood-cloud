import { POS_KINDS, posRoute } from './pos-records.types';

describe('pos records types', () => {
  it('describes the three lists', () => {
    expect(Object.keys(POS_KINDS)).toEqual(['closures', 'shifts', 'workshifts']);
    expect(POS_KINDS.closures.extraFilters).toEqual(['userId']);
    expect(POS_KINDS.shifts.extraFilters).toEqual(['userId', 'closed']);
    expect(POS_KINDS.workshifts).toMatchObject({ detail: false, extraFilters: ['open'] });
  });

  it('builds the route of a detail', () => {
    expect(posRoute('g1', 'shifts', 'r1')).toEqual(['/groups', 'g1', 'documents', 'shifts', 'r1']);
  });
});
