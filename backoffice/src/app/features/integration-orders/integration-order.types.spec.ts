import {
  canceledByKey,
  isOrderOrigin,
  isOrderSort,
  isPublicOrderStatus,
  PUBLIC_ORDER_STATUSES,
  PUBLIC_STATUS_TONES,
  publicStatusKey,
  publicTypeKey,
  isOrderStatus,
  isOrderType,
  outcomeKey,
  STATUS_TONES,
  statusKey,
  typeKey,
} from './integration-order.types';

describe('integration order types', () => {
  it('knows the states, kinds and orders of the API, and nothing else', () => {
    expect(['new', 'received', 'canceled'].every(isOrderStatus)).toBe(true);
    expect(['NEW', '', null, 3, undefined].some(isOrderStatus)).toBe(false);
    expect(['table', 'delivery'].every(isOrderType)).toBe(true);
    expect(['takeaway', null, undefined].some(isOrderType)).toBe(false);
    expect(['-date', 'date'].every(isOrderSort)).toBe(true);
    expect(['name', '+date', undefined].some(isOrderSort)).toBe(false);
  });

  it('gives each state and kind its dictionary key and a tone', () => {
    expect(statusKey('canceled')).toBe('INTEGRATION_ORDERS.STATUS.canceled');
    expect(typeKey('table')).toBe('INTEGRATION_ORDERS.TYPE.table');
    expect(STATUS_TONES).toEqual({ new: 'info', received: 'success', canceled: 'neutral' });
  });

  it('gives a key only to the outcomes it knows', () => {
    expect(outcomeKey('applied')).toBe('INTEGRATION_ORDERS.OUTCOME.applied');
    expect(outcomeKey('discarded')).toBe('INTEGRATION_ORDERS.OUTCOME.discarded');
    expect(outcomeKey('error')).toBe('INTEGRATION_ORDERS.OUTCOME.error');
    expect(outcomeKey('other')).toBeNull();
    expect(outcomeKey(null)).toBeNull();
  });

  it('knows the public states and origins of the API, and nothing else', () => {
    expect(PUBLIC_ORDER_STATUSES.every(isPublicOrderStatus)).toBe(true);
    expect(['new', 'PENDING', '', null, undefined].some(isPublicOrderStatus)).toBe(false);
    expect(isOrderOrigin('public')).toBe(true);
    expect(['provider', '', null, undefined].some(isOrderOrigin)).toBe(false);
  });

  it('gives each public state, kind and canceler its dictionary key and each state a tone', () => {
    expect(publicStatusKey('outForDelivery')).toBe(
      'INTEGRATION_ORDERS.PUBLIC_STATUS.outForDelivery',
    );
    expect(publicTypeKey('pickup')).toBe('INTEGRATION_ORDERS.PUBLIC_TYPE.pickup');
    expect(canceledByKey('integrator')).toBe('INTEGRATION_ORDERS.CANCELED_BY.integrator');
    expect(Object.keys(PUBLIC_STATUS_TONES)).toEqual([...PUBLIC_ORDER_STATUSES]);
  });
});
