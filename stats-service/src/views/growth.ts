import type { CompareResult, CompareRow } from '../compare/compare.merge.ts';
import { MAX_LIMIT } from '../semantic/compile.ts';
import { PRODUCT_FIELDS, pickFields } from './fields.ts';
import { enumParams } from './params.ts';
import type { ComparedView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The products that grew and declined the most against the reference period, ported literally from the backoffice (`categories/growth.ts`): the difference is
 * the exact one of the comparison, the sorts are the same stable sorts.
 */

/** Products listed on each side of the ranking. */
export const GROWTH_SIZE = 10;

/** The most products each side of the comparison reads. */
export const GROWTH_LIMIT = MAX_LIMIT;

/** A row of the ranking: the product (id, label, name and code only), its measures on the two sides and where it was found. */
export interface GrowthRow {
  readonly [field: string]: unknown;
  readonly values: CompareRow['values'];
  readonly presence: CompareRow['presence'];
  readonly others: false;
}

/** The result of the view `growth`. */
export interface GrowthResult {
  /** The ones that sold more, the largest rise (in currency) first. */
  readonly growth: readonly GrowthRow[];
  /** The ones that sold less, the largest fall first: also the ones that sold in the reference period and not now. */
  readonly decline: readonly GrowthRow[];
  /** Whether each side had more products than the query reads: the ranking only covers the first ones of that side. */
  readonly truncated: { readonly a: boolean; readonly b: boolean };
}

/**
 * The change of the sold of a row, in currency (the exact difference `B − A` of the comparison).
 *
 * @param row A row of the comparison.
 * @returns The difference, 0 for a row without the measure.
 */
export function diffOf(row: CompareRow): number {
  return row.values['lineRevenue']?.diff ?? 0;
}

/** The row as the answer gives it: only the fields of the product, the measures and the presence. */
function growthRow(row: CompareRow): GrowthRow {
  return { ...pickFields(row, PRODUCT_FIELDS), values: row.values, presence: row.presence, others: false };
}

/**
 * The ten products that rose the most and the ten that fell the most between the reference period (A) and the period (B), by the difference in currency of the
 * sold, for every product either side read (so a product that sold only in A is there). The "others" rows are not products and are left out, and so are the
 * products that did not change.
 *
 * @param compared The comparison of the query by product.
 * @returns The two rankings.
 */
export function growthOf(compared: CompareResult): GrowthResult {
  const rows = compared.rows.filter((row) => !row.others);
  return {
    growth: rows
      .filter((row) => diffOf(row) > 0)
      .sort((x, y) => diffOf(y) - diffOf(x))
      .slice(0, GROWTH_SIZE)
      .map(growthRow),
    decline: rows
      .filter((row) => diffOf(row) < 0)
      .sort((x, y) => diffOf(x) - diffOf(y))
      .slice(0, GROWTH_SIZE)
      .map(growthRow),
    truncated: { a: compared.truncated.a, b: compared.truncated.b },
  };
}

/** The id of the only query of the view. */
const QUERY = 'growth';

/** The view `growth`: the period against its reference (`reference`), one query by product. */
export const GROWTH_VIEW: ComparedView = {
  id: 'growth',
  sides: 'reference',
  params: enumParams({}),
  filters: { fixed: { freeProduct: 'exclude' }, allowed: [] },
  tables: false,
  queries: () => [{ id: QUERY, measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: GROWTH_LIMIT, sort: { measure: 'lineRevenue', direction: 'desc' } }],
  derive: (results) => growthOf(results[QUERY] as CompareResult),
  maxLines: GROWTH_SIZE,
  guides: ['categories.growth', 'categories.growthUp', 'categories.growthDown'],
  ...VIEW_TEXTS.growth,
};
