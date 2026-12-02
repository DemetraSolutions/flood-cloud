import type { DimensionName, MeasureName } from '../semantic/catalog.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import { MAX_GROUPS } from '../semantic/merge.ts';

/** The levels a block of the report is computed at, as the last part of a query id: finest (`f`), place (`p`), company (`c`), grand total (`g`). */
export type QueryLevel = 'f' | 'p' | 'c' | 'g';

/** How an item of a block is made: from a query without dimension (one row of values) or from a query by one dimension (one row per value). */
export interface ItemSpec {
  /** Id of the item (and of its query). */
  readonly id: string;
  /** The dimension its rows are by, `null` for one row of values. */
  readonly dimension: DimensionName | null;
  readonly measures: readonly MeasureName[];
  /** Which part of the query the item shows: the whole query or one of the summaries that share it (see {@link SUMMARY_ITEMS}). */
  readonly kind: 'sale' | 'line' | 'document' | 'log';
  /** The item has a version for every day of every place (when the days are asked for). */
  readonly daily: boolean;
  /** The item exists only for a place (categories and products): no company, no total, no day. */
  readonly placeOnly?: true;
  /** For the operators: the role the dimension has in the sale. */
  readonly role?: 'takings' | 'sent' | 'table' | 'delivery';
}

/** The measures of the one query without dimension that feeds the scalar items of the sales. */
export const SUMMARY_MEASURES: readonly MeasureName[] = [
  'revenue', 'salesCount', 'averageTicket', 'covers', 'averagePerCover', 'tips', 'tipsCount', 'serviceCharge', 'receiptDiscount', 'lineDiscount', 'discountLines', 'discount',
  'discountedSales', 'averageDiscount', 'surcharge', 'surchargeCount', 'unpaid', 'collected', 'refundAmount', 'refundCount', 'canceledAmount', 'canceledCount', 'taxable', 'tax',
];

/** The scalar items of the sales, each one a group of the measures of {@link SUMMARY_MEASURES}. */
export const SUMMARY_ITEMS: ReadonlyArray<{ readonly id: string; readonly measures: readonly MeasureName[] }> = [
  { id: 'sales', measures: ['revenue', 'salesCount', 'averageTicket'] },
  { id: 'settlement', measures: ['revenue', 'unpaid', 'collected'] },
  { id: 'covers', measures: ['covers', 'averagePerCover'] },
  { id: 'tips', measures: ['tips', 'tipsCount', 'serviceCharge'] },
  { id: 'discounts', measures: ['receiptDiscount', 'lineDiscount', 'discountLines', 'discount', 'discountedSales', 'averageDiscount', 'surcharge', 'surchargeCount'] },
  { id: 'refunds', measures: ['refundAmount', 'refundCount'] },
  { id: 'canceled', measures: ['canceledAmount', 'canceledCount'] },
  { id: 'taxTotals', measures: ['taxable', 'tax'] },
];

/** The items of the fixed list that are by a dimension, in the order they are shown. */
export const BREAKDOWN_ITEMS: readonly ItemSpec[] = [
  { id: 'documentTypes', dimension: 'documentType', kind: 'sale', daily: true, measures: ['salesCount', 'revenue', 'cash', 'electronic', 'cheque', 'tickets', 'unpaid', 'fidelityCredit'] },
  { id: 'paymentMethods', dimension: 'paymentChannel', kind: 'sale', daily: true, measures: ['paymentAmount'] },
  { id: 'paymentTypes', dimension: 'paymentType', kind: 'sale', daily: true, measures: ['salesCount', 'revenue'] },
  { id: 'channels', dimension: 'orderChannel', kind: 'sale', daily: true, measures: ['salesCount', 'revenue'] },
  { id: 'rooms', dimension: 'room', kind: 'sale', daily: true, measures: ['salesCount', 'revenue'] },
  { id: 'operatorsTakings', dimension: 'operator', kind: 'sale', daily: true, role: 'takings', measures: ['salesCount', 'revenue'] },
  { id: 'operatorsSent', dimension: 'sentBy', kind: 'line', daily: true, role: 'sent', measures: ['lineRevenue', 'commission'] },
  { id: 'operatorsTable', dimension: 'tableUser', kind: 'sale', daily: true, role: 'table', measures: ['salesCount', 'revenue'] },
  { id: 'operatorsDelivery', dimension: 'deliveryUser', kind: 'sale', daily: true, role: 'delivery', measures: ['salesCount', 'revenue'] },
  { id: 'devices', dimension: 'device', kind: 'sale', daily: true, measures: ['salesCount', 'revenue'] },
  { id: 'tgm', dimension: 'tgmKind', kind: 'line', daily: true, measures: ['lineRevenue', 'quantity'] },
  { id: 'productKinds', dimension: 'productKind', kind: 'line', daily: true, measures: ['lineRevenue', 'quantity'] },
  { id: 'vat', dimension: 'taxRate', kind: 'line', daily: true, measures: ['lineRevenue', 'lineNet', 'lineTax'] },
];

/** The scalar items of the fiscal documents (credit notes, deferred invoices TD24). */
export const DOCUMENT_ITEMS: ReadonlyArray<{ readonly id: string; readonly measures: readonly MeasureName[] }> = [
  { id: 'creditNotes', measures: ['creditNotesAmount', 'creditNotesCount'] },
  { id: 'deferredInvoices', measures: ['deferredInvoicesAmount', 'deferredInvoicesCount'] },
];

/** The measures of the log summary of a place. */
export const LOG_MEASURES: readonly MeasureName[] = [
  'logQuantityChanges', 'logPriceChanges', 'logDeletedProductsSentCount', 'logDeletedProductsSentAmount', 'logDeletedProductsUnsentCount', 'logDeletedProductsUnsentAmount',
  'logDeletedTablesSentCount', 'logDeletedTablesSentAmount', 'logDeletedTablesUnsentCount', 'logDeletedTablesUnsentAmount', 'logDeletedTablesPrebillingAmount', 'logDiscountOnTotal',
  'logDeliveryDeletedCount', 'logDeliveryDeletedAmount', 'logDeliveryDeletedProductsCount', 'logDeliveryDeletedProductsAmount',
];

/** Whether the query of a base has a version per day (when the days are asked for). */
export const DAILY_BASES: ReadonlySet<string> = new Set(['summary', 'lineTotals', 'documents', ...BREAKDOWN_ITEMS.map((item) => item.id)]);

/** The tables of a place that exist for the period only. */
export const PLACE_TABLES: readonly ItemSpec[] = [
  { id: 'categories', dimension: 'category', kind: 'line', daily: false, placeOnly: true, measures: ['lineRevenue', 'quantity'] },
  { id: 'products', dimension: 'product', kind: 'line', daily: false, placeOnly: true, measures: ['lineRevenue', 'quantity'] },
];

/** What the report asks for besides the fixed list. */
export interface PlanOptions {
  /** The blocks of every place and day. */
  readonly days: boolean;
  readonly categories: boolean;
  readonly products: boolean;
  readonly logs: boolean;
  /** The fiscal documents are read (no operator or customer filter: a document has neither). */
  readonly documents: boolean;
}

/** One query to run, before its derived levels are added. */
interface BaseQuery {
  readonly id: string;
  readonly dimension: DimensionName | null;
  readonly measures: readonly MeasureName[];
  readonly daily: boolean;
  readonly placeOnly: boolean;
}

/** Id of the query of an item at a level. */
export const queryId = (item: string, level: QueryLevel): string => `${item}:${level}`;

/**
 * The queries of the report. Every one is read at the FINEST level only (`place`, `day` when asked for and the item has days, and its own dimension): the place, company
 * and grand total levels are DERIVED from it ({@link CompiledQuery.derivedFrom}), added up exactly from the same accumulators, so the subtotals can never disagree with the rows.
 * No query is limited: the answer is bounded by the keys budget like every other request.
 *
 * @param options What the report asks for.
 * @returns The queries, finest first.
 */
export function planQueries(options: PlanOptions): CompiledQuery[] {
  const bases: BaseQuery[] = [
    { id: 'summary', dimension: null, measures: SUMMARY_MEASURES, daily: true, placeOnly: false },
    ...BREAKDOWN_ITEMS.map((item): BaseQuery => ({ id: item.id, dimension: item.dimension, measures: item.measures, daily: item.daily, placeOnly: false })),
    // the totals of the lines the sale-level taxable and tax are reconciled with
    { id: 'lineTotals', dimension: null, measures: ['lineNet', 'lineTax'], daily: true, placeOnly: false },
    ...(options.documents ? [{ id: 'documents', dimension: null, measures: DOCUMENT_ITEMS.flatMap((item) => item.measures), daily: true, placeOnly: false } as BaseQuery] : []),
    ...(options.logs ? [{ id: 'logs', dimension: null, measures: LOG_MEASURES, daily: false, placeOnly: false } as BaseQuery] : []),
    ...PLACE_TABLES.filter((table) => (table.id === 'categories' ? options.categories : options.products)).map((table): BaseQuery => ({ id: table.id, dimension: table.dimension, measures: table.measures, daily: false, placeOnly: true })),
  ];
  const queries: CompiledQuery[] = [];
  for (const base of bases) {
    const own: DimensionName[] = base.dimension === null ? [] : [base.dimension];
    const withDay = base.daily && options.days;
    const query = (level: QueryLevel, dimensions: DimensionName[], derive?: { drop: string[]; company?: true }): CompiledQuery => ({
      id: queryId(base.id, level),
      measures: [...base.measures],
      dimensions,
      limit: MAX_GROUPS,
      sort: undefined,
      derivedFrom: derive === undefined ? undefined : { query: queryId(base.id, 'f'), drop: derive.drop, company: derive.company },
    });
    queries.push(query('f', ['place', ...(withDay ? (['day'] as const) : []), ...own]));
    if (withDay) {
      queries.push(query('p', ['place', ...own], { drop: ['day'] }));
    }
    if (!base.placeOnly) {
      queries.push(query('c', ['company', ...own], { drop: ['place', 'day'], company: true }), query('g', [...own], { drop: ['place', 'day'] }));
    }
  }
  return queries;
}

/**
 * How a report with the days is read place by place: each pass runs all the queries of {@link planQueries} for ONE place (and a part of its period when needed) and gives back the
 * finest per-day queries as they are (the day blocks, written out and forgotten) and the groups of every other query, which are added up exactly in a final merge of plain queries
 * (`final`) once every pass is done. The tables of a place (categories, products) belong to that place alone: their groups are kept for the place only, finalized when its
 * passes are done (`tables`) and never join the groups of the other places. So the keys budget is that of one place, never of the whole request.
 *
 * @param options What the report asks for (with `days` on).
 * @returns The queries of a pass, the ids whose groups a pass collects for the final merge, the plain queries of the final merge (the same ids, dimensions and measures, no derivation),
 * and the queries of the tables of a place (also the ids a pass collects for them).
 */
export function planPasses(options: PlanOptions): { readonly pass: CompiledQuery[]; readonly collect: string[]; readonly final: CompiledQuery[]; readonly tables: CompiledQuery[] } {
  const pass = planQueries(options);
  const tableIds = new Set(PLACE_TABLES.map((table) => queryId(table.id, 'f')));
  const kept = pass.filter((query) => !(query.id.endsWith(':f') && query.dimensions.includes('day')) && !tableIds.has(query.id));
  return {
    pass,
    collect: kept.map((query) => query.id),
    final: kept.map((query) => ({ ...query, derivedFrom: undefined })),
    tables: pass.filter((query) => tableIds.has(query.id)),
  };
}
