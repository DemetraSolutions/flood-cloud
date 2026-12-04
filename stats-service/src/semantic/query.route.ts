import type { StatsDatabases } from '../db/clusters.ts';
import type { Config } from '../config.ts';
import { StreamResult } from '../http/router.ts';
import type { Route } from '../http/router.ts';
import { executeQuery, prepareQuery } from './execute.ts';
import type { ProcessBudget } from './merge.ts';
import { parseQueryRequest } from './query.schema.ts';

/** Path of the statistics query. */
export const QUERY_PATH = '/internal/v1/query';

/** Path of the statistics query answered as a stream with progress. */
export const QUERY_STREAM_PATH = '/internal/v1/query/stream';

/**
 * The statistics query routes of the semantic layer. The body is validated by allowlist; the group, the cluster, the places in scope, the
 * modality UM and the language come only from the signed token. The period is read in slices ({@link executeQuery}), so there is no limit
 * on how long a period takes except the time of the whole request.
 *
 * - `POST /internal/v1/query` answers one or more queries in one JSON answer `{ data: { meta, results } }`.
 * - `POST /internal/v1/query/stream` answers the same data as NDJSON (`application/x-ndjson`): `{"type":"progress","done":n,"total":m}` lines (the
 *   first one with `done` 0, one after every slice, and a repeat of the last one while a slice is long), then exactly one last line, either
 *   `{"type":"result","data":{ meta, results }}` or `{"type":"error","error":{ code, message }}`. A refusal found before the first slice (`422`, `404`)
 *   is still a plain JSON answer with its status.
 *
 * @param databases Read-only database accessors.
 * @param config Only `queryMaxTimeMs` is read.
 * @param now Current time in milliseconds (a relative period is resolved with it).
 * @param pool The memory of the merged groups of the whole process, shared with the export routes.
 * @returns The two routes.
 */
export function createQueryRoutes(databases: StatsDatabases, config: Pick<Config, 'queryMaxTimeMs'>, now: () => number, pool: ProcessBudget): Route[] {
  return [
    {
      method: 'POST',
      path: QUERY_PATH,
      handler: ({ context, body, signal, requestId }) => executeQuery({ databases, context, request: parseQueryRequest(body, { customerData: context.customerData }), maxTimeMs: config.queryMaxTimeMs, signal, now, requestId, pool }),
    },
    {
      method: 'POST',
      path: QUERY_STREAM_PATH,
      handler: async ({ context, body, signal, requestId }) => {
        const prepared = await prepareQuery({ databases, context, request: parseQueryRequest(body, { customerData: context.customerData }), maxTimeMs: config.queryMaxTimeMs, signal, now, requestId, pool });
        return new StreamResult(async (emit) => {
          const data = await prepared.run((progress) => emit({ type: 'progress', ...progress }));
          await emit({ type: 'result', data });
        });
      },
    },
  ];
}
