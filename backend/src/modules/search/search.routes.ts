import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { SearchController } from './search.controller.ts';
import { searchQuery } from './search.schemas.ts';

/**
 * The routes of the global search of the data (the data section of the search box of the backoffice), both `GET`, `user` only (never open to a store key or to `/public/v1`), with the text `q` as the only parameter and the rate limit
 * `search:user` on top of the one of the API.
 *
 * - `GET /groups/:groupId/search` searches one group (products, contacts, loyalty cards, companies, places and users). It needs at least one of the permissions that read those types, and the group is verified as on every group route; each type is queried only if the caller may read it.
 * - `GET /search` searches what is held across groups (groups, dealers, companies, places and users). It needs at least one of the permissions that read those types, and only the platform and a dealer may call it (any other role gets `403`).
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createSearchRoutes(controller: SearchController, rules: Pick<RateLimitRules, 'searchPerUser'>): RouteDefinition[] {
  return [
    defineRoute({
      method: 'GET',
      path: '/groups/:groupId/search',
      auth: { kind: 'user', group: true, anyPermission: ['products:read', 'contacts:read', 'fidelity:read', 'companies:read', 'places:read', 'users:read'] },
      rateLimit: [rules.searchPerUser],
      middleware: [validateQuery(searchQuery)],
      handler: controller.group,
    }),
    defineRoute({
      method: 'GET',
      path: '/search',
      auth: { kind: 'user', anyPermission: ['groups:read', 'dealers:read', 'companies:read', 'places:read', 'users:read'] },
      rateLimit: [rules.searchPerUser],
      middleware: [validateQuery(searchQuery)],
      handler: controller.all,
    }),
  ];
}
