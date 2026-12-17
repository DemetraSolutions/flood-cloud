import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import { object } from '../../shared/validation/schema.ts';
import type { TablePaymentView } from './table-payments.mapper.ts';
import type { TablePaymentsController } from './table-payments.controller.ts';
import { TABLE_PAYMENT_CONFIRMATION_BODY_LIMIT, TABLE_PAYMENT_HOLD_BODY_LIMIT, confirmationBody, holdBody, paymentParams, paymentsQuery } from './table-payments.schemas.ts';

/**
 * The routes of the payments of the tables on `/partner/v1`. The writes (`POST /table-codes/payments`, `POST /table-payments/{id}/confirmation`, `DELETE /table-payments/{id}`) need `tablePayments:write` and share the budget of the writes of the integrator, which runs before the body is read; the hold is idempotent
 * (`Idempotency-Key`, bound to the integrator, held for a whole day when the first request never finished: what a retry cannot know is read with `GET /table-payments?reference=`). The reads accept `tablePayments:read` or `tablePayments:write` (the route declares none and the service checks the grant of the group for either),
 * so they never leave the integrator's own payments. Every answer is `no-store`.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @param writeLimit The rate limit of the writes of payments per integrator.
 * @param readLimit The rate limit of the reads of payments per integrator (reads may write: the lazy expiry of holds).
 * @returns The route definitions to mount on `/partner/v1`.
 */
export function createPartnerTablePaymentsRoutes(controller: TablePaymentsController, idempotency: IdempotencyStore, writeLimit: RateLimitRule, readLimit: RateLimitRule): RouteDefinition[] {
  const write = { kind: 'integrator' as const, permission: 'tablePayments:write' as const, singleUseProof: true as const };
  const read = { kind: 'integrator' as const, permission: null };
  const limited = [writeLimit];
  return [
    defineRoute({
      method: 'POST',
      path: '/table-codes/payments',
      auth: write,
      rateLimit: limited,
      bodyLimit: TABLE_PAYMENT_HOLD_BODY_LIMIT,
      middleware: [validateBody(holdBody)],
      handler: idempotent(idempotency, controller.hold, { inProgressNeverExpires: true, reread: { keep: (body) => (body as { data: TablePaymentView }).data.id, replay: controller.replayHold } }),
    }),
    defineRoute({ method: 'POST', path: '/table-payments/:id/confirmation', auth: write, rateLimit: limited, bodyLimit: TABLE_PAYMENT_CONFIRMATION_BODY_LIMIT, middleware: [validateParams(paymentParams), validateBody(confirmationBody)], handler: controller.confirm }),
    defineRoute({ method: 'DELETE', path: '/table-payments/:id', auth: write, rateLimit: limited, middleware: [validateParams(paymentParams), validateQuery(object({}))], handler: controller.release }),
    defineRoute({ method: 'GET', path: '/table-payments/:id', auth: read, rateLimit: [readLimit], middleware: [validateParams(paymentParams), validateQuery(object({}))], handler: controller.get }),
    defineRoute({ method: 'GET', path: '/table-payments', auth: read, rateLimit: [readLimit], middleware: [validateQuery(paymentsQuery)], handler: controller.list }),
  ];
}
