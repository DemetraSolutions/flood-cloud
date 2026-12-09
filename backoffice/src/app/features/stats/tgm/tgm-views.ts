import { StatsViewSpec } from '../stats-spec';
import { StatsRequestFilters } from '../stats.types';

/** The tabs of the tobaccos, games and monopoly page, in order. */
export const TGM_TABS = ['categories', 'products', 'wins', 'trend'] as const;

/** A tab of the tobaccos, games and monopoly page. */
export type TgmTab = (typeof TGM_TABS)[number];

/** The lines the page reads: the ones of the tobaccos, games and monopoly. */
export const TGM_FILTERS: StatsRequestFilters = { tgm: true };

const FIGURES = ['quantity', 'lineRevenue'] as const;

/** Margins need the cost of the products: see the note of the products of the categories page. */
const MARGINS = [
  'lineNet',
  'marginAverage',
  'lineNetWithAverageCost',
  'marginSimple',
  'lineNetWithSimpleCost',
] as const;

const CATEGORIES: StatsViewSpec = {
  title: 'STATS.TGM.REPORT_TITLE.CATEGORIES',
  queries: [
    { id: 'types', measures: [...FIGURES, ...MARGINS], dimensions: ['productType'] },
    { id: 'tree', measures: [...FIGURES], dimensions: ['category'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'types',
      title: 'STATS.SECTION.TGM_TYPES',
      guide: 'tgm.types',
      note: 'STATS.SECTION.TGM_NOTE',
      query: 'types',
      columns: [
        'productType',
        'quantity',
        'averagePrice',
        'lineRevenue',
        'lineNet',
        'marginAverage',
        'marginAveragePct',
        'marginSimple',
        'marginSimplePct',
      ],
      chart: { kind: 'bar', measure: 'lineRevenue' },
    },
    {
      kind: 'categoryTree',
      id: 'tree',
      title: 'STATS.SECTION.CATEGORY_TREE',
      guide: 'tgm.categories',
      note: 'STATS.SECTION.CATEGORY_TREE_NOTE',
      query: 'tree',
      onlyUsed: true,
    },
  ],
};

const PRODUCTS: StatsViewSpec = {
  title: 'STATS.TGM.REPORT_TITLE.PRODUCTS',
  queries: [
    {
      id: 'topQuantity',
      measures: ['quantity'],
      dimensions: ['product'],
      limit: 10,
      sort: { measure: 'quantity', direction: 'desc' },
    },
    {
      id: 'topRevenue',
      measures: ['lineRevenue'],
      dimensions: ['product'],
      limit: 10,
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
    // Not drawn: the categories that have sales, for the list of categories to choose from.
    { id: 'used', measures: ['quantity'], dimensions: ['category'] },
    {
      id: 'products',
      measures: [...FIGURES, ...MARGINS],
      dimensions: ['product'],
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'topQuantity',
      title: 'STATS.SECTION.PRODUCTS_BY_QUANTITY',
      guide: 'tgm.topQuantity',
      query: 'topQuantity',
      columns: ['product', 'quantity'],
      chart: { kind: 'bar-horizontal', measure: 'quantity', sorted: true },
      table: false,
      span: 'half',
    },
    {
      kind: 'table',
      id: 'topRevenue',
      title: 'STATS.SECTION.PRODUCTS_BY_REVENUE',
      guide: 'tgm.topRevenue',
      query: 'topRevenue',
      columns: ['product', 'lineRevenue'],
      chart: { kind: 'bar', measure: 'lineRevenue' },
      table: false,
      span: 'half',
    },
    {
      kind: 'table',
      id: 'products',
      title: 'STATS.SECTION.PRODUCTS',
      guide: 'tgm.products',
      note: 'STATS.SECTION.PRODUCTS_NOTE',
      query: 'products',
      columns: [
        'productCode',
        'product',
        'quantity',
        'averagePrice',
        'lineRevenue',
        'lineNet',
        'marginAverage',
        'marginAveragePct',
        'marginSimple',
        'marginSimplePct',
      ],
    },
  ],
};

/**
 * The balance of the games: the server derives it (the view `gamesBalance`, which fixes the filter
 * of the tobaccos, games and monopoly). The queries are the ones of the file of the block.
 */
const WINS: StatsViewSpec = {
  title: 'STATS.TGM.REPORT_TITLE.WINS',
  server: { view: 'gamesBalance' },
  queries: [
    { id: 'soldTypes', measures: ['lineRevenue'], dimensions: ['productType'] },
    {
      id: 'sold',
      measures: ['lineRevenue'],
      dimensions: ['productType', 'product'],
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
    {
      id: 'wins',
      measures: ['winsCount', 'winsAmount'],
      dimensions: ['winProduct'],
      sort: { measure: 'winsAmount', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'winsBalance',
      id: 'balance',
      title: 'STATS.SECTION.WINS_BALANCE',
      guide: 'tgm.balance',
      note: 'STATS.SECTION.WINS_NOTE',
      sold: 'sold',
      soldTypes: 'soldTypes',
      query: 'wins',
    },
  ],
};

/**
 * The trend over time: the sold by kind, the sold by product type (the games are the ones of the
 * balance) and the winnings, by day, week or month (the shared bar offers the choice). The server
 * derives it (the view `tgmTrend`, which fixes the filter of the tobaccos, games and monopoly) and
 * the page draws it, so the view has no block (and no file). The queries, by `day`, tell the page
 * that it has a series by time (its granularity).
 */
const TREND: StatsViewSpec = {
  title: 'STATS.TGM.REPORT_TITLE.TREND',
  server: { view: 'tgmTrend', grain: true },
  queries: [
    { id: 'kinds', measures: ['lineRevenue'], dimensions: ['day', 'tgmKind'] },
    { id: 'games', measures: ['lineRevenue'], dimensions: ['day', 'productType'] },
    { id: 'wins', measures: ['winsAmount'], dimensions: ['day'] },
  ],
  sections: [],
};

/** What each tab of the tobaccos, games and monopoly page asks and shows (one request per tab). */
export const TGM_VIEWS: Readonly<Record<TgmTab, StatsViewSpec>> = {
  categories: CATEGORIES,
  products: PRODUCTS,
  wins: WINS,
  trend: TREND,
};

/**
 * The tab a text of the URL names, the categories when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function tgmTabOf(value: string | undefined): TgmTab {
  return TGM_TABS.find((tab) => tab === value) ?? 'categories';
}
