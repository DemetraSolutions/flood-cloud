import { HttpError } from './http/errors.ts';
import type { StatsDatabases } from './db/clusters.ts';
import type { Config } from './config.ts';
import { CATALOG_PATH, createCatalogRoutes } from './catalog/catalog.route.ts';
import { COMPARE_PATH, COMPARE_STREAM_PATH, createCompareRoutes } from './compare/compare.route.ts';
import { AGGREGATE_CRM_PATHS, createCrmRoutes } from './crm/route.ts';
import { ADVANCED_PATH, ADVANCED_STREAM_PATH, createAdvancedRoutes } from './advanced/route.ts';
import { createGuidesRoutes } from './guides/guides.route.ts';
import { GUIDES_PATH } from './guides/paths.ts';
import { createExportRoutes } from './export/export.route.ts';
import { renderInWorker } from './export/render-in-worker.ts';
import { ExportSlots } from './export/slots.ts';
import type { Route } from './http/router.ts';
import { ProcessBudget } from './semantic/merge.ts';
import { QUERY_PATH, QUERY_STREAM_PATH, createQueryRoutes } from './semantic/query.route.ts';
import { VIEWS_PATH, VIEWS_STREAM_PATH, createViewRoutes } from './views/route.ts';

/**
 * The only routes a token with `customerData: 'aggregate'` (an MCP client: no data of the customers) may call: the statistics themselves, whose schemas refuse the dimension `customer` and the filter `customers`, the named views, the description of the layer and the
 * guides, whose answers have no customer in them for that token. It is an allowlist, not a list of exclusions: every other route (the exports, which write files, and every route of the CRM but the trends) answers `401` to such a token, so a new route is closed to it until somebody decides otherwise here.
 */
export const AGGREGATE_ROUTES: ReadonlySet<string> = new Set([QUERY_PATH, QUERY_STREAM_PATH, COMPARE_PATH, COMPARE_STREAM_PATH, ADVANCED_PATH, ADVANCED_STREAM_PATH, VIEWS_PATH, VIEWS_STREAM_PATH, CATALOG_PATH, GUIDES_PATH, ...AGGREGATE_CRM_PATHS]);

/**
 * The business routes of the service: the statistics query of the semantic layer (step ST3) and the export of a report (step ST5b), each with its stream twin with progress (step ST7b), the description of the layer for clients that compose queries (step ST11), the guides that explain each statistic (step ST20), the named views derived on the server (step ST22a) and the CRM (step ST13b, family `crm` of the token).
 *
 * @param databases Read-only database accessors.
 * @param config Validated configuration.
 * @param now Current time in milliseconds.
 * @returns The routes.
 */
export function createRoutes(databases: StatsDatabases, config: Pick<Config, 'queryMaxTimeMs'>, now: () => number = Date.now): readonly Route[] {
  // One memory budget for the merged groups of every request the process runs at the same time, queries and exports alike.
  const pool = new ProcessBudget();
  // One set of export slots for every export route that takes part in it.
  const slots = new ExportSlots();
  const render = (format: Parameters<typeof renderInWorker>[0], doc: Parameters<typeof renderInWorker>[1], signal: AbortSignal): Promise<Buffer> => renderInWorker(format, doc, now(), signal);
  const routes: Route[] = [
    ...createCatalogRoutes(),
    ...createGuidesRoutes(),
    ...createQueryRoutes(databases, config, now, pool),
    ...createViewRoutes(databases, config, now, pool),
    ...createExportRoutes(databases, { config, now, pool, slots, render }),
    ...createAdvancedRoutes(databases, { config, now, pool, slots, render }),
    ...createCompareRoutes(databases, { config, now, pool, slots, render }),
    ...createCrmRoutes(databases, { config, now, pool, slots, render }),
  ];
  // The gate is the same for every route: nothing outside the allowlist runs for a token that never reads data of the customers.
  return routes.map((route) => ({
    ...route,
    handler: (input) => {
      if (input.context.customerData !== 'full' && !AGGREGATE_ROUTES.has(route.path)) {
        return Promise.reject(new HttpError(401, 'UNAUTHORIZED', 'Authentication required'));
      }
      return route.handler(input);
    },
  }));
}
