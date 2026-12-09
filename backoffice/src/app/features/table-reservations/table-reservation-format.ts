import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { DASH } from '../table-states/table-state-format';
import {
  isKnownProvider,
  isKnownStatus,
  MANUAL_PROVIDER,
  ReservationTable,
  statusKey,
} from './table-reservation.types';

const MINUTES_IN_HOUR = 60;

/**
 * The label of a state: the known ones are translated, any other text is shown as the booking
 * service sent it, a missing one is said so.
 *
 * @param i18n Translation service.
 * @param status The state of the API.
 */
export function statusLabel(i18n: I18nService, status: string | null): string {
  if (status === null) {
    return i18n.t('TABLE_RESERVATIONS.STATUS_NONE');
  }
  return isKnownStatus(status) ? i18n.t(statusKey(status)) : status;
}

/**
 * The label of the source of a reservation: the known ones are translated, any other text is
 * shown as it is, a missing one is a dash.
 *
 * @param i18n Translation service.
 * @param provider The source of the API.
 */
export function providerLabel(i18n: I18nService, provider: string | null): string {
  if (provider === null) {
    return DASH;
  }
  return isKnownProvider(provider) ? i18n.t(`TABLE_RESERVATIONS.PROVIDER.${provider}`) : provider;
}

/**
 * The source as the list shows it: only when the reservation did not come from the point of sale.
 *
 * @param i18n Translation service.
 * @param provider The source of the API.
 */
export function listProviderLabel(i18n: I18nService, provider: string | null): string {
  return provider === null || provider === MANUAL_PROVIDER ? DASH : providerLabel(i18n, provider);
}

/**
 * The names of the tables of a reservation, comma separated; a dash when it has none.
 *
 * @param tables The tables of the reservation.
 */
export function tableNames(tables: readonly ReservationTable[]): string {
  const names = tables.flatMap((table) => (table.name === null ? [] : [table.name]));
  return names.length === 0 ? DASH : names.join(', ');
}

/**
 * How long a reservation lasts: "45 min", "2 h", "1 h 30 min".
 *
 * @param i18n Translation service.
 * @param minutes Minutes, `null` when unknown.
 */
export function formatDuration(i18n: I18nService, minutes: number | null): string {
  if (minutes === null) {
    return DASH;
  }
  const hours = Math.floor(minutes / MINUTES_IN_HOUR);
  const rest = Math.round(minutes % MINUTES_IN_HOUR);
  if (hours === 0) {
    return i18n.t('TABLE_RESERVATIONS.DURATION.MINUTES', { minutes: rest });
  }
  return rest === 0
    ? i18n.t('TABLE_RESERVATIONS.DURATION.HOURS', { hours })
    : i18n.t('TABLE_RESERVATIONS.DURATION.HOURS_MINUTES', { hours, minutes: rest });
}

/**
 * The message for a failed read: a read the server could not finish in time (`503`) asks to try
 * again or narrow the filters; the rest follows the central mapping (`403 FEATURE_DISABLED`, the
 * wait of a `429`…).
 *
 * @param i18n Translation service.
 * @param error The API error, `null` when the failure was not one.
 */
export function readErrorMessage(i18n: I18nService, error: ApiError | null): string {
  if (error === null) {
    return i18n.t('ERRORS.GENERIC.MESSAGE');
  }
  return error.code === 'SERVICE_UNAVAILABLE'
    ? i18n.t('TABLE_RESERVATIONS.TOO_SLOW')
    : failureMessage(i18n, error);
}
