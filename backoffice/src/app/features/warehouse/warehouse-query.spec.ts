import { dayStart, DEFAULT_DAYS, movementPeriod, movementRequest, validMovementFilters } from './warehouse-query';

const ID = '665f1c2e9b1d4a0012ab34a1';

describe('validMovementFilters', () => {
  it('keeps the valid values, trimmed, and drops the others', () => {
    const filters = validMovementFilters({
      from: ' 2026-12-01 ',
      to: 'nope',
      type: 'LP',
      ruleId: 'load_1',
      companyId: ID,
      placeId: ID,
      storageId: ID,
      supplierId: ID,
      productId: ID,
      origin: 'manual',
      inventoryId: ID,
      extra: 'x',
    });
    expect(filters).toEqual({ from: '2026-12-01', type: 'LP', ruleId: 'load_1', companyId: ID, placeId: ID, storageId: ID, supplierId: ID, productId: ID, origin: 'manual', inventoryId: ID });
  });

  it('drops a storage that has no valid point of sale (the server answers 422), and a bad inventory', () => {
    expect(validMovementFilters({ storageId: ID })).toEqual({});
    expect(validMovementFilters({ placeId: 'bad', storageId: ID, inventoryId: 'x' })).toEqual({});
  });

  it('drops a bad type, rule and origin', () => {
    expect(validMovementFilters({ type: 'X', ruleId: 'a b', origin: 'x' })).toEqual({});
  });
});

describe('movementPeriod', () => {
  it('defaults to the last 14 days up to today', () => {
    expect(DEFAULT_DAYS).toBe(14);
    expect(movementPeriod({}, '2026-12-14')).toEqual({ from: '2026-12-01', to: '2026-12-14', problem: null });
  });

  it('has no default period for the movements of an inventory, only the days chosen', () => {
    expect(movementPeriod({ inventoryId: ID }, '2026-12-14')).toEqual({ from: '', to: '', problem: null });
    expect(movementPeriod({ inventoryId: ID, from: '2026-12-01' }, '2026-12-14')).toEqual({ from: '2026-12-01', to: '', problem: null });
    expect(movementPeriod({ inventoryId: ID, to: '2026-12-01' }, '2026-12-14')).toEqual({ from: '', to: '2026-12-01', problem: null });
    expect(movementPeriod({ inventoryId: ID, from: '2026-12-05', to: '2026-12-03' }, '2026-12-14').problem).toBe('WAREHOUSE.PERIOD.ORDER');
  });

  it('uses the chosen days and flags a reversed period', () => {
    expect(movementPeriod({ from: '2026-12-01', to: '2026-12-03' }, '2026-12-14').problem).toBeNull();
    expect(movementPeriod({ from: '2026-12-05', to: '2026-12-03' }, '2026-12-14').problem).toBe('WAREHOUSE.PERIOD.ORDER');
  });
});

describe('movementRequest', () => {
  it('turns the period into instants, the end exclusive, and keeps the other filters', () => {
    const period = movementPeriod({ from: '2026-12-01', to: '2026-12-03' }, '2026-12-14');
    expect(dayStart('2026-12-01')).toBe(new Date('2026-12-01T00:00:00').toISOString());
    expect(movementRequest({ from: '2026-12-01', to: '2026-12-03', type: 'L' }, period)).toEqual({
      type: 'L',
      dateFrom: new Date('2026-12-01T00:00:00').toISOString(),
      dateTo: new Date('2026-12-04T00:00:00').toISOString(),
    });
  });

  it('leaves out a side of the period that is not chosen', () => {
    expect(movementRequest({ inventoryId: ID }, movementPeriod({ inventoryId: ID }, '2026-12-14'))).toEqual({ inventoryId: ID });
    expect(movementRequest({ inventoryId: ID, from: '2026-12-01' }, movementPeriod({ inventoryId: ID, from: '2026-12-01' }, '2026-12-14'))).toEqual({
      inventoryId: ID,
      dateFrom: new Date('2026-12-01T00:00:00').toISOString(),
    });
    expect(movementRequest({ inventoryId: ID, to: '2026-12-03' }, movementPeriod({ inventoryId: ID, to: '2026-12-03' }, '2026-12-14'))).toEqual({
      inventoryId: ID,
      dateTo: new Date('2026-12-04T00:00:00').toISOString(),
    });
  });

  it('asks nothing while the period is wrong', () => {
    expect(movementRequest({}, { from: '2026-12-05', to: '2026-12-03', problem: 'WAREHOUSE.PERIOD.ORDER' })).toBeNull();
  });
});
