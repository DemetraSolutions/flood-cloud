import type { ObjectId } from 'mongodb';
import { createBackofficeModules, createPublicApiModules } from '../../src/composition.ts';
import type { StoreStreamHub, StoreStreamTiming } from '../../src/modules/store-events/store-events.hub.ts';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import type { RateLimiter } from '../../src/shared/security/rate-limit/rate-limiter.ts';
import { memoryActivityLog, memoryRateLimiter } from './activity.ts';
import type { MemoryActivityLog } from './activity.ts';
import { memoryLogger, startApp, testConfig } from './app.ts';
import type { TestServer } from './app.ts';
import { TEST_PEPPER } from './backoffice.ts';
import type { TestDatabases } from './mongo.ts';

/** Thresholds high enough for a peer that is not about rate limits. */
const GENEROUS = { RATE_LIMIT_API_PER_STORE: '100000', RATE_LIMIT_STORE_STREAM_PER_STORE: '100000', RATE_LIMIT_UNAUTHENTICATED_PER_IP: '100000' };

/** Another instance of the application over the same databases: what a second pod is. */
export interface Peer {
  readonly baseUrl: string;
  readonly app: TestServer;
  readonly storeStream: StoreStreamHub;
  readonly activity: MemoryActivityLog;
  /** Events of the logger of this instance (parsed lines). */
  readonly logEvents: Array<Record<string, unknown>>;
  /** Stops the streams and the server. */
  close(): Promise<void>;
}

/** Options of {@link startPeer}. */
export interface PeerOptions {
  readonly env?: Record<string, string | undefined>;
  readonly timing?: Partial<StoreStreamTiming>;
  readonly random?: () => number;
  readonly rateLimiter?: RateLimiter;
}

/**
 * Starts one more instance of the application (the backoffice and the public API, as the server composes them) listening on its own port over the databases of the test. The store keys, the groups and the channels are the ones the first instance of the world uses.
 *
 * @param ctx Throw-away databases, already seeded by the world.
 * @param options Environment, times and random numbers of the streams, and the limiter of this instance.
 */
export async function startPeer(ctx: TestDatabases, options: PeerOptions = {}): Promise<Peer> {
  const env = { LEGACY_PASSWORD_PEPPER: TEST_PEPPER, ...GENEROUS, ...options.env };
  const config = testConfig(env);
  const logs = memoryLogger();
  const activity = memoryActivityLog();
  const rateLimiter = options.rateLimiter ?? memoryRateLimiter();
  const modules = createBackofficeModules({
    config,
    databases: ctx.databases,
    activityLog: activity,
    logger: logs.logger,
    rateLimiter,
    storeStream: { ...(options.timing === undefined ? {} : { timing: options.timing }), ...(options.random === undefined ? {} : { random: options.random }) },
  });
  const publicApi = createPublicApiModules({ config, databases: ctx.databases, activityLog: activity, logger: logs.logger, rateLimiter, catalog: modules.catalog, crm: modules.crm });
  const app = await startApp(
    {
      config,
      logger: logs.logger,
      activityLog: activity,
      rateLimiter,
      routes: { v1: modules.routes, public: publicApi.routes },
      authenticate: { v1: modules.authenticate, store: modules.authenticateStore, public: publicApi.authenticate },
      groupAccess: { groups: modules.groups },
      mcp: modules.mcp,
      securityPolicy: modules.securityPolicy,
    },
    env,
  );
  return {
    baseUrl: app.baseUrl,
    app,
    storeStream: modules.storeStream,
    activity,
    logEvents: logs.events,
    close: async () => {
      await modules.storeStream.stop();
      await app.close();
      await modules.indexWork.idle();
    },
  };
}

/** What a writer of events does after the commit, from whatever instance: raises the signal of the channel of a point of sale. */
export const announceTo = (ctx: TestDatabases) => async (groupId: ObjectId, placeId: ObjectId, seq: number): Promise<void> => {
  await createStoreEventsRepository(ctx.databases).announce(groupId, placeId, seq);
};
