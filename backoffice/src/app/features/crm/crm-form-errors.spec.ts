import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { SERVER_ERROR_KIND } from '../../shared/forms/form-errors';
import { crmFormProblems } from './crm-form-errors';

function setup(details: { field: string; issue: string }[]) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const i18n = TestBed.inject(I18nService);
  vi.spyOn(i18n, 't').mockImplementation((key) => `[${key}]`);
  const tree = TestBed.runInInjectionContext(() =>
    form(signal({ name: '', description: '', placeIds: [] as string[] })),
  );
  const error = new ApiError({ status: 422, code: 'VALIDATION_ERROR', message: 'm', details });
  return { tree, problems: crmFormProblems(i18n, error, tree) };
}

describe('crmFormProblems', () => {
  it('puts the first issue of a field on that field', () => {
    const { tree, problems } = setup([
      { field: 'name', issue: 'required' },
      { field: 'name', issue: 'maxLength' },
    ]);
    expect(problems.errors).toHaveLength(1);
    expect(problems.errors[0]).toMatchObject({
      kind: SERVER_ERROR_KIND,
      message: '[FORM.ISSUE.REQUIRED]',
    });
    expect(problems.errors[0].fieldTree).toBe(tree.name);
    expect(problems.filterIssues).toEqual({});
    expect(problems.unmatched).toBe(false);
  });

  it('maps the places of a rule to the one control of the places', () => {
    const { tree, problems } = setup([
      { field: 'rule.placeIds', issue: 'tooMany' },
      { field: 'rule.placeIds.3', issue: 'notAllowed' },
    ]);
    expect(problems.errors).toHaveLength(1);
    expect(problems.errors[0].fieldTree).toBe(tree.placeIds);
    expect(problems.unmatched).toBe(false);
  });

  it('puts the issues of the filter under the condition they name, the first one of each path', () => {
    const { problems } = setup([
      { field: 'rule.filter.groups[0].conditions[1].value', issue: 'required' },
      { field: 'rule.filter.groups[0].conditions[1].value', issue: 'incorrect' },
      { field: 'filter.groups[1].conditions[0].window', issue: 'notAllowed' },
      { field: 'filter.groups[1].conditions', issue: 'tooMany' },
    ]);
    expect(problems.errors).toEqual([]);
    expect(problems.filterIssues).toEqual({
      'groups[0].conditions[1].value': '[FORM.ISSUE.REQUIRED]',
      'groups[1].conditions[0].window': '[FORM.ISSUE.NOT_ALLOWED]',
      'groups[1].conditions': '[FORM.ISSUE.TOO_MANY]',
    });
    expect(problems.unmatched).toBe(false);
  });

  it('reports a problem of the filter that names no condition as unmatched', () => {
    const { problems } = setup([
      { field: 'rule.filter.groups', issue: 'tooMany' },
      { field: 'filter.match', issue: 'enum' },
    ]);
    expect(problems.unmatched).toBe(true);
    expect(problems.filterIssues).toEqual({});
    expect(problems.errors).toEqual([]);
  });

  it('reports a field the form does not have as unmatched', () => {
    const { problems } = setup([
      { field: 'color', issue: 'enum' },
      { field: 'name', issue: 'required' },
    ]);
    expect(problems.unmatched).toBe(true);
    expect(problems.errors).toHaveLength(1);
  });

  it('is unmatched when the error has no details', () => {
    const { problems } = setup([]);
    expect(problems).toEqual({ errors: [], filterIssues: {}, unmatched: true });
  });
});
