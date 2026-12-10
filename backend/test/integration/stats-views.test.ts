import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { startFakeStats } from '../helpers/fake-stats.ts';
import type { FakeStats } from '../helpers/fake-stats.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

const hex = (id: ObjectId): string => id.toHexString();
const ONE = { view: 'abc', params: { measure: 'margin' }, from: '2026-11-01', to: '2026-11-30' };
const SIDE_A = { from: '2026-11-01', to: '2026-11-30' };
const SIDE_B = { from: '2026-10-01', to: '2026-10-31' };
const TWO = { view: 'compareWaterfalls', a: SIDE_A, b: SIDE_B };
const RESULT = { view: 'abc', params: { measure: 'margin' }, meta: { source: 'raw' }, result: null };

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
  req(token: string, method: string, path: string, body?: unknown): Promise<Answer>;
  /** A request whose body is the text given, whatever it is. */
  raw(token: string, path: string, body: string): Promise<Answer>;
  /** `/groups/<group>/stats/views<tail>`. */
  path(tail?: string, index?: number): string;
  close(): Promise<void>;
}

const answerOf = async (response: Response): Promise<Answer> => {
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text === '' ? undefined : (() => { try { return JSON.parse(text); } catch { return undefined; } })(),
    text,
  };
};

async function startWorld(env: Record<string, string | undefined>): Promise<World> {
  const ctx = await openTestDatabases();
  let clock: () => number = Date.now;
  const fake = await startFakeStats({ now: () => clock() });
  const world = await startStoreWorld(ctx, { env: { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId, ...env } });
  clock = () => world.office.clock.now();
  return {
    ctx,
    world,
    fake,
    req: async (token, method, path, body) => answerOf(await world.office.call(method, path, token, body)),
    raw: async (token, path, body) => answerOf(await fetch(`${world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...world.office.userHeaders('POST', path, token), 'content-type': 'application/json' }, body })),
    path: (tail = '', index = 0) => `/groups/${hex(world.group(index).groupId)}/stats/views${tail}`,
    close: async () => {
      await world.office.close();
      await fake.close();
      await ctx.cleanup();
    },
  };
}

/** A POST whose response is there when its headers arrive. */
const open = (world: World, token: string, path: string, body: unknown, signal?: AbortSignal): Promise<Response> =>
  fetch(`${world.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...world.world.office.userHeaders('POST', path, token), 'content-type': 'application/json' }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });
/** The lines of a streamed response. */
const linesOf = async (response: Response): Promise<any[]> =>
  (await response.text())
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));

let main: World;
before(async () => {
  main = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
});
after(async () => {
  await main.close();
});

const failure = (answer: Answer): [number, string | undefined, unknown] => [answer.status, answer.body?.error?.code, answer.body?.error?.details];

describe('POST /v1/groups/{groupId}/stats/views and /views/stream: what the statistics service is told', () => {
  it('relays the query and its stream to the views of the service, with the body as it is, a token signed for the path and the context of the caller', async () => {
    const group = main.world.group(0);
    const token = await main.world.as.tokenOf(group.sa);
    main.fake.seen.length = 0;
    main.fake.reply({ json: { data: RESULT } });
    const plain = await main.req(token, 'POST', main.path(), ONE);
    assert.deepEqual([plain.status, plain.body], [200, { data: RESULT }]);
    const streamed = await open(main, token, main.path('/stream'), TWO);
    assert.equal(streamed.status, 200);
    assert.deepEqual([streamed.headers.get('content-type'), streamed.headers.get('cache-control'), streamed.headers.get('content-encoding')], ['application/x-ndjson; charset=utf-8', 'no-store', null]);
    assert.deepEqual((await linesOf(streamed)).map((line) => line.type), ['progress', 'result']);
    assert.deepEqual(main.fake.seen.map((request) => [request.method, request.target, request.rejected]), [['POST', '/internal/v1/views/stream', null], ['POST', '/internal/v1/views/stream', null]]);
    assert.deepEqual(main.fake.seen.map((request) => request.rawBody), [JSON.stringify(ONE), JSON.stringify(TWO)]);
    assert.deepEqual(main.fake.seen[0]!.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(group.sa), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats', crm: null });
    main.fake.reply({});
  });

  it('refuses a place outside the perimeter of a company or place administrator, at the top level, only in a, or only in b, and never calls the service', async () => {
    const group = main.world.group(0);
    const [own, outside] = [hex(group.ownPlaceId), hex(group.otherPlaceId)];
    main.fake.reply({ json: { data: RESULT } });
    for (const actor of [group.ca, group.pa]) {
      main.fake.seen.length = 0;
      const ask = (tail: string, body: unknown) => main.world.as.call(actor, 'POST', main.path(tail), body);
      assert.equal((await ask('', { ...ONE, places: [own] })).status, 200);
      assert.deepEqual(main.fake.seen[0]!.context!.places, [own]);
      assert.equal((await ask('', { ...TWO, a: { ...SIDE_A, places: [own] } })).status, 200);
      assert.deepEqual(main.fake.seen[1]!.context!.places, [own], 'one side with no place reads the whole perimeter');
      assert.equal((await open(main, await main.world.as.tokenOf(actor), main.path('/stream'), { ...TWO, a: { ...SIDE_A, places: [own] }, b: { ...SIDE_B, places: [own] } })).status, 200);
      assert.deepEqual(main.fake.seen[2]!.context!.places, [own]);
      assert.equal((await ask('', { ...ONE, view: 'placeHours', params: {}, reference: 'previous', places: [own] })).status, 200);
      assert.deepEqual(main.fake.seen[3]!.context!.places, [own], 'a view with a reference reads the places of its top level');
      const reached = main.fake.seen.length;
      const bodies = [
        { ...ONE, places: [outside] },
        { ...ONE, places: [own, outside] },
        { ...ONE, view: 'placeHours', params: {}, reference: 'previous', places: [outside] },
        { ...ONE, view: 'shareSeries', params: { grain: 'week' }, reference: 'previousYear', places: [own, outside] },
        { ...TWO, a: { ...SIDE_A, places: [outside] }, b: { ...SIDE_B, places: [own] } },
        { ...TWO, a: { ...SIDE_A, places: [own] }, b: { ...SIDE_B, places: [outside] } },
        { ...TWO, a: { ...SIDE_A, reference: 'previous', places: [outside] }, b: SIDE_B },
        { ...TWO, b: { ...SIDE_B, places: [own, outside] } },
      ];
      for (const body of bodies) {
        for (const tail of ['', '/stream']) {
          assert.deepEqual(main.world.as.failure(await ask(tail, body)), { status: 404, code: 'NOT_FOUND', details: undefined });
        }
      }
      assert.equal(main.fake.seen.length, reached, 'nothing outside the perimeter reached the service');
    }
    main.fake.reply({});
  });
});

describe('POST /v1/groups/{groupId}/stats/views: the body', () => {
  it('answers 422 before the service when the top level is mixed with the sides, with the names of the fields only', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.seen.length = 0;
    const own = hex(main.world.group(0).ownPlaceId);
    for (const tail of ['', '/stream']) {
      assert.deepEqual(failure(await main.req(token, 'POST', main.path(tail), { ...TWO, places: [own] })), [422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'forbidden' }]]);
      assert.deepEqual(failure(await main.req(token, 'POST', main.path(tail), { view: 'compareWaterfalls', a: SIDE_A })), [422, 'VALIDATION_ERROR', [{ field: 'b', issue: 'required' }]]);
      assert.deepEqual(failure(await main.req(token, 'POST', main.path(tail), { view: 'compareWaterfalls', b: 5 })), [422, 'VALIDATION_ERROR', [{ field: 'a', issue: 'required' }, { field: 'b', issue: 'type' }]]);
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('refuses the customers of a filter and any queries at every level, and the operators of the params, before the service', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.seen.length = 0;
    const customer = [hex(new ObjectId())];
    const cases: Array<[unknown, unknown]> = [
      [{ ...ONE, filters: { customers: customer } }, [{ field: 'filters.customers', issue: 'forbidden' }]],
      [{ ...TWO, a: { ...SIDE_A, filters: { customers: customer } } }, [{ field: 'a.filters.customers', issue: 'forbidden' }]],
      [{ ...TWO, b: { ...SIDE_B, filters: { customers: customer } } }, [{ field: 'b.filters.customers', issue: 'forbidden' }]],
      [{ ...ONE, queries: [{ id: 'x', measures: ['revenue'], dimensions: ['customer'] }] }, [{ field: 'queries', issue: 'forbidden' }]],
      [{ ...TWO, a: { ...SIDE_A, queries: [] }, b: { ...SIDE_B, queries: [] } }, [{ field: 'a.queries', issue: 'forbidden' }, { field: 'b.queries', issue: 'forbidden' }]],
      [{ ...ONE, params: { $where: '1' } }, [{ field: 'params.$where', issue: 'forbidden' }]],
      [{ ...ONE, params: { measure: { $ne: 'revenue' } } }, [{ field: 'params.measure', issue: 'type' }]],
      [{ ...ONE, params: 'abc' }, [{ field: 'params', issue: 'type' }]],
      [{ ...ONE, tables: 'yes' }, [{ field: 'tables', issue: 'type' }]],
      [{ ...ONE, view: 'placeHours', params: {}, reference: 'previous', tables: 1 }, [{ field: 'tables', issue: 'type' }]],
      [{ ...ONE, tables: null }, [{ field: 'tables', issue: 'type' }]],
      [{ ...ONE, tables: ['x'] }, [{ field: 'tables', issue: 'type' }]],
      [{ ...TWO, tables: 'false' }, [{ field: 'tables', issue: 'type' }]],
    ];
    for (const [body, details] of cases) {
      for (const tail of ['', '/stream']) {
        assert.deepEqual(failure(await main.req(token, 'POST', main.path(tail), body)), [422, 'VALIDATION_ERROR', details], JSON.stringify(body));
      }
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('names a long operator key of the params cut to 64 characters, never its value, and treats control characters in the keys the same way', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.seen.length = 0;
    const longKey = `$${'k'.repeat(100)}`;
    const secret = 'SECRET-VALUE';
    const controls = '$a\u0000b\nc\u001fd';
    for (const tail of ['', '/stream']) {
      const long = await main.req(token, 'POST', main.path(tail), { ...ONE, params: { [longKey]: secret } });
      assert.deepEqual(failure(long), [422, 'VALIDATION_ERROR', [{ field: `params.${longKey.slice(0, 64)}`, issue: 'forbidden' }]], tail);
      assert.equal(long.body.error.details[0].field.length, 'params.'.length + 64);
      assert.equal(long.text.includes(secret), false);
      assert.equal(long.text.includes(longKey), false);
      const control = await main.req(token, 'POST', main.path(tail), { ...ONE, params: { [controls]: secret, measure: { [controls]: secret } } });
      assert.equal(control.status, 422, tail);
      assert.equal(control.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(control.body.error.details.map((detail: { issue: string }) => detail.issue), ['forbidden', 'type']);
      assert.equal(control.text.includes(secret), false);
      // The detail is the key as the client wrote it (cut), never a value; the response stays valid JSON with the control characters escaped.
      assert.equal(control.body.error.details[0].field, `params.${controls}`);
      assert.equal(control.body.error.details[1].field, 'params.measure');
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('refuses malformed places and a body that is not an object, and says 422 for more than 1000 places on a side with a perimeter of more', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    assert.deepEqual(failure(await main.req(token, 'POST', main.path(), { ...TWO, a: { places: ['x'] }, b: { places: [] } })), [422, 'VALIDATION_ERROR', [{ field: 'a.places.0', issue: 'format' }, { field: 'b.places', issue: 'required' }]]);
    assert.deepEqual(failure(await main.req(token, 'POST', main.path(), [])), [422, 'VALIDATION_ERROR', [{ field: '(body)', issue: 'type' }]]);
    const many = Array.from({ length: 1001 }, () => hex(new ObjectId()));
    assert.deepEqual(failure(await main.req(token, 'POST', main.path(), { ...ONE, places: many })), [422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }]]);
    assert.deepEqual(failure(await main.req(token, 'POST', main.path(), { ...TWO, a: { ...SIDE_A, places: many } })), [422, 'VALIDATION_ERROR', [{ field: 'a.places', issue: 'tooMany' }]]);
  });

  it('has no export of a view: /views/export and /views/export/stream do not exist', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    main.fake.seen.length = 0;
    for (const tail of ['/export', '/export/stream']) {
      assert.deepEqual(failure(await main.req(token, 'POST', main.path(tail), { format: 'csv', query: ONE })), [404, 'NOT_FOUND', undefined]);
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('reads the body only up to the limit of the statistics', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    const big = await main.raw(token, main.path(), JSON.stringify({ ...ONE, padding: 'x'.repeat(70_000) }));
    assert.deepEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
  });
});

describe('the views: who may ask', () => {
  it('refuses what the query refuses: no credentials, no stats:read, another group, a store key, the public surface, an expired or revoked session', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    const user = await addUser(main.ctx, main.world.office, { role: 'PA', placeId: group.ownPlaceId, companyId: (await main.ctx.databases.common().collection('places').findOne({ _id: group.ownPlaceId }))!['companyId'], permissions: legacyPermissions({ status: false, modules: { stats: { r: false, w: true } } }) });
    const key = await main.world.activate(group.ownPlaceId);
    for (const tail of ['', '/stream']) {
      assert.equal((await main.world.office.call('POST', main.path(tail), undefined, ONE)).status, 401, tail);
      assert.equal((await main.world.as.call(user.id, 'POST', main.path(tail), ONE)).status, 403, tail);
      assert.equal((await main.world.as.call(group.sa, 'POST', main.path(tail, 1), ONE)).status, 404, tail);
      assert.equal((await main.world.asStore(key.key, 'POST', main.path(tail), ONE)).body.error.code, 'FORBIDDEN', tail);
      assert.equal((await fetch(`${main.world.office.app.baseUrl}/public/v1${main.path(tail)}`, { method: 'POST' })).status, 404, tail);
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('refuses a session that was logged out, one that expired and a user who is no longer of a role of the statistics, as 401, before the service', async () => {
    const world = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
    try {
      const group = world.world.group(0);
      const place = group.ownPlaceId;
      const companyId = (await world.ctx.databases.common().collection('places').findOne({ _id: place }))!['companyId'];
      const sessionOf = async (spec: Document) => world.world.office.session((await addUser(world.ctx, world.world.office, { role: 'SA', groupId: group.groupId, ...spec })).name);
      const out = await sessionOf({});
      const demoted = await addUser(world.ctx, world.world.office, { role: 'PA', placeId: place, companyId });
      const demotedSession = await world.world.office.session(demoted.name);
      const live = await sessionOf({});
      for (const tail of ['', '/stream']) {
        assert.equal((await world.req(live.accessToken, 'POST', world.path(tail), ONE)).status, 200, tail);
      }
      assert.equal((await world.req(out.accessToken, 'POST', '/auth/logout')).status, 204);
      await world.ctx.databases.common().collection('users').updateOne({ _id: demoted.id }, { $set: { role: 'E' } });
      const seen = world.fake.seen.length;
      for (const tail of ['', '/stream']) {
        assert.equal((await world.req(out.accessToken, 'POST', world.path(tail), ONE)).status, 401, `logged out ${tail}`);
        assert.equal((await world.req(demotedSession.accessToken, 'POST', world.path(tail), ONE)).status, 401, `role E ${tail}`);
      }
      world.world.office.clock.advance(31 * 60_000);
      for (const tail of ['', '/stream']) {
        assert.equal((await world.req(live.accessToken, 'POST', world.path(tail), ONE)).status, 401, `expired ${tail}`);
      }
      assert.equal(world.fake.seen.length, seen);
    } finally {
      await world.close();
    }
  });
});

describe('the views: the failures of the service and the limits', () => {
  it('answers 502 PROVIDER_ERROR without detail when the service fails or refuses the token, and passes on a refusal it knows', async () => {
    const token = await main.world.as.tokenOf(main.world.group(0).sa);
    for (const reply of [
      { status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'SECRET internal detail' } } },
      { status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'SECRET refused' } } },
    ]) {
      main.fake.reply(reply);
      for (const tail of ['', '/stream']) {
        const answer = await main.req(token, 'POST', main.path(tail), ONE);
        assert.deepEqual(failure(answer), [502, 'PROVIDER_ERROR', undefined], tail);
        assert.equal(answer.text.includes('SECRET'), false);
      }
    }
    main.fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'Bad', details: [{ field: 'params.measure', issue: 'unknown' }] } } });
    assert.deepEqual(failure(await main.req(token, 'POST', main.path(), { ...ONE, params: { measure: 'nope' } })), [422, 'VALIDATION_ERROR', [{ field: 'params.measure', issue: 'unknown' }]]);
    main.fake.reply({});
  });

  it('ends the stream with an UNAUTHENTICATED line, and no result, when the session is revoked before the end', async () => {
    const group = main.world.group(0);
    const user = await addUser(main.ctx, main.world.office, { role: 'SA', groupId: group.groupId } as Document);
    const session = await main.world.office.session(user.name);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    main.fake.seen.length = 0;
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, { type: 'result', data: { ...RESULT, result: { secret: 'ROWS' } } }], gate } });
    const pending = open(main, session.accessToken, main.path('/stream'), ONE);
    const deadline = Date.now() + 5000;
    while (main.fake.seen.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(session.sessionId) }, { $set: { revokedAt: new Date(), revokeReason: 'test' } });
    const response = await pending;
    const reading = linesOf(response);
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    const lines = await reading;
    assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }, { type: 'error', error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } }]);
    assert.equal(JSON.stringify(lines).includes('ROWS'), false);
    main.fake.reply({});
  });

  it('holds a slot per stream in progress like the queries: with the slots of the user taken, a view (plain or streamed) answers the same 429 RATE_LIMITED with Retry-After as /query/stream, and the slots come back when the client leaves', async () => {
    const world = await startWorld({ RATE_LIMIT_STATS_PER_USER: '100000' });
    try {
      const group = world.world.group(0);
      const token = await world.world.as.tokenOf(group.sa);
      const queryStream = `/groups/${hex(group.groupId)}/stats/query/stream`;
      const gone = new AbortController();
      world.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 9 }], hangAfter: true } });
      // The slots of the user are taken by two views in progress (each has given its first line, so it holds its slot).
      const holding = await Promise.all([open(world, token, world.path('/stream'), ONE, gone.signal), open(world, token, world.path('/stream'), TWO, gone.signal)]);
      const readers = holding.map((response) => response.body!.getReader());
      for (const reader of readers) {
        assert.equal((await reader.read()).done, false);
      }
      const reached = world.fake.seen.length;
      const asked = async (path: string, body: unknown): Promise<[number, string | undefined, string | null]> => {
        const refused = await world.req(token, 'POST', path, body);
        return [refused.status, refused.body?.error?.code, refused.headers.get('retry-after')];
      };
      const expected: [number, string, string] = [429, 'RATE_LIMITED', '1'];
      assert.deepEqual(await asked(queryStream, { from: '2026-11-01', to: '2026-11-30', queries: [] }), expected, 'the query stream, as it is today');
      assert.deepEqual(await asked(world.path('/stream'), ONE), expected);
      assert.deepEqual(await asked(world.path(), ONE), expected);
      assert.equal(world.fake.seen.length, reached, 'a refusal never reaches the service');
      gone.abort();
      await Promise.all(readers.map((reader) => reader.read().then(() => 'read', () => 'aborted')));
      const deadline = Date.now() + 5000;
      while (world.fake.aborted() < 2 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      // The slots are free again.
      world.fake.reply({ stream: { lines: [{ type: 'result', data: RESULT }] } });
      assert.equal((await linesOf(await open(world, token, world.path('/stream'), ONE))).at(-1).type, 'result');
    } finally {
      await world.close();
    }
  });

  it('is limited per user like the queries: the second request of a minute is 429 before its body is read, on both routes', async () => {
    const limited = await startWorld({ RATE_LIMIT_STATS_PER_USER: '2' });
    try {
      const token = await limited.world.as.tokenOf(limited.world.group(0).sa);
      assert.equal((await limited.req(token, 'POST', limited.path(), ONE)).status, 200);
      assert.equal((await limited.req(token, 'POST', limited.path('/stream'), ONE)).status, 200);
      // The body is not even JSON: the refusal comes before it is read.
      for (const tail of ['', '/stream']) {
        const over = await limited.raw(token, limited.path(tail), '{not json');
        assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED'], tail);
        assert.ok(over.headers.get('retry-after') !== null);
      }
      assert.equal(limited.fake.seen.length, 2);
    } finally {
      await limited.close();
    }
  });

  it('is 503 STATS_UNAVAILABLE without the service, after the permission and the group are checked', async () => {
    const ctx = await openTestDatabases();
    const world = await startStoreWorld(ctx, { env: {} });
    try {
      const group = world.group(0);
      const path = (index: number) => `/groups/${hex(world.group(index).groupId)}/stats/views`;
      assert.deepEqual(world.as.failure(await world.as.call(group.sa, 'POST', path(0), ONE)), { status: 503, code: 'STATS_UNAVAILABLE', details: undefined });
      assert.equal((await world.as.call(group.sa, 'POST', path(1), ONE)).status, 404);
    } finally {
      await world.office.close();
      await ctx.cleanup();
    }
  });
});
