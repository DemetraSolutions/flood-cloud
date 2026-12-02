import { StatsViewSpec } from '../stats-spec';
import { StatsRequestFilters } from '../stats.types';

/** The tabs of the categories and products page, in order. */
export const CATEGORIES_TABS = ['categories', 'products', 'kind', 'departments'] as const;

/** A tab of the categories and products page. */
export type CategoriesTab = (typeof CATEGORIES_TABS)[number];

const FIGURES = ['quantity', 'lineRevenue'] as const;

const CATEGORIES: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.CATEGORIES',
  queries: [
    {
      id: 'topQuantity',
      measures: ['quantity'],
      dimensions: ['rootCategory'],
      limit: 10,
      sort: { measure: 'quantity', direction: 'desc' },
    },
    {
      id: 'topRevenue',
      measures: ['lineRevenue'],
      dimensions: ['rootCategory'],
      limit: 10,
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
    { id: 'tree', measures: [...FIGURES], dimensions: ['category'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'topQuantity',
      title: 'STATS.SECTION.CATEGORIES_BY_QUANTITY',
      query: 'topQuantity',
      columns: ['rootCategory', 'quantity'],
      chart: { kind: 'bar-horizontal', measure: 'quantity', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'topRevenue',
      title: 'STATS.SECTION.CATEGORIES_BY_REVENUE',
      query: 'topRevenue',
      columns: ['rootCategory', 'lineRevenue'],
      chart: { kind: 'bar', measure: 'lineRevenue' },
      table: false,
    },
    {
      kind: 'categoryTree',
      id: 'tree',
      title: 'STATS.SECTION.CATEGORY_TREE',
      note: 'STATS.SECTION.CATEGORY_TREE_NOTE',
      query: 'tree',
    },
  ],
};

const PRODUCTS: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.PRODUCTS',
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
    {
      id: 'products',
      measures: [
        ...FIGURES,
        'lineNet',
        'marginAverage',
        'lineNetWithAverageCost',
        'marginSimple',
        'lineNetWithSimpleCost',
      ],
      dimensions: ['product'],
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'topQuantity',
      title: 'STATS.SECTION.PRODUCTS_BY_QUANTITY',
      query: 'topQuantity',
      columns: ['product', 'quantity'],
      chart: { kind: 'bar-horizontal', measure: 'quantity', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'topRevenue',
      title: 'STATS.SECTION.PRODUCTS_BY_REVENUE',
      query: 'topRevenue',
      columns: ['product', 'lineRevenue'],
      chart: { kind: 'bar', measure: 'lineRevenue' },
      table: false,
    },
    {
      kind: 'table',
      id: 'products',
      title: 'STATS.SECTION.PRODUCTS',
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

const KIND: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.KIND',
  queries: [{ id: 'kind', measures: [...FIGURES], dimensions: ['productKind'] }],
  sections: [
    {
      kind: 'table',
      id: 'kind',
      title: 'STATS.SECTION.BY_KIND',
      note: 'STATS.SECTION.KIND_NOTE',
      query: 'kind',
      columns: ['productKind', 'quantity', 'averagePrice', 'lineRevenue'],
      chart: { kind: 'bar', measure: 'lineRevenue' },
    },
  ],
};

const DEPARTMENTS: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.DEPARTMENTS',
  queries: [{ id: 'departments', measures: [...FIGURES], dimensions: ['department'] }],
  sections: [
    {
      kind: 'table',
      id: 'departments',
      title: 'STATS.SECTION.BY_DEPARTMENT',
      note: 'STATS.SECTION.DEPARTMENTS_NOTE',
      query: 'departments',
      columns: ['department', ...FIGURES],
      chart: { kind: 'bar', measure: 'lineRevenue' },
    },
  ],
};

/** What each tab of the categories and products page asks and shows (one request per tab). */
export const CATEGORIES_VIEWS: Readonly<Record<CategoriesTab, StatsViewSpec>> = {
  categories: CATEGORIES,
  products: PRODUCTS,
  kind: KIND,
  departments: DEPARTMENTS,
};

/** The filters on what is counted that a tab sends: the lines of the products with a free price for the departments. */
export const DEPARTMENTS_FILTERS: StatsRequestFilters = { freeProduct: 'only' };

/**
 * The tab a text of the URL names, the categories when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function categoriesTabOf(value: string | undefined): CategoriesTab {
  return CATEGORIES_TABS.find((tab) => tab === value) ?? 'categories';
}
