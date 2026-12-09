import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describeCatalog } from '../../src/catalog/describe.ts';
import { DERIVED_COLUMNS } from '../../src/catalog/derived.ts';
import { buildBodySchemas } from '../../src/catalog/json-schemas.ts';
import { compareValues } from '../../src/compare/compare.merge.ts';
import type { CompareResult, CompareRow } from '../../src/compare/compare.merge.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { GUIDES } from '../../src/guides/guides.ts';
import { DIMENSIONS, DIMENSION_NAMES } from '../../src/semantic/catalog.ts';
import { OTHERS } from '../../src/semantic/compile.ts';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { MAX_QUERIES, parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { abcOf } from '../../src/views/abc.ts';
import { growthOf } from '../../src/views/growth.ts';
import { marginsOf } from '../../src/views/margins.ts';
import { VIEWS, viewOf } from '../../src/views/registry.ts';
import type { OnePeriodView, ViewDefinition, ViewParams } from '../../src/views/registry-types.ts';
import { contributionWaterfall } from '../../src/views/waterfall.ts';

/** Every combination of the parameters of a view, from the enums of its JSON Schema. */
function paramChoices(view: ViewDefinition): ViewParams[] {
  const properties = view.params.jsonSchema['properties'] as Record<string, { enum: string[] }>;
  return Object.entries(properties).reduce<ViewParams[]>((all, [name, schema]) => all.flatMap((params) => schema.enum.map((value) => ({ ...params, [name]: value }))), [{}]);
}

/** Every set of queries a view may read. */
const queriesOf = (view: ViewDefinition): Array<readonly Record<string, unknown>[]> => paramChoices(view).flatMap((params) => [view.queries(params, false), view.queries(params, true)]);

test('the registry: nineteen views with distinct ids, found by id only', () => {
  assert.deepEqual(
    VIEWS.map((view) => [view.id, view.sides]),
    [
      ['abc', 'one'],
      ['margins', 'one'],
      ['growth', 'reference'],
      ['compareWaterfalls', 'two'],
      ['operatorAttention', 'one'],
      ['weekdayHourHeat', 'one'],
      ['placeHours', 'one'],
      ['shareSeries', 'one'],
      ['salesByDay', 'one'],
      ['gamesBalance', 'one'],
      ['tgmTrend', 'one'],
      ['todayPace', 'today'],
      ['placesProfile', 'one'],
      ['yearSeasonality', 'today'],
      ['productsByPlace', 'one'],
      ['productPriceTrend', 'one'],
      ['stoppedProducts', 'one'],
      ['categoryAttach', 'one'],
      ['productPairs', 'one'],
    ],
  );
  assert.equal(new Set(VIEWS.map((view) => view.id)).size, VIEWS.length);
  // what a view of one period may be asked: a reference (and the raw results of the page) only where the page needs it
  assert.deepEqual(
    VIEWS.filter((view) => view.sides === 'one').map((view) => [view.id, (view as OnePeriodView).reference, view.tables]),
    [
      ['abc', 'none', false],
      ['margins', 'none', false],
      ['operatorAttention', 'none', false],
      ['weekdayHourHeat', 'none', false],
      ['placeHours', 'optional', true],
      ['shareSeries', 'optional', true],
      ['salesByDay', 'optional', true],
      ['gamesBalance', 'optional', false],
      ['tgmTrend', 'optional', false],
      ['placesProfile', 'optional', true],
      ['productsByPlace', 'none', false],
      ['productPriceTrend', 'none', false],
      ['stoppedProducts', 'none', false],
      ['categoryAttach', 'none', false],
      ['productPairs', 'none', false],
    ],
  );
  assert.equal(viewOf('margins'), VIEWS[1]);
  assert.equal(viewOf('toString'), undefined);
  assert.equal(viewOf(undefined), undefined);
});

test('no view reads the customers: no dimension of the customer, no filter of the customers, fixed or allowed', () => {
  for (const view of VIEWS) {
    assert.ok(!('customers' in (view.filters.fixed ?? {})), view.id);
    assert.ok(!(view.filters.allowed as readonly string[]).includes('customers'), view.id);
    for (const queries of queriesOf(view)) {
      assert.ok(queries.length <= MAX_QUERIES, view.id);
      for (const query of queries) {
        const names = [...((query['dimensions'] as string[] | undefined) ?? []), ...(query['measures'] as string[])];
        assert.ok(names.every((name) => !/customer/i.test(name)), `${view.id}: ${names.join(',')}`);
      }
      // and every query passes the validation of any client, with the fixed filters of the view
      assert.doesNotThrow(() => parseQueryRequest({ period: 'today', ...(view.filters.fixed === undefined ? {} : { filters: view.filters.fixed }), queries }), view.id);
    }
  }
});

test('the parameters of every view refuse an id: of a place, of a customer, or in any key', () => {
  const id = '81'.repeat(12);
  for (const view of VIEWS) {
    const properties = Object.keys(view.params.jsonSchema['properties'] as object);
    for (const raw of [{ place: id }, { customer: id }, { places: [id] }, ...properties.map((name) => ({ [name]: id }))]) {
      const issues: ErrorDetail[] = [];
      view.params.parse(raw, issues);
      assert.ok(issues.length > 0, `${view.id} ${JSON.stringify(raw)}`);
      assert.ok(!JSON.stringify(issues).includes(id));
    }
  }
});

/** A row by product with the bases of the margin and fields a view must never copy. */
const productRow = (index: number): Record<string, unknown> => ({
  product: `p${String(index)}`,
  productLabel: `P${String(index)}`,
  productName: 'Name',
  productCode: 'C',
  lineRevenue: 2000 - index,
  quantity: 1,
  lineNet: 10,
  lineNetWithAverageCost: 10,
  marginAverage: index % 3 === 0 ? -1 : 5,
  customer: '81'.repeat(12),
  customerLabel: 'Mario Rossi',
});

const KEYS = new Set(['product', 'productLabel', 'productName', 'productCode', 'category', 'categoryLabel', 'place', 'placeLabel']);

/** The objects of a result that carry fields of a row: the `key` of the lines and points, the rows of the growth, the `key` of the steps. */
function copiedFields(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((entry) => copiedFields(entry, into));
  } else if (typeof value === 'object' && value !== null) {
    for (const [name, entry] of Object.entries(value)) {
      if (name === 'key') {
        into.push(...Object.keys(entry as object));
      } else if (name === 'growth' || name === 'decline') {
        for (const row of entry as Array<Record<string, unknown>>) {
          into.push(...Object.keys(row).filter((field) => !['values', 'presence', 'others'].includes(field)));
        }
      } else {
        copiedFields(entry, into);
      }
    }
  }
  return into;
}

test('the results stay within the most lines of each view and copy only the fields of the allowlist', () => {
  const rows = [...Array.from({ length: 1000 }, (_, index) => productRow(index)), { ...productRow(9999), product: OTHERS }];
  const result: QueryResult = { rows, totals: { lineRevenue: 2_000_000, quantity: 1001 }, truncated: true };
  const view = (id: string): ViewDefinition => viewOf(id) as ViewDefinition;
  for (const measure of ['revenue', 'quantity', 'margin'] as const) {
    const abc = abcOf(result, measure);
    assert.ok(abc !== null && abc.lines.length <= view('abc').maxLines && abc.lines.length >= 667, measure);
    assert.ok(copiedFields(abc).every((field) => KEYS.has(field)));
  }
  assert.equal(abcOf(result, 'revenue')?.lines.length, 1001);
  const margins = marginsOf(result);
  assert.ok(margins.points.length <= view('margins').maxLines && margins.points.length > 600);
  assert.ok(margins.toReview.length <= 10);
  assert.ok(copiedFields(margins).every((field) => KEYS.has(field)));
  const compared: CompareResult = {
    rows: rows.map((row, index): CompareRow => ({ ...row, values: { lineRevenue: compareValues(index % 2 === 0 ? 0 : 10, index % 2 === 0 ? 10 : 0), quantity: compareValues(1, 1) }, presence: 'both', others: row['product'] === OTHERS })),
    totals: {},
    truncated: { a: true, b: false },
  };
  const growth = growthOf(compared);
  assert.equal(growth.growth.length, view('growth').maxLines);
  assert.equal(growth.decline.length, view('growth').maxLines);
  assert.ok(copiedFields(growth).every((field) => KEYS.has(field)));
  const places: CompareResult = {
    rows: Array.from({ length: 30 }, (_, index): CompareRow => ({ place: `p${String(index)}`, placeLabel: 'P', customerLabel: 'Mario Rossi', values: { revenue: compareValues(0, index + 1) }, presence: 'both', others: false })),
    totals: { revenue: compareValues(0, 1000) },
    truncated: { a: false, b: false },
  };
  const steps = contributionWaterfall(places, 'revenue', ['place', 'placeLabel'])?.steps ?? [];
  assert.equal(steps.length, view('compareWaterfalls').maxLines);
  assert.ok(copiedFields({ steps }).every((field) => KEYS.has(field)));
  assert.ok(!JSON.stringify([abcOf(result, 'margin'), margins, growth, steps]).includes('Mario'));
});

/** The words that would name the modality of the token. */
const UM = [/\bUM\b/, /umMode/, /modalit[àa] UM/i, /sType/];

test('the texts of the views, of their catalog entries and of their guides never name the modality UM', () => {
  const guides = new Map(GUIDES.map((guide) => [guide.id, guide]));
  for (const view of VIEWS) {
    const texts = [JSON.stringify(view.title), JSON.stringify(view.description), JSON.stringify(view.params.jsonSchema)];
    for (const id of view.guides) {
      const guide = guides.get(id);
      assert.ok(guide !== undefined, `${view.id}: guide ${id}`);
      texts.push(JSON.stringify(guide));
    }
    for (const text of texts) {
      for (const pattern of UM) {
        assert.ok(!pattern.test(text), `${view.id}: ${String(pattern)}`);
      }
    }
  }
  for (const lang of ['it', 'en']) {
    const catalog = describeCatalog(lang, 'full');
    const text = JSON.stringify({ views: catalog.views, view: catalog.schemas.view });
    for (const pattern of UM) {
      assert.ok(!pattern.test(text), String(pattern));
    }
  }
});

test('the catalog lists the views and the schema of their body, one per view, without the raw results of the page', () => {
  const it = describeCatalog('it', 'full');
  const en = describeCatalog('fr', 'full');
  assert.deepEqual(
    it.views.map((view) => [view.id, view.sides, view.reference, view.guides]),
    VIEWS.map((view) => [view.id, view.sides, view.sides === 'reference' ? 'required' : view.sides === 'one' ? view.reference : 'none', view.guides]),
  );
  assert.equal(it.views[0]?.title, 'Analisi ABC dei prodotti');
  assert.equal(en.views[0]?.title, 'ABC analysis of the products');
  assert.deepEqual(it.views[0]?.params, VIEWS[0]?.params.jsonSchema);
  const schema = buildBodySchemas('full').view;
  const entries = schema['oneOf'] as Array<{ required: string[]; properties: Record<string, { const?: string; properties?: Record<string, unknown> }> }>;
  assert.deepEqual(
    entries.map((entry) => entry.properties['view']?.const),
    VIEWS.map((view) => view.id),
  );
  assert.deepEqual(
    entries.map((entry) => entry.required),
    [['view'], ['view'], ['view', 'reference'], ['view', 'a', 'b'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view'], ['view']],
  );
  // a view of one period that admits a reference publishes it, never required; the others do not publish it
  assert.deepEqual(
    entries.map((entry) => 'reference' in entry.properties),
    VIEWS.map((view) => view.sides === 'reference' || (view.sides === 'one' && view.reference === 'optional')),
  );
  assert.ok(!('filters' in (entries[0]?.properties ?? {})) && !('queries' in (entries[0]?.properties ?? {})));
  const sides = entries[3]?.properties ?? {};
  assert.deepEqual(Object.keys(sides), ['view', 'params', 'a', 'b']);
  assert.deepEqual(Object.keys((sides['a']?.properties?.['filters'] as { properties: object }).properties), ['operators']);
  assert.ok('reference' in (sides['a']?.properties ?? {}) && !('reference' in (sides['b']?.properties ?? {})));
  // the view of the day in progress publishes only the places and the parameters: no period, hours, reference or sides
  for (const id of ['todayPace', 'yearSeasonality']) {
    const today = entries.find((entry) => entry.properties['view']?.const === id);
    assert.deepEqual(Object.keys(today?.properties ?? {}), ['view', 'params', 'places'], id);
    assert.equal((today as { additionalProperties?: boolean }).additionalProperties, false, id);
    assert.equal(it.views.find((view) => view.id === id)?.sides, 'today', id);
  }
  // the mix of the shares publishes the document types
  const shares = entries.find((entry) => entry.properties['view']?.const === 'shareSeries');
  assert.deepEqual((shares?.properties['params'] as { properties: { mix: { enum: string[] } } }).properties.mix.enum, ['payments', 'orderChannels', 'documentTypes']);
  // the period only the server asks for is never published
  assert.ok(!JSON.stringify(schema).includes('last12Months'));
  assert.ok(!JSON.stringify(it).includes('last12Months'));
  const text = JSON.stringify(schema);
  for (const word of ['tables', 'source', 'customers', 'crm']) {
    assert.ok(!text.toLowerCase().includes(word), word);
  }
});

test('the views import nothing of the CRM and never build its paths', () => {
  const folder = new URL('../../src/views/', import.meta.url);
  for (const name of readdirSync(folder)) {
    const text = readFileSync(new URL(name, folder), 'utf8');
    assert.ok(!/from '(\.\.?\/)+crm\//.test(text), name);
    assert.ok(!text.includes('/crm/'), name);
  }
});

test('the catalog text that describes the meta of an answer does not name the modality of the token', () => {
  for (const lang of ['it', 'en']) {
    const answer = describeCatalog(lang, 'full').answer;
    assert.ok(/meta:/.test(answer), lang);
    assert.ok(!/\bum\b/i.test(answer), lang);
  }
});

test('the introduction and the description of the meta of the catalog never name the modality of the token, in either language', () => {
  // only the introductory texts: "modalità di pagamento" is a legitimate text elsewhere in the catalog
  const patterns = [/modalit[àa]/i, /\bmodes?\b/i];
  for (const lang of ['it', 'en']) {
    const catalog = describeCatalog(lang, 'full');
    const texts = { summary: catalog.summary, answer: catalog.answer, bodies: Object.values(catalog.bodies).join(' ') };
    for (const [name, text] of Object.entries(texts)) {
      assert.ok(text.length > 0, `${lang} ${name}`);
      for (const pattern of patterns) {
        assert.ok(!pattern.test(text), `${lang} ${name}: ${String(pattern)}`);
      }
    }
  }
});

test('no view names a user but the attention of the operators (and the table of the operators of the comparison), and only by the operator', () => {
  const users = DIMENSION_NAMES.filter((name) => (DIMENSIONS[name] as { namedBy?: string }).namedBy === 'user');
  assert.ok(users.includes('operator') && users.length >= 4);
  for (const view of VIEWS) {
    const dimensions = new Set(queriesOf(view).flatMap((queries) => queries.flatMap((query) => (query['dimensions'] as string[] | undefined) ?? [])));
    const named = users.filter((name) => dimensions.has(name));
    // the comparison reads the table of its operators (already the case before these views); no other view reads a user
    assert.deepEqual(named, ['operatorAttention', 'compareWaterfalls'].includes(view.id) ? ['operator'] : [], view.id);
  }
});

test('the fixed filters of the views of the tobaccos, games and monopoly are never mixed with the ones of the client', () => {
  for (const id of ['gamesBalance', 'tgmTrend']) {
    const view = viewOf(id) as ViewDefinition;
    assert.deepEqual(view.filters, { fixed: { tgm: true }, allowed: [] }, id);
  }
  for (const view of VIEWS.filter((one) => one.sides === 'one' && !['gamesBalance', 'tgmTrend', 'abc', 'margins', 'productsByPlace', 'productPriceTrend'].includes(one.id))) {
    assert.deepEqual(view.filters, { allowed: [] }, view.id);
  }
});

/** A row of every shape the views read, with a customer, an operator and fields no view copies. */
const loaded = (extra: Record<string, unknown>): Record<string, unknown> => ({ customer: '81'.repeat(12), customerLabel: 'Mario Rossi', customerName: 'Mario', surname: 'Rossi', secretField: 'SECRET', ...extra });

test('the new views copy nothing of a sale with a customer, and carry no BigInt, NaN or infinity in their JSON', () => {
  const rows = (items: Array<Record<string, unknown>>): QueryResult => ({ rows: items.map(loaded), totals: { winsCount: 1, winsAmount: 1 }, truncated: false });
  const period = { period: { from: '2026-05-01', to: '2026-05-31' } };
  const view = (id: string): ViewDefinition => viewOf(id) as ViewDefinition;
  const out = [
    (view('operatorAttention') as OnePeriodView).derive({ sales: rows([{ operator: 'u1', operatorLabel: 'U1', place: 'p', placeLabel: 'P', salesCount: 30, revenue: 100, averageTicket: 3.3, refundAmount: 50 }]), salesByPlace: rows([{ place: 'p', placeLabel: 'P', salesCount: 30, revenue: 1000, averageTicket: 33, refundAmount: 1 }]), log: rows([]), logByPlace: rows([]) }, {}, period),
    (view('weekdayHourHeat') as OnePeriodView).derive({ heat: rows([{ weekday: 1, hour: 9, revenue: 1, salesCount: 1, averageTicket: 1, covers: 1, averagePerCover: 1 }]) }, {}, period),
    (view('placeHours') as OnePeriodView).derive({ byPlace: rows([{ place: 'a', placeLabel: 'A', revenue: 2 }, { place: 'b', placeLabel: 'B', revenue: 1 }]), placeHours: rows([{ place: 'a', hour: 9, revenue: 2, salesCount: 1 }]) }, {}, period),
    (view('shareSeries') as OnePeriodView).derive({ methodTime: rows([{ day: '2026-05-01', paymentChannel: 'cash', paymentChannelLabel: 'Cash', paymentAmount: 3 }]), typeTime: rows([{ day: '2026-05-01', paymentType: 'x', paymentTypeLabel: 'X', revenue: 3 }]) }, { mix: 'payments', grain: 'day' }, period),
    (view('salesByDay') as OnePeriodView).derive({ daily: rows([{ day: '2026-05-02', revenue: 3 }]) }, {}, period),
    (view('gamesBalance') as OnePeriodView).derive({ sold: rows([{ productType: 'games', product: 'g', productLabel: 'G', lineRevenue: 3 }]), soldTypes: rows([{ productType: 'games', lineRevenue: 3 }]), wins: rows([{ winProduct: 'g', winProductLabel: 'G', winsCount: 1, winsAmount: 1 }]) }, {}, period),
    (view('tgmTrend') as OnePeriodView).derive({ kinds: rows([{ day: '2026-05-01', tgmKind: 'games', lineRevenue: 3 }]), games: rows([{ day: '2026-05-01', productType: 'games', lineRevenue: 3 }]), wins: rows([{ day: '2026-05-01', winsAmount: 1 }]) }, { grain: 'day' }, period),
  ];
  for (const result of out) {
    assert.notEqual(result, null);
    const text = JSON.stringify(result);
    for (const word of ['Mario', 'Rossi', '81'.repeat(12), 'SECRET', 'customer', 'secretField']) {
      assert.ok(!text.includes(word), word);
    }
    assert.ok(!/NaN|Infinity/.test(text));
  }
});

test('the computed columns of the catalog: the seven of the backoffice, only their definition, every operand a public measure, no word of the modality UM', () => {
  assert.deepEqual(
    DERIVED_COLUMNS.map((column) => column.id),
    ['averagePrice', 'averageTip', 'commissionRate', 'marginAveragePct', 'marginSimplePct', 'averageElectronic', 'unpaidShare', 'anomalyShare', 'discountRate'],
  );
  for (const lang of ['it', 'en']) {
    const catalog = describeCatalog(lang, 'full');
    assert.deepEqual(catalog.derivedColumns, DERIVED_COLUMNS);
    const measures = new Set(catalog.measures.map((measure) => measure.name));
    for (const column of catalog.derivedColumns) {
      assert.deepEqual(Object.keys(column), column.plus === undefined ? ['id', 'of', 'per', 'kind'] : ['id', 'of', 'per', 'plus', 'kind'], column.id);
      assert.ok(['money', 'percent'].includes(column.kind));
      for (const operand of [column.of, column.per, ...(column.plus === undefined ? [] : [column.plus])]) {
        assert.ok(measures.has(operand as never), `${column.id}: ${operand}`);
      }
    }
    assert.deepEqual(catalog.derivedColumns.filter((column) => column.plus !== undefined).map((column) => column.id), ['discountRate']);
    const text = JSON.stringify({ derivedColumns: catalog.derivedColumns, answer: catalog.answer });
    for (const pattern of UM) {
      assert.ok(!pattern.test(text), `${lang}: ${String(pattern)}`);
    }
    // the description says the formula
    assert.ok(catalog.answer.includes('derivedColumns') && catalog.answer.includes('of ÷ (per + plus)'), lang);
  }
});

test('the texts of the new views never name the modality UM, the CRM, the source or the raw results of the page, in either language', () => {
  for (const view of VIEWS) {
    for (const lang of ['it', 'en'] as const) {
      const text = JSON.stringify([view.title[lang], view.description[lang], view.params.jsonSchema]).toLowerCase();
      for (const word of ['crm', 'source', 'tables', 'customers']) {
        assert.ok(!text.includes(word), `${view.id} ${lang}: ${word}`);
      }
    }
  }
  const attention = (viewOf('operatorAttention') as ViewDefinition).description;
  assert.ok(/non una prova/.test(attention.it) && /not a proof/.test(attention.en));
  assert.ok(/senza identità/.test(attention.it) && /no identity/.test(attention.en));
});
