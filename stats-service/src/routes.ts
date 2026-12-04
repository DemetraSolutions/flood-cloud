import type { StatsDatabases } from './db/clusters.ts';
import type { Config } from './config.ts';
import { createCatalogRoutes } from './catalog/catalog.route.ts';
import { createCompareRoutes } from './compare/compare.route.ts';
import { createCrmRoutes } from './crm/route.ts';
import { createAdvancedRoutes } from './advanced/route.ts';
import { createGuidesRoutes } from './guides/guides.route.ts';
import { createExportRoutes } from './export/export.route.ts';
import { renderInWorker } from './export/render-in-worker.ts';
import { ExportSlots } from './export/slots.ts';
import type { Route } from './http/router.ts';
import { ProcessBudget } from './semantic/merge.ts';
import { createQueryRoutes } from './semantic/query.route.ts';
import { createViewRoutes } from './views/route.ts';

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
  return [
    ...createCatalogRoutes(),
    ...createGuidesRoutes(),
    ...createQueryRoutes(databases, config, now, pool),
    ...createViewRoutes(databases, config, now, pool),
    ...createExportRoutes(databases, { config, now, pool, slots, render }),
    ...createAdvancedRoutes(databases, { config, now, pool, slots, render }),
    ...createCompareRoutes(databases, { config, now, pool, slots, render }),
    ...createCrmRoutes(databases, { config, now, pool, slots, render }),
  ];
}
