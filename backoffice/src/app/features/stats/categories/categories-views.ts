import { AbcMeasure, StatsViewSpec } from '../stats-spec';
import { StatsRequestFilters } from '../stats.types';

/** The tabs of the categories and products page, in order. */
export const CATEGORIES_TABS = [
  'categories',
  'products',
  'abc',
  'margins',
  'growth',
  'kind',
  'departments',
  'baskets',
] as const;

/** A tab of the categories and products page. */
export type CategoriesTab = (typeof CATEGORIES_TABS)[number];

/** The id of the query of the tab Categories that feeds the card "Categorie per fascia oraria" (which the page draws itself). */
export const CATEGORY_SLOT_QUERY = 'categorySlot';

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
    {
      // Feeds the card "Categorie per fascia oraria", which the page draws itself.
      id: CATEGORY_SLOT_QUERY,
      measures: ['lineRevenue', 'quantity'],
      dimensions: ['rootCategory', 'timeSlot'],
    },
    {
      id: 'rootMargins',
      measures: ['lineRevenue', 'lineNet', 'marginAverage', 'lineNetWithAverageCost'],
      dimensions: ['rootCategory'],
      sort: { measure: 'lineRevenue', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'topQuantity',
      title: 'STATS.SECTION.CATEGORIES_BY_QUANTITY',
      guide: 'categories.categoriesByQuantity',
      query: 'topQuantity',
      columns: ['rootCategory', 'quantity'],
      chart: { kind: 'bar-horizontal', measure: 'quantity', sorted: true },
      table: false,
      span: 'half',
    },
    {
      kind: 'table',
      id: 'topRevenue',
      title: 'STATS.SECTION.CATEGORIES_BY_REVENUE',
      guide: 'categories.categoriesByRevenue',
      query: 'topRevenue',
      columns: ['rootCategory', 'lineRevenue'],
      chart: { kind: 'bar', measure: 'lineRevenue' },
      table: false,
      span: 'half',
    },
    {
      kind: 'treemap',
      id: 'treemap',
      title: 'STATS.SECTION.CATEGORY_TREEMAP',
      guide: 'categories.treemap',
      note: 'STATS.SECTION.CATEGORY_TREEMAP_NOTE',
      query: 'tree',
    },
    {
      kind: 'categoryTree',
      id: 'tree',
      title: 'STATS.SECTION.CATEGORY_TREE',
      guide: 'categories.tree',
      note: 'STATS.SECTION.CATEGORY_TREE_NOTE',
      query: 'tree',
    },
    {
      kind: 'table',
      id: 'rootMargins',
      title: 'STATS.SECTION.ROOT_MARGINS',
      guide: 'categories.rootMargins',
      note: 'STATS.SECTION.ROOT_MARGINS_NOTE',
      query: 'rootMargins',
      columns: ['rootCategory', 'lineRevenue', 'lineNet', 'marginAverage', 'marginAveragePct'],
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
      guide: 'categories.productsByQuantity',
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
      guide: 'categories.productsByRevenue',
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
      guide: 'categories.products',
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

/** What the ABC analysis can class by, in the order of its picker. */
export const ABC_CHOICES: readonly AbcMeasure[] = ['revenue', 'quantity', 'margin'];

function abcView(measure: AbcMeasure): StatsViewSpec {
  return {
    title: 'STATS.CATEGORIES.REPORT_TITLE.ABC',
    comparison: 'never',
    server: { view: 'abc', params: { measure } },
    queries: [],
    sections: [
      {
        kind: 'abc',
        id: 'abc',
        title: 'STATS.SECTION.ABC',
        guide: 'categories.abc',
        note: 'STATS.SECTION.ABC_NOTE',
        measure,
      },
    ],
  };
}

/** The ABC analysis, one view per measure it classes by (a view is a constant: each one is its own request). */
export const ABC_VIEWS: Readonly<Record<AbcMeasure, StatsViewSpec>> = {
  revenue: abcView('revenue'),
  quantity: abcView('quantity'),
  margin: abcView('margin'),
};

const MARGINS: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.MARGINS',
  comparison: 'never',
  server: { view: 'margins' },
  queries: [],
  sections: [
    {
      kind: 'margins',
      id: 'margins',
      title: 'STATS.SECTION.MARGINS',
      guide: 'categories.margins',
      note: 'STATS.SECTION.MARGINS_NOTE',
    },
  ],
};

const GROWTH: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.GROWTH',
  server: { view: 'growth' },
  queries: [],
  sections: [
    {
      kind: 'growth',
      id: 'growth',
      title: 'STATS.SECTION.GROWTH',
      guide: 'categories.growth',
      note: 'STATS.SECTION.GROWTH_NOTE',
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
      guide: 'categories.kind',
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
      guide: 'categories.departments',
      note: 'STATS.SECTION.DEPARTMENTS_NOTE',
      query: 'departments',
      columns: ['department', ...FIGURES],
      chart: { kind: 'bar', measure: 'lineRevenue' },
    },
  ],
};

/**
 * The tab Baskets asks nothing as a page: its three cards (the stopped products, the categories
 * that sell together and the products that sell together) read a view of the server each, with a
 * request of their own. It has no blocks, and the comparison does not apply to it.
 */
const BASKETS: StatsViewSpec = {
  title: 'STATS.CATEGORIES.REPORT_TITLE.BASKETS',
  comparison: 'never',
  queries: [],
  sections: [],
};

/** What each tab of the categories and products page asks and shows (one request per tab; the ABC analysis, by what it classes by, is {@link categoriesViewOf}). */
export const CATEGORIES_VIEWS: Readonly<Record<CategoriesTab, StatsViewSpec>> = {
  categories: CATEGORIES,
  products: PRODUCTS,
  abc: ABC_VIEWS.revenue,
  margins: MARGINS,
  growth: GROWTH,
  kind: KIND,
  departments: DEPARTMENTS,
  baskets: BASKETS,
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

/**
 * The measure an ABC analysis classes by that a text of the URL names, the sold when it names none.
 *
 * @param value The `abc` query parameter.
 */
export function abcMeasureOf(value: string | undefined): AbcMeasure {
  return ABC_CHOICES.find((measure) => measure === value) ?? 'revenue';
}

/**
 * The view of a tab: the ABC analysis has one per measure it classes by.
 *
 * @param tab The tab.
 * @param abc What the ABC analysis classes by.
 */
export function categoriesViewOf(tab: CategoriesTab, abc: AbcMeasure): StatsViewSpec {
  return tab === 'abc' ? ABC_VIEWS[abc] : CATEGORIES_VIEWS[tab];
}
