import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { PROFILE_MAX_PLACES } from './constants.ts';
import { PLACE_FIELDS, pickFields, round2 } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { medianOf } from './margins.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The profile of the stores: for each one the number of sales, the average ticket and the items per sale, to compare them with each other and with the medians of
 * the stores. The sales and the sold are read at the level of the sale and the quantity at the level of the lines (the measures of different levels are never in the
 * same query), then joined by store.
 */

/** A store with its figures. */
export interface PlacePoint {
  /** The store: its id and label only. */
  readonly key: Readonly<Record<string, unknown>>;
  readonly salesCount: number;
  readonly revenue: number;
  /** The sold over the sales, `null` when the store has no sales. */
  readonly averageTicket: number | null;
  /** The quantity of the lines sold. */
  readonly quantity: number;
  /** The quantity over the number of sales, `null` when the store has no sales. */
  readonly itemsPerSale: number | null;
}

/** The medians of the stores, over the stores that have the figure. */
export interface PlaceMedians {
  readonly salesCount: number | null;
  readonly averageTicket: number | null;
  readonly itemsPerSale: number | null;
}

/** The figures of all the stores together. */
export interface PlaceTotals {
  readonly salesCount: number;
  readonly revenue: number;
  readonly averageTicket: number | null;
  readonly quantity: number;
  readonly itemsPerSale: number | null;
}

/** The result of the view `placesProfile`. */
export interface PlacesProfileResult {
  /** The stores, the one that sold the most first. */
  readonly points: readonly PlacePoint[];
  readonly medians: PlaceMedians;
  /** The totals of the answers of the queries (the stores beyond the limit included). */
  readonly totals: PlaceTotals;
  /** More stores than the limit existed: the points are the largest ones. */
  readonly truncated: boolean;
}

/** A number of a row, `null` when the row has none. */
function figure(row: ViewRow, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : null;
}

/** A ratio rounded to two decimals, `null` when the denominator is 0. */
function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : round2(numerator / denominator);
}

/** The median, to two decimals, of a figure over the points that have it (`null` when none has it). */
function medianOfFigure(points: readonly PlacePoint[], pick: (point: PlacePoint) => number | null): number | null {
  const median = medianOf(points.map(pick).filter((value): value is number => value !== null));
  return median === null ? null : round2(median);
}

/**
 * Joins the answers by store: the sales of each store of the query by sale with the quantity of the same store from the query by line (0 when it has none), at most
 * {@link PROFILE_MAX_PLACES} stores, the one that sold the most first. The medians are over the stores that have the figure (a store with no sales has no average ticket
 * and no items per sale); the totals are the ones of the queries.
 *
 * @param sales Answer of the query by `place` with `salesCount`, `revenue` and `averageTicket`.
 * @param lines Answer of the query by `place` with `quantity`.
 * @returns The profile, `null` when the stores have no sales.
 */
export function placesProfileOf(sales: QueryResult, lines: QueryResult): PlacesProfileResult | null {
  const quantities = new Map<string, number>();
  for (const row of lines.rows as readonly ViewRow[]) {
    if (typeof row['place'] === 'string' && row['place'] !== OTHERS) {
      quantities.set(row['place'], (quantities.get(row['place']) ?? 0) + (figure(row, 'quantity') ?? 0));
    }
  }
  const points = (sales.rows as readonly ViewRow[])
    .filter((row) => typeof row['place'] === 'string' && row['place'] !== OTHERS)
    .map((row): PlacePoint => {
      const salesCount = figure(row, 'salesCount') ?? 0;
      const quantity = quantities.get(row['place'] as string) ?? 0;
      return { key: pickFields(row, PLACE_FIELDS), salesCount, revenue: figure(row, 'revenue') ?? 0, averageTicket: figure(row, 'averageTicket'), quantity, itemsPerSale: ratio(quantity, salesCount) };
    })
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, PROFILE_MAX_PLACES);
  if (points.length === 0) {
    return null;
  }
  const totalSales = sales.totals['salesCount'] ?? 0;
  const totalRevenue = sales.totals['revenue'] ?? 0;
  const totalQuantity = lines.totals['quantity'] ?? 0;
  return {
    points,
    medians: {
      salesCount: medianOfFigure(points, (point) => point.salesCount),
      averageTicket: medianOfFigure(points, (point) => point.averageTicket),
      itemsPerSale: medianOfFigure(points, (point) => point.itemsPerSale),
    },
    totals: { salesCount: totalSales, revenue: totalRevenue, averageTicket: ratio(totalRevenue, totalSales), quantity: totalQuantity, itemsPerSale: ratio(totalQuantity, totalSales) },
    truncated: sales.truncated || lines.truncated,
  };
}

/** The view `placesProfile`: one period (or with a reference), the stores by sales, average ticket and items per sale; `tables` adds the queries of the table of the places. */
export const PLACES_PROFILE_VIEW: OnePeriodView = {
  id: 'placesProfile',
  sides: 'one',
  reference: 'optional',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: true,
  // with `tables` the query by store of the page (which has the three measures of the sale) is the one the points are read from: no store is read twice
  queries: (_params, tables) => [
    ...(tables
      ? [
          { id: 'places', measures: ['salesCount', 'averageTicket', 'revenue', 'refundCount', 'refundAmount', 'canceledCount', 'canceledAmount'], dimensions: ['place'] },
          { id: 'creditNotes', measures: ['creditNotesCount', 'creditNotesAmount'], dimensions: ['place'] },
        ]
      : [{ id: 'bySale', measures: ['salesCount', 'revenue', 'averageTicket'], dimensions: ['place'], sort: { measure: 'revenue', direction: 'desc' } }]),
    { id: 'byLine', measures: ['quantity'], dimensions: ['place'] },
  ],
  derive: (results) => placesProfileOf((results['places'] ?? results['bySale']) as QueryResult, results['byLine'] as QueryResult),
  // one point for each store
  maxLines: PROFILE_MAX_PLACES,
  guides: ['sales.placesScatter', 'sales.itemsPerSale', 'sales.places'],
  ...VIEW_TEXTS.placesProfile,
};
