import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateQuery } from '../../shared/validation/middleware.ts';
import type { WarehouseReportsController } from './warehouse-reports.controller.ts';
import { WAREHOUSE_MOVEMENT_LINES_SEGMENT, WAREHOUSE_STOCK_AT_DATE_SEGMENT, WAREHOUSE_STOCK_SEGMENT, movementLinesFiltersQuery, movementLinesQuery, stockAtDateFiltersQuery, stockAtDateQuery, stockFiltersQuery, stockQuery } from './warehouse-reports.schemas.ts';

/**
 * The routes of the reports of the warehouse (`doc/Tasks.md` step MG4), on `/v1` and only in a group with the warehouse module on (`403 FEATURE_DISABLED` otherwise, whatever the role): the current stock of a storage with its totals and its CSV and XLSX, the stock at a date with its CSV and XLSX, and the movements with
 * their lines for printing with its CSV and XLSX. All of them are reads and need `warehouse:read`; the CSV and XLSX exports have the bucket of the exports of the documents, per user. A company administrator reads the stock and the movements of his companies, a place administrator those of his points of sale;
 * the server decides it, never the request. Not open to a store key (the default) and not on `/public/v1`.
 *
 * `movements/lines` (and its CSV and XLSX) is declared here, and must be mounted **before** the routes of the movements, whose `:movementId` would take `lines` for an id.
 *
 * @param controller Handlers.
 * @param rules The rate limit rules: the CSV and XLSX exports have the bucket of the exports of the documents.
 * @returns The route definitions to mount on `/v1`.
 */
export function createWarehouseReportsRoutes(controller: WarehouseReportsController, rules: RateLimitRules): RouteDefinition[] {
  const auth = { kind: 'user' as const, permission: 'warehouse:read' as const, group: true as const, feature: 'warehouse' as const };
  const stock = `/groups/:groupId/${WAREHOUSE_STOCK_SEGMENT}`;
  const atDate = `/groups/:groupId/${WAREHOUSE_STOCK_AT_DATE_SEGMENT}`;
  const lines = `/groups/:groupId/${WAREHOUSE_MOVEMENT_LINES_SEGMENT}`;
  const exporting = [rules.documentsExportPerUser];
  return [
    defineRoute({ method: 'GET', path: stock, auth, middleware: [validateQuery(stockQuery)], handler: controller.stock }),
    defineRoute({ method: 'GET', path: `${stock}/summary`, auth, middleware: [validateQuery(stockFiltersQuery)], handler: controller.stockSummary }),
    defineRoute({ method: 'GET', path: `${stock}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(stockFiltersQuery)], handler: controller.stockCsv }),
    defineRoute({ method: 'GET', path: `${stock}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(stockFiltersQuery)], handler: controller.stockXlsx }),
    defineRoute({ method: 'GET', path: atDate, auth, middleware: [validateQuery(stockAtDateQuery)], handler: controller.stockAtDate }),
    defineRoute({ method: 'GET', path: `${atDate}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(stockAtDateFiltersQuery)], handler: controller.stockAtDateCsv }),
    defineRoute({ method: 'GET', path: `${atDate}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(stockAtDateFiltersQuery)], handler: controller.stockAtDateXlsx }),
    defineRoute({ method: 'GET', path: lines, auth, middleware: [validateQuery(movementLinesQuery)], handler: controller.movementLines }),
    defineRoute({ method: 'GET', path: `${lines}.csv`, auth, rateLimit: exporting, middleware: [validateQuery(movementLinesFiltersQuery)], handler: controller.movementLinesCsv }),
    defineRoute({ method: 'GET', path: `${lines}.xlsx`, auth, rateLimit: exporting, middleware: [validateQuery(movementLinesFiltersQuery)], handler: controller.movementLinesXlsx }),
  ];
}
