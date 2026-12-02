import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import type { CrmController, CrmExportHandlers, CrmQueryHandlers } from './crm.controller.ts';
import { CRM_SEGMENT } from './crm.resources.ts';
import type { CrmResource } from './crm.resources.ts';
import { CRM_BODY_LIMIT, validateCrmBody, validateCrmExportBody } from './crm.schemas.ts';

/**
 * The routes of the CRM (`doc/Tasks.md` step ST13b): the customers of a group, computed on demand by the statistics service. Every route is `user` with `group: true` (the group of the path is verified against the perimeter of the caller), POST with a JSON body, never open to a store key or to
 * `/public/v1`, and rate limited per user before the body is read (`crm:user`; an export adds `crm-export:user`).
 *
 * - `.../crm/customers`, `.../crm/customer` (the card of one), `.../crm/overview` and `.../crm/birthdays`, each with its `/stream`, need `crm:read`.
 * - The `/export` and `/export/stream` of the directory, the overview and the birthdays need `crm:export` (the group administrator with `crm.r` only) and answer a file in the format asked for (CSV, XLSX or PDF).
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createCrmRoutes(controller: CrmController, rules: Pick<RateLimitRules, 'crmPerUser' | 'crmExportPerUser'>): RouteDefinition[] {
  const read = { kind: 'user', permission: 'crm:read', group: true } as const;
  const exporting = { kind: 'user', permission: 'crm:export', group: true } as const;
  /** The query and its stream of a resource under `/groups/:groupId/crm/<resource>`. */
  const queryRoutes = (resource: CrmResource, handlers: CrmQueryHandlers, customerRequired: boolean): RouteDefinition[] => {
    const base = `/groups/:groupId/${CRM_SEGMENT}/${resource}`;
    return [
      defineRoute({ method: 'POST', path: base, auth: read, bodyLimit: CRM_BODY_LIMIT, rateLimit: [rules.crmPerUser], middleware: [validateCrmBody(customerRequired)], handler: handlers.query }),
      defineRoute({ method: 'POST', path: `${base}/stream`, auth: read, bodyLimit: CRM_BODY_LIMIT, rateLimit: [rules.crmPerUser], middleware: [validateCrmBody(customerRequired)], compress: false, handler: handlers.queryStream }),
    ];
  };
  /** The export and its stream of a resource that has them. */
  const exportRoutes = (resource: CrmResource, handlers: CrmExportHandlers): RouteDefinition[] => {
    const base = `/groups/:groupId/${CRM_SEGMENT}/${resource}/export`;
    return [
      defineRoute({ method: 'POST', path: base, auth: exporting, bodyLimit: CRM_BODY_LIMIT, rateLimit: [rules.crmPerUser, rules.crmExportPerUser], middleware: [validateCrmExportBody()], handler: handlers.export }),
      defineRoute({ method: 'POST', path: `${base}/stream`, auth: exporting, bodyLimit: CRM_BODY_LIMIT, rateLimit: [rules.crmPerUser, rules.crmExportPerUser], middleware: [validateCrmExportBody()], compress: false, handler: handlers.exportStream }),
    ];
  };
  return [
    ...queryRoutes('customers', controller.customers, false),
    ...exportRoutes('customers', controller.customers),
    ...queryRoutes('customer', controller.customer, true),
    ...queryRoutes('overview', controller.overview, false),
    ...exportRoutes('overview', controller.overview),
    ...queryRoutes('birthdays', controller.birthdays, false),
    ...exportRoutes('birthdays', controller.birthdays),
  ];
}
