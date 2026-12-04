import { createClusterClients, closeClusters, connectClusters, createStatsDatabases } from '../../src/db/clusters.ts';
import type { StatsDatabases } from '../../src/db/clusters.ts';
import type { StatsRequestContext } from '../../src/auth/internal-token.ts';
import { executeQuery } from '../../src/semantic/execute.ts';
import type { QueryResponse } from '../../src/semantic/execute.ts';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { Secret } from '../../src/secret.ts';
import { IDS } from './stats-fixture.ts';
import { testMongoUri } from './mongo.ts';

/** The instant tests resolve relative periods at: 2026-05-05 11:00 in Rome (accounting day of the fixture's place 1: May 5). */
export const NOW = '2026-05-05T09:00:00Z';

/** Opened read-only databases of a test run and how to close them. */
export interface OpenedStats {
  readonly databases: StatsDatabases;
  close(): Promise<void>;
}

/** Opens the read-only accessors on the test MongoDB with the given database name prefix. */
export async function openStats(prefix: string): Promise<OpenedStats> {
  const registry = createClusterClients({
    appEnv: 'development',
    dbNamePrefix: prefix,
    clusters: new Map([['cluster0', new Secret(testMongoUri())]]),
    commonCluster: 'cluster0',
    defaultGroupCluster: 'cluster0',
    readPreference: 'secondaryPreferred',
    mongodbMaxPoolSize: 3,
    mongodbServerSelectionTimeoutMs: 2000,
  });
  const { background } = await connectClusters(registry, () => undefined);
  await background;
  return { databases: createStatsDatabases(registry), close: async () => void (await closeClusters(registry, () => undefined)) };
}

/** A token context for the fixture: group A, the whole group, no UM, Italian. */
export function context(overrides: Partial<StatsRequestContext> = {}): StatsRequestContext {
  return { groupId: IDS.groupA, cluster: null, actor: { kind: 'user', id: IDS.user1, role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null, ...overrides };
}

/** Validates a body and runs it. */
export async function run(databases: StatsDatabases, body: Record<string, unknown>, ctx: StatsRequestContext = context(), maxTimeMs = 60_000, signal: AbortSignal = new AbortController().signal, now: () => number = () => Date.parse(NOW)): Promise<QueryResponse> {
  return executeQuery({ databases, context: ctx, request: parseQueryRequest(body, { customerData: ctx.customerData }), maxTimeMs, signal, now });
}
