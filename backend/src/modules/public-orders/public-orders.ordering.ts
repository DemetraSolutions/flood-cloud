import type { Document } from 'mongodb';
import { isRecord, recordsOf, textOf, valueAt } from '../groups/catalogs/kit.ts';
import { numberValue } from '../product-categories/categories.mapper.ts';
import { openingOf } from '../calendar/calendar.schedule.ts';
import { formatMinutes, isValidTimeZone, parseDay, wallOf } from '../calendar/calendar.time.ts';
import { DEFAULT_TIMEZONE } from '../../shared/legacy-write/defaults.ts';
import { exactCents } from './public-orders.pricing.ts';
import type { PublicOrderType } from './public-orders.states.ts';

/** The most rooms, tables of a room, costs of delivery and special days the description of the ordering of a place shows (what a document holds past them is not shown). */
export const ORDERING_LIMITS = Object.freeze({ rooms: 100, tables: 500, costs: 50, specialDays: 400 });

/** A service of the place (delivery or pickup): whether it is on, its price list and the minimum order. */
export interface ServiceRules {
  readonly enabled: boolean;
  readonly priceListId: string | null;
  readonly minimumCents: number | null;
}

/** A cost of delivery: up to a distance, the price tax included. */
export interface DeliveryCost {
  readonly upToKm: number;
  readonly grossCents: number;
}

/** A room of the place with the tables an order may name. */
export interface RoomRules {
  readonly id: string;
  readonly name: string | null;
  readonly priceListId: string | null;
  readonly tables: readonly { readonly id: string; readonly name: string | null }[];
}

/** What a place accepts, as the rules of the ordering read them from its settings. */
export interface PlaceOrdering {
  readonly timezone: string;
  readonly currency: string;
  readonly delivery: ServiceRules & { readonly costs: readonly DeliveryCost[] };
  readonly pickup: ServiceRules;
  readonly table: { readonly enabled: boolean; readonly rooms: readonly RoomRules[] };
  /** The place's price list and the ones its price lists section enables. */
  readonly priceListIds: readonly string[];
  /** The stored hours that limit the orders (`weekGeneric` and `daySpecial`), `null` when there is no limit. */
  readonly hours: Document | null;
}

/** The functions of the group the rules need. */
export interface OrderingFeatures {
  readonly delivery: boolean;
  readonly rooms: boolean;
}

/** An amount of the settings (decimal units) in cents; `null` when it is not a finite non-negative number. */
const centsOf = (raw: unknown): number | null => {
  const value = numberValue(raw);
  return value === null || value < 0 ? null : exactCents(value);
};

/** A text id of the settings: `null` for `''`, `null`, a missing value and anything that is not text. */
const idOf = (raw: unknown): string | null => {
  const text = textOf(raw);
  return text === null || text === '' ? null : text;
};

/** Whether a stored block of hours limits something: some weekday is active, or some special day exists. */
function hasHours(time: unknown): boolean {
  if (!isRecord(time)) {
    return false;
  }
  const week = time['weekGeneric'];
  const days: unknown[] = Array.isArray(week) ? week : isRecord(week) ? Object.values(week) : [];
  const specials = time['daySpecial'];
  return days.some((day) => isRecord(day) && day['active'] === true) || (isRecord(specials) && Object.keys(specials).length > 0);
}

/**
 * The rules of the ordering of a place, from its stored document, the group's functions and the currency of its company. It is the ONE reading of the settings: the description a reader gets and the checks of an order use the same result.
 *
 * - delivery is on with the function `delivery` and `deliveryTakeAway.status` and `deliveryTakeAway.delivery`; pickup with the function and `deliveryTakeAway.status`; the table with the function `rooms` and `selfOrdering.status`;
 * - the price list is the one of the service, or the one of the place (`listId`) when the service has none (`''` and `null` are none);
 * - the hours are `delivery.time` when it has an active or special day, else `openingTime` when it has, else there is no limit;
 * - the minimum is `delivery.minAmount[currency].value`.
 *
 * @param place The place read with the projection of the ordering.
 * @param features The functions of the group.
 * @param currency The currency of the company of the place.
 */
export function orderingOf(place: Document, features: OrderingFeatures, currency: string): PlaceOrdering {
  const own = idOf(place['listId']);
  const take = valueAt(place, 'deliveryTakeAway');
  const takeOn = features.delivery && isRecord(take) && take['status'] === true;
  const deliveryOn = takeOn && valueAt(place, 'deliveryTakeAway.delivery') === true;
  const minimum = centsOf(valueAt(place, `delivery.minAmount.${currency}.value`));
  const hours = [valueAt(place, 'delivery.time'), place['openingTime']].find(hasHours);
  const tableOn = features.rooms && valueAt(place, 'selfOrdering.status') === true;
  const costs = recordsOf(valueAt(place, 'deliveryTakeAway.shippingCosts')).slice(0, ORDERING_LIMITS.costs).flatMap((cost): DeliveryCost[] => {
    const upToKm = numberValue(cost['toKm']);
    const grossCents = centsOf(cost['taxed']);
    return upToKm === null || grossCents === null ? [] : [{ upToKm, grossCents }];
  });
  return {
    timezone: isValidTimeZone(place['timezone']) ? place['timezone'] : DEFAULT_TIMEZONE,
    currency,
    delivery: { enabled: deliveryOn, priceListId: idOf(valueAt(place, 'deliveryTakeAway.deliveryListId')) ?? own, minimumCents: minimum, costs },
    pickup: { enabled: takeOn, priceListId: idOf(valueAt(place, 'deliveryTakeAway.takeAwayListId')) ?? own, minimumCents: minimum },
    table: {
      enabled: tableOn,
      rooms: recordsOf(place['rooms']).slice(0, ORDERING_LIMITS.rooms).flatMap((room): RoomRules[] => {
        const id = idOf(room['id']);
        return id === null
          ? []
          : [{ id, name: textOf(room['name']), priceListId: idOf(room['listId']) ?? own, tables: recordsOf(room['tables']).slice(0, ORDERING_LIMITS.tables).flatMap((table) => (idOf(table['id']) === null ? [] : [{ id: idOf(table['id'])!, name: textOf(table['name']) }])) }];
      }),
    },
    priceListIds: [...new Set([...(own === null ? [] : [own]), ...recordsOf(valueAt(place, 'general.priceLists')).flatMap((list) => idOf(list['id']) ?? [])])],
    hours: hours === undefined ? null : (hours as Document),
  };
}

/**
 * The service an order of a type uses.
 *
 * @param ordering The rules of the place.
 * @param type The kind of order.
 */
export function serviceOf(ordering: PlaceOrdering, type: PublicOrderType): { readonly enabled: boolean; readonly priceListId: string | null } {
  return type === 'table' ? { enabled: ordering.table.enabled, priceListId: null } : ordering[type];
}

/**
 * Whether the hours of the place allow an instant: no hours at all means no limit; otherwise the wall time of the place at that instant must be inside an opening interval (the end is not included).
 *
 * @param ordering The rules of the place.
 * @param instantMs The instant to judge.
 */
export function isOpenAt(ordering: PlaceOrdering, instantMs: number): boolean {
  if (ordering.hours === null) {
    return true;
  }
  const wall = wallOf(ordering.timezone, instantMs);
  return openingOf(ordering.hours, wall.day).some((interval) => wall.minutes >= interval.start && wall.minutes < interval.end);
}

/** The intervals of a day as `{ start, end }` in `HH:mm` (the end of the day is `24:00`). */
const intervalsText = (intervals: readonly { readonly start: number; readonly end: number }[]): { start: string; end: string }[] =>
  intervals.map((interval) => ({ start: formatMinutes(interval.start), end: interval.end === 1440 ? '24:00' : formatMinutes(interval.end) }));

/** The hours of the description: the intervals of each weekday (`0` Sunday to `6`) and of each special day (by date, closed is an empty list). */
export interface HoursView {
  readonly week: Readonly<Record<string, readonly { start: string; end: string }[]>>;
  readonly special: Readonly<Record<string, readonly { start: string; end: string }[]>>;
}

/**
 * The hours that limit the orders as the description shows them, `null` when they never limit.
 *
 * @param ordering The rules of the place.
 */
export function hoursViewOf(ordering: PlaceOrdering): HoursView | null {
  const { hours } = ordering;
  if (hours === null) {
    return null;
  }
  // 2001-01-07 was a Sunday: the seven days from it are the weekdays 0 to 6, read without the special days.
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((weekday) => [String(weekday), intervalsText(openingOf({ weekGeneric: hours['weekGeneric'] }, { year: 2001, month: 1, day: 7 + weekday }))]));
  const specials = isRecord(hours['daySpecial']) ? Object.keys(hours['daySpecial']).sort().slice(0, ORDERING_LIMITS.specialDays) : [];
  const special = Object.fromEntries(
    specials.flatMap((key) => {
      const day = parseDay(key);
      return day === null ? [] : [[key, intervalsText(openingOf({ daySpecial: hours['daySpecial'] }, day))]];
    }),
  );
  return { week, special };
}
