import { StatsViewSpec } from '../stats-spec';

/** The tabs of the payments page, in order. */
export const PAYMENTS_TABS = ['methods', 'invoices', 'terminals'] as const;

/** A tab of the payments page. */
export type PaymentsTab = (typeof PAYMENTS_TABS)[number];

const INVOICE_FIGURES = ['invoicePaymentCount', 'invoicePaymentAmount'] as const;

const METHODS: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.METHODS',
  queries: [
    {
      id: 'methodType',
      measures: ['paymentAmount'],
      dimensions: ['paymentChannel', 'documentType'],
    },
    { id: 'methods', measures: ['paymentAmount'], dimensions: ['paymentChannel'] },
    { id: 'channels', measures: ['salesCount', 'revenue'], dimensions: ['paymentType'] },
    {
      id: 'placeChannel',
      measures: ['salesCount', 'revenue'],
      dimensions: ['place', 'paymentType'],
    },
    {
      id: 'specific',
      measures: ['specificPaymentAmount', 'salesCount'],
      dimensions: ['specificPayment'],
    },
    {
      id: 'placeSpecific',
      measures: ['specificPaymentAmount', 'salesCount'],
      dimensions: ['place', 'specificPayment'],
    },
    {
      id: 'methodTime',
      measures: ['paymentAmount'],
      dimensions: ['day', 'paymentChannel'],
    },
    { id: 'typeTime', measures: ['revenue'], dimensions: ['day', 'paymentType'] },
  ],
  sections: [
    {
      kind: 'pivot',
      id: 'methodType',
      title: 'STATS.SECTION.METHOD_TYPE',
      note: 'STATS.SECTION.METHODS_NOTE',
      query: 'methodType',
      rows: 'paymentChannel',
      columns: 'documentType',
      measure: 'paymentAmount',
      rowValues: ['cash', 'electronic', 'cheque', 'tickets', 'fidelityCredit', 'unpaid'],
      columnValues: ['receipt', 'invoice', 'charge'],
    },
    {
      kind: 'table',
      id: 'methods',
      title: 'STATS.SECTION.METHODS',
      query: 'methods',
      columns: ['paymentChannel', 'paymentAmount'],
      chart: { kind: 'bar-horizontal', measure: 'paymentAmount', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'channels',
      title: 'STATS.SECTION.CHANNELS',
      query: 'channels',
      columns: ['paymentType', 'salesCount', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeChannel',
      title: 'STATS.SECTION.PLACE_CHANNEL',
      query: 'placeChannel',
      columns: ['place', 'paymentType', 'salesCount', 'revenue'],
    },
    {
      kind: 'table',
      id: 'specific',
      title: 'STATS.SECTION.SPECIFIC',
      query: 'specific',
      columns: ['specificPayment', 'salesCount', 'specificPaymentAmount'],
      chart: { kind: 'bar-horizontal', measure: 'specificPaymentAmount', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeSpecific',
      title: 'STATS.SECTION.PLACE_SPECIFIC',
      query: 'placeSpecific',
      columns: ['place', 'specificPayment', 'salesCount', 'specificPaymentAmount'],
    },
    {
      kind: 'shareSeries',
      id: 'methodTime',
      title: 'STATS.SECTION.METHOD_SHARE_TIME',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      query: 'methodTime',
      time: 'day',
      dimension: 'paymentChannel',
      measure: 'paymentAmount',
    },
    {
      kind: 'shareSeries',
      id: 'typeTime',
      title: 'STATS.SECTION.CHANNEL_SHARE_TIME',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      query: 'typeTime',
      time: 'day',
      dimension: 'paymentType',
      measure: 'revenue',
    },
  ],
};

const INVOICES: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.INVOICES',
  queries: [
    { id: 'methods', measures: [...INVOICE_FIGURES], dimensions: ['invoicePaymentMethod'] },
    { id: 'types', measures: ['invoiceCount', ...INVOICE_FIGURES], dimensions: ['invoiceType'] },
    {
      id: 'placeType',
      measures: ['invoiceCount', 'invoicePaymentAmount'],
      dimensions: ['place', 'invoiceType'],
    },
    {
      id: 'placeMethod',
      measures: [...INVOICE_FIGURES],
      dimensions: ['place', 'invoicePaymentMethod'],
    },
    {
      id: 'typeMethod',
      measures: [...INVOICE_FIGURES],
      dimensions: ['invoiceType', 'invoicePaymentMethod'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'methods',
      title: 'STATS.SECTION.INVOICE_METHODS',
      note: 'STATS.SECTION.INVOICES_NOTE',
      query: 'methods',
      columns: ['invoicePaymentMethod', ...INVOICE_FIGURES],
      chart: { kind: 'bar-horizontal', measure: 'invoicePaymentAmount', sorted: true },
    },
    {
      kind: 'table',
      id: 'types',
      title: 'STATS.SECTION.INVOICE_TYPES',
      query: 'types',
      columns: ['invoiceType', 'invoiceCount', ...INVOICE_FIGURES],
    },
    {
      kind: 'table',
      id: 'placeType',
      title: 'STATS.SECTION.PLACE_INVOICE_TYPE',
      query: 'placeType',
      columns: ['place', 'invoiceType', 'invoiceCount', 'invoicePaymentAmount'],
    },
    {
      kind: 'table',
      id: 'placeMethod',
      title: 'STATS.SECTION.PLACE_INVOICE_METHOD',
      query: 'placeMethod',
      columns: ['place', 'invoicePaymentMethod', ...INVOICE_FIGURES],
    },
    {
      kind: 'table',
      id: 'typeMethod',
      title: 'STATS.SECTION.TYPE_INVOICE_METHOD',
      query: 'typeMethod',
      columns: ['invoiceType', 'invoicePaymentMethod', ...INVOICE_FIGURES],
    },
  ],
};

const TERMINALS: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.TERMINALS',
  queries: [
    { id: 'terminals', measures: ['salesCount', 'electronic'], dimensions: ['posTerminal'] },
    {
      id: 'placeTerminal',
      measures: ['salesCount', 'electronic'],
      dimensions: ['place', 'posTerminal'],
    },
  ],
  sections: [
    {
      kind: 'table',
      id: 'terminals',
      title: 'STATS.SECTION.TERMINALS',
      query: 'terminals',
      columns: ['posTerminal', 'salesCount', 'electronic', 'averageElectronic'],
      chart: { kind: 'bar-horizontal', measure: 'electronic', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeTerminal',
      title: 'STATS.SECTION.PLACE_TERMINAL',
      query: 'placeTerminal',
      columns: ['place', 'posTerminal', 'salesCount', 'electronic', 'averageElectronic'],
    },
  ],
};

/** What each tab of the payments page asks and shows (one request per tab). */
export const PAYMENTS_VIEWS: Readonly<Record<PaymentsTab, StatsViewSpec>> = {
  methods: METHODS,
  invoices: INVOICES,
  terminals: TERMINALS,
};

/**
 * The tab a text of the URL names, the methods when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function paymentsTabOf(value: string | undefined): PaymentsTab {
  return PAYMENTS_TABS.find((tab) => tab === value) ?? 'methods';
}
