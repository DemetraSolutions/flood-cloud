import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { ADVANCED_REPORT_GUIDES } from '../../src/guides/advanced-report.ts';
import { CATEGORIES_GUIDES } from '../../src/guides/categories.ts';
import { CHANNELS_GUIDES } from '../../src/guides/channels.ts';
import { COMPARE_GUIDES } from '../../src/guides/compare.ts';
import { CRM_GUIDES } from '../../src/guides/crm.ts';
import { CUSTOMERS_GUIDES } from '../../src/guides/customers.ts';
import { DEVICES_GUIDES } from '../../src/guides/devices.ts';
import { OPERATORS_GUIDES } from '../../src/guides/operators.ts';
import { TGM_GUIDES } from '../../src/guides/tgm.ts';
import { DASHBOARD_GUIDES } from '../../src/guides/dashboard.ts';
import { PAYMENTS_GUIDES } from '../../src/guides/payments.ts';
import { SALES_GUIDES } from '../../src/guides/sales.ts';
import { TIME_SLOTS_GUIDES } from '../../src/guides/time-slots.ts';
import { checkedGuides, guideIssues, guideLang, localizedGuides, markup, markupIssues } from '../../src/guides/guide.ts';
import type { Guide } from '../../src/guides/guide.ts';
import { GLOSSARY_GUIDES } from '../../src/guides/glossary.ts';
import { GUIDES, guidesFor } from '../../src/guides/guides.ts';
import type { GuidesAnswer } from '../../src/guides/guides.route.ts';
import { createGuidesRoutes } from '../../src/guides/guides.route.ts';
import { GLOSSARY_FAMILY, GUIDES_PATH, GUIDE_ID_MAX_LENGTH, GUIDE_ID_PATTERN, GUIDE_TEXT_MAX_LENGTH } from '../../src/guides/paths.ts';
import { createRouter } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { MAX_LIMIT } from '../../src/semantic/compile.ts';
import { MAX_PERIOD_DAYS } from '../../src/semantic/query.schema.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { call, callBytes } from '../helpers/harness.ts';
import { HAS_BACKOFFICE_APP, backofficeGuideReferences, guideIdsIn } from '../helpers/backoffice-guides.ts';

const guide = (id: string, overrides: Partial<Guide> = {}): Guide => ({ id, title: { it: 'Titolo', en: 'Title' }, text: { it: 'Testo', en: 'Text' }, related: [], ...overrides });

/** The guides of every page, by family: each one keeps the ids of its family. */
const FAMILIES: Readonly<Record<string, readonly Guide[]>> = {
  dashboard: DASHBOARD_GUIDES,
  sales: SALES_GUIDES,
  payments: PAYMENTS_GUIDES,
  timeSlots: TIME_SLOTS_GUIDES,
  advancedReport: ADVANCED_REPORT_GUIDES,
  categories: CATEGORIES_GUIDES,
  channels: CHANNELS_GUIDES,
  compare: COMPARE_GUIDES,
  crm: CRM_GUIDES,
  customers: CUSTOMERS_GUIDES,
  devices: DEVICES_GUIDES,
  operators: OPERATORS_GUIDES,
  tgm: TGM_GUIDES,
};

test('every guide of a page is in its own family', () => {
  for (const [family, guides] of Object.entries(FAMILIES)) {
    assert.ok(guides.length > 0, family);
    assert.ok(guides.every((one) => one.id.startsWith(`${family}.`)), family);
  }
});

test('the registry is valid: unique well-formed ids, both languages, related guides that exist', () => {
  assert.deepEqual(guideIssues(GUIDES), []);
  assert.equal(GUIDES.length, Object.values(FAMILIES).reduce((sum, guides) => sum + guides.length, GLOSSARY_GUIDES.length));
  assert.equal(new Set(GUIDES.map((one) => one.id)).size, GUIDES.length);
  assert.ok(Object.isFrozen(GUIDES));
});

test('the registry has the glossary and the guides of every statistics page', () => {
  assert.equal(GLOSSARY_GUIDES.length, 15);
  assert.equal(GUIDES.length, 159);
  assert.deepEqual(
    SALES_GUIDES.map((one) => one.id),
    [
      'sales.places',
      'sales.daily',
      'sales.calendar',
      'sales.types',
      'sales.excluded',
      'sales.placeType',
      'sales.discountFigures',
      'sales.discountForms',
      'sales.discountsByPlace',
      'sales.discountsByOperator',
      'sales.weekdayProfile',
      'sales.anomalies',
      'sales.seasonality',
      'sales.placesScatter',
      'sales.itemsPerSale',
      'sales.typesOverTime',
      'sales.rooms',
      'sales.coversBySlot',
      'sales.roomSlot',
    ],
  );
  assert.equal(PAYMENTS_GUIDES.length, 19);
  assert.ok(PAYMENTS_GUIDES.every((one) => one.id.startsWith('payments.')));
  assert.deepEqual(
    TIME_SLOTS_GUIDES.map((one) => one.id),
    ['timeSlots.hours', 'timeSlots.byPlace', 'timeSlots.slots', 'timeSlots.heatmap'],
  );
  assert.ok(GUIDES.every((one) => !one.related.includes('glossary.umMode')));
  assert.ok(GLOSSARY_GUIDES.every((one) => one.id.startsWith(`${GLOSSARY_FAMILY}.`)));
  assert.deepEqual(
    DASHBOARD_GUIDES.map((one) => one.id),
    ['dashboard.sales', 'dashboard.covers', 'dashboard.byType', 'dashboard.byHour', 'dashboard.byPlace', 'dashboard.placeType', 'dashboard.todayPace'],
  );
  for (const one of GUIDES) {
    // a guide explains: every guide of a page has the four sections of the information panels, in both languages
    if (!one.id.startsWith(`${GLOSSARY_FAMILY}.`)) {
      for (const heading of ['**Che cosa vedi**', '**Come si calcola**', '**Come si legge**', '**Da tenere presente**']) {
        assert.ok(one.text.it.includes(heading), `${one.id} lacks ${heading}`);
      }
      for (const heading of ['**What you see**', '**How it is computed**', '**How to read it**', '**Keep in mind**']) {
        assert.ok(one.text.en.includes(heading), `${one.id} lacks ${heading}`);
      }
      assert.ok(one.related.some((id) => id.startsWith('glossary.')), `${one.id} points to no glossary guide`);
    }
  }
});

test('the guides of the ST27 cards exist, in both languages, and never name the UM modality or quotes', () => {
  const ids = ['operators.operatorHour', 'operators.tipsTime', 'operators.logsTime', 'payments.unpaid', 'payments.anomalies', 'payments.creditNotesDeferred', 'payments.commissionSimulator', 'channels.deliveryUsers', 'channels.orderTypeHour'];
  for (const id of ids) {
    const one = GUIDES.find((candidate) => candidate.id === id);
    assert.ok(one !== undefined, id);
    assert.ok(one.text.it.length > 0 && one.text.en.length > 0, id);
    assert.doesNotMatch(`${one.title.it} ${one.text.it} ${one.title.en} ${one.text.en}`, /\bUM\b|preventiv|quote/i, id);
  }
  const commission = GUIDES.find((candidate) => candidate.id === 'payments.commissionSimulator');
  assert.match(commission?.text.it ?? '', /non viene salvata/);
  assert.match(commission?.text.en ?? '', /not saved/);
});

test('the id pattern accepts a family and one to four names and refuses the rest', () => {
  for (const id of ['glossary.revenue', 'dashboard.byHour', 'sales.daily.chart', 'a.b-c.D1.e.f']) {
    assert.match(id, GUIDE_ID_PATTERN, id);
  }
  for (const id of ['glossary', 'Glossary.revenue', '1a.b', 'a.b.c.d.e.f', 'a..b', 'a.b_c', 'a.b ', '']) {
    assert.doesNotMatch(id, GUIDE_ID_PATTERN, id);
  }
  assert.equal(GUIDE_ID_MAX_LENGTH, 80);
  assert.equal(GUIDE_TEXT_MAX_LENGTH, 6000);
});

test('the markup check finds an open bold mark and an empty item or heading, and ignores empty lines', () => {
  assert.deepEqual(markupIssues(markup('Paragraph with **bold** text', '', '   ', '**Heading**', '- item with **bold**')), []);
  assert.deepEqual(markupIssues('a **b'), ['unbalanced bold: a **b']);
  assert.deepEqual(markupIssues('ok\n-\n****'), ['empty line: -', 'empty line: ****']);
});

test('the guide check reports every kind of problem with the guide it belongs to', () => {
  const long = 'x'.repeat(GUIDE_TEXT_MAX_LENGTH + 1);
  const issues = guideIssues([
    guide('a.one'),
    guide('a.one'),
    guide('bad id'),
    guide(`a.${'x'.repeat(GUIDE_ID_MAX_LENGTH)}`),
    guide('a.empty', { title: { it: '', en: 'Title' }, text: { it: 'Testo', en: '  ' } }),
    guide('a.long', { text: { it: long, en: 'Text' } }),
    guide('a.markup', { text: { it: 'Testo', en: 'Text **open' } }),
    guide('a.related', { related: ['a.one', 'a.missing', 'a.related'] }),
  ]);
  assert.deepEqual(issues, [
    'a.one: duplicate id',
    'bad id: invalid id',
    `a.${'x'.repeat(GUIDE_ID_MAX_LENGTH)}: invalid id`,
    'a.empty: empty it',
    'a.empty: empty en',
    'a.long: it text too long',
    'a.markup: en unbalanced bold: Text **open',
    'a.related: unknown related a.missing',
    'a.related: relates to itself',
  ]);
  assert.deepEqual(guideIssues([]), []);
});

test('a registry with a mistake does not load: the check throws and names every problem', () => {
  assert.throws(() => checkedGuides([guide('a.one'), guide('a.one', { related: ['a.zzz'] })]), /invalid guides: a\.one: duplicate id; a\.one: unknown related a\.zzz/);
  const valid = checkedGuides([guide('a.one'), guide('a.two', { related: ['a.one'] })]);
  assert.equal(valid.length, 2);
  assert.ok(Object.isFrozen(valid));
});

test('the language is Italian, English for any other', () => {
  assert.equal(guideLang('it'), 'it');
  assert.equal(guideLang('en'), 'en');
  assert.equal(guideLang('fr'), 'en');
  const italian = guidesFor('it', 'full');
  const english = guidesFor('de', 'full');
  assert.equal(italian.length, GUIDES.length);
  assert.equal(english.length, GUIDES.length);
  assert.equal(italian.find((one) => one.id === 'glossary.revenue')?.title, 'Venduto');
  assert.equal(english.find((one) => one.id === 'glossary.revenue')?.title, 'Revenue');
  assert.deepEqual(localizedGuides([guide('a.one', { related: ['a.two'] })], 'it'), [{ id: 'a.one', title: 'Titolo', text: 'Testo', related: ['a.two'] }]);
});

test('the limits the guides state are the ones of the service', () => {
  const others = GLOSSARY_GUIDES.find((one) => one.id === 'glossary.others')!;
  assert.equal(MAX_LIMIT, 1000);
  assert.ok(others.text.it.includes('1.000') && others.text.en.includes('1,000'));
  const period = GLOSSARY_GUIDES.find((one) => one.id === 'glossary.period')!;
  assert.ok(period.text.it.includes(`${String(MAX_PERIOD_DAYS)} giorni`) && period.text.en.includes(`${String(MAX_PERIOD_DAYS)} days`));
  const reference = GLOSSARY_GUIDES.find((one) => one.id === 'glossary.referencePeriod')!;
  assert.ok(reference.text.it.includes('364 giorni') && reference.text.en.includes('364 days'));
});

let server: StatsServer;
let base: string;
const clock = { now: Date.now() };

before(async () => {
  server = createStatsServer({
    router: createRouter(createGuidesRoutes()),
    verifier: createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => clock.now }),
    logger: createLogger({ level: 'error', write: () => undefined, now: () => clock.now }),
    pingCommon: async () => undefined,
    bodyLimitBytes: 65_536,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 10_000,
    now: () => clock.now,
  });
  base = `http://127.0.0.1:${await server.listen(0, '127.0.0.1')}`;
});
after(async () => {
  await server.close(1000);
});

const ask = (ctx: Record<string, unknown> = {}, body = '{}') => call({ base, clock }, GUIDES_PATH, { body, token: { target: GUIDES_PATH, body, ctx } });

test('the route answers every guide in the language of the token, English for any other', async () => {
  const answer = await ask({ lang: 'it' });
  assert.equal(answer.status, 200);
  const italian = (answer.json as { data: GuidesAnswer }).data;
  assert.equal(italian.lang, 'it');
  assert.equal(italian.guides.length, GUIDES.length);
  assert.equal(italian.guides.find((one) => one.id === 'dashboard.byHour')?.title, 'Venduto per ora');
  const english = ((await ask({ lang: 'fr' })).json as { data: GuidesAnswer }).data;
  assert.equal(english.lang, 'en');
  assert.equal(english.guides.find((one) => one.id === 'dashboard.byHour')?.title, 'Revenue by hour');
  assert.ok(english.guides.every((one) => one.related.every((id) => english.guides.some((other) => other.id === id))));
});

test('the guides are the same for every group and for the system context: byte-identical bodies', async () => {
  const askBytes = (ctx: Record<string, unknown>) => callBytes({ base, clock }, GUIDES_PATH, { token: { target: GUIDES_PATH, body: '{}', ctx } });
  const groupA = await askBytes({ lang: 'it', groupId: 'a'.repeat(24) });
  const groupB = await askBytes({ lang: 'it', groupId: 'e'.repeat(24), places: ['f'.repeat(24)], actor: { kind: 'user', id: 'e'.repeat(24), role: 'PA' } });
  const system = await askBytes({ lang: 'it', groupId: '0'.repeat(24), actor: { kind: 'user', id: '0'.repeat(24), role: 'SA' }, places: 'all' });
  assert.equal(groupA.status, 200);
  assert.deepEqual(groupB.body, groupA.body);
  assert.deepEqual(system.body, groupA.body);
  assert.deepEqual((await askBytes({ lang: 'en', groupId: 'e'.repeat(24) })).body, (await askBytes({ lang: 'en', groupId: '0'.repeat(24) })).body);
});

test('a body that is not empty is refused, the token is required', async () => {
  const refused = await ask({}, JSON.stringify({ groupId: 'x' }));
  assert.equal(refused.status, 422);
  assert.deepEqual((refused.json as { error: { details: unknown } }).error.details, [{ field: 'groupId', issue: 'unknown' }]);
  const noToken = await call({ base, clock }, GUIDES_PATH, { token: false });
  assert.equal(noToken.status, 401);
});

test('the guide references of a source are the ones written as guide: \'id\' or guide="id"', () => {
  assert.deepEqual(guideIdsIn(`const a = { guide: 'x.y' }; <fc-info guide="a.b" /> other: 'z' noguide: 'q' [guide]="'k'"`), ['x.y', 'a.b']);
});

// The backoffice refers to a guide by its id: a typo would show a button that opens nothing, so every reference of its sources must exist in the registry.
test('every guide the backoffice refers to exists', { skip: !HAS_BACKOFFICE_APP && 'the backoffice sources are not next to this service' }, () => {
  const known = new Set(GUIDES.map((one) => one.id));
  const missing = backofficeGuideReferences().filter((reference) => !known.has(reference.id));
  assert.deepEqual(missing, []);
});
