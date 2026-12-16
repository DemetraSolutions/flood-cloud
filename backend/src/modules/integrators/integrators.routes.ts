import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams, validateQuery } from '../../shared/validation/middleware.ts';
import type { IntegratorGrantsController } from './integrator-grants.controller.ts';
import type { IntegratorsController } from './integrators.controller.ts';
import {
  INTEGRATOR_BODY_LIMIT,
  addIntegratorKeyBody,
  availableIntegratorsQuery,
  createGrantBody,
  createIntegratorBody,
  grantParams,
  grantsQuery,
  integratorKeyParams,
  integratorParams,
  integratorsQuery,
  passwordBody,
  patchGrantBody,
  patchIntegratorBody,
  validateAcknowledgeGrantBody,
  validateRevokeGrantBody,
} from './integrators.schemas.ts';

/**
 * The routes of the registry of the platform integrators (`integrators:read`, `integrators:manage`, in the ceiling of the PSA alone), all on `/v1` and for a user. They are not open to a store key (the default). The operations that
 * give or take access (creation, key addition, suspension, reactivation, revocation) ask the password of the PSA again, so they are limited per user on the password attempts too. Nothing secret is in any response.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createIntegratorsRoutes(controller: IntegratorsController, rules: RateLimitRules): RouteDefinition[] {
  const read = { kind: 'user' as const, permission: 'integrators:read' as const };
  const manage = { kind: 'user' as const, permission: 'integrators:manage' as const };
  const one = '/integrators/:integratorId';
  const withPassword = [rules.integratorAdminPerUser, rules.integratorPasswordPerUser];
  return [
    defineRoute({ method: 'GET', path: '/integrators', auth: read, middleware: [validateQuery(integratorsQuery)], handler: controller.list }),
    defineRoute({ method: 'POST', path: '/integrators', auth: manage, bodyLimit: INTEGRATOR_BODY_LIMIT, rateLimit: withPassword, middleware: [validateBody(createIntegratorBody)], handler: controller.create }),
    defineRoute({ method: 'GET', path: one, auth: read, middleware: [validateParams(integratorParams)], handler: controller.get }),
    defineRoute({ method: 'PATCH', path: one, auth: manage, bodyLimit: INTEGRATOR_BODY_LIMIT, rateLimit: withPassword, middleware: [validateParams(integratorParams), validateBody(patchIntegratorBody)], handler: controller.update }),
    defineRoute({ method: 'POST', path: `${one}/keys`, auth: manage, bodyLimit: INTEGRATOR_BODY_LIMIT, rateLimit: withPassword, middleware: [validateParams(integratorParams), validateBody(addIntegratorKeyBody)], handler: controller.addKey }),
    defineRoute({ method: 'DELETE', path: `${one}/keys/:kid`, auth: manage, rateLimit: [rules.integratorAdminPerUser], middleware: [validateParams(integratorKeyParams)], handler: controller.revokeKey }),
    defineRoute({ method: 'POST', path: `${one}/suspend`, auth: manage, bodyLimit: '1kb', rateLimit: withPassword, middleware: [validateParams(integratorParams), validateBody(passwordBody)], handler: controller.suspend }),
    defineRoute({ method: 'POST', path: `${one}/reactivate`, auth: manage, bodyLimit: '1kb', rateLimit: withPassword, middleware: [validateParams(integratorParams), validateBody(passwordBody)], handler: controller.reactivate }),
    defineRoute({ method: 'POST', path: `${one}/revoke`, auth: manage, bodyLimit: '1kb', rateLimit: withPassword, middleware: [validateParams(integratorParams), validateBody(passwordBody)], handler: controller.revoke }),
  ];
}

/**
 * The routes of the grants of a group to the integrators (`integratorGrants:read`, `integratorGrants:manage`: the group administrator, and the PSA and the dealers in their perimeter), all on `/v1` and for a user. A company or place
 * administrator, an employee and a store key never reach them (the ceilings and the default of the builder). The PSA and the dealers act on behalf of the group with their password asked again (the service decides).
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createIntegratorGrantsRoutes(controller: IntegratorGrantsController, rules: RateLimitRules): RouteDefinition[] {
  const auth = (permission: 'integratorGrants:read' | 'integratorGrants:manage') => ({ kind: 'user' as const, permission, group: true });
  const collection = '/groups/:groupId/integrator-grants';
  const one = `${collection}/:grantId`;
  const writes = [rules.integratorAdminPerUser, rules.integratorPasswordPerUser];
  return [
    defineRoute({ method: 'GET', path: '/groups/:groupId/available-integrators', auth: auth('integratorGrants:read'), middleware: [validateQuery(availableIntegratorsQuery)], handler: controller.available }),
    defineRoute({ method: 'GET', path: collection, auth: auth('integratorGrants:read'), middleware: [validateQuery(grantsQuery)], handler: controller.list }),
    defineRoute({ method: 'POST', path: collection, auth: auth('integratorGrants:manage'), bodyLimit: INTEGRATOR_BODY_LIMIT, rateLimit: writes, middleware: [validateBody(createGrantBody)], handler: controller.create }),
    defineRoute({ method: 'PATCH', path: one, auth: auth('integratorGrants:manage'), bodyLimit: INTEGRATOR_BODY_LIMIT, rateLimit: writes, middleware: [validateParams(grantParams), validateBody(patchGrantBody)], handler: controller.update }),
    defineRoute({ method: 'POST', path: `${one}/revoke`, auth: auth('integratorGrants:manage'), bodyLimit: '1kb', rateLimit: writes, middleware: [validateParams(grantParams), validateRevokeGrantBody], handler: controller.revoke }),
    defineRoute({ method: 'POST', path: `${one}/acknowledgement`, auth: auth('integratorGrants:read'), bodyLimit: '1kb', rateLimit: [rules.integratorAdminPerUser], middleware: [validateParams(grantParams), validateAcknowledgeGrantBody], handler: controller.acknowledge }),
  ];
}
