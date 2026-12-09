import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateQuery } from '../../shared/validation/middleware.ts';
import type { DeferredInvoicesController } from './deferred-invoices.controller.ts';
import { DEFERRED_BODY_LIMIT, candidatesQuery, deferredInvoicesBody } from './deferred-invoices.schemas.ts';

/** The URL segment of the tool under `/groups/{groupId}`. */
export const DEFERRED_INVOICES_SEGMENT = 'deferred-invoices';

/**
 * The routes of the tool of the deferred and summary invoices (`doc/Tasks.md` step DOC12a), on `/v1`: the candidates (`documents:read`) and the creation of the invoices (`documents:write`, `Idempotency-Key` required, and `sales:write` too: an invoice is also a sale). A company
 * administrator works on the sources of his companies, a place administrator on those of his points of sale; the server decides it, never the request. The creation has its own rate limit per user on top of the one of the API. Not open to a store key (the default), and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createDeferredInvoicesRoutes(controller: DeferredInvoicesController, idempotency: IdempotencyStore, rules: Pick<RateLimitRules, 'deferredInvoicesPerUser'>): RouteDefinition[] {
  const base = `/groups/:groupId/${DEFERRED_INVOICES_SEGMENT}`;
  const user = { kind: 'user' as const, group: true as const };
  return [
    defineRoute({ method: 'GET', path: `${base}/candidates`, auth: { ...user, permission: 'documents:read' as const }, middleware: [validateQuery(candidatesQuery)], handler: controller.candidates }),
    defineRoute({
      method: 'POST',
      path: base,
      auth: { ...user, permission: 'documents:write' as const },
      bodyLimit: DEFERRED_BODY_LIMIT,
      rateLimit: [rules.deferredInvoicesPerUser],
      middleware: [validateBody(deferredInvoicesBody)],
      handler: idempotent(idempotency, controller.create),
    }),
  ];
}
