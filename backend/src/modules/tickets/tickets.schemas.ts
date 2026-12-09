import { integerString, isoDate, object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { withPeriodRules } from '../sales/sales.schemas.ts';

/** Largest page of the sales paid with meal vouchers. */
export const TICKETS_MAX_LIMIT = 100;

/** Default page of the sales paid with meal vouchers. */
export const TICKETS_DEFAULT_LIMIT = 20;

/** The filters of the report: the period (required, at most one year), the company and the place (inside the perimeter of the role) and the supplier of the vouchers (the `id` the till wrote in the sale, as the company lists it in its issuers). */
const filters = {
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  from: optional(isoDate()),
  to: optional(isoDate()),
  supplierId: optional(string({ min: 1, max: 64, pattern: /^[A-Za-z0-9._:-]+$/, normalize: false })),
};

/** Query of `GET /v1/groups/{groupId}/tickets/summary`: the filters, with no pagination. Unknown parameters are refused. */
export const ticketsSummaryQuery = withPeriodRules(object({ ...filters }));

/** Validated query of the summary of the tickets. */
export type TicketsSummaryQuery = Infer<typeof ticketsSummaryQuery>;

/** Query of `GET /v1/groups/{groupId}/tickets`: the same filters and the cursor pagination. */
export const ticketsQuery = withPeriodRules(object({ limit: optional(integerString({ min: 1, max: TICKETS_MAX_LIMIT })), cursor: optional(string({ min: 1, max: 100, normalize: false })), ...filters }));

/** Validated query of the sales paid with meal vouchers. */
export type TicketsQuery = Infer<typeof ticketsQuery>;
