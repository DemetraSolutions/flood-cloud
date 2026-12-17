import { readFileSync } from 'node:fs';
import { ApiError } from '../../core/api/api-error';
import { ApiErrorCode } from '../../core/api/api.types';
import { issueMessageKey } from '../../core/api/field-issues';
import { flattenDictionary } from '../../core/i18n/dictionary';
import { I18nService } from '../../core/i18n/i18n.service';
import { FILE_ISSUES, passiveFailure } from './passive-errors';

const dictionary = flattenDictionary(JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')));
const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`) } as unknown as I18nService;

function apiError(status: number, code: ApiErrorCode, details: { field: string; issue: string }[] = []): ApiError {
  return new ApiError({ status, code, message: code, details });
}

describe('passiveFailure', () => {
  it('leaves the outcome unknown with no answer or a server error', () => {
    for (const error of [apiError(0, 'SERVICE_UNAVAILABLE'), apiError(500, 'INTERNAL_ERROR'), apiError(502, 'PROVIDER_ERROR')]) {
      expect(passiveFailure(i18n, error)).toEqual({ message: 'DOCUMENTS.PASSIVE.UNCERTAIN', fields: {}, lines: {}, stock: {}, uncertain: true });
    }
  });

  it.each([
    [403, 'FORBIDDEN', 'DOCUMENTS.PASSIVE.FORBIDDEN'],
    [409, 'CONFLICT', 'DOCUMENTS.PASSIVE.DUPLICATE'],
    [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
    [415, 'UNSUPPORTED_MEDIA_TYPE', 'DOCUMENTS.PASSIVE.FILE_FORMAT'],
    [404, 'NOT_FOUND', 'ERRORS.API.NOT_FOUND'],
    [429, 'RATE_LIMITED', 'ERRORS.API.RATE_LIMITED'],
  ] as const)('maps %i %s', (status, code, message) => {
    expect(passiveFailure(i18n, apiError(status, code))).toEqual({ message, fields: {}, lines: {}, stock: {}, uncertain: false });
  });

  it('uses the generic message for an error that is not the backend one', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(passiveFailure(i18n, new Error('boom')).message).toBe('ERRORS.GENERIC.MESSAGE');
    log.mockRestore();
  });

  describe('the lot and the serial numbers of the lines', () => {
    it('puts the refusal of the warehouse (409) on the lines it names', () => {
      const failure = passiveFailure(
        i18n,
        apiError(409, 'CONFLICT', [
          { field: 'data.lines.0.serials', issue: 'serialInStock' },
          { field: 'lines.0.serials', issue: 'serialNotInStock' },
          { field: 'lines.2.lots', issue: 'lotInsufficient' },
        ]),
      );
      expect(failure).toEqual({
        message: 'DOCUMENTS.LOTS.STOCK_REFUSED',
        fields: {},
        lines: {},
        stock: { 0: 'DOCUMENTS.EDITOR.ISSUE.SERIAL_IN_STOCK', 2: 'DOCUMENTS.EDITOR.ISSUE.LOT_INSUFFICIENT' },
        uncertain: false,
      });
    });

    it('keeps a duplicate invoice a duplicate when a detail is not about the stock', () => {
      expect(passiveFailure(i18n, apiError(409, 'CONFLICT', [{ field: 'invoice', issue: 'duplicate' }])).message).toBe('DOCUMENTS.PASSIVE.DUPLICATE');
    });

    it('puts the validation of the lines (422) next to the other fields, never as a refusal of the file', () => {
      const failure = passiveFailure(
        i18n,
        apiError(422, 'VALIDATION_ERROR', [
          { field: 'data.lines.1.lots', issue: 'lotRequired' },
          { field: 'lines.1.index', issue: 'incorrect' },
          { field: 'data.lines.3.newLot', issue: 'expiryRequired' },
        ]),
      );
      expect(failure.stock).toEqual({ 1: 'DOCUMENTS.EDITOR.ISSUE.LOT_REQUIRED', 3: 'DOCUMENTS.EDITOR.ISSUE.EXPIRY_REQUIRED' });
      expect(failure.message).toBe('DOCUMENTS.PASSIVE.FIX_FIELDS {"detail":""}');
    });
  });

  describe('422', () => {
    it('maps the issues of the place, the storage and the rule, with or without the prefix of the data', () => {
      const failure = passiveFailure(
        i18n,
        apiError(422, 'VALIDATION_ERROR', [
          { field: 'data.placeId', issue: 'required' },
          { field: 'placeId', issue: 'enum' },
          { field: 'storageId', issue: 'required' },
          { field: 'data.warehouseRuleId', issue: 'notAllowed' },
        ]),
      );
      expect(failure.fields).toEqual({
        placeId: issueMessageKey('required'),
        storageId: issueMessageKey('required'),
        warehouseRuleId: issueMessageKey('notAllowed'),
      });
      expect(failure.message).toBe('DOCUMENTS.PASSIVE.FIX_FIELDS {"detail":""}');
      expect(failure.uncertain).toBe(false);
    });

    it('maps the issue of each match by the index of the line, the first of a line wins', () => {
      const failure = passiveFailure(
        i18n,
        apiError(422, 'VALIDATION_ERROR', [
          { field: 'data.matches.2.productId', issue: 'notAllowed' },
          { field: 'matches.0.line', issue: 'required' },
          { field: 'matches.2.productId', issue: 'required' },
        ]),
      );
      expect(failure.lines).toEqual({ 0: issueMessageKey('required'), 2: issueMessageKey('notAllowed') });
      expect(failure.message).toContain('DOCUMENTS.PASSIVE.FIX_FIELDS');
    });

    it('explains each refusal of the file with its own text', () => {
      for (const entry of FILE_ISSUES) {
        const [field, issue] = entry.split('/');
        const failure = passiveFailure(i18n, apiError(422, 'VALIDATION_ERROR', [{ field, issue }]));
        expect(failure.message).toBe(`DOCUMENTS.PASSIVE.REFUSAL.${field.toUpperCase()}_${issue.toUpperCase()}`);
        expect(dictionary.get(failure.message)).toBeTruthy();
      }
    });

    it('shows the field and the code of any other refusal, and keeps the first one', () => {
      const failure = passiveFailure(
        i18n,
        apiError(422, 'VALIDATION_ERROR', [
          { field: 'data', issue: 'type' },
          { field: 'file', issue: 'unknown' },
          { field: 'placeId', issue: 'required' },
        ]),
      );
      expect(failure.message).toBe('DOCUMENTS.PASSIVE.REFUSED {"detail":"data: type"}');
      expect(failure.fields).toEqual({ placeId: issueMessageKey('required') });
    });

    it('gives a plain refusal when there is nothing to map', () => {
      expect(passiveFailure(i18n, apiError(422, 'VALIDATION_ERROR')).message).toBe('DOCUMENTS.PASSIVE.REFUSED {"detail":""}');
    });
  });

  it('has the texts of the matches of a proposal in the dictionary', () => {
    expect(['SUPPLIERCODE', 'BARCODE'].map((by) => `DOCUMENTS.PASSIVE.BY.${by}`).filter((key) => !dictionary.get(key))).toEqual([]);
  });
});
