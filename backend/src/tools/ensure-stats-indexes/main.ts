import { ObjectId } from 'mongodb';
import { APP_ENVS, loadDatabaseConfig } from '../../config.ts';
import type { AppEnv } from '../../config.ts';
import { createMongoClient } from '../../db/client.ts';
import { closeClusters, createClusterClients } from '../../db/clusters.ts';
import type { ClusterRegistry } from '../../db/clusters.ts';
import { createDatabases } from '../../db/databases.ts';
import { GROUP_ID_PATTERN } from '../../db/names.ts';
import { createSalesIndexes } from '../../modules/sales/sales.indexes.ts';
import { createStatsIndexes } from '../../modules/stats/stats.indexes.ts';
import { createWarehouseIndexes } from '../../modules/warehouse/warehouse.indexes.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { safeMessage } from '../profile-legacy/main.ts';
import { planGroups } from '../sync-copies/plan.ts';

/** Everything {@link main} needs from the process, injectable for tests. */
export interface MainDeps {
  /** Environment variables (after the optional `.env` has been loaded). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Loads `.env` into the environment; may throw (`ENOENT` is tolerated). */
  readonly loadEnvFile: () => void;
  /** Writes a line to the standard output. */
  readonly info: (line: string) => void;
  /** Writes a line to the standard error. */
  readonly error: (line: string) => void;
  /** Configuration loader; tests swap it to build a custom configuration. */
  readonly loadDatabaseConfig?: typeof loadDatabaseConfig;
  /** Client factory; tests swap it to reach the local MongoDB. */
  readonly createClient?: typeof createMongoClient;
}

const USAGE = 'Usage: node src/tools/ensure-stats-indexes/cli.ts [--env development|production] [--group <24 hexadecimal characters>]';

/** The validated command line. */
interface Args {
  env: AppEnv;
  group: ObjectId | null;
}

/**
 * Reads the command line: any order of `--env <development|production>` (default `development`) and `--group <24 lowercase hex>`, each at most once.
 *
 * @returns The arguments, or `undefined` for anything else.
 */
function parseArgs(argv: readonly string[]): Args | undefined {
  const args: Args = { env: 'development', group: null };
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] as string;
    if (seen.has(flag)) {
      return undefined;
    }
    seen.add(flag);
    const value = argv[(index += 1)];
    if (flag === '--env' && value !== undefined && (APP_ENVS as readonly string[]).includes(value)) {
      args.env = value as AppEnv;
    } else if (flag === '--group' && value !== undefined && GROUP_ID_PATTERN.test(value)) {
      args.group = ObjectId.createFromHexString(value);
    } else {
      return undefined;
    }
  }
  return args;
}

/**
 * Entry point of the command that creates the indexes of the statistics (`sales { placeId, date }` and `documents { type, placeId, date }` `pos_gameswin { placeId, date }` and `logs_rooms { placeId, date }`, decision 16 of `doc/Tasks.md` 9-duodecies) on every existing group in advance, so the
 * first statistics request of a group does not have to wait for a slow build. The backend creates them by itself on the first request of a group and at the onboarding: this command only anticipates that, and is safe to run again (an
 * index that exists is left as it is).
 *
 * Since December 2026 it anticipates, with the same functions the backend runs at run time, the other indexes whose first build on a large group is slow too: the ones of the reads of the sales (`createSalesIndexes`: the purchases of a customer and the list,
 * `sales { date: -1, _id: -1 }`) and the ones of the `warehouse` collection (`createWarehouseIndexes`: the list, the costs, the inventory and the two partial ones on `saleId` and `documentId`; like the backend, it drops the indexes of the warehouse those replaced, each only
 * when its replacement exists). The three sets are always all tried for a group, and the group counts as done only when all are in place.
 *
 * It refuses to run unless `APP_ENV` equals `--env` (`development` by default), before any connection. The groups are read from the common database and worked on one at a time, in `_id` order; a group with no database is skipped, one on
 * a cluster that is not configured is counted as such, and a group whose indexes could not be created is counted and reported (the group id, the name of the index and the name and code of the error: never the text of a message of the server, never a
 * connection string) while the others go on. The summary is made of counts only.
 *
 * @param argv Arguments after the script name.
 * @param deps Process dependencies.
 * @returns The exit code: 0 when every group is done, 2 when some group failed or sits on a cluster that is not configured, 1 on any error.
 */
export async function main(argv: readonly string[], deps: MainDeps): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed === undefined) {
    deps.error(USAGE);
    return 1;
  }
  try {
    deps.loadEnvFile();
  } catch (error) {
    if (!(error instanceof Error && (error as { code?: unknown }).code === 'ENOENT')) {
      deps.error(safeMessage(error, []));
      return 1;
    }
  }

  let config: ReturnType<typeof loadDatabaseConfig>;
  try {
    config = (deps.loadDatabaseConfig ?? loadDatabaseConfig)(deps.env);
  } catch (error) {
    deps.error(safeMessage(error, []));
    return 1;
  }
  if (config.appEnv !== parsed.env) {
    deps.error(`Refusing to run: APP_ENV does not match the requested environment (--env ${parsed.env}, default development)`);
    return 1;
  }
  const secrets = [...config.clusters.values()].flatMap((cluster) => [cluster.uri.reveal(), ...(cluster.analyticsUri === null ? [] : [cluster.analyticsUri.reveal()])]);
  // The functions that create the indexes log with the group, the index and the name and code of the error, never a message of the server: an index that is there already goes to the standard output, a failure to the standard error.
  const say = (write: (line: string) => void) => (message: string, fields?: Readonly<Record<string, unknown>>) => write(`${message} ${JSON.stringify(fields)}`);
  const note = say(deps.info);
  const logger: Logger = { debug: note, info: note, warn: note, error: say(deps.error) };

  let registry: ClusterRegistry | undefined;
  let exitCode = 0;
  try {
    registry = createClusterClients(config, deps.createClient ?? createMongoClient);
    await registry.clusters.get(config.commonCluster)!.main.connect();
    const databases = createDatabases(registry, { prefix: config.dbNamePrefix, appEnv: config.appEnv });
    const plan = await planGroups(databases, parsed.group);
    const withDatabase = new Map<string, Set<string>>();
    for (const clusterId of plan.clusters) {
      withDatabase.set(clusterId, new Set((await databases.listGroupIds(clusterId)).map((id) => id.toHexString())));
    }
    const counts = { groups: plan.groups.length, done: 0, noDatabase: 0, unknownCluster: 0, failed: 0 };
    for (const group of plan.groups) {
      const hex = group.id.toHexString();
      if (group.cluster === null) {
        counts.unknownCluster += 1;
        deps.error(`Group ${hex}: its cluster is not configured`);
      } else if (!withDatabase.get(group.cluster)!.has(hex)) {
        counts.noDatabase += 1;
      } else {
        try {
          const db = databases.group(group.id, group.cluster);
          // The three sets are all tried, whatever happens to the previous ones.
          const created = [await createStatsIndexes(db, group.id, logger), await createSalesIndexes(db, group.id, logger), await createWarehouseIndexes(db, group.id, logger)];
          if (created.every((done) => done)) {
            counts.done += 1;
          } else {
            counts.failed += 1;
          }
        } catch (error) {
          counts.failed += 1;
          deps.error(`Group ${hex} failed: ${safeMessage(error, secrets)}`);
        }
      }
    }
    deps.info(`Statistics indexes (${config.appEnv}): ${String(counts.groups)} groups, ${String(counts.done)} with the indexes in place, ${String(counts.noDatabase)} without a database, ${String(counts.unknownCluster)} on a cluster that is not configured, ${String(counts.failed)} failed`);
    exitCode = counts.failed > 0 || counts.unknownCluster > 0 ? 2 : 0;
  } catch (error) {
    deps.error(safeMessage(error, secrets));
    exitCode = 1;
  }
  if (registry !== undefined) {
    await closeClusters(registry, (_clusterId, error) => deps.error(safeMessage(error, secrets)));
  }
  return exitCode;
}
