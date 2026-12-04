import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { eventsOf, QUERY, rpc, toolCall } from '../helpers/mcp.ts';
import type { McpAnswer } from '../helpers/mcp.ts';
import { startOAuthWorld } from '../helpers/mcp-oauth.ts';
import type { OAuthWorld } from '../helpers/mcp-oauth.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { insertCopies } from '../helpers/mirror.ts';
import { MCP_VIEW_IDS } from '../../src/modules/mcp/mcp.tools.ts';
import { CATALOG_RFM_SEGMENTS } from '../../src/modules/crm/crm.catalog.ts';
import { SEGMENT_LIBRARY, TAG_LIBRARY } from '../../src/modules/crm/crm.library.ts';

/**
 * The «no leak» test of the MCP server (step ST23d). A statistics service that is MALICIOUS answers every tool with the personal data of customers put in every position it can think of (extra members, labels, `customer`, `customerLabel`, `customers`, `meta`, deep nesting,
 * values inside strings, upper and lower case ids, e-mails, phones, card codes, birth dates, a single amount), and nothing of it may be in the bytes the MCP client receives, as JSON or as a stream, with a personal token and with an OAuth grant, with and without the scope of the trends.
 *
 * What is NOT planted, on purpose: a free string under a member that is not about customers in the answer of `query_stats`, `compare_stats`, `advanced_report` and `get_view` (for example a name inside the label of one payment). Those four tools copy the data of the
 * statistics as it is (cleaned and cut), the protection of the customers there is the closed schema of the service plus the removal of the members that name a customer; a name typed by an operator inside another label is a residual declared in the security model.
 */

const BOTH = 'mcp:stats mcp:customer-trends';

// Everything below is made up for the test: nobody is real.
const ID_LOWER = 'c0ffee00c0ffee00c0ffee01';
const ID_UPPER = 'C0FFEE00C0FFEE00C0FFEE02';
const FIRST = 'Zefirino';
const LAST = 'Quartarolo';
const COMPANY = 'Quartarolo Forniture Srl';
const EMAIL = 'zefirino.quartarolo@cliente-prova.test';
const PHONE = '+39 347 5550142';
const PHONE_PLAIN = '3475550142';
const CARD = 'FL-CARD-4417-9921';
const BIRTH_ISO = '1983-07-19';
const BIRTH_ITALIAN = '19/07/1983';
const BIRTH_DAY_MONTH = '19/07';
const AMOUNT = 4321.09;

/** What may never be in a byte of an answer. They are looked for in lower case in the lower-cased bytes, so the case of an id does not matter. */
const NEEDLES = [ID_LOWER, ID_UPPER, FIRST, LAST, COMPANY, EMAIL, 'cliente-prova', PHONE, '347 5550142', PHONE_PLAIN, CARD, '4417-9921', BIRTH_ISO, BIRTH_ITALIAN, BIRTH_DAY_MONTH, '19-07-1983', '4321.09', '4321,09', '4321.1'].map((needle) => needle.toLowerCase());

/** Fails, with the name of the call and of the needle (never the answer), when a needle is in the bytes. */
function assertClean(raw: string, label: string): void {
  const bytes = raw.toLowerCase();
  const found = NEEDLES.filter((needle) => bytes.includes(needle));
  assert.deepEqual(found, [], `${label}: personal data of a customer in the answer`);
}

/** A chain of `depth` objects whose last one holds `leaf`. */
function chain(depth: number, leaf: unknown): unknown {
  let value = leaf;
  for (let level = 0; level < depth; level += 1) {
    value = { inner: value };
  }
  return value;
}

/** Every personal datum, in one object. */
const person = (): Record<string, unknown> => ({
  id: ID_LOWER,
  contactId: ID_UPPER,
  name: `${FIRST} ${LAST}`,
  firstName: FIRST,
  lastName: LAST,
  company: COMPANY,
  email: EMAIL,
  phone: PHONE,
  mobile: PHONE_PLAIN,
  card: CARD,
  birthDate: BIRTH_ISO,
  birthday: BIRTH_DAY_MONTH,
  birth: BIRTH_ITALIAN,
  total: AMOUNT,
});

/** The members that name a customer or filter by one, with the personal data in them in every shape: a value, a label with data inside the text, a list, a list of objects, deep nesting. */
const customerMembers = (): Record<string, unknown> => ({
  customer: ID_UPPER,
  customerLabel: `${FIRST} ${LAST} <${EMAIL}> ${PHONE} ${CARD} born ${BIRTH_ITALIAN} (${BIRTH_DAY_MONTH}) spent ${String(AMOUNT)} id ${ID_LOWER}`,
  customers: [ID_LOWER, ID_UPPER, person(), chain(20, person())],
});

/** The data of the personal members and of the members that no tool lets through, deeper than the cleaning reaches (the 32 levels). */
const tooDeep = (): unknown => chain(40, person());

/** A deep copy of `value` that adds to every object the members of a customer (for the tools whose answer is rebuilt from a closed list: nothing of it may come out). */
function taint(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(taint);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const copy: Record<string, unknown> = Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, taint(inner)]));
  const extras: Record<string, unknown> = { ...customerMembers(), ...person(), label: `${FIRST} ${LAST}`, labelSource: 'stored', rule: person(), contact: person(), deep: tooDeep(), note: `${EMAIL} ${PHONE}` };
  for (const [key, inner] of Object.entries(extras)) {
    if (!Object.hasOwn(copy, key)) {
      copy[key] = inner;
    }
  }
  return copy;
}

const hex = (id: ObjectId): string => id.toHexString();

let w: OAuthWorld;
const groupDb = () => w.ctx.databases.group(w.world.group(0).groupId, 'cluster0');

/** The tags and the segments of the group, with the names and the descriptions of a customer; the ids of the ones the service will count. */
const stored = { tags: [] as string[], segments: [] as string[] };

before(async () => {
  w = await startOAuthWorld({ RATE_LIMIT_LOGIN_PER_USERNAME: '1000', RATE_LIMIT_LOGIN_PER_IP: '1000', RATE_LIMIT_STATS_PER_USER: '100000', STATS_REQUEST_TIMEOUT_MS: '3000' });
  await insertCopies(w.ctx.databases, 'places', [{ _id: PLACE, groupId: w.world.group(0).groupId, companyId: null, name: 'Bar', trash: false }]);
  const now = new Date();
  const regular = TAG_LIBRARY.find((tag) => tag.code === 'regular')!;
  const tag = (name: string, extra: Document): Document => ({ _id: new ObjectId(), name, nameLower: name.toLowerCase(), color: 'blue', description: `${EMAIL} ${PHONE}`, kind: 'manual', template: null, revision: 1, ruleRevision: 1, createdAt: now, updatedAt: now, ...extra });
  const rule = { mode: 'dynamic', placeIds: [], filter: regular.rule!.filter, usesContactData: false };
  const tags = [
    tag(`${FIRST} ${LAST} VIP`, {}),
    tag(regular.name, { kind: 'automatic', template: regular.code, rule }),
    tag(`${FIRST} ${LAST}, cliente abituale`, { kind: 'automatic', template: regular.code, rule }),
  ];
  const champions = SEGMENT_LIBRARY.find((segment) => segment.code === 'champions')!;
  const segment = (name: string, extra: Document): Document => ({ _id: new ObjectId(), name, nameLower: name.toLowerCase(), description: `${BIRTH_ISO} ${CARD}`, filter: champions.filter, usesContactData: false, usesMargin: false, template: null, revision: 1, createdAt: now, updatedAt: now, ...extra });
  const segments = [segment(champions.name, { template: champions.code }), segment(`${FIRST} ${LAST} (${COMPANY})`, {})];
  await groupDb().collection('crm_tags').insertMany(tags);
  await groupDb().collection('crm_segments').insertMany(segments);
  stored.tags = tags.map((document) => hex(document['_id'] as ObjectId)).sort();
  stored.segments = segments.map((document) => hex(document['_id'] as ObjectId)).sort();
});
after(async () => {
  await groupDb().collection('crm_tags').deleteMany({});
  await groupDb().collection('crm_segments').deleteMany({});
  await w.close();
});

const permissions = legacyPermissions({ status: true, modules: { stats: { r: true, w: false }, contacts: { r: true, w: false }, crm: { r: true, w: false } }, sub: { discounts: true }, options: { receipts: false } });

interface Credential {
  readonly label: string;
  readonly token: string;
  readonly scope: boolean;
}

/** A group administrator of its own (the limits are per user) with a personal token or an OAuth grant, with the scope of the trends or without it. */
async function credential(kind: 'personal' | 'oauth', scope: boolean): Promise<Credential> {
  const user = await w.newUser({ permissions });
  const label = `${kind} ${scope ? 'with' : 'without'} the scope`;
  if (kind === 'personal') {
    const made = await w.create(user.id, { customerTrends: scope });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { label, token: made.body.data.token as string, scope };
  }
  const connected = await w.connect(user.id, scope ? { scope: BOTH, customerTrends: true } : {});
  return { label, token: connected.accessToken, scope };
}

/** The result of a call, from a plain answer or from the last event of a stream. */
const resultOf = (reply: McpAnswer): Record<string, any> => (reply.headers.get('content-type')?.startsWith('text/event-stream') === true ? eventsOf(reply.text).at(-1)!['result'] : reply.body.result);

const PERIOD = { from: '2026-11-01', to: '2026-11-30' };
/** The one place of the group the answers of the trends may name (the copy the perimeter is read from is made in `before`). */
const PLACE = new ObjectId();
const META = {
  period: { from: '2026-09', to: '2026-11' },
  window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
  horizon: 'history',
  historyFrom: '2010-01-01',
  dataSince: '2024-01',
  places: [hex(PLACE)],
  minCustomers: 10,
  amountsRoundedTo: 10,
};

// The valid answers of the sections of the trends, as the service would give them (the unit tests of the output have the invariants); the malicious service adds its own members to every object.
const cell = (customers: number): Document => ({ customers, customerShare: 0.1, revenue: customers * 100, revenueShare: 0.1, suppressed: false });
const counts = (customers: number): Document => ({ customers, customerShare: 0.1, suppressed: false });
const SECTION_ANSWERS: Record<string, unknown> = {
  overview: {
    status: 'ok',
    activeCustomers: 100,
    new: counts(30),
    returning: counts(70),
    dormant: { customers: 15, suppressed: false, asOf: '2026-11-30' },
    frequency: [
      { bucket: '1', ...cell(40) },
      { bucket: '2-3', ...cell(30) },
      { bucket: '4-9', ...cell(20) },
      { bucket: '10+', ...cell(10) },
    ],
    concentration: { top10Share: 0.2, top10PercentShare: 0.5 },
  },
  cohorts: {
    status: 'ok',
    cohorts: [
      {
        month: '2026-01',
        customers: 40,
        suppressed: false,
        returns: [
          { months: 1, rate: 0.25, complete: true },
          { months: 3, rate: null, complete: false },
        ],
      },
      { month: '2026-02', customers: null, suppressed: true, returns: [] },
    ],
  },
  rfm: {
    status: 'ok',
    method: 'quintiles',
    customers: 220,
    discriminating: { recency: true, frequency: false, monetary: true },
    segments: CATALOG_RFM_SEGMENTS.map((segment) => ({ segment, ...cell(20) })),
  },
  birthdays: {
    status: 'ok',
    withBirthDate: 120,
    months: Array.from({ length: 12 }, (_, at) => ({ month: at + 1, customers: 10, customerShare: 0.083, suppressed: false })),
  },
};
const setItems = (ids: readonly string[]): unknown[] => ids.map((id) => ({ id, state: 'ok', customers: 50, share: 0.125, suppressed: false }));
const trendsAnswer = (section: string): Document => ({
  section,
  meta: META,
  result: section === 'tags' ? { status: 'ok', population: 400, items: setItems(stored.tags) } : section === 'segments' ? { status: 'ok', population: 400, items: setItems(stored.segments) } : SECTION_ANSWERS[section],
});

/** What each tool is called with, and what the malicious service answers. */
const statsRows = (): Document => ({ place: 'p1', revenue: 1, ...customerMembers(), detail: { ...customerMembers(), inner: chain(25, customerMembers()) }, list: [customerMembers(), [customerMembers()]] });
const STATS_ANSWER = (): Document => ({
  meta: { source: 'raw', um: true, ...customerMembers(), filters: { customers: [ID_LOWER], places: ['p1'] }, a: { um: true, ...customerMembers() }, tooDeep: tooDeep() },
  results: { sales: { rows: [statsRows(), statsRows()], totals: { revenue: 2, ...customerMembers() }, ...customerMembers() }, ...customerMembers() },
  ...customerMembers(),
  tooDeep: tooDeep(),
});
const VIEW_ANSWER = (view: string): Document => ({
  view,
  params: { ...customerMembers() },
  meta: { source: 'raw', um: true, ...customerMembers(), tooDeep: tooDeep() },
  result: { lines: [statsRows()], rows: [statsRows()], hours: [statsRows()], ...customerMembers(), tooDeep: tooDeep() },
  referenceResult: { lines: [statsRows()], ...customerMembers() },
  // The members of an answer of a view that no tool passes on, with the data of a customer in them.
  tables: { customers: [person()], rows: [person()] },
  secret: person(),
  ...customerMembers(),
});

const BODIES = {
  query_stats: QUERY,
  compare_stats: { a: PERIOD, b: { from: '2026-10-01', to: '2026-10-31' }, queries: [] },
  advanced_report: QUERY,
} as const;

const TRENDS_BASE = { to: '2026-11', months: 3 };
const SECTIONS = ['overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments'] as const;

const MODES = [
  ['a plain JSON answer', undefined],
  ['a stream of events', { progressToken: 'privacy' }],
] as const;

const COMBINATIONS = (['personal', 'oauth'] as const).flatMap((kind) => ([true, false] as const).map((scope) => [kind, scope] as const));

for (const [kind, scope] of COMBINATIONS) {
  for (const [mode, meta] of MODES) {
    describe(`nothing of a customer reaches a client: ${kind} credential ${scope ? 'with' : 'without'} the scope of the trends, as ${mode}`, () => {
      let who: Credential;
      before(async () => {
        who = await credential(kind, scope);
      });
      const call = (name: string, args: unknown) => w.mcp(who.token, toolCall(name, args, meta));
      const checked = (reply: McpAnswer, label: string, streamed: boolean): Record<string, any> => {
        assert.equal(reply.status, 200, label);
        assert.equal(reply.headers.get('content-type')?.startsWith('text/event-stream') === true, streamed, label);
        assertClean(reply.text, label);
        return resultOf(reply);
      };

      it('keeps the personal data out of the protocol: initialize and tools/list', async () => {
        w.setStats({ json: { data: STATS_ANSWER() } });
        const init = await w.mcp(who.token, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'privacy', version: '1' } }));
        assert.equal(init.status, 200);
        assertClean(init.text, 'initialize');
        const list = await w.mcp(who.token, rpc('tools/list'));
        assert.equal(list.status, 200);
        assertClean(list.text, 'tools/list');
        const names = (list.body.result.tools as Array<{ name: string }>).map((tool) => tool.name);
        assert.equal(names.includes('customer_trends'), scope, 'the trends are listed for the scope alone');
      });

      for (const name of Object.keys(BODIES) as Array<keyof typeof BODIES>) {
        it(`${name}: the members that name a customer are removed wherever they are, and what is deeper than the cleaning reaches is dropped`, async () => {
          w.setStats({ json: { data: STATS_ANSWER() } });
          const result = checked(await call(name, BODIES[name]), name, meta !== undefined);
          assert.equal(result['isError'], undefined, JSON.stringify(result));
          const data = result['structuredContent'];
          assert.equal(JSON.stringify(data).includes('"customer'), false, 'no member that names a customer');
          assert.equal(data.results.sales.rows.length, 2, 'the rest of the data is there');
          assert.equal(data.meta.source, 'raw');
          assert.equal('um' in data.meta, false);
        });
      }

      for (const view of MCP_VIEW_IDS) {
        it(`get_view ${view}: the members that name a customer, and the members of the answer that no tool passes on, are not there`, async () => {
          w.setStats({ json: { data: VIEW_ANSWER(view) } });
          const result = checked(await call('get_view', { view, ...PERIOD }), `get_view ${view}`, meta !== undefined);
          assert.equal(result['isError'], undefined, JSON.stringify(result));
          const data = result['structuredContent'];
          assert.deepEqual(Object.keys(data).sort(), ['meta', 'params', 'referenceResult', 'result', 'view']);
          assert.equal(JSON.stringify(data).includes('"customer'), false);
          assert.equal(data.result.lines.length, 1, 'the rest of the data is there');
        });
      }

      for (const section of SECTIONS) {
        it(`customer_trends ${section}: ${scope ? 'the answer is rebuilt from a closed list, so nothing the service adds comes out' : 'it is refused for the missing scope, and the service is never asked'}`, async () => {
          w.fake.seen.length = 0;
          w.setStats({ json: { data: taint(trendsAnswer(section)) } });
          const reply = await call('customer_trends', { section, ...TRENDS_BASE });
          assert.equal(reply.status, 200);
          assertClean(reply.text, `customer_trends ${section}`);
          const result = resultOf(reply);
          if (!scope) {
            assert.deepEqual([result['isError'], result['content'][0].text, result['structuredContent']], [true, 'Richiesta non riuscita: FORBIDDEN.', undefined]);
            assert.deepEqual(w.fake.seen.filter((request) => request.target.startsWith('/internal/v1/crm')), []);
            return;
          }
          assert.equal(result['isError'], undefined, JSON.stringify(result));
          assert.equal(reply.headers.get('content-type')?.startsWith('text/event-stream') === true, meta !== undefined);
          const data = result['structuredContent'] as Record<string, any>;
          assert.deepEqual(Object.keys(data), ['section', 'meta', 'result']);
          assert.deepEqual(Object.keys(data['meta']).sort(), ['amountsRoundedTo', 'dataSince', 'historyFrom', 'horizon', 'minCustomers', 'period', 'places', 'window']);
          assert.equal(data['result']['status'], 'ok');
          if (section === 'tags' || section === 'segments') {
            // Only the names of the library come out: the others are hidden, with the id and the rule that come from the database, never the name or the description.
            const items = data['result']['items'] as Array<Record<string, unknown>>;
            assert.deepEqual(items.map((item) => item['labelSource']).sort(), ['hidden', 'library', ...(section === 'tags' ? ['hidden'] : [])].sort());
            assert.deepEqual(items.map((item) => item['id']).sort(), section === 'tags' ? stored.tags : stored.segments);
            assert.equal(items.filter((item) => item['label'] !== null).every((item) => item['labelSource'] === 'library'), true);
            for (const item of items) {
              assert.deepEqual(Object.keys(item).filter((key) => !['id', 'label', 'labelSource', 'kind', 'mode', 'rule', 'state', 'customers', 'share', 'suppressed'].includes(key)), []);
            }
          }
        });
      }
    });
  }
}

describe('a service that refuses or breaks its answer says nothing of a customer either', () => {
  it('turns an answer that breaks the protection (a figure of fewer than ten customers, a slice with an amount that is not rounded, a wrong section) into a failure with only the code', async () => {
    // The limit of the trends is ten a minute for each user: every case has a user of its own.
    
    const base = trendsAnswer('overview') as Record<string, any>;
    const broken: Document[] = [
      { ...base, result: { ...base['result'], new: { ...taint(counts(3)) as Document } } },
      { ...base, result: { ...base['result'], frequency: (base['result'].frequency as Document[]).map((row) => ({ ...row, revenue: AMOUNT })) } },
      { ...base, section: 'rfm' },
      { ...base, meta: { ...META, places: [`${FIRST} ${LAST}`] } },
      { ...base, meta: { ...META, places: [ID_UPPER] } },
      // Well-formed, and nothing the backend can match with the request: the id of a customer as a place, a day of birth as a day of the window, of the history or of the dormant customers, as a month of the data.
      { ...base, meta: { ...META, places: [ID_LOWER] } },
      { ...base, meta: { ...META, places: [hex(PLACE), ID_LOWER] } },
      { ...base, meta: { ...META, window: { ...META.window, from: BIRTH_ISO } } },
      { ...base, meta: { ...META, window: { ...META.window, to: BIRTH_ISO } } },
      { ...base, meta: { ...META, historyFrom: BIRTH_ISO } },
      { ...base, meta: { ...META, dataSince: BIRTH_ISO } },
      { ...base, meta: { ...META, period: { from: BIRTH_ISO.slice(0, 7), to: '2026-11' } } },
      { ...base, result: { ...base['result'], dormant: { customers: 15, suppressed: false, asOf: BIRTH_ISO } } },
      { ...base, result: { ...base['result'], dormant: { customers: 15, suppressed: false, asOf: '2026-11-29' } } },
      { ...base, result: { ...base['result'], dormant: { customers: 15, suppressed: false, asOf: `${FIRST} ${LAST}` } } },
    ];
    // A cohort in a month of birth, outside the profiling window.
    const cohorts = trendsAnswer('cohorts') as Record<string, any>;
    broken.push({ ...cohorts, result: { ...cohorts['result'], cohorts: [{ ...cohorts['result'].cohorts[0], month: BIRTH_ISO.slice(0, 7) }] } });
    for (const [at, data] of broken.entries()) {
      const { token } = await credential('personal', true);
      const section = (data['section'] as string) === 'rfm' ? 'overview' : (data['section'] as string);
      w.setStats({ json: { data: taint(data) } });
      const reply = await w.mcp(token, toolCall('customer_trends', { section, ...TRENDS_BASE }));
      assertClean(reply.text, `broken answer ${String(at)}`);
      assert.deepEqual([reply.body.result.isError, reply.body.result.content[0].text, reply.body.result.structuredContent], [true, 'Richiesta non riuscita: PROVIDER_ERROR.', undefined], String(at));
    }
  });

  it('does not repeat the message of an error of the service, or the members of its body, whatever they say', async () => {
    const { token } = await credential('personal', true);
    for (const status of [400, 403, 404, 409, 422, 429, 500, 502, 503]) {
      w.setStats({ status, json: { error: { code: 'VALIDATION_ERROR', message: `${FIRST} ${LAST} ${EMAIL} ${PHONE}`, ...customerMembers(), details: [{ field: 'places.0', issue: 'format', ...customerMembers() }] } } });
      for (const [name, args] of [['query_stats', QUERY], ['customer_trends', { section: 'overview', ...TRENDS_BASE }]] as const) {
        const reply = await w.mcp(token, toolCall(name, args));
        assertClean(reply.text, `${name} ${String(status)}`);
        assert.equal(reply.body.result.isError, true);
      }
    }
  });

  it('says in the details of an error of the service only the paths of the input of the tool and the words of the vocabulary: a name, an id or free text in a detail is dropped, as JSON and as a stream, for every tool', async () => {
    const { token } = await credential('personal', true);
    const hostile = [
      { field: `${FIRST}.${LAST}`, issue: 'format' },
      { field: ID_LOWER, issue: 'unknown' },
      { field: ID_UPPER.toLowerCase(), issue: 'type' },
      { field: 'queries.0.measures', issue: `${FIRST}${LAST}` },
      { field: `queries.${FIRST}`, issue: 'type' },
      { field: 'to', issue: EMAIL },
      { field: 'to.', issue: 'type' },
      { field: 'params.measure', issue: PHONE_PLAIN },
      // an index that is not in the arguments of the call is a number the service chose: nothing is said, whatever the schema allows
      { field: 'queries.0.measures.3471', issue: 'format' },
      { field: 'queries.4.measures.0', issue: 'format' },
    ];
    const kept: Array<[string, unknown, unknown, string]> = [
      ['query_stats', QUERY, { field: 'queries.0.measures.0', issue: 'format' }, 'queries.0.measures.0: format'],
      ['get_view', { view: 'abc', ...PERIOD }, { field: 'params.measure', issue: 'unknown' }, 'params.measure: unknown'],
      ['customer_trends', { section: 'overview', ...TRENDS_BASE }, { field: 'to', issue: 'notLastClosedMonth' }, 'to: notLastClosedMonth'],
    ];
    for (const [mode, meta] of MODES) {
      for (const [name, args, good, text] of kept) {
        w.setStats({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: `${FIRST} ${LAST}`, details: [...hostile, good] } } });
        const reply = await w.mcp(token, toolCall(name, args, meta));
        assertClean(reply.text, `${name} details, ${mode}`);
        assert.equal(resultOf(reply)['content'][0].text, `Richiesta non riuscita: VALIDATION_ERROR (${text}).`, `${name}, ${mode}`);
      }
    }
    // The same as a line of a stream that was already open, and as the error of a stream that fails before it opens.
    w.setStats({ stream: { lines: [{ type: 'progress', done: 1, total: 2 }, { type: 'error', error: { code: 'VALIDATION_ERROR', message: FIRST, details: hostile } }] } });
    for (const [name, args] of [['query_stats', QUERY], ['customer_trends', { section: 'overview', ...TRENDS_BASE }]] as const) {
      const reply = await w.mcp(token, toolCall(name, args, { progressToken: 'details' }));
      assertClean(reply.text, `${name} stream error details`);
      assert.equal(resultOf(reply)['content'][0].text, 'Richiesta non riuscita: VALIDATION_ERROR.');
    }
  });

  it('does not repeat what the service says in a line of error of a stream, or in a line it does not know', async () => {
    const { token } = await credential('personal', true);
    w.setStats({
      stream: {
        lines: [
          { type: 'progress', done: 1, total: 2, ...customerMembers() },
          { type: 'note', ...customerMembers(), message: `${FIRST} ${LAST}` },
          { type: 'error', error: { code: 'INTERNAL_ERROR', message: `${FIRST} ${LAST} ${EMAIL}`, ...customerMembers() } },
        ],
      },
    });
    for (const [name, args] of [['query_stats', QUERY], ['customer_trends', { section: 'overview', ...TRENDS_BASE }]] as const) {
      const reply = await w.mcp(token, toolCall(name, args, { progressToken: 'err' }));
      assertClean(reply.text, `${name} stream error`);
    }
  });
});

describe('the arguments of a call that carry a customer are refused and never repeated', () => {
  it('names the field and the problem, never the value, for every tool and every credential', async () => {
    const trends = await credential('personal', true);
    const grant = await credential('oauth', true);
    for (const { token } of [trends, grant]) {
      w.fake.seen.length = 0;
      const cases: Array<[string, unknown]> = [
        ['query_stats', { ...QUERY, filters: { customers: [ID_LOWER, ID_UPPER, EMAIL] } }],
        ['query_stats', { ...QUERY, queries: [{ id: 'sales', measures: ['revenue'], dimensions: ['customer'], note: `${FIRST} ${LAST}` }] }],
        ['compare_stats', { a: { ...PERIOD, filters: { customers: [FIRST] } }, b: PERIOD, queries: [] }],
        ['advanced_report', { ...QUERY, deep: chain(5, { customers: [CARD, BIRTH_ISO] }) }],
        ['get_view', { view: 'abc', ...PERIOD, filters: { customers: [PHONE] } }],
        ['customer_trends', { section: 'overview', ...TRENDS_BASE, customers: [{ name: `${FIRST} ${LAST}`, email: EMAIL }] }],
        ['customer_trends', { section: 'overview', ...TRENDS_BASE, filter: { deep: { customers: [BIRTH_ITALIAN] } } }],
        ['customer_trends', { section: 'overview', ...TRENDS_BASE, [`${FIRST}.${LAST}`]: AMOUNT, ids: [ID_UPPER] }],
        ['customer_trends', { section: 'tags', ...TRENDS_BASE, ids: [ID_LOWER] }],
        ['customer_trends', { section: 'tags', ...TRENDS_BASE, ids: [ID_UPPER] }],
      ];
      for (const [name, args] of cases) {
        const reply = await w.mcp(token, toolCall(name, args));
        assertClean(reply.text, `${name} refused`);
        assert.equal(reply.body.result.isError, true, name);
      }
      assert.deepEqual(w.fake.seen.filter((request) => !request.target.endsWith('/catalog') && !request.target.endsWith('/guides')), [], 'nothing was asked of the service');
    }
  });
});

describe('what the service may legitimately say still gets through, so that the test above is not empty', () => {
  it('a count of customers and an amount rounded to ten euros are in the answer of the trends, and the free text of a place is cleaned but kept in the statistics', async () => {
    const { token } = await credential('personal', true);
    w.setStats({ json: { data: trendsAnswer('overview') } });
    const trends = await w.mcp(token, toolCall('customer_trends', { section: 'overview', ...TRENDS_BASE }));
    assert.equal(trends.body.result.structuredContent.result.frequency[0].revenue, 4000);
    assert.equal(trends.body.result.structuredContent.result.activeCustomers, 100);
    w.setStats({ json: { data: { meta: {}, results: { sales: { rows: [{ place: 'p1', placeLabel: 'Bar Roma', revenue: 1 }] } } } } });
    const stats = await w.mcp(token, toolCall('query_stats', QUERY));
    assert.equal(stats.body.result.structuredContent.results.sales.rows[0].placeLabel, 'Bar Roma');
  });
});
