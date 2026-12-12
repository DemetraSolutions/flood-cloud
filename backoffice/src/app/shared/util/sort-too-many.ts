import { ApiError } from '../../core/api/api-error';

/**
 * Whether a list was refused because the filters select too many elements to sort them by a
 * computed field (`422` with the detail `sort` / `tooMany`): the user is asked to narrow the
 * filters or to sort by date.
 *
 * @param error The error of the read, if any.
 */
export function isSortTooMany(error: ApiError | null): boolean {
  return error?.status === 422 && error.details.some((d) => d.field === 'sort' && d.issue === 'tooMany');
}
