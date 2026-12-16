import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { EditorErrors } from '../groups/catalogs/catalog-errors';

/**
 * User message for a failed write on the integrators or their grants. A `403` is a wrong password
 * or a role that may not do it (the server answers the same, on purpose); a `409` without
 * details is a state that does not allow the operation (a revoked integrator or grant).
 * Everything else uses the central mapping.
 */
export function integratorFailureMessage(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN') {
      return i18n.t('INTEGRATORS.ERROR.FORBIDDEN');
    }
    if (error.code === 'CONFLICT' && error.details.length === 0) {
      return i18n.t('INTEGRATORS.ERROR.CONFLICT');
    }
  }
  return failureMessage(i18n, error);
}

/**
 * Splits the error of a save into what belongs to the fields of a form and a message for the form
 * itself. A `403` lands on the password field when the form has one. An issue on an element of a
 * list (`permissions.1`) lands on the field of the list.
 *
 * @param i18n Translation service.
 * @param error The error of the last save, if any.
 * @param known Names of the fields of the form (backend names).
 * @param specific Messages of particular issues, by `field.issue`, instead of the generic one.
 */
export function integratorEditorErrors(
  i18n: I18nService,
  error: ApiError | null,
  known: readonly string[],
  specific: Readonly<Record<string, string>> = {},
): EditorErrors {
  if (error === null) {
    return { fields: {}, form: null };
  }
  if (error.code === 'FORBIDDEN' && known.includes('password')) {
    return { fields: { password: i18n.t('INTEGRATORS.ERROR.FORBIDDEN') }, form: null };
  }
  const fields: Record<string, string> = {};
  let unmatched = error.details.length === 0;
  for (const { field, issue } of error.details) {
    const name = known.includes(field)
      ? field
      : known.find((candidate) => field.startsWith(`${candidate}.`));
    if (name === undefined) {
      unmatched = true;
    } else if (!Object.hasOwn(fields, name)) {
      const own = specific[`${name}.${issue}`];
      fields[name] = own === undefined ? i18n.t(issueMessageKey(issue)) : i18n.t(own);
    }
  }
  return { fields, form: unmatched ? integratorFailureMessage(i18n, error) : null };
}
