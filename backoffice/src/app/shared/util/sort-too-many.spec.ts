import { ApiError } from '../../core/api/api-error';
import { isSortTooMany } from './sort-too-many';

function error(status: number, details: { field: string; issue: string }[]): ApiError {
  return new ApiError({ status, code: 'VALIDATION_ERROR', message: 'x', details, requestId: null });
}

describe('isSortTooMany', () => {
  it('recognises the refusal of a computed sort over too many elements', () => {
    expect(isSortTooMany(error(422, [{ field: 'sort', issue: 'tooMany' }]))).toBe(true);
  });

  it('ignores other errors and no error', () => {
    expect(isSortTooMany(null)).toBe(false);
    expect(isSortTooMany(error(422, [{ field: 'sort', issue: 'invalid' }]))).toBe(false);
    expect(isSortTooMany(error(500, [{ field: 'sort', issue: 'tooMany' }]))).toBe(false);
  });
});
