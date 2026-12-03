import { OTHERS, StatsResult, StatsRow } from '../stats.types';
import { hourSpan } from './heat-map';

/** Most stores drawn: the ones that sold the most in the period. */
export const MAX_PLACES = 12;

/** What a store sold in one hour. */
export interface HourSold {
  readonly hour: number;
  readonly revenue: number;
  readonly salesCount: number;
}

/** A store and what it sold in each hour of the span. */
export interface PlaceHours {
  /** Value of the dimension `place`. */
  readonly key: string;
  /** The row of the store of the query by `place` (its name is in it). */
  readonly row: StatsRow;
  /** What it sold in the whole period. */
  readonly revenue: number;
  /** One entry per hour of the span (0 where it sold nothing). */
  readonly hours: readonly HourSold[];
}

/** The stores by hour ready to draw: every chart on the same scale. */
export interface PlacesByHour {
  /** The stores that sold the most, the first one first. */
  readonly places: readonly PlaceHours[];
  /** The hours of every chart. */
  readonly hours: readonly number[];
  /** The largest amount sold in an hour by any of the stores: the top of every chart. */
  readonly max: number;
  /** Stores with sales that are not drawn. */
  readonly more: number;
  /** The rows by store and hour were cut at the limit: some stores may lack hours. */
  readonly truncated: boolean;
}

function numberOf(row: StatsRow, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The sold by hour of the {@link MAX_PLACES} stores that sold the most. The hours are the same for
 * all (from the hour after the longest stretch with no sales anywhere) and so is the scale, the
 * largest hour of any store, so the charts can be compared. With fewer than two stores there is
 * nothing to compare: `null`, as when there are no rows by hour.
 *
 * @param byPlace Answer of the query by `place` (measure `revenue`).
 * @param byHour Answer of the query by `place` and `hour` (measures `revenue` and `salesCount`).
 */
export function placesByHourOf(
  byPlace: StatsResult | undefined,
  byHour: StatsResult | undefined,
): PlacesByHour | null {
  const ranked = (byPlace?.rows ?? [])
    .filter((row) => row['place'] != null && row['place'] !== OTHERS)
    .map((row) => ({ row, revenue: numberOf(row, 'revenue') }))
    .sort((a, b) => b.revenue - a.revenue);
  if (ranked.length < 2) {
    return null;
  }
  const shown = ranked.slice(0, MAX_PLACES);
  const keys = new Set(shown.map(({ row }) => String(row['place'])));
  const sold = new Map<string, Map<number, HourSold>>();
  for (const row of byHour?.rows ?? []) {
    if (keys.has(String(row['place'])) && row['hour'] != null) {
      const hour = Number(row['hour']);
      const place = String(row['place']);
      sold.set(
        place,
        (sold.get(place) ?? new Map()).set(hour, {
          hour,
          revenue: numberOf(row, 'revenue'),
          salesCount: numberOf(row, 'salesCount'),
        }),
      );
    }
  }
  const hours = hourSpan([...sold.values()].flatMap((byHourOfPlace) => [...byHourOfPlace.keys()]));
  if (hours.length === 0) {
    return null;
  }
  const places = shown.map(({ row, revenue }): PlaceHours => {
    const key = String(row['place']);
    return {
      key,
      row,
      revenue,
      hours: hours.map((hour) => sold.get(key)?.get(hour) ?? { hour, revenue: 0, salesCount: 0 }),
    };
  });
  return {
    places,
    hours,
    max: Math.max(0, ...places.flatMap((place) => place.hours.map((one) => one.revenue))),
    more: ranked.length - shown.length,
    // With hours there is an answer by hour.
    truncated: byHour!.truncated === true,
  };
}
