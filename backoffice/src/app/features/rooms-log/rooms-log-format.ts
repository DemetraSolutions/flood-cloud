import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import {
  DASH,
  formatAmount,
  formatCount,
  formatDateTime,
} from '../table-states/table-state-format';
import { isRoomsLogOperation, RoomsLogRow, RoomsLogTableRef } from './rooms-log.types';

/** Products of a movement named in the row before "+N altri". */
export const MOVED_PRODUCTS_SHOWN = 3;

/**
 * The room and table of a row: "Sala / Tavolo", and for a movement "Sala / Tavolo → Sala / Tavolo".
 *
 * @param row The row.
 */
export function locationText(row: RoomsLogRow): string {
  const table = (ref: Pick<RoomsLogTableRef, 'roomName' | 'name'> | null): string => {
    const parts = [ref?.roomName, ref?.name].filter(
      (part): part is string => typeof part === 'string' && part !== '',
    );
    return parts.length === 0 ? DASH : parts.join(' / ');
  };
  const from = row.move?.from ?? null;
  const to = row.move?.to ?? null;
  return from !== null || to !== null ? `${table(from)} → ${table(to)}` : table(row.table);
}

/** A value of the log that can be shown as text: a text, or a finite number. */
function plain(value: unknown): string | null {
  if (typeof value === 'string') {
    return value === '' ? null : value;
  }
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
}

/**
 * The details of a row, one text per fact: the product, the modified value, the discount, the
 * products moved, the reservation and the delivery. Everything is shown as plain text.
 *
 * @param i18n Translation service.
 * @param row The row.
 * @param currency ISO 4217 code of the currency of the group.
 * @returns The lines (none when the row has no detail).
 */
export function detailLines(i18n: I18nService, row: RoomsLogRow, currency: string): string[] {
  const lines: string[] = [];
  const { product, move, reservation, delivery } = row;
  if (product !== null) {
    const head = i18n.t('ROOMS_LOG.DETAIL.PRODUCT', {
      name: plain(product.name) ?? i18n.t('ROOMS_LOG.DETAIL.NO_PRODUCT_NAME'),
      quantity: formatCount(i18n, product.quantity),
      price: formatAmount(i18n, product.price, currency),
    });
    lines.push(
      typeof product.sent === 'boolean'
        ? `${head} · ${i18n.t(product.sent ? 'ROOMS_LOG.DETAIL.SENT' : 'ROOMS_LOG.DETAIL.NOT_SENT')}`
        : head,
    );
  }
  const modification = plain(row.modification);
  if (modification !== null) {
    lines.push(i18n.t('ROOMS_LOG.DETAIL.MODIFICATION', { value: modification }));
  }
  if (row.discountPercentage !== null || row.discountValue !== null) {
    lines.push(
      i18n.t('ROOMS_LOG.DETAIL.DISCOUNT', {
        percentage:
          row.discountPercentage === null ? DASH : `${formatCount(i18n, row.discountPercentage)}%`,
        value: formatAmount(i18n, row.discountValue, currency),
        total: formatAmount(i18n, row.totalWithoutDiscount, currency),
      }),
    );
  }
  const moved = move?.products ?? [];
  const extra = Math.max(
    0,
    (move?.productsCount ?? 0) - Math.min(moved.length, MOVED_PRODUCTS_SHOWN),
  );
  if (moved.length > 0 || extra > 0) {
    const names = moved.slice(0, MOVED_PRODUCTS_SHOWN).map((item) =>
      i18n.t('ROOMS_LOG.DETAIL.MOVED_PRODUCT', {
        name: plain(item.name) ?? i18n.t('ROOMS_LOG.DETAIL.NO_PRODUCT_NAME'),
        quantity: formatCount(i18n, item.quantity),
      }),
    );
    if (extra > 0) {
      names.push(i18n.t('ROOMS_LOG.DETAIL.MORE', { count: extra }));
    }
    lines.push(i18n.t('ROOMS_LOG.DETAIL.MOVED', { products: names.join(', ') }));
  }
  if (reservation !== null) {
    lines.push(
      i18n.t('ROOMS_LOG.DETAIL.RESERVATION', {
        date: formatDateTime(i18n, reservation.dateFrom, null).text,
        seats: formatCount(i18n, reservation.seats),
      }),
    );
  }
  if (delivery !== null) {
    lines.push(
      i18n.t('ROOMS_LOG.DETAIL.DELIVERY', {
        date: formatDateTime(i18n, delivery.date, null).text,
        order: plain(delivery.orderNumber) ?? DASH,
      }),
    );
  }
  return lines;
}

/**
 * The message for a failed read or export: a period the server refuses (`422`) and a search the
 * server could not finish in time (`503`) have their own text; the rest follows the central
 * mapping (the wait of a `429` included).
 *
 * @param i18n Translation service.
 * @param error The API error, `null` when the failure was not one.
 */
export function roomsLogErrorMessage(i18n: I18nService, error: ApiError | null): string {
  if (error === null) {
    return i18n.t('ERRORS.GENERIC.MESSAGE');
  }
  if (error.status === 413) {
    return i18n.t('ROOMS_LOG.TOO_MANY_ROWS');
  }
  if (error.status === 422) {
    return i18n.t('ROOMS_LOG.PERIOD.REFUSED');
  }
  return error.code === 'SERVICE_UNAVAILABLE'
    ? i18n.t('ROOMS_LOG.TOO_SLOW')
    : failureMessage(i18n, error);
}

/**
 * The label of an event: its name in Italian, the stored value as it is when the event is one
 * the backoffice does not know, and "Evento non indicato" when the row has none.
 *
 * @param i18n Translation service.
 * @param operation The event as stored.
 */
export function operationLabel(i18n: I18nService, operation: string | null): string {
  if (isRoomsLogOperation(operation)) {
    return i18n.t(`ROOMS_LOG.OPERATION.${operation}`);
  }
  return operation === null || operation === '' ? i18n.t('ROOMS_LOG.OPERATION.NONE') : operation;
}
