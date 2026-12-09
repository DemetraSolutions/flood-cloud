import {
  asTableStatus,
  isRoomsLogFilterOperation,
  isRoomsLogOperation,
  OPERATION_TONES,
  operationTone,
  ROOMS_LOG_FILTER_OPERATIONS,
  ROOMS_LOG_OPERATIONS,
} from './rooms-log.types';

describe('rooms log types', () => {
  it('knows the 17 events and the 2 pseudo-filters of the event filter', () => {
    expect(ROOMS_LOG_OPERATIONS).toHaveLength(17);
    expect(ROOMS_LOG_FILTER_OPERATIONS).toHaveLength(19);
    expect(ROOMS_LOG_FILTER_OPERATIONS.slice(-2)).toEqual([
      'sent_delete_product',
      'notsent_delete_product',
    ]);
  });

  it('tells an event from a pseudo-filter and from garbage', () => {
    expect(isRoomsLogOperation('price_change')).toBe(true);
    expect(isRoomsLogOperation('sent_delete_product')).toBe(false);
    expect(isRoomsLogOperation(null)).toBe(false);
    expect(isRoomsLogFilterOperation('sent_delete_product')).toBe(true);
    expect(isRoomsLogFilterOperation('price_change')).toBe(true);
    expect(isRoomsLogFilterOperation('$ne')).toBe(false);
    expect(isRoomsLogFilterOperation(undefined)).toBe(false);
  });

  it('gives every event a tone, and a neutral one to an unknown event', () => {
    expect(Object.keys(OPERATION_TONES).sort()).toEqual([...ROOMS_LOG_OPERATIONS].sort());
    expect(operationTone('delete_table')).toBe('danger');
    expect(operationTone('something_new')).toBe('neutral');
    expect(operationTone(null)).toBe('neutral');
  });

  it('reads the state of a table only when it is one the backoffice knows', () => {
    expect(asTableStatus('BUSY')).toBe('BUSY');
    expect(asTableStatus('SOMETHING')).toBeNull();
    expect(asTableStatus(null)).toBeNull();
    expect(asTableStatus(undefined)).toBeNull();
  });
});
