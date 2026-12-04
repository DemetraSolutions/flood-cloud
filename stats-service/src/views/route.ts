import type { StatsDatabases } from '../db/clusters.ts';
import type { Config } from '../config.ts';
import { StreamResult } from '../http/router.ts';
import type { HandlerInput, Route } from '../http/router.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import { prepareView } from './execute.ts';
import { parseViewRequest } from './schema.ts';

/** Path of a named view. */
export const VIEWS_PATH = '/internal/v1/views';

/** Path of a named view answered as a stream with progress. */
export const VIEWS_STREAM_PATH = '/internal/v1/views/stream';

/**
 * The routes of the named views (`src/views/registry.ts`). The body names the view, its parameters and the perimeter (or the two sides); the queries and the
 * fixed filters come from the registry; the group, the cluster, the places in scope and the language come only from the signed token. The queries are read by the
 * same executor as `/query` and `/compare` (slices, limits, shared memory budget), then the view is derived from their results.
 *
 * - `POST /internal/v1/views` answers `{ data: { view, params, meta, result, tables? } }`.
 * - `POST /internal/v1/views/stream` answers the same data as NDJSON like `/query/stream` (`progress` lines, then one `result` or `error` line); a refusal found
 *   before the first slice (`422`, `404`) is a plain JSON answer with its status.
 *
 * @param databases Read-only database accessors.
 * @param config Only `queryMaxTimeMs` is read.
 * @param now Current time in milliseconds (a relative period is resolved with it).
 * @param pool The memory of the merged groups of the whole process, shared with the other routes.
 * @returns The two routes.
 */
export function createViewRoutes(databases: StatsDatabases, config: Pick<Config, 'queryMaxTimeMs'>, now: () => number, pool: ProcessBudget): Route[] {
  const prepare = (input: HandlerInput): ReturnType<typeof prepareView> =>
    prepareView({ databases, context: input.context, request: parseViewRequest(input.body), maxTimeMs: config.queryMaxTimeMs, signal: input.signal, now, requestId: input.requestId, pool });
  return [
    {
      method: 'POST',
      path: VIEWS_PATH,
      handler: async (input) => (await prepare(input)).run(),
    },
    {
      method: 'POST',
      path: VIEWS_STREAM_PATH,
      handler: async (input) => {
        const prepared = await prepare(input);
        return new StreamResult(async (emit) => {
          await emit({ type: 'result', data: await prepared.run((progress) => emit({ type: 'progress', ...progress })) });
        });
      },
    },
  ];
}
