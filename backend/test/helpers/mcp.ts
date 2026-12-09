import type { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { TEST_PASSWORD, addUser } from './backoffice.ts';
import { startFakeStats } from './fake-stats.ts';
import type { FakeStats, StatsReply } from './fake-stats.ts';
import { openTestDatabases } from './mongo.ts';
import type { TestDatabases } from './mongo.ts';
import { startStoreWorld } from './store-keys.ts';
import type { StoreWorld } from './store-keys.ts';
import type { Reply } from './users.ts';

/** The origin the world lets through on `/mcp`. */
export const ALLOWED_ORIGIN = 'https://assistant.example.test';

/** The semantic layer the fake statistics service describes. */
export const FAKE_CATALOG = {
  lang: 'en',
  summary: 'The layer',
  measures: [{ name: 'revenue' }, { name: 'salesCount' }],
  dimensions: [{ name: 'day' }],
  levels: [],
  filters: [],
  request: {},
  schemas: {
    query: { type: 'object', title: 'query body', properties: { from: { type: 'string' }, queries: { type: 'array', items: { type: 'object', properties: { measures: { type: 'array', items: { type: 'string' } } } } } } },
    compare: { type: 'object', title: 'compare body' },
    advancedReport: { type: 'object', title: 'report body' },
    view: { oneOf: [{ type: 'object', title: 'view body', properties: { params: { type: 'object', properties: { measure: { type: 'string' } } } } }] },
  },
};

/** The guides the fake statistics service answers: the glossary and one guide of a page. */
export const FAKE_GUIDES = {
  lang: 'en',
  guides: [
    { id: 'glossary.revenue', title: 'Revenue', text: '**What it is**\nWhat was sold, tax included.', related: ['glossary.period'] },
    { id: 'glossary.period', title: 'Period', text: 'The days a statistic reads.', related: [] },
    { id: 'dashboard.sales', title: 'Sales', text: 'The three big figures.', related: ['glossary.revenue'] },
  ],
};

/** A valid body of a query. */
export const QUERY = { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'sales', measures: ['revenue'], dimensions: ['day'] }] };

/** What an answer of the MCP server looks like once read. */
export interface McpAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: any;
  readonly text: string;
}

/** A backoffice over throw-away databases, with a fake statistics service and the helpers of the MCP tests. */
export interface McpWorld {
  readonly ctx: TestDatabases;
  readonly world: StoreWorld;
  readonly fake: FakeStats;
  /** What the fake answers on the routes that are not the catalog (the catalog is always `FAKE_CATALOG`). */
  setStats(reply: StatsReply | ((request: Parameters<Extract<Parameters<FakeStats['reply']>[0], (...args: never[]) => unknown>>[0]) => StatsReply)): void;
  /** A user of group 0 (a group administrator unless overridden) with the shared password. */
  newUser(overrides?: Document): Promise<{ id: ObjectId; name: string }>;
  /** A request as a user to `/v1`. */
  as(actor: ObjectId, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Reply<any>>;
  /** Sets the policy of the MCP tokens as the platform administrator does. */
  setPolicy(value: 'enabled' | 'disabled'): Promise<void>;
  /** `POST /v1/me/mcp-tokens` as a user, with the right password unless overridden. */
  create(actor: ObjectId, body?: Record<string, unknown>): Promise<Reply<any>>;
  /** A request to `/mcp`. */
  mcp(token: string | undefined, body: unknown, headers?: Record<string, string>): Promise<McpAnswer>;
  /** The documents of `mcpTokens`. */
  stored(filter?: Document): Promise<Document[]>;
  /** The entries of the activity log with an action. */
  entries(action: string): Array<{ readonly metadata?: Record<string, unknown>; readonly actor: { id?: ObjectId; kind: string; role?: string }; readonly resource?: { type: string; id?: string }; readonly outcome: string; readonly groupId?: ObjectId }>;
  close(): Promise<void>;
}

/**
 * Starts the world of the MCP tests: the backoffice over its own throw-away databases, a fake statistics service that verifies the signed token with the real verifier, the policy `mcpTokens` enabled.
 *
 * @param env Environment overrides.
 * @param enabled Whether the policy starts `enabled` (the default).
 */
export async function startMcpWorld(env: Record<string, string | undefined> = {}, enabled = true): Promise<McpWorld> {
  const ctx = await openTestDatabases();
  let clock: () => number = Date.now;
  const fake = await startFakeStats({ now: () => clock() });
  let override: Parameters<FakeStats['reply']>[0] = {};
  fake.reply((request) => (request.target === '/internal/v1/catalog' ? { json: { data: FAKE_CATALOG } } : request.target === '/internal/v1/guides' ? { json: { data: FAKE_GUIDES } } : typeof override === 'function' ? override(request) : override));
  let world: StoreWorld;
  try {
    world = await startStoreWorld(ctx, {
    env: { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId, MCP_ALLOWED_ORIGINS: ALLOWED_ORIGIN, RATE_LIMIT_STATS_PER_USER: '100000', ...env },
    });
  } catch (error) {
    // A world that cannot start must not leave its fake service and its databases open: the test process would never end.
    await fake.close();
    await ctx.cleanup();
    throw error;
  }
  clock = () => world.office.clock.now();
  const as: McpWorld['as'] = (actor, method, path, body, headers) => world.as.call(actor, method, path, body, headers);
  const setPolicy: McpWorld['setPolicy'] = async (value) => {
    const current = await as(world.office.cluster.psa, 'GET', '/settings/security-policy');
    const saved = await as(world.office.cluster.psa, 'PUT', '/settings/security-policy', { mcpTokens: value }, { 'if-match': current.headers.get('etag')! });
    if (saved.status !== 200) {
      throw new Error(`setting the policy answered ${String(saved.status)}`);
    }
  };
  if (enabled) {
    await setPolicy('enabled');
  }
  return {
    ctx,
    world,
    fake,
    setStats: (reply) => void (override = reply as never),
    newUser: (overrides = {}) => addUser(ctx, world.office, overrides),
    as,
    setPolicy,
    create: (actor, body = {}) => as(actor, 'POST', '/me/mcp-tokens', { name: 'Assistant', expiresInDays: 30, password: TEST_PASSWORD, ...body }),
    mcp: async (token, body, headers = {}) => {
      const response = await fetch(`${world.office.app.baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token === undefined ? {} : { authorization: `Bearer ${token}` }), ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = text === '' ? undefined : JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      return { status: response.status, headers: response.headers, body: parsed, text };
    },
    stored: (filter = {}) => ctx.databases.common().collection('mcpTokens').find(filter).toArray(),
    entries: (action) => world.office.activity.entries.filter((entry) => entry.action === action) as never,
    close: async () => {
      await world.office.close();
      await fake.close();
      await ctx.cleanup();
    },
  };
}

/** A JSON-RPC request. */
export const rpc = (method: string, params?: unknown, id: string | number = 1): object => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

/** A call of a tool. */
export const toolCall = (name: string, args?: unknown, meta?: unknown, id: string | number = 1): object => rpc('tools/call', { name, ...(args === undefined ? {} : { arguments: args }), ...(meta === undefined ? {} : { _meta: meta }) }, id);

/** The events of a `text/event-stream` text. */
export const eventsOf = (text: string): Array<Record<string, any>> =>
  text
    .split('\n\n')
    .filter((block) => block.startsWith('event: message\ndata: '))
    .map((block) => JSON.parse(block.slice('event: message\ndata: '.length)) as Record<string, any>);
