import { FilterValues, isDay, Period } from '../../documents/documents-query';
import { OBJECT_ID } from '../../documents/documents.types';
import { periodOf as instantsOf } from '../sale.types';

/** The two lists of the Documents menu that read the sales: the receipts and the charges to a hotel room. */
export type ReceiptKind = 'receipt' | 'charge';

/** Route segment and menu id of each list. */
export const RECEIPT_KINDS: Readonly<Record<ReceiptKind, { readonly slug: string; readonly menuId: string; readonly titleKey: string }>> = {
  receipt: { slug: 'receipts', menuId: 'documents-receipts', titleKey: 'SALES.RECEIPTS.RECEIPT.TITLE' },
  charge: { slug: 'charges', menuId: 'documents-charges', titleKey: 'SALES.RECEIPTS.CHARGE.TITLE' },
};

/** The ways of payment the filter offers (`payment`): what was paid with them is more than zero. */
export const RECEIPT_PAYMENTS = ['cash', 'electronic', 'cheque', 'tickets', 'prepaid'] as const;

/** Every filter of the lists, by the name of the query parameter of the page and of the server. */
export const RECEIPT_FILTER_NAMES = [
  'companyId',
  'placeId',
  'from',
  'to',
  'userId',
  'payment',
  'reportNumber',
  'receiptNumber',
  'totalMin',
  'totalMax',
  'table',
  'room',
  'invoiced',
  'invoiceable',
] as const;

/** Name of a filter. */
export type ReceiptFilterName = (typeof RECEIPT_FILTER_NAMES)[number];

/** What is wrong with the filters of a list, as a dictionary key. */
export type ReceiptProblem = 'DOCUMENTS.PERIOD.ORDER' | 'DOCUMENTS.PERIOD.TOO_LONG' | 'SALES.RECEIPTS.AMOUNT_ORDER';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const NUMBER = /^\d{1,9}$/;

/**
 * The filters a list accepts: the charges only have `room` (the server answers `422` to it for the others).
 *
 * @param kind The list.
 */
export function receiptFiltersOf(kind: ReceiptKind): readonly ReceiptFilterName[] {
  return RECEIPT_FILTER_NAMES.filter((name) => name !== 'room' || kind === 'charge');
}

const VALID: Readonly<Record<ReceiptFilterName, (value: string) => boolean>> = {
  companyId: (value) => OBJECT_ID.test(value),
  placeId: (value) => OBJECT_ID.test(value),
  userId: (value) => OBJECT_ID.test(value),
  from: isDay,
  to: isDay,
  payment: (value) => (RECEIPT_PAYMENTS as readonly string[]).includes(value),
  reportNumber: (value) => NUMBER.test(value),
  receiptNumber: (value) => NUMBER.test(value),
  totalMin: (value) => AMOUNT.test(value),
  totalMax: (value) => AMOUNT.test(value),
  table: (value) => value.length >= 1 && value.length <= 100,
  room: (value) => value.length >= 1 && value.length <= 100,
  invoiced: (value) => value === 'true',
  invoiceable: (value) => value === 'true',
};

/**
 * The filters of the URL that the list accepts and that have a valid value; the others are
 * dropped, never sent.
 *
 * @param kind The list.
 * @param raw The query parameters of the URL.
 */
export function validReceiptFilters(kind: ReceiptKind, raw: Readonly<Record<string, string | undefined>>): FilterValues {
  const result: Record<string, string> = {};
  for (const name of receiptFiltersOf(kind)) {
    const value = raw[name]?.trim();
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The problem with the amounts: the largest is below the smallest (the server would answer `422`).
 *
 * @param filters The valid filters.
 */
export function amountProblem(filters: FilterValues): ReceiptProblem | null {
  const min = filters['totalMin'];
  const max = filters['totalMax'];
  return min !== undefined && max !== undefined && Number(max) < Number(min) ? 'SALES.RECEIPTS.AMOUNT_ORDER' : null;
}

/**
 * The query of the list and of the CSV: the kind of sale, the valid filters and the period as the
 * instants the server wants (the start of the first local day, included, and the start of the day
 * after the last one, excluded).
 *
 * @param kind The list.
 * @param filters The valid filters.
 * @param period The period (both ends set: the default is the last 30 days).
 * @returns The query, `null` while the period or the amounts are not valid (nothing is asked).
 */
export function receiptRequest(kind: ReceiptKind, filters: FilterValues, period: Period): FilterValues | null {
  if (period.problem !== null || amountProblem(filters) !== null) {
    return null;
  }
  const query: Record<string, string> = { ...filters, receiptType: kind };
  delete query['from'];
  delete query['to'];
  // Without a customer the period always has both ends (30 days by default), so there are instants.
  const instants = instantsOf({ from: period.from as string, to: period.to as string }) as { from: string; to: string };
  query['from'] = instants.from;
  query['to'] = instants.to;
  return query;
}
