import { FieldTree, ReadonlyFieldTree, ValidationError } from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { SERVER_ERROR_KIND } from '../../shared/forms/form-errors';
import { fieldAt } from '../users/users-errors';
import { filterPathOf } from './crm-condition-model';

/** What a `422` of a tag or a segment says, sorted by where it belongs. */
export interface CrmFormProblems {
  /** Errors for the fields of the form (the first issue of each). */
  readonly errors: ValidationError.WithFieldTree[];
  /** Messages for the conditions of the filter, by path (`groups[0].conditions[1].value`). */
  readonly filterIssues: Readonly<Record<string, string>>;
  /** `true` when some detail belongs to no field (a form-level message is shown). */
  readonly unmatched: boolean;
}

/** The form field a backend path stands for: the places of a rule are one control. */
function formPath(field: string): string {
  return field.replace(/^rule\.placeIds(\.\d+)?$/, 'placeIds');
}

/**
 * Sorts the `details` of a `422 VALIDATION_ERROR` of a tag or a segment: the ones about the
 * filter go under the condition they name, the others on the field of the form (the first issue
 * of each), and what has no place is reported as unmatched. A filter problem that names no
 * condition (a whole group, the caps) is unmatched too, so the form says it in words.
 *
 * @param i18n Translation service.
 * @param error The API error.
 * @param form The form (root field tree).
 */
export function crmFormProblems(
  i18n: I18nService,
  error: ApiError,
  form: FieldTree<unknown>,
): CrmFormProblems {
  const errors: ValidationError.WithFieldTree[] = [];
  const filterIssues: Record<string, string> = {};
  const seen = new Set<string>();
  let unmatched = error.details.length === 0;
  for (const { field, issue } of error.details) {
    const message = i18n.t(issueMessageKey(issue));
    const inFilter = filterPathOf(field);
    if (inFilter !== null) {
      if (/^groups\[\d+\]\.conditions\[\d+\]/.test(inFilter) || /^groups\[\d+\]\.conditions$/.test(inFilter)) {
        filterIssues[inFilter] ??= message;
      } else {
        unmatched = true;
      }
      continue;
    }
    const path = formPath(field);
    const found = fieldAt(form, path);
    if (found === undefined) {
      unmatched = true;
    } else if (!seen.has(path)) {
      seen.add(path);
      errors.push({
        kind: SERVER_ERROR_KIND,
        fieldTree: found as ReadonlyFieldTree<unknown>,
        message,
      });
    }
  }
  return { errors, filterIssues, unmatched };
}
