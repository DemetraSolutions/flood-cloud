import { object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/**
 * Query of `GET /v1/groups/{groupId}/receipts-invoices` and of its `.xlsx` (step DOC11a): the month (`YYYY-MM`, 2020 to 2099) is required, the company and the place can only narrow the perimeter of the caller. Unknown parameters are refused.
 */
export const receiptsInvoicesQuery = object({
  month: string({ min: 7, max: 7, normalize: false, pattern: /^20\d{2}-(0[1-9]|1[0-2])$/ }),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
});

/** Validated query of the report. */
export type ReceiptsInvoicesQuery = Infer<typeof receiptsInvoicesQuery>;
