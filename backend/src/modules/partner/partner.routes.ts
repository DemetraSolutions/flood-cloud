import type { RequestHandler } from 'express';
import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';

/**
 * The routes of the partner surface (`/partner/v1`), all for an integrator with a DPoP-bound token. `GET /me` is open to every valid integrator (no permission of the catalog: it only tells it what it already has); the routes that read or write the data of a group
 * (the next steps) declare the permission of the catalog they need, and resolve the group of the request with the grant (`createGrantResolver`).
 *
 * @param me The handler of `GET /me`.
 * @param more The routes of the modules that read or write data (the resolution of the codes of the tables, step PG2).
 * @returns The route definitions to mount on `/partner/v1`.
 */
export function createPartnerRoutes(me: RequestHandler, more: readonly RouteDefinition[]): RouteDefinition[] {
  return [defineRoute({ method: 'GET', path: '/me', auth: { kind: 'integrator', permission: null }, handler: me }), ...more];
}
