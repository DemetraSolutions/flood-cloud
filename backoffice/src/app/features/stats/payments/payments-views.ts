import { StatsViewSpec } from '../stats-spec';

/** The tabs of the payments page, in order. */
export const PAYMENTS_TABS = ['methods', 'invoices', 'terminals', 'unpaid', 'documents'] as const;

/** The id of the query of the tab Terminals that feeds the commission simulator (which the page draws itself). */
export const POS_TERMINALS_QUERY = 'terminals';

/** A tab of the payments page. */
export type PaymentsTab = (typeof PAYMENTS_TABS)[number];

const INVOICE_FIGURES = ['invoicePaymentCount', 'invoicePaymentAmount'] as const;

/**
 * The methods and channels of payment. The mixes over time are derived by the server (the view
 * `shareSeries`, by day, week or month); the rest of the blocks read the answers of the queries,
 * which the view sends along (`tables`), also with the comparison.
 */
const METHODS: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.METHODS',
  server: { view: 'shareSeries', params: { mix: 'payments' }, grain: true, tables: true },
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
      kind: 'table',
      id: 'methods',
      guide: 'payments.methods',
      title: 'STATS.SECTION.METHODS',
      query: 'methods',
      columns: ['paymentChannel', 'paymentAmount'],
      chart: { kind: 'bar-horizontal', measure: 'paymentAmount', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'channels',
      guide: 'payments.channels',
      title: 'STATS.SECTION.CHANNELS',
      query: 'channels',
      columns: ['paymentType', 'salesCount', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
      table: false,
    },
    {
      kind: 'pivot',
      id: 'methodType',
      guide: 'payments.methodType',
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
      kind: 'shareSeries',
      id: 'methodTime',
      guide: 'payments.methodShare',
      title: 'STATS.SECTION.METHOD_SHARE_TIME',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      time: 'day',
      dimension: 'paymentChannel',
      measure: 'paymentAmount',
    },
    {
      kind: 'shareSeries',
      id: 'typeTime',
      guide: 'payments.channelShare',
      title: 'STATS.SECTION.CHANNEL_SHARE_TIME',
      note: 'STATS.SECTION.SHARE_TIME_NOTE',
      time: 'day',
      dimension: 'paymentType',
      measure: 'revenue',
    },
    {
      kind: 'table',
      id: 'placeChannel',
      guide: 'payments.placeChannel',
      title: 'STATS.SECTION.PLACE_CHANNEL',
      query: 'placeChannel',
      columns: ['place', 'paymentType', 'salesCount', 'revenue'],
    },
    {
      kind: 'table',
      id: 'specific',
      guide: 'payments.specific',
      title: 'STATS.SECTION.SPECIFIC',
      query: 'specific',
      columns: ['specificPayment', 'salesCount', 'specificPaymentAmount'],
      chart: { kind: 'bar-horizontal', measure: 'specificPaymentAmount', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeSpecific',
      guide: 'payments.placeSpecific',
      title: 'STATS.SECTION.PLACE_SPECIFIC',
      query: 'placeSpecific',
      columns: ['place', 'specificPayment', 'salesCount', 'specificPaymentAmount'],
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
      guide: 'payments.invoiceMethods',
      title: 'STATS.SECTION.INVOICE_METHODS',
      note: 'STATS.SECTION.INVOICES_NOTE',
      query: 'methods',
      columns: ['invoicePaymentMethod', ...INVOICE_FIGURES],
      chart: { kind: 'bar-horizontal', measure: 'invoicePaymentAmount', sorted: true },
    },
    {
      kind: 'table',
      id: 'types',
      guide: 'payments.invoiceTypes',
      title: 'STATS.SECTION.INVOICE_TYPES',
      query: 'types',
      columns: ['invoiceType', 'invoiceCount', ...INVOICE_FIGURES],
    },
    {
      kind: 'table',
      id: 'placeType',
      guide: 'payments.placeInvoiceType',
      title: 'STATS.SECTION.PLACE_INVOICE_TYPE',
      query: 'placeType',
      columns: ['place', 'invoiceType', 'invoiceCount', 'invoicePaymentAmount'],
    },
    {
      kind: 'table',
      id: 'placeMethod',
      guide: 'payments.placeInvoiceMethod',
      title: 'STATS.SECTION.PLACE_INVOICE_METHOD',
      query: 'placeMethod',
      columns: ['place', 'invoicePaymentMethod', ...INVOICE_FIGURES],
    },
    {
      kind: 'table',
      id: 'typeMethod',
      guide: 'payments.typeInvoiceMethod',
      title: 'STATS.SECTION.TYPE_INVOICE_METHOD',
      query: 'typeMethod',
      columns: ['invoiceType', 'invoicePaymentMethod', ...INVOICE_FIGURES],
    },
  ],
};

const TERMINALS: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.TERMINALS',
  queries: [
    { id: POS_TERMINALS_QUERY, measures: ['salesCount', 'electronic'], dimensions: ['posTerminal'] },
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
      guide: 'payments.terminals',
      title: 'STATS.SECTION.TERMINALS',
      query: 'terminals',
      columns: ['posTerminal', 'salesCount', 'electronic', 'averageElectronic'],
      chart: { kind: 'bar-horizontal', measure: 'electronic', sorted: true },
      table: false,
    },
    {
      kind: 'table',
      id: 'placeTerminal',
      guide: 'payments.placeTerminal',
      title: 'STATS.SECTION.PLACE_TERMINAL',
      query: 'placeTerminal',
      columns: ['place', 'posTerminal', 'salesCount', 'electronic', 'averageElectronic'],
    },
  ],
};

const UNPAID_FIGURES = ['unpaid', 'revenue'] as const;
const ANOMALY_FIGURES = ['paymentAnomalies', 'salesCount'] as const;

/**
 * What is left to pay and the sales whose payments do not add up, over time, by store and by
 * operator: plain queries, no view of the server. The share is computed on the page (unpaid over
 * sold, anomalies over sales).
 */
const UNPAID: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.UNPAID',
  queries: [
    { id: 'unpaidTime', measures: [...UNPAID_FIGURES], dimensions: ['day'] },
    { id: 'unpaidPlace', measures: [...UNPAID_FIGURES], dimensions: ['place'] },
    { id: 'unpaidOperator', measures: [...UNPAID_FIGURES], dimensions: ['operator'] },
    { id: 'anomaliesTime', measures: [...ANOMALY_FIGURES], dimensions: ['day'] },
    { id: 'anomaliesPlace', measures: [...ANOMALY_FIGURES], dimensions: ['place'] },
    { id: 'anomaliesOperator', measures: [...ANOMALY_FIGURES], dimensions: ['operator'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'unpaidTime',
      guide: 'payments.unpaid',
      title: 'STATS.SECTION.UNPAID_TIME',
      query: 'unpaidTime',
      columns: ['day', ...UNPAID_FIGURES, 'unpaidShare'],
      chart: { kind: 'line', measure: 'unpaid' },
    },
    {
      kind: 'table',
      id: 'unpaidPlace',
      guide: 'payments.unpaid',
      title: 'STATS.SECTION.UNPAID_PLACE',
      query: 'unpaidPlace',
      columns: ['place', ...UNPAID_FIGURES, 'unpaidShare'],
      chart: { kind: 'bar-horizontal', measure: 'unpaid' },
    },
    {
      kind: 'table',
      id: 'unpaidOperator',
      guide: 'payments.unpaid',
      title: 'STATS.SECTION.UNPAID_OPERATOR',
      query: 'unpaidOperator',
      columns: ['operator', ...UNPAID_FIGURES, 'unpaidShare'],
      chart: { kind: 'bar-horizontal', measure: 'unpaid' },
      hidden: 'operator',
    },
    {
      kind: 'table',
      id: 'anomaliesTime',
      guide: 'payments.anomalies',
      title: 'STATS.SECTION.ANOMALIES_TIME',
      query: 'anomaliesTime',
      columns: ['day', ...ANOMALY_FIGURES, 'anomalyShare'],
      chart: { kind: 'line', measure: 'paymentAnomalies' },
    },
    {
      kind: 'table',
      id: 'anomaliesPlace',
      guide: 'payments.anomalies',
      title: 'STATS.SECTION.ANOMALIES_PLACE',
      query: 'anomaliesPlace',
      columns: ['place', ...ANOMALY_FIGURES, 'anomalyShare'],
      chart: { kind: 'bar-horizontal', measure: 'paymentAnomalies' },
    },
    {
      kind: 'table',
      id: 'anomaliesOperator',
      guide: 'payments.anomalies',
      title: 'STATS.SECTION.ANOMALIES_OPERATOR',
      query: 'anomaliesOperator',
      columns: ['operator', ...ANOMALY_FIGURES, 'anomalyShare'],
      chart: { kind: 'bar-horizontal', measure: 'paymentAnomalies' },
      hidden: 'operator',
    },
  ],
};

const DOCUMENT_FIGURES = [
  'creditNotesAmount',
  'creditNotesCount',
  'deferredInvoicesAmount',
  'deferredInvoicesCount',
] as const;

/**
 * The credit notes and the TD24 deferred invoices over time and by store: fiscal documents, not
 * sales, so their queries are apart from the ones of the sold (the measures are of the level of the
 * document).
 */
const DOCUMENTS: StatsViewSpec = {
  title: 'STATS.PAYMENTS.REPORT_TITLE.DOCUMENTS',
  queries: [
    { id: 'documentsTime', measures: [...DOCUMENT_FIGURES], dimensions: ['day'] },
    { id: 'documentsPlace', measures: [...DOCUMENT_FIGURES], dimensions: ['place'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'documentsTime',
      guide: 'payments.creditNotesDeferred',
      title: 'STATS.SECTION.DOCUMENTS_TIME',
      note: 'STATS.SECTION.DOCUMENTS_NOTE',
      query: 'documentsTime',
      columns: ['day', ...DOCUMENT_FIGURES],
      chart: { kind: 'line', measure: 'creditNotesAmount', also: ['deferredInvoicesAmount'] },
    },
    {
      kind: 'table',
      id: 'documentsPlace',
      guide: 'payments.creditNotesDeferred',
      title: 'STATS.SECTION.DOCUMENTS_PLACE',
      note: 'STATS.SECTION.DOCUMENTS_NOTE',
      query: 'documentsPlace',
      columns: ['place', ...DOCUMENT_FIGURES],
      chart: { kind: 'bar', measure: 'creditNotesAmount', also: ['deferredInvoicesAmount'] },
    },
  ],
};

/** What each tab of the payments page asks and shows (one request per tab). */
export const PAYMENTS_VIEWS: Readonly<Record<PaymentsTab, StatsViewSpec>> = {
  methods: METHODS,
  invoices: INVOICES,
  terminals: TERMINALS,
  unpaid: UNPAID,
  documents: DOCUMENTS,
};

/**
 * The tab a text of the URL names, the methods when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function paymentsTabOf(value: string | undefined): PaymentsTab {
  return PAYMENTS_TABS.find((tab) => tab === value) ?? 'methods';
}
