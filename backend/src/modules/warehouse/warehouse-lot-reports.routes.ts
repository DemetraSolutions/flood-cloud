import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { LotReportsController } from './warehouse-lot-reports.controller.ts';
import {
  WAREHOUSE_LOTS_EXPIRING_SEGMENT,
  WAREHOUSE_LOTS_STOCK_SEGMENT,
  WAREHOUSE_SERIALS_SEGMENT,
  WAREHOUSE_TRACEABILITY_SEGMENT,
  lotsExpiringFiltersQuery,
  lotsExpiringQuery,
  lotsStockFiltersQuery,
  lotsStockQuery,
  serialsFiltersQuery,
  serialsQuery,
  traceabilityFiltersQuery,
  traceabilityQuery,
} from './warehouse-lot-reports.schemas.ts';

/**
 * The routes of the reports by lot and by serial number (`doc/Tasks.md` step LT4), on `/v1` and only in a group with the warehouse and the tracking of lots and serial numbers on (`403 FEATURE_DISABLED` otherwise, whatever the role): the stock by lot, the lots that expire, the serial numbers in
 * stock and the traceability of a lot or of a serial number, each with its CSV and XLSX. All of them are reads and need `warehouse:read`; the lists have the bucket `lot-reports:user` and the exports the one of the exports of the documents, per user. A company administrator reads his companies, a place administrator his points of sale: the server
 * decides it, never the request. Not open to a store key (the default) and not on `/public/v1`.
 *
 * @param controller Handlers.
 * @param rules The rate limit rules: the CSV and XLSX exports have the bucket of the exports of the documents.
 * @returns The route definitions to mount on `/v1`.
 */
export function createLotReportsRoutes(controller: LotReportsController, rules: RateLimitRules): RouteDefinition[] {
  const auth = { kind: 'user' as const, permission: 'warehouse:read' as const, group: true as const, feature: 'stockTracking' as const };
  const exporting = [rules.documentsExportPerUser];
  const listing = [rules.lotReportsPerUser];
  const at = (segment: string): string => `/groups/:groupId/${segment}`;
  return [
    defineRoute({ method: 'GET', path: at(WAREHOUSE_LOTS_STOCK_SEGMENT), auth, rateLimit: listing, middleware: [validateQuery(lotsStockQuery)], handler: controller.lotsStock }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_LOTS_STOCK_SEGMENT)}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(lotsStockFiltersQuery)], handler: controller.lotsStockCsv }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_LOTS_STOCK_SEGMENT)}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(lotsStockFiltersQuery)], handler: controller.lotsStockXlsx }),
    defineRoute({ method: 'GET', path: at(WAREHOUSE_LOTS_EXPIRING_SEGMENT), auth, rateLimit: listing, middleware: [validateQuery(lotsExpiringQuery)], handler: controller.lotsExpiring }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_LOTS_EXPIRING_SEGMENT)}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(lotsExpiringFiltersQuery)], handler: controller.lotsExpiringCsv }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_LOTS_EXPIRING_SEGMENT)}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(lotsExpiringFiltersQuery)], handler: controller.lotsExpiringXlsx }),
    defineRoute({ method: 'GET', path: at(WAREHOUSE_SERIALS_SEGMENT), auth, rateLimit: listing, middleware: [validateQuery(serialsQuery)], handler: controller.serials }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_SERIALS_SEGMENT)}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(serialsFiltersQuery)], handler: controller.serialsCsv }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_SERIALS_SEGMENT)}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(serialsFiltersQuery)], handler: controller.serialsXlsx }),
    defineRoute({ method: 'GET', path: at(WAREHOUSE_TRACEABILITY_SEGMENT), auth, rateLimit: listing, middleware: [validateQuery(traceabilityQuery)], handler: controller.traceability }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_TRACEABILITY_SEGMENT)}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(traceabilityFiltersQuery)], handler: controller.traceabilityCsv }),
    defineRoute({ method: 'GET', path: `${at(WAREHOUSE_TRACEABILITY_SEGMENT)}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(traceabilityFiltersQuery)], handler: controller.traceabilityXlsx }),
  ];
}
