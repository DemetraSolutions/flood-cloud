import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { eventsOf, rpc, startMcpWorld, toolCall } from '../helpers/mcp.ts';
import type { McpWorld } from '../helpers/mcp.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { TEST_PASSWORD } from '../helpers/backoffice.ts';
import { TAG_LIBRARY } from '../../src/modules/crm/crm.library.ts';
import { insertCopies } from '../helpers/mirror.ts';

const hex = (id: ObjectId): string => id.toHexString();
const TRENDS_PATH = '/internal/v1/crm/trends/stream';
const BASE = { section: 'overview', to: '2026-11', months: 3 };

let w: McpWorld;
before(async () => {
  w = await startMcpWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000', STATS_REQUEST_TIMEOUT_MS: '3000' });
});
after(async () => {
  await w.close();
});

const permissionsOf = (options: { crm: boolean; contacts?: boolean }) =>
  legacyPermissions({ status: true, modules: { stats: { r: true, w: false }, contacts: { r: options.contacts ?? true, w: false }, ...(options.crm ? { crm: { r: true, w: false } } : {}) }, sub: { discounts: true }, options: { receipts: false } });

/** A group administrator who may read the customers section (unless said otherwise) and a token, with or without the scope. */
async function session(options: { crm?: boolean; contacts?: boolean; customerTrends?: boolean; index?: number } = {}): Promise<{ id: ObjectId; token: string; tokenId: ObjectId }> {
  const index = options.index ?? 0;
  const user = await w.newUser({ permissions: permissionsOf({ crm: options.crm ?? true, contacts: options.contacts ?? true }), ...(index === 0 ? {} : { groupId: w.world.group(index).groupId, dealerId: w.world.group(index).dealerId }) });
  const made = await w.create(user.id, { customerTrends: options.customerTrends ?? true });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { id: user.id, token: made.body.data.token as string, tokenId: new ObjectId(made.body.data.id as string) };
}

/** A place of the group of the user (the copy in the common database, which is what the perimeter is read from). */
async function placeOf(index = 0, companyId: ObjectId | null = null): Promise<ObjectId> {
  const _id = new ObjectId();
  await insertCopies(w.ctx.databases, 'places', [{ _id, groupId: w.world.group(index).groupId, companyId, name: 'Bar', trash: false }]);
  return _id;
}

const trendsRequests = () => w.fake.seen.filter((request) => request.target === TRENDS_PATH);
const reset = (): void => {
  w.fake.seen.length = 0;
  w.setStats({});
};
const run = async (token: string, args: unknown, meta?: unknown) => w.mcp(token, toolCall('customer_trends', args, meta));
const textOf = (reply: { body: any }): string => reply.body.result.content[0].text as string;

const HIDDEN = { customers: null, customerShare: null, revenue: null, revenueShare: null, suppressed: true };
const META = (places: ObjectId[]) => ({
  period: { from: '2026-09', to: '2026-11' },
  window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
  horizon: 'history',
  historyFrom: '2010-01-01',
  dataSince: '2024-01',
  places: places.map(hex),
  minCustomers: 10,
  amountsRoundedTo: 10,
});
const OVERVIEW = (places: ObjectId[], extra: Document = {}) => ({
  section: 'overview',
  meta: META(places),
  result: {
    status: 'insufficient',
    activeCustomers: null,
    new: HIDDEN,
    returning: HIDDEN,
    dormant: { customers: null, suppressed: true, asOf: '2026-11-30' },
    frequency: ['1', '2-3', '4-9', '10+'].map((bucket) => ({ bucket, ...HIDDEN })),
    concentration: { top10Share: null, top10PercentShare: null },
    ...extra,
  },
});
const answer = (data: unknown) => ({ stream: { lines: [{ type: 'progress', done: 1, total: 1 }, { type: 'result', data }] } });

describe('the scope of the customer trends on a personal token', () => {
  it('is a choice the owner makes when he creates the token: absent by default, and only for a user who may read the customers section', async () => {
    const user = await w.newUser({ permissions: permissionsOf({ crm: true }) });
    const plain = await w.create(user.id);
    assert.deepEqual([plain.status, plain.body.data.customerTrends], [201, false]);
    const chosen = await w.create(user.id, { customerTrends: true });
    assert.deepEqual([chosen.status, chosen.body.data.customerTrends], [201, true]);
    assert.deepEqual(
      (await w.stored({ userId: user.id })).map((document) => document['scope']),
      ['mcp:stats', 'mcp:stats mcp:customer-trends'],
    );
    const listed = await w.as(user.id, 'GET', '/me/mcp-tokens');
    assert.deepEqual(listed.body.data.map((token: { customerTrends: boolean }) => token.customerTrends).sort(), [false, true]);
    assert.equal(w.entries('mcp.tokenCreated').some((entry) => entry.metadata?.['customerTrends'] === true), true);
    // The permission is the one of the customers section: without it the choice is refused and nothing is made.
    const nobody = await w.newUser({ permissions: permissionsOf({ crm: false }) });
    const refused = await w.create(nobody.id, { customerTrends: true });
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.details], [422, 'VALIDATION_ERROR', [{ field: 'customerTrends', issue: 'notAllowed' }]]);
    assert.equal((await w.stored({ userId: nobody.id })).length, 0);
    assert.equal(JSON.stringify(refused.body).includes('fc_mcp_'), false);
    // The choice is validated like every field: a boolean, nothing else.
    const odd = await w.create(user.id, { customerTrends: 'yes' });
    assert.deepEqual([odd.status, odd.body.error.details], [422, [{ field: 'customerTrends', issue: 'type' }]]);
    // A token made before the scope existed has none stored: it reads as the base scope.
    const legacy = await w.create(user.id);
    await w.ctx.databases.common().collection('mcpTokens').updateOne({ _id: new ObjectId(legacy.body.data.id as string) }, { $unset: { scope: '' } });
    const list = await w.as(user.id, 'GET', '/me/mcp-tokens');
    assert.equal(list.body.data.find((token: { id: string }) => token.id === legacy.body.data.id).customerTrends, false);
    const tools = await w.mcp(legacy.body.data.token as string, rpc('tools/list'));
    assert.equal(tools.body.result.tools.some((tool: { name: string }) => tool.name === 'customer_trends'), false);
  });
});

describe('tools/list', () => {
  it('lists customer_trends only for a credential that holds the scope and whose user may read the customers section', async () => {
    const named = async (token: string) => ((await w.mcp(token, rpc('tools/list'))).body.result.tools as Array<{ name: string }>).map((tool) => tool.name);
    const withScope = await session();
    const names = await named(withScope.token);
    assert.deepEqual([names.length, names.at(-1)], [8, 'customer_trends']);
    const tool = (await w.mcp(withScope.token, rpc('tools/list'))).body.result.tools.at(-1);
    assert.deepEqual([tool.annotations.readOnlyHint, tool.inputSchema.additionalProperties, tool.inputSchema.required], [true, false, ['section', 'to', 'months']]);
    assert.equal((await named((await session({ customerTrends: false })).token)).includes('customer_trends'), false);
    // The user lost the permission after he made the token: the tool is gone, the scope alone is not enough.
    const later = await session();
    await w.ctx.databases.common().collection('users').updateOne({ _id: (await w.stored({ _id: later.tokenId }))[0]!['userId'] }, { $set: { 'permissions.crm': { r: false, w: false } } });
    assert.equal((await named(later.token)).includes('customer_trends'), false);
  });
});

describe('customer_trends: the refusals', () => {
  it('is FORBIDDEN without the scope, with the permission or without it, and nothing reaches the statistics service', async () => {
    for (const crm of [true, false]) {
      const { token } = await session({ customerTrends: false, crm });
      reset();
      const reply = await run(token, BASE);
      assert.deepEqual([reply.status, reply.body.result.isError, textOf(reply), reply.body.result.structuredContent], [200, true, 'Richiesta non riuscita: FORBIDDEN.'.replace('Richiesta non riuscita', 'Richiesta non riuscita'), undefined]);
      assert.deepEqual(w.fake.seen.filter((request) => request.target.startsWith('/internal/v1/crm')), []);
    }
  });

  it('is FORBIDDEN with the scope for a user who lost the permission, and does not count the call', async () => {
    const { id, token } = await session();
    await w.ctx.databases.common().collection('users').updateOne({ _id: id }, { $set: { 'permissions.crm': { r: false, w: false } } });
    reset();
    assert.equal(textOf(await run(token, BASE)), 'Richiesta non riuscita: FORBIDDEN.');
    assert.deepEqual(trendsRequests(), []);
  });

  it('refuses the arguments that are not in the closed list, the customers wherever they are, and an unknown tag', async () => {
    const { token } = await session();
    reset();
    for (const [args, expected] of [
      [undefined, /section: required.*to: required.*months: required/],
      [{ ...BASE, months: 2 }, /months: enum/],
      [{ ...BASE, customers: [{ id: 'x' }] }, /customers: forbidden/],
      [{ ...BASE, filter: { deep: { customers: true } } }, /filter.deep.customers: forbidden/],
      [{ ...BASE, section: 'customers' }, /section: enum/],
      [{ ...BASE, from: '2026-01-01' }, /from: unknown/],
      [{ ...BASE, placeId: hex(new ObjectId()), companyId: hex(new ObjectId()) }, /companyId: incorrect/],
      [{ ...BASE, ids: [hex(new ObjectId())] }, /ids: notAllowed/],
      [{ ...BASE, $where: 'x' }, /^Richiesta non riuscita: VALIDATION_ERROR\.$/],
    ] as Array<[unknown, RegExp]>) {
      const reply = await run(token, args);
      assert.equal(reply.body.result.isError, true);
      assert.match(textOf(reply), expected);
    }
    assert.deepEqual(trendsRequests(), []);
  });
});

describe('customer_trends: a call', () => {
  it('asks the statistics service for the aggregate form for the places of the user, and gives back only the members of the closed list', async () => {
    const { id, token } = await session();
    const group = w.world.group(0);
    reset();
    const place = await placeOf();
    w.setStats(answer(OVERVIEW([place], { secret: 'x', new: { ...HIDDEN, name: 'Mario Rossi' }, customers: [{ name: 'Mario Rossi', email: 'mario@example.test' }] })));
    const reply = await run(token, { ...BASE, placeId: hex(place) });
    assert.equal(reply.body.result.isError, undefined, JSON.stringify(reply.body));
    assert.equal(textOf(reply), 'Tendenze dei clienti completate: sezione overview.');
    const data = reply.body.result.structuredContent;
    assert.deepEqual(Object.keys(data), ['section', 'meta', 'result']);
    assert.doesNotMatch(JSON.stringify(reply.body), /Mario|mario@|secret/);
    assert.deepEqual(data.meta.places, [hex(place)]);
    const [seen] = trendsRequests();
    assert.deepEqual(JSON.parse(seen!.rawBody), { section: 'overview', to: '2026-11', months: 3, placeId: hex(place) });
    assert.deepEqual(seen!.context, { groupId: hex(group.groupId), cluster: 'cluster0', actor: { kind: 'user', id: hex(id), role: 'SA' }, places: 'all', um: false, lang: 'it', userLabels: 'userName', customerData: 'aggregate', family: 'crm', crm: { contactData: true, margin: true, profilingMonths: 12 } });
    assert.equal(seen!.rejected, null);
  });

  it('does not sign the contact data for a user who may not read contacts', async () => {
    const { token } = await session({ contacts: false });
    reset();
    w.setStats(answer(OVERVIEW([])));
    assert.equal((await run(token, BASE)).body.result.isError, undefined);
    assert.deepEqual(trendsRequests()[0]!.context!.crm, { contactData: false, margin: true, profilingMonths: 12 });
  });

  it('does not give an answer that breaks the protection of the figures, whatever the service said', async () => {
    const { token } = await session();
    for (const result of [{ new: { ...HIDDEN, suppressed: false, customers: 3, customerShare: 0.1 } }, { status: 'maybe' }, { dormant: { customers: 4, suppressed: false, asOf: '2026-11-30' } }]) {
      reset();
      w.setStats(answer(OVERVIEW([], result)));
      const reply = await run(token, BASE);
      assert.deepEqual([reply.body.result.isError, textOf(reply), reply.body.result.structuredContent], [true, 'Richiesta non riuscita: PROVIDER_ERROR.', undefined]);
      assert.doesNotMatch(JSON.stringify(reply.body), /Mario|"customers":3/);
    }
    reset();
    w.setStats(answer({ section: 'rfm', meta: META([]), result: {} }));
    assert.equal(textOf(await run(token, BASE)), 'Richiesta non riuscita: PROVIDER_ERROR.');
  });

  it('turns a refusal of the service (a place outside the perimeter, the month that is not the last closed one) into a failure of the call', async () => {
    const { token } = await session();
    reset();
    w.setStats({ status: 404, json: { error: { code: 'PLACE_NOT_FOUND', message: 'x' } } });
    assert.equal(textOf(await run(token, { ...BASE, placeId: hex(new ObjectId()) })), 'Richiesta non riuscita: NOT_FOUND.');
    reset();
    w.setStats({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'x', details: [{ field: 'to', issue: 'notLastClosedMonth' }] } } });
    assert.match(textOf(await run(token, BASE)), /VALIDATION_ERROR \(to: notLastClosedMonth\)/);
  });

  it('streams the progress and the final result', async () => {
    const { token } = await session();
    reset();
    w.setStats(answer(OVERVIEW([])));
    const reply = await run(token, BASE, { progressToken: 't-1' });
    assert.match(reply.headers.get('content-type') ?? '', /^text\/event-stream/);
    const events = eventsOf(reply.text);
    assert.deepEqual(events.find((event) => event['method'] === 'notifications/progress')!['params'], { progressToken: 't-1', progress: 1, total: 1 });
    assert.equal(events.at(-1)!['result'].structuredContent.section, 'overview');
  });
});

describe('customer_trends: what the answer says of the perimeter and of the dates', () => {
  it('names only places of the group of the user, and the one that was asked for: a stranger, a place of another group and a place of another company are PROVIDER_ERROR, whatever else the answer holds', async () => {
    const { token } = await session();
    const company = new ObjectId();
    const mine = await placeOf(0, company);
    const other = await placeOf(0, new ObjectId());
    const foreign = await placeOf(1);
    const stranger = new ObjectId();
    const failed = 'Richiesta non riuscita: PROVIDER_ERROR.';
    const ask = async (args: Document, places: ObjectId[]) => {
      reset();
      w.setStats(answer(OVERVIEW(places)));
      return textOf(await run(token, { ...BASE, ...args }));
    };
    // The whole perimeter: any place of the group.
    assert.notEqual(await ask({}, [mine, other]), failed);
    assert.equal(await ask({}, [stranger]), failed);
    assert.equal(await ask({}, [mine, foreign]), failed);
    // One place: that one only.
    assert.notEqual(await ask({ placeId: hex(mine) }, [mine]), failed);
    assert.equal(await ask({ placeId: hex(mine) }, [mine, other]), failed);
    // One company: its places only.
    assert.notEqual(await ask({ companyId: hex(company) }, [mine]), failed);
    assert.equal(await ask({ companyId: hex(company) }, [mine, other]), failed);
    // A customer id is a well-formed id like any other, and it is not a place.
    assert.equal(await ask({}, [new ObjectId('c0ffee00c0ffee00c0ffee01')]), failed);
  });

  it('is PROVIDER_ERROR when a date of the answer is not the one the request gives: a day in the window, in the history or in the day of the dormant customers', async () => {
    const { token } = await session();
    const failed = 'Richiesta non riuscita: PROVIDER_ERROR.';
    for (const [extra, meta] of [
      [{}, { window: { from: '1983-07-19', to: '2026-11-30', months: 12 } }],
      [{}, { historyFrom: '1983-07-19' }],
      [{}, { dataSince: '1983-07-19' }],
      [{ dormant: { customers: null, suppressed: true, asOf: '1983-07-19' } }, {}],
    ] as Array<[Document, Document]>) {
      reset();
      const data = OVERVIEW([], extra) as { meta: Document };
      w.setStats(answer({ ...data, meta: { ...data.meta, ...meta } }));
      assert.equal(textOf(await run(token, BASE)), failed);
    }
  });
});

describe('customer_trends: the tags and the segments', () => {
  const tagsOf = (index: number) => w.ctx.databases.group(w.world.group(index).groupId, 'cluster0').collection('crm_tags');
  const tag = (name: string, extra: Document = {}): Document => ({ _id: new ObjectId(), name, nameLower: name.toLowerCase(), color: 'blue', description: 'Private note', kind: 'manual', template: null, revision: 1, ruleRevision: 1, createdAt: new Date(), updatedAt: new Date(), ...extra });

  it('counts the tags of the group of the user only: an id of another group is as unknown as any other, and nothing is called', async () => {
    const mine = tag('Cliente di Mario Rossi');
    const library = TAG_LIBRARY[0]!;
    const named = tag(library.name, { kind: 'automatic', template: library.code, rule: { mode: 'dynamic', placeIds: [], filter: library.rule!.filter, usesContactData: false } });
    const foreign = tag('Altro gruppo');
    await tagsOf(0).insertMany([mine, named]);
    await tagsOf(1).insertOne(foreign);
    const { token } = await session();
    reset();
    const refused = await run(token, { ...BASE, section: 'tags', ids: [hex(foreign['_id'] as ObjectId), hex(mine['_id'] as ObjectId)] });
    assert.deepEqual([refused.body.result.isError, textOf(refused)], [true, 'Richiesta non riuscita: VALIDATION_ERROR (ids.0: incorrect).']);
    assert.deepEqual(trendsRequests(), []);
    w.setStats(answer({ section: 'tags', meta: META([]), result: { status: 'ok', population: 400, items: [mine, named].map((one) => ({ id: hex(one['_id'] as ObjectId), state: 'ok', customers: 50, share: 0.125, suppressed: false })) } }));
    const reply = await run(token, { ...BASE, section: 'tags' });
    assert.equal(reply.body.result.isError, undefined, JSON.stringify(reply.body));
    const items = reply.body.result.structuredContent.result.items as Array<{ id: string; label: string | null; labelSource: string }>;
    assert.deepEqual(items.map((item) => [item.id, item.label, item.labelSource]), [[hex(mine['_id'] as ObjectId), null, 'hidden'], [hex(named['_id'] as ObjectId), library.name, 'library']].sort((a, b) => a[0]!.localeCompare(b[0]!)));
    assert.doesNotMatch(JSON.stringify(reply.body), /Mario|Private note|Altro gruppo/);
    const sent = JSON.parse(trendsRequests()[0]!.rawBody) as { tagging: { tags: Array<{ id: string }> } };
    assert.deepEqual(sent.tagging.tags.map((one) => one.id).sort(), [hex(mine['_id'] as ObjectId), hex(named['_id'] as ObjectId)].sort());
    await tagsOf(0).deleteMany({});
    await tagsOf(1).deleteMany({});
  });

  it('answers without a call when the group has no segment', async () => {
    const { token } = await session();
    reset();
    const reply = await run(token, { ...BASE, section: 'segments' });
    assert.deepEqual(reply.body.result.structuredContent, { section: 'segments', meta: null, result: { status: 'ok', population: null, more: false, items: [] } });
    assert.deepEqual(trendsRequests(), []);
  });
});

describe('customer_trends: the credential is asked about again before the answer goes out', () => {
  const waitForService = async (): Promise<void> => {
    for (let tries = 0; tries < 100 && trendsRequests().length === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const gated = (): (() => void) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    w.setStats({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'result', data: OVERVIEW([]) }], gate } });
    return release;
  };

  it('answers 401 when the token was revoked while the call was running, and a final error event on a stream; the data is never sent', async () => {
    for (const streamed of [false, true]) {
      const { id, token, tokenId } = await session();
      reset();
      const release = gated();
      try {
        const pending = w.mcp(token, toolCall('customer_trends', BASE, streamed ? { progressToken: 'p' } : undefined));
        await waitForService();
        assert.equal((await w.as(id, 'DELETE', `/me/mcp-tokens/${hex(tokenId)}`)).status, 204);
        release();
        const reply = await pending;
        if (streamed) {
          const events = eventsOf(reply.text);
          assert.equal(events.at(-1)!['result'].isError, true);
          assert.match(events.at(-1)!['result'].content[0].text, /UNAUTHENTICATED/);
          assert.equal(events.some((event) => 'structuredContent' in (event['result'] ?? {})), false);
        } else {
          assert.equal(reply.status, 401);
          assert.equal(reply.text.includes('insufficient'), false);
        }
      } finally {
        w.setStats({});
      }
    }
  });

  it('answers 401 when the user lost the permission, or the contact data the token includes, while the call was running', async () => {
    const harms: Array<[string, Document, Document]> = [
      ['crm', { 'permissions.crm': { r: false, w: false } }, { 'permissions.crm': { r: true, w: false } }],
      ['contacts', { 'permissions.contacts': { r: false, w: false } }, { 'permissions.contacts': { r: true, w: false } }],
    ];
    for (const [label, harm, heal] of harms) {
      const { id, token } = await session();
      reset();
      const release = gated();
      try {
        const pending = w.mcp(token, toolCall('customer_trends', BASE));
        await waitForService();
        await w.ctx.databases.common().collection('users').updateOne({ _id: id }, { $set: harm });
        release();
        assert.equal((await pending).status, 401, label);
      } finally {
        await w.ctx.databases.common().collection('users').updateOne({ _id: id }, { $set: heal });
        w.setStats({});
      }
    }
  });

  it('answers 401 when the policy of the tokens was turned off while the call was running', async () => {
    const { token } = await session();
    reset();
    const release = gated();
    try {
      const pending = w.mcp(token, toolCall('customer_trends', BASE));
      await waitForService();
      await w.setPolicy('disabled');
      release();
      assert.equal((await pending).status, 401);
    } finally {
      await w.setPolicy('enabled');
      w.setStats({});
    }
  });
});

describe('customer_trends: the limits', () => {
  it('counts every call in the limit of the trends of the user (a minute and a day), over it the call is not made', async () => {
    const { id, token } = await session();
    reset();
    w.setStats(answer(OVERVIEW([])));
    // The ten a minute of the tool (a counter of its own, not the twenty of the CRM pages) stop the eleventh call, which is never made.
    let last = '';
    let calls = 0;
    while (calls < 25 && last !== 'Richiesta non riuscita: RATE_LIMITED.') {
      last = textOf(await run(token, BASE));
      calls += 1;
    }
    assert.equal(last, 'Richiesta non riuscita: RATE_LIMITED.');
    assert.equal(calls, 11);
    assert.equal(trendsRequests().length, 10);
  });
});

describe('the user with the password of the creation', () => {
  it('needs it to make a token with the scope too', async () => {
    const user = await w.newUser({ permissions: permissionsOf({ crm: true }) });
    const reply = await w.as(user.id, 'POST', '/me/mcp-tokens', { name: 'x', expiresInDays: 30, password: `${TEST_PASSWORD}-wrong`, customerTrends: true });
    assert.equal(reply.status, 403);
    assert.equal((await w.stored({ userId: user.id })).length, 0);
  });
});
