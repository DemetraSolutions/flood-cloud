import { StatsViewSpec } from '../stats-spec';

/** The tabs of the operators page, in order. */
export const OPERATORS_TABS = [
  'takings',
  'sent',
  'sentProducts',
  'sentCategories',
  'tips',
  'attention',
] as const;

/** A tab of the operators page. */
export type OperatorsTab = (typeof OPERATORS_TABS)[number];

/** The id of the query of the tab Takings that feeds the card "Operatori per ora" (which the page draws itself). */
export const OPERATOR_HOUR_QUERY = 'operatorHour';

/** The six counts of the operations log of the tables, in the order the card of the logs shows them. */
const LOGS = [
  'logQuantityChanges',
  'logPriceChanges',
  'logDeletedProductsSentCount',
  'logDeletedProductsUnsentCount',
  'logDeletedTablesSentCount',
  'logDeletedTablesUnsentCount',
] as const;

const METHODS = ['cash', 'electronic', 'cheque', 'tickets', 'fidelityCredit', 'unpaid'] as const;
const SENT = ['quantity', 'lineRevenue', 'lineNet', 'commission'] as const;

const TAKINGS: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.TAKINGS',
  queries: [
    { id: 'operators', measures: ['revenue'], dimensions: ['operator'] },
    {
      id: 'placeOperator',
      measures: ['salesCount', ...METHODS, 'refundAmount', 'revenue'],
      dimensions: ['operator', 'place'],
    },
    {
      // Feeds the card "Operatori per ora", which the page draws itself.
      id: OPERATOR_HOUR_QUERY,
      measures: ['revenue', 'salesCount'],
      dimensions: ['operator', 'hour'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'operators',
      title: 'STATS.SECTION.REVENUE_BY_OPERATOR',
      guide: 'operators.revenue',
      query: 'operators',
      columns: ['operator', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      table: false,
      hidden: 'operator',
    },
    {
      kind: 'table',
      id: 'placeOperator',
      title: 'STATS.SECTION.OPERATOR_PLACE',
      guide: 'operators.placeOperator',
      note: 'STATS.SECTION.OPERATORS_NOTE',
      query: 'placeOperator',
      columns: ['operator', 'place', 'salesCount', ...METHODS, 'refundAmount', 'revenue'],
      hidden: 'operator',
    },
  ],
};

const SENT_BY_PLACE: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.SENT',
  queries: [{ id: 'sent', measures: [...SENT], dimensions: ['sentBy', 'place'] }],
  sections: [
    {
      kind: 'table',
      id: 'sent',
      title: 'STATS.SECTION.SENT_PLACE',
      guide: 'operators.sent',
      note: 'STATS.SECTION.SENT_NOTE',
      query: 'sent',
      columns: ['sentBy', 'place', ...SENT],
      hidden: 'sentBy',
      open: true,
    },
  ],
};

const SENT_PRODUCTS: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.SENT_PRODUCTS',
  queries: [{ id: 'sentProducts', measures: [...SENT], dimensions: ['sentBy', 'product'] }],
  sections: [
    {
      kind: 'table',
      id: 'sentProducts',
      title: 'STATS.SECTION.SENT_PRODUCTS',
      guide: 'operators.sentProducts',
      note: 'STATS.SECTION.SENT_NOTE',
      query: 'sentProducts',
      columns: ['sentBy', 'product', ...SENT, 'commissionRate'],
      hidden: 'sentBy',
    },
  ],
};

const SENT_CATEGORIES: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.SENT_CATEGORIES',
  queries: [{ id: 'sentCategories', measures: [...SENT], dimensions: ['sentBy', 'category'] }],
  sections: [
    {
      kind: 'table',
      id: 'sentCategories',
      title: 'STATS.SECTION.SENT_CATEGORIES',
      guide: 'operators.sentCategories',
      note: 'STATS.SECTION.SENT_CATEGORIES_NOTE',
      query: 'sentCategories',
      columns: ['sentBy', 'category', ...SENT, 'commissionRate'],
      hidden: 'sentBy',
    },
  ],
};

const TIPS: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.TIPS',
  queries: [
    { id: 'tips', measures: ['tipsCount', 'tips'], dimensions: ['operator', 'place'] },
    { id: 'tipsTime', measures: ['tipsCount', 'tips'], dimensions: ['day'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'tips',
      title: 'STATS.SECTION.TIPS',
      guide: 'operators.tips',
      query: 'tips',
      columns: ['operator', 'place', 'tipsCount', 'averageTip', 'tips'],
      hidden: 'operator',
    },
    {
      kind: 'table',
      id: 'tipsTime',
      title: 'STATS.SECTION.TIPS_TIME',
      guide: 'operators.tipsTime',
      query: 'tipsTime',
      columns: ['day', 'tipsCount', 'averageTip', 'tips'],
      chart: { kind: 'line', measure: 'tips' },
    },
  ],
};

/**
 * The operators worth a look: the server derives them (the view `operatorAttention`: the sales and
 * the operations log, by operator and store and by store) and the block draws the result. It always
 * reads every operator and never compares.
 */
const ATTENTION: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.ATTENTION',
  comparison: 'never',
  server: { view: 'operatorAttention' },
  queries: [],
  sections: [
    {
      kind: 'attention',
      id: 'attention',
      title: 'STATS.SECTION.ATTENTION',
      guide: 'operators.attention',
      note: 'STATS.SECTION.ATTENTION_NOTE',
    },
  ],
};

/**
 * The changes and deletions of the operations log over time, by day, week or month: a block of its
 * own under the operators worth a look (which the server derives, so this one cannot share its
 * request). It reads the plain query and never compares.
 */
export const LOGS_VIEW: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.LOGS',
  comparison: 'never',
  queries: [{ id: 'logsTime', measures: [...LOGS], dimensions: ['day'] }],
  sections: [
    {
      kind: 'table',
      id: 'logsTime',
      title: 'STATS.SECTION.LOGS_TIME',
      guide: 'operators.logsTime',
      query: 'logsTime',
      columns: ['day', ...LOGS],
      chart: { kind: 'line', measure: 'logQuantityChanges', also: LOGS.slice(1) },
    },
  ],
};

/** What each tab of the operators page asks and shows (one request per tab). */
export const OPERATORS_VIEWS: Readonly<Record<OperatorsTab, StatsViewSpec>> = {
  takings: TAKINGS,
  sent: SENT_BY_PLACE,
  sentProducts: SENT_PRODUCTS,
  sentCategories: SENT_CATEGORIES,
  tips: TIPS,
  attention: ATTENTION,
};

/** The tabs whose lines are filtered by who sent them (the others by who made the sale). */
export const SENT_TABS: ReadonlySet<OperatorsTab> = new Set<OperatorsTab>([
  'sent',
  'sentProducts',
  'sentCategories',
]);

/**
 * The tab a text of the URL names, the takings when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function operatorsTabOf(value: string | undefined): OperatorsTab {
  return OPERATORS_TABS.find((tab) => tab === value) ?? 'takings';
}
