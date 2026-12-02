import type { RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { CrmDefinitionsController } from './crm.definitions.controller.ts';
import { CRM_DEFINITION_BODY_LIMIT, CRM_TAGGING_BODY_LIMIT, createSegmentBody, createTagBody, customerTagsBody, customersTagsBody, libraryBody, patchSegmentBody, patchTagBody, previewSegmentBody, previewTagBody, segmentParams, tagParams } from './crm.definitions.schemas.ts';
import { CRM_SEGMENT } from './crm.resources.ts';

/**
 * Middleware of every write of the CRM: besides the permission of the route, the caller must hold `crm:read` (a user who was given `crm.w` and no `crm.r` is refused, `403`): nothing of the CRM is reachable without reading it.
 *
 * @throws {AppError} `FORBIDDEN`.
 */
export const requireCrmRead: RequestHandler = (_req, res, next) => {
  if (!hasPermission(res.locals.auth!, 'crm:read')) {
    throw new AppError('FORBIDDEN');
  }
  next();
};

/**
 * The routes of the tags, the saved segments and the manual tagging of the CRM (`doc/Tasks.md` step ST13c), under `/groups/{groupId}/crm`. Every route is `user` with `group: true`, never open to a store key or to `/public/v1`, and rate limited per user before the body is read.
 *
 * - `GET rule-catalog`, the lists and the details of tags and segments need `crm:read`; the details answer an `ETag`.
 * - The creation, modification and deletion of tags and segments, the libraries and the previews need `crm:manage` (the group administrator) and also `crm:read`; they count on `crm-write:user` (the previews on `crm:user`). The creations are idempotent (`Idempotency-Key`), the modifications and deletions need `If-Match`.
 * - The manual tagging of one customer or of many (idempotent, up to 500) needs `crm:tag` and also `crm:read`.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createCrmDefinitionsRoutes(controller: CrmDefinitionsController, rules: Pick<RateLimitRules, 'crmPerUser' | 'crmWritePerUser'>, idempotency: IdempotencyStore): RouteDefinition[] {
  const base = `/groups/:groupId/${CRM_SEGMENT}`;
  const read = { kind: 'user', permission: 'crm:read', group: true } as const;
  const manage = { kind: 'user', permission: 'crm:manage', group: true } as const;
  const tag = { kind: 'user', permission: 'crm:tag', group: true } as const;
  const write = [rules.crmWritePerUser];
  const reading = [rules.crmPerUser];
  return [
    defineRoute({ method: 'GET', path: `${base}/rule-catalog`, auth: read, rateLimit: reading, handler: controller.ruleCatalog }),

    defineRoute({ method: 'GET', path: `${base}/tags`, auth: read, rateLimit: reading, handler: controller.listTags }),
    defineRoute({ method: 'POST', path: `${base}/tags`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateBody(createTagBody)], handler: idempotent(idempotency, controller.createTag) }),
    defineRoute({ method: 'POST', path: `${base}/tags/library`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateBody(libraryBody)], handler: controller.tagLibrary }),
    defineRoute({ method: 'POST', path: `${base}/tags/preview`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: reading, middleware: [requireCrmRead, validateBody(previewTagBody)], handler: controller.previewTag }),
    defineRoute({ method: 'POST', path: `${base}/tags/preview/stream`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: reading, middleware: [requireCrmRead, validateBody(previewTagBody)], compress: false, handler: controller.previewTagStream }),
    defineRoute({ method: 'GET', path: `${base}/tags/:tagId`, auth: read, rateLimit: reading, middleware: [validateParams(tagParams)], handler: controller.getTag }),
    defineRoute({ method: 'PATCH', path: `${base}/tags/:tagId`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateParams(tagParams), requireIfMatch, validateBody(patchTagBody)], handler: controller.updateTag }),
    defineRoute({ method: 'DELETE', path: `${base}/tags/:tagId`, auth: manage, rateLimit: write, middleware: [requireCrmRead, validateParams(tagParams), requireIfMatch], handler: controller.deleteTag }),

    defineRoute({ method: 'GET', path: `${base}/segments`, auth: read, rateLimit: reading, handler: controller.listSegments }),
    defineRoute({ method: 'POST', path: `${base}/segments`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateBody(createSegmentBody)], handler: idempotent(idempotency, controller.createSegment) }),
    defineRoute({ method: 'POST', path: `${base}/segments/library`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateBody(libraryBody)], handler: controller.segmentLibrary }),
    defineRoute({ method: 'POST', path: `${base}/segments/preview`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: reading, middleware: [requireCrmRead, validateBody(previewSegmentBody)], handler: controller.previewSegment }),
    defineRoute({ method: 'POST', path: `${base}/segments/preview/stream`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: reading, middleware: [requireCrmRead, validateBody(previewSegmentBody)], compress: false, handler: controller.previewSegmentStream }),
    defineRoute({ method: 'GET', path: `${base}/segments/:segmentId`, auth: read, rateLimit: reading, middleware: [validateParams(segmentParams)], handler: controller.getSegment }),
    defineRoute({ method: 'PATCH', path: `${base}/segments/:segmentId`, auth: manage, bodyLimit: CRM_DEFINITION_BODY_LIMIT, rateLimit: write, middleware: [requireCrmRead, validateParams(segmentParams), requireIfMatch, validateBody(patchSegmentBody)], handler: controller.updateSegment }),
    defineRoute({ method: 'DELETE', path: `${base}/segments/:segmentId`, auth: manage, rateLimit: write, middleware: [requireCrmRead, validateParams(segmentParams), requireIfMatch], handler: controller.deleteSegment }),

    defineRoute({ method: 'POST', path: `${base}/customer/tags`, auth: tag, bodyLimit: CRM_TAGGING_BODY_LIMIT, rateLimit: [...reading, ...write], middleware: [requireCrmRead, validateBody(customerTagsBody)], handler: controller.tagCustomer }),
    defineRoute({ method: 'POST', path: `${base}/customers/tags`, auth: tag, bodyLimit: CRM_TAGGING_BODY_LIMIT, rateLimit: [...reading, ...write], middleware: [requireCrmRead, validateBody(customersTagsBody)], handler: idempotent(idempotency, controller.tagCustomers) }),
  ];
}
