import { readFileSync } from 'node:fs';
import { ApiError } from '../../core/api/api-error';
import { ApiErrorCode } from '../../core/api/api.types';
import { flattenDictionary } from '../../core/i18n/dictionary';
import { I18nService } from '../../core/i18n/i18n.service';
import { actionFailure, CONFLICT_KEYS, conflictKey, downloadFailure, indicatorsOf, kindTitleKey } from './documents-labels';
import { DocumentFlags, kindOfType } from './documents.types';

const dictionary = flattenDictionary(JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')));
const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`) } as unknown as I18nService;

const NO_FLAGS: DocumentFlags = { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null };

function apiError(status: number, code: ApiErrorCode, details: { field: string; issue: string }[] = []): ApiError {
  return new ApiError({ status, code, message: code, details });
}

describe('documents labels', () => {
  describe('indicatorsOf', () => {
    it('gives nothing for the flags that do not apply', () => {
      expect(indicatorsOf(NO_FLAGS)).toEqual([]);
      expect(indicatorsOf({ ...NO_FLAGS, hasCreditNote: false, downloaded: false, movementCreated: false, queueError: false })).toEqual([]);
    });

    it('gives a word and a tone for each flag that is on', () => {
      expect(
        indicatorsOf({ hasCreditNote: true, invoiced: true, orderStatus: 4, downloaded: true, movementCreated: true, queueError: true }).map((item) => [item.key, item.tone, item.params]),
      ).toEqual([
        ['DOCUMENTS.INDICATOR.CREDIT_NOTE', 'warning', undefined],
        ['DOCUMENTS.INDICATOR.INVOICED', 'success', undefined],
        ['DOCUMENTS.INDICATOR.ORDER_STATUS', 'info', { status: 4 }],
        ['DOCUMENTS.INDICATOR.DOWNLOADED', 'info', undefined],
        ['DOCUMENTS.INDICATOR.MOVEMENT_CREATED', 'success', undefined],
        ['DOCUMENTS.INDICATOR.QUEUE_ERROR', 'danger', undefined],
      ]);
      expect(indicatorsOf({ ...NO_FLAGS, invoiced: false })).toEqual([{ key: 'DOCUMENTS.INDICATOR.NOT_INVOICED', tone: 'neutral' }]);
    });

    it('has every text in the dictionary', () => {
      const keys = ['CREDIT_NOTE', 'INVOICED', 'NOT_INVOICED', 'ORDER_STATUS', 'DOWNLOADED', 'MOVEMENT_CREATED', 'QUEUE_ERROR'].map((name) => `DOCUMENTS.INDICATOR.${name}`);
      expect(keys.filter((key) => !dictionary.get(key))).toEqual([]);
    });
  });

  it('names the title of a type', () => {
    expect(kindTitleKey(kindOfType('proforma')!)).toBe('DOCUMENTS.KIND.PROFORMA.TITLE');
  });

  describe('conflictKey', () => {
    it('names the first conflict the interface explains', () => {
      expect(conflictKey(apiError(409, 'CONFLICT', [{ field: 'x', issue: 'y' }, { field: 'status', issue: 'invoiced' }]))).toBe('DOCUMENTS.CONFLICT.STATUS_INVOICED');
      expect(conflictKey(apiError(409, 'CONFLICT', [{ field: 'sendStatus', issue: 'notResendable' }]))).toBe('DOCUMENTS.CONFLICT.SENDSTATUS_NOTRESENDABLE');
    });

    it('falls back to the generic text', () => {
      expect(conflictKey(apiError(409, 'CONFLICT'))).toBe('DOCUMENTS.ACTION.CONFLICT');
      expect(conflictKey(apiError(409, 'CONFLICT', [{ field: 'other', issue: 'thing' }]))).toBe('DOCUMENTS.ACTION.CONFLICT');
    });

    it('has a text in the dictionary for every conflict it knows', () => {
      const keys = [...CONFLICT_KEYS].map((entry) => {
        const [field, issue] = entry.split('/');
        return conflictKey(apiError(409, 'CONFLICT', [{ field, issue }]));
      });
      expect(keys.every((key) => key.startsWith('DOCUMENTS.CONFLICT.'))).toBe(true);
      expect(keys.filter((key) => !dictionary.get(key))).toEqual([]);
      expect(dictionary.get('DOCUMENTS.ACTION.CONFLICT')).toBeTruthy();
    });
  });

  describe('actionFailure', () => {
    it('leaves the outcome unknown with no answer or a server error', () => {
      expect(actionFailure(i18n, apiError(0, 'SERVICE_UNAVAILABLE'))).toEqual({ message: 'DOCUMENTS.ACTION.UNCERTAIN', reread: true });
      expect(actionFailure(i18n, apiError(500, 'INTERNAL_ERROR'))).toEqual({ message: 'DOCUMENTS.ACTION.UNCERTAIN', reread: true });
      expect(actionFailure(i18n, apiError(503, 'SERVICE_UNAVAILABLE')).reread).toBe(true);
    });

    it('asks to read the document again after a 412', () => {
      expect(actionFailure(i18n, apiError(412, 'PRECONDITION_FAILED'))).toEqual({ message: 'DOCUMENTS.ACTION.STALE', reread: true });
    });

    it('explains a 409 and asks to read the document again', () => {
      expect(actionFailure(i18n, apiError(409, 'CONFLICT', [{ field: 'queue', issue: 'inFlight' }]))).toEqual({ message: 'DOCUMENTS.CONFLICT.QUEUE_INFLIGHT', reread: true });
      expect(actionFailure(i18n, apiError(409, 'CONFLICT')).message).toBe('DOCUMENTS.ACTION.CONFLICT');
    });

    it('uses the central message for the others, without reading again', () => {
      expect(actionFailure(i18n, apiError(404, 'NOT_FOUND'))).toEqual({ message: 'ERRORS.API.NOT_FOUND', reread: false });
      expect(actionFailure(i18n, apiError(403, 'FORBIDDEN'))).toEqual({ message: 'ERRORS.API.FORBIDDEN', reread: false });
    });

    it('uses the generic message for an error that is not the backend one', () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(actionFailure(i18n, new Error('boom'))).toEqual({ message: 'ERRORS.GENERIC.MESSAGE', reread: false });
      expect(log).toHaveBeenCalledOnce();
      log.mockRestore();
    });
  });

  describe('downloadFailure', () => {
    it.each([
      [404, 'NOT_FOUND', 'DOCUMENTS.DOWNLOAD.NOT_FOUND'],
      [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.DOWNLOAD.TOO_LARGE'],
      [422, 'VALIDATION_ERROR', 'DOCUMENTS.DOWNLOAD.NOT_BUILDABLE'],
      [429, 'RATE_LIMITED', 'DOCUMENTS.DOWNLOAD.TOO_MANY'],
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN'],
      [500, 'INTERNAL_ERROR', 'ERRORS.API.INTERNAL_ERROR'],
    ] as const)('maps the status %i', (status, code, key) => {
      expect(downloadFailure(i18n, apiError(status, code))).toBe(key);
    });

    it('has the texts of the downloads in the dictionary', () => {
      const keys = ['NOT_FOUND', 'TOO_LARGE', 'NOT_BUILDABLE', 'TOO_MANY'].map((name) => `DOCUMENTS.DOWNLOAD.${name}`);
      expect(keys.filter((key) => !dictionary.get(key))).toEqual([]);
    });

    it('uses the generic message for an error that is not the backend one', () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(downloadFailure(i18n, new Error('boom'))).toBe('ERRORS.GENERIC.MESSAGE');
      log.mockRestore();
    });
  });
});
