import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { fakeApiError } from '../../../testing/warehouse';
import { SubmitRun } from './movement-submit';

const i18n = { t: (key: string) => key } as unknown as I18nService;

describe('SubmitRun', () => {
  it('keeps the key for the same body, changes it with the body and after done', () => {
    const run = new SubmitRun(i18n);
    const first = run.keyFor({ a: 1 });
    expect(run.keyFor({ a: 1 })).toBe(first);
    expect(run.keyFor({ a: 2 })).not.toBe(first);
    const third = run.keyFor({ a: 2 });
    run.done();
    expect(run.keyFor({ a: 2 })).not.toBe(third);
  });

  it('begins by clearing the messages', () => {
    const run = new SubmitRun(i18n);
    run.failure.set('x');
    run.problems.set(['y']);
    run.begin();
    expect(run.failure()).toBeNull();
    expect(run.problems()).toEqual([]);
  });

  it('puts a 422 on the fields and what has no field in the problems', () => {
    const run = new SubmitRun(i18n);
    const tree = TestBed.runInInjectionContext(() => form(signal({ note: '' })));
    const errors = run.reject(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'note', issue: 'maxLength' }, { field: 'zzz', issue: 'required' }]), tree);
    expect(errors).toHaveLength(1);
    expect(run.problems()).toHaveLength(1);
    expect(run.failure()).toBeNull();
  });

  it('turns any other failure into the message', () => {
    const run = new SubmitRun(i18n);
    const tree = TestBed.runInInjectionContext(() => form(signal({ note: '' })));
    expect(run.reject(fakeApiError(503, 'SERVICE_UNAVAILABLE'), tree)).toBeUndefined();
    expect(run.failure()).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
    run.reject(fakeApiError(422, 'VALIDATION_ERROR'), tree);
    expect(run.failure()).not.toBeNull();
  });

  it('puts a 409 of the lots or serial numbers on the fields like a 422', () => {
    const run = new SubmitRun(i18n);
    const tree = TestBed.runInInjectionContext(() => form(signal({ lines: [{ tracked: '' }] })));
    const errors = run.reject(fakeApiError(409, 'CONFLICT', [{ field: 'lines.0.lots', issue: 'lotInsufficient' }, { field: 'lines', issue: 'serialQuantity' }]), tree);
    expect(errors).toHaveLength(1);
    expect(run.problems()).toHaveLength(1);
    expect(run.failure()).toBeNull();
  });

  it('keeps any other 409 as the message', () => {
    const run = new SubmitRun(i18n);
    const tree = TestBed.runInInjectionContext(() => form(signal({ note: '' })));
    expect(run.reject(fakeApiError(409, 'CONFLICT', [{ field: 'origin', issue: 'notManual' }]), tree)).toBeUndefined();
    expect(run.failure()).toBe('WAREHOUSE.ERROR.NOT_MANUAL');
  });
});
