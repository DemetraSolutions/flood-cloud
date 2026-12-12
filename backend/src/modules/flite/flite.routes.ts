import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { requireIfMatch } from '../../shared/http/if-match.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { FliteController } from './flite.controller.ts';
import { FLITE_BODY_LIMIT, createFliteAccountBody, fliteAccountParams, fliteAccountsCountQuery, fliteAccountsQuery, patchFliteAccountBody } from './flite.schemas.ts';

/**
 * The routes of the fLite accounts, on `/v1` (not of a group). `flite:read` and `flite:write` are in the ceilings of the PSA and the dealers only (a store key never reaches them); the service limits a dealer to the accounts assigned
 * to him (an account outside the perimeter is a `404`). The creation is idempotent (`Idempotency-Key`), the modification needs `If-Match`; both are rate limited per user. There is no deletion: the legacy had none.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createFliteRoutes(controller: FliteController, rules: Pick<RateLimitRules, 'fliteWritePerUser'>, idempotency: IdempotencyStore): RouteDefinition[] {
  const read = { kind: 'user' as const, permission: 'flite:read' as const };
  const write = { kind: 'user' as const, permission: 'flite:write' as const };
  return [
    defineRoute({ method: 'GET', path: '/flite/accounts', auth: read, middleware: [validateQuery(fliteAccountsQuery)], handler: controller.list }),
    // Before the routes of one account: `count` is not an account id.
    defineRoute({ method: 'GET', path: '/flite/accounts/count', auth: read, middleware: [validateQuery(fliteAccountsCountQuery)], handler: controller.count }),
    defineRoute({ method: 'GET', path: '/flite/accounts/:accountId', auth: read, middleware: [validateParams(fliteAccountParams)], handler: controller.get }),
    defineRoute({ method: 'POST', path: '/flite/accounts', auth: write, bodyLimit: FLITE_BODY_LIMIT, rateLimit: [rules.fliteWritePerUser], middleware: [validateBody(createFliteAccountBody)], handler: idempotent(idempotency, controller.create) }),
    defineRoute({
      method: 'PATCH',
      path: '/flite/accounts/:accountId',
      auth: write,
      bodyLimit: FLITE_BODY_LIMIT,
      rateLimit: [rules.fliteWritePerUser],
      middleware: [validateParams(fliteAccountParams), requireIfMatch, validateBody(patchFliteAccountBody)],
      handler: controller.update,
    }),
  ];
}
