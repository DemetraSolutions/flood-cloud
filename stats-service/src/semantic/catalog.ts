import type { Document } from 'mongodb';
import { clearText, divide, lets, localizedText, text } from './expressions.ts';
import type { Expr } from './expressions.ts';
import type { CategoryReference } from './reference.ts';
import { DEFAULT_TIME_SLOTS } from './scope.ts';
import type { TimeSlot } from './scope.ts';

/** Whether a measure or a dimension reads whole sales, their lines, the fiscal documents (credit notes, deferred invoices), the winnings of the games (`pos_gameswin`) or the logs of the rooms (`logs_rooms`). */
export type Level = 'sale' | 'line' | 'document' | 'win' | 'log';

/** What compiling a dimension may depend on. */
export interface DimensionContext {
  readonly lang: string;
  readonly timeSlots: readonly TimeSlot[];
  readonly categories: Pick<CategoryReference, 'foodIds' | 'beverageIds' | 'tgmIds'>;
}

/** Gives the expression that reads an additive accumulator of a group (`$a_<name>` for a row, `$t_<name>` for the totals). */
export type AccumulatorRef = (name: string) => string;

/** A measure: the accumulators it is made of (additive sums, or the distinct sets of {@link DISTINCT_ACCUMULATORS}) and how they combine, so rows, totals and the `__others__` row come from the same sums. */
export interface MeasureDefinition {
  readonly level: Level;
  /** Which sales feed it: the usual ones (neither canceled nor parent) or the canceled ones. */
  readonly population: 'normal' | 'canceled';
  /** Names of the accumulators it needs, from {@link ACCUMULATORS} or {@link DISTINCT_ACCUMULATORS}. */
  readonly accumulators: readonly string[];
  /** The value from the accumulators (before rounding). */
  readonly finalize: (ref: AccumulatorRef) => Expr;
  /** Safe on a dimension that expands a sale into several rows (`paymentChannel`, `specificPayment`). */
  readonly expansionSafe?: true;
  /** The dimension that gives the measure its meaning. */
  readonly requires?: string;
  /** Document level: the `type` of the documents it reads. */
  readonly documentType?: DocumentType;
  /** Document level: it sums over the payment entries of an invoice, so the query expands each invoice into its entries (`invoicePaymentMethod` does too). */
  readonly perEntry?: true;
  /**
   * Document level: it counts each document once, so it is exact next to the per-entry measures (the query unwinds each invoice with the index of its entry and the measure counts only the first one),
   * but never across an expanding dimension (`invoicePaymentMethod`): the count of invoices per payment method is ambiguous.
   */
  readonly oncePerDocument?: true;
}

/** The types of document the layer reads. */
export type DocumentType = 'credit-note' | 'invoice';

/** The accumulators that are not sums: each one collects the DISTINCT values of an expression (a set, `$addToSet`); the measure counts them. */
export type DistinctAccumulator = 'customers';

/**
 * The distinct accumulators: the expression gives the element to collect (text), `$$REMOVE` for a sale that adds nothing. A set is not additive: slices,
 * keys, totals and the `__others__` row are UNIONS of sets, counted at the end (`merge.ts`), never sums of counts.
 */
export const DISTINCT_ACCUMULATORS: Readonly<Record<DistinctAccumulator, Expr>> = Object.freeze({
  // The customers of the normal sales that carry an id (a copy without id is no customer to count: it cannot be told from another).
  customers: { $cond: [{ $and: ['$_normal', { $ne: ['$_cid', null] }] }, '$_cid', '$$REMOVE'] },
});

/**
 * Whether an accumulator is a distinct set rather than a sum.
 *
 * @param name An accumulator name of the catalog.
 * @returns `true` for the names of {@link DISTINCT_ACCUMULATORS}.
 */
export function isDistinct(name: string): name is DistinctAccumulator {
  return Object.hasOwn(DISTINCT_ACCUMULATORS, name);
}

const normal = (value: Expr): Document => ({ $cond: ['$_normal', value, 0] });

/** The operations of a log that delete a whole table. */
export const LOG_TABLE_DELETIONS: readonly string[] = Object.freeze(['delete_table', 'auto_delete_table']);

/** What a log of one operation adds: `value` for that operation, `0` for any other. */
const logEvent = (operation: string, value: Expr): Document => ({ $cond: [{ $eq: ['$_lop', operation] }, value, 0] });
const identity = (name: string): MeasureDefinition['finalize'] => (a) => a(name);

/**
 * The additive accumulators of the layer: each one is a sum, over the sales (or the lines) of a group, of the expression given.
 * Rows, totals and the `__others__` row are all sums of these, so they always agree.
 */
export const ACCUMULATORS: Readonly<Record<string, Expr>> = Object.freeze({
  // Sales (neither canceled nor parent unless said).
  revenue: normal('$_revenue'),
  sales: normal(1),
  refundAmount: normal('$_refAmount'),
  refundCount: normal('$_refCount'),
  canceledAmount: { $cond: ['$_canceled', '$_total', 0] },
  canceledCount: { $cond: ['$_canceled', 1, 0] },
  taxable: normal({ $subtract: ['$_taxable', '$_refNoTax'] }),
  tax: normal({ $subtract: ['$_tax', '$_refTax'] }),
  cash: normal('$_cash'),
  electronic: normal('$_electronic'),
  cheque: normal('$_cheque'),
  tickets: normal('$_tickets'),
  unpaid: normal('$_unpaid'),
  fidelityCredit: normal('$_credit'),
  receiptDiscount: { $cond: [{ $and: ['$_normal', { $not: ['$_surcharge'] }] }, '$_discount', 0] },
  surcharge: { $cond: [{ $and: ['$_normal', '$_surcharge'] }, '$_discount', 0] },
  lineDiscount: normal('$_lineDisc'),
  discountLines: normal('$_discLines'),
  // Covers are the people served: those of a split bill are counted whole on its parent (its parts have none), the others on the sale.
  covers: { $cond: [{ $or: ['$_normal', { $and: ['$_parent', { $not: ['$_canceled'] }] }] }, '$_covers', 0] },
  coversAmount: normal('$_coversAmount'),
  revenueWithCovers: { $cond: [{ $and: ['$_normal', '$_hasCovers'] }, '$_revenue', 0] },
  tips: normal('$_tips'),
  // The tips given are counted as the quantity of the tip lines (a part of a split bill counts its share).
  tipsCount: normal('$_tipsCount'),
  serviceCharge: normal('$_service'),
  // A sale is discounted when it has at least one of the three forms (a receipt discount that is not a surcharge, a line discount, a discount line): each sale once.
  discountedSales: { $cond: [{ $and: ['$_normal', { $or: [{ $and: [{ $not: ['$_surcharge'] }, { $ne: ['$_discount', 0] }] }, { $ne: ['$_lineDisc', 0] }, { $ne: ['$_discLines', 0] }] }] }, 1, 0] },
  surchargeCount: { $cond: [{ $and: ['$_normal', '$_surcharge', { $ne: ['$_discount', 0] }] }, 1, 0] },
  anomalies: { $cond: [{ $and: ['$_normal', '$_anomaly'] }, 1, 0] },
  paymentAmount: normal('$_pc.a'),
  specificPaymentAmount: normal('$_sp.a'),
  // Documents (fiscal documents of the places, not sales): the amount is the total of the document, as a magnitude.
  creditNotesAmount: { $cond: [{ $eq: ['$type', 'credit-note'] }, { $abs: '$_total' }, 0] },
  creditNotesCount: { $cond: [{ $eq: ['$type', 'credit-note'] }, 1, 0] },
  deferredInvoicesAmount: { $cond: ['$_deferred', { $abs: '$_total' }, 0] },
  deferredInvoicesCount: { $cond: ['$_deferred', 1, 0] },
  // Invoices: one document is one invoice; one payment entry is one `DettaglioPagamento` (an invoice without any gives ONE entry, `null`, worth the total).
  // `_pi` is the index of the entry when the query unwinds the entries without a payment-method dimension: `$lte 0` holds for the first entry, for a document with no entry (`null`)
  // and when there is no unwind at all (missing), so each invoice is counted exactly once whether or not the query expands it. A missing entry contributes 0.
  invoiceCount: { $cond: [{ $and: [{ $eq: ['$type', 'invoice'] }, { $lte: ['$_pi', 0] }] }, 1, 0] },
  invoicePaymentAmount: { $cond: [{ $eq: ['$type', 'invoice'] }, { $ifNull: ['$_pe.a', 0] }, 0] },
  invoicePaymentCount: { $cond: [{ $eq: ['$type', 'invoice'] }, { $ifNull: ['$_pe.n', 0] }, 0] },
  // Lines (already narrowed to the lines that count).
  lineGross: '$_lines.gross',
  quantity: '$_lines.qty',
  lineRevenue: '$_lines.rev',
  lineNet: '$_lines.net',
  averageCost: '$_lines.avgc',
  simpleCost: '$_lines.simc',
  netWithAverageCost: '$_lines.netA',
  netWithSimpleCost: '$_lines.netS',
  commission: '$_lines.comm',
  // Winnings of the games (`pos_gameswin`, already narrowed to the perimeter): the amount is a finite number, a winning is one count.
  winsAmount: '$_wamount',
  winsCount: 1,
  // Logs of the rooms (`logs_rooms`, already narrowed to the perimeter): events counted one by one, amounts of money as the log carries them.
  logQuantityChanges: logEvent('quantity_change', 1),
  logPriceChanges: logEvent('price_change', 1),
  logDeletedProductsSentCount: { $cond: [{ $and: [{ $eq: ['$_lop', 'delete_product'] }, '$_lsent'] }, 1, 0] },
  // The value of a deleted product is its price with tax times the quantity deleted (the legacy counted the price once, whatever the quantity).
  logDeletedProductsSentAmount: { $cond: [{ $and: [{ $eq: ['$_lop', 'delete_product'] }, '$_lsent'] }, { $multiply: ['$_lprice', '$_lqty'] }, 0] },
  logDeletedProductsUnsentCount: { $cond: [{ $and: [{ $eq: ['$_lop', 'delete_product'] }, { $not: ['$_lsent'] }] }, 1, 0] },
  logDeletedProductsUnsentAmount: { $cond: [{ $and: [{ $eq: ['$_lop', 'delete_product'] }, { $not: ['$_lsent'] }] }, { $multiply: ['$_lprice', '$_lqty'] }, 0] },
  // A table is deleted by hand (`delete_table`) or by the system (`auto_delete_table`); it is "sent" when any of its products had been sent.
  logDeletedTablesSentCount: { $cond: [{ $and: [{ $in: ['$_lop', [...LOG_TABLE_DELETIONS]] }, '$_lanysent'] }, 1, 0] },
  logDeletedTablesSentAmount: { $cond: [{ $and: [{ $in: ['$_lop', [...LOG_TABLE_DELETIONS]] }, '$_lanysent'] }, '$_lfinal', 0] },
  logDeletedTablesUnsentCount: { $cond: [{ $and: [{ $in: ['$_lop', [...LOG_TABLE_DELETIONS]] }, { $not: ['$_lanysent'] }] }, 1, 0] },
  logDeletedTablesUnsentAmount: { $cond: [{ $and: [{ $in: ['$_lop', [...LOG_TABLE_DELETIONS]] }, { $not: ['$_lanysent'] }] }, '$_lfinal', 0] },
  logDeletedTablesPrebillingAmount: { $cond: [{ $and: [{ $in: ['$_lop', [...LOG_TABLE_DELETIONS]] }, { $eq: ['$_lstatus', 'PREBILLING'] }] }, '$_lfinal', 0] },
  logDiscountOnTotal: { $cond: [{ $eq: ['$_lop', 'discount_on_total'] }, { $subtract: ['$_lwithout', '$_lfinal'] }, 0] },
  logDeliveryDeletedCount: logEvent('delivery_takeaway_delete', 1),
  logDeliveryDeletedAmount: logEvent('delivery_takeaway_delete', '$_lfinal'),
  logDeliveryDeletedProductsCount: logEvent('delivery_takeaway_delete_product', 1),
  logDeliveryDeletedProductsAmount: logEvent('delivery_takeaway_delete_product', { $multiply: ['$_lprice', '$_lqty'] }),
});

const sale = (accumulator: string): MeasureDefinition => ({ level: 'sale', population: 'normal', accumulators: [accumulator], finalize: identity(accumulator) });
const line = (accumulator: string): MeasureDefinition => ({ level: 'line', population: 'normal', accumulators: [accumulator], finalize: identity(accumulator) });
const win = (accumulator: string): MeasureDefinition => ({ level: 'win', population: 'normal', accumulators: [accumulator], finalize: identity(accumulator) });
const logMeasure = (accumulator: string): MeasureDefinition => ({ level: 'log', population: 'normal', accumulators: [accumulator], finalize: identity(accumulator) });
const documentMeasure = (accumulator: string, documentType: DocumentType): MeasureDefinition => ({ level: 'document', population: 'normal', accumulators: [accumulator], finalize: identity(accumulator), documentType });

/** The closed catalog of measures (step ST1, section 9-duodecies.2-ter). */
export const MEASURES = Object.freeze({
  revenue: sale('revenue'),
  salesCount: { ...sale('sales'), expansionSafe: true },
  averageTicket: { level: 'sale', population: 'normal', accumulators: ['revenue', 'sales'], finalize: (a) => divide(a('revenue'), a('sales')) },
  // Distinct customers (by the id of the copy): not additive, so it has no `expansionSafe` (a sale expanded into several rows would count its customer in each).
  customersCount: sale('customers'),
  refundAmount: sale('refundAmount'),
  refundCount: sale('refundCount'),
  canceledAmount: { ...sale('canceledAmount'), population: 'canceled' },
  canceledCount: { ...sale('canceledCount'), population: 'canceled' },
  taxable: sale('taxable'),
  tax: sale('tax'),
  cash: sale('cash'),
  electronic: sale('electronic'),
  cheque: sale('cheque'),
  tickets: sale('tickets'),
  unpaid: sale('unpaid'),
  // What was actually collected: the revenue less what is still unpaid.
  collected: { level: 'sale', population: 'normal', accumulators: ['revenue', 'unpaid'], finalize: (a) => ({ $subtract: [a('revenue'), a('unpaid')] }) },
  fidelityCredit: sale('fidelityCredit'),
  receiptDiscount: sale('receiptDiscount'),
  surcharge: sale('surcharge'),
  lineDiscount: sale('lineDiscount'),
  discountLines: sale('discountLines'),
  discountedSales: sale('discountedSales'),
  averageDiscount: {
    level: 'sale',
    population: 'normal',
    accumulators: ['receiptDiscount', 'lineDiscount', 'discountLines', 'discountedSales'],
    finalize: (a) => divide({ $add: [a('receiptDiscount'), a('lineDiscount'), a('discountLines')] }, a('discountedSales')),
  },
  surchargeCount: sale('surchargeCount'),
  discount: { level: 'sale', population: 'normal', accumulators: ['receiptDiscount', 'lineDiscount', 'discountLines'], finalize: (a) => ({ $add: [a('receiptDiscount'), a('lineDiscount'), a('discountLines')] }) },
  covers: sale('covers'),
  revenueWithCovers: sale('revenueWithCovers'),
  coversAmount: sale('coversAmount'),
  averagePerCover: { level: 'sale', population: 'normal', accumulators: ['revenueWithCovers', 'covers'], finalize: (a) => divide(a('revenueWithCovers'), a('covers')) },
  tips: sale('tips'),
  tipsCount: sale('tipsCount'),
  serviceCharge: sale('serviceCharge'),
  paymentAnomalies: sale('anomalies'),
  paymentAmount: { ...sale('paymentAmount'), expansionSafe: true, requires: 'paymentChannel' },
  specificPaymentAmount: { ...sale('specificPaymentAmount'), expansionSafe: true, requires: 'specificPayment' },
  creditNotesAmount: documentMeasure('creditNotesAmount', 'credit-note'),
  creditNotesCount: documentMeasure('creditNotesCount', 'credit-note'),
  deferredInvoicesAmount: documentMeasure('deferredInvoicesAmount', 'invoice'),
  deferredInvoicesCount: documentMeasure('deferredInvoicesCount', 'invoice'),
  // `invoiceCount` counts each invoice once (the first of its entries), so it is not safe on `invoicePaymentMethod` (a count per payment method is ambiguous), but it is exact next to the per-entry measures.
  invoiceCount: { ...documentMeasure('invoiceCount', 'invoice'), oncePerDocument: true },
  invoicePaymentAmount: { ...documentMeasure('invoicePaymentAmount', 'invoice'), expansionSafe: true, perEntry: true },
  invoicePaymentCount: { ...documentMeasure('invoicePaymentCount', 'invoice'), expansionSafe: true, perEntry: true },
  lineGross: line('lineGross'),
  quantity: line('quantity'),
  lineRevenue: line('lineRevenue'),
  lineNet: line('lineNet'),
  // The tax of the lines: what the lines were sold for less their taxable amount (exact: both are sums of the same lines).
  lineTax: { level: 'line', population: 'normal', accumulators: ['lineRevenue', 'lineNet'], finalize: (a) => ({ $subtract: [a('lineRevenue'), a('lineNet')] }) },
  averageCost: line('averageCost'),
  simpleCost: line('simpleCost'),
  marginAverage: { level: 'line', population: 'normal', accumulators: ['netWithAverageCost', 'averageCost'], finalize: (a) => ({ $subtract: [a('netWithAverageCost'), a('averageCost')] }) },
  marginSimple: { level: 'line', population: 'normal', accumulators: ['netWithSimpleCost', 'simpleCost'], finalize: (a) => ({ $subtract: [a('netWithSimpleCost'), a('simpleCost')] }) },
  lineNetWithAverageCost: line('netWithAverageCost'),
  lineNetWithSimpleCost: line('netWithSimpleCost'),
  commission: line('commission'),
  winsAmount: win('winsAmount'),
  winsCount: win('winsCount'),
  logQuantityChanges: logMeasure('logQuantityChanges'),
  logPriceChanges: logMeasure('logPriceChanges'),
  logDeletedProductsSentCount: logMeasure('logDeletedProductsSentCount'),
  logDeletedProductsSentAmount: logMeasure('logDeletedProductsSentAmount'),
  logDeletedProductsUnsentCount: logMeasure('logDeletedProductsUnsentCount'),
  logDeletedProductsUnsentAmount: logMeasure('logDeletedProductsUnsentAmount'),
  logDeletedTablesSentCount: logMeasure('logDeletedTablesSentCount'),
  logDeletedTablesSentAmount: logMeasure('logDeletedTablesSentAmount'),
  logDeletedTablesUnsentCount: logMeasure('logDeletedTablesUnsentCount'),
  logDeletedTablesUnsentAmount: logMeasure('logDeletedTablesUnsentAmount'),
  logDeletedTablesPrebillingAmount: logMeasure('logDeletedTablesPrebillingAmount'),
  logDiscountOnTotal: logMeasure('logDiscountOnTotal'),
  logDeliveryDeletedCount: logMeasure('logDeliveryDeletedCount'),
  logDeliveryDeletedAmount: logMeasure('logDeliveryDeletedAmount'),
  logDeliveryDeletedProductsCount: logMeasure('logDeliveryDeletedProductsCount'),
  logDeliveryDeletedProductsAmount: logMeasure('logDeliveryDeletedProductsAmount'),
} as const satisfies Record<string, MeasureDefinition>);

/** A measure name of the catalog. */
export type MeasureName = keyof typeof MEASURES;

/** The names of the measures. */
export const MEASURE_NAMES = Object.freeze(Object.keys(MEASURES) as MeasureName[]);

/** How a dimension multiplies the sales before they are grouped. */
export type Expansion = 'paymentChannel' | 'specificPayment' | 'category' | 'invoicePayment';

/** A dimension: the fields it adds to the group key (the first one is its value) and an optional copied name. */
export interface DimensionDefinition {
  readonly level: Level;
  /** Time dimension: the default order of its rows is ascending. */
  readonly temporal?: true;
  /** Usable with the measures of the document level (the documents have a place, a company and a date, nothing else of a sale). */
  readonly document?: true;
  /** Usable with the measures of the win level (the winnings have a place, a date and a game, not the rest of a sale). */
  readonly win?: true;
  /** Usable with the measures of the log level (the logs of the rooms have a place, a date and the user who did the operation). */
  readonly log?: true;
  /** The sale (or the invoice) becomes several rows (one per payment channel, specific payment, category or invoice payment entry). */
  readonly expansion?: Expansion;
  /** Output fields and the expressions that read them; the first one is the value of the dimension. */
  readonly fields: (context: DimensionContext) => Readonly<Record<string, Expr>>;
  /** Name copied in the sale, shown with the value. */
  readonly label?: (context: DimensionContext) => Expr;
  /** The label comes from a reference read once per request instead (place, company, category). */
  readonly namedBy?: 'place' | 'company' | 'category' | 'paymentType' | 'posTerminal' | 'room' | 'user' | 'winProduct';
  /**
   * Fields copied from the lines beside the value of the dimension, not part of the group key: the smallest non-null text of the group (so the same
   * whatever the slices), `null` (left out of the row) when there is none. A field the dimension also lists in {@link DimensionDefinition.fields} would split the groups.
   */
  readonly extras?: (context: DimensionContext) => Readonly<Record<string, Expr>>;
  /** Document level only: the dimension reads invoices, so a query that uses it reads no other measure than those of invoices. */
  readonly documentType?: DocumentType;
}

/** Expression of the time slot of the local hour `$_lh` (a label `HH:00-HH:00`, `null` when no slot has the hour). */
function timeSlotOf(configured: readonly TimeSlot[]): Expr {
  // The end is the INCLUSIVE last hour: the label closes the slot at the next full hour (`24:00` for the last one of the day, as the backend shows it).
  const hh = (hour: number): string => String(hour).padStart(2, '0');
  // A group that has none uses the default four. The slots may overlap in old data: the first that matches wins ($switch). A sale in no slot is `null`.
  const slots = configured.length === 0 ? DEFAULT_TIME_SLOTS : configured;
  return {
    $switch: {
      branches: slots.map(({ start, end }) => ({
        case: start <= end ? { $and: [{ $gte: ['$_lh', start] }, { $lte: ['$_lh', end] }] } : { $or: [{ $gte: ['$_lh', start] }, { $lte: ['$_lh', end] }] },
        then: `${hh(start)}:00-${hh(end + 1)}:00`,
      })),
      default: null,
    },
  };
}

/** Expression of the kind of a line from the category ids that have one: the deepest category of its path that has a kind wins. */
function deepestKind(kinds: ReadonlyArray<readonly [string, readonly string[]]>, initial: string | null): Expr {
  return {
    $reduce: {
      input: '$_lines.cats',
      initialValue: initial,
      in: kinds.reduceRight<Expr>((otherwise, [kind, ids]) => ({ $cond: [{ $in: ['$$this', [...ids]] }, kind, otherwise] }), '$$value'),
    },
  };
}

/** Value of the `customer` dimension for a sale whose customer copy has no id. */
export const UNREGISTERED_CUSTOMER = 'unregistered';

/** Longest copied text kept by the pipeline, in characters. */
export const COPIED_TEXT_CHARS = 200;

/** The first {@link COPIED_TEXT_CHARS} characters of a text, `null` staying `null` (`$substrCP` would make it an empty text). */
const cutText = (expression: Expr): Expr => ({ $let: { vars: { v: expression }, in: { $cond: [{ $eq: ['$$v', null] }, null, { $substrCP: ['$$v', 0, COPIED_TEXT_CHARS] }] } } });

/** Expression of the Monday (`YYYY-MM-DD`) of the ISO week of the accounting day `$_day`, from its ISO weekday `$_wd`. */
const WEEK_START: Expr = {
  $dateToString: { format: '%Y-%m-%d', date: { $dateSubtract: { startDate: { $dateFromString: { dateString: '$_day', format: '%Y-%m-%d' } }, unit: 'day', amount: { $subtract: ['$_wd', 1] } } } },
};

/** Expression of the month (`YYYY-MM`) of the accounting day `$_day`. */
const MONTH_OF_DAY: Expr = { $substrCP: ['$_day', 0, 7] };

const field = (name: string, expression: Expr): ((context: DimensionContext) => Readonly<Record<string, Expr>>) => () => ({ [name]: expression });

/** The closed catalog of dimensions (step ST1, section 9-duodecies.2-ter). */
export const DIMENSIONS = Object.freeze({
  day: { level: 'sale', temporal: true, document: true, win: true, log: true, fields: field('day', '$_day') },
  // The Monday of the ISO week and the month of the accounting day of the place (the same day as `day`, so a week or a month is cut where the place's day is cut).
  week: { level: 'sale', temporal: true, document: true, win: true, log: true, fields: field('week', WEEK_START) },
  month: { level: 'sale', temporal: true, document: true, win: true, log: true, fields: field('month', MONTH_OF_DAY) },
  hour: { level: 'sale', temporal: true, document: true, win: true, fields: field('hour', '$_lh') },
  weekday: { level: 'sale', temporal: true, document: true, win: true, log: true, fields: field('weekday', '$_wd') },
  timeSlot: { level: 'sale', temporal: true, fields: (context) => ({ timeSlot: timeSlotOf(context.timeSlots) }) },
  company: { level: 'sale', document: true, win: true, log: true, fields: field('company', text('$companyId')), namedBy: 'company' },
  place: { level: 'sale', document: true, win: true, log: true, fields: field('place', '$_pid'), namedBy: 'place' },
  // The name of an operator (and whether he is hidden in the statistics) comes from the users of the group, read once per request.
  operator: { level: 'sale', log: true, fields: field('operator', text('$userId')), namedBy: 'user' },
  // Who opened the table and who took the delivery: users of the group like the operator (the ids of the sale's `table.userId` and `delivery.userId`).
  tableUser: { level: 'sale', fields: field('tableUser', text('$table.userId')), namedBy: 'user' },
  deliveryUser: { level: 'sale', fields: field('deliveryUser', text('$delivery.userId')), namedBy: 'user' },
  device: { level: 'sale', fields: field('device', text('$device.settings.id')), label: () => text('$device.settings.name') },
  documentType: { level: 'sale', fields: field('documentType', '$_doc') },
  channel: { level: 'sale', fields: field('channel', '$_ch') },
  // The payment type of the sale (the channel the till wrote); its name comes from the current configuration of the places.
  paymentType: { level: 'sale', fields: field('paymentType', text('$paymentTypeId')), namedBy: 'paymentType' },
  orderType: { level: 'sale', fields: field('orderType', text('$delivery.type')) },
  // How the order was taken, one value per sale (the priority of `channel`: delivery, reservation, table, counter) with a delivery told apart by its type.
  // `delivery.type` counts only when the sale has a delivery date (a type is stored on sales that are not deliveries too).
  orderChannel: {
    level: 'sale',
    fields: field('orderChannel', {
      $switch: {
        branches: [
          {
            case: { $eq: [{ $type: '$delivery.date' }, 'date'] },
            then: { $switch: { branches: [{ case: { $eq: ['$delivery.type', 'delivery'] }, then: 'delivery' }, { case: { $eq: ['$delivery.type', 'pickup'] }, then: 'pickup' }, { case: { $eq: ['$delivery.type', 'eatHere'] }, then: 'eatHere' }], default: 'deliveryOther' } },
          },
          { case: { $eq: [{ $type: '$reservation.date' }, 'date'] }, then: 'reservation' },
          { case: { $eq: [{ $type: '$table' }, 'object'] }, then: 'table' },
        ],
        default: 'counter',
      },
    }),
  },
  // The name of a room comes from the rooms configured in the places.
  room: { level: 'sale', fields: field('room', text('$table.originalTable.roomId')), namedBy: 'room' },
  // `null` is NO customer (no copy in the sale); `'unregistered'` is a copy WITHOUT id (a customer created on the fly at the till): the two are told apart.
  // The label is the copied name, only when the copy has an id (a row of `'unregistered'` gathers different people: no name belongs to it).
  customer: {
    level: 'sale',
    fields: field('customer', { $ifNull: ['$_cid', { $cond: [{ $eq: [{ $type: '$customer' }, 'object'] }, UNREGISTERED_CUSTOMER, null] }] }),
    label: () => ({
      $let: {
        // the copied texts are cut to 200 characters before anything is joined or compared: a name of any size costs the same
        vars: { co: cutText(clearText('$customer.companyName')), fn: cutText(clearText('$customer.name')), sn: cutText(clearText('$customer.surname')) },
        in: {
          $let: {
            vars: { full: { $trim: { input: { $concat: [{ $ifNull: ['$$fn', ''] }, ' ', { $ifNull: ['$$sn', ''] }] } } } },
            in: { $cond: [{ $eq: ['$_cid', null] }, null, { $cond: [{ $ne: ['$$co', null] }, '$$co', { $cond: [{ $eq: ['$$full', ''] }, null, '$$full'] }] }] },
          },
        },
      },
    }),
  },
  // An empty id is no terminal; the name comes from the current configuration of the places.
  posTerminal: { level: 'sale', fields: field('posTerminal', lets([['t', text('$posTerminalId')]], { $cond: [{ $eq: ['$$t', ''] }, null, '$$t'] })), namedBy: 'posTerminal' },
  paymentChannel: { level: 'sale', expansion: 'paymentChannel', fields: field('paymentChannel', '$_pc.k') },
  specificPayment: { level: 'sale', expansion: 'specificPayment', fields: () => ({ specificPayment: '$_sp.name', specificPaymentType: '$_sp.type' }) },
  // The payment methods of an invoice (`MPxx` of each `DettaglioPagamento`; `null` for an invoice that has none or a code that is not one) and its type (`TDxx`).
  invoicePaymentMethod: { level: 'document', document: true, expansion: 'invoicePayment', documentType: 'invoice', fields: field('invoicePaymentMethod', '$_pe.m') },
  invoiceType: { level: 'document', document: true, documentType: 'invoice', fields: field('invoiceType', '$_dt') },
  product: {
    level: 'line',
    // A free product (no id: seats, tip, service...) is told apart by its code.
    fields: field('product', { $ifNull: ['$_lines.pid', { $concat: ['code:', { $ifNull: ['$_lines.code', ''] }] }] }),
    label: (context) => ({
      $let: {
        vars: { c: '$_lines.code', n: localizedText('$_lines.name', context.lang) },
        in: { $cond: [{ $and: [{ $ne: ['$$c', null] }, { $ne: ['$$n', null] }] }, { $concat: ['$$c', ' - ', '$$n'] }, { $ifNull: ['$$n', '$$c'] }] },
      },
    }),
    // The code and the name as the sale copied them, to show in two columns.
    extras: (context) => ({ productCode: '$_lines.code', productName: localizedText('$_lines.name', context.lang) }),
  },
  category: { level: 'line', expansion: 'category', fields: () => ({ category: '$_lines.cats', categoryLevel: '$_cl' }), namedBy: 'category' },
  rootCategory: { level: 'line', fields: field('rootCategory', { $arrayElemAt: ['$_lines.cats', 0] }), namedBy: 'category' },
  department: { level: 'line', fields: field('department', '$_lines.dep') },
  productType: { level: 'line', fields: field('productType', '$_lines.ptype') },
  sentBy: { level: 'line', fields: field('sentBy', '$_lines.sentBy'), namedBy: 'user' },
  taxRate: { level: 'line', fields: field('taxRate', '$_lines.rate') },
  productKind: {
    level: 'line',
    fields: (context) => ({
      productKind: deepestKind(
        [
          ['food', context.categories.foodIds],
          ['beverage', context.categories.beverageIds],
        ],
        'other',
      ),
    }),
  },
  // The game a winning is for (the product id as text, `null` when the winning names none); its name comes from the current catalog.
  winProduct: { level: 'win', win: true, fields: field('winProduct', '$_wpid'), namedBy: 'winProduct' },
  tgmKind: { level: 'line', fields: (context) => ({ tgmKind: deepestKind(Object.entries(context.categories.tgmIds), null) }) },
} as const satisfies Record<string, DimensionDefinition>);

/**
 * The names of the extra fields of a dimension (see {@link DimensionDefinition.extras}).
 *
 * @param name A dimension of the catalog.
 * @returns The field names, `[]` when it has none.
 */
export function extraFieldsOf(name: DimensionName): string[] {
  return Object.keys((dimensionOf(name).extras ?? (() => ({})))({ lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } }));
}

/** A dimension name of the catalog. */
export type DimensionName = keyof typeof DIMENSIONS;

/** The names of the dimensions. */
export const DIMENSION_NAMES = Object.freeze(Object.keys(DIMENSIONS) as DimensionName[]);

/** Dimensions that need the categories of the catalog (names or kinds). */
export const CATEGORY_DIMENSIONS: readonly DimensionName[] = ['category', 'rootCategory', 'productKind', 'tgmKind'];

/**
 * The definition of a dimension as the generic type.
 *
 * @param name A dimension of the catalog.
 * @returns Its definition.
 */
export function dimensionOf(name: DimensionName): DimensionDefinition {
  return DIMENSIONS[name];
}

/**
 * The definition of a measure as the generic type.
 *
 * @param name A measure of the catalog.
 * @returns Its definition.
 */
export function measureOf(name: MeasureName): MeasureDefinition {
  return MEASURES[name];
}
