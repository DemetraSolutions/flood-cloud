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
  queries: [{ id: 'tips', measures: ['tipsCount', 'tips'], dimensions: ['operator', 'place'] }],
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
  ],
};

/** The measures of the sales the "Attenzione" tab compares: what an operator made in a store and what the whole store made. */
const ATTENTION_SALES = [
  'salesCount',
  'revenue',
  'averageTicket',
  'refundAmount',
  'canceledAmount',
  'discount',
] as const;

/** The measures of the operations log the "Attenzione" tab compares. */
const ATTENTION_LOG = [
  'logDeletedProductsSentCount',
  'logDeletedProductsSentAmount',
  'logDeletedTablesSentCount',
  'logDeletedTablesSentAmount',
  'logDeletedTablesPrebillingAmount',
] as const;

/**
 * The operators worth a look. The sales and the operations log cannot be mixed in a query, so each
 * is read twice: by operator and store, and by store alone (the averages of the stores).
 */
const ATTENTION: StatsViewSpec = {
  title: 'STATS.OPERATORS.REPORT_TITLE.ATTENTION',
  comparison: 'never',
  queries: [
    { id: 'sales', measures: [...ATTENTION_SALES], dimensions: ['operator', 'place'], limit: 1000 },
    { id: 'salesByPlace', measures: [...ATTENTION_SALES], dimensions: ['place'], limit: 1000 },
    { id: 'log', measures: [...ATTENTION_LOG], dimensions: ['operator', 'place'], limit: 1000 },
    { id: 'logByPlace', measures: [...ATTENTION_LOG], dimensions: ['place'], limit: 1000 },
  ],
  sections: [
    {
      kind: 'attention',
      id: 'attention',
      title: 'STATS.SECTION.ATTENTION',
      guide: 'operators.attention',
      note: 'STATS.SECTION.ATTENTION_NOTE',
      sales: 'sales',
      salesByPlace: 'salesByPlace',
      log: 'log',
      logByPlace: 'logByPlace',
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
