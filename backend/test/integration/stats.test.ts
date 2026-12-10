import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { TEST_PASSWORD, addUser } from '../helpers/backoffice.ts';
import type { Tokens } from '../helpers/backoffice.ts';
import { startFakeStats } from '../helpers/fake-stats.ts';
import type { FakeStats } from '../helpers/fake-stats.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { throughRealLog } from '../helpers/real-log.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

const hex = (id: ObjectId): string => id.toHexString();
const BODY = { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'sales', measures: ['revenue', 'salesCount'], dimensions: ['day'] }] };
const UM_MINUTES = 5;

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: any;
  readonly text: string;
}

/** A world over its own throw-away databases and its own fake statistics service. */
interface World {
  readonly ctx: TestDatabases;
  readonly world: StoreWorld;
  readonly fake: FakeStats;
  /** A request as a user with a token, body read. */
  req(token: string, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>;
  /** A raw request with the proof of a token (a body that is not JSON, a content type of the test's choosing). */
  raw(token: string, method: string, path: string, body: string | undefined, headers: Record<string, string>): Promise<Answer>;
  /** `/groups/<group>/stats/query`. */
  query(index?: number): string;
  /** `/groups/<group>/stats/export`. */
  exportPath(index?: number): string;
  /** A user of group 0 with a PIN of the test's own and the given role/matrix; returns its login. */
  userWith(overrides: Document, pin: string | null): Promise<{ id: ObjectId; name: string }>;
  close(): Promise<void>;
}

async function startWorld(env: Record<string, string | undefined>, configured = true): Promise<World> {
  const ctx = await openTestDatabases();
  let clock: () => number = Date.now;
  const fake = await startFakeStats({ now: () => clock() });
  const world = await startStoreWorld(ctx, {
    env: { ...(configured ? { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId } : {}), STATS_UM_TTL_MINUTES: String(UM_MINUTES), ...env },
  });
  clock = () => world.office.clock.now();
  const answer = async (response: Response): Promise<Answer> => {
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text === '' ? undefined : (() => { try { return JSON.parse(text); } catch { return undefined; } })(), text };
  };
  return {
    ctx,
    world,
    fake,
    req: async (token, method, path, body, headers) => answer(await world.office.call(method, path, token, body, headers)),
    raw: async (token, method, path, body, headers) =>
      answer(await fetch(`${world.office.app.baseUrl}/v1${path}`, { method, headers: { ...world.office.userHeaders(method, path, token), ...headers }, ...(body === undefined ? {} : { body }) })),
    query: (index = 0) => `/groups/${hex(world.group(index).groupId)}/stats/query`,
    exportPath: (index = 0) => `/groups/${hex(world.group(index).groupId)}/stats/export`,
    userWith: async (overrides, pin) => {
      const user = await addUser(ctx, world.office, overrides);
      await ctx.databases.common().collection('users').updateOne({ _id: user.id }, { $set: { pin } });
      return user;
    },
    close: async () => {
      await world.office.close();
      await fake.close();
      await ctx.cleanup();
    },
  };
}

const REPORT = { title: 'Sales', sections: [{ query: 'sales', title: 'Sold', columns: [{ key: 'day', label: 'Day' }, { key: 'revenue', label: 'Revenue' }] }] };
const EXPORT = { format: 'csv', query: BODY, report: REPORT };
const CONTENT_TYPES: Record<string, string> = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };
/** A raw download: the bytes of the answer, undecoded by the test (fetch inflates a compressed one itself). */
const download = async (world: World, token: string, path: string, body: unknown): Promise<{ status: number; headers: Headers; bytes: Buffer }> => {
  const response = await fetch(`${world.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...world.world.office.userHeaders('POST', path, token), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
};

const lastContext = (fake: FakeStats) => fake.seen.at(-1)!.context;
/** The company of a place of the isolation cluster, read from its copy. */
const companyOf = async (world: World, placeId: ObjectId): Promise<ObjectId> => (await world.ctx.databases.common().collection('places').findOne({ _id: placeId }))!['companyId'] as ObjectId;
const code = (answer: Answer): string | undefined => answer.body?.error?.code;

let main: World;
before(async () => {
  main = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000', RATE_LIMIT_STATS_EXPORT_PER_USER: '100000' });
});
after(async () => {
  await main.close();
});

describe('POST /v1/groups/{groupId}/stats/query: who asks and what the statistics service is told', () => {
  it('tells the service the whole group for a platform administrator, a dealer and a group administrator, with the cluster, the actor and the language', async () => {
    const group = main.world.group(0);
    for (const [role, actor] of [['PSA', main.world.office.cluster.psa], ['D', main.world.office.cluster.dealerA], ['SA', group.sa]] as const) {
      main.fake.seen.length = 0;
      const reply = await main.world.as.call(actor, 'POST', main.query(), BODY);
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body, { data: { ok: true } });
      assert.equal(main.fake.seen.length, 1);
      assert.equal(main.fake.seen[0]!.rejected, null);
      assert.deepEqual(lastContext(main.fake), { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(actor), role }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null }, role);
    }
  });

  it('tells the service the places of his companies for a company administrator and his own places for a place administrator', async () => {
    const group = main.world.group(0);
    for (const [role, actor] of [['CA', group.ca], ['PA', group.pa]] as const) {
      main.fake.seen.length = 0;
      assert.equal((await main.world.as.call(actor, 'POST', main.query(), BODY)).status, 200, role);
      assert.deepEqual(lastContext(main.fake), { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(actor), role }, places: [hex(group.ownPlaceId)], um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null }, role);
    }
  });

  it('forwards the body exactly as the token says (the hash of what is sent), whatever the backend does not know about it', async () => {
    main.fake.seen.length = 0;
    const body = { ...BODY, somethingForTheService: { nested: [1, 2, { $weird: true }] } };
    assert.equal((await main.world.as.call(main.world.group(0).sa, 'POST', main.query(), body)).status, 200);
    assert.equal(main.fake.seen[0]!.rejected, null, 'the real verifier accepted the hash of the body');
    assert.equal(main.fake.seen[0]!.rawBody, JSON.stringify(body));
    assert.deepEqual([main.fake.seen[0]!.method, main.fake.seen[0]!.target, main.fake.seen[0]!.headers['content-type']], ['POST', '/internal/v1/query/stream', 'application/json']);
  });

  it('checks the places asked for against the perimeter: inside, forwarded; outside, 404 and never a silent filter; malformed, 422', async () => {
    const group = main.world.group(0);
    for (const actor of [group.ca, group.pa]) {
      main.fake.seen.length = 0;
      const inside = await main.world.as.call(actor, 'POST', main.query(), { ...BODY, places: [hex(group.ownPlaceId)] });
      assert.equal(inside.status, 200);
      assert.deepEqual(lastContext(main.fake)!.places, [hex(group.ownPlaceId)]);
      for (const places of [[hex(group.otherPlaceId)], [hex(group.ownPlaceId), hex(group.otherPlaceId)], [hex(main.world.group(2).ownPlaceId)], [hex(new ObjectId())]]) {
        const outside = await main.world.as.call(actor, 'POST', main.query(), { ...BODY, places });
        assert.deepEqual(main.world.as.failure(outside), { status: 404, code: 'NOT_FOUND', details: undefined });
      }
      assert.equal(main.fake.seen.length, 1, 'nothing outside the perimeter reached the service');
    }
    // A role with the whole group passes the places on: the service answers for a place that does not exist.
    main.fake.seen.length = 0;
    const unknown = hex(new ObjectId());
    main.fake.reply({ status: 404, json: { error: { code: 'PLACE_NOT_FOUND', message: 'Place not found' } } });
    const refused = await main.world.as.call(group.sa, 'POST', main.query(), { ...BODY, places: [unknown] });
    main.fake.reply({});
    assert.deepEqual(main.world.as.failure(refused), { status: 404, code: 'NOT_FOUND', details: undefined });
    assert.deepEqual(lastContext(main.fake)!.places, 'all');
    main.fake.seen.length = 0;
    for (const [places, details] of [
      ['x', [{ field: 'places', issue: 'type' }]],
      [[], [{ field: 'places', issue: 'required' }]],
      [['ABC', 5], [{ field: 'places.0', issue: 'format' }, { field: 'places.1', issue: 'format' }]],
      [[unknown, unknown], [{ field: 'places.1', issue: 'format' }]],
    ] as const) {
      assert.deepEqual(main.world.as.failure(await main.world.as.call(group.sa, 'POST', main.query(), { ...BODY, places })), { status: 422, code: 'VALIDATION_ERROR', details });
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('refuses what it should before the service is called: no credentials, a user without stats.r, another group, a store key, a public key', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    const call = main.world.as.call;
    // Without a token, with a plain Bearer (no downgrade) and with a token without its proof.
    assert.equal((await main.world.office.call('POST', main.query(), undefined, BODY)).status, 401);
    const token = await main.world.as.tokenOf(group.sa);
    assert.equal((await fetch(`${main.world.office.app.baseUrl}/v1${main.query()}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(BODY) })).status, 401);
    assert.equal((await fetch(`${main.world.office.app.baseUrl}/v1${main.query()}`, { method: 'POST', headers: { authorization: `DPoP ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(BODY) })).status, 401);
    // The matrix of the user: stats.r off (also with stats.w on, which grants nothing). An employee cannot even log in to the backoffice.
    for (const modules of [{ stats: { r: false, w: false } }, { stats: { r: false, w: true } }, { documents: { r: true, w: true } }]) {
      const user = await main.userWith({ role: 'PA', placeId: group.ownPlaceId, companyId: await companyOf(main, group.ownPlaceId), permissions: legacyPermissions({ status: false, modules }) }, null);
      assert.deepEqual(main.world.as.failure(await call(user.id, 'POST', main.query(), BODY)), { status: 403, code: 'FORBIDDEN', details: undefined }, JSON.stringify(modules));
    }
    // The groups apart: another group of the same dealer, a group of another dealer, one that does not exist, an id that is not one.
    for (const actor of [group.sa, group.ca, group.pa]) {
      assert.equal((await call(actor, 'POST', main.query(1), BODY)).status, 404);
    }
    assert.equal((await call(main.world.office.cluster.dealerA, 'POST', main.query(2), BODY)).status, 404);
    assert.equal((await call(group.sa, 'POST', `/groups/${hex(new ObjectId())}/stats/query`, BODY)).status, 404);
    assert.equal((await call(group.sa, 'POST', '/groups/not-an-id/stats/query', BODY)).status, 404);
    // The key of a store and the public surface never reach it.
    const key = await main.world.activate(group.ownPlaceId);
    assert.deepEqual((await main.world.asStore(key.key, 'POST', main.query(), BODY)).body.error.code, 'FORBIDDEN');
    // The public surface has no such route: it is a 404 with or without a key.
    assert.equal((await main.world.office.publicCall('POST', `/groups/${hex(group.groupId)}/stats/query`, undefined)).status, 404);
    assert.equal(main.fake.seen.length, 0, 'the service was never called');
  });

  it('answers 413 above 64 KB, 415 for another content type, 400 for broken JSON and 422 for a body that is missing or not an object, all before the service', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    main.fake.seen.length = 0;
    assert.equal((await main.raw(token, 'POST', main.query(), JSON.stringify({ ...BODY, padding: 'x'.repeat(70_000) }), { 'content-type': 'application/json' })).status, 413);
    assert.equal((await main.raw(token, 'POST', main.query(), JSON.stringify(BODY), { 'content-type': 'text/plain' })).status, 415);
    assert.equal(code(await main.raw(token, 'POST', main.query(), '{"from":', { 'content-type': 'application/json' })), 'MALFORMED_JSON');
    // The parser accepts objects and arrays only: a scalar is a broken body (400), an array is a body of the wrong type (422).
    assert.equal((await main.raw(token, 'POST', main.query(), '[]', { 'content-type': 'application/json' })).status, 422);
    for (const body of ['"x"', 'null', '5']) {
      assert.equal(code(await main.raw(token, 'POST', main.query(), body, { 'content-type': 'application/json' })), 'MALFORMED_JSON', body);
    }
    assert.equal((await main.raw(token, 'POST', main.query(), undefined, {})).status, 422);
    assert.equal(main.fake.seen.length, 0);
    // Just under the limit goes through.
    assert.equal((await main.raw(token, 'POST', main.query(), JSON.stringify({ ...BODY, padding: 'x'.repeat(60_000) }), { 'content-type': 'application/json' })).status, 200);
  });

  it('records the access of a platform administrator and of a dealer to the group in the audit, like every group route (once per window)', async () => {
    const crossings = main.world.office.activity.entries.filter((entry) => entry.action === 'group.crossAccess' && entry.groupId?.equals(main.world.group(0).groupId) === true);
    assert.deepEqual(crossings.map((entry) => [entry.outcome, entry.actor.id?.toHexString()]).sort(), [['success', hex(main.world.office.cluster.dealerA)], ['success', hex(main.world.office.cluster.psa)]].sort());
  });

  it('creates the indexes of the statistics on the group database at the first request, once, without the request depending on them', async () => {
    const group = main.world.group(3);
    const db = main.ctx.databases.group(group.groupId, 'cluster0');
    await db.collection('companies').insertOne({ n: 1 });
    assert.equal((await db.collection('sales').indexes().catch(() => [])).length, 0);
    assert.equal((await main.world.as.call(group.sa, 'POST', main.query(3), BODY)).status, 200);
    const deadline = Date.now() + 5000;
    let names: string[] = [];
    while (Date.now() < deadline && !(names.includes('placeId_1_date_1') && (await db.collection('documents').indexes().catch(() => [])).some((index) => index.name === 'type_1_placeId_1_date_1'))) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      names = (await db.collection('sales').indexes().catch(() => [])).map((index) => String(index.name));
    }
    assert.ok(names.includes('placeId_1_date_1'), 'the index of the sales is there');
    assert.ok((await db.collection('documents').indexes()).some((index) => index.name === 'type_1_placeId_1_date_1'), 'the index of the documents is there');
    assert.equal((await main.world.as.call(group.sa, 'POST', main.query(3), BODY)).status, 200);
  });
});

describe('POST /v1/groups/{groupId}/stats/query: what the service answers', () => {
  it('passes on its closed set of errors, with the same status and code, and never a header of it', async () => {
    const sa = main.world.group(0).sa;
    const cases: Array<[unknown, number, string, Record<string, string>?]> = [
      [{ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details: [{ field: 'queries.0.measures.0', issue: 'unknown' }] } } }, 422, 'VALIDATION_ERROR'],
      [{ status: 404, json: { error: { code: 'GROUP_NOT_FOUND', message: 'Group not found' } } }, 404, 'NOT_FOUND'],
      [{ status: 503, json: { error: { code: 'STATS_TOO_HEAVY', message: 'The request is too heavy: reduce the period or the number of places' } } }, 503, 'STATS_TOO_HEAVY'],
      [{ status: 503, json: { error: { code: 'BUSY', message: 'The service is busy, retry shortly' } }, headers: { 'retry-after': '77' } }, 503, 'BUSY', { 'retry-after': '1' }],
      [{ status: 503, json: { error: { code: 'CLUSTER_UNAVAILABLE', message: 'The data of the group is temporarily unavailable' } } }, 503, 'STATS_UNAVAILABLE'],
      [{ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Authentication required SECRET-DETAIL' } } }, 502, 'PROVIDER_ERROR'],
      [{ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'SECRET-DETAIL' } } }, 502, 'PROVIDER_ERROR'],
      [{ status: 200, text: 'SECRET-DETAIL <html>' }, 502, 'PROVIDER_ERROR'],
      [{ status: 200, json: { nothing: 'SECRET-DETAIL' } }, 502, 'PROVIDER_ERROR'],
    ];
    for (const [reply, status, expected, headers] of cases) {
      main.fake.reply(reply as never);
      const answer = await main.world.as.call(sa, 'POST', main.query(), BODY);
      assert.deepEqual([answer.status, answer.body.error.code], [status, expected], expected);
      assert.equal(answer.headers.get('x-internal-secret'), null);
      assert.equal(JSON.stringify(answer.body).includes('SECRET-DETAIL'), false);
      for (const [name, value] of Object.entries(headers ?? {})) {
        assert.equal(answer.headers.get(name), value);
      }
      if (expected === 'VALIDATION_ERROR') {
        assert.deepEqual(answer.body.error.details, [{ field: 'queries.0.measures.0', issue: 'unknown' }]);
      }
    }
    main.fake.reply({});
    assert.equal(main.world.office.logEvents.some((event) => JSON.stringify(event).includes('SECRET-DETAIL')), false);
  });

  it('leaves no trace of the token or of the key in the log, and signs every call with a token of its own', async () => {
    main.fake.seen.length = 0;
    const sa = main.world.group(0).sa;
    for (let n = 0; n < 3; n += 1) {
      await main.world.as.call(sa, 'POST', main.query(), BODY);
    }
    const tokens = main.fake.seen.map((request) => request.headers.authorization);
    assert.equal(new Set(tokens).size, 3);
    const everything = JSON.stringify(main.world.office.logEvents) + JSON.stringify(main.world.office.activity.entries);
    assert.equal(everything.includes('Bearer '), false);
    for (const token of tokens) {
      assert.equal(everything.includes(token!.slice(7, 60)), false);
    }
    assert.equal(everything.includes(main.fake.privateKeyPem.slice(40, 80)), false);
  });

  it('stops waiting for the service when the client leaves, which the service sees as a closed connection', async () => {
    main.fake.reply({ hang: true });
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    const before = main.fake.aborted();
    const seenBefore = main.fake.seen.length;
    const gone = new AbortController();
    const pending = fetch(`${main.world.office.app.baseUrl}/v1${main.query()}`, { method: 'POST', headers: { ...main.world.office.userHeaders('POST', main.query(), token), 'content-type': 'application/json' }, body: JSON.stringify(BODY), signal: gone.signal }).then(
      () => 'answered',
      () => 'aborted',
    );
    const deadline = Date.now() + 5000;
    while (main.fake.seen.length === seenBefore && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(main.fake.seen.length, seenBefore + 1, 'the service has the request and keeps it');
    gone.abort();
    assert.equal(await pending, 'aborted');
    while (main.fake.aborted() === before && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(main.fake.aborted(), before + 1);
    main.fake.reply({});
  });
});

describe('the UM modality of the statistics', () => {
  const PIN = String(randomInt(100_000, 999_999));
  const tokensOf = async (name: string): Promise<Tokens> => main.world.office.session(name);
  const profile = async (token: string) => (await main.req(token, 'GET', '/me')).body.data;

  it('starts off, is granted with the PIN of the user for the session of the request, and is in the token only then', async () => {
    const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const session = await tokensOf(user.name);
    assert.equal((await profile(session.accessToken)).statsUmUntil, null);
    main.fake.seen.length = 0;
    assert.equal((await main.req(session.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, false);
    const granted = await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN });
    assert.equal(granted.status, 200, granted.text);
    const expiresAt = new Date(main.world.office.clock.now() + UM_MINUTES * 60_000).toISOString();
    assert.deepEqual(granted.body, { data: { expiresAt } });
    assert.equal((await profile(session.accessToken)).statsUmUntil, expiresAt);
    // The profile that an edit of it answers with says the same.
    const edited = await main.req(session.accessToken, 'PATCH', '/me', { firstName: 'Ada' });
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.body.data.statsUmUntil, expiresAt);
    assert.equal((await main.req(session.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, true);
    // Only the session that asked has it: another login of the same user is a session of its own.
    const other = await tokensOf(user.name);
    assert.equal((await profile(other.accessToken)).statsUmUntil, null);
    assert.equal((await main.req(other.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, false);
    assert.equal((await main.ctx.databases.common().collection('sessions').findOne({ _id: ObjectId.createFromHexString(other.sessionId) }))!['statsUmUntil'] ?? null, null);
  });

  it('survives the refresh of the same session, ends at the logout, and a new login does not inherit it', async () => {
    const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const first = await tokensOf(user.name);
    assert.equal((await main.req(first.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
    const refreshed = await main.world.office.call('POST', '/auth/refresh', undefined, { refreshToken: first.refreshToken });
    assert.equal(refreshed.status, 200);
    const second = ((await refreshed.json()) as { data: Tokens }).data;
    assert.equal(second.sessionId, first.sessionId, 'the same session');
    assert.notEqual(second.accessToken, first.accessToken);
    main.fake.seen.length = 0;
    assert.equal((await main.req(second.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, true);
    assert.equal((await main.req(second.accessToken, 'POST', '/auth/logout')).status, 204);
    assert.equal((await main.req(second.accessToken, 'POST', main.query(), BODY)).status, 401);
    const again = await tokensOf(user.name);
    assert.notEqual(again.sessionId, first.sessionId);
    assert.equal((await profile(again.accessToken)).statsUmUntil, null);
    assert.equal((await main.req(again.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, false);
  });

  it('ends with the revocation of its session, from another one of the user', async () => {
    const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const [here, there] = [await tokensOf(user.name), await tokensOf(user.name)];
    assert.equal((await main.req(there.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
    assert.equal((await main.req(here.accessToken, 'DELETE', `/me/sessions/${there.sessionId}`)).status, 204);
    assert.equal((await main.req(there.accessToken, 'POST', main.query(), BODY)).status, 401);
    assert.equal((await main.req(there.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 401);
  });

  it('ends at the expiry, and is turned off by the user with DELETE (again and again)', async () => {
    const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const session = await tokensOf(user.name);
    assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
    main.world.office.clock.advance(UM_MINUTES * 60_000 - 1_000);
    main.fake.seen.length = 0;
    assert.equal((await main.req(session.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, true, 'a second before the end');
    main.world.office.clock.advance(1_000);
    assert.equal((await main.req(session.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, false, 'at the end');
    assert.equal((await profile(session.accessToken)).statsUmUntil, null);
    // Turned on, then off by the user: 204, and 204 again when it is already off.
    assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
    const off = await main.req(session.accessToken, 'DELETE', '/me/stats-um');
    assert.deepEqual([off.status, off.text], [204, '']);
    assert.equal((await profile(session.accessToken)).statsUmUntil, null);
    assert.equal((await main.req(session.accessToken, 'POST', main.query(), BODY)).status, 200);
    assert.equal(lastContext(main.fake)!.um, false);
    assert.equal((await main.req(session.accessToken, 'DELETE', '/me/stats-um')).status, 204);
  });

  describe('a change of the PIN of the user ends his UM elevations', () => {
    const umUntilOf = async (sessionId: string): Promise<unknown> => (await main.ctx.databases.common().collection('sessions').findOne({ _id: ObjectId.createFromHexString(sessionId) }))!['statsUmUntil'] ?? null;
    /** Two sessions of a user, both elevated, and one session of another user of the same group, elevated too. */
    const elevated = async () => {
      const group = main.world.group(0);
      const user = await main.userWith({ role: 'SA', groupId: group.groupId }, PIN);
      const neighbour = await main.userWith({ role: 'SA', groupId: group.groupId }, PIN);
      const [one, two, theirs] = [await tokensOf(user.name), await tokensOf(user.name), await tokensOf(neighbour.name)];
      for (const session of [one, two, theirs]) {
        assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
      }
      return { user, one, two, theirs, group };
    };

    it('closes the elevations of all the sessions of the user, and only his, when he changes or removes his own PIN', async () => {
      for (const pin of ['2468', null]) {
        const { one, two, theirs } = await elevated();
        const changed = await main.req(one.accessToken, 'PUT', '/me/pin', { currentPassword: TEST_PASSWORD, pin });
        assert.equal(changed.status, 204, changed.text);
        assert.deepEqual([await umUntilOf(one.sessionId), await umUntilOf(two.sessionId)], [null, null]);
        assert.notEqual(await umUntilOf(theirs.sessionId), null, 'another user keeps his');
        main.fake.seen.length = 0;
        assert.equal((await main.req(two.accessToken, 'POST', main.query(), BODY)).status, 200, 'the session itself goes on');
        assert.equal(lastContext(main.fake)!.um, false);
        assert.equal((await profile(one.accessToken)).statsUmUntil, null);
        assert.equal((await main.req(theirs.accessToken, 'POST', main.query(), BODY)).status, 200);
        assert.equal(lastContext(main.fake)!.um, true);
      }
    });

    it('leaves the elevations alone when the password is wrong and the PIN is not written', async () => {
      const { one } = await elevated();
      assert.equal((await main.req(one.accessToken, 'PUT', '/me/pin', { currentPassword: 'not the password at all', pin: '2468' })).status, 422);
      assert.notEqual(await umUntilOf(one.sessionId), null);
    });

    it('closes them when an administrator changes or removes the PIN of the user, and not when he changes something else', async () => {
      const { user, one, two, theirs, group } = await elevated();
      const admin = await main.world.as.tokenOf(group.sa);
      const path = `/groups/${hex(group.groupId)}/users/${hex(user.id)}`;
      const edited = await main.req(admin, 'PATCH', path, { firstName: 'Ada' });
      assert.equal(edited.status, 200, edited.text);
      assert.notEqual(await umUntilOf(one.sessionId), null, 'a change that is not the PIN keeps it');
      const changed = await main.req(admin, 'PATCH', path, { pin: '1357' });
      assert.equal(changed.status, 200, changed.text);
      assert.deepEqual([await umUntilOf(one.sessionId), await umUntilOf(two.sessionId)], [null, null]);
      assert.notEqual(await umUntilOf(theirs.sessionId), null);
      // The sessions are still valid and the token says no UM; the user takes the new PIN to turn it on again.
      main.fake.seen.length = 0;
      assert.equal((await main.req(one.accessToken, 'POST', main.query(), BODY)).status, 200);
      assert.equal(lastContext(main.fake)!.um, false);
      assert.equal((await main.req(one.accessToken, 'PUT', '/me/stats-um', { pin: '1357' })).status, 200);
      const removed = await main.req(admin, 'PATCH', path, { pin: null });
      assert.equal(removed.status, 200, removed.text);
      assert.equal(await umUntilOf(one.sessionId), null);
      assert.equal(code(await main.req(one.accessToken, 'PUT', '/me/stats-um', { pin: '1357' })), 'UM_PIN_INVALID');
    });
  });

  it('answers the same 403 to a wrong PIN, to a PIN of another length and to a user with no PIN, and 422 to a PIN that is not 3 to 6 digits', async () => {
    const withPin = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const withoutPin = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, null);
    const emptyPin = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, '');
    const wrong = PIN.slice(0, 5) + String((Number(PIN[5]) + 1) % 10);
    const answers: Answer[] = [];
    for (const [user, pin] of [[withPin, wrong], [withPin, PIN.slice(0, 4)], [withPin, `${PIN}0`.slice(0, 6) === PIN ? '000' : `${PIN}0`.slice(0, 6)], [withoutPin, PIN], [emptyPin, '000'], [emptyPin, PIN]] as const) {
      const session = await tokensOf(user.name);
      const answer = await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin });
      assert.deepEqual([answer.status, answer.body.error.code, answer.body.error.message], [403, 'UM_PIN_INVALID', 'PIN not valid']);
      assert.equal((await profile(session.accessToken)).statsUmUntil, null);
      answers.push(answer);
    }
    assert.equal(new Set(answers.map((answer) => answer.text)).size, 1, 'the same answer for each of them');
    const session = await tokensOf(withPin.name);
    for (const body of [{ pin: '12' }, { pin: '1234567' }, { pin: 'abcd' }, { pin: 1234 }, { pin: null }, {}, { pin: PIN, extra: true }, []]) {
      assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', body)).status, 422, JSON.stringify(body));
    }
    assert.equal((await main.raw(session.accessToken, 'PUT', '/me/stats-um', undefined, {})).status, 422);
    assert.equal((await main.raw(session.accessToken, 'PUT', '/me/stats-um', JSON.stringify({ pin: PIN }), { 'content-type': 'application/json', 'x-pad': 'a' })).status, 200);
  });

  it('locks the modality for the rest of the day after ten wrong PINs, with one alert, and then does not compare even the right PIN', async () => {
    const group = main.world.group(0);
    const user = await main.userWith({ role: 'SA', groupId: group.groupId }, PIN);
    const neighbour = await main.userWith({ role: 'SA', groupId: group.groupId }, PIN);
    const session = await tokensOf(user.name);
    const before = main.world.office.activity.entries.length;
    for (let n = 0; n < 10; n += 1) {
      assert.equal(code(await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: '000' })), 'UM_PIN_INVALID');
    }
    const entries = main.world.office.activity.entries.slice(before);
    assert.deepEqual(entries.map((entry) => entry.action).filter((action) => action !== 'stats.umDenied'), ['stats.umLocked']);
    const locked = entries.find((entry) => entry.action === 'stats.umLocked')!;
    assert.deepEqual([locked.category, locked.outcome, locked.actor.id?.toHexString(), locked.groupId?.toHexString(), locked.resource?.id], ['security', 'denied', hex(user.id), hex(group.groupId), hex(user.id)]);
    assert.match(String(locked.metadata?.['lockedUntil']), /^\d{4}-\d{2}-\d{2}T/);
    const { stored, refused } = await throughRealLog(main.ctx, [locked]);
    assert.deepEqual([stored.length, refused.length], [1, 0]);
    // Locked: the right PIN is refused without being compared, from any session of the user, and nothing is granted.
    const right = await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN });
    assert.deepEqual([right.status, code(right)], [429, 'RATE_LIMITED']);
    assert.match(right.headers.get('retry-after') ?? '', /^\d+$/);
    const other = await tokensOf(user.name);
    assert.equal((await main.req(other.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 429);
    assert.equal((await profile(session.accessToken)).statsUmUntil, null);
    assert.equal(main.world.office.activity.entries.slice(before).filter((entry) => entry.action === 'stats.umEnabled').length, 0);
    // The counter is the user's: another user of the group is not locked.
    assert.equal((await main.req((await tokensOf(neighbour.name)).accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
  });

  it('is for users with stats.r: a user without the module is refused before the PIN is looked at', async () => {
    const group = main.world.group(0);
    const noStats = await main.userWith({ role: 'PA', placeId: group.ownPlaceId, companyId: await companyOf(main, group.ownPlaceId), permissions: legacyPermissions({ status: false, modules: { stats: { r: false, w: true } } }) }, PIN);
    const session = await tokensOf(noStats.name);
    assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 403);
    assert.equal((await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN })).body.error.code, 'FORBIDDEN');
    assert.equal((await main.req(session.accessToken, 'DELETE', '/me/stats-um')).body.error.code, 'FORBIDDEN');
  });

  it('records every outcome in the activity log with the user as actor and never a trace of the PIN, in the log, the entries or the answers', async () => {
    const group = main.world.group(0);
    const user = await main.userWith({ role: 'SA', groupId: group.groupId }, PIN);
    const session = await tokensOf(user.name);
    const before = main.world.office.activity.entries.length;
    const lines = main.world.office.logEvents.length;
    const wrong = '000';
    const answers = [
      await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: wrong }),
      await main.req(session.accessToken, 'PUT', '/me/stats-um', { pin: PIN }),
      await main.req(session.accessToken, 'DELETE', '/me/stats-um'),
    ];
    const entries = main.world.office.activity.entries.slice(before);
    assert.deepEqual(entries.map((entry) => [entry.category, entry.action, entry.outcome, entry.actor.kind, entry.actor.id?.toHexString(), entry.groupId?.toHexString(), entry.resource?.id]), [
      ['security', 'stats.umDenied', 'denied', 'user', hex(user.id), hex(group.groupId), hex(user.id)],
      ['security', 'stats.umEnabled', 'success', 'user', hex(user.id), hex(group.groupId), hex(user.id)],
      ['security', 'stats.umDisabled', 'success', 'user', hex(user.id), hex(group.groupId), hex(user.id)],
    ]);
    assert.deepEqual(entries[1]!.metadata, { expiresAt: new Date(main.world.office.clock.now() + UM_MINUTES * 60_000).toISOString() });
    assert.ok(entries.every((entry) => entry.requestId !== undefined));
    // Through the real activity log (its catalog of actions and metadata accepts them) and then everything is searched for the PIN and for the wrong one.
    const { stored, refused } = await throughRealLog(main.ctx, entries);
    assert.equal(refused.length, 0);
    assert.equal(stored.length, 3);
    const everything = JSON.stringify([stored, entries, main.world.office.logEvents.slice(lines), answers.map((answer) => answer.text)]);
    assert.equal(everything.includes(PIN), false);
    assert.equal(everything.includes(`"${wrong}"`), false);
  });
});

describe('the limits and the failures of the service', () => {
  let limited: World;
  before(async () => {
    limited = await startWorld({ RATE_LIMIT_STATS_PER_USER: '3', RATE_LIMIT_LOGIN_PER_USERNAME: '4', STATS_REQUEST_TIMEOUT_MS: '1000' });
  });
  after(async () => {
    await limited.close();
  });

  it('answers 429 over the limit of a user, with Retry-After and one event, before the body is read and before the service is called', async () => {
    const sa = limited.world.group(0).sa;
    const token = await limited.world.as.tokenOf(sa);
    limited.fake.seen.length = 0;
    for (let n = 0; n < 3; n += 1) {
      assert.equal((await limited.req(token, 'POST', limited.query(), BODY)).status, 200);
    }
    const before = limited.world.office.activity.entries.length;
    const over = await limited.req(token, 'POST', limited.query(), BODY);
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
    // A body that is broken (or too large) is not even read: it is the limit that answers.
    assert.equal((await limited.raw(token, 'POST', limited.query(), '{"broken":', { 'content-type': 'application/json' })).status, 429);
    assert.equal((await limited.raw(token, 'POST', limited.query(), 'x'.repeat(80_000), { 'content-type': 'application/json' })).status, 429);
    assert.equal(limited.fake.seen.length, 3);
    const events = limited.world.office.activity.entries.slice(before).filter((entry) => entry.action === 'rateLimit.exceeded' && entry.metadata?.['bucket'] === 'stats:user');
    assert.equal(events.length, 1);
    assert.deepEqual([events[0]!.category, events[0]!.outcome, events[0]!.actor.id?.toHexString()], ['security', 'denied', hex(sa)]);
    // The counter is the user's: another user is not limited.
    assert.equal((await limited.world.as.call(limited.world.group(0).ca, 'POST', limited.query(), BODY)).status, 200);
  });

  it('limits the attempts at the PIN with a counter of its own, the threshold of the login', async () => {
    const group = limited.world.group(0);
    const user = await limited.userWith({ role: 'SA', groupId: group.groupId }, '123456');
    const token = (await limited.world.office.session(user.name)).accessToken;
    for (let n = 0; n < 4; n += 1) {
      assert.equal((await limited.req(token, 'PUT', '/me/stats-um', { pin: '000' })).body.error.code, 'UM_PIN_INVALID');
    }
    const before = limited.world.office.activity.entries.length;
    const over = await limited.req(token, 'PUT', '/me/stats-um', { pin: '123456' });
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
    assert.equal(limited.world.office.activity.entries.slice(before).filter((entry) => entry.action === 'rateLimit.exceeded' && entry.metadata?.['bucket'] === 'stats-um:user').length, 1);
    // The right PIN is not tried either, and the other counters of the user (the change of the password) are untouched.
    assert.equal((await limited.req(token, 'GET', '/me')).body.data.statsUmUntil, null);
    assert.equal((await limited.req(token, 'DELETE', '/me/stats-um')).status, 204);
  });

  it('answers 504 when the service takes longer than the limit, and logs it without the token', async () => {
    limited.fake.reply({ hang: true });
    const started = Date.now();
    const slow = await limited.world.as.call(limited.world.group(0).pa, 'POST', limited.query(), BODY);
    assert.deepEqual([slow.status, slow.body.error.code], [504, 'STATS_TIMEOUT']);
    assert.ok(Date.now() - started >= 900 && Date.now() - started < 5000);
    assert.equal(limited.world.office.logEvents.some((event) => event['msg'] === 'the statistics service did not answer in time'), true);
    assert.equal(JSON.stringify(limited.world.office.logEvents).includes('Bearer'), false);
    limited.fake.reply({});
  });
});

describe('without the statistics service configured', () => {
  let off: World;
  before(async () => {
    off = await startWorld({}, false);
  });
  after(async () => {
    await off.close();
  });

  it('answers 503 STATS_UNAVAILABLE to the queries, whoever asks, and still serves the UM modality and the rest of the backend', async () => {
    const group = off.world.group(0);
    for (const actor of [off.world.office.cluster.psa, group.sa, group.ca, group.pa]) {
      assert.deepEqual(off.world.as.failure(await off.world.as.call(actor, 'POST', off.query(), BODY)), { status: 503, code: 'STATS_UNAVAILABLE', details: undefined });
    }
    // The permission and the group are still checked first: no hint of the service to a caller who may not ask.
    assert.equal((await off.world.as.call(group.sa, 'POST', off.query(1), BODY)).status, 404);
    assert.equal(off.fake.seen.length, 0);
    const user = await off.userWith({ role: 'SA', groupId: group.groupId }, '654321');
    const token = (await off.world.office.session(user.name)).accessToken;
    assert.equal((await off.req(token, 'PUT', '/me/stats-um', { pin: '654321' })).status, 200);
    assert.equal((await off.req(token, 'GET', '/me')).status, 200);
  });
});

describe('POST /v1/groups/{groupId}/stats/export', () => {
  it('sends the file of the service with the headers of a download, for each format, byte for byte', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    for (const [format, extension] of [['csv', 'csv'], ['xlsx', 'xlsx'], ['pdf', 'pdf']] as const) {
      main.fake.seen.length = 0;
      const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 128, 10, 13]);
      main.fake.reply({ binary: bytes, contentType: CONTENT_TYPES[format] as string });
      const answer = await download(main, token, main.exportPath(), { ...EXPORT, format });
      assert.equal(answer.status, 200);
      assert.deepEqual(answer.bytes, bytes);
      assert.equal(answer.headers.get('content-type'), CONTENT_TYPES[format]);
      assert.equal(answer.headers.get('content-length'), String(bytes.length));
      assert.equal(answer.headers.get('content-disposition'), `attachment; filename="stats-2026-11-01_2026-11-30.${extension}"`);
      assert.equal(answer.headers.get('cache-control'), 'no-store');
      assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(answer.headers.get('x-internal-secret'), null);
      const seen = main.fake.seen[0]!;
      assert.equal(seen.rejected, null);
      assert.deepEqual([seen.method, seen.target], ['POST', '/internal/v1/export/stream']);
      assert.equal(seen.rawBody, JSON.stringify({ ...EXPORT, format }));
      assert.deepEqual(seen.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(group.sa), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null });
    }
    // A large text file survives compression whole.
    const big = Buffer.from('a;b\r\n'.repeat(5000));
    main.fake.reply({ binary: big, contentType: CONTENT_TYPES['csv']! });
    const answer = await download(main, token, main.exportPath(), EXPORT);
    assert.deepEqual(answer.bytes, big);
    main.fake.reply({});
  });

  it('names the file stats.<ext> when the dates of the query are not plain dates, and never puts the text of the client in a header', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['pdf']! });
    for (const query of [{ ...BODY, from: '2026-11-01"\r\nX-Evil: 1' }, { ...BODY, to: 5 }, { ...BODY, from: undefined }, { queries: [] }]) {
      const answer = await download(main, token, main.exportPath(), { ...EXPORT, format: 'pdf', query });
      assert.equal(answer.status, 200);
      assert.equal(answer.headers.get('content-disposition'), 'attachment; filename="stats.pdf"');
      assert.equal(answer.headers.get('x-evil'), null);
    }
    main.fake.reply({});
  });

  it('tells the service the perimeter of the caller from query.places, and refuses a place outside it with a 404 before the service', async () => {
    const group = main.world.group(0);
    main.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
    for (const actor of [group.ca, group.pa]) {
      main.fake.seen.length = 0;
      const token = await main.world.as.tokenOf(actor);
      assert.equal((await download(main, token, main.exportPath(), EXPORT)).status, 200);
      assert.deepEqual(lastContext(main.fake)!.places, [hex(group.ownPlaceId)]);
      assert.equal((await download(main, token, main.exportPath(), { ...EXPORT, query: { ...BODY, places: [hex(group.ownPlaceId)] } })).status, 200);
      for (const places of [[hex(group.otherPlaceId)], [hex(group.ownPlaceId), hex(group.otherPlaceId)], [hex(new ObjectId())]]) {
        const outside = await main.world.as.call(actor, 'POST', main.exportPath(), { ...EXPORT, query: { ...BODY, places } });
        assert.deepEqual(main.world.as.failure(outside), { status: 404, code: 'NOT_FOUND', details: undefined });
      }
      assert.equal(main.fake.seen.length, 2, 'nothing outside the perimeter reached the service');
    }
    main.fake.reply({});
  });

  it('refuses without credentials (401), without stats.r (403), for another group or a store key (404, 403), before the service', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    assert.equal((await main.world.office.call('POST', main.exportPath(), undefined, EXPORT)).status, 401);
    const user = await main.userWith({ role: 'PA', placeId: group.ownPlaceId, companyId: await companyOf(main, group.ownPlaceId), permissions: legacyPermissions({ status: false, modules: { stats: { r: false, w: true } } }) }, null);
    assert.deepEqual(main.world.as.failure(await main.world.as.call(user.id, 'POST', main.exportPath(), EXPORT)), { status: 403, code: 'FORBIDDEN', details: undefined });
    for (const actor of [group.sa, group.ca, group.pa]) {
      assert.equal((await main.world.as.call(actor, 'POST', main.exportPath(1), EXPORT)).status, 404);
    }
    assert.equal((await main.world.as.call(main.world.office.cluster.dealerA, 'POST', main.exportPath(2), EXPORT)).status, 404);
    const key = await main.world.activate(group.ownPlaceId);
    assert.equal((await main.world.asStore(key.key, 'POST', main.exportPath(), EXPORT)).body.error.code, 'FORBIDDEN');
    assert.equal(main.fake.seen.length, 0);
  });

  it('answers 422 on every issue of the minimum form, 413 above 64 KB, 415 for another content type and 400 for broken JSON, all before the service', async () => {
    const sa = main.world.group(0).sa;
    const token = await main.world.as.tokenOf(sa);
    main.fake.seen.length = 0;
    const own = hex(main.world.group(0).ownPlaceId);
    const cases: Array<[unknown, unknown]> = [
      [{}, [{ field: 'format', issue: 'required' }, { field: 'query', issue: 'required' }, { field: 'report', issue: 'required' }]],
      [{ ...EXPORT, format: 'docx', extra: 1 }, [{ field: 'extra', issue: 'unknown' }, { field: 'format', issue: 'unknown' }]],
      [{ ...EXPORT, query: 'x', report: [] }, [{ field: 'query', issue: 'type' }, { field: 'report', issue: 'type' }]],
      [{ ...EXPORT, query: { ...BODY, places: [own, own, 'zz'] } }, [{ field: 'query.places.1', issue: 'format' }, { field: 'query.places.2', issue: 'format' }]],
      [{ ...EXPORT, query: { ...BODY, places: [] } }, [{ field: 'query.places', issue: 'required' }]],
    ];
    for (const [body, details] of cases) {
      assert.deepEqual(main.world.as.failure(await main.world.as.call(sa, 'POST', main.exportPath(), body)), { status: 422, code: 'VALIDATION_ERROR', details }, JSON.stringify(body));
    }
    assert.equal((await main.world.as.call(sa, 'POST', main.exportPath(), [])).status, 422);
    assert.equal((await main.raw(token, 'POST', main.exportPath(), undefined, {})).status, 422);
    assert.equal((await main.raw(token, 'POST', main.exportPath(), JSON.stringify({ ...EXPORT, padding: 'x'.repeat(70_000) }), { 'content-type': 'application/json' })).status, 413);
    assert.equal((await main.raw(token, 'POST', main.exportPath(), JSON.stringify(EXPORT), { 'content-type': 'text/plain' })).status, 415);
    assert.equal(code(await main.raw(token, 'POST', main.exportPath(), '{"format":', { 'content-type': 'application/json' })), 'MALFORMED_JSON');
    assert.equal(main.fake.seen.length, 0);
  });

  it('passes on the closed set of errors of the service as a query does, and a file with the wrong content type is a 502', async () => {
    const sa = main.world.group(0).sa;
    const cases: Array<[unknown, number, string]> = [
      [{ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'The request is not valid', details: [{ field: 'report.sections.0.columns.2.key', issue: 'notInQuery' }] } } }, 422, 'VALIDATION_ERROR'],
      [{ status: 404, json: { error: { code: 'PLACE_NOT_FOUND', message: 'SECRET-DETAIL' } } }, 404, 'NOT_FOUND'],
      [{ status: 503, json: { error: { code: 'STATS_TOO_HEAVY', message: 'Reduce the period' } } }, 503, 'STATS_TOO_HEAVY'],
      [{ status: 503, json: { error: { code: 'BUSY', message: 'Busy' } } }, 503, 'BUSY'],
      [{ status: 503, json: { error: { code: 'CLUSTER_UNAVAILABLE', message: 'x' } } }, 503, 'STATS_UNAVAILABLE'],
      [{ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'SECRET-DETAIL' } } }, 502, 'PROVIDER_ERROR'],
      [{ binary: Buffer.from('SECRET-DETAIL'), contentType: 'application/pdf' }, 502, 'PROVIDER_ERROR'],
    ];
    for (const [reply, status, expected] of cases) {
      main.fake.reply(reply as never);
      const answer = await main.world.as.call(sa, 'POST', main.exportPath(), EXPORT);
      assert.deepEqual([answer.status, answer.body.error.code], [status, expected], expected);
      assert.equal(JSON.stringify(answer.body).includes('SECRET-DETAIL'), false);
      assert.equal(answer.headers.get('content-disposition'), null);
    }
    main.fake.reply({});
  });

  it('counts with the queries of the user and of the group: the third request in progress is a 429 with Retry-After', async () => {
    const group = main.world.group(1);
    main.fake.reply({ hang: true });
    const token = await main.world.as.tokenOf(group.sa);
    const gone = new AbortController();
    const start = (path: string, body: unknown) =>
      fetch(`${main.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...main.world.office.userHeaders('POST', path, token), 'content-type': 'application/json' }, body: JSON.stringify(body), signal: gone.signal }).then(
        () => 'answered',
        () => 'aborted',
      );
    const seenBefore = main.fake.seen.length;
    const running = [start(main.query(1), BODY), start(main.exportPath(1), EXPORT)];
    const deadline = Date.now() + 5000;
    while (main.fake.seen.length < seenBefore + 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(main.fake.seen.length, seenBefore + 2);
    for (const [path, body] of [[main.exportPath(1), EXPORT], [main.query(1), BODY]] as const) {
      const refused = await main.world.as.call(group.sa, 'POST', path, body);
      assert.deepEqual([refused.status, refused.body.error.code, refused.headers.get('retry-after')], [429, 'RATE_LIMITED', '1']);
    }
    gone.abort();
    assert.deepEqual(await Promise.all(running), ['aborted', 'aborted']);
    main.fake.reply({});
    // The slots are free again once both left.
    const deadline2 = Date.now() + 5000;
    let status = 0;
    while (status !== 200 && Date.now() < deadline2) {
      main.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
      status = (await download(main, token, main.exportPath(1), EXPORT)).status;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(status, 200);
    main.fake.reply({});
  });
});

describe('the export with the UM modality, and the public surface', () => {
  it('tells the service um only while the session has the elevation, and names the file the same either way', async () => {
    const PIN = String(randomInt(100_000, 999_999));
    const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, PIN);
    const { accessToken } = await main.world.office.session(user.name);
    main.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
    main.fake.seen.length = 0;
    const plain = await download(main, accessToken, main.exportPath(), EXPORT);
    assert.equal(plain.status, 200);
    assert.equal(lastContext(main.fake)!.um, false);
    assert.equal((await main.req(accessToken, 'PUT', '/me/stats-um', { pin: PIN })).status, 200);
    const elevated = await download(main, accessToken, main.exportPath(), EXPORT);
    assert.equal(elevated.status, 200);
    assert.equal(lastContext(main.fake)!.um, true);
    assert.equal(elevated.headers.get('content-disposition'), plain.headers.get('content-disposition'));
    assert.equal(elevated.headers.get('content-disposition'), 'attachment; filename="stats-2026-11-01_2026-11-30.csv"');
    main.fake.reply({});
  });

  it('has no route on the public surface', async () => {
    const group = main.world.group(0);
    assert.equal((await main.world.office.publicCall('POST', `/groups/${hex(group.groupId)}/stats/export`, undefined)).status, 404);
  });

  it('has a counter of its own, six a minute by default, besides the one of the queries', async () => {
    const own = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
    try {
      const token = await own.world.as.tokenOf(own.world.group(0).sa);
      own.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
      for (let n = 0; n < 6; n += 1) {
        assert.equal((await download(own, token, own.exportPath(), EXPORT)).status, 200, String(n));
      }
      const before = own.world.office.activity.entries.length;
      const over = await own.req(token, 'POST', own.exportPath(), EXPORT);
      assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
      assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
      assert.equal(own.fake.seen.length, 6);
      const events = own.world.office.activity.entries.slice(before).filter((entry) => entry.action === 'rateLimit.exceeded' && entry.metadata?.['bucket'] === 'stats-export:user');
      assert.equal(events.length, 1);
      // The queries have their own counter: they are not affected.
      own.fake.reply({});
      assert.equal((await own.req(token, 'POST', own.query(), BODY)).status, 200);
    } finally {
      await own.close();
    }
  });
});

describe('the export and the rate limit of the query', () => {
  it('shares the per-user counter with the query, before the body is read', async () => {
    const limited = await startWorld({ RATE_LIMIT_STATS_PER_USER: '3' });
    try {
      const group = limited.world.group(0);
      const token = await limited.world.as.tokenOf(group.sa);
      assert.equal((await limited.req(token, 'POST', limited.query(), BODY)).status, 200);
      limited.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
      assert.equal((await download(limited, token, limited.exportPath(), EXPORT)).status, 200);
      assert.equal((await download(limited, token, limited.exportPath(), EXPORT)).status, 200);
      const over = await limited.req(token, 'POST', limited.exportPath(), EXPORT);
      assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
      assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
      assert.equal((await limited.raw(token, 'POST', limited.exportPath(), '{"broken":', { 'content-type': 'application/json' })).status, 429);
      assert.equal(limited.fake.seen.length, 3);
    } finally {
      await limited.close();
    }
  });
});

describe('the export without the statistics service configured', () => {
  it('answers 503 STATS_UNAVAILABLE, after the permission and the group are checked', async () => {
    const off = await startWorld({}, false);
    try {
      const group = off.world.group(0);
      assert.deepEqual(off.world.as.failure(await off.world.as.call(group.sa, 'POST', off.exportPath(), EXPORT)), { status: 503, code: 'STATS_UNAVAILABLE', details: undefined });
      assert.equal((await off.world.as.call(group.sa, 'POST', off.exportPath(1), EXPORT)).status, 404);
      assert.equal(off.fake.seen.length, 0);
    } finally {
      await off.close();
    }
  });
});

/** A POST that is not read yet: the response is there when its headers arrive. */
const open = (world: World, token: string, path: string, body: unknown, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${world.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...world.world.office.userHeaders('POST', path, token), 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });
/** The lines of a streamed response, each with the time it arrived at. */
const linesOf = async (response: Response): Promise<Array<{ line: any; at: number }>> => {
  const lines: Array<{ line: any; at: number }> = [];
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    for (let end = pending.indexOf('\n'); end !== -1; end = pending.indexOf('\n')) {
      lines.push({ line: JSON.parse(pending.slice(0, end)), at: Date.now() });
      pending = pending.slice(end + 1);
    }
  }
  assert.equal(pending, '', 'every line ends with a newline');
  return lines;
};

describe('POST /v1/groups/{groupId}/stats/query/stream', () => {
  const streamPath = (index = 0): string => `${main.query(index)}/stream`;
  const exportStreamPath = (index = 0): string => `${main.exportPath(index)}/stream`;

  it('relays the lines as they arrive, not compressed, with the headers of a stream and the token of the query', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    const big = 'x'.repeat(20_000);
    main.fake.seen.length = 0;
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, { type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: [], big } }], lineDelayMs: 200, chunkSize: 4096 } });
    const started = Date.now();
    const response = await open(main, token, streamPath(), BODY, undefined, { 'accept-encoding': 'gzip, deflate, br' });
    assert.equal(response.status, 200);
    assert.deepEqual(
      ['content-type', 'cache-control', 'x-content-type-options', 'content-encoding', 'content-length', 'x-internal-secret', 'content-disposition'].map((name) => response.headers.get(name)),
      ['application/x-ndjson; charset=utf-8', 'no-store', 'nosniff', null, null, null, null],
    );
    const lines = await linesOf(response);
    assert.deepEqual(lines.map((entry) => entry.line), [{ type: 'progress', done: 0, total: 2 }, { type: 'progress', done: 1, total: 2 }, { type: 'result', data: { results: [], big } }]);
    // The first line was in the hands of the client long before the last one was produced (the service waits 200 ms between lines).
    assert.ok(lines[0]!.at - started < 350, `first line after ${String(lines[0]!.at - started)} ms`);
    assert.ok(lines[2]!.at - lines[0]!.at >= 300);
    const seen = main.fake.seen[0]!;
    assert.equal(seen.rejected, null);
    assert.deepEqual([seen.method, seen.target, seen.rawBody], ['POST', '/internal/v1/query/stream', JSON.stringify(BODY)]);
    assert.deepEqual(seen.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(group.sa), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null });
    main.fake.reply({});
  });

  it('relays the lines of the file of an export, chunk by chunk, with the name of the file, and the same perimeter as the export', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    const base64 = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 128]).toString('base64');
    main.fake.seen.length = 0;
    const fileLines = [{ type: 'fileStart', contentType: CONTENT_TYPES['pdf'] }, { type: 'fileChunk', base64 }, { type: 'fileChunk', base64: '' }, { type: 'fileEnd', bytes: 7 }];
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, ...fileLines] } });
    const response = await open(main, token, exportStreamPath(), { ...EXPORT, format: 'pdf' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="stats-2026-11-01_2026-11-30.pdf"');
    assert.deepEqual((await linesOf(response)).map((entry) => entry.line), [{ type: 'progress', done: 0, total: 1 }, ...fileLines]);
    assert.deepEqual([main.fake.seen[0]!.target, main.fake.seen[0]!.rawBody], ['/internal/v1/export/stream', JSON.stringify({ ...EXPORT, format: 'pdf' })]);
    // A file of another kind than the format asked for, and one whose end does not add up, end the stream with a bare error line.
    main.fake.reply({ stream: { lines: [{ type: 'fileStart', contentType: CONTENT_TYPES['csv'] }] } });
    const wrong = await linesOf(await open(main, token, exportStreamPath(), { ...EXPORT, format: 'pdf' }));
    assert.deepEqual(wrong.map((entry) => entry.line), [{ type: 'error', error: { code: 'PROVIDER_ERROR', message: 'The provider could not complete the request' } }]);
    main.fake.reply({ stream: { lines: [fileLines[0], fileLines[1], { type: 'fileEnd', bytes: 1 }] } });
    const short = await linesOf(await open(main, token, exportStreamPath(), { ...EXPORT, format: 'pdf' }));
    assert.deepEqual(short.map((entry) => entry.line.type), ['fileStart', 'fileChunk', 'error']);
    // A place outside the perimeter is refused before the service, as a plain 404.
    const outside = await main.world.as.call(main.world.group(0).pa, 'POST', exportStreamPath(), { ...EXPORT, query: { ...BODY, places: [hex(new ObjectId())] } });
    assert.deepEqual([outside.status, outside.body.error.code], [404, 'NOT_FOUND']);
    main.fake.reply({});
  });

  it('refuses with plain JSON, before the service, what the query refuses: credentials, permission, group, body, store key, public surface', async () => {
    const group = main.world.group(0);
    const sa = await main.world.as.tokenOf(group.sa);
    main.fake.seen.length = 0;
    main.fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
    const call = async (path: string, token: string, body: unknown): Promise<Answer> => main.req(token, 'POST', path, body);
    for (const path of [streamPath(), exportStreamPath()]) {
      const body = path === streamPath() ? BODY : EXPORT;
      assert.equal((await fetch(`${main.world.office.app.baseUrl}/v1${path}`, { method: 'POST' })).status, 401);
      assert.equal((await call(path, sa, [])).status, 422);
      const other = await main.world.as.call(group.sa, 'POST', path.replace(hex(group.groupId), hex(main.world.group(1).groupId)), body);
      assert.equal(other.status, 404);
      const answer = await call(path, sa, body);
      assert.equal(answer.headers.get('content-type')?.startsWith('application/x-ndjson'), true, path);
    }
    assert.equal(main.fake.seen.length, 2, 'only the two valid requests reached the service');
    const publicPath = await fetch(`${main.world.office.app.baseUrl}/public/v1${streamPath()}`, { method: 'POST' });
    assert.equal(publicPath.status, 404);
    main.fake.reply({});
  });

  it('answers what the service refuses before it streams as a plain JSON error, with the same codes as the query', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    for (const [status, error, expected, http] of [
      [503, { code: 'BUSY', message: 'Busy' }, 'BUSY', 503],
      [503, { code: 'STATS_TOO_HEAVY', message: 'Reduce' }, 'STATS_TOO_HEAVY', 503],
      [503, { code: 'CLUSTER_UNAVAILABLE', message: 'x' }, 'STATS_UNAVAILABLE', 503],
      [422, { code: 'VALIDATION_ERROR', message: 'The request is not valid', details: [{ field: 'queries', issue: 'required' }] }, 'VALIDATION_ERROR', 422],
      [500, { code: 'INTERNAL_ERROR', message: 'SECRET' }, 'PROVIDER_ERROR', 502],
    ] as const) {
      main.fake.reply({ status, json: { error } });
      const answer = await main.req(token, 'POST', streamPath(), BODY);
      assert.deepEqual([answer.status, code(answer)], [http, expected]);
      assert.equal(answer.text.includes('SECRET'), false);
      if (expected === 'BUSY') {
        assert.equal(answer.headers.get('retry-after'), '1');
      }
    }
    main.fake.reply({});
  });

  it('keeps the status 200 and ends with the mapped error line when the service fails in the middle: closed codes, no text of the service', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    const cases: Array<[unknown, string]> = [
      [{ code: 'STATS_TOO_HEAVY', message: 'too many rows' }, 'STATS_TOO_HEAVY'],
      [{ code: 'TIMEOUT', message: 'SECRET' }, 'STATS_TIMEOUT'],
      [{ code: 'CLUSTER_UNAVAILABLE', message: 'SECRET' }, 'STATS_UNAVAILABLE'],
      [{ code: 'PLACE_NOT_FOUND', message: 'SECRET' }, 'NOT_FOUND'],
      [{ code: 'INTERNAL_ERROR', message: 'SECRET' }, 'PROVIDER_ERROR'],
      [{ code: 'VALIDATION_ERROR', message: 'bad', details: [{ field: 'queries.0', issue: 'late' }] }, 'VALIDATION_ERROR'],
    ];
    for (const [error, expected] of cases) {
      main.fake.reply({ stream: { lines: [{ type: 'progress', done: 1, total: 3 }, { type: 'error', error }] } });
      const response = await open(main, token, streamPath(), BODY);
      assert.equal(response.status, 200);
      const lines = await linesOf(response);
      assert.equal(lines.length, 2);
      assert.equal(lines[1]!.line.type, 'error');
      assert.equal(lines[1]!.line.error.code, expected);
      assert.equal(JSON.stringify(lines).includes('SECRET'), false);
      if (expected === 'VALIDATION_ERROR') {
        assert.deepEqual(lines[1]!.line.error.details, [{ field: 'queries.0', issue: 'late' }]);
      }
    }
    // A malformed line, and a stream that stops short, end with a bare PROVIDER_ERROR line.
    for (const stream of [{ lines: [{ type: 'progress', done: 0, total: 1 }, 'not json', { type: 'result', data: 1 }] }, { lines: [{ type: 'progress', done: 0, total: 1 }] }]) {
      main.fake.reply({ stream });
      const lines = await linesOf(await open(main, token, streamPath(), BODY));
      assert.deepEqual(lines.at(-1)!.line, { type: 'error', error: { code: 'PROVIDER_ERROR', message: 'The provider could not complete the request' } });
    }
    main.fake.reply({});
  });

  it('holds the slots of the user until the stream ends, and gives them back when the client leaves, whichever way it goes', async () => {
    const group = main.world.group(1);
    const token = await main.world.as.tokenOf(group.sa);
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 9 }], hangAfter: true } });
    const gone = new AbortController();
    const seenBefore = main.fake.seen.length;
    const abortedBefore = main.fake.aborted();
    const first = await open(main, token, streamPath(1), BODY, gone.signal);
    const second = await open(main, token, exportStreamPath(1), EXPORT, gone.signal);
    const readers = [first, second].map((response) => response.body!.getReader());
    // Each stream is open and has given its first line: both slots of the user are in use.
    for (const reader of readers) {
      assert.equal((await reader.read()).done, false);
    }
    assert.equal(main.fake.seen.length, seenBefore + 2);
    for (const path of [streamPath(1), exportStreamPath(1), main.query(1), main.exportPath(1)]) {
      const refused = await main.world.as.call(group.sa, 'POST', path, path.includes('export') ? EXPORT : BODY);
      assert.deepEqual([refused.status, code(refused as never) ?? refused.body.error.code, refused.headers.get('retry-after')], [429, 'RATE_LIMITED', '1'], path);
    }
    gone.abort();
    await Promise.all(readers.map((reader) => reader.read().then(() => 'read', () => 'aborted')));
    const deadline = Date.now() + 5000;
    while (main.fake.aborted() < abortedBefore + 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(main.fake.aborted(), abortedBefore + 2, 'the service saw both connections closed');
    // The slots are free again, and a stream that ends by itself frees them too.
    main.fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
    for (let round = 0; round < 3; round += 1) {
      const lines = await linesOf(await open(main, token, streamPath(1), BODY));
      assert.deepEqual(lines.map((entry) => entry.line), [{ type: 'result', data: 1 }]);
    }
    main.fake.reply({});
  });

  it('is limited like the query: the per-user counter is shared, and the export has its own', async () => {
    const world = await startWorld({ RATE_LIMIT_STATS_PER_USER: '2', RATE_LIMIT_STATS_EXPORT_PER_USER: '1' });
    try {
      const sa = world.world.group(0).sa;
      world.fake.reply({ stream: { lines: [{ type: 'result', data: 1 }] } });
      assert.equal((await world.world.as.call(sa, 'POST', `${world.query()}/stream`, BODY)).status, 200);
      assert.equal((await world.world.as.call(sa, 'POST', `${world.exportPath()}/stream`, EXPORT)).status, 200);
      const limited = await world.world.as.call(sa, 'POST', `${world.query()}/stream`, BODY);
      assert.deepEqual([limited.status, limited.body.error.code, limited.headers.get('retry-after') !== null], [429, 'RATE_LIMITED', true]);
      assert.equal(world.fake.seen.length, 2);
    } finally {
      await world.close();
    }
  });
});

describe('the streams and the time limit and the absence of the service', () => {
  it('ends the stream with a STATS_TIMEOUT line when the service stops in the middle, after the time limit of the whole stream', async () => {
    const world = await startWorld({ STATS_REQUEST_TIMEOUT_MS: '1000' });
    try {
      const token = await world.world.as.tokenOf(world.world.group(0).pa);
      world.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }], hangAfter: true } });
      const started = Date.now();
      const response = await open(world, token, `${world.query()}/stream`, BODY);
      assert.equal(response.status, 200);
      const lines = await linesOf(response);
      assert.deepEqual(lines.map((entry) => entry.line), [{ type: 'progress', done: 0, total: 2 }, { type: 'error', error: { code: 'STATS_TIMEOUT', message: 'The statistics took too long' } }]);
      assert.ok(Date.now() - started >= 900 && Date.now() - started < 5000);
    } finally {
      await world.close();
    }
  });

  it('answers 503 STATS_UNAVAILABLE as plain JSON when the service is not configured, after the permission and the group are checked', async () => {
    const off = await startWorld({}, false);
    try {
      const group = off.world.group(0);
      for (const [path, body] of [[`${off.query()}/stream`, BODY], [`${off.exportPath()}/stream`, EXPORT]] as const) {
        assert.deepEqual(off.world.as.failure(await off.world.as.call(group.sa, 'POST', path, body)), { status: 503, code: 'STATS_UNAVAILABLE', details: undefined });
      }
      assert.equal((await off.world.as.call(group.sa, 'POST', `${off.query(1)}/stream`, BODY)).status, 404);
      assert.equal(off.fake.seen.length, 0);
    } finally {
      await off.close();
    }
  });
});

describe('a long request is asked again before its answer goes out', () => {
  const UNAUTHENTICATED = { type: 'error', error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } };
  /** A user of group 0 with a session of his own, and a stream of his that waits for `release` before its final line. */
  async function held(role: 'SA' | 'PA', spec: Document, startPath: string, body: unknown, prepare?: (token: string) => Promise<void>, final: unknown = { type: 'result', data: { rows: [1] } }) {
    const group = main.world.group(0);
    const user = await main.userWith({ role, groupId: group.groupId, ...spec }, '654321');
    const session = await main.world.office.session(user.name);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await prepare?.(session.accessToken);
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, final], gate } });
    const pending = open(main, session.accessToken, startPath, body);
    const deadline = Date.now() + 5000;
    const seen = main.fake.seen.length;
    while (main.fake.seen.length === seen && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return {
      user,
      session,
      token: session.accessToken,
      // Lets the service finish and reads what the client gets.
      finish: async () => {
        const response = await pending;
        const reading = linesOf(response);
        await new Promise((resolve) => setTimeout(resolve, 50));
        release();
        return { response, lines: (await reading).map((entry) => entry.line) };
      },
    };
  }
  const users = () => main.ctx.databases.common().collection('users');
  const streamPath = (): string => `${main.query()}/stream`;

  it('lets the answer out when nothing changed', async () => {
    const request = await held('SA', {}, streamPath(), BODY);
    const { lines } = await request.finish();
    assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }, { type: 'result', data: { rows: [1] } }]);
  });

  it('ends a stream with an UNAUTHENTICATED line, when the session is revoked or expired, the user disabled, trashed or changed of role or group, or the module taken away', async () => {
    const cases: Array<[string, (request: Awaited<ReturnType<typeof held>>) => Promise<unknown>]> = [
      ['revoked session', (request) => main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(request.session.sessionId) }, { $set: { revokedAt: new Date(), revokeReason: 'test' } })],
      ['session gone', (request) => main.ctx.databases.common().collection('sessions').deleteOne({ _id: ObjectId.createFromHexString(request.session.sessionId) })],
      ['session family expired', (request) => main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(request.session.sessionId) }, { $set: { familyExpiresAt: new Date(Date.now() - 1000) } })],
      ['session idle expired', (request) => main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(request.session.sessionId) }, { $set: { refreshExpiresAt: new Date(Date.now() - 1000) } })],
      ['deleted user', (request) => users().deleteOne({ _id: request.user.id })],
      ['disabled user', (request) => users().updateOne({ _id: request.user.id }, { $set: { status: false } })],
      ['trashed user', (request) => users().updateOne({ _id: request.user.id }, { $set: { trash: true } })],
      ['another role', (request) => users().updateOne({ _id: request.user.id }, { $set: { role: 'PA', placeId: main.world.group(0).ownPlaceId, placesId: [main.world.group(0).ownPlaceId] } })],
      ['without the statistics', (request) => users().updateOne({ _id: request.user.id }, { $set: { permissions: legacyPermissions({ status: true, modules: { stats: { r: false, w: false } }, sub: {}, options: {} }) } })],
      ['another group', (request) => users().updateOne({ _id: request.user.id }, { $set: { groupId: main.world.group(1).groupId } })],
    ];
    for (const [label, change] of cases) {
      const request = await held('SA', {}, streamPath(), BODY);
      await change(request);
      const { response, lines } = await request.finish();
      assert.equal(response.status, 200, label);
      assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }, UNAUTHENTICATED], label);
      assert.equal(JSON.stringify(lines).includes('rows'), false, label);
    }
    main.fake.reply({});
  });

  it('does the same for the places of the token and for the UM modality, and for the export stream', async () => {
    const group = main.world.group(0);
    // A place administrator who loses his place.
    const place = await held('PA', { placeId: group.ownPlaceId, placesId: [group.ownPlaceId] }, streamPath(), BODY);
    await users().updateOne({ _id: place.user.id }, { $set: { placeId: null, placesId: [] } });
    assert.deepEqual((await place.finish()).lines.at(-1), UNAUTHENTICATED);
    // One who is moved to another place: not the one of the token.
    const moved = await held('PA', { placeId: group.ownPlaceId, placesId: [group.ownPlaceId] }, streamPath(), BODY);
    await users().updateOne({ _id: moved.user.id }, { $set: { placeId: group.otherPlaceId, placesId: [group.otherPlaceId] } });
    assert.deepEqual((await moved.finish()).lines.at(-1), UNAUTHENTICATED);
    // UM on at the start (the token says so), off before the end.
    const um = await held('SA', {}, streamPath(), BODY, async (token) => void assert.equal((await main.req(token, 'PUT', '/me/stats-um', { pin: '654321' })).status, 200));
    assert.equal(main.fake.seen.at(-1)!.context!.um, true);
    assert.equal((await main.req(um.token, 'DELETE', '/me/stats-um')).status, 204);
    assert.deepEqual((await um.finish()).lines.at(-1), UNAUTHENTICATED);
    // A token without UM does not ask for it: the elevation that ends changes nothing.
    const without = await held('SA', {}, streamPath(), BODY);
    assert.equal(main.fake.seen.at(-1)!.context!.um, false);
    assert.deepEqual((await without.finish()).lines.at(-1), { type: 'result', data: { rows: [1] } });
    // The export stream, revoked.
    const exporting = await held('SA', {}, `${main.exportPath()}/stream`, EXPORT, undefined, { type: 'fileStart', contentType: CONTENT_TYPES['csv'] });
    await main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(exporting.session.sessionId) }, { $set: { revokedAt: new Date(), revokeReason: 'test' } });
    assert.deepEqual((await exporting.finish()).lines.at(-1), UNAUTHENTICATED);
    main.fake.reply({});
  });

  it('answers 401 to a query or an export that is not streamed when the caller lost his rights while it ran', async () => {
    for (const [path, body] of [[main.query(), BODY], [main.exportPath(), EXPORT]] as const) {
      const user = await main.userWith({ role: 'SA', groupId: main.world.group(0).groupId }, '654321');
      const session = await main.world.office.session(user.name);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, ...(path === main.query() ? [{ type: 'result', data: 1 }] : [{ type: 'fileStart', contentType: CONTENT_TYPES['csv'] }, { type: 'fileChunk', base64: 'QQ==' }, { type: 'fileEnd', bytes: 1 }])], gate } });
      const pending = main.req(session.accessToken, 'POST', path, body);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await users().updateOne({ _id: user.id }, { $set: { status: false } });
      release();
      const answer = await pending;
      assert.deepEqual([answer.status, code(answer)], [401, 'UNAUTHENTICATED'], path);
      assert.equal(answer.text.includes('QQ'), false);
    }
    main.fake.reply({});
  });
});

describe('the advanced report and the comparison: /stats/advanced-report and /stats/compare, with their streams and exports', () => {
  const COMPARE = { a: { from: '2026-11-01', to: '2026-11-30' }, b: { from: '2026-10-01', to: '2026-10-31' }, queries: [{ id: 'q', measures: ['revenue'] }] };
  const ADVANCED = { from: '2026-11-01', to: '2026-11-30', days: true, categories: false, products: false, logs: true, filters: { customers: [hex(new ObjectId())] } };
  /** Each resource: its segment, a valid body, the base of the name of its file and the path the service is called on. */
  const RESOURCES = [
    { segment: 'advanced-report', body: ADVANCED, file: 'advanced-report-2026-11-01_2026-11-30', exported: { format: 'pdf', query: ADVANCED } },
    { segment: 'compare', body: COMPARE, file: 'compare', exported: { format: 'pdf', query: COMPARE, report: { title: 'x' } } },
  ] as const;
  const path = (segment: string, tail = '', index = 0): string => `/groups/${hex(main.world.group(index).groupId)}/stats/${segment}${tail}`;

  it('relays the query, its stream, the export and its stream to the path of the resource, with the token, the body as it is and the headers of the generic ones', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    const context = { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(group.sa), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null };
    for (const { segment, body, file, exported } of RESOURCES) {
      main.fake.seen.length = 0;
      main.fake.reply({ json: { data: { blocks: [] } } });
      assert.deepEqual((await main.req(token, 'POST', path(segment), body)).body, { data: { blocks: [] } });
      const streamed = await open(main, token, path(segment, '/stream'), body);
      assert.equal(streamed.headers.get('content-type'), 'application/x-ndjson; charset=utf-8');
      assert.deepEqual((await linesOf(streamed)).map((entry) => entry.line), [{ type: 'progress', done: 0, total: 1 }, { type: 'result', data: { blocks: [] } }]);
      const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255]);
      main.fake.reply({ binary: bytes, contentType: CONTENT_TYPES['pdf']! });
      const download1 = await download(main, token, path(segment, '/export'), exported);
      assert.deepEqual([download1.status, download1.bytes], [200, bytes]);
      assert.equal(download1.headers.get('content-disposition'), `attachment; filename="${file}.pdf"`);
      assert.equal(download1.headers.get('content-type'), CONTENT_TYPES['pdf']);
      const exportStreamed = await open(main, token, path(segment, '/export/stream'), exported);
      assert.equal(exportStreamed.headers.get('content-disposition'), `attachment; filename="${file}.pdf"`);
      assert.equal((await linesOf(exportStreamed)).at(-1)!.line.type, 'fileEnd');
      const base = `/internal/v1/${segment}`;
      assert.deepEqual(main.fake.seen.map((request) => request.target), [`${base}/stream`, `${base}/stream`, `${base}/export/stream`, `${base}/export/stream`]);
      assert.deepEqual(main.fake.seen.map((request) => request.rejected), [null, null, null, null]);
      assert.deepEqual(main.fake.seen.map((request) => request.rawBody), [JSON.stringify(body), JSON.stringify(body), JSON.stringify(exported), JSON.stringify(exported)]);
      assert.deepEqual(main.fake.seen[0]!.context, context);
    }
    main.fake.reply({});
  });

  it('has the report of an export optional, and the format and the query required', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.reply({ binary: Buffer.from('x'), contentType: CONTENT_TYPES['csv']! });
    assert.equal((await download(main, token, path('compare', '/export'), { format: 'csv', query: COMPARE })).status, 200);
    assert.equal((await download(main, token, path('advanced-report', '/export'), { format: 'csv', query: ADVANCED, report: { title: 'x' } })).status, 200);
    assert.deepEqual((await main.req(token, 'POST', path('compare', '/export'), { format: 'csv' })).body.error.details, [{ field: 'query', issue: 'required' }]);
    main.fake.reply({});
  });

  it('checks the places of the advanced report against the perimeter as the query does, and BOTH sides of a comparison, on every route, before the service', async () => {
    const group = main.world.group(0);
    const own = hex(group.ownPlaceId);
    const outside = hex(group.otherPlaceId);
    main.fake.reply({});
    for (const actor of [group.ca, group.pa]) {
      main.fake.seen.length = 0;
      const ask = (segment: string, tail: string, body: unknown) => main.world.as.call(actor, 'POST', path(segment, tail), body);
      assert.equal((await ask('advanced-report', '', { ...ADVANCED, places: [own] })).status, 200);
      assert.deepEqual(lastContext(main.fake)!.places, [own]);
      assert.equal((await ask('compare', '', { ...COMPARE, a: { ...COMPARE.a, places: [own] } })).status, 200);
      assert.deepEqual(lastContext(main.fake)!.places, [own], 'one side with no place reads the whole perimeter');
      assert.equal((await ask('compare', '', { ...COMPARE, a: { ...COMPARE.a, places: [own] }, b: { ...COMPARE.b, places: [own] } })).status, 200);
      const reached = main.fake.seen.length;
      const bodies = [
        { ...COMPARE, a: { ...COMPARE.a, places: [outside] }, b: { ...COMPARE.b, places: [own] } },
        { ...COMPARE, a: { ...COMPARE.a, places: [own] }, b: { ...COMPARE.b, places: [outside] } },
        { ...COMPARE, a: { ...COMPARE.a, places: [outside] } },
        { ...COMPARE, b: { ...COMPARE.b, places: [own, outside] } },
      ];
      for (const body of bodies) {
        for (const tail of ['', '/stream']) {
          assert.deepEqual(main.world.as.failure(await ask('compare', tail, body)), { status: 404, code: 'NOT_FOUND', details: undefined });
        }
        for (const tail of ['/export', '/export/stream']) {
          assert.deepEqual(main.world.as.failure(await ask('compare', tail, { format: 'csv', query: body })), { status: 404, code: 'NOT_FOUND', details: undefined });
        }
      }
      assert.deepEqual(main.world.as.failure(await ask('advanced-report', '', { ...ADVANCED, places: [outside] })), { status: 404, code: 'NOT_FOUND', details: undefined });
      assert.equal(main.fake.seen.length, reached, 'nothing outside the perimeter reached the service');
    }
  });

  it('answers 422 on the minimum form: a, b, places of each side, the ids of the customers, before the service', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.seen.length = 0;
    const details = async (target: string, body: unknown): Promise<unknown> => {
      const answer = await main.req(token, 'POST', target, body);
      assert.equal(answer.status, 422, JSON.stringify(answer.body));
      return answer.body.error.details;
    };
    assert.deepEqual(await details(path('compare'), {}), [{ field: 'a', issue: 'required' }, { field: 'b', issue: 'required' }]);
    assert.deepEqual(await details(path('compare', '/stream'), { a: [], b: { places: ['x'], filters: { customers: [] } } }), [{ field: 'a', issue: 'type' }, { field: 'b.places.0', issue: 'format' }, { field: 'b.filters.customers', issue: 'required' }]);
    assert.deepEqual(await details(path('compare', '/export'), { format: 'csv', query: { a: {}, b: { places: [] } } }), [{ field: 'query.b.places', issue: 'required' }]);
    assert.deepEqual(await details(path('advanced-report'), { filters: { customers: ['x'] } }), [{ field: 'filters.customers.0', issue: 'format' }]);
    assert.deepEqual(await details(path('advanced-report', '/export/stream'), { format: 'csv', query: { filters: { customers: 'x' } } }), [{ field: 'query.filters.customers', issue: 'type' }]);
    assert.deepEqual(await details(path('advanced-report', '/export'), { format: 'csv', query: { places: 5 }, report: 5 }), [{ field: 'report', issue: 'type' }, { field: 'query.places', issue: 'type' }]);
    assert.equal(main.fake.seen.length, 0);
  });

  it('refuses what the query refuses on every one of the eight routes: no credentials, no stats.r, another group, a store key, the public surface', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    const user = await main.userWith({ role: 'PA', placeId: group.ownPlaceId, companyId: await companyOf(main, group.ownPlaceId), permissions: legacyPermissions({ status: false, modules: { stats: { r: false, w: true } } }) }, null);
    const key = await main.world.activate(group.ownPlaceId);
    for (const { segment, body, exported } of RESOURCES) {
      for (const [tail, payload] of [['', body], ['/stream', body], ['/export', exported], ['/export/stream', exported]] as const) {
        assert.equal((await main.world.office.call('POST', path(segment, tail), undefined, payload)).status, 401, `${segment}${tail}`);
        assert.equal((await main.world.as.call(user.id, 'POST', path(segment, tail), payload)).status, 403, `${segment}${tail}`);
        assert.equal((await main.world.as.call(group.sa, 'POST', path(segment, tail, 1), payload)).status, 404, `${segment}${tail}`);
        assert.equal((await main.world.asStore(key.key, 'POST', path(segment, tail), payload)).body.error.code, 'FORBIDDEN', `${segment}${tail}`);
        assert.equal((await fetch(`${main.world.office.app.baseUrl}/public/v1${path(segment, tail)}`, { method: 'POST' })).status, 404);
      }
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('is 503 STATS_UNAVAILABLE without the service, passes on the errors of the service and counts with the queries of the user', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'Bad', details: [{ field: 'days', issue: 'type' }] } } });
    const refused = await main.req(token, 'POST', path('advanced-report'), ADVANCED);
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.details], [422, 'VALIDATION_ERROR', [{ field: 'days', issue: 'type' }]]);
    main.fake.reply({});
    const off = await startWorld({}, false);
    try {
      const offToken = await off.world.as.tokenOf(off.world.group(0).sa);
      for (const { segment, body } of RESOURCES) {
        assert.equal((await off.req(offToken, 'POST', `/groups/${hex(off.world.group(0).groupId)}/stats/${segment}`, body)).body.error.code, 'STATS_UNAVAILABLE');
      }
    } finally {
      await off.close();
    }
    // The per-user limit of the queries is the one of these routes too: one request a minute, the second is a 429 before the body is read.
    const limited = await startWorld({ RATE_LIMIT_STATS_PER_USER: '1' });
    try {
      const limitedToken = await limited.world.as.tokenOf(limited.world.group(0).sa);
      const target = `/groups/${hex(limited.world.group(0).groupId)}/stats/compare`;
      assert.equal((await limited.req(limitedToken, 'POST', target, COMPARE)).status, 200);
      assert.equal((await limited.req(limitedToken, 'POST', `${target}/stream`, COMPARE)).status, 429);
    } finally {
      await limited.close();
    }
  });
});

describe('GET /v1/groups/{groupId}/stats/guides', () => {
  const GUIDES = { lang: 'it', guides: [{ id: 'glossary.revenue', title: 'Venduto', text: 'Quanto è stato venduto.', related: [] }] };
  const guidesPath = (world: World, index = 0): string => `/groups/${hex(world.world.group(index).groupId)}/stats/guides`;
  const guidesSeen = (world: World) => world.fake.seen.filter((request) => request.target === '/internal/v1/guides');
  let guides: World;
  before(async () => {
    guides = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
    guides.fake.reply((request) => (request.target === '/internal/v1/guides' ? { json: { data: GUIDES } } : { json: { data: { ok: true } } }));
  });
  after(async () => {
    await guides.close();
  });

  it('answers the guides of the service in the envelope, no-store with a weak ETag, with a token of the user and an empty body, and from memory the second time', async () => {
    const group = guides.world.group(0);
    const sa = await guides.world.as.tokenOf(group.sa);
    guides.fake.seen.length = 0;
    const first = await guides.req(sa, 'GET', guidesPath(guides));
    assert.equal(first.status, 200, first.text);
    assert.deepEqual(first.body, { data: GUIDES });
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const etag = first.headers.get('etag') ?? '';
    assert.match(etag, /^W\/"[A-Za-z0-9_-]+"$/);
    const notModified = await guides.req(sa, 'GET', guidesPath(guides), undefined, { 'If-None-Match': etag });
    assert.deepEqual([notModified.status, notModified.text, notModified.headers.get('cache-control'), notModified.headers.get('etag')], [304, '', 'no-store', etag]);
    const changed = await guides.req(sa, 'GET', guidesPath(guides), undefined, { 'If-None-Match': 'W/"other"' });
    assert.deepEqual([changed.status, changed.body], [200, { data: GUIDES }]);
    assert.equal(changed.headers.get('etag'), etag);
    assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
    const request = guidesSeen(guides)[0]!;
    assert.equal(request.rejected, null);
    assert.deepEqual([request.method, request.rawBody], ['POST', '{}']);
    assert.deepEqual(request.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(group.sa), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null });
    // Everybody who can read the statistics, whatever the perimeter, is answered from the same copy.
    for (const actor of [group.ca, group.pa, guides.world.office.cluster.psa, guides.world.office.cluster.dealerA]) {
      const reply = await guides.world.as.call(actor, 'GET', guidesPath(guides));
      assert.deepEqual([reply.status, reply.body], [200, { data: GUIDES }]);
    }
    assert.equal(guidesSeen(guides).length, 1, 'read once from the service');
  });

  it('refuses what it should before the service is called: no credentials, a user without stats.r, another group, a store key, the public surface', async () => {
    const group = guides.world.group(0);
    guides.fake.seen.length = 0;
    assert.equal((await guides.world.office.call('GET', guidesPath(guides), undefined)).status, 401);
    for (const modules of [{ stats: { r: false, w: false } }, { stats: { r: false, w: true } }]) {
      const user = await guides.userWith({ role: 'PA', placeId: group.ownPlaceId, companyId: await companyOf(guides, group.ownPlaceId), permissions: legacyPermissions({ status: false, modules }) }, null);
      assert.deepEqual(guides.world.as.failure(await guides.world.as.call(user.id, 'GET', guidesPath(guides))), { status: 403, code: 'FORBIDDEN', details: undefined }, JSON.stringify(modules));
    }
    for (const actor of [group.sa, group.ca, group.pa]) {
      assert.equal((await guides.world.as.call(actor, 'GET', guidesPath(guides, 1))).status, 404);
    }
    assert.equal((await guides.world.as.call(group.sa, 'GET', `/groups/${hex(new ObjectId())}/stats/guides`)).status, 404);
    const key = await guides.world.activate(group.ownPlaceId);
    assert.equal((await guides.world.asStore(key.key, 'GET', guidesPath(guides))).body.error.code, 'FORBIDDEN');
    assert.equal((await guides.world.office.publicCall('GET', `/groups/${hex(group.groupId)}/stats/guides`, undefined)).status, 404);
    assert.equal(guides.fake.seen.length, 0, 'the service was never called');
  });

  it('is limited by the counter of the queries of the user', async () => {
    const limited = await startWorld({ RATE_LIMIT_STATS_PER_USER: '1' });
    try {
      const token = await limited.world.as.tokenOf(limited.world.group(0).sa);
      assert.equal((await limited.req(token, 'GET', guidesPath(limited))).status, 200);
      const over = await limited.req(token, 'GET', guidesPath(limited));
      assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
      assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
      assert.equal(guidesSeen(limited).length, 1);
    } finally {
      await limited.close();
    }
  });

  it('passes on the closed set of errors of the service, keeps nothing of a failure, and is 503 STATS_UNAVAILABLE without the service', async () => {
    const failing = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
    try {
      const token = await failing.world.as.tokenOf(failing.world.group(0).sa);
      failing.fake.reply({ status: 503, json: { error: { code: 'BUSY', message: 'later' } } });
      const busy = await failing.req(token, 'GET', guidesPath(failing));
      assert.deepEqual([busy.status, busy.body.error.code], [503, 'BUSY']);
      assert.equal(busy.headers.get('cache-control'), 'no-store', 'an error is never cached');
      failing.fake.reply({ status: 500, json: { error: { code: 'SECRET', message: 'internal text' } } });
      const broken = await failing.req(token, 'GET', guidesPath(failing));
      assert.deepEqual([broken.status, broken.body.error.code, broken.text.includes('internal text')], [502, 'PROVIDER_ERROR', false]);
      failing.fake.reply({ json: { data: GUIDES } });
      assert.equal((await failing.req(token, 'GET', guidesPath(failing))).status, 200);
    } finally {
      await failing.close();
    }
    const off = await startWorld({}, false);
    try {
      const token = await off.world.as.tokenOf(off.world.group(0).sa);
      assert.equal((await off.req(token, 'GET', guidesPath(off))).body.error.code, 'STATS_UNAVAILABLE');
      assert.equal((await off.req(token, 'GET', guidesPath(off, 1))).status, 404, 'the group is checked first');
    } finally {
      await off.close();
    }
  });
});
