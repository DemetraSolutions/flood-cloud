import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import type { AuthPrincipal } from '../../src/shared/security/scope/principal.ts';
import type { StatsStreamLine } from '../../src/modules/stats/stats-client.ts';
import type { StatsStreamRelay } from '../../src/modules/stats/stats.service.ts';
import { createMcpTools } from '../../src/modules/mcp/mcp.tools.ts';
import type { McpToolCall } from '../../src/modules/mcp/mcp.tools.ts';
import type { SseSession } from '../../src/modules/mcp/mcp.sse.ts';
import type { McpCustomerTrends, McpTrendsCall, McpTrendsRun } from '../../src/modules/mcp/mcp.types.ts';
import { memoryLogger } from '../helpers/app.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 1);
const sa = principalOf('SA', { groupId: G });
const TOKEN_ID = new ObjectId();
const group = { findAccess: async (id: ObjectId) => ({ availability: 'available' as const, group: { _id: id, dataCluster: 'cluster0' } as never }), resolveCluster: () => 'cluster0' as never };
const ARGS = { section: 'overview', to: '2026-11', months: 3 };
const ANSWER = { section: 'overview', meta: null, result: { status: 'insufficient' } };

interface Seen {
  order: string[];
  parsed: unknown[];
  started: McpTrendsCall[];
  queried: number;
}

function fakeSse(): SseSession & { progress_: Array<[number, number]>; opened_: boolean } {
  const state = {
    progress_: [] as Array<[number, number]>,
    opened_: false,
    get opened() {
      return state.opened_;
    },
    get alive() {
      return true;
    },
    open: () => void (state.opened_ = true),
    progress: async (done: number, total: number) => void state.progress_.push([done, total]),
    finish: async () => undefined,
  };
  return state;
}

const stream = (...items: StatsStreamLine[]) => async (relay: StatsStreamRelay): Promise<void> =>
  relay(
    (async function* () {
      yield* items;
    })(),
  );
const resultLine = (data: unknown): StatsStreamLine => ({ type: 'result', data, raw: Buffer.from('{}') });

function build(options: { available?: boolean; run?: Partial<McpTrendsRun>; parse?: () => never; start?: () => never } = {}) {
  const seen: Seen = { order: [], parsed: [], started: [], queried: 0 };
  const trends: McpCustomerTrends = {
    available: () => options.available ?? true,
    definition: () => ({ title: 'Trends of the customers', description: 'Aggregates only.', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } }),
    parse: (args) => {
      seen.parsed.push(args);
      if (options.parse !== undefined) {
        options.parse();
      }
      return {
        section: 'overview',
        start: async (_principal, _access, call) => {
          seen.started.push(call);
          if (options.start !== undefined) {
            options.start();
          }
          return { local: null, query: async () => (seen.queried += 1, ANSWER), queryStream: stream(resultLine(ANSWER)), finish: async (data) => data as Record<string, unknown>, ...options.run };
        },
      };
    },
  };
  const { logger } = memoryLogger();
  const unused = async (): Promise<never> => assert.fail('the statistics are not reached by this tool');
  const tools = createMcpTools({
    stats: { query: unused, queryStream: unused, catalog: unused, cachedCatalog: () => ({ schemas: {} }), catalogFor: unused, cachedGuides: () => ({}), guidesFor: unused } as never,
    places: { list: unused },
    groups: group,
    trends,
    logger,
  });
  const call = (overrides: Partial<McpToolCall> = {}, mcp: Partial<McpToolCall['mcp']> = {}): McpToolCall => ({
    principal: sa as AuthPrincipal,
    mcp: Object.freeze({ kind: 'mcp' as const, tokenId: TOKEN_ID, userId: sa.userId, customerTrends: true, ...mcp }),
    language: 'en',
    signal: new AbortController().signal,
    timeout: new AbortController().signal,
    sse: null,
    limitStats: async () => void seen.order.push('stats'),
    limitTrends: async () => void seen.order.push('trends'),
    ...overrides,
  });
  return { tools, seen, call };
}

describe('tools/list and the scope of the customer trends', () => {
  it('lists the tool only for a credential that holds the scope, whose user may use it, with the name and the read only hints', async () => {
    const offered = build();
    const list = await offered.tools.list(offered.call());
    assert.equal(list.at(-1)!.name, 'customer_trends');
    assert.deepEqual([list.length, list.at(-1)!.title, (list.at(-1)!.annotations as { readOnlyHint: boolean }).readOnlyHint], [8, 'Trends of the customers', true]);
    const noScope = build();
    assert.equal((await noScope.tools.list(noScope.call({}, { customerTrends: false }))).some((tool) => tool.name === 'customer_trends'), false);
    const noPermission = build({ available: false });
    assert.equal((await noPermission.tools.list(noPermission.call())).some((tool) => tool.name === 'customer_trends'), false);
  });
});

describe('customer_trends: the refusals, before anything is counted or called', () => {
  const nothingHappened = (seen: Seen): void => assert.deepEqual([seen.order, seen.parsed, seen.started, seen.queried], [[], [], [], 0]);

  it('answers FORBIDDEN without the scope, whatever the arguments and the permission of the user', async () => {
    for (const available of [true, false]) {
      const { tools, seen, call } = build({ available });
      const out = await tools.run('customer_trends', ARGS, call({}, { customerTrends: false }));
      assert.deepEqual([out.isError, out.content[0]!.text, out.structuredContent], [true, 'The request failed: FORBIDDEN.', undefined]);
      nothingHappened(seen);
    }
  });

  it('answers FORBIDDEN to a user who may not read the customers section, even with the scope', async () => {
    const { tools, seen, call } = build({ available: false });
    const out = await tools.run('customer_trends', ARGS, call());
    assert.equal(out.content[0]!.text, 'The request failed: FORBIDDEN.');
    nothingHappened(seen);
  });

  it('refuses the customers wherever they are in the arguments, by presence, before the arguments are read', async () => {
    const { tools, seen, call } = build();
    for (const args of [{ ...ARGS, customers: ['x'] }, { ...ARGS, filter: { customers: 1 } }, { ...ARGS, deep: [[{ dimensions: ['customer'] }]], customers: {} }]) {
      const out = await tools.run('customer_trends', args, call());
      assert.match(out.content[0]!.text, /^The request failed: VALIDATION_ERROR \(.*customers: forbidden/);
    }
    let nested: Record<string, unknown> = { customers: 1 };
    for (let level = 0; level < 40; level += 1) {
      nested = { a: nested };
    }
    assert.match((await tools.run('customer_trends', { ...ARGS, ...nested }, call())).content[0]!.text, /forbidden/);
    nothingHappened(seen);
  });

  it('turns the problems of the arguments into a failure of the call, with no count and no call', async () => {
    const { tools, seen, call } = build({
      parse: () => {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'months', issue: 'enum' }, { field: 'to', issue: 'pattern' }] });
      },
    });
    const out = await tools.run('customer_trends', { ...ARGS, months: 2 }, call());
    assert.equal(out.content[0]!.text, 'The request failed: VALIDATION_ERROR (months: enum; to: pattern).');
    assert.deepEqual([seen.order, seen.started, seen.parsed.length], [[], [], 1]);
  });

  it('says NOT_FOUND for a user with no group, before the limits', async () => {
    const { tools, seen, call } = build();
    const out = await tools.run('customer_trends', ARGS, call({ principal: principalOf('SA', { groupId: null }) }));
    assert.equal(out.content[0]!.text, 'The request failed: NOT_FOUND.');
    assert.deepEqual([seen.order, seen.started], [[], []]);
  });

  it('counts the call in the limits of the trends first and then in the one of the statistics, and stops at the first one that is over: a call refused by the trends never uses the statistics of the user', async () => {
    const first = build();
    const quota = await first.tools.run('customer_trends', ARGS, first.call({ limitTrends: async () => { throw new AppError('RATE_LIMITED'); } }));
    assert.equal(quota.content[0]!.text, 'The request failed: RATE_LIMITED.');
    assert.deepEqual([first.seen.order, first.seen.started], [[], []]);
    const second = build();
    const tooMany = await second.tools.run('customer_trends', ARGS, second.call({ limitStats: async () => { throw new AppError('RATE_LIMITED'); } }));
    assert.equal(tooMany.content[0]!.text, 'The request failed: RATE_LIMITED.');
    assert.deepEqual([second.seen.order, second.seen.started], [['trends'], []]);
    const ok = build();
    await ok.tools.run('customer_trends', ARGS, ok.call());
    assert.deepEqual(ok.seen.order, ['trends', 'stats']);
  });

  it('refuses a session credential and any refusal of the service of the trends as a failure of the call', async () => {
    const { tools, call } = build({
      start: () => {
        throw new AppError('FORBIDDEN');
      },
    });
    assert.equal((await tools.run('customer_trends', ARGS, call())).content[0]!.text, 'The request failed: FORBIDDEN.');
  });
});

describe('customer_trends: the answer', () => {
  it('passes the credential of the call (the personal token, or the OAuth grant, never a session) and the signal', async () => {
    const plain = build();
    const controller = new AbortController();
    await plain.tools.run('customer_trends', ARGS, plain.call({ signal: controller.signal }));
    assert.deepEqual(plain.seen.started[0]!.credential, { kind: 'mcp', id: TOKEN_ID });
    assert.equal(plain.seen.started[0]!.signal, controller.signal);
    const oauth = build();
    await oauth.tools.run('customer_trends', ARGS, oauth.call({}, { via: 'oauth' }));
    assert.deepEqual(oauth.seen.started[0]!.credential, { kind: 'mcpOAuth', grantId: TOKEN_ID });
  });

  it('returns the fixed text in the language of the user and the cleaned data', async () => {
    const data = { section: 'overview', meta: null, result: { items: [{ label: 'Nuovo\u0000 cliente‮' }] } };
    const { tools, call } = build({ run: { query: async () => data } });
    const en = await tools.run('customer_trends', ARGS, call());
    assert.deepEqual([en.isError, en.content[0]!.text], [undefined, 'Customer trends completed: section overview.']);
    assert.equal(JSON.stringify(en.structuredContent), JSON.stringify({ section: 'overview', meta: null, result: { items: [{ label: 'Nuovo cliente' }] } }));
    const it_ = await tools.run('customer_trends', ARGS, call({ language: 'it' }));
    assert.equal(it_.content[0]!.text, 'Tendenze dei clienti completate: sezione overview.');
  });

  it('hands the service of the trends the arguments as they are, absent included (it is the one that says they are required)', async () => {
    const { tools, seen, call } = build();
    await tools.run('customer_trends', undefined, call());
    assert.deepEqual(seen.parsed, [undefined]);
  });

  it('answers at once, with no call to the statistics service, when there is nothing to count', async () => {
    const { tools, seen, call } = build({ run: { local: { section: 'tags', meta: null, result: { items: [] } } } });
    const out = await tools.run('customer_trends', ARGS, call());
    assert.deepEqual([out.structuredContent, seen.queried], [{ section: 'tags', meta: null, result: { items: [] } }, 0]);
  });

  it('does not give an answer that the service of the trends refuses, and does not turn an unexpected error into one', async () => {
    const broken = build({
      run: {
        finish: () => {
          throw new AppError('PROVIDER_ERROR');
        },
      },
    });
    const out = await broken.tools.run('customer_trends', ARGS, broken.call());
    assert.deepEqual([out.isError, out.content[0]!.text, out.structuredContent], [true, 'The request failed: PROVIDER_ERROR.', undefined]);
    const timeout = new AbortController();
    timeout.abort();
    const slow = build({ run: { query: async () => { throw new AppError('PROVIDER_ERROR'); } } });
    assert.equal((await slow.tools.run('customer_trends', ARGS, slow.call({ timeout: timeout.signal }))).content[0]!.text, 'The request failed: STATS_TIMEOUT.');
    const lost = build({ run: { query: async () => { throw new AppError('UNAUTHENTICATED'); } } });
    await assert.rejects(lost.tools.run('customer_trends', ARGS, lost.call()), (error) => error instanceof AppError && error.code === 'UNAUTHENTICATED');
  });
});

describe('customer_trends: the stream', () => {
  it('opens the stream, relays the progress and returns the checked result', async () => {
    const sse = fakeSse();
    const { tools, call } = build({ run: { queryStream: stream({ type: 'progress', done: 1, total: 3 }, resultLine(ANSWER)) } });
    const out = await tools.run('customer_trends', ARGS, call({ sse }));
    assert.deepEqual([sse.opened_, sse.progress_, out.isError, out.structuredContent], [true, [[1, 3]], undefined, ANSWER]);
  });

  it('turns an answer that breaks an invariant, an error line and the end of the stream into a final failure', async () => {
    const broken = build({
      run: {
        queryStream: stream(resultLine({ section: 'overview' })),
        finish: () => {
          throw new AppError('PROVIDER_ERROR');
        },
      },
    });
    assert.equal((await broken.tools.run('customer_trends', ARGS, broken.call({ sse: fakeSse() }))).content[0]!.text, 'The request failed: PROVIDER_ERROR.');
    const refused = build({ run: { queryStream: stream({ type: 'error', error: new AppError('STATS_TIMEOUT') }) } });
    assert.equal((await refused.tools.run('customer_trends', ARGS, refused.call({ sse: fakeSse() }))).content[0]!.text, 'The request failed: STATS_TIMEOUT.');
    const empty = build({ run: { queryStream: stream() } });
    assert.equal((await empty.tools.run('customer_trends', ARGS, empty.call({ sse: fakeSse() }))).content[0]!.text, 'The request failed: PROVIDER_ERROR.');
  });
});
