import type { Document } from 'mongodb';
import type { ProgressListener } from '../semantic/execute.ts';
import { loadCategories } from '../semantic/reference.ts';
import type { ActiveCalendar } from '../semantic/slices.ts';
import { MIN_TOGETHER, PAIR_STAGES, PERIMETER_QUERY, byText, charge, forEachRow, itemStages, round4, saleStages, readSlices, withBudget } from './baskets.ts';
import { enumParams } from './params.ts';
import type { ComputeInput, ComputedView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The attach rate between the first-level categories: of the sales that hold a line of category A, how many hold a line of category B too. Read from the raw sales: every normal
 * sale is reduced to the DISTINCT set of the first-level categories of its product lines (a category repeated in a sale counts once; free-text lines and the amount no line could
 * take are not lines of a category; a line with no category stands for "no category"), and the database counts the single categories and the pairs.
 */

/** Most categories the result lists (the ones in the most sales). */
export const CATEGORIES_MAX = 30;

/** Most ordered pairs the result lists (the ones with the highest attach). */
export const ATTACH_PAIRS_MAX = 50;

/** One category of the result. */
export interface AttachCategory {
  /** The first-level category: its id and its name (`null` for the lines with no category, and for a category that is no longer in the catalog). */
  readonly key: { readonly rootCategory: string | null; readonly rootCategoryLabel: string | null };
  /** The sales that hold a line of the category, and their share of all the sales. */
  readonly sales: number;
  readonly share: number;
}

/** One ordered pair of categories that were sold together at least {@link MIN_TOGETHER} times. */
export interface AttachPair {
  /** The index of category A and of category B in `categories`. */
  readonly a: number;
  readonly b: number;
  /** The sales that hold both. */
  readonly together: number;
  /** The share of the sales with A that hold B as well. */
  readonly attach: number;
  /** `attach` over the share of B: above 1 they are sold together more than by chance. */
  readonly lift: number | null;
}

/** The result of the view `categoryAttach`. */
export interface CategoryAttachResult {
  /** The normal sales with at least one product line. */
  readonly sales: number;
  readonly categories: readonly AttachCategory[];
  /** `cells[i][j]`: the share of the sales with `categories[i]` that hold `categories[j]` too; `null` on the diagonal. */
  readonly cells: ReadonlyArray<ReadonlyArray<number | null>>;
  readonly pairs: readonly AttachPair[];
  readonly minTogether: typeof MIN_TOGETHER;
  /** More categories than {@link CATEGORIES_MAX} were sold (the ones listed are the ones in the most sales), or more pairs than {@link ATTACH_PAIRS_MAX} reach the minimum together. */
  readonly truncated: boolean;
}

/** A pair of categories read from the database (`a` before `b`) and the sales that hold both. */
export interface CountedPair {
  readonly a: string;
  readonly b: string;
  n: number;
}

/**
 * The aggregation of a slice: one output document with the number of sales, the sales of each category and the sales of each pair.
 *
 * @param slice The places of the slice.
 * @param um Whether the non-fiscal sales are read as well.
 * @returns The pipeline.
 */
export function attachPipeline(slice: readonly ActiveCalendar[], um: boolean): Document[] {
  return [
    ...saleStages(slice, um),
    ...itemStages('rootCategory'),
    { $project: { _id: 0, _items: 1 } },
    {
      $facet: {
        total: [{ $count: 'n' }],
        singles: [{ $unwind: '$_items' }, { $group: { _id: '$_items', n: { $sum: 1 } } }],
        pairs: [...PAIR_STAGES],
      },
    },
  ];
}

/**
 * Builds the result from the counts.
 *
 * @param total The normal sales with at least one product line.
 * @param singles The sales of each category (the empty text for the lines with no category).
 * @param pairs The sales of each pair of categories.
 * @param names The name of each category of the catalog.
 * @returns The result, `null` when there is no sale.
 */
export function categoryAttachOf(total: number, singles: ReadonlyMap<string, number>, pairs: Iterable<CountedPair>, names: ReadonlyMap<string, string>): CategoryAttachResult | null {
  if (total === 0) {
    return null;
  }
  // the order of the keys first (no category last), then the stable sort by sales: the categories in as many sales keep the order of their keys
  const rank = (key: string): string => (key === '' ? '￿' : key);
  const ranked = [...singles].sort(([a], [b]) => byText(rank(a), rank(b))).sort(([, a], [, b]) => b - a);
  const shown = ranked.slice(0, CATEGORIES_MAX);
  const index = new Map(shown.map(([key], position) => [key, position] as const));
  const together = shown.map(() => shown.map(() => 0));
  for (const pair of pairs) {
    const [a, b] = [index.get(pair.a), index.get(pair.b)];
    if (a !== undefined && b !== undefined) {
      (together[a] as number[])[b] = pair.n;
      (together[b] as number[])[a] = pair.n;
    }
  }
  const sales = (position: number): number => (shown[position] as [string, number])[1];
  const list: Array<{ readonly pair: AttachPair; readonly raw: number }> = [];
  for (const [a, row] of together.entries()) {
    for (const [b, count] of row.entries()) {
      if (a !== b && count >= MIN_TOGETHER) {
        const raw = count / sales(a);
        list.push({ pair: { a, b, together: count, attach: round4(raw), lift: round4((count * total) / (sales(a) * sales(b))) }, raw });
      }
    }
  }
  // the stable sorts, the least important first: the indexes, the sales together, then the attach
  list.sort((x, y) => x.pair.b - y.pair.b).sort((x, y) => x.pair.a - y.pair.a).sort((x, y) => y.pair.together - x.pair.together).sort((x, y) => y.raw - x.raw);
  return {
    sales: total,
    categories: shown.map(([key, count]) => ({ key: { rootCategory: key === '' ? null : key, rootCategoryLabel: names.get(key) ?? null }, sales: count, share: round4(count / total) })),
    cells: together.map((row, a) => row.map((count, b) => (a === b ? null : round4(count / sales(a))))),
    pairs: list.slice(0, ATTACH_PAIRS_MAX).map(({ pair }) => pair),
    minTogether: MIN_TOGETHER,
    truncated: ranked.length > CATEGORIES_MAX || list.length > ATTACH_PAIRS_MAX,
  };
}

/**
 * Reads the sales of the period and derives the attach rates of the categories.
 *
 * @param input The perimeter and the limits.
 * @param onProgress Told before the first slice and after every slice.
 * @returns The result, `null` when there is no sale with a product line.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` and `503 BUSY` as a plain query.
 */
export async function readCategoryAttach(input: ComputeInput, onProgress?: ProgressListener): Promise<CategoryAttachResult | null> {
  const options = { maxTimeMs: input.maxTimeMs, signal: input.signal };
  return withBudget(input, async (budget) => {
    let total = 0;
    const singles = new Map<string, number>();
    const pairs = new Map<string, CountedPair>();
    await readSlices(input, input.calendars, (slice) => attachPipeline(slice, input.um), async (rows) => {
      const facet = rows[0] as Document;
      total += ((facet['total'] as Document[])[0]?.['n'] ?? 0) as number;
      await forEachRow(facet['singles'] as Document[], async (row) => {
        const key = row['_id'] as string;
        if (!singles.has(key)) {
          await charge(budget, 1);
        }
        singles.set(key, (singles.get(key) ?? 0) + (row['n'] as number));
      });
      await forEachRow(facet['pairs'] as Document[], async (row) => {
        const { a, b } = row['_id'] as { a: string; b: string };
        const key = JSON.stringify([a, b]);
        const held = pairs.get(key);
        if (held === undefined) {
          await charge(budget, 1);
          pairs.set(key, { a, b, n: row['n'] as number });
        } else {
          held.n += row['n'] as number;
        }
      });
    }, onProgress);
    return categoryAttachOf(total, singles, pairs.values(), total === 0 ? new Map() : (await loadCategories(input.groupDb, input.lang, options)).names);
  });
}

/** The view `categoryAttach`: one period, how often the first-level categories are sold in the same sale. */
export const CATEGORY_ATTACH_VIEW: ComputedView = {
  id: 'categoryAttach',
  sides: 'one',
  reference: 'none',
  previous: false,
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [PERIMETER_QUERY],
  compute: readCategoryAttach,
  maxLines: CATEGORIES_MAX,
  guides: ['categories.categoryAttach'],
  ...VIEW_TEXTS.categoryAttach,
};
