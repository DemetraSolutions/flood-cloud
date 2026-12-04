import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { frozenSet } from '../../src/shared/security/frozen.ts';
import { ROLE_CEILING } from '../../src/shared/security/rbac/policy.ts';
import type { Permission } from '../../src/shared/security/rbac/permissions.ts';
import { canUseCustomerTrends } from '../../src/shared/security/rbac/customer-trends.ts';
import type { StatsCredential, StatsQueryContext } from '../../src/modules/stats/stats.service.ts';
import type { StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import { SEGMENT_LIBRARY, TAG_LIBRARY } from '../../src/modules/crm/crm.library.ts';
import { TRENDS_MONTHS, TRENDS_SECTIONS, createCustomerTrends } from '../../src/modules/crm/crm.trends.ts';
import type { CustomerTrendsDeps } from '../../src/modules/crm/crm.trends.ts';
import { TRENDS_MAX_SEGMENTS, TRENDS_MAX_TAGS, chooseSegments, chooseTags } from '../../src/modules/crm/crm.trends.sets.ts';
import type { SetFlags } from '../../src/modules/crm/crm.trends.sets.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fakeCrmRepository, storedTag } from '../helpers/crm-fakes.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';
import { memoryLogger } from '../helpers/app.ts';

const G = fixtureId('group', 1);
const hex = (document: Document): string => (document['_id'] as ObjectId).toHexString();
const filterOf = (condition: Record<string, unknown>) => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });
const VISITS = filterOf({ measure: 'visits', operator: 'gte', value: 3, window: 'window' });
const POINTS = filterOf({ measure: 'points', operator: 'gte', value: 100 });
const CHAMPIONS = filterOf({ measure: 'rfmSegment', operator: 'in', value: ['champions'] });
const INVALID = filterOf({ measure: 'visits', operator: 'gte', value: -5, window: 'window' });
const MARGIN = filterOf({ measure: 'margin', operator: 'gte', value: 10, window: 'window' });
const FLAGS: SetFlags = { contactData: true, margin: true, profilingMonths: 12 };

/** An id that sorts by `at` (the creation order). */
const idAt = (at: number): ObjectId => new ObjectId(at.toString(16).padStart(24, '0'));
const manualTag = (at: number, overrides: Document = {}): Document => storedTag({ _id: idAt(at), name: `Tag ${String(at)}`, ...overrides });
const autoTag = (at: number, filter: unknown = VISITS, overrides: Document = {}): Document =>
  storedTag({ _id: idAt(at), name: `Auto ${String(at)}`, kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter, usesContactData: false }, ...overrides });
const segment = (at: number, filter: unknown = CHAMPIONS, overrides: Document = {}): Document => ({ _id: idAt(at), name: `Segment ${String(at)}`, nameLower: `segment ${String(at)}`, description: 'Never leaves', filter, usesContactData: false, usesMargin: false, template: null, ...overrides });

const without = (...removed: Permission[]) => frozenSet([...ROLE_CEILING.SA].filter((permission) => !removed.includes(permission)));
const SA = principalOf('SA', { groupId: G });
const MCP_CREDENTIAL: StatsCredential = { kind: 'mcp', id: fixtureId('user', 5) };

interface Seen {
  bodies: unknown[];
  contexts: StatsQueryContext[];
  streams: number;
  /** The calls of the check of the places: the ids and the company asked for. */
  known: Array<[readonly string[], string | null]>;
}

async function build(options: { tags?: Document[]; segments?: Document[]; months?: number | null; answer?: unknown; streamed?: StatsStreamLine[]; known?: readonly string[] } = {}) {
  const seen: Seen = { bodies: [], contexts: [], streams: 0, known: [] };
  const { logger, events } = memoryLogger();
  const repository = fakeCrmRepository({ listTags: async () => options.tags ?? [], listSegments: async () => options.segments ?? [] });
  const deps: CustomerTrendsDeps = {
    stats: {
      query: async (_p, _a, body, context) => {
        seen.bodies.push(body);
        seen.contexts.push(context);
        return options.answer;
      },
      queryStream: async (_p, _a, body, context, relay) => {
        seen.bodies.push(body);
        seen.contexts.push(context);
        seen.streams += 1;
        await relay(
          (async function* () {
            yield* options.streamed ?? [];
          })(),
        );
      },
    },
    groups: { findById: async () => (options.months === null ? null : ({ group: { statsSettings: { crmProfilingMonths: options.months ?? 12 } } } as never)) },
    repository,
    places: {
      known: async (_p, _a, ids, companyId) => {
        seen.known.push([ids, companyId]);
        return options.known ?? ids;
      },
    },
    logger,
  };
  const trends = createCustomerTrends(deps);
  const access = (await accessFor(SA, G))!;
  const call = (credential: StatsCredential = MCP_CREDENTIAL) => ({ signal: new AbortController().signal, credential });
  return { trends, seen, events, access, call };
}

const BASE = { section: 'overview', to: '2026-11', months: 3 };
const META = { period: { from: '2026-09', to: '2026-11' }, window: { from: '2025-12-01', to: '2026-11-30', months: 12 }, horizon: 'history', historyFrom: '2010-01-01', dataSince: '2024-01', places: [hex({ _id: idAt(1) })], minCustomers: 10, amountsRoundedTo: 10 };
const details = (error: unknown): Array<[string, string]> => ((error as AppError).details ?? []).map((detail) => [detail.field, detail.issue]);
const failureOf = (work: () => unknown): AppError => {
  try {
    work();
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};
const failureOfAsync = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};

describe('who may use the trends', () => {
  it('needs the permission that opens the customers section of the backoffice', async () => {
    const { trends } = await build();
    assert.equal(trends.available(SA), true);
    assert.equal(canUseCustomerTrends(SA), true);
    assert.equal(trends.available(principalOf('SA', { groupId: G, permissions: without('crm:read') })), false);
    assert.equal(trends.available(principalOf('PSA')), false);
    assert.equal(trends.available(principalOf('E', { groupId: G })), false);
  });

  it('describes a rigid tool: a closed list of sections and of lengths, ids only for the sets, and no member that is not listed', async () => {
    const { trends } = await build();
    const definition = trends.definition();
    const input = definition.inputSchema as { properties: Record<string, { enum?: unknown[] }>; required: string[]; additionalProperties: boolean };
    assert.deepEqual(input.properties['section']!.enum, [...TRENDS_SECTIONS]);
    assert.deepEqual(input.properties['months']!.enum, [...TRENDS_MONTHS]);
    assert.deepEqual(Object.keys(input.properties), ['section', 'to', 'months', 'placeId', 'companyId', 'ids']);
    assert.deepEqual([input.required, input.additionalProperties], [['section', 'to', 'months'], false]);
    assert.equal((definition.outputSchema as { additionalProperties: boolean }).additionalProperties, false);
    assert.match(definition.description, /never a customer/);
    assert.doesNotMatch(JSON.stringify(definition), /customers?":\s*\{[^}]*name/i);
  });
});

describe('the arguments of the trends', () => {
  it('takes the closed list of members and nothing else', async () => {
    const { trends } = await build();
    assert.equal(trends.parse({ ...BASE }).section, 'overview');
    assert.equal(trends.parse({ ...BASE, section: 'tags', ids: [hex({ _id: idAt(1) })] }).section, 'tags');
    assert.equal(trends.parse({ ...BASE, section: 'segments', placeId: hex({ _id: idAt(2) }) }).section, 'segments');
    assert.equal(trends.parse({ ...BASE, companyId: hex({ _id: idAt(2) }) }).section, 'overview');
    for (const months of TRENDS_MONTHS) {
      assert.equal(trends.parse({ ...BASE, months }).section, 'overview');
    }
  });

  it('refuses what is not valid, with the fields and the issues and never a value', async () => {
    const { trends } = await build();
    const bad = (args: unknown): Array<[string, string]> => details(failureOf(() => trends.parse(args as never)));
    assert.deepEqual(bad(undefined), [['section', 'required'], ['to', 'required'], ['months', 'required']]);
    assert.deepEqual(bad({ ...BASE, section: 'customers' }), [['section', 'enum']]);
    assert.deepEqual(bad({ ...BASE, months: 2 }), [['months', 'enum']]);
    assert.deepEqual(bad({ ...BASE, months: 'x' }), [['months', 'type']]);
    assert.deepEqual(bad({ ...BASE, to: '2026-13' }), [['to', 'pattern']]);
    assert.deepEqual(bad({ ...BASE, to: '2026-1' }), [['to', 'minLength']]);
    assert.deepEqual(bad({ ...BASE, from: '2026-01' }), [['from', 'unknown']]);
    assert.deepEqual(bad({ ...BASE, customers: { id: 'x' } }), [['customers', 'unknown']]);
    assert.deepEqual(bad({ ...BASE, placeId: 'Bar Roma' }), [['placeId', 'minLength']]);
    assert.deepEqual(bad({ ...BASE, placeId: 'Z'.repeat(24) }), [['placeId', 'pattern']]);
    assert.deepEqual(bad({ ...BASE, placeId: hex({ _id: idAt(1) }), companyId: hex({ _id: idAt(2) }) }), [['companyId', 'incorrect']]);
    assert.deepEqual(bad({ ...BASE, ids: [hex({ _id: idAt(1) })] }), [['ids', 'notAllowed']]);
    assert.deepEqual(bad({ ...BASE, section: 'tags', ids: [] }), [['ids', 'minLength']]);
    assert.deepEqual(bad({ ...BASE, section: 'tags', ids: Array.from({ length: 21 }, (_, at) => hex({ _id: idAt(at) })) }), [['ids', 'tooMany']]);
    assert.deepEqual(bad({ ...BASE, section: 'segments', ids: Array.from({ length: 11 }, (_, at) => hex({ _id: idAt(at) })) }), [['ids', 'tooMany']]);
    assert.deepEqual(bad({ ...BASE, section: 'tags', ids: [hex({ _id: idAt(1) }), hex({ _id: idAt(1) })] }), [['ids.1', 'incorrect']]);
    assert.deepEqual(bad({ ...BASE, section: 'tags', ids: ['x'] }), [['ids.0', 'minLength']]);
    assert.deepEqual(bad({ ...BASE, $where: '1' }).map(([, issue]) => issue), ['forbiddenKey']);
  });
});

describe('the call of the sections that count customers', () => {
  it('asks the statistics service for the aggregate form of the token, for the perimeter of the user, and nothing else', async () => {
    const { trends, seen, access, call } = await build({ answer: { section: 'overview', meta: META, result: {} } });
    const placeId = hex({ _id: idAt(7) });
    const run = await trends.parse({ ...BASE, placeId }).start(SA, access, call());
    assert.equal(run.local, null);
    await run.query();
    assert.deepEqual(seen.bodies, [{ section: 'overview', to: '2026-11', months: 3, placeId }]);
    const [context] = seen.contexts as [StatsQueryContext];
    assert.deepEqual(
      [context.userLabels, context.umUntil, context.credential, context.crm, context.finalize, context.resource],
      ['userName', null, MCP_CREDENTIAL, { contactData: true, margin: true, profilingMonths: 12, paths: { stream: '/internal/v1/crm/trends/stream', exportStream: '/internal/v1/crm/trends/stream' } }, undefined, undefined],
    );
    // The perimeter is never a member of the body: the places are decided by the authentication.
    assert.equal(Object.hasOwn(seen.bodies[0] as object, 'places'), false);
  });

  it('says what the user may use: contact data and the margin follow his permissions, the window follows the group', async () => {
    const { trends, seen, access, call } = await build({ months: 24, answer: {} });
    const limited = principalOf('SA', { groupId: G, permissions: without('contacts:read', 'stats:read') });
    const run = await trends.parse({ ...BASE, companyId: hex({ _id: idAt(8) }) }).start(limited, access, call({ kind: 'mcpOAuth', grantId: fixtureId('user', 6) }));
    await run.query().catch(() => undefined);
    assert.deepEqual(seen.contexts[0]!.crm, { contactData: false, margin: false, profilingMonths: 24, paths: { stream: '/internal/v1/crm/trends/stream', exportStream: '/internal/v1/crm/trends/stream' } });
    assert.deepEqual(seen.contexts[0]!.credential, { kind: 'mcpOAuth', grantId: fixtureId('user', 6) });
    assert.equal((seen.bodies[0] as Record<string, unknown>)['companyId'], hex({ _id: idAt(8) }));
  });

  it('refuses a session (the backoffice reads the customers themselves) and a group that is gone', async () => {
    const { trends, access, call, seen } = await build();
    const session: StatsCredential = { kind: 'session', id: fixtureId('user', 5) };
    assert.equal((await failureOfAsync(trends.parse(BASE).start(SA, access, call(session)))).code, 'FORBIDDEN');
    const gone = await build({ months: null });
    assert.equal((await failureOfAsync(gone.trends.parse(BASE).start(SA, gone.access, gone.call()))).code, 'NOT_FOUND');
    assert.deepEqual(seen.bodies, []);
  });

  it('streams the lines of the service to whoever relays them', async () => {
    const lines: StatsStreamLine[] = [{ type: 'progress', done: 1, total: 2 }];
    const { trends, seen, access, call } = await build({ streamed: lines });
    const run = await trends.parse(BASE).start(SA, access, call());
    const received: StatsStreamLine[] = [];
    await run.queryStream(async (stream) => {
      for await (const line of stream) {
        received.push(line);
      }
    });
    assert.deepEqual([received, seen.streams], [lines, 1]);
  });
});

describe('the answer of the service, rebuilt', () => {
  const RFM = { status: 'insufficient', method: 'terciles', customers: null, discriminating: { recency: false, frequency: false, monetary: false }, segments: [] as unknown[] };
  const hiddenSegments = ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost'].map((segment) => ({ segment, customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true }));

  it('keeps the members of the closed list and drops every other member, at every level', async () => {
    const { trends, access, call } = await build();
    const run = await trends.parse({ ...BASE, section: 'rfm' }).start(SA, access, call());
    const data = { section: 'rfm', meta: { ...META, secret: 'x', places: [hex({ _id: idAt(1) })] }, result: { ...RFM, segments: hiddenSegments.map((one) => ({ ...one, name: 'Mario Rossi' })), customerNames: ['Mario Rossi'] }, extra: 'x' };
    const out = await run.finish(data);
    assert.deepEqual(Object.keys(out), ['section', 'meta', 'result']);
    assert.doesNotMatch(JSON.stringify(out), /Mario|secret|extra/);
    assert.equal(((out['result'] as { segments: unknown[] }).segments).length, 11);
  });

  it('refuses an answer that is not the one asked for, that is not an object, or that breaks an invariant, and logs only the fixed code', async () => {
    const { trends, access, call, events } = await build();
    const run = await trends.parse({ ...BASE, section: 'rfm' }).start(SA, access, call());
    for (const data of [null, 'x', [], { section: 'overview', meta: META, result: RFM }, { section: 'rfm', meta: null, result: RFM }, { section: 'rfm', meta: META, result: { ...RFM, customers: 4 } }]) {
      assert.equal((await failureOfAsync(run.finish(data))).code, 'PROVIDER_ERROR');
    }
    assert.equal(events.filter((event) => event['level'] === 'warn').length, 6);
    assert.deepEqual(
      events.map((event) => event['reason']),
      ['answer', 'answer', 'answer', 'answer', 'meta', 'rfm.customers'],
    );
    assert.doesNotMatch(JSON.stringify(events), /Mario/);
  });

  it('names only places of the perimeter of the user, and only the one he asked for: any other id, or a date that is not the expected one, is refused with the fixed code and nothing of the answer in the log', async () => {
    const mine = hex({ _id: idAt(1) });
    const stranger = hex({ _id: idAt(2) });
    const rfm = { section: 'rfm', result: { ...RFM, segments: hiddenSegments } };
    // The places are looked up with the company that was asked for, once, and not at all when the answer names none.
    const asked = await build();
    const run = await asked.trends.parse({ ...BASE, section: 'rfm', companyId: hex({ _id: idAt(8) }) }).start(SA, asked.access, asked.call());
    await run.finish({ ...rfm, meta: META });
    await run.finish({ ...rfm, meta: { ...META, places: [] } });
    assert.deepEqual(asked.seen.known, [[[mine], hex({ _id: idAt(8) })]]);
    // An id the perimeter does not know (a customer id, say) is refused, however well formed.
    const outside = await build({ known: [] });
    const unknown = await outside.trends.parse({ ...BASE, section: 'rfm' }).start(SA, outside.access, outside.call());
    assert.equal((await failureOfAsync(unknown.finish({ ...rfm, meta: { ...META, places: [stranger] } }))).code, 'PROVIDER_ERROR');
    assert.deepEqual(outside.events.filter((event) => event['level'] === 'warn').map((event) => event['reason']), ['meta.places']);
    // One place was asked for: the answer names that one and no other, even if the perimeter knows the other.
    const one = await build();
    const single = await one.trends.parse({ ...BASE, section: 'rfm', placeId: mine }).start(SA, one.access, one.call());
    assert.equal((await failureOfAsync(single.finish({ ...rfm, meta: { ...META, places: [mine, stranger] } }))).code, 'PROVIDER_ERROR');
    assert.equal((await single.finish({ ...rfm, meta: META }))['section'], 'rfm');
    // The dates are the ones computed from the request.
    for (const meta of [{ ...META, window: { ...META.window, from: '1983-07-19' } }, { ...META, period: { from: '2026-10', to: '2026-11' } }]) {
      assert.equal((await failureOfAsync(single.finish({ ...rfm, meta }))).code, 'PROVIDER_ERROR');
    }
    assert.doesNotMatch(JSON.stringify([outside.events, one.events]), /1983|c0ffee/);
  });

  it('lets an unexpected failure through: only the invariants of the protection are turned into a failure of the provider', async () => {
    const { trends, access, call } = await build();
    const run = await trends.parse({ ...BASE, section: 'rfm' }).start(SA, access, call());
    const boom = new Error('boom');
    const hostile = { section: 'rfm', get meta(): never {
      throw boom;
    } };
    await assert.rejects(run.finish(hostile), (error) => error === boom);
  });
});

describe('the tags', () => {
  it('counts the first twenty tags of the group by default, says there are more, and sends only the ones whose rule is valid and usable', async () => {
    const tags = Array.from({ length: 22 }, (_, at) => manualTag(at + 1));
    const { trends, seen, access, call } = await build({ tags: tags.toReversed() });
    const run = await trends.parse({ ...BASE, section: 'tags' }).start(SA, access, call());
    assert.equal(run.local, null);
    await run.query().catch(() => undefined);
    const body = seen.bodies[0] as { tagging: { tags: Array<{ id: string; kind: string }> } };
    assert.deepEqual(body.tagging.tags.map((tag) => tag.id), tags.slice(0, TRENDS_MAX_TAGS).map(hex));
    assert.equal(body.tagging.tags.every((tag) => tag.kind === 'manual'), true);
    const out = await run.finish({ section: 'tags', meta: META, result: { status: 'ok', population: 500, items: tags.slice(0, TRENDS_MAX_TAGS).map((tag) => ({ id: hex(tag), state: 'ok', customers: 50, share: 0.1, suppressed: false })) } });
    assert.equal((out['result'] as { more: boolean }).more, true);
    assert.equal(((out['result'] as { items: unknown[] }).items).length, 20);
  });

  it('counts the tags it is asked for, in that order, and refuses an id that is not a tag of the group, whatever the reason', async () => {
    const mine = [manualTag(1), manualTag(2), manualTag(3)];
    const { trends, seen, access, call } = await build({ tags: mine });
    const run = await trends.parse({ ...BASE, section: 'tags', ids: [hex(mine[2]!), hex(mine[0]!)] }).start(SA, access, call());
    await run.query().catch(() => undefined);
    assert.deepEqual((seen.bodies[0] as { tagging: { tags: Array<{ id: string }> } }).tagging.tags.map((tag) => tag.id), [hex(mine[2]!), hex(mine[0]!)]);
    const other = hex({ _id: idAt(99) });
    const error = await failureOfAsync(trends.parse({ ...BASE, section: 'tags', ids: [hex(mine[1]!), other, hex({ _id: idAt(98) })] }).start(SA, access, call()));
    assert.deepEqual([error.code, details(error)], ['VALIDATION_ERROR', [['ids.1', 'incorrect'], ['ids.2', 'incorrect']]]);
    assert.equal(seen.bodies.length, 1);
  });

  it('answers without a call when there is no tag to count, or none that can be counted', async () => {
    const empty = await build({ tags: [] });
    const run = await empty.trends.parse({ ...BASE, section: 'tags' }).start(SA, empty.access, empty.call());
    assert.deepEqual(run.local, { section: 'tags', meta: null, result: { status: 'ok', population: null, more: false, items: [] } });
    // A rule that is not valid for the group (a window longer than the profiling window) is never sent and never copied.
    const invalid = await build({ tags: [autoTag(1, INVALID), autoTag(2, INVALID)] });
    const local = (await invalid.trends.parse({ ...BASE, section: 'tags' }).start(SA, invalid.access, invalid.call())).local as { result: { items: Array<{ state: string; rule: unknown }> } };
    assert.deepEqual(local.result.items.map((item) => [item.state, item.rule]), [['unavailable', null], ['unavailable', null]]);
    assert.deepEqual(invalid.seen.bodies, []);
  });

  it('does not count a tag that depends on contact data for a user who may not read contacts', async () => {
    const tags = [autoTag(1, POINTS, { rule: { mode: 'dynamic', placeIds: [], filter: POINTS, usesContactData: true } }), autoTag(2, VISITS)];
    const limited = principalOf('SA', { groupId: G, permissions: without('contacts:read') });
    const { trends, seen, access, call } = await build({ tags });
    const run = await trends.parse({ ...BASE, section: 'tags' }).start(limited, access, call());
    await run.query().catch(() => undefined);
    assert.deepEqual((seen.bodies[0] as { tagging: { tags: Array<{ id: string }> } }).tagging.tags.map((tag) => tag.id), [hex(tags[1]!)]);
    const out = await run.finish({ section: 'tags', meta: META, result: { status: 'ok', population: 100, items: [{ id: hex(tags[1]!), state: 'ok', customers: 20, share: 0.2, suppressed: false }] } });
    assert.deepEqual((out['result'] as { items: Array<{ id: string; state: string }> }).items.map((item) => [item.id, item.state]), [[hex(tags[0]!), 'unavailable'], [hex(tags[1]!), 'ok']]);
  });

  it('gives a name only to a tag of the library that still has the name of the library, and never the description', async () => {
    const library = TAG_LIBRARY[0]!;
    const named = autoTag(1, VISITS, { name: library.name, template: library.code, description: 'Secret note' });
    const renamed = autoTag(2, VISITS, { name: 'Mario Rossi VIP', template: library.code });
    const own = autoTag(3, VISITS, { name: library.name });
    const unknown = autoTag(4, VISITS, { name: library.name, template: 'notInTheLibrary' });
    const chosen = chooseTags([named, renamed, own, unknown], undefined, FLAGS);
    assert.deepEqual(chosen.selected.map((one) => [one.label, one.labelSource]), [[library.name, 'library'], [null, 'hidden'], [null, 'hidden'], [null, 'hidden']]);
    assert.doesNotMatch(JSON.stringify(chosen.selected), /Secret|Mario/);
    assert.deepEqual([chosen.selected[0]!.kind, chosen.selected[0]!.mode, chosen.selected[0]!.sent, chosen.more], ['automatic', 'dynamic', true, false]);
    assert.deepEqual(chooseTags([manualTag(1)], undefined, FLAGS).selected.map((one) => [one.kind, one.mode, one.rule]), [['manual', null, null]]);
  });

  it('sends a payload that fits and refuses one that would not fit in the request of the service', async () => {
    const places = Array.from({ length: 300 }, (_, at) => hex({ _id: idAt(1000 + at) }));
    const heavy = Array.from({ length: 20 }, (_, at) => autoTag(at + 1, VISITS, { rule: { mode: 'dynamic', placeIds: places, filter: VISITS, usesContactData: false } }));
    const { trends, access, call, seen } = await build({ tags: heavy });
    assert.equal((await failureOfAsync(trends.parse({ ...BASE, section: 'tags' }).start(SA, access, call()))).code, 'PAYLOAD_TOO_LARGE');
    assert.deepEqual(seen.bodies, []);
  });
});

describe('the segments', () => {
  it('counts the first ten segments by default and sends the tags a segment cites', async () => {
    const tag = autoTag(1);
    const cites = segment(2, filterOf({ measure: 'tag', operator: 'has', param: hex(tag) }));
    const plain = Array.from({ length: 10 }, (_, at) => segment(at + 3));
    const { trends, seen, access, call } = await build({ tags: [tag], segments: [cites, ...plain] });
    const run = await trends.parse({ ...BASE, section: 'segments' }).start(SA, access, call());
    await run.query().catch(() => undefined);
    const body = seen.bodies[0] as { segments: Array<{ id: string; filter: unknown; usesContactData: boolean; usesMargin: boolean }>; tagging: { tags: Array<{ id: string }> } };
    assert.deepEqual(body.segments.map((one) => one.id), [cites, ...plain].slice(0, TRENDS_MAX_SEGMENTS).map(hex));
    assert.deepEqual(body.tagging.tags.map((one) => one.id), [hex(tag)]);
    assert.deepEqual(Object.keys(body.segments[0]!).sort(), ['filter', 'id', 'usesContactData', 'usesMargin']);
    const out = await run.finish({ section: 'segments', meta: META, result: { status: 'ok', population: 300, items: body.segments.map((one) => ({ id: one.id, state: 'ok', customers: 60, share: 0.2, suppressed: false })) } });
    assert.deepEqual([(out['result'] as { more: boolean }).more, ((out['result'] as { items: unknown[] }).items).length], [true, 10]);
  });

  it('sends no tags when the segments cite none, and answers without a call when there are no segments', async () => {
    const { trends, seen, access, call } = await build({ tags: [manualTag(1)], segments: [segment(2)] });
    await (await trends.parse({ ...BASE, section: 'segments' }).start(SA, access, call())).query().catch(() => undefined);
    assert.equal(Object.hasOwn(seen.bodies[0] as object, 'tagging'), false);
    const none = await build({ segments: [] });
    const run = await none.trends.parse({ ...BASE, section: 'segments' }).start(SA, none.access, none.call());
    assert.deepEqual(run.local, { section: 'segments', meta: null, result: { status: 'ok', population: null, more: false, items: [] } });
    assert.equal(none.seen.bodies.length, 0);
  });

  it('counts the segments it is asked for and refuses an id that is not a segment of the group', async () => {
    const mine = [segment(1), segment(2)];
    const { trends, access, call, seen } = await build({ segments: mine });
    await (await trends.parse({ ...BASE, section: 'segments', ids: [hex(mine[1]!)] }).start(SA, access, call())).query().catch(() => undefined);
    assert.deepEqual((seen.bodies[0] as { segments: Array<{ id: string }> }).segments.map((one) => one.id), [hex(mine[1]!)]);
    const error = await failureOfAsync(trends.parse({ ...BASE, section: 'segments', ids: [hex({ _id: idAt(77) })] }).start(SA, access, call()));
    assert.deepEqual([error.code, details(error)], ['VALIDATION_ERROR', [['ids.0', 'incorrect']]]);
  });

  it('does not send a segment that needs what the user may not use, one that cites a tag that is gone or whose rule is not valid, or a filter that is not valid', async () => {
    const goodTag = autoTag(1);
    const badTag = autoTag(2, INVALID);
    const manual = manualTag(3);
    const tainted = autoTag(4, POINTS, { rule: { mode: 'dynamic', placeIds: [], filter: POINTS, usesContactData: true } });
    const segments = [
      segment(10, filterOf({ measure: 'tag', operator: 'has', param: hex(goodTag) })),
      segment(11, MARGIN, { usesMargin: true }),
      segment(12, POINTS, { usesContactData: true }),
      segment(13, filterOf({ measure: 'tag', operator: 'has', param: hex({ _id: idAt(500) }) })),
      segment(14, filterOf({ measure: 'tag', operator: 'has', param: hex(badTag) })),
      segment(15, filterOf({ measure: 'tag', operator: 'has', param: hex(manual) })),
      segment(16, filterOf({ measure: 'tag', operator: 'has', param: hex(tainted) })),
      segment(17, INVALID),
    ];
    const tags = [goodTag, badTag, manual, tainted];
    const limited = chooseSegments(segments, tags, undefined, { contactData: false, margin: false, profilingMonths: 12 });
    assert.deepEqual(limited.selected.map((one) => [one.id === hex(segments[0]!), one.sent]), [[true, true], [false, false], [false, false], [false, false], [false, false], [false, true], [false, false], [false, false]]);
    assert.deepEqual(limited.segments.map((one) => one.id), [hex(segments[0]!), hex(segments[5]!)]);
    assert.deepEqual(limited.tagging.tags.map((one) => one.id).sort(), [hex(goodTag), hex(manual)].sort());
    // With everything usable only the segments that are broken in themselves stay out.
    const full = chooseSegments(segments, tags, undefined, FLAGS);
    assert.deepEqual(full.selected.map((one) => one.sent), [true, true, true, false, false, true, true, false]);
    assert.deepEqual(full.selected.map((one) => one.rule === null), [false, false, false, false, false, false, false, true]);
    assert.deepEqual(full.segments.find((one) => one.id === hex(segments[1]!)), { id: hex(segments[1]!), filter: MARGIN, usesContactData: false, usesMargin: true });
  });

  it('gives a name only to a segment of the library that still has the name of the library', async () => {
    const library = SEGMENT_LIBRARY[0]!;
    const named = segment(1, CHAMPIONS, { name: library.name, template: library.code, description: 'Secret' });
    const renamed = segment(2, CHAMPIONS, { name: 'Mario Rossi', template: library.code });
    const chosen = chooseSegments([named, renamed, segment(3)], [], undefined, FLAGS);
    assert.deepEqual(chosen.selected.map((one) => [one.label, one.labelSource]), [[library.name, 'library'], [null, 'hidden'], [null, 'hidden']]);
    assert.doesNotMatch(JSON.stringify(chosen), /Secret|Mario/);
  });

  it('orders the definitions by their creation, whatever order the repository lists them', () => {
    const list = [segment(3), segment(1), segment(2)];
    assert.deepEqual(chooseSegments(list, [], undefined, FLAGS).selected.map((one) => one.id), [1, 2, 3].map((at) => hex({ _id: idAt(at) })));
  });
});
