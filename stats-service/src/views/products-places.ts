import { OTHERS, isProductFilterValue } from '../semantic/compile.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { MATRIX_MAX_PLACES, TOP_PRODUCTS, UNALLOCATED_PRODUCT } from './constants.ts';
import { PLACE_FIELDS, PRODUCT_FIELDS, figureOf, pickFields, round2 } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView, ViewQuery } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The best-selling products by store: the matrix of the products that sold the most in the period against the stores. Two reads, both limited: the best
 * {@link TOP_PRODUCTS} products by line revenue, and the products by store (the cells), of which only the cells of those products are kept.
 */

/** One cell of the matrix: what a product sold in a store. */
export interface ProductPlaceCell {
  readonly revenue: number;
  readonly quantity: number;
  /** The part of the revenue of the product made in this store (1 being all of it), `null` when the revenue of the product is 0 or less. */
  readonly share: number | null;
}

/** A store of the columns of the matrix, with what the shown products sold in it. */
export interface ProductPlaceColumn {
  /** The store: its id and label only. */
  readonly key: Readonly<Record<string, unknown>>;
  readonly revenue: number;
  readonly quantity: number;
}

/** A product of the rows of the matrix. */
export interface ProductPlaceRow {
  /** The product: its id, label, name and code only (the label is the name when the row has one). */
  readonly key: Readonly<Record<string, unknown>>;
  /** What the product sold in the period, in every store. */
  readonly revenue: number;
  readonly quantity: number;
  /** One cell for each store of `places`, in the same order; `null` where the product did not sell in that store. */
  readonly cells: ReadonlyArray<ProductPlaceCell | null>;
}

/** The result of the view `productsByPlace`. */
export interface ProductsByPlaceResult {
  readonly measure: 'lineRevenue';
  readonly limit: typeof TOP_PRODUCTS;
  /** The stores, the one that sold the most of the shown products first (at most {@link MATRIX_MAX_PLACES}). */
  readonly places: readonly ProductPlaceColumn[];
  /** The products, the one that sold the most first. */
  readonly products: readonly ProductPlaceRow[];
  /** More stores than {@link MATRIX_MAX_PLACES} sold the shown products: the columns are the largest ones. */
  readonly truncatedPlaces: boolean;
}

/** The measures both reads carry. */
const MEASURES = ['lineRevenue', 'quantity'];

/**
 * The best-selling products of the period: the query of both views (the lines of free text are left out by the filter of the views). It reads one product more than
 * is shown, because the amount no line could take (the unallocated "product") may be among the best and is not a product.
 */
export function topProductsQuery(): ViewQuery {
  return { id: 'top', measures: MEASURES, dimensions: ['product'], limit: TOP_PRODUCTS + 1, sort: { measure: 'lineRevenue', direction: 'desc' } };
}

/**
 * The best-selling products of an answer by product: the rows with a real product (never the "others" row, the unallocated amount nor a key that is no value of the product filter: the next one takes its place), the ones that sold the most first, at most {@link TOP_PRODUCTS}.
 *
 * @param top Answer of the query by product, sorted by line revenue.
 * @returns The rows.
 */
export function topProductRows(top: QueryResult): readonly ViewRow[] {
  return (top.rows as readonly ViewRow[])
    .filter((row) => typeof row['product'] === 'string' && row['product'] !== OTHERS && row['product'] !== UNALLOCATED_PRODUCT && isProductFilterValue(row['product']))
    .sort((x, y) => (figureOf(y, 'lineRevenue') ?? 0) - (figureOf(x, 'lineRevenue') ?? 0))
    .slice(0, TOP_PRODUCTS);
}

/** A quantity rounded to three decimals (the most a line has), so the sums of the cells carry no float noise. */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The ids of the products shown, as the filter of a dependent read takes them. */
export function shownProducts(read: Readonly<Record<string, QueryResult>>): readonly string[] {
  return topProductRows(read['top'] as QueryResult).map((row) => row['product'] as string);
}

/**
 * The stores of the columns of the matrix: the ones that sold something of the shown products, the one that sold the most first, at most {@link MATRIX_MAX_PLACES}.
 *
 * @param totals Answer of the query by store, narrowed to the shown products, with `lineRevenue` and `quantity`.
 * @returns The rows of the stores kept, and whether more stores than the limit sold.
 */
export function placeColumns(totals: QueryResult): { readonly kept: readonly ViewRow[]; readonly truncated: boolean } {
  const sold = (totals.rows as readonly ViewRow[])
    .filter((row) => typeof row['place'] === 'string' && row['place'] !== OTHERS && ((figureOf(row, 'lineRevenue') ?? 0) !== 0 || (figureOf(row, 'quantity') ?? 0) !== 0))
    .sort((x, y) => (figureOf(y, 'lineRevenue') ?? 0) - (figureOf(x, 'lineRevenue') ?? 0));
  return { kept: sold.slice(0, MATRIX_MAX_PLACES), truncated: sold.length > MATRIX_MAX_PLACES };
}

/**
 * The matrix of the best-selling products by store. The products are the ones of the answer by product; the stores are the ones of {@link placeColumns}; the cells
 * are the rows of the answer by product and store of those stores (any other row is ignored), narrowed by the server to the shown products and stores, so none is
 * missing: a product has one cell for each store, `null` where it sold nothing there (no row, or a row with no revenue and no quantity).
 *
 * @param top Answer of the query by product, sorted by line revenue, with `lineRevenue` and `quantity`.
 * @param totals Answer of the query by store, narrowed to the shown products.
 * @param cells Answer of the query by product and store, narrowed to the shown products and to the stores of the columns.
 * @returns The matrix, `null` when no product sold.
 */
export function productsByPlaceOf(top: QueryResult, totals: QueryResult, cells: QueryResult): ProductsByPlaceResult | null {
  const shown = topProductRows(top);
  if (shown.length === 0) {
    return null;
  }
  const { kept, truncated } = placeColumns(totals);
  const ids = new Set(shown.map((row) => row['product'] as string));
  const places = new Set(kept.map((row) => row['place'] as string));
  const byCell = new Map<string, { revenue: number; quantity: number }>();
  for (const row of cells.rows as readonly ViewRow[]) {
    const { product, place } = row;
    if (typeof product !== 'string' || !ids.has(product) || typeof place !== 'string' || !places.has(place)) {
      continue;
    }
    const cell = byCell.get(`${product}\u0000${place}`) ?? { revenue: 0, quantity: 0 };
    byCell.set(`${product}\u0000${place}`, { revenue: cell.revenue + (figureOf(row, 'lineRevenue') ?? 0), quantity: cell.quantity + (figureOf(row, 'quantity') ?? 0) });
  }
  return {
    measure: 'lineRevenue',
    limit: TOP_PRODUCTS,
    places: kept.map((row): ProductPlaceColumn => ({ key: pickFields(row, PLACE_FIELDS), revenue: round2(figureOf(row, 'lineRevenue') ?? 0), quantity: round3(figureOf(row, 'quantity') ?? 0) })),
    products: shown.map((row): ProductPlaceRow => {
      const revenue = figureOf(row, 'lineRevenue') ?? 0;
      return {
        key: pickFields(row, PRODUCT_FIELDS),
        revenue,
        quantity: figureOf(row, 'quantity') ?? 0,
        cells: kept.map((place): ProductPlaceCell | null => {
          const cell = byCell.get(`${row['product'] as string}\u0000${place['place'] as string}`);
          return cell === undefined || (cell.revenue === 0 && cell.quantity === 0) ? null : { revenue: round2(cell.revenue), quantity: round3(cell.quantity), share: revenue > 0 ? cell.revenue / revenue : null };
        }),
      };
    }),
    truncatedPlaces: truncated,
  };
}

/** The view `productsByPlace`: one period, the best-selling products and what each sold in each store. */
export const PRODUCTS_BY_PLACE_VIEW: OnePeriodView = {
  id: 'productsByPlace',
  sides: 'one',
  reference: 'none',
  params: enumParams({}),
  filters: { fixed: { freeProduct: 'exclude' }, allowed: [] },
  tables: false,
  queries: () => [topProductsQuery()],
  // the stores that sold the shown products (every store: at most a thousand), then the cells of those products in the largest fifty of them: at most 20 by 50 rows, never cut
  followUps: [
    { products: shownProducts, queries: () => [{ id: 'placeTotals', measures: MEASURES, dimensions: ['place'], limit: MAX_PLACES, sort: { measure: 'lineRevenue', direction: 'desc' } }] },
    {
      products: shownProducts,
      places: (read) => placeColumns(read['placeTotals'] as QueryResult).kept.map((row) => row['place'] as string),
      queries: () => [{ id: 'cells', measures: MEASURES, dimensions: ['product', 'place'], limit: TOP_PRODUCTS * MATRIX_MAX_PLACES, sort: { measure: 'lineRevenue', direction: 'desc' } }],
    },
  ],
  derive: (results) => productsByPlaceOf(results['top'] as QueryResult, results['placeTotals'] as QueryResult, results['cells'] as QueryResult),
  // the cells of a product, one for each store of the columns
  maxLines: MATRIX_MAX_PLACES,
  guides: ['categories.productsByPlace'],
  ...VIEW_TEXTS.productsByPlace,
};
