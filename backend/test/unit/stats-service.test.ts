import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/http/errors.ts';
import type { StatsClient, StatsExportInput, StatsPlainInput, StatsQueryInput, StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import { createStatsService, customerDataOf, STATS_DEFAULT_LANGUAGE, STATS_MAX_EXPORTS_PER_GROUP, STATS_MAX_EXPORTS_PER_PROCESS, STATS_MAX_EXPORTS_PER_USER, STATS_MAX_IN_FLIGHT_PER_GROUP, STATS_MAX_IN_FLIGHT_PER_USER, STATS_MAX_STREAMS_PER_GROUP, STATS_MAX_STREAMS_PER_PROCESS, STATS_CATALOG_TTL_MS } from '../../src/modules/stats/stats.service.ts';
import type { StatsExportBody } from '../../src/modules/stats/stats.schemas.ts';
import type { StatsCredential, StatsExportContext, StatsQueryContext, StatsRevalidate } from '../../src/modules/stats/stats.service.ts';
import type { StatsTokenContext } from '../../src/modules/stats/stats-token.ts';
import type { Role } from '../../src/shared/security/rbac/permissions.ts';
import type { AuthPrincipal } from '../../src/shared/security/scope/principal.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 1);
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
const hex = (id: { toHexString(): string }): string => id.toHexString();
const NOW = Date.parse('2026-11-30T10:00:00.000Z');

const calls: StatsQueryInput[] = [];
const exports: StatsExportInput[] = [];
const file = { contentType: 'text/csv; charset=utf-8', body: Buffer.from('a;b') };
const ensured: AuthPrincipal[] = [];
const answer = { rows: [1] };
const plained: StatsPlainInput[] = [];
const client: StatsClient = {
  queryPlain: async (input) => {
    plained.push(input);
    return { plain: true };
  },
  query: async (input) => {
    calls.push(input);
    return answer;
  },
  exportFile: async (input) => {
    exports.push(input);
    return file;
  },
  queryStream: async (input) => {
    calls.push(input);
    return lines();
  },
  exportStream: async (input) => {
    exports.push(input);
    return lines();
  },
  catalog: async () => answer,
  guides: async () => ({ lang: 'it', guides: [] }),
};
const lines = (): AsyncIterable<StatsStreamLine> =>
  (async function* () {
  yield { type: 'progress', done: 0, total: 1 } as const;
  yield { type: 'result', data: 1, raw: Buffer.from('{"type":"result","data":1}') } as const;
  })();
const build = (overrides: { client?: StatsClient | null; language?: string | null; revalidate?: StatsRevalidate } = {}) =>
  createStatsService({
    client: overrides.client === undefined ? client : overrides.client,
    users: { findById: async () => (overrides.language === null ? null : ({ user: { language: overrides.language ?? 'it' } } as never)) },
    indexes: { ensure: async (principal) => void ensured.push(principal as AuthPrincipal) },
    revalidate: overrides.revalidate ?? (async () => true),
    now: () => NOW,
  });
const SESSION = fixtureId('user', 900);
/** The credentials the data of the customers follows from: a session of the backoffice, a personal token of the MCP and an OAuth grant. */
const SESSION_CREDENTIAL: StatsCredential = { kind: 'session', id: SESSION };
const MCP_CREDENTIAL: StatsCredential = { kind: 'mcp', id: fixtureId('user', 901) };
const OAUTH_CREDENTIAL: StatsCredential = { kind: 'mcpOAuth', grantId: fixtureId('user', 902) };
function context(overrides?: Partial<StatsExportContext>): StatsExportContext;
function context(overrides: Partial<StatsQueryContext>): StatsQueryContext;
function context(overrides: Partial<StatsQueryContext> = {}): StatsQueryContext {
  return { signal: new AbortController().signal, credential: { kind: 'session', id: SESSION }, umUntil: null, userLabels: 'full', ...overrides };
}
/** The context of a call of the MCP: its credential is a token, so the data of the customers is the aggregate form. */
const mcpContext = (): StatsQueryContext => context({ credential: MCP_CREDENTIAL, userLabels: 'userName' });
const fail = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};

describe('the statistics service: the perimeter signed into the token', () => {
  it('asks the whole group for a platform administrator, a dealer and a group administrator, and tells the service the cluster and the actor', async () => {
    for (const role of ['PSA', 'D', 'SA'] as const satisfies readonly Role[]) {
      calls.length = 0;
      const principal = principalOf(role, { groupId: G, dealerGroupIds: [G] });
      const access = (await accessFor(principal, G, 'cluster7'))!;
      assert.equal(await build().query(principal, access, { queries: [] }, context()), answer, role);
      assert.deepEqual(calls[0]!.context, { groupId: hex(G), cluster: 'cluster7', actor: { kind: 'user', id: hex(principal.userId), role }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' }, role);
      assert.deepEqual(calls[0]!.body, { queries: [] });
    }
  });

  it('gives a company administrator the places of his companies and a place administrator his own', async () => {
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });
    const pa = principalOf('PA', { groupId: G, placeIds: [p3] });
    calls.length = 0;
    await build().query(ca, (await accessFor(ca, G))!, {}, context());
    await build().query(pa, (await accessFor(pa, G))!, {}, context());
    assert.deepEqual(calls.map((call) => call.context.places), [[hex(p1), hex(p2)], [hex(p3)]]);
  });

  it('puts in the token only the places asked for, when they are inside the perimeter, and refuses one outside it, never dropping it silently', async () => {
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });
    const access = (await accessFor(ca, G))!;
    calls.length = 0;
    await build().query(ca, access, { places: [hex(p2)] }, context());
    assert.deepEqual(calls[0]!.context.places, [hex(p2)]);
    assert.deepEqual(calls[0]!.body, { places: [hex(p2)] }, 'the body goes on as it is');
    for (const places of [[hex(p3)], [hex(p1), hex(p3)]]) {
      const error = await fail(build().query(ca, access, { places }, context()));
      assert.deepEqual([error.code, error.status], ['NOT_FOUND', 404]);
    }
    assert.equal(calls.length, 1);
    // For the roles with the whole group the service decides (a place that does not exist is its 404).
    const sa = principalOf('SA', { groupId: G });
    await build().query(sa, (await accessFor(sa, G))!, { places: [hex(p3)] }, context());
    assert.equal(calls[1]!.context.places, 'all');
  });

  it('is a 404 when the perimeter has no place, and a 422 when it has more than 1000 and no choice was made', async () => {
    const empty = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [] });
    assert.equal((await fail(build().query(empty, (await accessFor(empty, G))!, {}, context()))).code, 'NOT_FOUND');
    const ids = Array.from({ length: 1001 }, (_unused, n) => fixtureId('place', n + 1));
    const big = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: ids });
    const access = (await accessFor(big, G))!;
    const error = await fail(build().query(big, access, {}, context()));
    assert.deepEqual([error.code, error.status, error.details], ['VALIDATION_ERROR', 422, [{ field: 'places', issue: 'tooMany' }]]);
    assert.match(error.message, /1000/);
    // A choice inside the perimeter makes the token small enough.
    calls.length = 0;
    await build().query(big, access, { places: [hex(ids[1000]!)] }, context());
    assert.deepEqual(calls[0]!.context.places, [hex(ids[1000]!)]);
  });
});

describe('the statistics service: the rest of the context', () => {
  it('says UM only while the elevation is in the future', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    for (const umUntil of [null, new Date(NOW - 1), new Date(NOW), new Date(NOW + 1)]) {
      await build().query(sa, access, {}, context({ umUntil }));
    }
    assert.deepEqual(calls.map((call) => call.context.um), [false, false, false, true]);
  });

  it('takes the language of the user when it is a two-letter code, and Italian otherwise', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    for (const language of ['en', 'EN-us', 'it', 'xyz', '', 'e1', null]) {
      await build({ language }).query(sa, access, {}, context());
    }
    assert.deepEqual(calls.map((call) => call.context.lang), ['en', 'en', 'it', STATS_DEFAULT_LANGUAGE, STATS_DEFAULT_LANGUAGE, STATS_DEFAULT_LANGUAGE, STATS_DEFAULT_LANGUAGE]);
  });

  it('asks for the indexes of the group without waiting for them, and passes the signal of the client on', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    ensured.length = 0;
    const gone = new AbortController();
    calls.length = 0;
    await build().query(sa, access, {}, context({ signal: gone.signal }));
    assert.equal(ensured.length, 1);
    assert.equal(calls[0]!.signal.aborted, false);
    const calling = build({ client: { ...client, query: async (input) => new Promise((_, reject) => (input.signal.aborted ? reject(new Error('stopped')) : input.signal.addEventListener('abort', () => reject(new Error('stopped'))))) } }).query(sa, access, {}, context({ signal: gone.signal }));
    gone.abort();
    await assert.rejects(calling, /stopped/);
  });

  it('never waits for the indexes: a creation that does not end does not hold the query', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const stuck = createStatsService({ client, users: { findById: async () => null }, indexes: { ensure: () => new Promise<void>(() => undefined) }, revalidate: async () => true, now: () => NOW });
    assert.equal(await stuck.query(sa, access, {}, context()), answer);
  });

  it('answers 503 STATS_UNAVAILABLE without a client, before anything else is done, and refuses a role the statistics do not know', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    ensured.length = 0;
    const unavailable = await fail(build({ client: null }).query(sa, access, {}, context()));
    assert.deepEqual([unavailable.code, unavailable.status], ['STATS_UNAVAILABLE', 503]);
    assert.equal(ensured.length, 0);
    const employee = principalOf('E', { groupId: G });
    assert.equal((await fail(build().query(employee, access, {}, context()))).code, 'FORBIDDEN');
    const odd = { ...sa, role: 'PSAX' } as unknown as AuthPrincipal;
    assert.equal((await fail(build().query(odd, access, {}, context()))).code, 'FORBIDDEN');
    // A scope that is none (an employee that got past the role check by a bug) is refused too.
    const none = { ...sa, scope: { kind: 'none' } } as unknown as AuthPrincipal;
    assert.equal((await fail(build().query(none, access, {}, context()))).code, 'FORBIDDEN');
  });
});

describe('the statistics service: queries in progress per user', () => {
  it('lets a user have two queries in progress, refuses a third with 429 and Retry-After, and frees the slot when one ends, whatever its outcome', async () => {
    const pending: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
    const slow: StatsClient = { ...client, query: () => new Promise((resolve, reject) => void pending.push({ resolve, reject })) };
    const service = build({ client: slow });
    const sa = principalOf('SA', { groupId: G });
    const other = principalOf('SA', { groupId: G, userId: fixtureId('user', 901) });
    const access = (await accessFor(sa, G))!;
    assert.equal(STATS_MAX_IN_FLIGHT_PER_USER, 2);
    const first = service.query(sa, access, {}, context());
    const second = service.query(sa, access, {}, context());
    await new Promise((resolve) => setImmediate(resolve));
    const refused = await fail(service.query(sa, access, {}, context()));
    assert.deepEqual([refused.code, refused.status, refused.headers['Retry-After']], ['RATE_LIMITED', 429, '1']);
    // Another user is not affected.
    const third = service.query(other, (await accessFor(other, G))!, {}, context());
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 3);
    pending[0]!.reject(new AppError('STATS_TIMEOUT'));
    assert.equal((await fail(first)).code, 'STATS_TIMEOUT');
    const again = service.query(sa, access, {}, context());
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 4);
    pending[1]!.resolve(answer);
    pending[2]!.resolve(answer);
    pending[3]!.resolve(answer);
    assert.deepEqual(await Promise.all([second, third, again]), [answer, answer, answer]);
    // All slots are free again.
    const later = [service.query(sa, access, {}, context()), service.query(sa, access, {}, context())];
    await new Promise((resolve) => setImmediate(resolve));
    pending.slice(4).forEach((entry) => entry.resolve(answer));
    assert.deepEqual(await Promise.all(later), [answer, answer]);
  });
});

describe('the statistics service: queries in progress per group', () => {
  it('refuses the seventh query of a group whoever asks, leaves the other groups alone, and frees the slots after successes and errors', async () => {
    const pending: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
    const slow: StatsClient = { ...client, query: () => new Promise((resolve, reject) => void pending.push({ resolve, reject })) };
    const service = build({ client: slow });
    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const members = [1, 2, 3, 4].map((n) => principalOf('SA', { groupId: G, userId: fixtureId('user', 800 + n) }));
    const accesses = await Promise.all(members.map(async (member) => (await accessFor(member, G))!));
    assert.equal(STATS_MAX_IN_FLIGHT_PER_GROUP, 6);
    // Three users of the group, two queries each (the cap of each user) fill the six slots.
    const running = [0, 0, 1, 1, 2, 2].map((i) => service.query(members[i]!, accesses[i]!, {}, context()));
    await tick();
    assert.equal(pending.length, 6);
    // The fourth user has none of his own, yet the group is full; the refusal takes no slot.
    const refused = await fail(service.query(members[3]!, accesses[3]!, {}, context()));
    assert.deepEqual([refused.code, refused.status, refused.headers['Retry-After']], ['RATE_LIMITED', 429, '1']);
    assert.match(refused.message, /group/);
    // Another group is not touched.
    const G2 = fixtureId('group', 2);
    const stranger = principalOf('SA', { groupId: G2, userId: fixtureId('user', 899) });
    const elsewhere = service.query(stranger, (await accessFor(stranger, G2))!, {}, context());
    await tick();
    assert.equal(pending.length, 7);
    // A failure frees a slot of the group, and the slot of the user: his two others stay.
    pending[0]!.reject(new AppError('STATS_TIMEOUT'));
    assert.equal((await fail(running[0]!)).code, 'STATS_TIMEOUT');
    const admitted = service.query(members[3]!, accesses[3]!, {}, context());
    await tick();
    assert.equal(pending.length, 8);
    // The group is full again, and a user who is over his own cap is refused on his own, without taking a group slot.
    assert.equal((await fail(service.query(members[1]!, accesses[1]!, {}, context()))).code, 'RATE_LIMITED');
    pending.forEach((entry) => entry.resolve(answer));
    await Promise.all([...running.slice(1), elsewhere, admitted]);
    // Every slot is free again.
    const later = [0, 1, 2, 3, 0, 1].map((i) => service.query(members[i]!, accesses[i]!, {}, context()));
    await tick();
    assert.equal(pending.length, 14);
    pending.slice(8).forEach((entry) => entry.resolve(answer));
    assert.equal((await Promise.all(later)).length, 6);
  });
});

const exportBody = (query: Record<string, unknown> = {}): StatsExportBody => ({ format: 'pdf', query, report: { title: 'T' } });

describe('the statistics service: the export', () => {
  it('runs through the same perimeter as a query, on the places of body.query, and sends the body as it is with the format', async () => {
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });
    const access = (await accessFor(ca, G))!;
    exports.length = 0;
    const body = exportBody({ places: [hex(p2)], from: '2026-11-01' });
    assert.equal(await build().export(ca, access, body, context()), file);
    assert.deepEqual(exports[0]!.context, { groupId: hex(G), cluster: 'cluster0', actor: { kind: 'user', id: hex(ca.userId), role: 'CA' }, places: [hex(p2)], um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' });
    assert.equal(exports[0]!.body, body);
    assert.equal(exports[0]!.format, 'pdf');
    await build().export(ca, access, exportBody(), context());
    assert.deepEqual(exports[1]!.context.places, [hex(p1), hex(p2)]);
    const outside = await fail(build().export(ca, access, exportBody({ places: [hex(p3)] }), context()));
    assert.deepEqual([outside.code, outside.status], ['NOT_FOUND', 404]);
    assert.equal(exports.length, 2);
    const sa = principalOf('SA', { groupId: G });
    await build().export(sa, (await accessFor(sa, G))!, exportBody({ places: [hex(p3)] }), context({ umUntil: new Date(NOW + 1) }));
    assert.deepEqual([exports[2]!.context.places, exports[2]!.context.um], ['all', true]);
  });

  it('answers 503 without a client and refuses a role the statistics do not know, as a query does', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.equal((await fail(build({ client: null }).export(sa, access, exportBody(), context()))).code, 'STATS_UNAVAILABLE');
    assert.equal((await fail(build().export(principalOf('E', { groupId: G }), access, exportBody(), context()))).code, 'FORBIDDEN');
  });

  it('counts an export and a query of the same user, and of the same group, together', async () => {
    const pending: Array<(value: unknown) => void> = [];
    const hold = <T>(): Promise<T> => new Promise<T>((resolve) => void pending.push(resolve as (value: unknown) => void));
    const slow: StatsClient = { queryPlain: () => hold(), query: () => hold(), exportFile: () => hold(), queryStream: () => hold(), exportStream: () => hold(), catalog: () => hold(), guides: () => hold() };
    const service = build({ client: slow });
    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const running = [service.query(sa, access, {}, context()), service.export(sa, access, exportBody(), context())];
    await tick();
    assert.equal((await fail(service.export(sa, access, exportBody(), context()))).code, 'RATE_LIMITED');
    assert.equal((await fail(service.query(sa, access, {}, context()))).code, 'RATE_LIMITED');
    // The group is shared too: three other users take the rest of its six slots with two exports and a query each.
    const others = [1, 2].map((n) => principalOf('SA', { groupId: G, userId: fixtureId('user', 700 + n) }));
    const accesses = await Promise.all(others.map(async (other) => (await accessFor(other, G))!));
    const more = [0, 0, 1, 1].map((i) => service.query(others[i]!, accesses[i]!, {}, context()));
    await tick();
    const third = principalOf('SA', { groupId: G, userId: fixtureId('user', 703) });
    assert.match((await fail(service.query(third, (await accessFor(third, G))!, {}, context()))).message, /group/);
    pending.forEach((resolve) => resolve({}));
    await Promise.all([...running, ...more]);
  });
});

describe('the statistics service: the streams', () => {
  const sa = principalOf('SA', { groupId: G });
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('runs through the same perimeter, token and body as the query and the export, and hands the open stream to the relay', async () => {
    calls.length = 0;
    exports.length = 0;
    const access = (await accessFor(sa, G))!;
    const seen: unknown[] = [];
    const relay = async (stream: AsyncIterable<StatsStreamLine>): Promise<void> => {
      for await (const line of stream) {
        seen.push(line);
      }
    };
    await build().queryStream(sa, access, { places: [hex(p1)] }, context(), relay);
    await build().exportStream(sa, access, exportBody({ places: [hex(p2)] }), context({ umUntil: new Date(NOW + 1) }), relay);
    assert.deepEqual([calls[0]!.context.places, calls[0]!.context.actor.role, calls[0]!.context.cluster], ['all', 'SA', 'cluster0']);
    assert.deepEqual(calls[0]!.body, { places: [hex(p1)] });
    assert.deepEqual([exports[0]!.context.um, exports[0]!.format], [true, 'pdf']);
    assert.equal(seen.length, 4);
  });

  it('refuses before the stream opens, with the errors of the query, and never calls the relay', async () => {
    let called = false;
    const relay = async (): Promise<void> => {
      called = true;
    };
    const access = (await accessFor(sa, G))!;
    assert.equal((await fail(build({ client: null }).queryStream(sa, access, {}, context(), relay))).code, 'STATS_UNAVAILABLE');
    assert.equal((await fail(build({ client: null }).exportStream(sa, access, exportBody(), context(), relay))).code, 'STATS_UNAVAILABLE');
    const refused: StatsClient = { ...client, queryStream: async () => Promise.reject(new AppError('BUSY')), exportStream: async () => Promise.reject(new AppError('NOT_FOUND')) };
    assert.equal((await fail(build({ client: refused }).queryStream(sa, access, {}, context(), relay))).code, 'BUSY');
    assert.equal((await fail(build({ client: refused }).exportStream(sa, access, exportBody(), context(), relay))).code, 'NOT_FOUND');
    assert.equal(called, false);
  });

  it('holds the slots of the user and of the group until the relay returns, and frees them whatever happens to it', async () => {
    const access = (await accessFor(sa, G))!;
    const service = build();
    const releases: Array<() => void> = [];
    const hold = (): Promise<void> => new Promise<void>((resolve) => void releases.push(resolve));
    const running = [service.queryStream(sa, access, {}, context(), hold), service.exportStream(sa, access, exportBody(), context(), hold)];
    await tick();
    assert.equal((await fail(service.queryStream(sa, access, {}, context(), hold))).code, 'RATE_LIMITED');
    assert.equal((await fail(service.query(sa, access, {}, context()))).code, 'RATE_LIMITED');
    releases.forEach((release) => release());
    await Promise.all(running);
    // Freed: and a relay that fails frees them too.
    const failing = async (): Promise<void> => Promise.reject(new Error('relay failed'));
    await fail(service.queryStream(sa, access, {}, context(), failing));
    await fail(service.queryStream(sa, access, {}, context(), failing));
    await fail(service.exportStream(sa, access, exportBody(), context(), failing));
    assert.equal(await service.query(sa, access, {}, context()), answer);
  });
});

describe('the statistics service: the limits of the streams and of the exports of a process, and the question asked again', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const hold = (releases: Array<() => void>) => (): Promise<void> => new Promise<void>((resolve) => void releases.push(resolve));
  const users = async (n: number, group = G) => {
    const principal = principalOf('SA', { groupId: group, userId: fixtureId('user', 800 + n) });
    return { principal, access: (await accessFor(principal, group))! };
  };

  it('has at most 3 streams of a group, 12 in the process and 2 exports in the process, 429 or 503 with Retry-After before anything starts, and frees them all', async () => {
    assert.deepEqual([STATS_MAX_STREAMS_PER_GROUP, STATS_MAX_STREAMS_PER_PROCESS, STATS_MAX_EXPORTS_PER_PROCESS], [3, 12, 2]);
    const service = build();
    const releases: Array<() => void> = [];
    const running: Array<Promise<unknown>> = [];
    // Three streams of the group, each of a user of his own.
    for (const n of [1, 2, 3]) {
      const { principal, access } = await users(n);
      running.push(service.queryStream(principal, access, {}, context(), hold(releases)));
    }
    await tick();
    const fourth = await users(4);
    const refused = await fail(service.queryStream(fourth.principal, fourth.access, {}, context(), hold(releases)));
    assert.deepEqual([refused.code, refused.status, refused.headers['Retry-After']], ['RATE_LIMITED', 429, '5']);
    assert.match(refused.message, /streams/);
    // The group may still ask for a query that is not a stream.
    assert.equal(await service.query(fourth.principal, fourth.access, {}, context()), answer);
    // Other groups fill the process up to 12 streams; the 13th is BUSY, in whichever group.
    for (let n = 0; n < 3; n += 1) {
      for (const g of [2, 3, 4]) {
        if (running.length < STATS_MAX_STREAMS_PER_PROCESS) {
          const group = fixtureId('group', g);
          const { principal, access } = await users(10 * g + n, group);
          running.push(service.queryStream(principal, access, {}, context(), hold(releases)));
        }
      }
    }
    await tick();
    assert.equal(running.length, STATS_MAX_STREAMS_PER_PROCESS);
    const other = await users(50, fixtureId('group', 5));
    const busy = await fail(service.queryStream(other.principal, other.access, {}, context(), hold(releases)));
    assert.deepEqual([busy.code, busy.status, busy.headers['Retry-After']], ['BUSY', 503, '5']);
    releases.forEach((release) => release());
    await Promise.all(running);
    assert.equal(await service.query(other.principal, other.access, {}, context()), answer);
    for (const n of [1, 2, 3]) {
      const { principal, access } = await users(n);
      await service.queryStream(principal, access, {}, context(), async () => undefined);
    }
  });

  it('has at most two exports in the process, streamed or not, and a refused one leaves nothing taken', async () => {
    const service = build();
    const releases: Array<() => void> = [];
    const first = await users(1, fixtureId('group', 2));
    const second = await users(2, fixtureId('group', 3));
    const third = await users(3, fixtureId('group', 4));
    const running = [service.exportStream(first.principal, first.access, exportBody(), context(), hold(releases)), service.exportStream(second.principal, second.access, exportBody(), context(), hold(releases))];
    await tick();
    for (const refused of [service.export(third.principal, third.access, exportBody(), context()), service.exportStream(third.principal, third.access, exportBody(), context(), hold(releases))]) {
      assert.equal((await fail(refused)).code, 'BUSY');
    }
    // A query is not an export.
    assert.equal(await service.query(third.principal, third.access, {}, context()), answer);
    releases.forEach((release) => release());
    await Promise.all(running);
    assert.equal((await service.export(third.principal, third.access, exportBody(), context())).contentType, file.contentType);
  });

  it('asks again before the answer goes out, with the session, the user and the token, and refuses with 401 when the answer is no', async () => {
    const asked: Array<{ credential: unknown; userId: unknown; token: unknown }> = [];
    let allowed = true;
    const service = build({ revalidate: async (check) => (asked.push(check), allowed) });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.equal(await service.query(sa, access, {}, context()), answer);
    assert.equal((await service.export(sa, access, exportBody(), context())).contentType, file.contentType);
    assert.deepEqual([asked.length, (asked[0]!.credential as { id: unknown }).id, asked[0]!.userId], [2, SESSION, sa.userId]);
    assert.equal((asked[0]!.token as { groupId: string }).groupId, hex(G));
    allowed = false;
    for (const refused of [service.query(sa, access, {}, context()), service.export(sa, access, exportBody(), context())]) {
      assert.equal((await fail(refused)).code, 'UNAUTHENTICATED');
    }
  });

  it('puts an UNAUTHENTICATED error line in the place of the final line of a stream whose caller lost his rights, and stops the service', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    let allowed = true;
    let stopped = false;
    const finalLines: StatsStreamLine[] = [{ type: 'progress', done: 0, total: 1 }, { type: 'result', data: 1, raw: Buffer.from('{}') }, { type: 'progress', done: 1, total: 1 }];
    const stream: StatsClient = {
      ...client,
      queryStream: async (input) => {
        input.signal.addEventListener('abort', () => void (stopped = true));
        return (async function* () {
          yield* finalLines;
        })();
      },
      exportStream: async () =>
        (async function* () {
          yield { type: 'fileStart', contentType: 'x', raw: Buffer.alloc(0) } as const;
          yield { type: 'fileChunk', base64: Buffer.alloc(0), bytes: 0, raw: Buffer.alloc(0) } as const;
          yield { type: 'fileEnd', bytes: 0, raw: Buffer.alloc(0) } as const;
        })(),
    };
    const service = build({ client: stream, revalidate: async () => allowed });
    const collected: StatsStreamLine[] = [];
    const take = async (lines: AsyncIterable<StatsStreamLine>): Promise<void> => {
      for await (const line of lines) {
        collected.push(line);
      }
    };
    await service.queryStream(sa, access, {}, context(), take);
    assert.deepEqual(collected.map((line) => line.type), ['progress', 'result', 'progress']);
    assert.equal(stopped, false);
    collected.length = 0;
    allowed = false;
    await service.queryStream(sa, access, {}, context(), take);
    assert.deepEqual(collected.map((line) => line.type), ['progress', 'error']);
    assert.equal((collected[1] as { error: AppError }).error.code, 'UNAUTHENTICATED');
    assert.equal(stopped, true, 'the signal given to the service was aborted');
    collected.length = 0;
    await service.exportStream(sa, access, exportBody(), context(), take);
    assert.deepEqual(collected.map((line) => line.type), ['error'], 'a file is not started for a caller who lost his rights');
    // Rights lost while the file goes out: the chunks went, the end does not, and an error takes its place.
    collected.length = 0;
    let answers = 0;
    await build({ client: stream, revalidate: async () => ++answers === 1 }).exportStream(sa, access, exportBody(), context(), take);
    assert.deepEqual(collected.map((line) => line.type), ['fileStart', 'fileChunk', 'error']);
    assert.equal((collected[2] as { error: AppError }).error.code, 'UNAUTHENTICATED');
  });
});

describe('the statistics service: the advanced report and the comparison', () => {
  const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });

  it('tells the client the resource of the context, in the four calls, with the same token as a query, and the generic query when there is none', async () => {
    const access = (await accessFor(ca, G))!;
    for (const resource of ['advanced-report', 'compare'] as const) {
      calls.length = 0;
      exports.length = 0;
      const withResource = context({ resource });
      const noop = async (stream: AsyncIterable<StatsStreamLine>): Promise<void> => {
        for await (const line of stream) {
          void line;
        }
      };
      const body = { a: {}, b: {} };
      await build().query(ca, access, body, withResource);
      await build().queryStream(ca, access, body, withResource, noop);
      await build().export(ca, access, exportBody(body), withResource);
      await build().exportStream(ca, access, exportBody(body), withResource, noop);
      assert.deepEqual([...calls, ...exports].map((input) => input.resource), [resource, resource, resource, resource]);
      assert.deepEqual(calls[0]!.context.places, [hex(p1), hex(p2)]);
    }
    calls.length = 0;
    await build().query(ca, access, {}, context());
    assert.equal(Object.hasOwn(calls[0]!, 'resource'), false);
  });

  it('checks the advanced report against the perimeter on its places, as a query does', async () => {
    const access = (await accessFor(ca, G))!;
    calls.length = 0;
    await build().query(ca, access, { places: [hex(p2)] }, context({ resource: 'advanced-report' }));
    assert.deepEqual(calls[0]!.context.places, [hex(p2)]);
    assert.equal((await fail(build().query(ca, access, { places: [hex(p3)] }, context({ resource: 'advanced-report' })))).code, 'NOT_FOUND');
  });

  it('checks BOTH sides of a comparison against the perimeter, and signs the union of their places, or the whole perimeter when a side has none', async () => {
    const access = (await accessFor(ca, G))!;
    const compare = context({ resource: 'compare' });
    calls.length = 0;
    await build().query(ca, access, { a: { places: [hex(p1)] }, b: { places: [hex(p2), hex(p1)] }, queries: [] }, compare);
    assert.deepEqual(calls[0]!.context.places, [hex(p1), hex(p2)]);
    await build().query(ca, access, { a: { places: [hex(p1)] }, b: {} }, compare);
    assert.deepEqual(calls[1]!.context.places, [hex(p1), hex(p2)]);
    // One side outside the perimeter is a 404 whichever the side and the route, and the service is never called.
    const outside = [hex(p3)];
    const before = calls.length + exports.length;
    for (const body of [{ a: { places: outside }, b: { places: [hex(p1)] } }, { a: { places: [hex(p1)] }, b: { places: outside } }, { a: { places: [hex(p1), hex(p3)] }, b: {} }]) {
      assert.equal((await fail(build().query(ca, access, body, compare))).code, 'NOT_FOUND');
      assert.equal((await fail(build().queryStream(ca, access, body, compare, async () => undefined))).code, 'NOT_FOUND');
      assert.equal((await fail(build().export(ca, access, exportBody(body), compare))).code, 'NOT_FOUND');
      assert.equal((await fail(build().exportStream(ca, access, exportBody(body), compare, async () => undefined))).code, 'NOT_FOUND');
    }
    assert.equal(calls.length + exports.length, before);
    // For the roles with the whole group the token says all.
    const sa = principalOf('SA', { groupId: G });
    await build().query(sa, (await accessFor(sa, G))!, { a: { places: [hex(p1)] }, b: { places: [hex(p2)] } }, compare);
    assert.equal(calls.at(-1)!.context.places, 'all');
  });
});

describe('the statistics service: one export at a time per user and per group, and the places in play of a comparison', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const hold = (releases: Array<() => void>) => (): Promise<void> => new Promise<void>((resolve) => void releases.push(resolve));
  const member = async (n: number, group = G) => {
    const principal = principalOf('SA', { groupId: group, userId: fixtureId('user', 700 + n) });
    return { principal, access: (await accessFor(principal, group))! };
  };

  it('refuses a second export of the same user, or of the same group, with 429 and Retry-After before the stream starts, never touching queries, and gives the slots back', async () => {
    assert.deepEqual([STATS_MAX_EXPORTS_PER_USER, STATS_MAX_EXPORTS_PER_GROUP], [1, 1]);
    const service = build();
    const releases: Array<() => void> = [];
    const one = await member(1);
    const two = await member(2);
    const elsewhere = await member(3, fixtureId('group', 2));
    const running = service.exportStream(one.principal, one.access, exportBody(), context(), hold(releases));
    await tick();
    const relayed: string[] = [];
    for (const refused of [
      service.exportStream(one.principal, one.access, exportBody(), context(), async () => void relayed.push('x')),
      service.export(one.principal, one.access, exportBody(), context()),
      service.exportStream(two.principal, two.access, exportBody(), context(), async () => void relayed.push('x')),
      service.export(two.principal, two.access, exportBody(), context()),
    ]) {
      const error = await fail(refused);
      assert.deepEqual([error.code, error.status, error.headers['Retry-After']], ['RATE_LIMITED', 429, '5']);
    }
    assert.deepEqual(relayed, []);
    // Queries, and the export of another group, are not refused.
    assert.equal(await service.query(one.principal, one.access, {}, context()), answer);
    assert.equal(await service.queryStream(two.principal, two.access, {}, context(), async () => undefined), undefined);
    assert.equal((await service.export(elsewhere.principal, elsewhere.access, exportBody(), context())).contentType, file.contentType);
    releases.forEach((release) => release());
    await running;
    assert.equal((await service.export(two.principal, two.access, exportBody(), context())).contentType, file.contentType);
    // A refusal for any reason gives the slot back too.
    const failing = build({ client: { ...client, exportFile: async () => Promise.reject(new AppError('BUSY')) } });
    assert.equal((await fail(failing.export(one.principal, one.access, exportBody(), context()))).code, 'BUSY');
    assert.equal((await fail(failing.export(one.principal, one.access, exportBody(), context()))).code, 'BUSY');
  });

  it('reports on a.places and b.places when the two sides together name more than 1000 places of the perimeter, and on places for a query', async () => {
    const ids = Array.from({ length: 1002 }, (_unused, n) => fixtureId('place', n + 1));
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: ids });
    const access = (await accessFor(ca, G))!;
    const half = (from: number): string[] => ids.slice(from, from + 501).map(hex);
    const compare = context({ resource: 'compare' });
    const error = await fail(build().query(ca, access, { a: { places: half(0) }, b: { places: half(501) } }, compare));
    assert.deepEqual([error.code, error.status, error.details], ['VALIDATION_ERROR', 422, [{ field: 'a.places', issue: 'tooMany' }, { field: 'b.places', issue: 'tooMany' }]]);
    // Two sides naming the same places are within the limit.
    calls.length = 0;
    await build().query(ca, access, { a: { places: half(0) }, b: { places: half(0) } }, compare);
    assert.equal((calls[0]!.context.places as string[]).length, 501);
  });
});

describe('the description of the semantic layer', () => {
  it('is read once per language and kept for the time to live, never a failure, and the same checks of a query apply', async () => {
    let now = NOW;
    const asked: string[] = [];
    let failing = false;
    const catalogClient: StatsClient = {
      ...client,
      catalog: async (input) => {
        asked.push(input.context.lang);
        if (failing) {
          throw new AppError('PROVIDER_ERROR');
        }
        return { lang: input.context.lang };
      },
    };
    const languages = { value: 'it' };
    const service = createStatsService({
      client: catalogClient,
      users: { findById: async () => ({ user: { language: languages.value } }) as never },
      indexes: { ensure: async () => undefined },
      revalidate: async () => true,
      now: () => now,
    });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { lang: 'it' });
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { lang: 'it' });
    assert.deepEqual(asked, ['it']);
    languages.value = 'de';
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { lang: 'de' });
    languages.value = 'fr';
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { lang: 'de' }, 'every language but Italian shares the English description');
    assert.deepEqual(asked, ['it', 'de']);
    now += STATS_CATALOG_TTL_MS + 1;
    failing = true;
    languages.value = 'it';
    assert.equal((await fail(service.catalog(sa, access, mcpContext()))).code, 'PROVIDER_ERROR');
    failing = false;
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { lang: 'it' });
    assert.equal(asked.length, 4, 'a failure is not kept');
    assert.equal((await fail(build({ client: null }).catalog(sa, access, mcpContext()))).code, 'STATS_UNAVAILABLE');
    // The copy in memory, without a call: the language asked, else the other one, nothing when none is fresh.
    assert.deepEqual([service.cachedCatalog('it'), service.cachedCatalog('en'), service.cachedCatalog('de')], [{ lang: 'it' }, { lang: 'it' }, { lang: 'it' }]);
    now += STATS_CATALOG_TTL_MS + 1;
    assert.equal(service.cachedCatalog('it'), undefined);
    assert.equal(build().cachedCatalog('it'), undefined);
    assert.equal(asked.length, 4, 'reading the copy asks nobody');
    assert.equal((await fail(build().catalog(principalOf('E' as Role, { groupId: G }), access, context()))).code, 'FORBIDDEN');
  });
});

describe('the description of the layer read outside a query', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const make = (planned: { catalog?: StatsClient['catalog']; client?: StatsClient | null; timeoutMs?: number; now?: () => number } = {}) => {
    const asked: StatsTokenContext[] = [];
    const service = createStatsService({
      client: planned.client === undefined ? { ...client, catalog: planned.catalog ?? (async (input) => (asked.push(input.context), { lang: input.context.lang })) } : planned.client,
      users: { findById: async () => ({ user: { language: 'it-IT' } }) as never },
      indexes: { ensure: async () => undefined },
      revalidate: async () => true,
      now: planned.now ?? (() => NOW),
      ...(planned.timeoutMs === undefined ? {} : { catalogTimeoutMs: planned.timeoutMs }),
    });
    return { service, asked };
  };

  it('is signed for the group, the cluster, the actor and the language of the user, with the whole perimeter and no UM', async () => {
    const { service, asked } = make();
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G, 'cluster7'))!;
    assert.deepEqual(await service.catalogFor(sa, access, SESSION_CREDENTIAL), { lang: 'it' });
    assert.deepEqual(asked[0], { groupId: hex(G), cluster: 'cluster7', actor: { kind: 'user', id: hex(sa.userId), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' });
    assert.deepEqual(await service.catalogFor(sa, access, SESSION_CREDENTIAL), { lang: 'it' });
    assert.equal(asked.length, 1, 'from memory the second time');
  });

  it('signs the way the users are named: `full` unless the MCP asks for `userName`', async () => {
    const { service, asked } = make();
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    await service.catalogFor(sa, access, MCP_CREDENTIAL);
    assert.equal(asked[0]!.userLabels, 'userName');
  });

  it('takes no slot and no count: it answers while the slots of the user and of the group are all taken', async () => {
    const pending: Array<(value: unknown) => void> = [];
    const hold = <T>(): Promise<T> => new Promise<T>((resolve) => void pending.push(resolve as (value: unknown) => void));
    const { service } = make({ client: { ...client, query: () => hold(), catalog: async () => ({ ok: true }) } });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const running = Array.from({ length: STATS_MAX_IN_FLIGHT_PER_USER }, () => service.query(sa, access, {}, context()));
    await tick();
    assert.equal((await fail(service.query(sa, access, {}, context()))).code, 'RATE_LIMITED');
    assert.deepEqual(await service.catalogFor(sa, access, SESSION_CREDENTIAL), { ok: true });
    pending.forEach((release) => release({}));
    await Promise.all(running);
  });

  it('waits for the one read in flight instead of making another, per language, and keeps nothing of a failure', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    let failing = true;
    const { service } = make({
      catalog: async (input) => {
        calls += 1;
        await new Promise<void>((resolve) => void (release = resolve));
        if (failing) {
          throw new AppError('PROVIDER_ERROR');
        }
        return { lang: input.context.lang };
      },
    });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const readers = [service.catalogFor(sa, access, SESSION_CREDENTIAL), service.catalogFor(sa, access, SESSION_CREDENTIAL), service.catalogFor(sa, access, SESSION_CREDENTIAL)];
    await tick();
    await tick();
    assert.equal(calls, 1);
    release();
    for (const reader of readers) {
      assert.equal((await fail(reader)).code, 'PROVIDER_ERROR');
    }
    failing = false;
    const again = service.catalogFor(sa, access, SESSION_CREDENTIAL);
    await tick();
    await tick();
    release();
    assert.deepEqual(await again, { lang: 'it' });
    assert.equal(calls, 2, 'the failure was not kept');
  });

  it('gives up after the time limit and tells the client to stop', async () => {
    let stopped = false;
    const { service } = make({
      timeoutMs: 20,
      catalog: (input) =>
        new Promise((_resolve, reject) => {
          input.signal.addEventListener('abort', () => {
            stopped = true;
            reject(new AppError('PROVIDER_ERROR'));
          });
        }),
    });
    const sa = principalOf('SA', { groupId: G });
    assert.equal((await fail(service.catalogFor(sa, (await accessFor(sa, G))!, SESSION_CREDENTIAL))).code, 'PROVIDER_ERROR');
    assert.equal(stopped, true);
  });

  it('refuses without a service, a role the statistics do not know, or a perimeter with no place, and caps a long one at 1000', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.equal((await fail(make({ client: null }).service.catalogFor(sa, access, SESSION_CREDENTIAL))).code, 'STATS_UNAVAILABLE');
    assert.equal((await fail(make().service.catalogFor(principalOf('E' as Role, { groupId: G }), access, SESSION_CREDENTIAL))).code, 'FORBIDDEN');
    const empty = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [] });
    assert.equal((await fail(make().service.catalogFor(empty, (await accessFor(empty, G))!, SESSION_CREDENTIAL))).code, 'NOT_FOUND');
    const big = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: Array.from({ length: 1200 }, (_, index) => fixtureId('place', index + 1)) });
    const { service, asked } = make();
    await service.catalogFor(big, (await accessFor(big, G))!, SESSION_CREDENTIAL);
    assert.equal((asked[0]!.places as string[]).length, 1000);
  });

  it('reads it again when the copy is older than the time to live, and uses the default language for a user that cannot be read', async () => {
    let now = NOW;
    const asked: StatsTokenContext[] = [];
    const service = createStatsService({
      client: { ...client, catalog: async (input) => (asked.push(input.context), { n: asked.length }) },
      users: { findById: async () => null },
      indexes: { ensure: async () => undefined },
      revalidate: async () => true,
      now: () => now,
    });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.deepEqual(await service.catalogFor(sa, access, SESSION_CREDENTIAL), { n: 1 });
    now += STATS_CATALOG_TTL_MS + 1;
    assert.deepEqual(await service.catalogFor(sa, access, SESSION_CREDENTIAL), { n: 2 });
    assert.deepEqual(asked.map((token) => token.lang), ['it', 'it']);
  });

  it('is warmed for both languages with the context of the system, without a group and without a user', async () => {
    const { service, asked } = make();
    await service.warmCatalog();
    assert.deepEqual(asked.map((token) => [token.lang, token.groupId, token.cluster, token.actor.id, token.actor.role, token.places, token.um, token.userLabels]).sort(), [
      ['en', '0'.repeat(24), null, '0'.repeat(24), 'SA', 'all', false, 'userName'],
      ['it', '0'.repeat(24), null, '0'.repeat(24), 'SA', 'all', false, 'userName'],
    ]);
    assert.deepEqual([service.cachedCatalog('it'), service.cachedCatalog('en')], [{ lang: 'it' }, { lang: 'en' }]);
    await assert.rejects(make({ client: null }).service.warmCatalog(), (error) => error instanceof AppError && error.code === 'STATS_UNAVAILABLE');
  });
});

describe('the guides of the statistics', () => {
  const make = (planned: { guides?: StatsClient['guides']; catalog?: StatsClient['catalog']; client?: StatsClient | null; now?: () => number; language?: string | null } = {}) => {
    const asked: StatsTokenContext[] = [];
    const catalogs: StatsTokenContext[] = [];
    const service = createStatsService({
      client:
        planned.client === undefined
          ? { ...client, catalog: planned.catalog ?? (async (input) => (catalogs.push(input.context), { lang: input.context.lang })), guides: planned.guides ?? (async (input) => (asked.push(input.context), { lang: input.context.lang, guides: [] })) }
          : planned.client,
      users: { findById: async () => (planned.language === null ? null : ({ user: { language: planned.language ?? 'it-IT' } } as never)) },
      indexes: { ensure: async () => undefined },
      revalidate: async () => true,
      now: planned.now ?? (() => NOW),
    });
    return { service, asked, catalogs };
  };

  it('are signed for the group, the cluster, the actor and the language of the user, with the whole perimeter and no UM, and kept per language', async () => {
    const { service, asked } = make();
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G, 'cluster7'))!;
    assert.equal(service.cachedGuides('it'), undefined);
    assert.deepEqual(await service.guidesFor(sa, access, SESSION_CREDENTIAL), { lang: 'it', guides: [] });
    assert.deepEqual(asked[0], { groupId: hex(G), cluster: 'cluster7', actor: { kind: 'user', id: hex(sa.userId), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'stats' });
    assert.deepEqual(await service.guidesFor(sa, access, SESSION_CREDENTIAL), { lang: 'it', guides: [] });
    assert.equal(asked.length, 1, 'from memory the second time');
    // the copy read for the backoffice is never the one the memory gives to the MCP
    assert.equal(service.cachedGuides('it'), undefined);
    // the MCP has its own copy, signed with the user names and the aggregate data of the customers; only the language asked: a guide in the other language is no use, and English is any language but Italian
    assert.deepEqual(await service.guidesFor(sa, access, MCP_CREDENTIAL), { lang: 'it', guides: [] });
    assert.deepEqual(asked[1], { ...asked[0]!, userLabels: 'userName', customerData: 'aggregate' });
    assert.deepEqual([service.cachedGuides('it'), service.cachedGuides('en'), service.cachedGuides('de')], [{ lang: 'it', guides: [] }, undefined, undefined]);
  });

  it('are read once per language at a time, again after the time to live, and nothing of a failure is kept', async () => {
    let now = NOW;
    let calls = 0;
    let release: () => void = () => undefined;
    let failing = true;
    const { service } = make({
      now: () => now,
      guides: async (input) => {
        calls += 1;
        await new Promise<void>((resolve) => void (release = resolve));
        if (failing) {
          throw new AppError('PROVIDER_ERROR');
        }
        return { lang: input.context.lang, guides: [calls] };
      },
    });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const readers = [service.guidesFor(sa, access, SESSION_CREDENTIAL), service.guidesFor(sa, access, SESSION_CREDENTIAL)];
    const settled = Promise.allSettled(readers);
    await new Promise((resolve) => setImmediate(resolve));
    release();
    assert.deepEqual((await settled).map((one) => one.status), ['rejected', 'rejected']);
    assert.equal(calls, 1, 'the second caller waited for the read in flight');
    failing = false;
    const again = service.guidesFor(sa, access, SESSION_CREDENTIAL);
    await new Promise((resolve) => setImmediate(resolve));
    release();
    assert.deepEqual(await again, { lang: 'it', guides: [2] });
    assert.deepEqual(await service.guidesFor(sa, access, SESSION_CREDENTIAL), { lang: 'it', guides: [2] });
    assert.equal(calls, 2);
    now += STATS_CATALOG_TTL_MS + 1;
    assert.equal(service.cachedGuides('it'), undefined);
  });

  it('take no slot, and the same checks as the description of the layer apply', async () => {
    const { service } = make();
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    assert.equal((await fail(make({ client: null }).service.guidesFor(sa, access, SESSION_CREDENTIAL))).code, 'STATS_UNAVAILABLE');
    assert.equal((await fail(service.guidesFor(principalOf('E' as Role, { groupId: G }), access, SESSION_CREDENTIAL))).code, 'FORBIDDEN');
    const empty = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [] });
    assert.equal((await fail(service.guidesFor(empty, (await accessFor(empty, G))!, SESSION_CREDENTIAL))).code, 'NOT_FOUND');
    const unreadable = make({ language: null });
    assert.deepEqual(await unreadable.service.guidesFor(sa, access, SESSION_CREDENTIAL), { lang: 'it', guides: [] });
  });

  it('are warmed together with the description of the layer, for both languages, and kept apart from it', async () => {
    const { service, asked, catalogs } = make();
    await service.warmCatalog();
    assert.deepEqual(asked.map((token) => token.lang).sort(), ['en', 'it']);
    assert.deepEqual([...asked, ...catalogs].map((token) => [token.userLabels, token.customerData]), Array.from({ length: 4 }, () => ['userName', 'aggregate']), 'the warm-up of the layer and of the guides is for the MCP too');
    assert.deepEqual(catalogs.map((token) => token.lang).sort(), ['en', 'it']);
    assert.deepEqual([service.cachedGuides('it'), service.cachedGuides('en')], [{ lang: 'it', guides: [] }, { lang: 'en', guides: [] }]);
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    await service.guidesFor(sa, access, MCP_CREDENTIAL);
    assert.equal(asked.length, 2, 'a user of the MCP is answered from what was warmed');
    await service.guidesFor(sa, access, OAUTH_CREDENTIAL);
    assert.equal(asked.length, 2, 'and so is a grant of OAuth');
    await service.guidesFor(sa, access, SESSION_CREDENTIAL);
    assert.equal(asked.length, 3, 'the backoffice has a copy of its own, read when it is asked for');
  });
});

describe('the statistics service: the named views', () => {
  const views = context({ resource: 'views' });
  const sides = (a: Record<string, unknown>, b: Record<string, unknown>) => ({ view: 'compareWaterfalls', a, b });

  it('calls the resource of the views, with the body as it is, for the query and for its stream', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    const body = { view: 'abc', params: { measure: 'margin' }, period: 'thisMonth' };
    assert.equal(await build().query(sa, access, body, views), answer);
    await build().queryStream(sa, access, body, views, async () => undefined);
    assert.deepEqual(calls.map((call) => [call.resource, call.body]), [['views', body], ['views', body]]);
  });

  it('signs the way the users are named into every token: `full` by default, `userName` when the call asks for it (the MCP), for a view or a query', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    await build().query(sa, access, { view: 'abc' }, views);
    await build().query(sa, access, { view: 'abc' }, { ...views, userLabels: 'userName' });
    await build().query(sa, access, {}, { ...context(), userLabels: 'userName' });
    await build().queryStream(sa, access, { view: 'abc' }, { ...views, userLabels: 'userName' }, async () => undefined);
    assert.deepEqual(calls.map((call) => call.context.userLabels), ['full', 'userName', 'userName', 'userName']);
  });

  it('signs `userName` for a credential of the MCP whatever the context says (defence in depth), and keeps `full` only for a session', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    const token = { kind: 'mcp', id: SESSION } as const;
    const grant = { kind: 'mcpOAuth', grantId: SESSION } as const;
    await build().query(sa, access, {}, context({ credential: token, userLabels: 'full' }));
    await build().query(sa, access, {}, context({ credential: grant, userLabels: 'full' }));
    await build().queryStream(sa, access, {}, context({ credential: token, userLabels: 'full' }), async () => undefined);
    await build().query(sa, access, {}, context({ credential: { kind: 'session', id: SESSION }, userLabels: 'full' }));
    assert.deepEqual(calls.map((call) => call.context.userLabels), ['userName', 'userName', 'userName', 'full']);
    // the data of the customers follows from the credential alone (closed in doubt: a session is the only one that gets `full`)
    assert.deepEqual(calls.map((call) => call.context.customerData), ['aggregate', 'aggregate', 'aggregate', 'full']);
  });

  it('derives the data of the customers from the credential alone: the context has no field for it, and nothing the caller adds changes it', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    calls.length = 0;
    assert.equal(customerDataOf({ kind: 'session', id: SESSION }), 'full');
    assert.equal(customerDataOf({ kind: 'mcp', id: SESSION }), 'aggregate');
    assert.equal(customerDataOf({ kind: 'mcpOAuth', grantId: SESSION }), 'aggregate');
    // a field of the context that a caller smuggled in is not read
    await build().query(sa, access, {}, { ...context({ credential: MCP_CREDENTIAL }), customerData: 'full' } as StatsQueryContext);
    await build().query(sa, access, {}, { ...context({ credential: OAUTH_CREDENTIAL }), customerData: 'full' } as StatsQueryContext);
    await build().query(sa, access, {}, { ...context(), customerData: 'aggregate' } as StatsQueryContext);
    await build().exportStream(sa, access, { format: 'csv', query: {} } as never, { ...context({ credential: MCP_CREDENTIAL }), customerData: 'full' } as StatsExportContext, async () => undefined);
    assert.deepEqual([...calls.map((call) => call.context.customerData), exports.at(-1)!.context.customerData], ['aggregate', 'aggregate', 'full', 'aggregate']);
    assert.ok(calls.every((call) => !(call.context.userLabels === 'full' && call.context.customerData === 'aggregate')), 'aggregate never goes with the full names');
  });

  it('checks the places of a view of one period with a `reference` against the perimeter, as it does without it', async () => {
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });
    const access = (await accessFor(ca, G))!;
    calls.length = 0;
    await build().query(ca, access, { view: 'placeHours', reference: 'previous', places: [hex(p1)] }, views);
    assert.deepEqual(calls.map((call) => call.context.places), [[hex(p1)]]);
    assert.equal((await fail(build().query(ca, access, { view: 'placeHours', reference: 'previous', places: [hex(fixtureId('place', 9))] }, views))).code, 'NOT_FOUND');
    assert.equal(calls.length, 1, 'nothing outside the perimeter reached the service');
  });

  it('reads the places of a view of one period at the top level, and of a view of two sides in both, against the perimeter, with `open` set by the side that names none', async () => {
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2] });
    const access = (await accessFor(ca, G))!;
    calls.length = 0;
    await build().query(ca, access, { view: 'abc', places: [hex(p2)] }, views);
    await build().query(ca, access, sides({ places: [hex(p1)] }, { places: [hex(p2)] }), views);
    await build().query(ca, access, sides({ places: [hex(p1)] }, {}), views);
    await build().query(ca, access, { view: 'abc' }, views);
    assert.deepEqual(
      calls.map((call) => call.context.places),
      [[hex(p2)], [hex(p1), hex(p2)], [hex(p1), hex(p2)], [hex(p1), hex(p2)]],
    );
    const fewer = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: [p1, p2, p3] });
    calls.length = 0;
    await build().query(fewer, (await accessFor(fewer, G))!, sides({ places: [hex(p1)] }, { places: [hex(p1)] }), views);
    assert.deepEqual(calls[0]!.context.places, [hex(p1)]);
    for (const body of [{ view: 'abc', places: [hex(fixtureId('place', 9))] }, sides({ places: [hex(p1)] }, { places: [hex(fixtureId('place', 9))] }), sides({ places: [hex(fixtureId('place', 9))] }, {}), sides({}, { places: [hex(fixtureId('place', 9))] })]) {
      assert.equal((await fail(build().query(ca, access, body, views))).code, 'NOT_FOUND');
    }
    assert.equal(calls.length, 1, 'nothing outside the perimeter reached the service');
  });

  it('reports on a.places and b.places when a side is open on a perimeter of more than 1000 places, and on places for one period', async () => {
    const ids = Array.from({ length: 1002 }, (_unused, n) => fixtureId('place', n + 1));
    const ca = principalOf('CA', { groupId: G, companyIds: [fixtureId('company', 1)], placeIds: ids });
    const access = (await accessFor(ca, G))!;
    const two = await fail(build().query(ca, access, sides({ places: [hex(p1)] }, {}), views));
    assert.deepEqual([two.code, two.status, two.details], ['VALIDATION_ERROR', 422, [{ field: 'a.places', issue: 'tooMany' }, { field: 'b.places', issue: 'tooMany' }]]);
    const one = await fail(build().query(ca, access, { view: 'abc' }, views));
    assert.deepEqual(one.details, [{ field: 'places', issue: 'tooMany' }]);
  });

  it('counts with the queries of the user and of his group, and gives the slot back whatever happens', async () => {
    const pending: Array<(value: unknown) => void> = [];
    const slow: StatsClient = { ...client, query: () => new Promise((resolve) => void pending.push(resolve)) };
    const service = build({ client: slow });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const running = Array.from({ length: STATS_MAX_IN_FLIGHT_PER_USER }, () => service.query(sa, access, { view: 'abc' }, views));
    await new Promise((resolve) => setImmediate(resolve));
    const refused = await fail(service.query(sa, access, { view: 'abc' }, views));
    assert.deepEqual([refused.code, refused.status, refused.headers['Retry-After']], ['RATE_LIMITED', 429, '1']);
    // A query of the same user counts together with the views.
    assert.equal((await fail(service.query(sa, access, {}, context()))).code, 'RATE_LIMITED');
    pending.forEach((resolve) => resolve(answer));
    await Promise.all(running);
    const group = Array.from({ length: STATS_MAX_IN_FLIGHT_PER_GROUP }, (_unused, n) => {
      const user = principalOf('SA', { groupId: G, userId: fixtureId('user', 700 + n) });
      return accessFor(user, G).then((own) => service.query(user, own!, { view: 'abc' }, views));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const late = principalOf('SA', { groupId: G, userId: fixtureId('user', 799) });
    const blocked = await fail(service.query(late, (await accessFor(late, G))!, { view: 'abc' }, views));
    assert.deepEqual([blocked.code, blocked.status], ['RATE_LIMITED', 429]);
    pending.forEach((resolve) => resolve(answer));
    await Promise.all(group);
  });

  it('has no export: asking one of a view is a defect of the caller, never a call of the service', async () => {
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    exports.length = 0;
    await assert.rejects(build().export(sa, access, exportBody(), views as StatsExportContext), /cannot be exported/);
    await assert.rejects(build().exportStream(sa, access, exportBody(), views as StatsExportContext, async () => undefined), /cannot be exported/);
    assert.equal(exports.length, 0);
  });

  it('refuses the export of a view before taking any slot or issuing any token: it answers even when every slot of the user is taken, and takes none', async () => {
    const pending: Array<(value: unknown) => void> = [];
    const slow: StatsClient = { ...client, query: () => new Promise((resolve) => void pending.push(resolve)) };
    const service = build({ client: slow });
    const sa = principalOf('SA', { groupId: G });
    const access = (await accessFor(sa, G))!;
    const running = Array.from({ length: STATS_MAX_IN_FLIGHT_PER_USER }, () => service.query(sa, access, { view: 'abc' }, views));
    await new Promise((resolve) => setImmediate(resolve));
    ensured.length = 0;
    // With the slots all taken a guard placed after them would answer RATE_LIMITED, not the defect of the caller.
    await assert.rejects(service.export(sa, access, exportBody(), views as StatsExportContext), /cannot be exported/);
    await assert.rejects(service.exportStream(sa, access, exportBody(), views as StatsExportContext, async () => undefined), /cannot be exported/);
    assert.equal(ensured.length, 0);
    pending.forEach((resolve) => resolve(answer));
    await Promise.all(running);
    // Nothing was taken by the refusals: the user can fill his slots again.
    const again = Array.from({ length: STATS_MAX_IN_FLIGHT_PER_USER }, () => service.query(sa, access, { view: 'abc' }, views));
    await new Promise((resolve) => setImmediate(resolve));
    pending.forEach((resolve) => resolve(answer));
    await Promise.all(again);
  });
});

describe('the copies of the layer and of the guides in memory: one per language and data of the customers', () => {
  /** A service whose service-side reads are counted by the data of the customers the token says. */
  const make = () => {
    const reads: Array<[string, string, string]> = [];
    const service = createStatsService({
      client: {
        ...client,
        catalog: async (input) => (reads.push(['catalog', input.context.lang, input.context.customerData]), { kind: 'catalog', customerData: input.context.customerData }),
        guides: async (input) => (reads.push(['guides', input.context.lang, input.context.customerData]), { kind: 'guides', customerData: input.context.customerData }),
      },
      users: { findById: async () => ({ user: { language: 'it' } }) as never },
      indexes: { ensure: async () => undefined },
      revalidate: async () => true,
      now: () => NOW,
    });
    return { service, reads };
  };
  const sa = principalOf('SA', { groupId: G });

  it('never serves to the MCP what was read for the backoffice, in either order, for the layer and for the guides', async () => {
    const access = (await accessFor(sa, G))!;
    // the backoffice first: nothing is in memory for the MCP afterwards
    const first = make();
    assert.deepEqual(await first.service.catalogFor(sa, access, SESSION_CREDENTIAL), { kind: 'catalog', customerData: 'full' });
    assert.deepEqual(await first.service.guidesFor(sa, access, SESSION_CREDENTIAL), { kind: 'guides', customerData: 'full' });
    assert.deepEqual([first.service.cachedCatalog('it'), first.service.cachedCatalog('en'), first.service.cachedGuides('it')], [undefined, undefined, undefined]);
    assert.deepEqual(await first.service.catalogFor(sa, access, MCP_CREDENTIAL), { kind: 'catalog', customerData: 'aggregate' });
    assert.deepEqual(await first.service.guidesFor(sa, access, OAUTH_CREDENTIAL), { kind: 'guides', customerData: 'aggregate' });
    assert.deepEqual(first.service.cachedCatalog('it'), { kind: 'catalog', customerData: 'aggregate' });
    assert.deepEqual(first.service.cachedGuides('it'), { kind: 'guides', customerData: 'aggregate' });
    assert.equal(first.reads.length, 4);
    // and the copy of the backoffice is still its own, not the MCP one
    assert.deepEqual(await first.service.catalogFor(sa, access, SESSION_CREDENTIAL), { kind: 'catalog', customerData: 'full' });
    assert.equal(first.reads.length, 4, 'from memory');
    // the MCP first: the backoffice is not given the copy without the customers
    const second = make();
    await second.service.warmCatalog();
    assert.deepEqual(second.reads.map(([, , customerData]) => customerData), ['aggregate', 'aggregate', 'aggregate', 'aggregate']);
    assert.deepEqual(await second.service.catalogFor(sa, access, SESSION_CREDENTIAL), { kind: 'catalog', customerData: 'full' });
    assert.deepEqual(await second.service.guidesFor(sa, access, SESSION_CREDENTIAL), { kind: 'guides', customerData: 'full' });
    assert.equal(second.reads.length, 6);
    assert.deepEqual(second.service.cachedCatalog('it'), { kind: 'catalog', customerData: 'aggregate' });
  });

  it('keeps the copy that a call fills by the data of the customers its own token says', async () => {
    const access = (await accessFor(sa, G))!;
    const { service, reads } = make();
    // a read of a statistics call of the backoffice fills the copy of the backoffice
    assert.deepEqual(await service.catalog(sa, access, context()), { kind: 'catalog', customerData: 'full' });
    assert.equal(service.cachedCatalog('it'), undefined, 'a call of the backoffice never fills the copy of the MCP');
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { kind: 'catalog', customerData: 'aggregate' });
    assert.deepEqual(service.cachedCatalog('it'), { kind: 'catalog', customerData: 'aggregate' });
    assert.deepEqual(await service.catalog(sa, access, context()), { kind: 'catalog', customerData: 'full' });
    assert.deepEqual(await service.catalog(sa, access, mcpContext()), { kind: 'catalog', customerData: 'aggregate' });
    assert.equal(reads.length, 2);
  });
});
