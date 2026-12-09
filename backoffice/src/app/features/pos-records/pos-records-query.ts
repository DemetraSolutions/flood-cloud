import { FilterValues, isDay, Period } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';
import { periodOf as instantsOf } from '../sales/sale.types';
import { PosKind, POS_KINDS } from './pos-records.types';

/** Name of a filter of the pages, as a query parameter of the page and of the server. */
export type PosFilterName = 'companyId' | 'placeId' | 'from' | 'to' | 'userId' | 'closed' | 'open' | 'supplierId';

/** The filters of the page of the meal vouchers (the server answers `422` to any other). */
export const TICKET_FILTERS: readonly PosFilterName[] = ['companyId', 'placeId', 'from', 'to', 'supplierId'];

const SUPPLIER = /^[A-Za-z0-9._:-]{1,64}$/;
const BOOLEAN = (value: string): boolean => value === 'true' || value === 'false';

const VALID: Readonly<Record<PosFilterName, (value: string) => boolean>> = {
  companyId: (value) => OBJECT_ID.test(value),
  placeId: (value) => OBJECT_ID.test(value),
  userId: (value) => OBJECT_ID.test(value),
  from: isDay,
  to: isDay,
  closed: BOOLEAN,
  open: BOOLEAN,
  supplierId: (value) => SUPPLIER.test(value),
};

/**
 * The filters a list of a kind accepts, in the order the form shows them.
 *
 * @param kind The kind of list.
 */
export function posFiltersOf(kind: PosKind): readonly PosFilterName[] {
  return ['companyId', 'placeId', 'from', 'to', ...POS_KINDS[kind].extraFilters];
}

/**
 * The filters of the URL that the page accepts and that have a valid value; the others are
 * dropped, never sent (the server answers `422` to what it does not know).
 *
 * @param names The filters of the page.
 * @param raw The query parameters of the URL.
 */
export function validPosFilters(names: readonly PosFilterName[], raw: Readonly<Record<string, string | undefined>>): FilterValues {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = raw[name]?.trim();
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The query of a list, of the summary and of the CSV: the valid filters and the period as the
 * instants the server wants (the start of the first local day, included, and the start of the day
 * after the last one, excluded).
 *
 * @param filters The valid filters.
 * @param period The period (both ends set: the default is the last 30 days).
 * @returns The query, `null` while the period is not valid (nothing is asked).
 */
export function posRequest(filters: FilterValues, period: Period): FilterValues | null {
  if (period.problem !== null) {
    return null;
  }
  const query: Record<string, string> = { ...filters };
  const instants = instantsOf({ from: period.from as string, to: period.to as string }) as { from: string; to: string };
  query['from'] = instants.from;
  query['to'] = instants.to;
  return query;
}
