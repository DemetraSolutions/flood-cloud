import { MongoClient } from 'mongodb';
import type { Abortable, AggregateOptions, AggregationCursor, CountDocumentsOptions, Db, DistinctOptions, Document, FindCursor, FindOptions } from 'mongodb';
import type { ClusterId, Config } from '../config.ts';
import { commonDatabaseName, groupDatabaseName } from './names.ts';

/** Application name reported to the server, visible in logs and `currentOp`. */
export const MONGO_APP_NAME = 'flood-cloud-stats-service';

/** The configuration fields the database layer reads. */
export type DatabaseConfig = Pick<
  Config,
  'appEnv' | 'dbNamePrefix' | 'clusters' | 'commonCluster' | 'defaultGroupCluster' | 'readPreference' | 'mongodbMaxPoolSize' | 'mongodbServerSelectionTimeoutMs'
>;

/** Thrown when a token names a cluster this process has no connection for (the HTTP layer answers `503 CLUSTER_UNAVAILABLE`). */
export class ClusterUnavailableError extends Error {
  readonly clusterId: ClusterId;

  /** @param clusterId The requested cluster id (not a secret). */
  constructor(clusterId: ClusterId) {
    super('The requested cluster is not available');
    this.clusterId = clusterId;
    this.name = 'ClusterUnavailableError';
  }
}

/** The only read operations the service can run on a collection: no write method is exposed. */
export interface ReadOnlyCollection {
  find(filter: Document, options?: FindOptions & Abortable): FindCursor<Document>;
  aggregate(pipeline: Document[], options?: AggregateOptions & Abortable): AggregationCursor<Document>;
  countDocuments(filter?: Document, options?: CountDocumentsOptions): Promise<number>;
  distinct(key: string, filter?: Document, options?: DistinctOptions): Promise<unknown[]>;
}

/** A database that can only be read. */
export interface ReadOnlyDb {
  collection(name: string): ReadOnlyCollection;
}

/** Read-only access to the databases of every configured cluster. */
export interface StatsDatabases {
  /**
   * The database of a group.
   *
   * @param groupId The group id, 24 lowercase hex characters.
   * @param cluster The cluster id from the token, or `null` for the default cluster of the groups.
   * @throws {ClusterUnavailableError} If the cluster is not configured.
   * @throws {Error} If `groupId` is malformed.
   */
  group(groupId: string, cluster: ClusterId | null): ReadOnlyDb;
  /** The common database, on the common cluster. */
  common(): ReadOnlyDb;
  /**
   * Pings the common cluster.
   *
   * @param timeoutMs Longest wait.
   * @throws {Error} If the cluster does not answer.
   */
  pingCommon(timeoutMs: number): Promise<void>;
}

/** All the process-wide clients, one per cluster. */
export interface ClusterRegistry {
  readonly clients: ReadonlyMap<ClusterId, MongoClient>;
  readonly config: DatabaseConfig;
}

/** Builds a client from the connection string and the options; replaceable in tests. */
export type ClientFactory = (uri: string, options: ConstructorParameters<typeof MongoClient>[1]) => MongoClient;

const defaultFactory: ClientFactory = (uri, options) => new MongoClient(uri, options);

/** Whether the resolved options enable TLS and leave certificate and hostname verification on. */
function hasStrictTls(client: MongoClient): boolean {
  const { tls, tlsInsecure, rejectUnauthorized, checkServerIdentity } = client.options as {
    tls?: boolean;
    tlsInsecure?: boolean;
    rejectUnauthorized?: boolean;
    checkServerIdentity?: unknown;
  };
  return tls === true && tlsInsecure !== true && rejectUnauthorized !== false && checkServerIdentity === undefined;
}

/**
 * Creates (without connecting) one client per configured cluster, each on its dedicated read-only connection string.
 * The node selection options (for example the analytics tag) are in the connection string.
 *
 * @param config The database configuration.
 * @param factory Client factory, the driver constructor by default.
 * @returns The registry.
 * @throws {Error} If a connection string cannot be parsed or, in production, does not use strict TLS
 * (driver errors never echo credentials).
 */
export function createClusterClients(config: DatabaseConfig, factory: ClientFactory = defaultFactory): ClusterRegistry {
  const clients = new Map<ClusterId, MongoClient>();
  for (const [id, uri] of config.clusters) {
    const client = factory(uri.reveal(), {
      appName: MONGO_APP_NAME,
      readPreference: config.readPreference,
      retryWrites: false,
      serverSelectionTimeoutMS: config.mongodbServerSelectionTimeoutMs,
      connectTimeoutMS: config.mongodbServerSelectionTimeoutMs,
      maxPoolSize: config.mongodbMaxPoolSize,
    });
    if (config.appEnv === 'production' && !hasStrictTls(client)) {
      throw new Error('MongoDB client is not configured for TLS with full certificate and hostname verification');
    }
    clients.set(id, client);
  }
  return { clients, config };
}

/** Which cluster failed to connect. */
export interface ConnectFailure {
  readonly clusterId: ClusterId;
  /** `common` for the cluster of the common database, `group` for the others. */
  readonly role: 'common' | 'group';
  /** Error class name only: driver messages may echo hosts. */
  readonly errorName: string;
}

/**
 * Connects the common cluster (awaited, failure propagates) and starts connecting every other cluster without
 * blocking: their failures go to `onFailure` (id and role only, never the URI) and the driver reconnects on first use.
 *
 * @param registry The clients.
 * @param onFailure Called for each background failure.
 * @returns `background`, which settles when every other attempt has finished (it never rejects).
 * @throws {Error} If the common cluster cannot be reached.
 */
export async function connectClusters(registry: ClusterRegistry, onFailure: (failure: ConnectFailure) => void): Promise<{ readonly background: Promise<void> }> {
  const commonId = registry.config.commonCluster;
  await (registry.clients.get(commonId) as MongoClient).connect();
  const attempts: Array<Promise<void>> = [];
  for (const [clusterId, client] of registry.clients) {
    if (clusterId === commonId) {
      continue;
    }
    attempts.push(
      client.connect().then(
        () => undefined,
        (error: unknown) => onFailure({ clusterId, role: 'group', errorName: error instanceof Error ? error.name : typeof error }),
      ),
    );
  }
  return { background: Promise.all(attempts).then(() => undefined) };
}

/**
 * Closes every client; each close is attempted even if another fails.
 *
 * @param registry The clients.
 * @param onError Called with the cluster id and the error of each failed close.
 * @returns `true` when all closed cleanly.
 */
export async function closeClusters(registry: ClusterRegistry, onError: (clusterId: ClusterId, error: unknown) => void): Promise<boolean> {
  let clean = true;
  for (const [clusterId, client] of registry.clients) {
    try {
      await client.close();
    } catch (error) {
      clean = false;
      onError(clusterId, error);
    }
  }
  return clean;
}

/** Narrows a driver database to its read operations. */
function readOnly(db: Db): ReadOnlyDb {
  return {
    collection(name) {
      const collection = db.collection<Document>(name);
      return {
        find: (filter, options) => collection.find(filter, options),
        aggregate: (pipeline, options) => collection.aggregate(pipeline, options),
        countDocuments: (filter = {}, options) => collection.countDocuments(filter, options),
        distinct: (key, filter = {}, options = {}) => collection.distinct(key, filter, options),
      };
    },
  };
}

/**
 * Builds the read-only database accessors over the clients.
 *
 * @param registry The clients.
 * @returns The accessors; no function of them can write.
 */
export function createStatsDatabases(registry: ClusterRegistry): StatsDatabases {
  const names = { prefix: registry.config.dbNamePrefix, appEnv: registry.config.appEnv };
  const clientOf = (clusterId: ClusterId): MongoClient => {
    const client = registry.clients.get(clusterId);
    if (client === undefined) {
      throw new ClusterUnavailableError(clusterId);
    }
    return client;
  };
  return {
    group: (groupId, cluster) => readOnly(clientOf(cluster ?? registry.config.defaultGroupCluster).db(groupDatabaseName(names, groupId))),
    common: () => readOnly(clientOf(registry.config.commonCluster).db(commonDatabaseName(names))),
    pingCommon: async (timeoutMs) => {
      await clientOf(registry.config.commonCluster).db('admin').command({ ping: 1 }, { timeoutMS: timeoutMs });
    },
  };
}
