import { array, enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { paymentsSchema, MAX_SOURCES } from '../documents/documents.write.schemas.ts';

/**
 * The query and the body of the tool of the deferred and summary invoices (`doc/Tasks.md` step DOC12a): the candidates (receipts, charges or delivery notes still to be invoiced, grouped by company and customer) and the creation, in one request, of a `TD24` invoice for each group.
 *
 * @module
 */

/** The three kinds of source the tool gathers: the receipts and the charges that were not collected, and the delivery notes. */
export const DEFERRED_SOURCES = ['receipts', 'charges', 'deliveries'] as const;

/** A kind of source of a deferred invoice. */
export type DeferredSource = (typeof DEFERRED_SOURCES)[number];

/** Most groups a page of candidates has. */
export const CANDIDATES_MAX_LIMIT = 50;

/** Groups a page of candidates has when the request does not say. */
export const CANDIDATES_DEFAULT_LIMIT = 20;

/** Most groups one request creates an invoice for. */
export const MAX_BATCH_GROUPS = 20;

/** Longest period the candidates cover, in years: the whole collection is never read. */
const MAX_PERIOD_YEARS = 1;

/** The filters shared by the candidates and by their exports. */
const candidatesFilters = {
  source: enumOf(DEFERRED_SOURCES),
  from: isoDate(),
  to: isoDate(),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  contactId: optional(objectId()),
};

/** `to` must be after `from`. */
const toAfterFrom = (query: { readonly from: Date; readonly to: Date }): string[] => (query.to.getTime() <= query.from.getTime() ? ['to'] : []);

/** The period is at most {@link MAX_PERIOD_YEARS} year. */
const withinMaxPeriod = (query: { readonly from: Date; readonly to: Date }): string[] => {
  const limit = new Date(query.from);
  limit.setUTCFullYear(limit.getUTCFullYear() + MAX_PERIOD_YEARS);
  return query.to.getTime() > limit.getTime() ? ['to'] : [];
};

/**
 * Query of `GET /v1/groups/{groupId}/deferred-invoices/candidates`: the source, a bounded period (`from` inclusive, `to` exclusive, both required, at most one year), the optional narrowing by company, point of sale and customer, and the pagination by group. Unknown parameters are refused.
 */
export const candidatesQuery = refine(
  refine(
    object({ ...candidatesFilters, limit: optional(integerString({ min: 1, max: CANDIDATES_MAX_LIMIT })), cursor: optional(string({ min: 1, max: 200, normalize: false })) }),
    toAfterFrom,
    'incorrect',
  ),
  withinMaxPeriod,
  'maximum',
);

/** Query of `GET /v1/groups/{groupId}/deferred-invoices/candidates.csv` and `.xlsx`: the same filters and period as the candidates, without the pagination (the file has every group). */
export const candidatesExportQuery = refine(refine(object(candidatesFilters), toAfterFrom, 'incorrect'), withinMaxPeriod, 'maximum');

/** Validated query of the export of the candidates. */
export type CandidatesExportQuery = Infer<typeof candidatesExportQuery>;

/** Validated query of the candidates. */
export type CandidatesQuery = Infer<typeof candidatesQuery>;

/** One invoice to make: the sources of one company and one customer, and what the invoice needs that the sources do not say. */
const groupSchema = object({
  companyId: objectId(),
  contactId: objectId(),
  /** The delivery notes, receipts or charges to gather, from 1 to {@link MAX_SOURCES}. */
  ids: array(objectId(), { min: 1, max: MAX_SOURCES }),
  /** The point of sale of the invoice (its sectional, its time zone and its warehouse): the one of the sources when they have a single one. */
  placeId: optional(objectId()),
  /** One of the sectionals of the company: the one of the point of sale when absent. */
  prefixSuffix: optional(string({ min: 1, max: 50, normalize: false })),
  /** The date of the invoice: now when absent. */
  date: optional(isoDate()),
  /** How the customer pays: the conditions and the way of payment of the customer when absent. */
  payments: optional(paymentsSchema),
});

/** An id named twice, in one group or in two: the path of the second one. */
const repeatedIds = (body: { readonly groups: readonly { readonly ids: readonly { toHexString(): string }[] }[] }): string[] => {
  const seen = new Set<string>();
  return body.groups.flatMap((group, groupIndex) => group.ids.flatMap((id, index) => (seen.size === seen.add(id.toHexString()).size ? [`groups.${String(groupIndex)}.ids.${String(index)}`] : [])));
};

/** Body of `POST /v1/groups/{groupId}/deferred-invoices`: the kind of source and from 1 to {@link MAX_BATCH_GROUPS} groups. Unknown fields are refused; a source named twice is `422` `incorrect` with its path. */
export const deferredInvoicesBody = refine(object({ source: enumOf(DEFERRED_SOURCES), groups: array(groupSchema, { min: 1, max: MAX_BATCH_GROUPS }) }), repeatedIds, 'incorrect');

/** Validated body of the creation of the invoices. */
export type DeferredInvoicesBody = Infer<typeof deferredInvoicesBody>;

/** A group of a validated body. */
export type DeferredInvoiceGroup = DeferredInvoicesBody['groups'][number];

/** Largest body of the creation: 20 groups of 100 ids with their payments. */
export const DEFERRED_BODY_LIMIT = '128kb';

/** Most sales one selection names. */
export const MAX_SELECTION_IDS = 100;

/**
 * Body of `POST /v1/groups/{groupId}/deferred-invoices/from-sales`: 1 to {@link MAX_SELECTION_IDS} receipts and charges (repeated ids are processed once) and, optionally, what the invoices have in common: the point of sale, the sectional and the date. Unknown fields are
 * refused.
 */
export const fromSalesBody = object({
  ids: array(objectId(), { min: 1, max: MAX_SELECTION_IDS }),
  placeId: optional(objectId()),
  prefixSuffix: optional(string({ min: 1, max: 50, normalize: false })),
  date: optional(isoDate()),
});

/** Validated body of the creation from a selection of sales. */
export type FromSalesBody = Infer<typeof fromSalesBody>;

/** Largest body of the creation from a selection: 100 ids with three short fields. */
export const FROM_SALES_BODY_LIMIT = '16kb';
