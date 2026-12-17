import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { lotFailure } from './product-lots-errors';

const i18n = { t: (key: string) => key } as unknown as I18nService;
const failure = (
  code: ApiError['code'],
  details: { field: string; issue: string }[] = [],
  status = 409,
) => new ApiError({ status, code, message: code, details });

describe('lotFailure', () => {
  it('reports what is not an API error with the central message', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(lotFailure(i18n, new Error('x'))).toEqual({
      stale: false,
      message: 'ERRORS.GENERIC.MESSAGE',
      fields: {},
      summary: 'ERRORS.GENERIC.MESSAGE',
    });
  });

  it('asks to read again on a 412', () => {
    expect(lotFailure(i18n, failure('PRECONDITION_FAILED', [], 412))).toEqual({
      stale: true,
      message: 'PRODUCT_LOTS.ERROR.STALE',
      fields: {},
      summary: 'PRODUCT_LOTS.ERROR.STALE',
    });
  });

  it.each([
    ['lotCodeTaken', 'code', 'PRODUCT_LOTS.ERROR.CODE_TAKEN'],
    ['barcodeTaken', 'barcode', 'PRODUCT_LOTS.ERROR.BARCODE_TAKEN'],
  ] as const)('puts %s on the %s field', (issue, field, text) => {
    const result = lotFailure(i18n, failure('CONFLICT', [{ field: 'x', issue }]));
    expect(result.fields).toEqual({ [field]: text });
    expect(result.message).toBeNull();
    expect(result.summary).toBe(text);
  });

  it.each([
    ['barcodeGenerationFailed', 'PRODUCT_LOTS.ERROR.BARCODE_GENERATION_FAILED'],
    ['lotHasStock', 'PRODUCT_LOTS.ERROR.HAS_STOCK'],
    ['notLotTracked', 'PRODUCT_LOTS.ERROR.NOT_LOT_TRACKED'],
    ['lotLimitReached', 'PRODUCT_LOTS.ERROR.LIMIT_REACHED'],
    ['lotBarcodeTaken', 'PRODUCT_LOTS.ERROR.LOT_BARCODE_TAKEN'],
    ['trashed', 'PRODUCT_LOTS.ERROR.TRASHED'],
  ])('shows %s on the form', (issue, text) => {
    const result = lotFailure(i18n, failure('CONFLICT', [{ field: 'lot', issue }]));
    expect(result).toEqual({ stale: false, message: text, fields: {}, summary: text });
  });

  it('puts the issue of a field of the form on that field', () => {
    const result = lotFailure(
      i18n,
      failure('VALIDATION_ERROR', [
        { field: 'expiry', issue: 'required' },
        { field: 'supplierId', issue: 'incorrect' },
        { field: 'expiry', issue: 'format' },
      ], 422),
    );
    expect(result.fields).toEqual({
      expiry: 'PRODUCT_LOTS.ERROR.EXPIRY_REQUIRED',
      supplierId: 'FORM.ISSUE.INCORRECT',
    });
    expect(result.message).toBeNull();
  });

  it('shows an issue of an unknown field on the form, the first one only', () => {
    const result = lotFailure(
      i18n,
      failure('VALIDATION_ERROR', [
        { field: 'generateBarcode', issue: 'incorrect' },
        { field: 'other', issue: 'unknown' },
      ], 422),
    );
    expect(result.message).toBe('FORM.ISSUE.INCORRECT');
    expect(result.fields).toEqual({});
  });

  it('uses the central mapping when there are no details', () => {
    expect(lotFailure(i18n, failure('FORBIDDEN', [], 403))).toEqual({
      stale: false,
      message: 'ERRORS.API.FORBIDDEN',
      fields: {},
      summary: 'ERRORS.API.FORBIDDEN',
    });
  });
});
