import { existsSync } from 'node:fs';
import { createTokenVerifier } from './auth/internal-token.ts';
import { loadConfig } from './config.ts';
import type { Config } from './config.ts';
import { closeClusters, connectClusters, createClusterClients, createStatsDatabases } from './db/clusters.ts';
import type { ClientFactory, ClusterRegistry } from './db/clusters.ts';
import { createRouter } from './http/router.ts';
import { createStatsServer } from './http/server.ts';
import type { StatsServer } from './http/server.ts';
import { createLogger } from './logger.ts';
import type { Logger } from './logger.ts';
import { createRoutes } from './routes.ts';

/** Maximum wait for the requests in progress during the shutdown. */
export const SHUTDOWN_GRACE_MS = 20_000;

/** The parts of the Node `process` the service uses (replaceable in tests). */
export interface ProcessLike {
  readonly env: Record<string, string | undefined>;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  loadEnvFile(path: string): void;
  exit(code: number): void;
  on(event: 'SIGTERM' | 'SIGINT' | 'uncaughtException' | 'unhandledRejection', listener: (...args: unknown[]) => void): unknown;
}

/** Collaborators of {@link startService} that tests can replace. */
export interface ServiceDeps {
  /** Tells whether a `.env` file exists in the working directory (the real check by default). */
  readonly dotEnvExists?: () => boolean;
  /** Builds each MongoDB client (the driver constructor by default). */
  readonly clientFactory?: ClientFactory;
}

/** Handle of a running service. */
export interface RunningService {
  readonly registry: ClusterRegistry;
  readonly server: StatsServer;
  /** The port actually bound. */
  readonly port: number;
  /** Starts the graceful shutdown (idempotent); settles after the exit was requested. */
  shutdown(signal: string): Promise<void>;
}

/**
 * Loads `.env` into `env`, ignoring only a missing file.
 *
 * @param proc Process abstraction.
 * @throws {Error} Any error other than `ENOENT` (for example a permission or parse error).
 */
export function loadDotEnv(proc: Pick<ProcessLike, 'loadEnvFile'>): void {
  try {
    proc.loadEnvFile('.env');
  } catch (error) {
    if (!(error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT')) {
      throw error;
    }
  }
}

/**
 * Entry point logic: the only place that reads `process.env`, opens the port and handles signals.
 * A startup failure (invalid configuration, `.env` in production, the common cluster or the port unavailable) is logged
 * and ends with exit code 1. On SIGTERM/SIGINT it stops accepting connections, waits for the requests in progress
 * (at most {@link SHUTDOWN_GRACE_MS}), closes the MongoDB clients and exits with 0.
 *
 * @param proc The Node `process` (or a test double).
 * @param deps Replaceable collaborators; the real ones by default.
 * @returns The running service, or `undefined` if startup failed (exit already requested).
 * @throws {Error} If `.env` exists but cannot be read.
 */
export async function startService(proc: ProcessLike, deps: ServiceDeps = {}): Promise<RunningService | undefined> {
  loadDotEnv(proc);

  const fail = (logger: Logger, message: string, fields: Record<string, unknown>): undefined => {
    logger.error(message, fields);
    proc.exit(1);
    return undefined;
  };

  const result = loadConfig(proc.env);
  if (!result.ok) {
    const early = createLogger({ level: 'error', write: (line) => proc.stderr.write(`${line}\n`), now: Date.now });
    return fail(early, 'invalid configuration', { issues: result.issues });
  }
  const config: Config = result.config;
  const logger = createLogger({ level: config.logLevel, write: (line) => proc.stdout.write(`${line}\n`), now: Date.now });

  // A deployed image takes its secrets from the secret manager: a `.env` next to a production process is refused.
  if (config.appEnv === 'production' && (deps.dotEnvExists ?? (() => existsSync('.env')))()) {
    return fail(logger, 'a .env file exists in the working directory: in production secrets come from the secret manager, remove it', {});
  }

  const onCloseError = (clusterId: string, error: unknown): void => logger.error('closing a MongoDB client failed', { clusterId, error });
  let registry: ClusterRegistry;
  try {
    registry = createClusterClients(config, deps.clientFactory);
  } catch (error) {
    return fail(logger, 'MongoDB client cannot be created', { error });
  }
  try {
    // The common cluster is awaited; the others connect in the background and report their failures through the callback.
    await connectClusters(registry, (failure) => logger.warn('cluster connection failed', { ...failure }));
  } catch (error) {
    await closeClusters(registry, onCloseError);
    return fail(logger, 'MongoDB is not available', { error });
  }

  const databases = createStatsDatabases(registry);
  const server = createStatsServer({
    router: createRouter(createRoutes(databases, config)),
    verifier: createTokenVerifier({ keys: config.tokenKeys, clusters: new Set(config.clusters.keys()), now: Date.now }),
    logger,
    pingCommon: databases.pingCommon,
    bodyLimitBytes: config.requestBodyLimitBytes,
    maxConcurrentRequests: config.maxConcurrentRequests,
    requestTimeoutMs: config.requestTimeoutMs,
    now: Date.now,
  });
  let port: number;
  try {
    port = await server.listen(config.port);
  } catch (error) {
    await closeClusters(registry, onCloseError);
    return fail(logger, 'the HTTP server cannot listen', { error, port: config.port });
  }
  logger.info('stats service started', { appEnv: config.appEnv, port, clusters: config.clusters.size });

  let stopping: Promise<void> | null = null;
  const shutdown = (signal: string): Promise<void> => {
    stopping ??= (async () => {
      logger.info('shutting down', { signal });
      await server.close(SHUTDOWN_GRACE_MS);
      const clean = await closeClusters(registry, onCloseError);
      if (!clean) {
        proc.exit(1);
        return;
      }
      logger.info('stats service stopped');
      proc.exit(0);
    })();
    return stopping;
  };

  proc.on('SIGTERM', () => void shutdown('SIGTERM'));
  proc.on('SIGINT', () => void shutdown('SIGINT'));
  proc.on('uncaughtException', (error) => {
    logger.error('uncaught exception', { error });
    proc.exit(1);
  });
  proc.on('unhandledRejection', (reason) => {
    logger.error('unhandled rejection', { error: reason });
    proc.exit(1);
  });

  return { registry, server, port, shutdown };
}

if (import.meta.main) {
  await startService(process);
}
