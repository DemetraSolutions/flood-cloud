import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { writeFailureMessage, conflictText, problemText } from './warehouse-errors';

/**
 * The message of a failed request of a reset: a `409` is explained (a reset or an inventory on the storage), a `422` says
 * the name typed is not the one of the storage (or what else was refused), an outcome that is not known (the network, a
 * `5xx`) says a retry is safe (the `Idempotency-Key` is kept), and any other failure uses the central texts (a `429` with
 * the wait).
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function resetFailure(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.status >= 500) {
      return i18n.t('WAREHOUSE.RESET.UNCERTAIN');
    }
    if (error.code === 'CONFLICT') {
      return conflictText(i18n, error);
    }
    if (error.code === 'VALIDATION_ERROR' && error.details.length > 0) {
      return error.details.some((detail) => detail.field === 'storageName')
        ? i18n.t('WAREHOUSE.RESET.NAME_MISMATCH')
        : error.details.map((detail) => problemText(i18n, detail)).join(' ');
    }
  }
  return writeFailureMessage(i18n, error);
}
