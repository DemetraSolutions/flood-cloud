import express from 'express';
import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateQuery } from '../../shared/validation/middleware.ts';
import { acceptPassive, passiveUpload } from '../documents/documents.passive.upload.ts';
import type { WarehouseSupplyController } from './warehouse-supply.controller.ts';
import { REORDER_ORDER_BODY_LIMIT, WAREHOUSE_LOAD_PREVIEWS_SEGMENT, WAREHOUSE_REORDER_SEGMENT, reorderOrderBody, reorderQuery } from './warehouse-supply.schemas.ts';

/**
 * The check that the caller may also write documents, which the supplier order of a reorder is (`403 FORBIDDEN` otherwise). It runs before the body is validated.
 *
 * @param _req The request.
 * @param res The response.
 * @param next Continues.
 */
export const requireDocumentsWrite: RequestHandler = (_req, res, next) => {
  if (!hasPermission(res.locals.auth!, 'documents:write')) {
    throw new AppError('FORBIDDEN');
  }
  next();
};

/**
 * The routes of the supply side of the warehouse (`doc/Tasks.md` step MG7), on `/v1` and only in a group with the warehouse module on (`403 FEATURE_DISABLED` otherwise, whatever the role): the load prefilled from the electronic invoice of a supplier (a `multipart/form-data` upload of one
 * `.xml` or `.xml.p7m` file, with the limits and the refusals of the preview of the passive invoices and the rate limit of the preview of the documents; it writes nothing and needs `warehouse:write`), the proposal of what to reorder (`warehouse:read`) and the supplier order made of the lines chosen (`warehouse:read` and
 * `documents:write`, `Idempotency-Key` required). A company administrator reads and writes what is in his companies, a place administrator what is in his points of sale; the server decides it, never the request. Not open to a store key (the default) and not on `/public/v1`.
 *
 * The supplier order is pinned (`inProgressNeverExpires`): a retry of a request that stalled never creates a second order to the supplier, and answers `409` with `Idempotency-Key`/`pending` for up to 24 hours.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param rules Rate limit rules: the preview of a load has the rule of the preview of the documents (`documentsPreviewPerUser`), the supplier order that of the writes of the warehouse (`warehouseWritePerUser`).
 * @returns The route definitions to mount on `/v1`.
 */
export function createWarehouseSupplyRoutes(controller: WarehouseSupplyController, idempotency: IdempotencyStore, rules: RateLimitRules): RouteDefinition[] {
  const auth = (permission: 'warehouse:read' | 'warehouse:write') => ({ kind: 'user' as const, permission, group: true as const, feature: 'warehouse' as const });
  const previewUpload = express.Router();
  previewUpload.use(passiveUpload({ withData: false }), acceptPassive(false));
  const proposals = `/groups/:groupId/${WAREHOUSE_REORDER_SEGMENT}`;
  return [
    defineRoute({ method: 'POST', path: `/groups/:groupId/${WAREHOUSE_LOAD_PREVIEWS_SEGMENT}`, auth: auth('warehouse:write'), rateLimit: [rules.documentsPreviewPerUser], multipart: previewUpload, handler: controller.loadPreview }),
    defineRoute({ method: 'GET', path: proposals, auth: auth('warehouse:read'), middleware: [validateQuery(reorderQuery)], handler: controller.reorderProposals }),
    defineRoute({ method: 'POST', path: `${proposals}/orders`, auth: auth('warehouse:read'), rateLimit: [rules.warehouseWritePerUser], bodyLimit: REORDER_ORDER_BODY_LIMIT, middleware: [requireDocumentsWrite, validateBody(reorderOrderBody)], handler: idempotent(idempotency, controller.createOrder, { inProgressNeverExpires: true }) }),
  ];
}
