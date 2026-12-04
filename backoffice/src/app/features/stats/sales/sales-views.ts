import { StatsViewSpec } from '../stats-spec';

/** The tabs of the sales page, in order. */
export const SALES_TABS = ['places', 'daily', 'types', 'payments', 'discounts'] as const;

/** A tab of the sales page. */
export type SalesTab = (typeof SALES_TABS)[number];

const TICKET = ['salesCount', 'averageTicket', 'revenue'] as const;
const REFUNDS = ['refundCount', 'refundAmount', 'canceledCount', 'canceledAmount'] as const;
const CREDIT_NOTES = ['creditNotesCount', 'creditNotesAmount'] as const;
const DEFERRED = ['deferredInvoicesCount', 'deferredInvoicesAmount'] as const;

const PLACES: StatsViewSpec = {
  title: 'STATS.SALES.REPORT_TITLE.PLACES',
  queries: [
    {
      id: 'places',
      measures: [...TICKET, ...REFUNDS],
      dimensions: ['place'],
    },
    { id: 'creditNotes', measures: [...CREDIT_NOTES], dimensions: ['place'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'places',
      guide: 'sales.places',
      title: 'STATS.SECTION.BY_PLACE',
      query: 'places',
      columns: ['place', ...TICKET, ...REFUNDS, ...CREDIT_NOTES],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      join: {
        query: 'creditNotes',
        dimension: 'place',
        measures: CREDIT_NOTES,
        title: 'STATS.SECTION.CREDIT_NOTES_BY_PLACE',
      },
    },
  ],
};

/**
 * The sold by day with its moving average and its calendar, derived by the server (the view
 * `salesByDay`, which only exists by day: by week or month the page reads its query). The answer
 * of the query comes with the view (`tables`), also with the comparison.
 */
const DAILY: StatsViewSpec = {
  title: 'STATS.SALES.REPORT_TITLE.DAILY',
  server: { view: 'salesByDay', tables: true, dailyOnly: true },
  queries: [{ id: 'daily', measures: [...TICKET, ...REFUNDS], dimensions: ['day'] }],
  sections: [
    {
      kind: 'table',
      id: 'daily',
      guide: 'sales.daily',
      title: 'STATS.SECTION.BY_DAY',
      query: 'daily',
      columns: ['day', ...TICKET, ...REFUNDS],
      chart: { kind: 'line', measure: 'revenue', movingAverage: 7 },
    },
    {
      kind: 'dayCalendar',
      id: 'calendar',
      guide: 'sales.calendar',
      title: 'STATS.SECTION.DAY_CALENDAR',
      note: 'STATS.SECTION.DAY_CALENDAR_NOTE',
      measure: 'revenue',
    },
  ],
};

const TYPES: StatsViewSpec = {
  title: 'STATS.SALES.REPORT_TITLE.TYPES',
  queries: [
    { id: 'types', measures: [...TICKET], dimensions: ['documentType'] },
    { id: 'excludedSales', measures: [...REFUNDS] },
    { id: 'excludedDocuments', measures: [...CREDIT_NOTES, ...DEFERRED] },
    { id: 'placeType', measures: ['salesCount', 'revenue'], dimensions: ['place', 'documentType'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'types',
      guide: 'sales.types',
      title: 'STATS.SECTION.BY_TYPE',
      query: 'types',
      columns: ['documentType', ...TICKET],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
    },
    {
      kind: 'summary',
      id: 'excluded',
      guide: 'sales.excluded',
      title: 'STATS.SECTION.EXCLUDED',
      note: 'STATS.SECTION.EXCLUDED_NOTE',
      counts: true,
      rows: [
        {
          label: 'STATS.SUMMARY.CREDIT_NOTES',
          query: 'excludedDocuments',
          count: 'creditNotesCount',
          amount: 'creditNotesAmount',
        },
        {
          label: 'STATS.SUMMARY.DEFERRED_INVOICES',
          query: 'excludedDocuments',
          count: 'deferredInvoicesCount',
          amount: 'deferredInvoicesAmount',
        },
        {
          label: 'STATS.SUMMARY.REFUNDS',
          query: 'excludedSales',
          count: 'refundCount',
          amount: 'refundAmount',
        },
        {
          label: 'STATS.SUMMARY.CANCELED',
          query: 'excludedSales',
          count: 'canceledCount',
          amount: 'canceledAmount',
        },
      ],
      export: [
        {
          query: 'excludedDocuments',
          title: 'STATS.SECTION.EXCLUDED_DOCUMENTS',
          measures: [...CREDIT_NOTES, ...DEFERRED],
        },
        {
          query: 'excludedSales',
          title: 'STATS.SECTION.EXCLUDED_SALES',
          measures: [...REFUNDS],
        },
      ],
    },
    {
      kind: 'table',
      id: 'placeType',
      guide: 'sales.placeType',
      title: 'STATS.SECTION.PLACE_TYPE',
      query: 'placeType',
      columns: ['place', 'documentType', 'salesCount', 'revenue'],
    },
  ],
};

const PAYMENTS: StatsViewSpec = {
  title: 'STATS.SALES.REPORT_TITLE.PAYMENTS',
  queries: [
    { id: 'methods', measures: ['paymentAmount'], dimensions: ['paymentChannel'] },
    { id: 'channels', measures: ['salesCount', 'revenue'], dimensions: ['paymentType'] },
    {
      id: 'placeChannel',
      measures: ['salesCount', 'revenue'],
      dimensions: ['place', 'paymentType'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'methods',
      guide: 'payments.methods',
      title: 'STATS.SECTION.METHODS',
      query: 'methods',
      columns: ['paymentChannel', 'paymentAmount'],
      chart: { kind: 'bar-horizontal', measure: 'paymentAmount', sorted: true },
      rowNote: { value: 'unpaid', note: 'STATS.SECTION.UNPAID_NOTE' },
    },
    {
      kind: 'table',
      id: 'channels',
      guide: 'payments.channels',
      title: 'STATS.SECTION.CHANNELS',
      query: 'channels',
      columns: ['paymentType', 'salesCount', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
    },
    {
      kind: 'table',
      id: 'placeChannel',
      guide: 'payments.placeChannel',
      title: 'STATS.SECTION.PLACE_CHANNEL',
      query: 'placeChannel',
      columns: ['place', 'paymentType', 'salesCount', 'revenue'],
    },
  ],
};

const DISCOUNTS: StatsViewSpec = {
  title: 'STATS.SALES.REPORT_TITLE.DISCOUNTS',
  queries: [
    {
      id: 'discounts',
      measures: [
        'revenue',
        'discountedSales',
        'averageDiscount',
        'discount',
        'surcharge',
        'surchargeCount',
        'receiptDiscount',
        'lineDiscount',
        'discountLines',
      ],
    },
    {
      id: 'byPlace',
      measures: ['revenue', 'discountedSales', 'averageDiscount', 'discount', 'surcharge'],
      dimensions: ['place'],
    },
    {
      id: 'byOperator',
      measures: ['discount', 'discountedSales', 'revenue'],
      dimensions: ['operator', 'place'],
      sort: { measure: 'discount', direction: 'desc' },
    },
  ],
  sections: [
    {
      kind: 'kpi',
      id: 'figures',
      span: 'half',
      guide: 'sales.discountFigures',
      title: 'STATS.SECTION.DISCOUNT_FIGURES',
      query: 'discounts',
      measures: ['discountedSales', 'averageDiscount', 'discount', 'surcharge', 'surchargeCount'],
      derived: ['discountRate'],
    },
    {
      kind: 'summary',
      id: 'forms',
      span: 'half',
      guide: 'sales.discountForms',
      title: 'STATS.SECTION.DISCOUNT_FORMS',
      counts: false,
      rows: [
        { label: 'STATS.COLUMN.receiptDiscount', query: 'discounts', amount: 'receiptDiscount' },
        { label: 'STATS.COLUMN.lineDiscount', query: 'discounts', amount: 'lineDiscount' },
        { label: 'STATS.COLUMN.discountLines', query: 'discounts', amount: 'discountLines' },
        { label: 'STATS.TOTAL', query: 'discounts', amount: 'discount', total: true },
      ],
      export: [
        {
          query: 'discounts',
          title: 'STATS.SECTION.DISCOUNT_FORMS',
          measures: ['receiptDiscount', 'lineDiscount', 'discountLines', 'discount'],
        },
      ],
    },
    {
      kind: 'table',
      id: 'byPlace',
      guide: 'sales.discountsByPlace',
      title: 'STATS.SECTION.DISCOUNTS_BY_PLACE',
      query: 'byPlace',
      columns: [
        'place',
        'discountedSales',
        'averageDiscount',
        'discount',
        'surcharge',
        'revenue',
        'discountRate',
      ],
      chart: { kind: 'bar-horizontal', measure: 'discount' },
    },
    {
      kind: 'table',
      id: 'byOperator',
      guide: 'sales.discountsByOperator',
      title: 'STATS.SECTION.DISCOUNTS_BY_OPERATOR',
      query: 'byOperator',
      columns: ['operator', 'place', 'discountedSales', 'discount', 'revenue', 'discountRate'],
      hidden: 'operator',
    },
  ],
};

/** What each tab of the sales page asks and shows (one request per tab). */
export const SALES_VIEWS: Readonly<Record<SalesTab, StatsViewSpec>> = {
  places: PLACES,
  daily: DAILY,
  types: TYPES,
  payments: PAYMENTS,
  discounts: DISCOUNTS,
};

/**
 * The tab a text of the URL names, the stores when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function salesTabOf(value: string | undefined): SalesTab {
  return SALES_TABS.find((tab) => tab === value) ?? 'places';
}
