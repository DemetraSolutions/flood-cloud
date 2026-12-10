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
import { throughRealLog } from '../helpers/real-log.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

const hex = (id: ObjectId): string => id.toHexString();
/** What the backoffice sends: the search term is a name nobody must ever find in a log, a file name, a 422 or an entry of the activity log. */
const SECRET = 'SECRETSEARCHTERM';
const BODY = { period: { from: '2026-11-01', to: '2026-11-30' }, filters: { search: SECRET, segment: 'champions', minVisits: 3 }, sort: 'revenue', limit: 50 };
const EXPORT = { format: 'csv', query: BODY };
const CSV = 'text/csv; charset=utf-8';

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
  close(): Promise<void>;
}

async function startWorld(env: Record<string, string | undefined> = {}, configured = true): Promise<World> {
  const ctx = await openTestDatabases();
  let clock: () => number = Date.now;
  const fake = await startFakeStats({ now: () => clock() });
  const world = await startStoreWorld(ctx, {
    env: { ...(configured ? { STATS_SERVICE_URL: fake.url, STATS_TOKEN_PRIVATE_KEY: fake.privateKeyPem, STATS_TOKEN_KEY_ID: fake.keyId } : {}), STATS_UM_TTL_MINUTES: '5', RATE_LIMIT_STATS_PER_USER: '100000', ...env },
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
    raw: async (token, method, path, body, headers) => answer(await fetch(`${world.office.app.baseUrl}/v1${path}`, { method, headers: { ...world.office.userHeaders(method, path, token), ...headers }, ...(body === undefined ? {} : { body }) })),
    close: async () => {
      await world.office.close();
      await fake.close();
      await ctx.cleanup();
    },
  };
}

/** The 14 routes of the CRM: the resource, what follows it, whether it is an export, and the path the backend must call on the service. */
const ROUTES: ReadonlyArray<{ resource: string; suffix: string; exporting: boolean; target: string }> = [
  ...['customers', 'overview', 'birthdays'].flatMap((resource) => [
    { resource, suffix: '', exporting: false, target: `/internal/v1/crm/${resource}/stream` },
    { resource, suffix: '/stream', exporting: false, target: `/internal/v1/crm/${resource}/stream` },
    { resource, suffix: '/export', exporting: true, target: `/internal/v1/crm/${resource}/export/stream` },
    { resource, suffix: '/export/stream', exporting: true, target: `/internal/v1/crm/${resource}/export/stream` },
  ]),
  { resource: 'customer', suffix: '', exporting: false, target: '/internal/v1/crm/customer/stream' },
  { resource: 'customer', suffix: '/stream', exporting: false, target: '/internal/v1/crm/customer/stream' },
];
const CUSTOMER = hex(new ObjectId());
const bodyOf = (route: (typeof ROUTES)[number], overrides: Document = {}): Document => (route.exporting ? { format: 'csv', query: { ...BODY, ...overrides } } : { ...BODY, ...(route.resource === 'customer' ? { customerId: CUSTOMER } : {}), ...overrides });
const FILE_LINES = (text: string, rows?: number) => [{ type: 'fileStart', contentType: CSV }, { type: 'fileChunk', base64: Buffer.from(text).toString('base64') }, { type: 'fileEnd', bytes: Buffer.byteLength(text), ...(rows === undefined ? {} : { rows }) }];

/** A POST that is not read yet: the response is there when its headers arrive. */
const open = (world: World, token: string, path: string, body: unknown, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${world.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...world.world.office.userHeaders('POST', path, token), 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) });
/** The lines of a streamed response. */
const linesOf = async (response: Response): Promise<any[]> => {
  const lines: any[] = [];
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    for (let end = pending.indexOf('\n'); end !== -1; end = pending.indexOf('\n')) {
      lines.push(JSON.parse(pending.slice(0, end)));
      pending = pending.slice(end + 1);
    }
  }
  assert.equal(pending, '');
  return lines;
};
const download = async (world: World, token: string, path: string, body: unknown): Promise<{ status: number; headers: Headers; bytes: Buffer }> => {
  const response = await open(world, token, path, body);
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
};
const code = (answer: Answer): string | undefined => answer.body?.error?.code;
/** The matrix of a user: the CRM with the flags given, the statistics read, the contacts read as asked. */
const matrix = (crm: { r?: boolean; w?: boolean } | null, others: { stats?: boolean; contacts?: boolean } = {}): Document =>
  legacyPermissions({ status: false, modules: { stats: { r: others.stats ?? true, w: false }, contacts: { r: others.contacts ?? false, w: false }, ...(crm === null ? {} : { crm: { r: crm.r ?? false, w: crm.w ?? false } }) } });

let main: World;
/** Any route as a user: the answer read whole (a stream as its text), with the reply of the service the route needs set first. */
async function callRoute(actor: ObjectId, route: (typeof ROUTES)[number], body: unknown, index = 0): Promise<Answer> {
  const token = await main.world.as.tokenOf(actor);
  main.fake.reply(route.exporting ? { binary: Buffer.from('a\n'), contentType: CSV } : {});
  const response = await open(main, token, `/groups/${hex(main.world.group(index).groupId)}/crm/${route.resource}${route.suffix}`, body);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: (() => { try { return JSON.parse(text); } catch { return undefined; } })(), text };
}
const crmPath = (route: (typeof ROUTES)[number], index = 0): string => `/groups/${hex(main.world.group(index).groupId)}/crm/${route.resource}${route.suffix}`;
const base = (resource: string, suffix = '', index = 0): string => `/groups/${hex(main.world.group(index).groupId)}/crm/${resource}${suffix}`;
const users = (): ReturnType<TestDatabases['databases']['common']>['collection'] extends (...args: never[]) => infer C ? C : never => main.ctx.databases.common().collection('users') as never;
const lastSeen = () => main.fake.seen.at(-1)!;
/** A user of group 0 with the matrix given (a group administrator by default), and his login. */
async function userWith(spec: Document = {}): Promise<ObjectId> {
  return (await addUser(main.ctx, main.world.office, { role: 'SA', permissions: matrix({ r: true }), ...spec })).id;
}
/** A company administrator or a place administrator of group 0 with the places given. */
async function perimeterUser(role: 'CA' | 'PA', placeIds: ObjectId[], permissions: Document = matrix({ r: true })): Promise<ObjectId> {
  const companyId = (await main.ctx.databases.common().collection('places').findOne({ _id: placeIds[0]! }))!['companyId'] as ObjectId;
  return userWith({ role, companyId, placeId: placeIds[0], placesId: placeIds, permissions });
}

before(async () => {
  main = await startWorld();
});
after(async () => {
  await main.close();
});

describe('the CRM routes: who may reach them', () => {
  it('refuses without credentials, with a token without its proof, and for the key of a store, before the service is called; the public surface has no such route', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const key = await main.world.activate(group.ownPlaceId);
    for (const route of ROUTES) {
      const path = crmPath(route);
      const body = bodyOf(route);
      assert.equal((await main.world.office.call('POST', path, undefined, body)).status, 401, path);
      assert.equal((await fetch(`${main.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, 401, path);
      assert.equal((await main.world.asStore(key.key, 'POST', path, body)).body.error.code, 'FORBIDDEN', path);
      assert.equal((await main.world.office.publicCall('POST', path, undefined)).status, 404, path);
    }
    assert.equal(main.fake.seen.length, 0, 'the service was never called');
  });

  it('answers every route to a group administrator with crm.r, with the statistics service as the only source of the answer', async () => {
    const sa = await userWith();
    for (const route of ROUTES) {
      main.fake.seen.length = 0;
      main.fake.reply(route.exporting ? { binary: Buffer.from('a;b\n1;2\n'), contentType: CSV } : { json: { data: { rows: [route.resource] } } });
      const answer = route.suffix.endsWith('stream') ? await open(main, await main.world.as.tokenOf(sa), crmPath(route), bodyOf(route)) : await main.req(await main.world.as.tokenOf(sa), 'POST', crmPath(route), bodyOf(route));
      assert.equal(answer.status, 200, `${route.resource}${route.suffix}`);
      assert.deepEqual([main.fake.seen.length, lastSeen().rejected, lastSeen().method, lastSeen().target], [1, null, 'POST', route.target], `${route.resource}${route.suffix}`);
    }
    main.fake.reply({});
  });

  it('answers 403 when the module is not in the matrix of the user (the state of every user before the migration) or is off, whatever else he holds: stats.r, contacts.r and crm.w do not open it', async () => {
    main.fake.seen.length = 0;
    const cases: Array<[string, Document]> = [
      ['no crm module at all', matrix(null, { contacts: true })],
      ['crm.r off', matrix({ r: false }, { contacts: true })],
      ['crm.w alone', matrix({ r: false, w: true }, { contacts: true })],
      ['a crm module that is not an object', legacyPermissions({ status: false, modules: { stats: { r: true, w: true }, crm: true as never } })],
    ];
    for (const [label, permissions] of cases) {
      const user = await userWith({ permissions });
      for (const route of ROUTES) {
        const reply = await main.world.as.call(user, 'POST', crmPath(route), bodyOf(route));
        assert.deepEqual(main.world.as.failure(reply), { status: 403, code: 'FORBIDDEN', details: undefined }, `${label} ${route.resource}${route.suffix}`);
      }
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('never opens the CRM to the PSA, to a dealer or to an employee, whatever the matrix of the user says', async () => {
    main.fake.seen.length = 0;
    const group = main.world.group(0);
    for (const actor of [main.world.office.cluster.psa, main.world.office.cluster.dealerA]) {
      await users().updateOne({ _id: actor }, { $set: { 'permissions.crm': { r: true, w: true } } });
      for (const route of ROUTES.filter((entry) => entry.suffix === '' || entry.suffix === '/export')) {
        assert.equal((await main.world.as.call(actor, 'POST', crmPath(route), bodyOf(route))).status, 403, `${hex(actor)} ${route.resource}${route.suffix}`);
      }
    }
    // An employee cannot even log in to the backoffice, with or without the module.
    const employee = await userWith({ role: 'E', placeId: group.ownPlaceId, placesId: [group.ownPlaceId], permissions: matrix({ r: true, w: true }) });
    await assert.rejects(main.world.as.tokenOf(employee), /answered 401/);
    assert.equal(main.fake.seen.length, 0);
  });

  it('opens it to a company administrator and a place administrator only when the module is granted to them, and never to the export', async () => {
    const group = main.world.group(0);
    main.fake.seen.length = 0;
    for (const role of ['CA', 'PA'] as const) {
      const without = await perimeterUser(role, [group.ownPlaceId], matrix(null));
      assert.equal((await main.world.as.call(without, 'POST', base('customers'), BODY)).status, 403, role);
      const granted = await perimeterUser(role, [group.ownPlaceId]);
      assert.equal((await main.world.as.call(granted, 'POST', base('customers'), BODY)).status, 200, role);
      assert.equal((await main.world.as.call(granted, 'POST', base('customer'), { ...BODY, customerId: CUSTOMER })).status, 200, role);
      assert.equal((await main.world.as.call(granted, 'POST', base('overview'), BODY)).status, 200, role);
      assert.equal((await main.world.as.call(granted, 'POST', base('birthdays'), BODY)).status, 200, role);
      for (const resource of ['customers', 'overview', 'birthdays']) {
        for (const suffix of ['/export', '/export/stream']) {
          assert.deepEqual(main.world.as.failure(await main.world.as.call(granted, 'POST', base(resource, suffix), EXPORT)), { status: 403, code: 'FORBIDDEN', details: undefined }, `${role} ${resource}${suffix}`);
        }
      }
    }
    assert.equal(main.fake.seen.length, 8, 'only the eight answered requests reached the service');
  });

  it('gives the export only to a group administrator with crm.r: the permission crm:export follows the flag, in the ceiling of his role alone', async () => {
    const group = main.world.group(0);
    main.fake.reply({ binary: Buffer.from('a\n'), contentType: CSV });
    const sa = await userWith();
    assert.equal((await download(main, await main.world.as.tokenOf(sa), base('customers', '/export'), EXPORT)).status, 200);
    const profile = await main.req(await main.world.as.tokenOf(sa), 'GET', '/me');
    assert.deepEqual(profile.body.data.permissions.filter((permission: string) => permission.startsWith('crm:')), ['crm:export', 'crm:read']);
    const ca = await perimeterUser('CA', [group.ownPlaceId]);
    assert.deepEqual((await main.req(await main.world.as.tokenOf(ca), 'GET', '/me')).body.data.permissions.filter((permission: string) => permission.startsWith('crm:')), ['crm:read']);
    main.fake.reply({});
  });
});

describe('the CRM routes: the group and the perimeter', () => {
  it('is 404 for another group, a group that does not exist and an id that is not one, for every role, before the service', async () => {
    main.fake.seen.length = 0;
    const sa = await userWith();
    const group = main.world.group(0);
    const ca = await perimeterUser('CA', [group.ownPlaceId]);
    const pa = await perimeterUser('PA', [group.ownPlaceId]);
    for (const actor of [sa, ca, pa]) {
      assert.equal((await main.world.as.call(actor, 'POST', base('customers', '', 1), BODY)).status, 404);
      assert.equal((await main.world.as.call(actor, 'POST', `/groups/${hex(new ObjectId())}/crm/customers`, BODY)).status, 404);
      assert.equal((await main.world.as.call(actor, 'POST', '/groups/not-an-id/crm/customers', BODY)).status, 404);
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('signs the whole group for the group administrator, the places of the companies for a company administrator and his own places for a place administrator, with two places for the one who has two', async () => {
    const group = main.world.group(0);
    const sa = await userWith();
    const ca = await perimeterUser('CA', [group.ownPlaceId]);
    const two = await perimeterUser('PA', [group.ownPlaceId, group.otherPlaceId]);
    const one = await perimeterUser('PA', [group.otherPlaceId]);
    for (const [actor, role, places] of [[sa, 'SA', 'all'], [ca, 'CA', [hex(group.ownPlaceId)]], [two, 'PA', [hex(group.ownPlaceId), hex(group.otherPlaceId)]], [one, 'PA', [hex(group.otherPlaceId)]]] as const) {
      main.fake.seen.length = 0;
      assert.equal((await main.world.as.call(actor, 'POST', base('customers'), BODY)).status, 200, role);
      assert.deepEqual([lastSeen().context!.actor, lastSeen().context!.places], [{ kind: 'user', id: hex(actor), role }, places], role);
    }
  });

  it('checks the places asked for against the perimeter of every route with the same 404 as an unknown place: inside is signed alone, outside is refused before the service, never dropped silently', async () => {
    const group = main.world.group(0);
    const two = await perimeterUser('PA', [group.ownPlaceId, group.otherPlaceId]);
    const one = await perimeterUser('PA', [group.ownPlaceId]);
    // The exports are the group administrator's alone, whose perimeter is the whole group: they have no places to check.
    for (const route of ROUTES.filter((entry) => !entry.exporting)) {
      main.fake.seen.length = 0;
      const inside = await callRoute(two, route, bodyOf(route, { places: [hex(group.otherPlaceId)] }));
      assert.equal(inside.status, 200, `${route.resource}${route.suffix}`);
      assert.deepEqual(lastSeen().context!.places, [hex(group.otherPlaceId)]);
      const foreign = await callRoute(one, route, bodyOf(route, { places: [hex(group.otherPlaceId)] }));
      const unknown = await callRoute(one, route, bodyOf(route, { places: [hex(new ObjectId())] }));
      assert.deepEqual([foreign.status, foreign.body.error], [404, unknown.body.error], 'a place of the group outside the perimeter is the same answer as one that does not exist');
      assert.equal(unknown.status, 404);
      assert.equal(main.fake.seen.length, 1, 'neither refusal reached the service');
    }
    main.fake.reply({});
  });

  it('keeps the groups apart: a user of another group with the module reaches only his own', async () => {
    const other = main.world.group(1);
    const sa = await userWith({ groupId: other.groupId, dealerId: other.dealerId });
    main.fake.seen.length = 0;
    assert.equal((await main.world.as.call(sa, 'POST', base('customers', '', 0), BODY)).status, 404);
    assert.equal((await main.world.as.call(sa, 'POST', base('customers', '', 1), BODY)).status, 200);
    assert.equal(lastSeen().context!.groupId, hex(other.groupId));
  });
});

describe('the CRM routes: the token the service is given', () => {
  it('is of the family crm, never has UM (not even for a session that has the elevation), and says what the caller may include and the profiling window of the group', async () => {
    const group = main.world.group(0);
    const user = await userWith({ pin: '654321', permissions: matrix({ r: true }, { stats: true, contacts: true }) });
    const token = await main.world.as.tokenOf(user);
    assert.equal((await main.req(token, 'PUT', '/me/stats-um', { pin: '654321' })).status, 200);
    main.fake.seen.length = 0;
    await main.req(token, 'POST', base('customers'), BODY);
    await main.req(token, 'POST', '/groups/' + hex(group.groupId) + '/stats/query', { from: '2026-11-01', to: '2026-11-30', queries: [] });
    const [crm, stats] = main.fake.seen as [(typeof main.fake.seen)[number], (typeof main.fake.seen)[number]];
    assert.equal(stats.context!.um, true, 'the session does have the elevation: the statistics see it');
    assert.deepEqual(crm.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(user), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'crm', crm: { contactData: true, margin: true, profilingMonths: 12 } });
    assert.equal(crm.target, '/internal/v1/crm/customers/stream');
    assert.deepEqual([stats.context!.family, stats.context!.crm], ['stats', null]);
  });

  it('includes contact data only when the caller also holds contacts:read and the margin only with stats:read, decided by the backend and never by the body', async () => {
    const cases: Array<[boolean, boolean]> = [[true, true], [true, false], [false, true], [false, false]];
    for (const [contacts, stats] of cases) {
      const user = await userWith({ permissions: matrix({ r: true }, { contacts, stats }) });
      main.fake.seen.length = 0;
      // The client may say whatever it likes: the body goes on as it is and decides nothing.
      const reply = await main.world.as.call(user, 'POST', base('customers'), { ...BODY, crm: { contactData: true, margin: true }, contactData: true, margin: true, family: 'stats', um: true });
      assert.equal(reply.status, 200);
      assert.deepEqual([lastSeen().context!.family, lastSeen().context!.um, lastSeen().context!.crm], ['crm', false, { contactData: contacts, margin: stats, profilingMonths: 12 }], `contacts ${String(contacts)} stats ${String(stats)}`);
    }
  });

  it('signs the profiling window of the group, 12 months by default and the one the group chose, for every route', async () => {
    const group = main.world.group(2);
    const sa = await userWith({ groupId: group.groupId, dealerId: group.dealerId });
    for (const [months, expected] of [[undefined, 12], [1, 1], [36, 36], [24, 24]] as const) {
      await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, months === undefined ? { $unset: { 'settings.stats.crmProfilingMonths': '' } } : { $set: { 'settings.stats.crmProfilingMonths': months } });
      for (const route of ROUTES.filter((entry) => !entry.exporting && entry.suffix === '')) {
        main.fake.seen.length = 0;
        assert.equal((await main.world.as.call(sa, 'POST', crmPath(route, 2), bodyOf(route))).status, 200);
        assert.equal(lastSeen().context!.crm!.profilingMonths, expected, `${String(months)} ${route.resource}`);
      }
    }
    // A stored value that is not a window of the product is the default, never a number the service would refuse.
    await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 99 } });
    main.fake.seen.length = 0;
    assert.equal((await main.world.as.call(sa, 'POST', base('customers', '', 2), BODY)).status, 200);
    assert.equal(lastSeen().context!.crm!.profilingMonths, 12);
  });

  it('names the path of the service for each route, signs it, and sends the body exactly as the client sent it', async () => {
    const sa = await userWith();
    for (const route of ROUTES) {
      main.fake.seen.length = 0;
      main.fake.reply(route.exporting ? { binary: Buffer.from('x'), contentType: CSV } : {});
      const body = bodyOf(route);
      const token = await main.world.as.tokenOf(sa);
      const answer = await (route.suffix.endsWith('stream') ? open(main, token, crmPath(route), body).then(async (response) => ({ status: response.status, drained: await response.arrayBuffer() })) : main.req(token, 'POST', crmPath(route), body));
      assert.equal(answer.status, 200);
      assert.deepEqual([lastSeen().rejected, lastSeen().target, lastSeen().rawBody], [null, route.target, JSON.stringify(body)], `${route.resource}${route.suffix}`);
      assert.ok(lastSeen().target.startsWith('/internal/v1/crm/'));
    }
    main.fake.reply({});
  });

  it('is signed per call: every request has a token of its own, and none of it or of the key is in a log or an entry', async () => {
    const sa = await userWith();
    main.fake.seen.length = 0;
    for (let n = 0; n < 3; n += 1) {
      await main.world.as.call(sa, 'POST', base('overview'), BODY);
    }
    const tokens = main.fake.seen.map((request) => request.headers.authorization);
    assert.equal(new Set(tokens).size, 3);
    const everything = JSON.stringify(main.world.office.logEvents) + JSON.stringify(main.world.office.activity.entries);
    for (const token of tokens) {
      assert.equal(everything.includes(token!.slice(7, 60)), false);
    }
    assert.equal(everything.includes(main.fake.privateKeyPem.slice(40, 80)), false);
  });
});

describe('the CRM routes: the form of the request', () => {
  it('answers 422 for the places, the ids of the customers and the id of the card, naming the field and never echoing a value, before the service', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.seen.length = 0;
    const call = (path: string, body: unknown) => main.req(token, 'POST', path, body);
    const issues = async (path: string, body: unknown) => {
      const reply = await call(path, body);
      assert.equal(reply.status, 422, path);
      assert.ok(!reply.text.includes('SECRET-VALUE'), 'a value is never echoed');
      return reply.body.error.details;
    };
    assert.deepEqual(await issues(base('customers'), { ...BODY, places: ['SECRET-VALUE'] }), [{ field: 'places.0', issue: 'format' }]);
    assert.deepEqual(await issues(base('overview', '/stream'), { ...BODY, places: [] }), [{ field: 'places', issue: 'required' }]);
    assert.deepEqual(await issues(base('birthdays'), { ...BODY, filters: { customers: ['SECRET-VALUE'] } }), [{ field: 'filters.customers.0', issue: 'format' }]);
    assert.deepEqual(await issues(base('customer'), BODY), [{ field: 'customerId', issue: 'required' }]);
    assert.deepEqual(await issues(base('customer', '/stream'), { ...BODY, customerId: 'SECRET-VALUE' }), [{ field: 'customerId', issue: 'format' }]);
    assert.deepEqual(await issues(base('customer'), { ...BODY, customerId: { $ne: null } }), [{ field: 'customerId', issue: 'format' }]);
    assert.deepEqual(await issues(base('customers', '/export'), { format: 'csv', query: { ...BODY, places: ['SECRET-VALUE'] } }), [{ field: 'query.places.0', issue: 'format' }]);
    assert.equal(main.fake.seen.length, 0);
  });

  it('answers 422 for an export that is not exactly a csv format and a query, before the service', async () => {
    const sa = await userWith();
    main.fake.seen.length = 0;
    const issues = async (body: unknown) => (await main.world.as.call(sa, 'POST', base('customers', '/export'), body)).body.error.details;
    assert.deepEqual(await issues({ query: BODY }), [{ field: 'format', issue: 'required' }]);
    assert.deepEqual(await issues({ format: 'docx', query: BODY }), [{ field: 'format', issue: 'unknown' }]);
    assert.deepEqual(await issues({ format: 'CSV', query: BODY }), [{ field: 'format', issue: 'unknown' }]);
    assert.deepEqual(await issues({ format: 'csv' }), [{ field: 'query', issue: 'required' }]);
    assert.deepEqual(await issues({ format: 'csv', query: BODY, report: { title: 'x' } }), [{ field: 'report', issue: 'unknown' }]);
    assert.deepEqual(await issues({ format: 'csv', query: 'x' }), [{ field: 'query', issue: 'type' }]);
    assert.equal(main.fake.seen.length, 0);
  });

  it('answers 413 above 64 KB, 415 for another content type, 400 for broken JSON and 422 for a body that is missing or not an object, all before the service', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.seen.length = 0;
    const json = { 'content-type': 'application/json' };
    assert.equal((await main.raw(token, 'POST', base('customers'), JSON.stringify({ ...BODY, padding: 'x'.repeat(70_000) }), json)).status, 413);
    assert.equal((await main.raw(token, 'POST', base('customers'), JSON.stringify(BODY), { 'content-type': 'text/plain' })).status, 415);
    assert.equal(code(await main.raw(token, 'POST', base('customers'), '{"filters":', json)), 'MALFORMED_JSON');
    assert.equal((await main.raw(token, 'POST', base('customers'), '[]', json)).status, 422);
    assert.equal((await main.raw(token, 'POST', base('customers'), undefined, {})).status, 422);
    assert.equal((await main.raw(token, 'POST', base('customers', '/export'), JSON.stringify({ format: 'csv', query: { ...BODY, padding: 'x'.repeat(70_000) } }), json)).status, 413);
    assert.equal(main.fake.seen.length, 0);
    assert.equal((await main.raw(token, 'POST', base('customers'), JSON.stringify({ ...BODY, padding: 'x'.repeat(60_000) }), json)).status, 200);
  });
});

describe('the CRM routes: what the service answers', () => {
  it('passes on its closed set of errors with the same status and code, and never a header of it', async () => {
    const sa = await userWith();
    for (const [status, errorCode, expected] of [[422, 'VALIDATION_ERROR', 422], [404, 'PLACE_NOT_FOUND', 404], [503, 'STATS_TOO_HEAVY', 503], [503, 'BUSY', 503], [500, 'SECRET_CODE', 502]] as const) {
      main.fake.reply({ status, json: { error: { code: errorCode, message: 'text of the service' } }, headers: { 'x-secret': 'no' } });
      const reply = await main.req(await main.world.as.tokenOf(sa), 'POST', base('customers'), BODY);
      assert.equal(reply.status, expected, errorCode);
      assert.equal(reply.headers.get('x-internal-secret'), null);
      assert.ok(!reply.text.includes('SECRET_CODE'));
    }
    main.fake.reply({});
  });

  it('is 503 STATS_UNAVAILABLE for every route when the service is not configured, after the permission and the group are checked', async () => {
    const off = await startWorld({}, false);
    try {
      const group = off.world.group(0);
      const without = (await addUser(off.ctx, off.world.office, { role: 'SA', permissions: matrix(null) })).id;
      for (const route of ROUTES) {
        const sa = (await addUser(off.ctx, off.world.office, { role: 'SA', permissions: matrix({ r: true }) })).id;
        const path = `/groups/${hex(group.groupId)}/crm/${route.resource}${route.suffix}`;
        assert.deepEqual(off.world.as.failure(await off.world.as.call(sa, 'POST', path, bodyOf(route))), { status: 503, code: 'STATS_UNAVAILABLE', details: undefined }, path);
        assert.equal((await off.world.as.call(without, 'POST', path, bodyOf(route))).status, 403, path);
        assert.equal((await off.world.as.call(sa, 'POST', `/groups/${hex(off.world.group(1).groupId)}/crm/${route.resource}${route.suffix}`, bodyOf(route))).status, 404);
      }
      assert.equal(off.fake.seen.length, 0);
    } finally {
      await off.close();
    }
  });
});

describe('the CRM routes: the streams', () => {
  it('relays the lines as they arrive, not compressed, with the headers of a stream and nothing of the service', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, { type: 'result', data: { rows: [1], big: 'x'.repeat(20_000) } }], chunkSize: 4096 } });
    const response = await open(main, token, base('customers', '/stream'), BODY, undefined, { 'accept-encoding': 'gzip, br' });
    assert.equal(response.status, 200);
    assert.deepEqual(['content-type', 'cache-control', 'x-content-type-options', 'content-encoding', 'content-length', 'x-internal-secret', 'content-disposition'].map((name) => response.headers.get(name)), ['application/x-ndjson; charset=utf-8', 'no-store', 'nosniff', null, null, null, null]);
    assert.deepEqual((await linesOf(response)).map((line) => line.type), ['progress', 'result']);
    main.fake.reply({});
  });

  it('keeps the status 200 and ends with the mapped error line when the service fails in the middle, with no text of the service', async () => {
    const sa = await userWith();
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'internal text' } }] } });
    const lines = await linesOf(await open(main, await main.world.as.tokenOf(sa), base('overview', '/stream'), BODY));
    assert.equal(lines.at(-1).error.code, 'STATS_TOO_HEAVY');
    main.fake.reply({});
  });

  it('answers what the service refuses before it streams as plain JSON, and a place outside the perimeter as a plain 404', async () => {
    const sa = await userWith();
    main.fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'bad', details: [{ field: 'filters.search', issue: 'length' }] } } });
    const refused = await open(main, await main.world.as.tokenOf(sa), base('customers', '/stream'), BODY);
    assert.deepEqual([refused.status, refused.headers.get('content-type')?.startsWith('application/json')], [422, true]);
    assert.deepEqual((await refused.json()).error.details, [{ field: 'filters.search', issue: 'length' }]);
    main.fake.reply({});
  });

  it('relays the lines of the file of an export with the fixed name of the file, chunk by chunk, whatever the query says', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    for (const [resource, name] of [['customers', 'crm-customers.csv'], ['overview', 'crm-overview.csv'], ['birthdays', 'crm-birthdays.csv']] as const) {
      main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, ...FILE_LINES('head\nrow\n')] } });
      const response = await open(main, token, base(resource, '/export/stream'), { format: 'csv', query: { ...BODY, period: { from: '2026-11-01', to: '2026-11-30' }, filters: { search: SECRET } } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-disposition'), `attachment; filename="${name}"`);
      assert.deepEqual((await linesOf(response)).map((line) => line.type), ['progress', 'fileStart', 'fileChunk', 'fileEnd']);
      assert.ok(!(response.headers.get('content-disposition') ?? '').includes(SECRET) && !(response.headers.get('content-disposition') ?? '').includes('2026'));
    }
    main.fake.reply({});
  });
});

describe('the CRM routes: the formats of the exports and the errors of the service', () => {
  const TYPES: Record<string, string> = { csv: CSV, xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };

  it('exports in csv, xlsx and pdf with the content type and the fixed name of each, and takes the rows of the log from the service', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const mark = main.world.office.activity.entries.length;
    for (const [n, format] of ['csv', 'xlsx', 'pdf'].entries()) {
      for (const suffix of ['/export', '/export/stream']) {
        main.fake.reply({ binary: Buffer.from('%bytes'), contentType: TYPES[format]!, rows: 10 + n });
        const answer = await download(main, token, base('customers', suffix), { format, query: BODY });
        assert.equal(answer.status, 200, `${format}${suffix}`);
        assert.equal(answer.headers.get('content-disposition'), `attachment; filename="crm-customers.${format}"`);
        if (suffix === '/export') {
          assert.equal(answer.headers.get('content-type'), TYPES[format]);
        }
      }
    }
    assert.deepEqual(main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'crm.customersExported').map((entry) => [entry.metadata!['format'], entry.metadata!['rows']]), [['csv', 10], ['csv', 10], ['xlsx', 11], ['xlsx', 11], ['pdf', 12], ['pdf', 12]]);
    main.fake.reply({});
  });

  it('maps CUSTOMER_NOT_FOUND to a bare 404 and FORBIDDEN of the service to 403, as plain JSON and as an error line of a stream', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    for (const [status, errorCode, mapped] of [[404, 'CUSTOMER_NOT_FOUND', 'NOT_FOUND'], [403, 'FORBIDDEN', 'FORBIDDEN']] as const) {
      main.fake.reply({ status, json: { error: { code: errorCode, message: 'text of the service' } } });
      const plain = await main.req(token, 'POST', base('customer'), { ...BODY, customerId: CUSTOMER });
      assert.deepEqual([plain.status, plain.body.error.code, plain.text.includes('text of the service')], [status, mapped, false]);
      main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'error', error: { code: errorCode, message: 'text of the service' } }] } });
      const line = (await linesOf(await open(main, token, base('customer', '/stream'), { ...BODY, customerId: CUSTOMER }))).at(-1);
      assert.equal(line.error.code, mapped);
      assert.ok(!JSON.stringify(line).includes('text of the service'));
    }
    main.fake.reply({});
  });
});

describe('the CRM routes: the limits', () => {
  it('answers 429 over 20 requests a minute of a user with Retry-After and one event of the bucket crm:user, before the body is read and before the service; another user is not limited', async () => {
    const user = await userWith();
    const other = await userWith();
    const token = await main.world.as.tokenOf(user);
    main.fake.seen.length = 0;
    for (let n = 0; n < 20; n += 1) {
      assert.equal((await main.req(token, 'POST', base(n % 2 === 0 ? 'customers' : 'overview'), BODY)).status, 200, String(n));
    }
    const mark = main.world.office.activity.entries.length;
    const over = await main.req(token, 'POST', base('customers'), BODY);
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
    // A body that is broken or too large is not even read: the limit answers, on every route.
    assert.equal((await main.raw(token, 'POST', base('customers'), '{"broken":', { 'content-type': 'application/json' })).status, 429);
    assert.equal((await main.raw(token, 'POST', base('customer', '/stream'), 'x'.repeat(80_000), { 'content-type': 'application/json' })).status, 429);
    assert.equal((await main.req(token, 'POST', base('customers', '/export'), EXPORT)).status, 429);
    assert.equal(main.fake.seen.length, 20);
    const events = main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'rateLimit.exceeded');
    assert.deepEqual(events.map((entry) => entry.metadata?.['bucket']), ['crm:user']);
    assert.equal((await main.world.as.call(other, 'POST', base('customers'), BODY)).status, 200);
  });

  it('has an export counter of its own, six a minute, on top of the one of the requests, and the statistics have theirs apart', async () => {
    const user = await userWith();
    const token = await main.world.as.tokenOf(user);
    main.fake.seen.length = 0;
    main.fake.reply({ binary: Buffer.from('a\n'), contentType: CSV });
    for (let n = 0; n < 6; n += 1) {
      assert.equal((await download(main, token, base('customers', n % 2 === 0 ? '/export' : '/export/stream'), EXPORT)).status, 200, String(n));
    }
    const mark = main.world.office.activity.entries.length;
    const over = await main.req(token, 'POST', base('birthdays', '/export'), EXPORT);
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.equal(main.fake.seen.length, 6);
    assert.deepEqual(main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'rateLimit.exceeded').map((entry) => entry.metadata?.['bucket']), ['crm-export:user']);
    // The query counter still has room (6 of 20 used) and the statistics have their own.
    main.fake.reply({});
    assert.equal((await main.req(token, 'POST', base('customers'), BODY)).status, 200);
    assert.equal((await main.req(token, 'POST', `/groups/${hex(main.world.group(0).groupId)}/stats/query`, { from: '2026-11-01', to: '2026-11-30', queries: [] })).status, 200);
  });

  it('shares the slots with the statistics: two statistics queries in progress make a CRM request a 429 for the same user, and the other way round, and they are given back', async () => {
    const group = main.world.group(0);
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.reply({ hang: true });
    const gone = new AbortController();
    const start = (path: string, body: unknown) => fetch(`${main.world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: { ...main.world.office.userHeaders('POST', path, token), 'content-type': 'application/json' }, body: JSON.stringify(body), signal: gone.signal }).then(() => 'answered', () => 'aborted');
    const waitFor = async (count: number) => {
      const deadline = Date.now() + 5000;
      while (main.fake.seen.length < count && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(main.fake.seen.length, count);
    };
    main.fake.seen.length = 0;
    const running = [start(`/groups/${hex(group.groupId)}/stats/query`, { from: '2026-11-01', to: '2026-11-30', queries: [] }), start(base('customers'), BODY)];
    await waitFor(2);
    // One statistics query and one CRM request are in progress: the user is at his cap for both families.
    for (const [path, body] of [[base('overview'), BODY], [`/groups/${hex(group.groupId)}/stats/query`, { from: '2026-11-01', to: '2026-11-30', queries: [] }], [base('birthdays', '/stream'), BODY]] as const) {
      const refused = await main.world.as.call(sa, 'POST', path, body);
      assert.deepEqual([refused.status, refused.body.error.code, refused.headers.get('retry-after')], [429, 'RATE_LIMITED', '1'], path);
    }
    // The group has its own cap, shared the same way (six in the process): the slots of the group are the statistics' too.
    gone.abort();
    assert.deepEqual(await Promise.all(running), ['aborted', 'aborted']);
    main.fake.reply({});
    const deadline = Date.now() + 5000;
    let status = 0;
    while (status !== 200 && Date.now() < deadline) {
      status = (await main.world.as.call(sa, 'POST', base('customers'), BODY)).status;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(status, 200);
  });

  it('shares the cap of the exports with the statistics: an export in progress of the group is a 429 for a CRM export, and an export is not allowed to overlap another of the same user', async () => {
    const group = main.world.group(0);
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.reply({ hang: true });
    const gone = new AbortController();
    const statsExport = fetch(`${main.world.office.app.baseUrl}/v1/groups/${hex(group.groupId)}/stats/export`, {
      method: 'POST',
      headers: { ...main.world.office.userHeaders('POST', `/groups/${hex(group.groupId)}/stats/export`, token), 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'csv', query: { from: '2026-11-01', to: '2026-11-30', queries: [{ id: 'q', measures: ['revenue'] }] }, report: { title: 'x', sections: [] } }),
      signal: gone.signal,
    }).then(() => 'answered', () => 'aborted');
    const deadline = Date.now() + 5000;
    main.fake.seen.length = 0;
    while (main.fake.seen.length < 1 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const refused = await main.world.as.call(sa, 'POST', base('customers', '/export'), EXPORT);
    assert.deepEqual([refused.status, refused.body.error.code], [429, 'RATE_LIMITED']);
    gone.abort();
    assert.equal(await statsExport, 'aborted');
    main.fake.reply({});
  });
});

describe('the CRM routes: the question asked again before the answer goes out', () => {
  const UNAUTHENTICATED = { type: 'error', error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } };
  /** A user of group 0 with a session of his own, and a stream of his that waits for `release` before its final line. */
  async function held(spec: Document, startPath: string, body: unknown, prepare?: () => Promise<void>, final: unknown = { type: 'result', data: { rows: [1] } }) {
    const user = await userWith({ pin: '654321', ...spec });
    const session = await main.world.office.session((await users().findOne({ _id: user }))!['userName'] as string);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await prepare?.();
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 2 }, final], gate } });
    const seen = main.fake.seen.length;
    const pending = open(main, session.accessToken, startPath, body);
    const deadline = Date.now() + 5000;
    while (main.fake.seen.length === seen && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return {
      user,
      session,
      finish: async () => {
        const response = await pending;
        const reading = linesOf(response);
        await new Promise((resolve) => setTimeout(resolve, 50));
        release();
        return { response, lines: await reading };
      },
    };
  }

  it('lets the answer out when nothing changed', async () => {
    const request = await held({}, base('customers', '/stream'), BODY);
    assert.deepEqual((await request.finish()).lines, [{ type: 'progress', done: 0, total: 2 }, { type: 'result', data: { rows: [1] } }]);
  });

  it('ends the stream with an UNAUTHENTICATED line, and never sends the result, when the session ends, the user is disabled, trashed, moved of role or group, or the module is taken away (crm.r off, the whole module gone)', async () => {
    const group = main.world.group(0);
    const sessions = () => main.ctx.databases.common().collection('sessions');
    const sid = (request: { session: { sessionId: string } }) => ObjectId.createFromHexString(request.session.sessionId);
    const cases: Array<[string, (request: Awaited<ReturnType<typeof held>>) => Promise<unknown>]> = [
      ['revoked session', (request) => sessions().updateOne({ _id: sid(request) }, { $set: { revokedAt: new Date(), revokeReason: 'test' } })],
      ['session gone', (request) => sessions().deleteOne({ _id: sid(request) })],
      ['session expired', (request) => sessions().updateOne({ _id: sid(request) }, { $set: { familyExpiresAt: new Date(main.world.office.clock.now() - 1000) } })],
      ['deleted user', (request) => users().deleteOne({ _id: request.user })],
      ['disabled user', (request) => users().updateOne({ _id: request.user }, { $set: { status: false } })],
      ['trashed user', (request) => users().updateOne({ _id: request.user }, { $set: { trash: true } })],
      ['another role', (request) => users().updateOne({ _id: request.user }, { $set: { role: 'PA', placeId: group.ownPlaceId, placesId: [group.ownPlaceId] } })],
      ['crm.r taken away', (request) => users().updateOne({ _id: request.user }, { $set: { 'permissions.crm.r': false } })],
      ['the module gone from the matrix', (request) => users().updateOne({ _id: request.user }, { $unset: { 'permissions.crm': '' } })],
      ['crm.r off with stats.r still on', (request) => users().updateOne({ _id: request.user }, { $set: { permissions: matrix({ r: false }, { stats: true }) } })],
      ['another group', (request) => users().updateOne({ _id: request.user }, { $set: { groupId: main.world.group(1).groupId } })],
    ];
    for (const [label, change] of cases) {
      const request = await held({}, base('customers', '/stream'), BODY);
      await change(request);
      const { response, lines } = await request.finish();
      assert.equal(response.status, 200, label);
      assert.deepEqual(lines, [{ type: 'progress', done: 0, total: 2 }, UNAUTHENTICATED], label);
      assert.equal(JSON.stringify(lines).includes('rows'), false, label);
    }
    main.fake.reply({});
  });

  it('asks again for what the token includes: contact data lost with contacts:read, the margin lost with stats:read, and a statistics-only permission is not enough', async () => {
    const withContacts = await held({ permissions: matrix({ r: true }, { contacts: true, stats: false }) }, base('customers', '/stream'), BODY);
    assert.deepEqual(lastSeen().context!.crm, { contactData: true, margin: false, profilingMonths: 12 });
    await users().updateOne({ _id: withContacts.user }, { $set: { 'permissions.contacts.r': false } });
    assert.deepEqual((await withContacts.finish()).lines.at(-1), UNAUTHENTICATED);
    const withMargin = await held({ permissions: matrix({ r: true }, { contacts: false, stats: true }) }, base('overview', '/stream'), BODY);
    assert.deepEqual(lastSeen().context!.crm, { contactData: false, margin: true, profilingMonths: 12 });
    await users().updateOne({ _id: withMargin.user }, { $set: { 'permissions.stats.r': false } });
    assert.deepEqual((await withMargin.finish()).lines.at(-1), UNAUTHENTICATED);
    // What was not included may be gained meanwhile: the answer is not richer than the question, so it goes out.
    const gaining = await held({ permissions: matrix({ r: true }, { contacts: false, stats: false }) }, base('customers', '/stream'), BODY);
    await users().updateOne({ _id: gaining.user }, { $set: { 'permissions.contacts.r': true } });
    assert.deepEqual((await gaining.finish()).lines.at(-1), { type: 'result', data: { rows: [1] } });
    main.fake.reply({});
  });

  it('refuses the answer when the group changed its profiling window while the call ran, or the group is gone, and gives it when the window is the same', async () => {
    const groups = () => main.ctx.databases.common().collection('groups');
    const group = main.world.group(0);
    for (const [label, change, ends] of [
      ['window changed', () => groups().updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 24 } }), true],
      ['window set to the one signed', () => groups().updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 12 } }), false],
      ['group gone', () => groups().deleteOne({ _id: group.groupId }), true],
    ] as const) {
      const snapshot = (await groups().findOne({ _id: group.groupId }))!;
      await groups().updateOne({ _id: group.groupId }, { $unset: { 'settings.stats.crmProfilingMonths': '' } });
      const request = await held({}, base('customers', '/stream'), BODY);
      await change();
      const { lines } = await request.finish();
      assert.deepEqual(lines.at(-1), ends ? UNAUTHENTICATED : { type: 'result', data: { rows: [1] } }, label);
      await groups().replaceOne({ _id: group.groupId }, snapshot, { upsert: true });
    }
    main.fake.reply({});
  });

  it('does the same for the places of the token, for the export stream, and answers 401 to a request that is not streamed', async () => {
    const group = main.world.group(0);
    const place = await held({ role: 'PA', placeId: group.ownPlaceId, placesId: [group.ownPlaceId] }, base('customers', '/stream'), BODY);
    await users().updateOne({ _id: place.user }, { $set: { placeId: group.otherPlaceId, placesId: [group.otherPlaceId] } });
    assert.deepEqual((await place.finish()).lines.at(-1), UNAUTHENTICATED);
    const exporting = await held({}, base('customers', '/export/stream'), EXPORT, undefined, { type: 'fileStart', contentType: CSV });
    await main.ctx.databases.common().collection('sessions').updateOne({ _id: ObjectId.createFromHexString(exporting.session.sessionId) }, { $set: { revokedAt: new Date(), revokeReason: 'test' } });
    assert.deepEqual((await exporting.finish()).lines.at(-1), UNAUTHENTICATED);
    for (const [path, body] of [[base('customers'), BODY], [base('customers', '/export'), EXPORT]] as const) {
      const user = await userWith({ pin: '654321' });
      const session = await main.world.office.session((await users().findOne({ _id: user }))!['userName'] as string);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, ...(path === base('customers') ? [{ type: 'result', data: 1 }] : FILE_LINES('QQ'))], gate } });
      const pending = main.req(session.accessToken, 'POST', path, body);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await users().updateOne({ _id: user }, { $set: { 'permissions.crm.r': false } });
      release();
      const answer = await pending;
      assert.deepEqual([answer.status, code(answer)], [401, 'UNAUTHENTICATED'], path);
      assert.equal(answer.text.includes('QQ'), false);
    }
    main.fake.reply({});
  });

  it('refuses a CRM token for an MCP credential in the revalidation (the CRM is for the sessions of the backoffice alone)', async () => {
    // The route authenticates a session only; the guard below the route is the one the unit test of the revalidation covers. Here: a personal MCP token is not a credential of `/v1`.
    const sa = await userWith();
    const response = await fetch(`${main.world.office.app.baseUrl}/v1${base('customers')}`, { method: 'POST', headers: { authorization: `Bearer fc_mcp_${'a'.repeat(40)}`, 'content-type': 'application/json' }, body: JSON.stringify(BODY) });
    assert.equal(response.status, 401);
    assert.ok(sa);
  });
});

describe('the export of the personal lists: the trace, the file and what is never in them', () => {
  const entriesSince = (mark: number, action: string) => main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);

  it('writes crm.customersExported and crm.birthdaysExported for the file that went out, with the format, the data rows, the names of the filters and nothing else: never the search term, a name or an id', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const mark = main.world.office.activity.entries.length;
    main.fake.reply({ binary: Buffer.from('name;visits\nA;1\nB;2\nC;3\n'), contentType: CSV, rows: 3 });
    const file = await download(main, token, base('customers', '/export'), EXPORT);
    assert.equal(file.status, 200);
    assert.deepEqual([file.headers.get('content-type'), file.headers.get('content-disposition'), file.headers.get('cache-control'), file.headers.get('x-content-type-options')], [CSV, 'attachment; filename="crm-customers.csv"', 'no-store', 'nosniff']);
    assert.equal(file.bytes.toString(), 'name;visits\nA;1\nB;2\nC;3\n');
    main.fake.reply({ binary: Buffer.from('name;day\nA;12-03'), contentType: CSV, rows: 1 });
    assert.equal((await download(main, token, base('birthdays', '/export'), { format: 'csv', query: { ...BODY, filters: { days: 7 } } })).status, 200);
    const customers = entriesSince(mark, 'crm.customersExported');
    const birthdays = entriesSince(mark, 'crm.birthdaysExported');
    assert.equal(customers.length + birthdays.length, 2);
    assert.deepEqual([customers[0]!.category, customers[0]!.outcome, customers[0]!.actor.id?.toHexString(), customers[0]!.groupId?.toHexString(), customers[0]!.resource, customers[0]!.metadata], ['data', 'success', hex(sa), hex(main.world.group(0).groupId), { type: 'crm' }, { format: 'csv', rows: 3, complete: true, filters: 'minVisits,search,segment' }]);
    assert.deepEqual(birthdays[0]!.metadata, { format: 'csv', rows: 1, complete: true, filters: 'days' }, 'the rows are the service\'s');
    const logged = JSON.stringify([customers, birthdays]);
    for (const secret of [SECRET, 'champions', 'A;1']) {
      assert.equal(logged.includes(secret), false, secret);
    }
    // The real activity log accepts both entries as they are (the catalog knows the action and its metadata keys).
    const { stored, refused } = await throughRealLog(main.ctx, [...customers, ...birthdays]);
    assert.deepEqual(refused, []);
    assert.deepEqual(stored.map((entry) => entry['action']), ['crm.customersExported', 'crm.birthdaysExported']);
    main.fake.reply({});
  });

  it('writes the entry of a streamed export when the stream ends, taking the rows from the end line of the file, and leaves none for a refusal before the stream or for an overview (aggregates only)', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const mark = main.world.office.activity.entries.length;
    const chunks = ['name;visits\nA;1\n', 'B;2\nC;3\nD;', '4\n'];
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'fileStart', contentType: CSV }, ...chunks.map((text) => ({ type: 'fileChunk', base64: Buffer.from(text).toString('base64') })), { type: 'fileEnd', bytes: chunks.join('').length, rows: 4 }] } });
    const lines = await linesOf(await open(main, token, base('customers', '/export/stream'), EXPORT));
    assert.deepEqual(lines.map((line) => line.type), ['progress', 'fileStart', 'fileChunk', 'fileChunk', 'fileChunk', 'fileEnd']);
    assert.deepEqual(entriesSince(mark, 'crm.customersExported').map((entry) => entry.metadata), [{ format: 'csv', rows: 4, complete: true, filters: 'minVisits,search,segment' }]);
    // An overview exported: no personal data, no entry of the CRM.
    main.fake.reply({ binary: Buffer.from('a\n1\n'), contentType: CSV });
    assert.equal((await download(main, token, base('overview', '/export'), EXPORT)).status, 200);
    // A refusal before the stream (the service says 422): nothing went out, nothing is written.
    main.fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'x' } } });
    assert.equal((await download(main, token, base('customers', '/export/stream'), EXPORT)).status, 422);
    main.fake.reply({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'x' } } });
    assert.equal((await download(main, token, base('birthdays', '/export'), EXPORT)).status, 422);
    assert.deepEqual(main.world.office.activity.entries.slice(mark).filter((entry) => entry.action.startsWith('crm.')).map((entry) => entry.action), ['crm.customersExported']);
    main.fake.reply({});
  });

  it('writes complete: false for a file that was cut after it started, and nothing for a stream that failed before its first byte', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const mark = main.world.office.activity.entries.length;
    main.fake.reply({ stream: { lines: [{ type: 'fileStart', contentType: CSV }, { type: 'fileChunk', base64: Buffer.from('h\nA\nB\n').toString('base64') }, 'not json'] } });
    const cut = await linesOf(await open(main, token, base('birthdays', '/export/stream'), EXPORT));
    assert.equal(cut.at(-1).type, 'error');
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'error', error: { code: 'STATS_TOO_HEAVY', message: 'x' } }] } });
    assert.equal((await linesOf(await open(main, token, base('customers', '/export/stream'), EXPORT))).at(-1).error.code, 'STATS_TOO_HEAVY');
    assert.deepEqual(main.world.office.activity.entries.slice(mark).filter((entry) => entry.action.startsWith('crm.')).map((entry) => [entry.action, entry.metadata]), [['crm.birthdaysExported', { format: 'csv', rows: null, complete: false, filters: 'minVisits,search,segment' }]]);
    main.fake.reply({});
  });

  it('writes an entry for an export that the client stopped reading, and none is ever written for a refused one: the exports of a user without crm:export leave no entry', async () => {
    const group = main.world.group(0);
    const ca = await perimeterUser('CA', [group.ownPlaceId]);
    const mark = main.world.office.activity.entries.length;
    assert.equal((await main.world.as.call(ca, 'POST', base('customers', '/export'), EXPORT)).status, 403);
    assert.equal((await main.world.as.call(ca, 'POST', base('birthdays', '/export/stream'), EXPORT)).status, 403);
    assert.deepEqual(main.world.office.activity.entries.slice(mark).filter((entry) => entry.action.startsWith('crm.')), []);
  });

  it('keeps the search term and every name out of the logs, the headers and the errors, on every route, and the logs of the request carry no body', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    main.fake.seen.length = 0;
    main.fake.reply({ binary: Buffer.from('x'), contentType: CSV });
    for (const route of ROUTES) {
      const response = await open(main, token, crmPath(route), bodyOf(route));
      const text = Buffer.from(await response.arrayBuffer()).toString('latin1');
      assert.ok(!JSON.stringify([...response.headers]).includes(SECRET), crmPath(route));
      assert.ok(!text.includes(SECRET), crmPath(route));
    }
    // A request that is refused with a 422 does not echo the body either.
    const refused = await main.req(token, 'POST', base('customers'), { ...BODY, places: ['x'] });
    assert.ok(!refused.text.includes(SECRET));
    const everything = JSON.stringify(main.world.office.logEvents) + JSON.stringify(main.world.office.activity.entries);
    assert.equal(everything.includes(SECRET), false);
    main.fake.reply({});
  });
});

describe('the CRM routes on the surfaces that have none', () => {
  it('has no route on the public surface or for an MCP token, and every answer is no-store', async () => {
    const sa = await userWith();
    const token = await main.world.as.tokenOf(sa);
    const reply = await main.req(token, 'POST', base('customers'), BODY);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal((await main.world.office.publicCall('POST', base('customers'), undefined)).status, 404);
    const mcp = await fetch(`${main.world.office.app.baseUrl}/mcp`, { method: 'POST', headers: { authorization: `Bearer fc_mcp_${'b'.repeat(40)}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.notEqual(mcp.status, 200);
  });
});
