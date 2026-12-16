import type { Request, Response } from 'express';
import { idempotent } from '../../shared/http/idempotency.ts';
import type { IdempotencyStore } from '../../shared/http/idempotency.ts';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { ResetController } from './warehouse-reset.controller.ts';
import { WAREHOUSE_RESETS_SEGMENT, createResetBody, resetParams, resetsQuery } from './warehouse-reset.schemas.ts';

/** Resets a user may ask for per hour: a reset deletes the history of a storage, so the limit is tight whatever the groups the user reaches. */
export const RESETS_PER_USER_HOUR = 5;

const perUser = (_req: Request, res: Response): string | null => res.locals.auth?.userId.toHexString() ?? null;
const hourly: RateLimitRule = Object.freeze({ bucket: 'warehouse-reset:user', limit: RESETS_PER_USER_HOUR, windowSeconds: 3600, key: perUser });

/**
 * The routes of the reset of a storage (`doc/Tasks.md` step MG6), on `/v1` and only in a group with the warehouse module on. Asking for a reset needs `warehouse:reset` (flag `warehouse.w`, ceiling of PSA, D and SA: never a company or place administrator, never a store key),
 * `Idempotency-Key`, the name of the storage as a strong confirmation and a tight rate limit; it answers `202` and the work runs in the background. The job and the list need `warehouse:read` and show the jobs of the perimeter of the caller.
 *
 * The key is pinned (`inProgressNeverExpires`): a repeated request after the first one finished would wipe again what was moved in between, so a retry of a stalled request answers `409` with `Idempotency-Key`/`pending` for up to 24 hours.
 *
 * @param controller Handlers.
 * @param idempotency The record of the idempotency keys.
 * @returns The route definitions to mount on `/v1`.
 */
export function createResetRoutes(controller: ResetController, idempotency: IdempotencyStore): RouteDefinition[] {
  const all = `/groups/:groupId/${WAREHOUSE_RESETS_SEGMENT}`;
  const auth = (permission: 'warehouse:read' | 'warehouse:reset') => ({ kind: 'user' as const, permission, group: true as const, feature: 'warehouse' as const });
  return [
    defineRoute({ method: 'POST', path: all, auth: auth('warehouse:reset'), rateLimit: [hourly], middleware: [validateBody(createResetBody)], handler: idempotent(idempotency, controller.create, { inProgressNeverExpires: true }) }),
    defineRoute({ method: 'GET', path: all, auth: auth('warehouse:read'), middleware: [validateQuery(resetsQuery)], handler: controller.list }),
    defineRoute({ method: 'GET', path: `${all}/:resetId`, auth: auth('warehouse:read'), middleware: [validateParams(resetParams)], handler: controller.get }),
  ];
}
