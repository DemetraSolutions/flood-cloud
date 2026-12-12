import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { boxError, boxState } from './home-box';

describe('home box', () => {
  it('fails, loads, is empty or is ready according to the resource', () => {
    TestBed.runInInjectionContext(() => {
      const error = signal<unknown>(undefined);
      const value = signal(false);
      const empty = signal(false);
      const state = boxState({ error, hasValue: value }, empty);
      expect(state()).toBe('loading');
      value.set(true);
      expect(state()).toBe('ready');
      empty.set(true);
      expect(state()).toBe('empty');
      error.set(new Error('x'));
      expect(state()).toBe('error');
    });
  });

  it('turns an API error into its message and request id, and anything else into the generic message', () => {
    const t = (key: string) => key;
    const error = signal<unknown>(
      new ApiError({ status: 503, code: 'SERVICE_UNAVAILABLE', message: 'x', requestId: 'req-1' }),
    );
    const text = boxError({ error }, { t });
    expect(text()).toEqual({ message: 'ERRORS.API.SERVICE_UNAVAILABLE', requestId: 'req-1' });
    error.set(new Error('boom'));
    expect(text()).toEqual({ message: 'ERRORS.GENERIC.MESSAGE', requestId: null });
  });
});
