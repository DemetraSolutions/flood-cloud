import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describeCatalog } from '../../src/catalog/describe.ts';
import { buildBodySchemas } from '../../src/catalog/json-schemas.ts';
import { compareValues } from '../../src/compare/compare.merge.ts';
import type { CompareResult, CompareRow } from '../../src/compare/compare.merge.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { GUIDES } from '../../src/guides/guides.ts';
import { OTHERS } from '../../src/semantic/compile.ts';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { MAX_QUERIES, parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { abcOf } from '../../src/views/abc.ts';
import { growthOf } from '../../src/views/growth.ts';
import { marginsOf } from '../../src/views/margins.ts';
import { VIEWS, viewOf } from '../../src/views/registry.ts';
import type { ViewDefinition, ViewParams } from '../../src/views/registry-types.ts';
import { contributionWaterfall } from '../../src/views/waterfall.ts';

/** Every combination of the parameters of a view, from the enums of its JSON Schema. */
function paramChoices(view: ViewDefinition): ViewParams[] {
  const properties = view.params.jsonSchema['properties'] as Record<string, { enum: string[] }>;
  return Object.entries(properties).reduce<ViewParams[]>((all, [name, schema]) => all.flatMap((params) => schema.enum.map((value) => ({ ...params, [name]: value }))), [{}]);
}

/** Every set of queries a view may read. */
const queriesOf = (view: ViewDefinition): Array<readonly Record<string, unknown>[]> => paramChoices(view).flatMap((params) => [view.queries(params, false), view.queries(params, true)]);

test('the registry: four views with distinct ids, found by id only', () => {
  assert.deepEqual(
    VIEWS.map((view) => [view.id, view.sides]),
    [
      ['abc', 'one'],
      ['margins', 'one'],
      ['growth', 'reference'],
      ['compareWaterfalls', 'two'],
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
    const catalog = describeCatalog(lang);
    const text = JSON.stringify({ views: catalog.views, view: catalog.schemas.view });
    for (const pattern of UM) {
      assert.ok(!pattern.test(text), String(pattern));
    }
  }
});

test('the catalog lists the views and the schema of their body, one per view, without the raw results of the page', () => {
  const it = describeCatalog('it');
  const en = describeCatalog('fr');
  assert.deepEqual(
    it.views.map((view) => [view.id, view.sides, view.guides]),
    VIEWS.map((view) => [view.id, view.sides, view.guides]),
  );
  assert.equal(it.views[0]?.title, 'Analisi ABC dei prodotti');
  assert.equal(en.views[0]?.title, 'ABC analysis of the products');
  assert.deepEqual(it.views[0]?.params, VIEWS[0]?.params.jsonSchema);
  const schema = buildBodySchemas().view;
  const entries = schema['oneOf'] as Array<{ required: string[]; properties: Record<string, { const?: string; properties?: Record<string, unknown> }> }>;
  assert.deepEqual(
    entries.map((entry) => entry.properties['view']?.const),
    ['abc', 'margins', 'growth', 'compareWaterfalls'],
  );
  assert.deepEqual(
    entries.map((entry) => entry.required),
    [['view'], ['view'], ['view', 'reference'], ['view', 'a', 'b']],
  );
  assert.ok(!('filters' in (entries[0]?.properties ?? {})) && !('queries' in (entries[0]?.properties ?? {})));
  const sides = entries[3]?.properties ?? {};
  assert.deepEqual(Object.keys(sides), ['view', 'params', 'a', 'b']);
  assert.deepEqual(Object.keys((sides['a']?.properties?.['filters'] as { properties: object }).properties), ['operators']);
  assert.ok('reference' in (sides['a']?.properties ?? {}) && !('reference' in (sides['b']?.properties ?? {})));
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
    const answer = describeCatalog(lang).answer;
    assert.ok(/meta:/.test(answer), lang);
    assert.ok(!/\bum\b/i.test(answer), lang);
  }
});

test('the introduction and the description of the meta of the catalog never name the modality of the token, in either language', () => {
  // only the introductory texts: "modalità di pagamento" is a legitimate text elsewhere in the catalog
  const patterns = [/modalit[àa]/i, /\bmodes?\b/i];
  for (const lang of ['it', 'en']) {
    const catalog = describeCatalog(lang);
    const texts = { summary: catalog.summary, answer: catalog.answer, bodies: Object.values(catalog.bodies).join(' ') };
    for (const [name, text] of Object.entries(texts)) {
      assert.ok(text.length > 0, `${lang} ${name}`);
      for (const pattern of patterns) {
        assert.ok(!pattern.test(text), `${lang} ${name}: ${String(pattern)}`);
      }
    }
  }
});
