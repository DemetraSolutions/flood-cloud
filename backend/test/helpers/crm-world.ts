import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from './backoffice.ts';
import { startFakeStats } from './fake-stats.ts';
import type { FakeStats } from './fake-stats.ts';
import { legacyPermissions } from './legacy-fixtures.ts';
import { openTestDatabases } from './mongo.ts';
import type { TestDatabases } from './mongo.ts';
import { startStoreWorld } from './store-keys.ts';
import type { StoreWorld } from './store-keys.ts';

/** The hexadecimal text of an id. */
export const hex = (id: ObjectId): string => id.toHexString();

/** One answer of the API, body read. */
export interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: any;
  readonly text: string;
}

/** A world for the tests of the tags and segments of the CRM: throw-away databases, the real app and a fake statistics service. */
export interface CrmWorld {
  readonly ctx: TestDatabases;
  readonly world: StoreWorld;
  readonly fake: FakeStats;
  /** A request of a user with a token. */
  req(token: string, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>;
  /** A raw request with the proof of a token (a body of the test's choosing). */
  raw(token: string, method: string, path: string, body: string | undefined, headers: Record<string, string>): Promise<Answer>;
  close(): Promise<void>;
}

/**
 * Starts a world.
 *
 * @param env Extra environment of the app.
 */
export async function startCrmWorld(env: Record<string, string | undefined> = {}): Promise<CrmWorld> {
  const ctx = await openTestDatabases();
  let clock: () => number = Date.now;
  const fake = await startFakeStats({ now: () => clock() });
  const world = await startStoreWorld(ctx, { env: { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId, STATS_UM_TTL_MINUTES: '5', RATE_LIMIT_STATS_PER_USER: '100000', ...env } });
  clock = () => world.office.clock.now();
  const answer = async (response: Response): Promise<Answer> => {
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: (() => {
        try {
          return JSON.parse(text);
        } catch {
          return undefined;
        }
      })(),
      text,
    };
  };
  return {
    ctx,
    world,
    fake,
    req: async (token, method, path, body, headers) => answer(await world.office.call(method, path, token, body, headers)),
    raw: async (token, method, path, body, headers) => answer(await fetch(`${world.office.app.baseUrl}/v1${path}`, { method, headers: { ...world.office.userHeaders(method, path, token), ...headers }, ...(body === undefined ? {} : { body }) })),
    close: async () => {
      await world.office.close();
      await fake.close();
      await ctx.cleanup();
    },
  };
}

/** The permission matrix of a user: the CRM with the flags given, the statistics and the contacts read as asked. */
export const crmMatrix = (crm: { r?: boolean; w?: boolean } | null, others: { stats?: boolean; contacts?: boolean } = {}): Document =>
  legacyPermissions({ status: false, modules: { stats: { r: others.stats ?? true, w: false }, contacts: { r: others.contacts ?? false, w: false }, ...(crm === null ? {} : { crm: { r: crm.r ?? false, w: crm.w ?? false } }) } });

/** A user of group 0 (a group administrator by default) with the matrix given. */
export async function crmUser(w: CrmWorld, spec: Document = {}): Promise<ObjectId> {
  return (await addUser(w.ctx, w.world.office, { role: 'SA', permissions: crmMatrix({ r: true, w: true }, { contacts: true }), ...spec })).id;
}

/** A company or place administrator of group 0 with the places given. */
export async function crmPerimeterUser(w: CrmWorld, role: 'CA' | 'PA', placeIds: ObjectId[], permissions: Document = crmMatrix({ r: true, w: true })): Promise<ObjectId> {
  const companyId = (await w.ctx.databases.common().collection('places').findOne({ _id: placeIds[0]! }))!['companyId'] as ObjectId;
  return crmUser(w, { role, companyId, placeId: placeIds[0], placesId: placeIds, permissions });
}

/** The path of a CRM resource of group `index`. */
export const crmBase = (w: CrmWorld, resource: string, index = 0): string => `/groups/${hex(w.world.group(index).groupId)}/crm/${resource}`;

/** A filter of one group with one condition. */
export const single = (condition: Document): Document => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });

/** A filter on the visits. */
export const visitsFilter = (value = 3): Document => single({ measure: 'visits', operator: 'gte', value, window: 'window' });

/** A client of one user that moves to a fresh user every few calls, so the per-minute limits of the CRM never get in the way of a long test. */
export interface Rotating {
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>;
  /** The current user. */
  user(): ObjectId;
}

/**
 * Builds a rotating client.
 *
 * @param w The world.
 * @param spec The spec of every user.
 * @param every Calls per user.
 */
export function rotating(w: CrmWorld, spec: Document = {}, every = 10): Rotating {
  let current: ObjectId | undefined;
  let count = 0;
  return {
    user: () => current!,
    call: async (method, path, body, headers) => {
      if (current === undefined || count >= every) {
        current = await crmUser(w, spec);
        count = 0;
      }
      count += 1;
      const token = await w.world.as.tokenOf(current);
      return w.req(token, method, path, body, headers);
    },
  };
}

/** The `ETag` of an answer. */
export const etagOf = (answer: { headers: Headers }): string => {
  const value = answer.headers.get('etag');
  assert.ok(value !== null, 'the answer has an ETag');
  return value;
};
