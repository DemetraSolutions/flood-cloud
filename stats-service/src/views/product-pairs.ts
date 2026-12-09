import { isProductFilterValue } from '../semantic/compile.ts';
import type { Document } from 'mongodb';
import type { ProgressListener } from '../semantic/execute.ts';
import { localizedText } from '../semantic/expressions.ts';
import { cleanLabel } from '../semantic/reference.ts';
import type { ActiveCalendar } from '../semantic/slices.ts';
import { MIN_TOGETHER, PAIR_STAGES, PERIMETER_QUERY, byText, charge, smaller, forEachRow, itemStages, round4, saleStages, splitProgress, readSlices, withBudget } from './baskets.ts';
import { enumParams } from './params.ts';
import type { ComputeInput, ComputedView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The products that are sold together: for every pair of products in the same sale, how many sales hold both (support), how likely one is given the other (confidence, in both
 * directions) and how much more often than by chance (lift). Read from the raw sales in two passes: the first counts the sales of every product (a product repeated in a sale counts
 * once; free-text lines and the amount no line could take are not products) and keeps the {@link PAIR_PRODUCTS} that are in the most sales; the second counts, in the database, the pairs
 * among those products only, so the pairs of the whole catalog are never made.
 */

/** How many products the pairs are made among: the ones in the most sales. */
export const PAIR_PRODUCTS = 200;

/** Most pairs the result lists. */
export const PAIRS_MAX = 100;

/** A product of a pair. */
export interface PairProduct {
  /** Its id (or `code:` and its code for a line with no id), its code and its name. */
  readonly product: string;
  readonly productCode: string | null;
  readonly productName: string | null;
  /** The sales it is in. */
  readonly sales: number;
}

/** One pair of products. */
export interface ProductPair {
  /** The product in more sales (the one with the smaller id when they are in as many). */
  readonly a: PairProduct;
  readonly b: PairProduct;
  /** The sales that hold both, over all the sales (support). */
  readonly together: number;
  readonly support: number;
  /** The share of the sales with A that hold B, and the share of the sales with B that hold A. */
  readonly confidenceAB: number;
  readonly confidenceBA: number;
  /** `support` over what two products sold independently would have: above 1 they are sold together more than by chance. */
  readonly lift: number;
}

/** The result of the view `productPairs`. */
export interface ProductPairsResult {
  /** The normal sales with at least one product line. */
  readonly sales: number;
  /** How many products the pairs are made among, at most {@link PAIR_PRODUCTS}. */
  readonly consideredProducts: number;
  readonly minTogether: typeof MIN_TOGETHER;
  /** The pairs sold together at least {@link MIN_TOGETHER} times, the ones in the most sales first, at most {@link PAIRS_MAX}. */
  readonly pairs: readonly ProductPair[];
  /** More pairs than the list holds. */
  readonly truncated: boolean;
}

/** What is held of a product while the first pass reads. */
export interface Counted {
  sales: number;
  code: string | null;
  name: string | null;
}

/** A pair of products read from the database (`a` before `b`) and the sales that hold both. */
export interface CountedProductPair {
  readonly a: string;
  readonly b: string;
  n: number;
}

/**
 * The aggregation of a slice of the first pass: one output document with the number of sales and the sales of each product, with its code and its name as the lines copied them.
 * A product repeated in a sale is counted once: only the first line of the product in the sale counts it.
 *
 * @param slice The places of the slice.
 * @param um Whether the non-fiscal sales are read as well.
 * @param lang Two-letter language of the names.
 * @returns The pipeline.
 */
export function countPipeline(slice: readonly ActiveCalendar[], um: boolean, lang: string): Document[] {
  return [
    ...saleStages(slice, um),
    ...itemStages('product'),
    { $project: { _id: 0, _keys: 1, '_lines.code': 1, '_lines.name': 1 } },
    {
      $facet: {
        total: [{ $count: 'n' }],
        singles: [
          { $unwind: { path: '$_lines', includeArrayIndex: '_li' } },
          { $addFields: { _k: { $arrayElemAt: ['$_keys', '$_li'] } } },
          { $match: { _k: { $ne: null } } },
          {
            $group: {
              _id: '$_k',
              n: { $sum: { $cond: [{ $eq: [{ $indexOfArray: ['$_keys', '$_k'] }, '$_li'] }, 1, 0] } },
              code: { $min: '$_lines.code' },
              name: { $min: localizedText('$_lines.name', lang) },
            },
          },
        ],
      },
    },
  ];
}

/**
 * The aggregation of a slice of the second pass: the pairs among the chosen products, counted by the database. A sale keeps only the chosen products among its items, and makes
 * pairs only when two are left.
 *
 * @param slice The places of the slice.
 * @param um Whether the non-fiscal sales are read as well.
 * @param chosen The ids of the products the pairs are made among.
 * @returns The pipeline; the rows are `{ _id: { a, b }, n }`.
 */
export function pairPipeline(slice: readonly ActiveCalendar[], um: boolean, chosen: readonly string[]): Document[] {
  return [
    ...saleStages(slice, um),
    ...itemStages('product'),
    { $addFields: { _items: { $filter: { input: '$_items', cond: { $in: ['$$this', { $literal: [...chosen] }] } } } } },
    { $match: { '_items.1': { $exists: true } } },
    { $project: { _id: 0, _items: 1 } },
    ...PAIR_STAGES,
  ];
}

/**
 * The products the pairs are made among: the ones in the most sales, at most {@link PAIR_PRODUCTS} (the smaller id first among the ones in as many). A key that is not a valid
 * product filter value (an id, or `code:` and a code of at most 200 characters with no NUL) never enters the second pipeline: that product is not considered.
 *
 * @param products The sales of every product.
 * @returns The ids, the most sold first.
 */
export function chosenProducts(products: ReadonlyMap<string, Counted>): string[] {
  return [...products]
    .filter(([key]) => isProductFilterValue(key))
    .sort(([a], [b]) => byText(a, b))
    .sort(([, a], [, b]) => b.sales - a.sales)
    .slice(0, PAIR_PRODUCTS)
    .map(([key]) => key);
}

/**
 * Builds the result from the counts.
 *
 * @param total The normal sales with at least one product line.
 * @param products The sales, code and name of every product.
 * @param chosen The ids of the products the pairs were made among.
 * @param pairs The sales of each pair among them.
 * @returns The result, `null` when there is no sale.
 */
export function productPairsOf(total: number, products: ReadonlyMap<string, Counted>, chosen: readonly string[], pairs: Iterable<CountedProductPair>): ProductPairsResult | null {
  if (total === 0) {
    return null;
  }
  const product = (key: string): PairProduct => {
    const held = products.get(key) as Counted;
    return { product: key, productCode: held.code === null ? null : cleanLabel(held.code), productName: held.name === null ? null : cleanLabel(held.name), sales: held.sales };
  };
  const list: Array<{ readonly pair: ProductPair; readonly lift: number }> = [];
  for (const { a: first, b: second, n } of pairs) {
    if (n >= MIN_TOGETHER) {
      const [a, b] = [product(first), product(second)].sort((x, y) => byText(x.product, y.product)).sort((x, y) => y.sales - x.sales) as [PairProduct, PairProduct];
      const lift = (n * total) / (a.sales * b.sales);
      list.push({ pair: { a, b, together: n, support: round4(n / total), confidenceAB: round4(n / a.sales), confidenceBA: round4(n / b.sales), lift: round4(lift) }, lift });
    }
  }
  // the stable sorts, the least important first: the ids, then the lift, then the sales together
  list
    .sort((x, y) => byText(x.pair.b.product, y.pair.b.product))
    .sort((x, y) => byText(x.pair.a.product, y.pair.a.product))
    .sort((x, y) => y.lift - x.lift)
    .sort((x, y) => y.pair.together - x.pair.together);
  return { sales: total, consideredProducts: chosen.length, minTogether: MIN_TOGETHER, pairs: list.slice(0, PAIRS_MAX).map(({ pair }) => pair), truncated: list.length > PAIRS_MAX };
}

/**
 * Reads the sales of the period twice and derives the pairs of products.
 *
 * @param input The perimeter and the limits.
 * @param onProgress Told before the first slice and after every slice of both passes.
 * @returns The result, `null` when there is no sale with a product line.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` and `503 BUSY` as a plain query.
 */
export async function readProductPairs(input: ComputeInput, onProgress?: ProgressListener): Promise<ProductPairsResult | null> {
  const progress = splitProgress(onProgress);
  return withBudget(input, async (budget) => {
    let total = 0;
    const products = new Map<string, Counted>();
    await readSlices(input, input.calendars, (slice) => countPipeline(slice, input.um, input.lang), async (rows) => {
      const facet = rows[0] as Document;
      total += ((facet['total'] as Document[])[0]?.['n'] ?? 0) as number;
      await forEachRow(facet['singles'] as Document[], async (row) => {
        const key = row['_id'] as string;
        const held = products.get(key);
        if (held === undefined) {
          await charge(budget, 3);
          products.set(key, { sales: row['n'] as number, code: smaller(null, row['code']), name: smaller(null, row['name']) });
        } else {
          held.sales += row['n'] as number;
          held.code = smaller(held.code, row['code']);
          held.name = smaller(held.name, row['name']);
        }
      });
    }, progress.first);
    const chosen = chosenProducts(products);
    const pairs = new Map<string, CountedProductPair>();
    // fewer than two products make no pair: the second pass would read for nothing
    await readSlices(input, chosen.length < 2 ? [] : input.calendars, (slice) => pairPipeline(slice, input.um, chosen), (rows) =>
      forEachRow(rows, async (row) => {
        const { a, b } = row['_id'] as { a: string; b: string };
        const key = JSON.stringify([a, b]);
        const held = pairs.get(key);
        if (held === undefined) {
          await charge(budget, 1);
          pairs.set(key, { a, b, n: row['n'] as number });
        } else {
          held.n += row['n'] as number;
        }
      }),
    progress.second);
    return productPairsOf(total, products, chosen, pairs.values());
  });
}

/** The view `productPairs`: one period, the pairs of products sold in the same sale, with support, confidence and lift. */
export const PRODUCT_PAIRS_VIEW: ComputedView = {
  id: 'productPairs',
  sides: 'one',
  reference: 'none',
  previous: false,
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [PERIMETER_QUERY],
  compute: readProductPairs,
  maxLines: PAIRS_MAX,
  guides: ['categories.productPairs'],
  ...VIEW_TEXTS.productPairs,
};
