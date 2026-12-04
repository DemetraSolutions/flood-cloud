import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ActivityEntry } from '../../src/shared/activity-log/activity-log.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { crmPathsOf, CRM_RESOURCES, CRM_SEGMENT } from '../../src/modules/crm/crm.resources.ts';
import { createCrmService, filtersSummaryOf } from '../../src/modules/crm/crm.service.ts';
import type { CrmContext } from '../../src/modules/crm/crm.service.ts';
import type { StatsClient, StatsExportInput, StatsQueryInput, StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import { createStatsService, isCrmRole } from '../../src/modules/stats/stats.service.ts';
import type { StatsQueryContext, StatsRevalidate } from '../../src/modules/stats/stats.service.ts';
import type { StatsTokenContext } from '../../src/modules/stats/stats-token.ts';
import type { Permission } from '../../src/shared/security/rbac/permissions.ts';
import { ROLE_CEILING } from '../../src/shared/security/rbac/policy.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 1);
const [p1, p2] = [fixtureId('place', 1), fixtureId('place', 2)];
const hex = (id: { toHexString(): string }): string => id.toHexString();
const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const SESSION = fixtureId('user', 900);
const client = { requestId: 'req-1', ip: '203.0.113.9', userAgent: null };
const SEARCH = 'SECRETSEARCH';

/** The service of the CRM over the real service of the statistics (its guard, its slots, its token) and a client that records what it is asked. */
function build(overrides: { months?: number | null; revalidate?: StatsRevalidate; lines?: () => AsyncIterable<StatsStreamLine>; file?: Buffer; rows?: number; hold?: Promise<void>; recordFails?: unknown } = {}) {
  const calls: Array<StatsQueryInput & { exporting: boolean }> = [];
  const entries: ActivityEntry[] = [];
  const revalidations: StatsTokenContext[] = [];
  const logged: Array<[string, unknown]> = [];
  const lines = overrides.lines ?? ((): AsyncIterable<StatsStreamLine> => (async function* () {
    yield { type: 'result', data: 1, raw: Buffer.from('{"type":"result","data":1}') } as const;
  })());
  const fake: StatsClient = {
    query: async (input) => {
      calls.push({ ...input, exporting: false });
      await overrides.hold;
      return { rows: 1 };
    },
    queryStream: async (input) => (calls.push({ ...input, exporting: false }), lines()),
    exportFile: async (input: StatsExportInput) => (calls.push({ ...input, exporting: true }), { contentType: 'text/csv; charset=utf-8', body: overrides.file ?? Buffer.from('h\nA\nB\n'), ...(overrides.rows === undefined ? {} : { rows: overrides.rows }) }),
    exportStream: async (input: StatsExportInput) => (calls.push({ ...input, exporting: true }), lines()),
    queryPlain: async (input) => (calls.push({ ...input, exporting: false }), { eligible: [] }),
    catalog: async () => ({}),
    guides: async () => ({}),
  };
  const stats = createStatsService({
    client: fake,
    users: { findById: async () => ({ user: { language: 'it' } }) as never },
    indexes: { ensure: async () => undefined },
    revalidate: async ({ token }) => {
      revalidations.push(token);
      return (await overrides.revalidate?.({ credential: { kind: 'session', id: SESSION }, userId: SESSION, token })) ?? true;
    },
    now: () => NOW,
  });
  const months = overrides.months === undefined ? 12 : overrides.months;
  const service = createCrmService({
    stats,
    groups: { findById: async () => (months === null ? null : ({ group: { statsSettings: { crmProfilingMonths: months } } } as never)) },
    tagging: { prepare: async (_principal, _access, query) => ({ body: { ...query }, earned: new Map() }) },
    earned: { finalize: async (_principal, _access, _sent, data) => data },
    activityLog: { record: async (entry) => (overrides.recordFails === undefined ? void entries.push(entry) : Promise.reject(overrides.recordFails)) },
    logger: { error: (message: string, fields?: unknown) => void logged.push([message, fields]) },
  });
  return { service, stats, calls, entries, revalidations, logged };
}
const context = (): CrmContext => ({ signal: new AbortController().signal, credential: { kind: 'session', id: SESSION }, client });
const fail = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};
const without = (...removed: Permission[]) => new Set([...ROLE_CEILING.SA].filter((permission) => !removed.includes(permission)));
const sa = (permissions?: ReadonlySet<Permission>) => principalOf('SA', { groupId: G, ...(permissions === undefined ? {} : { permissions }) });
const EXPORT = { format: 'csv' as const, query: { filters: { search: SEARCH, segment: 'x' } } };

describe('the resources and the paths of the CRM', () => {
  it('has the four resources, a segment, and for each the path of its stream and of its streamed export on the service', () => {
    assert.deepEqual([...CRM_RESOURCES], ['customers', 'customer', 'overview', 'birthdays']);
    assert.equal(CRM_SEGMENT, 'crm');
    for (const resource of CRM_RESOURCES) {
      assert.deepEqual(crmPathsOf(resource), { stream: `/internal/v1/crm/${resource}/stream`, exportStream: `/internal/v1/crm/${resource}/export/stream` });
    }
  });
});

describe('the CRM service: the call to the statistics', () => {
  it('goes through the guard of the statistics with a CRM token: the family, no UM, the inclusions the backend decides from the permissions and the window of the group', async () => {
    for (const [permissions, contactData, margin] of [[undefined, true, true], [without('contacts:read'), false, true], [without('stats:read'), true, false], [without('contacts:read', 'stats:read'), false, false]] as const) {
      const { service, calls } = build({ months: 24 });
      const principal = sa(permissions);
      assert.deepEqual(await service.query(principal, (await accessFor(principal, G, 'cluster7'))!, 'customers', { places: [] }, context()), { rows: 1 });
      assert.deepEqual(calls[0]!.context, { groupId: hex(G), cluster: 'cluster7', actor: { kind: 'user', id: hex(principal.userId), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'full', customerData: 'full', family: 'crm', crm: { contactData, margin, profilingMonths: 24 } });
      assert.equal(calls[0]!.path, '/internal/v1/crm/customers/stream');
    }
  });

  it('names the stream path for the four calls, and the export path for the two exports', async () => {
    const { service, calls } = build();
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    await service.query(principal, access, 'overview', {}, context());
    await service.queryStream(principal, access, 'customer', {}, context(), async (lines) => void (await lines[Symbol.asyncIterator]().next()));
    await service.export(principal, access, 'birthdays', EXPORT, context());
    await service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => void (await lines[Symbol.asyncIterator]().next()));
    assert.deepEqual(calls.map((call) => [call.path, call.exporting]), [['/internal/v1/crm/overview/stream', false], ['/internal/v1/crm/customer/stream', false], ['/internal/v1/crm/birthdays/export/stream', true], ['/internal/v1/crm/customers/export/stream', true]]);
  });

  it('is the perimeter of the statistics: a company administrator and a place administrator get their places, and a place outside is a 404 that never reaches the service', async () => {
    const { service, calls } = build();
    const pa = principalOf('PA', { groupId: G, placeIds: [p1, p2] });
    const access = (await accessFor(pa, G))!;
    await service.query(pa, access, 'customers', { places: [hex(p2)] }, context());
    assert.deepEqual(calls[0]!.context.places, [hex(p2)]);
    const error = await fail(service.query(pa, access, 'customers', { places: [hex(fixtureId('place', 9))] }, context()));
    assert.deepEqual([error.code, error.status], ['NOT_FOUND', 404]);
    assert.equal(calls.length, 1);
  });

  it('refuses the PSA and a dealer even if a route let them in, without calling the service: the roles of the CRM are SA, CA and PA', async () => {
    assert.deepEqual(['PSA', 'D', 'SA', 'CA', 'PA', 'E'].map(isCrmRole), [false, false, true, true, true, false]);
    for (const role of ['PSA', 'D'] as const) {
      const { service, calls } = build();
      const principal = principalOf(role, { dealerGroupIds: [G] });
      const error = await fail(service.query(principal, (await accessFor(principal, G))!, 'customers', {}, context()));
      assert.deepEqual([error.code, error.status], ['FORBIDDEN', 403], role);
      assert.equal(calls.length, 0);
    }
  });

  it('is 404 when the group is gone, before anything is asked of the service', async () => {
    const { service, calls } = build({ months: null });
    const principal = sa();
    assert.equal((await fail(service.query(principal, (await accessFor(principal, G))!, 'customers', {}, context()))).code, 'NOT_FOUND');
    assert.equal(calls.length, 0);
  });

  it('never signs UM for a CRM call, even when the statistics service is given an elevation that is in force', async () => {
    const { stats, calls } = build();
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const crm = { contactData: false, margin: false, profilingMonths: 12, paths: crmPathsOf('customers') };
    const elevated: StatsQueryContext = { signal: new AbortController().signal, credential: { kind: 'session', id: SESSION }, umUntil: new Date(NOW + 60_000), userLabels: 'full' };
    await stats.query(principal, access, {}, { ...elevated, crm });
    await stats.query(principal, access, {}, elevated);
    assert.deepEqual(calls.map((call) => [call.context.family, call.context.um]), [['crm', false], ['stats', true]]);
  });

  it('asks the revalidation about the token of the CRM before the answer goes out, and a no is a 401 with the answer thrown away', async () => {
    const { service, revalidations, stats } = build({ revalidate: async () => false });
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    assert.equal((await fail(service.query(principal, access, 'customers', {}, context()))).code, 'UNAUTHENTICATED');
    assert.equal(revalidations[0]!.family, 'crm');
    assert.deepEqual(revalidations[0]!.crm, { contactData: true, margin: true, profilingMonths: 12 });
    assert.ok(stats);
  });

  it('gives the slots back, and shares them with the statistics (the same guard)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { service, stats } = build({ hold: gate });
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const running = [service.query(principal, access, 'customers', {}, context()), stats.query(principal, access, {}, { signal: new AbortController().signal, credential: { kind: 'session', id: SESSION }, umUntil: null, userLabels: 'full' })];
    await new Promise((resolve) => setTimeout(resolve, 10));
    for (const attempt of [service.query(principal, access, 'overview', {}, context()), stats.query(principal, access, {}, { signal: new AbortController().signal, credential: { kind: 'session', id: SESSION }, umUntil: null, userLabels: 'full' })]) {
      assert.deepEqual([(await fail(attempt)).code, 'RATE_LIMITED'], ['RATE_LIMITED', 'RATE_LIMITED']);
    }
    release();
    await Promise.all(running);
    assert.equal(await service.query(principal, access, 'overview', {}, context()).then(() => 'free'), 'free');
  });
});

describe('the CRM service: the trace of an export', () => {
  it('writes the entry of the directory and of the birthdays with the format, the data rows, the names of the filters and nothing of their values', async () => {
    const { service, entries } = build({ file: Buffer.from('name;visits\nA;1\nB;2\nC;3'), rows: 3 });
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    for (const resource of ['customers', 'birthdays'] as const) {
      const file = await service.export(principal, access, resource, EXPORT, context());
      assert.equal(file.body.toString(), 'name;visits\nA;1\nB;2\nC;3');
    }
    assert.deepEqual(entries.map((entry) => [entry.action, entry.category, entry.outcome, entry.metadata, entry.requestId, entry.ip, entry.resource, entry.groupId?.toHexString(), entry.actor.id?.toHexString()]), [
      ['crm.customersExported', 'data', 'success', { format: 'csv', rows: 3, complete: true, filters: 'search,segment' }, 'req-1', '203.0.113.9', { type: 'crm' }, hex(G), hex(principal.userId)],
      ['crm.birthdaysExported', 'data', 'success', { format: 'csv', rows: 3, complete: true, filters: 'search,segment' }, 'req-1', '203.0.113.9', { type: 'crm' }, hex(G), hex(principal.userId)],
    ]);
    assert.ok(!JSON.stringify(entries).includes(SEARCH));
  });

  it('takes the rows from what the service says, null when it says nothing, and omits the address when there is none', async () => {
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    for (const [rows, expected] of [[0, 0], [5, 5], [undefined, null]] as const) {
      const { service, entries } = build({ ...(rows === undefined ? {} : { rows }) });
      await service.export(principal, access, 'customers', EXPORT, { ...context(), client: { requestId: 'r', ip: null, userAgent: null } });
      assert.deepEqual([entries[0]!.metadata!['rows'], 'ip' in entries[0]!], [expected, false]);
    }
  });

  it('writes nothing for the overview, and nothing when the export is refused', async () => {
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const { service, entries } = build();
    await service.export(principal, access, 'overview', EXPORT, context());
    assert.deepEqual(entries, []);
    const refused = build({ revalidate: async () => false });
    assert.equal((await fail(refused.service.export(principal, access, 'customers', EXPORT, context()))).code, 'UNAUTHENTICATED');
    assert.deepEqual(refused.entries, []);
  });

  const chunk = (text: string): StatsStreamLine => ({ type: 'fileChunk', base64: Buffer.from(Buffer.from(text).toString('base64')), bytes: Buffer.byteLength(text), raw: Buffer.from('x') });
  const streamOf = (...lines: StatsStreamLine[]) => () => (async function* () { yield* lines; })();
  const start: StatsStreamLine = { type: 'fileStart', contentType: 'text/csv; charset=utf-8', raw: Buffer.from('s') };
  const end = (bytes: number, rows?: number): StatsStreamLine => ({ type: 'fileEnd', bytes, ...(rows === undefined ? {} : { rows }), raw: Buffer.from('e') });

  it('takes the rows of a streamed file from its end line, passes every line on unchanged, and writes the entry when the stream has ended', async () => {
    const { service, entries } = build({ lines: streamOf({ type: 'progress', done: 0, total: 1 }, start, chunk('h\nA\nB'), chunk('\nC\n'), chunk(''), end(10, 3)) });
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const seen: string[] = [];
    await service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => {
      for await (const line of lines) {
        seen.push(line.type);
      }
      assert.deepEqual(entries, [], 'nothing is written while the stream is open');
    });
    assert.deepEqual(seen, ['progress', 'fileStart', 'fileChunk', 'fileChunk', 'fileChunk', 'fileEnd']);
    assert.deepEqual(entries.map((entry) => entry.metadata), [{ format: 'csv', rows: 3, complete: true, filters: 'search,segment' }]);
  });

  it('writes complete: false when the stream ended without its end line or the relay stopped early, and still writes it when the relay throws', async () => {
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const cut = build({ lines: streamOf(start, chunk('h\nA\nB\n')) });
    await cut.service.exportStream(principal, access, 'birthdays', EXPORT, context(), async (lines) => void (await Array.fromAsync(lines)));
    assert.deepEqual(cut.entries.map((entry) => [entry.action, entry.metadata!['rows'], entry.metadata!['complete']]), [['crm.birthdaysExported', null, false]]);
    const early = build({ lines: streamOf(start, chunk('h\nA\n'), chunk('B\n'), end(7, 2)) });
    await early.service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => {
      for await (const line of lines) {
        if (line.type === 'fileChunk') {
          return;
        }
      }
    });
    assert.deepEqual(early.entries.map((entry) => [entry.metadata!['rows'], entry.metadata!['complete']]), [[null, false]]);
    const idle = build({ lines: streamOf(start, chunk('h\nA\n'), end(4)) });
    assert.equal((await fail(idle.service.exportStream(principal, access, 'customers', EXPORT, context(), async () => Promise.reject(new Error('the client left'))))).message, 'the client left');
    assert.deepEqual(idle.entries, [], 'the relay took nothing: nothing went out');
    const broken = build({ lines: streamOf(start, chunk('h\nA\n'), end(4)) });
    const error = await fail(
      broken.service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => {
        await lines[Symbol.asyncIterator]().next();
        throw new Error('the client left');
      }),
    );
    assert.equal(error.message, 'the client left');
    assert.deepEqual(broken.entries.map((entry) => [entry.metadata!['rows'], entry.metadata!['complete']]), [[null, false]], 'the file had started: it is on the record');
  });

  it('writes nothing when nothing of the file went out: a refusal before the stream, an error line first, and the overview', async () => {
    const principal = sa();
    const access = (await accessFor(principal, G))!;
    const first = build({ lines: streamOf({ type: 'progress', done: 0, total: 1 }, { type: 'error', error: new AppError('STATS_TOO_HEAVY') }) });
    await first.service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => void (await Array.fromAsync(lines)));
    assert.deepEqual(first.entries, []);
    const refused = build({ months: null });
    assert.equal((await fail(refused.service.exportStream(principal, access, 'customers', EXPORT, context(), async () => undefined))).code, 'NOT_FOUND');
    assert.deepEqual(refused.entries, []);
    const overview = build({ lines: streamOf(start, chunk('a\nb\n'), end(4)) });
    await overview.service.exportStream(principal, access, 'overview', EXPORT, context(), async (lines) => void (await Array.fromAsync(lines)));
    assert.deepEqual(overview.entries, []);
  });
});

describe('the CRM service: a trace that cannot be written', () => {
  const principal = sa();
  const start: StatsStreamLine = { type: 'fileStart', contentType: 'text/csv; charset=utf-8', raw: Buffer.from('s') };
  const streamOf = (...lines: StatsStreamLine[]) => () => (async function* () { yield* lines; })();

  it('reports the failure by its kind and still propagates the error of the stream that was being propagated, never the one of the log', async () => {
    const access = (await accessFor(principal, G))!;
    for (const [failure, name] of [[new TypeError('secret detail'), 'TypeError'], ['plain', 'string']] as const) {
      const { service, logged } = build({ lines: streamOf(start), recordFails: failure });
      const error = await fail(
        service.exportStream(principal, access, 'customers', EXPORT, context(), async (lines) => {
          await lines[Symbol.asyncIterator]().next();
          throw new Error('the client left');
        }),
      );
      assert.equal(error.message, 'the client left');
      assert.deepEqual(logged, [['the entry of the export of a CRM list could not be written', { errorName: name }]]);
    }
  });

  it('gives the file all the same when the entry of a plain export cannot be written, and says so in the log', async () => {
    const { service, logged } = build({ recordFails: new Error('down') });
    const file = await service.export(principal, (await accessFor(principal, G))!, 'customers', EXPORT, context());
    assert.equal(file.body.toString(), 'h\nA\nB\n');
    assert.equal(logged.length, 1);
    assert.ok(!JSON.stringify(logged).includes('down'));
  });
});

describe('the summary of the filters of an export', () => {
  it('lists the names of the filters, sorted, and never a value', () => {
    assert.equal(filtersSummaryOf({ filters: { segment: 'champions', search: 'Mario', minVisits: 3, hasCard: false } }), 'hasCard,minVisits,search,segment');
    assert.equal(filtersSummaryOf({ filters: { b: 1, a: 2 } }), 'a,b');
  });

  it('is empty when there are no filters, when they are not an object, and leaves out a name that is not a plain short name', () => {
    for (const query of [{}, { filters: null }, { filters: [] }, { filters: 'x' }, { filters: 5 }, { filters: {} }]) {
      assert.equal(filtersSummaryOf(query), '', JSON.stringify(query));
    }
    assert.equal(filtersSummaryOf({ filters: { 'Mario Rossi': 1, 'a-b': 2, ['x'.repeat(41)]: 3, ok_1: 4, 'sub.field': 5, '': 6 } }), 'ok_1,sub.field');
    assert.equal(filtersSummaryOf(Object.create({ filters: { inherited: true } }) as Record<string, unknown>), '', 'only an own member counts');
  });

  it('is cut at 200 characters', () => {
    const filters = Object.fromEntries(Array.from({ length: 30 }, (_unused, n) => [`filter_name_${String(n).padStart(2, '0')}`, true]));
    assert.equal(filtersSummaryOf({ filters }).length, 200);
  });
});
