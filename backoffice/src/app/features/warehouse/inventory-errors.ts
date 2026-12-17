import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TRACKED_ISSUES } from './tracking.types';
import { writeFailureMessage, conflictText, issueText, WriteFailure } from './warehouse-errors';

/** Whether the outcome of a request is not known: the network failed or the server did. */
function uncertain(error: ApiError): boolean {
  return error.status === 0 || error.status >= 500;
}

/**
 * The failure of a write on a session that is already open: the counts, the confirmation, the cancellation. After a
 * `412`, a `409` or an outcome that is not known the page reads the session again, so that a retry never carries an old
 * version; a `422` on `uncounted` says the choice differs from the one the first confirmation had.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function inventoryFailure(i18n: I18nService, error: unknown): WriteFailure {
  if (error instanceof ApiError) {
    if (uncertain(error)) {
      return { message: i18n.t('WAREHOUSE.INVENTORY.ERROR.UNCERTAIN'), reread: true };
    }
    if (error.code === 'PRECONDITION_FAILED') {
      return { message: i18n.t('WAREHOUSE.INVENTORY.ERROR.STALE'), reread: true };
    }
    if (error.code === 'CONFLICT') {
      const first = error.details[0];
      return { message: first?.field === 'state' ? i18n.t('WAREHOUSE.INVENTORY.ERROR.NOT_OPEN') : conflictText(i18n, error), reread: true };
    }
    if (error.code === 'VALIDATION_ERROR' && error.details.some((detail) => detail.field === 'uncounted' && detail.issue === 'differs')) {
      return { message: i18n.t('WAREHOUSE.INVENTORY.ERROR.DIFFERS'), reread: true };
    }
    // The lots and serial numbers of a count (D-42): the reason has a sentence of its own.
    const tracked = error.code === 'VALIDATION_ERROR' ? error.details.find((detail) => /^counts(\.|$)/.test(detail.field) && TRACKED_ISSUES.includes(detail.issue)) : undefined;
    if (tracked !== undefined) {
      return { message: issueText(i18n, tracked.issue), reread: false };
    }
    if (error.code === 'VALIDATION_ERROR' && error.details.some((detail) => /^counts\.\d+\.productId$/.test(detail.field))) {
      return { message: i18n.t('WAREHOUSE.INVENTORY.ERROR.COUNT_PRODUCT'), reread: true };
    }
  }
  return { message: writeFailureMessage(i18n, error), reread: false };
}

/**
 * The failure of the opening of a session, other than a `422` on a field. A retry carries the same `Idempotency-Key`, so
 * a session opened already is not opened twice.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function openFailure(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError) {
    if (uncertain(error)) {
      return i18n.t('WAREHOUSE.INVENTORY.ERROR.UNCERTAIN_OPEN');
    }
    if (error.code === 'CONFLICT') {
      return conflictText(i18n, error);
    }
  }
  return writeFailureMessage(i18n, error);
}

/**
 * The message for a setup of the warehouse that could not be read: a user with more points of sale than the setup lists
 * (`422 places/tooMany`) gets a sentence of its own (a partial list would hide points of sale), any other failure the
 * central text.
 *
 * @param i18n Translation service.
 * @param error The error of the read, `null` when it is not an `ApiError`.
 * @param key Dictionary key of the sentence for the points of sale that are too many.
 */
export function setupFailureMessage(i18n: I18nService, error: ApiError | null, key: string): string {
  if (error !== null && error.details.some((detail) => detail.field === 'places' && detail.issue === 'tooMany')) {
    return i18n.t(key);
  }
  return i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
}
