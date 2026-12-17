import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { I18nService } from '../../core/i18n/i18n.service';
import { fakeApiError } from '../../../testing/warehouse';
import { cancelFailure, conflictText, createFailure, isTrackedConflict, issueText, problemText, rejection, writeFailureMessage } from './warehouse-errors';

const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key}${JSON.stringify(params)}`) } as unknown as I18nService;
const conflict = (field: string, issue: string) => fakeApiError(409, 'CONFLICT', [{ field, issue }]);

describe('conflictText', () => {
  it('explains the known conflicts', () => {
    expect(conflictText(i18n, conflict('origin', 'notManual'))).toBe('WAREHOUSE.ERROR.NOT_MANUAL');
    expect(conflictText(i18n, conflict('storageId', 'resetInProgress'))).toBe('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    expect(conflictText(i18n, conflict('Idempotency-Key', 'reused'))).toBe('WAREHOUSE.ERROR.KEY_REUSED');
  });

  it('uses the central text for any other, with or without details', () => {
    expect(conflictText(i18n, conflict('x', 'y'))).toContain('ERRORS');
    expect(conflictText(i18n, fakeApiError(409, 'CONFLICT'))).toContain('ERRORS');
  });
});

describe('writeFailureMessage', () => {
  it('says there were too many operations and how long to wait', () => {
    expect(writeFailureMessage(i18n, fakeApiError(429, 'RATE_LIMITED', [], 30))).toBe('WAREHOUSE.ERROR.RATE_LIMITED_WAIT{"wait":"ERRORS.WAIT.SECONDS{\\"count\\":30}"}');
    expect(writeFailureMessage(i18n, fakeApiError(429, 'RATE_LIMITED', [], 1))).toContain('RATE_LIMITED_WAIT');
    expect(writeFailureMessage(i18n, fakeApiError(429, 'RATE_LIMITED', [], 300))).toContain('ERRORS.WAIT.MINUTES');
  });

  it('asks to wait a moment when the server did not say how long', () => {
    expect(writeFailureMessage(i18n, fakeApiError(429, 'RATE_LIMITED'))).toBe('WAREHOUSE.ERROR.RATE_LIMITED');
  });

  it('uses the central text for any other failure', () => {
    expect(writeFailureMessage(i18n, fakeApiError(403, 'FORBIDDEN'))).toContain('ERRORS');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(writeFailureMessage(i18n, new Error('x'))).toBe('ERRORS.GENERIC.MESSAGE');
  });

  it('is what the writes say after a 429, without losing the chance to retry', () => {
    const limited = fakeApiError(429, 'RATE_LIMITED', [], 12);
    expect(createFailure(i18n, limited)).toContain('RATE_LIMITED_WAIT');
    expect(cancelFailure(i18n, limited)).toEqual({ message: expect.stringContaining('RATE_LIMITED_WAIT'), reread: false });
  });
});

describe('cancelFailure', () => {
  it('rereads after an uncertain outcome', () => {
    expect(cancelFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toEqual({ message: 'WAREHOUSE.ERROR.UNCERTAIN_CANCEL', reread: true });
    expect(cancelFailure(i18n, fakeApiError(500, 'INTERNAL_ERROR')).reread).toBe(true);
  });

  it('rereads after a 412 and a 409', () => {
    expect(cancelFailure(i18n, fakeApiError(412, 'PRECONDITION_FAILED'))).toEqual({ message: 'WAREHOUSE.ERROR.STALE', reread: true });
    expect(cancelFailure(i18n, conflict('canceled', 'already'))).toEqual({ message: 'WAREHOUSE.ERROR.ALREADY_CANCELED', reread: true });
  });

  it('does not reread for other failures', () => {
    expect(cancelFailure(i18n, fakeApiError(403, 'FORBIDDEN')).reread).toBe(false);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(cancelFailure(i18n, new Error('x'))).toEqual({ message: 'ERRORS.GENERIC.MESSAGE', reread: false });
  });
});

describe('createFailure', () => {
  it('says the outcome is uncertain on a network or server failure', () => {
    expect(createFailure(i18n, fakeApiError(0, 'NETWORK_ERROR'))).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
    expect(createFailure(i18n, fakeApiError(502, 'PROVIDER_ERROR'))).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
  });

  it('explains a conflict and falls back to the central text', () => {
    expect(createFailure(i18n, conflict('storageId', 'inventoryOpen'))).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
    expect(createFailure(i18n, fakeApiError(403, 'FORBIDDEN'))).toContain('ERRORS');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(createFailure(i18n, 'x')).toBe('ERRORS.GENERIC.MESSAGE');
  });
});

describe('issueText and problemText', () => {
  it('has its own text for invalidStock and the common ones otherwise', () => {
    expect(issueText(i18n, 'invalidStock')).toBe('WAREHOUSE.ERROR.INVALID_STOCK');
    expect(issueText(i18n, 'taxMissing')).toBe('WAREHOUSE.ERROR.TAX_MISSING');
    expect(issueText(i18n, 'priceMissing')).toBe('WAREHOUSE.ERROR.PRICE_MISSING');
    expect(issueText(i18n, 'required')).toBe('FORM.ISSUE.REQUIRED');
    expect(issueText(i18n, 'toString')).toBe('FORM.ISSUE.INVALID');
  });

  it('names a line by its position and another field by its name', () => {
    expect(problemText(i18n, { field: 'lines.2.productId', issue: 'incorrect' })).toBe('WAREHOUSE.ERROR.PROBLEM_LINE{"position":3,"text":"FORM.ISSUE.INCORRECT"}');
    expect(problemText(i18n, { field: 'lines.0', issue: 'required' })).toContain('"position":1');
    expect(problemText(i18n, { field: 'date', issue: 'format' })).toContain('"field":"date"');
  });
});

describe('rejection', () => {
  it('maps the details onto the fields, once per field, and the rest to problems', () => {
    const tree = TestBed.runInInjectionContext(() => form(signal({ date: '', lines: [{ quantity: '' }] })));
    const result = rejection(
      i18n,
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'date', issue: 'format' },
        { field: 'date', issue: 'required' },
        { field: 'lines.0.countedQuantity', issue: 'minimum' },
        { field: 'lines.5.productId', issue: 'incorrect' },
      ]),
      tree,
    );
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].message).toBe('FORM.ISSUE.FORMAT');
    expect(result.problems).toHaveLength(1);
  });
});

describe('tracked refusals', () => {
  it('explains a 409 of the lots or serial numbers with the line it names', () => {
    const error = fakeApiError(409, 'CONFLICT', [{ field: 'lines.1.lots', issue: 'lotInsufficient' }]);
    expect(conflictText(i18n, error)).toBe('WAREHOUSE.ERROR.PROBLEM_LINE{"position":2,"text":"WAREHOUSE.LOTS.ERROR.LOT_INSUFFICIENT"}');
    expect(createFailure(i18n, error)).toContain('PROBLEM_LINE');
  });

  it('recognizes a 409 that is only about lots or serial numbers', () => {
    expect(isTrackedConflict(fakeApiError(409, 'CONFLICT', [{ field: 'lines.0.serials', issue: 'serialInStock' }]))).toBe(true);
    expect(isTrackedConflict(fakeApiError(409, 'CONFLICT', [{ field: 'lines.0.serials', issue: 'serialInStock' }, { field: 'x', issue: 'other' }]))).toBe(false);
    expect(isTrackedConflict(fakeApiError(409, 'CONFLICT'))).toBe(false);
    expect(isTrackedConflict(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'lines.0.lots', issue: 'lotRequired' }]))).toBe(false);
  });

  it('has a text of its own for each tracked reason', () => {
    expect(issueText(i18n, 'serialNotInStock')).toBe('WAREHOUSE.LOTS.ERROR.SERIAL_NOT_IN_STOCK');
    expect(issueText(i18n, 'countMismatch')).toBe('WAREHOUSE.LOTS.ERROR.COUNT_MISMATCH');
  });

  it.each([
    ['lines.0.lots.1.quantity', 'lotInsufficient'],
    ['lines.0.newLot', 'lotCodeTaken'],
    ['lines.0.newLots.0.code', 'expiryRequired'],
    ['lines.0.serials', 'serialInStock'],
    ['lines.0.unassignedCounted', 'countMismatch'],
  ])('puts %s under the lots or serial numbers of the line', (field, issue) => {
    const tree = TestBed.runInInjectionContext(() => form(signal({ lines: [{ tracked: '' }] })));
    const result = rejection(i18n, fakeApiError(409, 'CONFLICT', [{ field, issue }]), tree);
    expect(result.errors).toHaveLength(1);
    expect(result.problems).toEqual([]);
  });

  it.each(['lots', 'newLot.code', 'serials'])('puts %s of a production under the tracked field', (field) => {
    const tree = TestBed.runInInjectionContext(() => form(signal({ tracked: '' })));
    const result = rejection(i18n, fakeApiError(422, 'VALIDATION_ERROR', [{ field, issue: 'lotRequired' }]), tree);
    expect(result.errors).toHaveLength(1);
  });

  it('puts a tracked reason about all the lines in the problems', () => {
    const tree = TestBed.runInInjectionContext(() => form(signal({ lines: [{ tracked: '' }] })));
    const result = rejection(i18n, fakeApiError(409, 'CONFLICT', [{ field: 'lines', issue: 'tooManyAllocations' }]), tree);
    expect(result.errors).toEqual([]);
    expect(result.problems).toHaveLength(1);
  });
});
