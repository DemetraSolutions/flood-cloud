import type { ObjectId } from 'mongodb';
import { array, enumOf, integerString, isoDate, object, objectId, optional, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { orderedQueryShape } from '../../shared/http/ordered-list.ts';
import { SALES_LIST } from './sales.list.ts';

/** Largest page of the sales table. */
export const SALES_MAX_LIMIT = 100;

/** Default page of the sales table. */
export const SALES_DEFAULT_LIMIT = 20;

/** The kinds of receipt a request may filter by (`partitioned`, the parent bill of a split table, is never listed nor counted). */
export const SALE_RECEIPT_TYPES = ['receipt', 'invoice', 'charge'] as const;

/** The fiscal states a request may filter by: `none` is a sale that was neither canceled nor refunded. */
export const SALE_FISCAL_STATES = ['none', 'canceled', 'refunded'] as const;

/** Whether the sales that are not fiscal (the "Preventivo" of the legacy) are left out (the default) or listed too. */
export const SALE_NON_FISCAL_MODES = ['exclude', 'include'] as const;

/** The ways a sale was paid a request may filter by (step DOC9a): the sales with something paid that way (the payment fields of the legacy sale). */
export const SALE_PAYMENTS = ['cash', 'electronic', 'cheque', 'tickets', 'prepaid'] as const;

/** The field of the sale each way of payment is kept in. */
export const SALE_PAYMENT_FIELDS: Readonly<Record<(typeof SALE_PAYMENTS)[number], string>> = Object.freeze({
  cash: 'cashAmount',
  electronic: 'electronicAmount',
  cheque: 'chequeAmount',
  tickets: 'ticketsAmount',
  prepaid: 'paymentDiscountAmount',
});

/** An amount written with at most two decimals (`12`, `12.5`, `-0.05`). */
const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;

/** An amount in a query string, as a number. Shared with the documents table (`totalMin`, `totalMax`). */
export const amountQuery = (): Schema<number, false> =>
  transform(
    string({ min: 1, max: 16, pattern: AMOUNT, normalize: false }),
    (text) => Number(text),
    'format',
  );

/** A text filter on a name kept in the sale (the room of a charge, the table): at most 100 characters, matched exactly. */
const nameFilter = () => string({ min: 1, max: 100, trim: true });

/** The filters the table, its summary and the customer purchases share. */
const filters = {
  contactId: optional(objectId()),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  from: optional(isoDate()),
  to: optional(isoDate()),
  receiptType: optional(enumOf(SALE_RECEIPT_TYPES)),
  fiscalState: optional(enumOf(SALE_FISCAL_STATES)),
  unpaid: optional(enumOf(['true'] as const)),
  invoiced: optional(enumOf(['true'] as const)),
  nonFiscal: optional(enumOf(SALE_NON_FISCAL_MODES)),
  // Step DOC9a: the filters of the pages of the receipts and of the charges.
  userId: optional(objectId()),
  payment: optional(enumOf(SALE_PAYMENTS)),
  reportNumber: optional(integerString({ min: 0, max: 999_999_999 })),
  receiptNumber: optional(integerString({ min: 0, max: 999_999_999 })),
  totalMin: optional(amountQuery()),
  totalMax: optional(amountQuery()),
  room: optional(nameFilter()),
  table: optional(nameFilter()),
  invoiceable: optional(enumOf(['true'] as const)),
};

/** The longest period a read without a customer may cover, in years. */
const MAX_PERIOD_YEARS = 1;

/** The filters the rules between the filters look at. */
interface Period {
  readonly contactId?: ObjectId;
  readonly from?: Date;
  readonly to?: Date;
}

/** A read without a customer needs a bounded period: `from` and `to` are both required then (the whole collection is never read). */
const periodRequired = (value: Period): string[] => (value.contactId !== undefined ? [] : [value.from === undefined ? 'from' : null, value.to === undefined ? 'to' : null].filter((field): field is string => field !== null));

/** The period runs forward: `to` is after `from`. */
const periodOrdered = (value: Period): string[] => (value.from !== undefined && value.to !== undefined && value.to.getTime() <= value.from.getTime() ? ['to'] : []);

/** Without a customer the period is at most one year long. */
const periodShort = (value: Period): string[] => {
  if (value.contactId !== undefined || value.from === undefined || value.to === undefined) {
    return [];
  }
  const limit = new Date(value.from);
  limit.setUTCFullYear(limit.getUTCFullYear() + MAX_PERIOD_YEARS);
  return value.to.getTime() > limit.getTime() ? ['to'] : [];
};

/** Adds the rules between the filters to a query schema (the first problem found stops the others). */
export function withPeriodRules<T extends Period>(schema: Schema<T, false>): Schema<T, false> {
  return refine(refine(refine(schema, periodRequired, 'required'), periodOrdered, 'incorrect'), periodShort, 'maximum');
}

/** The filters the rules of the sales table look at. */
interface Ruled extends Period {
  readonly receiptType?: (typeof SALE_RECEIPT_TYPES)[number] | undefined;
  readonly totalMin?: number | undefined;
  readonly totalMax?: number | undefined;
  readonly room?: string | undefined;
}

/** The range of the total runs forward: `totalMax` is not under `totalMin`. */
const totalOrdered = (value: Ruled): string[] => (value.totalMin !== undefined && value.totalMax !== undefined && value.totalMax < value.totalMin ? ['totalMax'] : []);

/** The room is a field of the charges only (the hotel of the legacy): asking for it on any other kind of sale, or on all of them, is not allowed. */
const roomOfChargesOnly = (value: Ruled): string[] => (value.room !== undefined && value.receiptType !== 'charge' ? ['room'] : []);

/** The rules of the sales table, its summary and its CSV: the period ones, the range of the total and the room of the charges. */
function withSalesRules<T extends Ruled>(schema: Schema<T, false>): Schema<T, false> {
  return refine(refine(withPeriodRules(schema), totalOrdered, 'incorrect'), roomOfChargesOnly, 'notAllowed');
}

/** Query of `GET /v1/groups/{groupId}/sales`: the filters and the cursor pagination. Unknown parameters are refused. */
export const salesQuery = withSalesRules(
  object({
    limit: optional(integerString({ min: 1, max: SALES_MAX_LIMIT })),
    ...orderedQueryShape(SALES_LIST),
    ...filters,
  }),
);

/** Validated query of the sales table. */
export type SalesQuery = Infer<typeof salesQuery>;

/** Query of `GET /v1/groups/{groupId}/sales/summary`: the same filters, with no pagination. */
export const salesSummaryQuery = withSalesRules(object({ ...filters }));

/** Query of `GET /v1/groups/{groupId}/sales.csv` (step DOC9a): the same filters, with no pagination (the whole result is exported, up to the limit of the export). */
export const salesCsvQuery = withSalesRules(object({ ...filters }));

/** Validated query of the CSV export of the sales. */
export type SalesCsvQuery = Infer<typeof salesCsvQuery>;

/** Validated query of the summary. */
export type SalesSummaryQuery = Infer<typeof salesSummaryQuery>;

/** The filters both reads share, after validation. */
export type SalesFilters = SalesSummaryQuery;

/** Query of `GET /v1/groups/{groupId}/sales/{saleId}`: only `nonFiscal`, the signal of the UM mode (a sale that is not fiscal is `404` without `include`). */
export const saleQuery = object({ nonFiscal: optional(enumOf(SALE_NON_FISCAL_MODES)) });

/** Validated query of one sale. */
export type SaleQuery = Infer<typeof saleQuery>;

/** Path of `GET /v1/groups/{groupId}/sales/{saleId}`; the group was already verified by the route. */
export const saleParams = object({ saleId: objectId() }, { allowUnknown: true });

/** Validated path of one sale. */
export type SaleParams = Infer<typeof saleParams>;

/** Most sales one bulk reset of the "invoiced" state names. */
export const MAX_RESET_MANY = 100;

/** Body of `POST /v1/groups/{groupId}/sales/invoicing-reset`: 1 to {@link MAX_RESET_MANY} ids, nothing else; repeated ids are processed once. */
export const resetManyBody = object({ ids: array(objectId(), { min: 1, max: MAX_RESET_MANY }) });

/** Validated body of the bulk reset. */
export type ResetManyBody = Infer<typeof resetManyBody>;

/** Largest body of the bulk reset: 100 ids of 24 characters. */
export const RESET_MANY_BODY_LIMIT = '8kb';
