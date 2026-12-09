import { addDays, isDay } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';
import { isMovementOrigin, isMovementType } from './warehouse.types';

/** The filters of the list of movements as they are in the URL and in the request: text by name. */
export type MovementFilters = Readonly<Record<string, string>>;

/** Names of the filters of the list, in the URL and (with `from`/`to` as `dateFrom`/`dateTo`) in the request. */
export const MOVEMENT_FILTER_NAMES = [
  'from',
  'to',
  'type',
  'ruleId',
  'companyId',
  'placeId',
  'storageId',
  'supplierId',
  'productId',
  'origin',
  'inventoryId',
] as const;

/** Name of a filter of the list. */
export type MovementFilterName = (typeof MOVEMENT_FILTER_NAMES)[number];

/** The days the list shows when the user chose none: today and the 13 before it. */
export const DEFAULT_DAYS = 14;

const RULE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether a value of a filter is acceptable to the backend; the invalid ones of a URL are dropped. */
const VALID: Readonly<Record<MovementFilterName, (value: string) => boolean>> = {
  from: isDay,
  to: isDay,
  type: isMovementType,
  ruleId: (value) => RULE_ID.test(value),
  companyId: (value) => OBJECT_ID.test(value),
  placeId: (value) => OBJECT_ID.test(value),
  storageId: (value) => OBJECT_ID.test(value),
  supplierId: (value) => OBJECT_ID.test(value),
  productId: (value) => OBJECT_ID.test(value),
  origin: isMovementOrigin,
  inventoryId: (value) => OBJECT_ID.test(value),
};

/**
 * The filters of the URL that have a valid value (the others are dropped, never sent: the server answers `422`). A storage
 * is the pair (point of sale, storage), so a storage without its point of sale is dropped too.
 *
 * @param raw The query parameters of the URL.
 */
export function validMovementFilters(raw: Readonly<Record<string, string | undefined>>): MovementFilters {
  const result: Record<string, string> = {};
  for (const name of MOVEMENT_FILTER_NAMES) {
    const value = raw[name]?.trim();
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  if (result['placeId'] === undefined) {
    delete result['storageId'];
  }
  return result;
}

/** The days a list shows (the last one included) and what is wrong with them, if anything. */
export interface MovementPeriod {
  readonly from: string;
  readonly to: string;
  readonly problem: 'WAREHOUSE.PERIOD.ORDER' | null;
}

/**
 * The period of the list: the days chosen, the missing end defaulting to the last 14 days up to today. The movements of
 * an inventory (`inventoryId`) are all of them, whenever they were written: the period is then only what the user chose,
 * and a day not chosen is an empty text (no limit on that side).
 *
 * @param filters The valid filters.
 * @param today Today, a valid day.
 */
export function movementPeriod(filters: MovementFilters, today: string): MovementPeriod {
  if (filters['inventoryId'] !== undefined) {
    const chosenFrom = filters['from'] ?? '';
    const chosenTo = filters['to'] ?? '';
    return { from: chosenFrom, to: chosenTo, problem: chosenFrom !== '' && chosenTo !== '' && chosenTo < chosenFrom ? 'WAREHOUSE.PERIOD.ORDER' : null };
  }
  const to = filters['to'] ?? today;
  const from = filters['from'] ?? addDays(to, 1 - DEFAULT_DAYS);
  return { from, to, problem: to < from ? 'WAREHOUSE.PERIOD.ORDER' : null };
}

/**
 * The instant a calendar day starts in the time zone of the browser, as the ISO text the backend wants.
 *
 * @param day A valid day.
 */
export function dayStart(day: string): string {
  return new Date(`${day}T00:00:00`).toISOString();
}

/**
 * The query of the list: the filters, the period as instants (the last day made exclusive; a day that is an empty text is
 * left out) and nothing else.
 *
 * @param filters The valid filters.
 * @param period The period of {@link movementPeriod}.
 * @returns The query, `null` while the period is not valid (nothing is asked).
 */
export function movementRequest(filters: MovementFilters, period: MovementPeriod): Record<string, string> | null {
  if (period.problem !== null) {
    return null;
  }
  const query: Record<string, string> = { ...filters };
  delete query['from'];
  delete query['to'];
  if (period.from !== '') {
    query['dateFrom'] = dayStart(period.from);
  }
  if (period.to !== '') {
    query['dateTo'] = dayStart(addDays(period.to, 1));
  }
  return query;
}
