import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { HOURS_MAX_PLACES } from './constants.ts';
import { PLACE_FIELDS, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { hourOf, hourSpan } from './heat.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The sold by hour of each store, ported literally from the backoffice (`time-slots/place-hours.ts`): the same stores (the ones that sold the most), the same
 * hours for all of them and the same scale.
 */

/** What a store sold in one hour. */
export interface HourSold {
  readonly hour: number;
  readonly revenue: number;
  readonly salesCount: number;
}

/** A store and what it sold in each hour of the span. */
export interface PlaceHours {
  /** The store: its id and label only. */
  readonly key: Readonly<Record<string, unknown>>;
  /** What it sold in the whole period. */
  readonly revenue: number;
  /** One entry per hour of the span (0 where it sold nothing). */
  readonly hours: readonly HourSold[];
}

/** The result of the view `placeHours`. */
export interface PlaceHoursResult {
  /** The stores that sold the most, the first one first. */
  readonly places: readonly PlaceHours[];
  /** The hours of every chart. */
  readonly hours: readonly number[];
  /** The largest amount sold in an hour by any of the stores: the top of every chart. */
  readonly max: number;
  /** Stores with sales that are not listed. */
  readonly more: number;
  /** The rows by store and hour were cut at the limit: some stores may lack hours. */
  readonly truncated: boolean;
}

function numberOf(row: ViewRow, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The sold by hour of the {@link HOURS_MAX_PLACES} stores that sold the most. The hours are the same for all (from the hour after the longest stretch with no
 * sales anywhere) and so is the scale, the largest hour of any store, so the charts can be compared. With fewer than two stores there is nothing to compare:
 * `null`, as when there are no rows by hour.
 *
 * @param byPlace Answer of the query by `place` (measure `revenue`, the largest first).
 * @param byHour Answer of the query by `place` and `hour` (measures `revenue` and `salesCount`).
 * @returns The stores by hour, `null` when there is nothing to compare.
 */
export function placesByHourOf(byPlace: QueryResult, byHour: QueryResult): PlaceHoursResult | null {
  const ranked = (byPlace.rows as readonly ViewRow[])
    .filter((row) => row['place'] != null && row['place'] !== OTHERS)
    .map((row) => ({ row, revenue: numberOf(row, 'revenue') }))
    .sort((a, b) => b.revenue - a.revenue);
  if (ranked.length < 2) {
    return null;
  }
  const shown = ranked.slice(0, HOURS_MAX_PLACES);
  const keys = new Set(shown.map(({ row }) => String(row['place'])));
  const sold = new Map<string, Map<number, HourSold>>();
  for (const row of byHour.rows as readonly ViewRow[]) {
    const hour = hourOf(row);
    if (keys.has(String(row['place'])) && hour !== null) {
      const place = String(row['place']);
      sold.set(place, (sold.get(place) ?? new Map<number, HourSold>()).set(hour, { hour, revenue: numberOf(row, 'revenue'), salesCount: numberOf(row, 'salesCount') }));
    }
  }
  const hours = hourSpan([...sold.values()].flatMap((byHourOfPlace) => [...byHourOfPlace.keys()]));
  if (hours.length === 0) {
    return null;
  }
  const places = shown.map(({ row, revenue }): PlaceHours => {
    const key = String(row['place']);
    return { key: pickFields(row, PLACE_FIELDS), revenue, hours: hours.map((hour) => sold.get(key)?.get(hour) ?? { hour, revenue: 0, salesCount: 0 }) };
  });
  return {
    places,
    hours,
    max: Math.max(0, ...places.flatMap((place) => place.hours.map((one) => one.revenue))),
    more: ranked.length - shown.length,
    truncated: byHour.truncated,
  };
}

/** The view `placeHours`: one period (or with a reference), the stores by what they sold and each one hour by hour; `tables` adds the query of the table by hour. */
export const PLACE_HOURS_VIEW: OnePeriodView = {
  id: 'placeHours',
  sides: 'one',
  reference: 'optional',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: true,
  queries: (_params, tables) => [
    ...(tables ? [{ id: 'hours', measures: ['salesCount', 'averageTicket', 'revenue'], dimensions: ['hour'] }] : []),
    { id: 'byPlace', measures: ['revenue'], dimensions: ['place'], sort: { measure: 'revenue', direction: 'desc' } },
    { id: 'placeHours', measures: ['revenue', 'salesCount'], dimensions: ['place', 'hour'] },
  ],
  derive: (results) => placesByHourOf(results['byPlace'] as QueryResult, results['placeHours'] as QueryResult),
  // at most one chart of 24 hours for each of the stores listed: the hours are the longest list
  maxLines: 24,
  guides: ['timeSlots.byPlace', 'timeSlots.hours'],
  ...VIEW_TEXTS.placeHours,
};
