import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { integratorEditorErrors, integratorFailureMessage } from './integrator-errors';

function error(
  code: ApiError['code'],
  details: { field: string; issue: string }[] = [],
  status = 422,
): ApiError {
  return new ApiError({ status, code, message: code, details });
}

let i18n: I18nService;

beforeEach(() => {
  i18n = TestBed.inject(I18nService);
  vi.spyOn(i18n, 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
});

afterEach(() => vi.restoreAllMocks());

describe('integratorFailureMessage', () => {
  it('explains a 403 as a wrong password or a role that may not', () => {
    expect(integratorFailureMessage(i18n, error('FORBIDDEN', [], 403))).toBe(
      'INTEGRATORS.ERROR.FORBIDDEN',
    );
  });

  it('explains a 409 without details as a state that does not allow it', () => {
    expect(integratorFailureMessage(i18n, error('CONFLICT', [], 409))).toBe(
      'INTEGRATORS.ERROR.CONFLICT',
    );
  });

  it('uses the central mapping for the rest', () => {
    expect(integratorFailureMessage(i18n, error('NOT_FOUND', [], 404))).toBe('ERRORS.API.NOT_FOUND');
    expect(
      integratorFailureMessage(i18n, error('CONFLICT', [{ field: 'name', issue: 'taken' }], 409)),
    ).toBe('ERRORS.API.CONFLICT');
  });

  it('answers generically to an error that is not from the API', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(integratorFailureMessage(i18n, new Error('boom'))).toBe('ERRORS.GENERIC.MESSAGE');
    expect(log).toHaveBeenCalled();
  });
});

describe('integratorEditorErrors', () => {
  const known = ['name', 'maxPermissions', 'password'];

  it('has nothing without an error', () => {
    expect(integratorEditorErrors(i18n, null, known)).toEqual({ fields: {}, form: null });
  });

  it('puts a 403 on the password when the form has one', () => {
    expect(integratorEditorErrors(i18n, error('FORBIDDEN', [], 403), known)).toEqual({
      fields: { password: 'INTEGRATORS.ERROR.FORBIDDEN' },
      form: null,
    });
  });

  it('shows a 403 for the whole form when the form has no password', () => {
    expect(integratorEditorErrors(i18n, error('FORBIDDEN', [], 403), ['name'])).toEqual({
      fields: {},
      form: 'INTEGRATORS.ERROR.FORBIDDEN',
    });
  });

  it('puts the details on their fields', () => {
    expect(
      integratorEditorErrors(
        i18n,
        error('VALIDATION_ERROR', [
          { field: 'name', issue: 'required' },
          { field: 'password', issue: 'required' },
        ]),
        known,
      ),
    ).toEqual({
      fields: { name: 'FORM.ISSUE.REQUIRED', password: 'FORM.ISSUE.REQUIRED' },
      form: null,
    });
  });

  it('puts the issue of an element of a list on the field of the list, once', () => {
    expect(
      integratorEditorErrors(
        i18n,
        error('VALIDATION_ERROR', [
          { field: 'maxPermissions.1', issue: 'notAllowed' },
          { field: 'maxPermissions.2', issue: 'required' },
        ]),
        known,
      ).fields,
    ).toEqual({ maxPermissions: 'FORM.ISSUE.NOT_ALLOWED' });
  });

  it('does not take a field that only starts like a known one', () => {
    expect(
      integratorEditorErrors(
        i18n,
        error('VALIDATION_ERROR', [{ field: 'namesake', issue: 'required' }]),
        known,
      ),
    ).toEqual({ fields: {}, form: 'ERRORS.API.VALIDATION_ERROR' });
  });

  it('uses the specific message of an issue instead of the generic one', () => {
    expect(
      integratorEditorErrors(
        i18n,
        error('CONFLICT', [{ field: 'name', issue: 'taken' }], 409),
        known,
        { 'name.taken': 'INTEGRATORS.FORM.NAME_TAKEN' },
      ),
    ).toEqual({ fields: { name: 'INTEGRATORS.FORM.NAME_TAKEN' }, form: null });
  });

  it('shows for the form what no field takes, next to what a field takes', () => {
    expect(
      integratorEditorErrors(
        i18n,
        error('VALIDATION_ERROR', [
          { field: 'name', issue: 'required' },
          { field: 'unknown', issue: 'required' },
        ]),
        known,
      ),
    ).toEqual({ fields: { name: 'FORM.ISSUE.REQUIRED' }, form: 'ERRORS.API.VALIDATION_ERROR' });
  });

  it('shows a message for the form when the error has no details', () => {
    expect(integratorEditorErrors(i18n, error('NOT_FOUND', [], 404), known)).toEqual({
      fields: {},
      form: 'ERRORS.API.NOT_FOUND',
    });
    expect(integratorEditorErrors(i18n, error('CONFLICT', [], 409), known).form).toBe(
      'INTEGRATORS.ERROR.CONFLICT',
    );
  });
});
