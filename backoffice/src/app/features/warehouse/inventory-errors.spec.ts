import { I18nService } from '../../core/i18n/i18n.service';
import { fakeApiError } from '../../../testing/warehouse';
import { inventoryFailure, openFailure, setupFailureMessage } from './inventory-errors';

const i18n = { t: (key: string) => key } as unknown as I18nService;
const conflict = (field: string, issue: string) => fakeApiError(409, 'CONFLICT', [{ field, issue }]);

describe('inventoryFailure', () => {
  it('rereads after an outcome that is not known', () => {
    expect(inventoryFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toEqual({ message: 'WAREHOUSE.INVENTORY.ERROR.UNCERTAIN', reread: true });
    expect(inventoryFailure(i18n, fakeApiError(503, 'SERVICE_UNAVAILABLE')).reread).toBe(true);
  });

  it('rereads after a 412', () => {
    expect(inventoryFailure(i18n, fakeApiError(412, 'PRECONDITION_FAILED'))).toEqual({ message: 'WAREHOUSE.INVENTORY.ERROR.STALE', reread: true });
  });

  it('explains a session that is not open and the other conflicts', () => {
    expect(inventoryFailure(i18n, conflict('state', 'notOpen'))).toEqual({ message: 'WAREHOUSE.INVENTORY.ERROR.NOT_OPEN', reread: true });
    expect(inventoryFailure(i18n, conflict('storageId', 'resetInProgress'))).toEqual({ message: 'WAREHOUSE.ERROR.RESET_IN_PROGRESS', reread: true });
    expect(inventoryFailure(i18n, fakeApiError(409, 'CONFLICT')).reread).toBe(true);
  });

  it('explains the choice of the uncounted that differs and a product out of the perimeter', () => {
    expect(inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'uncounted', issue: 'differs' }]))).toEqual({ message: 'WAREHOUSE.INVENTORY.ERROR.DIFFERS', reread: true });
    expect(inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'counts.3.productId', issue: 'incorrect' }]))).toEqual({ message: 'WAREHOUSE.INVENTORY.ERROR.COUNT_PRODUCT', reread: true });
  });

  it('explains a rejection of the lots or serial numbers of a count with a sentence of its own, without reading again', () => {
    const rejected = inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'counts.2.lots.0.newLot.code', issue: 'lotCodeTaken' }]));
    expect(rejected.reread).toBe(false);
    expect(rejected.message).not.toBe('WAREHOUSE.INVENTORY.ERROR.COUNT_PRODUCT');
    expect(rejected.message).not.toBe('ERRORS.GENERIC.MESSAGE');
    expect(inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'counts', issue: 'serialInStock' }])).reread).toBe(false);
    // a tracked reason on another field is not a count of the session
    expect(inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'name', issue: 'lotCodeTaken' }])).message).not.toBe(rejected.message);
  });

  it('says to wait after a 429 and does not reread (nothing changed)', () => {
    const limited = inventoryFailure(i18n, fakeApiError(429, 'RATE_LIMITED', [], 20));
    expect(limited.message).toBe('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
    expect(limited.reread).toBe(false);
    expect(openFailure(i18n, fakeApiError(429, 'RATE_LIMITED'))).toBe('WAREHOUSE.ERROR.RATE_LIMITED');
  });

  it('does not reread for other failures', () => {
    expect(inventoryFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'x', issue: 'y' }])).reread).toBe(false);
    expect(inventoryFailure(i18n, fakeApiError(403, 'FORBIDDEN')).reread).toBe(false);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(inventoryFailure(i18n, new Error('x'))).toEqual({ message: 'ERRORS.GENERIC.MESSAGE', reread: false });
  });
});

describe('openFailure', () => {
  it('says the outcome is not known, explains a conflict and falls back to the central text', () => {
    expect(openFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toBe('WAREHOUSE.INVENTORY.ERROR.UNCERTAIN_OPEN');
    expect(openFailure(i18n, conflict('storageId', 'inventoryOpen'))).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
    expect(openFailure(i18n, fakeApiError(403, 'FORBIDDEN'))).toContain('ERRORS');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(openFailure(i18n, new Error('x'))).toBe('ERRORS.GENERIC.MESSAGE');
  });
});

describe('setupFailureMessage', () => {
  it('has a sentence for too many points of sale and the central text for any other failure', () => {
    expect(setupFailureMessage(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }]), 'MINE')).toBe('MINE');
    expect(setupFailureMessage(i18n, fakeApiError(403, 'FORBIDDEN'), 'MINE')).toContain('ERRORS');
    expect(setupFailureMessage(i18n, null, 'MINE')).toBe('ERRORS.GENERIC.MESSAGE');
  });
});
