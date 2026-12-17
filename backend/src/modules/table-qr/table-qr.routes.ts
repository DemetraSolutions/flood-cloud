import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { TableQrController, TableQrResolutionController } from './table-qr.controller.ts';
import { placeParams, resolutionBody, rotationBody, tableParams, tablesQuery } from './table-qr.schemas.ts';

/** The key of a place is the place's, not an operator's: the write declares no operator check. */
const noOperator: RequestHandler = (_req, _res, next) => next();

/**
 * The routes of the QR codes of the tables on `/v1`, for a user (a store key reaches them only through `GET /store-context/table-qr`, which is its own route). The group is in the path and must have the `rooms` feature (otherwise `403 FEATURE_DISABLED`); the place is in the path and
 * inside the perimeter of the caller. Reading the fixed codes is `tableCodes:read` (every role that works in a group); making the key and reprinting a table is `tableCodes:manage` (PSA, D and SA); rotating the key, which makes every printed code useless, needs `tableCodes:manage` and, besides, the role PSA or SA (a dealer gets `403 FORBIDDEN`; a separate permission is not possible, because a dealer could not delegate to a group administrator a permission it does not hold). The rotation asks the password again and is limited per user
 * on the password attempts too. No answer holds the identifier or the secret of the key.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createTableQrRoutes(controller: TableQrController, rules: RateLimitRules): RouteDefinition[] {
  const auth = (permission: 'tableCodes:read' | 'tableCodes:manage') => ({ kind: 'user' as const, permission, group: true, feature: 'rooms' as const });
  const base = '/groups/:groupId/places/:placeId/table-qr';
  return [
    defineRoute({ method: 'POST', path: `${base}/key`, auth: auth('tableCodes:manage'), bodyLimit: '1kb', rateLimit: [rules.integratorAdminPerUser], middleware: [validateParams(placeParams)], handler: controller.createKey }),
    defineRoute({ method: 'POST', path: `${base}/key/rotation`, auth: auth('tableCodes:manage'), bodyLimit: '1kb', rateLimit: [rules.integratorAdminPerUser, rules.integratorPasswordPerUser], middleware: [validateParams(placeParams), validateBody(rotationBody)], handler: controller.rotateKey }),
    defineRoute({ method: 'GET', path: `${base}/tables`, auth: auth('tableCodes:read'), compress: false, middleware: [validateParams(placeParams), validateQuery(tablesQuery)], handler: controller.listTables }),
    defineRoute({ method: 'POST', path: `${base}/tables/:tableId/regeneration`, auth: auth('tableCodes:manage'), bodyLimit: '1kb', rateLimit: [rules.integratorAdminPerUser], middleware: [validateParams(tableParams)], handler: controller.regenerateTable }),
  ];
}

/**
 * The routes of the till for its QR codes: `GET /v1/store-context/table-qr` (a read, which never makes a key: in `dynamic` mode without one it answers `keyMissing: true`) and `POST /v1/store-context/table-qr/key` (makes the key of the place, idempotent: `201` when made, `200` when it was there, `409` unless the place is in `dynamic` mode with the payment by QR code on). Only for a store key (`403 FORBIDDEN` to a user), with the group of the key verified; the place is the one of the key, never a parameter. In `dynamic` mode the answers hold the derived key `K_dyn` of the place (never the secret `K`), so they are never compressed.
 *
 * @param controller Handlers.
 * @returns The route definition to mount on `/v1`.
 */
export function createStoreTableQrRoutes(controller: TableQrController): RouteDefinition[] {
  return [
    defineRoute({ method: 'GET', path: '/store-context/table-qr', auth: { kind: 'store', group: true }, compress: false, middleware: [validateQuery(tablesQuery)], handler: controller.storeTableQr }),
    defineRoute({ method: 'POST', path: '/store-context/table-qr/key', auth: { kind: 'store', group: true, operator: noOperator }, compress: false, bodyLimit: '1kb', handler: controller.storeCreateKey }),
  ];
}

/**
 * The route that resolves a code on `/partner/v1`: `POST /table-codes/resolution` with `{ code }` (never in the path), for an integrator that may read the bills (`tableBills:read`). The code is a body field, never in the path or the query, so it is in no URL; the request logger does not record bodies at all (nothing is redacted, there is nothing to redact). The answer is `no-store`. It is a read like the others of the tables: it counts against the same per-integrator read limit as the read of a bill and of the payments.
 *
 * @param controller Handlers.
 * @param readLimit The rate limit of the reads of one integrator (shared with the reads of bills and payments).
 * @returns The route definition to mount on `/partner/v1`.
 */
export function createPartnerTableQrRoutes(controller: TableQrResolutionController, readLimit: RateLimitRule): RouteDefinition[] {
  return [defineRoute({ method: 'POST', path: '/table-codes/resolution', auth: { kind: 'integrator', permission: 'tableBills:read', readOnly: true }, bodyLimit: '1kb', rateLimit: [readLimit], middleware: [validateBody(resolutionBody)], handler: controller.resolve })];
}
