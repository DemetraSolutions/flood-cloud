import { TestBed } from '@angular/core/testing';
import { TableReservationsApi } from './table-reservations-api';

describe('TableReservationsApi', () => {
  it('builds the path of the reservations of a group, encoding the id', () => {
    const api = TestBed.inject(TableReservationsApi);
    expect(api.baseUrl('665f1c2e9b1d4a0012ab34a1')).toBe(
      '/v1/groups/665f1c2e9b1d4a0012ab34a1/table-reservations',
    );
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/table-reservations');
  });
});
