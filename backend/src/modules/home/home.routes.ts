import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import type { HomeController } from './home.controller.ts';

/**
 * The counters of the home page, on `/v1`. `GET /home/counters` is the size of the perimeter of the platform administrator and of the dealers (`groups:read`; the service refuses any other scope). `GET /groups/{groupId}/counters` is a group route:
 * the group is verified against the caller's perimeter before the permission, and the counters the caller may not read (the permission of each list) are `null`; it needs at least one of the five read permissions. Neither is open to a store key (the
 * default) or on `/public/v1`. Both share the rate limit of the home page with the overview of the activations: they are live counts, never cached.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createHomeRoutes(controller: HomeController, rules: Pick<RateLimitRules, 'homePerUser'>): RouteDefinition[] {
  return [
    defineRoute({ method: 'GET', path: '/home/counters', auth: { kind: 'user', permission: 'groups:read' }, rateLimit: [rules.homePerUser], handler: controller.counters }),
    defineRoute({
      method: 'GET',
      path: '/groups/:groupId/counters',
      auth: { kind: 'user', anyPermission: ['companies:read', 'places:read', 'users:read', 'products:read', 'contacts:read'], group: true },
      rateLimit: [rules.homePerUser],
      handler: controller.groupCounters,
    }),
  ];
}
