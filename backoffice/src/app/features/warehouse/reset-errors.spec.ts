import { I18nService } from '../../core/i18n/i18n.service';
import { fakeApiError } from '../../../testing/warehouse';
import { resetFailure } from './reset-errors';

const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key}${JSON.stringify(params)}`) } as unknown as I18nService;

describe('resetFailure', () => {
  it('says a retry is safe when the outcome is not known', () => {
    expect(resetFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toBe('WAREHOUSE.RESET.UNCERTAIN');
    expect(resetFailure(i18n, fakeApiError(503, 'SERVICE_UNAVAILABLE'))).toBe('WAREHOUSE.RESET.UNCERTAIN');
  });

  it('says to wait after a 429', () => {
    expect(resetFailure(i18n, fakeApiError(429, 'RATE_LIMITED', [], 3600))).toContain('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
  });

  it('explains the conflicts', () => {
    expect(resetFailure(i18n, fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]))).toBe('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    expect(resetFailure(i18n, fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]))).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
  });

  it('says the name typed is wrong', () => {
    expect(resetFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'storageName', issue: 'incorrect' }]))).toBe('WAREHOUSE.RESET.NAME_MISMATCH');
  });

  it('lists what else was refused', () => {
    const text = resetFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'storageId', issue: 'incorrect' }, { field: 'placeId', issue: 'incorrect' }]));
    expect(text).toContain('storageId');
    expect(text).toContain('placeId');
  });

  it('uses the central texts for the rest, a 422 without details included', () => {
    expect(resetFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR'))).toContain('ERRORS');
    expect(resetFailure(i18n, fakeApiError(403, 'FORBIDDEN'))).toContain('ERRORS');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(resetFailure(i18n, new Error('x'))).toBe('ERRORS.GENERIC.MESSAGE');
  });
});
