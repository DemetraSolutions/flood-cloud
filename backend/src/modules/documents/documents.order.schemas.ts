import { object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { trackedLinesBody } from './documents.tracking.ts';

/** Largest body of `POST .../stock-load`: two optional ids and, for the lines of products tracked by lot or by serial number, their lots and serial numbers (the limit of a manual load). */
export const STOCK_LOAD_BODY_LIMIT = '256kb';

/**
 * The body of `POST /v1/groups/{groupId}/documents/{documentId}/stock-load` (`doc/Tasks.md` step DOC8a): where the goods go and with which warehouse rule, both optional. Without `storageId` the order's own warehouse is used (the one chosen when it was written, else the warehouse of the
 * cash desks of its point of sale); without `warehouseRuleId` the order's own rule, else the default load rule for suppliers of the group. Unknown keys are refused.
 */
export const stockLoadBody = object({
  storageId: optional(objectId()),
  warehouseRuleId: optional(string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false })),
  lines: optional(trackedLinesBody()),
});

/** A validated body of the load of a supplier order. */
export type StockLoadBody = Infer<typeof stockLoadBody>;
