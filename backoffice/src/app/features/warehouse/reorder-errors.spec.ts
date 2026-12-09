import { I18nService } from '../../core/i18n/i18n.service';
import { fakeApiError } from '../../../testing/warehouse';
import { orderFailure } from './reorder-errors';

const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key}${JSON.stringify(params)}`) } as unknown as I18nService;

describe('orderFailure', () => {
  it('advises a retry when the outcome is not known', () => {
    expect(orderFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toEqual(['WAREHOUSE.REORDER.ERROR.UNCERTAIN']);
    expect(orderFailure(i18n, fakeApiError(502, 'PROVIDER_ERROR'))).toEqual(['WAREHOUSE.REORDER.ERROR.UNCERTAIN']);
  });

  it('explains a conflict', () => {
    expect(orderFailure(i18n, fakeApiError(409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'reused' }]))).toEqual(['WAREHOUSE.ERROR.KEY_REUSED']);
  });

  it('lists the reasons of a 422, at most five, and counts the rest', () => {
    const details = Array.from({ length: 7 }, (_, i) => ({ field: `lines.${i}.productId`, issue: 'notAllowed' }));
    const found = orderFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', details));
    expect(found.length).toBe(6);
    expect(found[0]).toContain('WAREHOUSE.ERROR.PROBLEM_LINE');
    expect(found[5]).toContain('MORE_PROBLEMS');
  });

  it('names the product of a line whose price cannot be worked out, or that the supplier does not supply', () => {
    const names = ['Birra', 'Acqua', 'Vino'];
    const found = orderFailure(
      i18n,
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'lines.0.price', issue: 'taxMissing' },
        { field: 'lines.1.price', issue: 'priceMissing' },
        { field: 'lines.2.productId', issue: 'notAllowed' },
        { field: 'lines.2.productId', issue: 'incorrect' },
      ]),
      names,
    );
    expect(found).toEqual([
      'WAREHOUSE.REORDER.ERROR.TAX_MISSING{"name":"Birra"}',
      'WAREHOUSE.REORDER.ERROR.PRICE_MISSING{"name":"Acqua"}',
      'WAREHOUSE.REORDER.ERROR.NOT_SUPPLIED{"name":"Vino"}',
      'WAREHOUSE.REORDER.ERROR.PRODUCT_GONE{"name":"Vino"}',
    ]);
  });

  it('names a line by its position when it has no name or no sentence of its own, and a field by its name', () => {
    const found = orderFailure(
      i18n,
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'lines.4.price', issue: 'taxMissing' },
        { field: 'lines.0.quantity', issue: 'minimum' },
        { field: 'supplierId', issue: 'incorrect' },
      ]),
      ['Birra'],
    );
    expect(found[0]).toContain('WAREHOUSE.ERROR.PROBLEM_LINE{"position":5,"text":"WAREHOUSE.ERROR.TAX_MISSING"}');
    expect(found[1]).toContain('"position":1');
    expect(found[2]).toContain('"field":"supplierId"');
  });

  it('says how many more problems there are', () => {
    const details = Array.from({ length: 8 }, (_, i) => ({ field: `lines.${i}.price`, issue: 'priceMissing' }));
    const found = orderFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR', details), []);
    expect(found).toHaveLength(6);
    expect(found[5]).toBe('WAREHOUSE.REORDER.ERROR.MORE_PROBLEMS{"count":3}');
  });

  it('says to wait after a 429', () => {
    expect(orderFailure(i18n, fakeApiError(429, 'RATE_LIMITED', [], 45))[0]).toContain('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
  });

  it('uses the central text for the rest', () => {
    expect(orderFailure(i18n, fakeApiError(403, 'FORBIDDEN'))[0]).toContain('ERRORS');
    expect(orderFailure(i18n, fakeApiError(422, 'VALIDATION_ERROR'))[0]).toContain('ERRORS');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(orderFailure(i18n, new Error('x'))).toEqual(['ERRORS.GENERIC.MESSAGE']);
  });
});
