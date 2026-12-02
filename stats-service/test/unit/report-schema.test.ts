import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseExportRequest } from '../../src/export/report.schema.ts';
import { HttpError } from '../../src/http/errors.ts';

const query = (): Record<string, unknown> => ({
  from: '2026-05-04',
  to: '2026-05-05',
  queries: [
    { id: 'byDay', measures: ['revenue', 'salesCount'], dimensions: ['day'] },
    { id: 'grid', measures: ['revenue'], dimensions: ['day', 'documentType'] },
    { id: 'plain', measures: ['revenue'] },
  ],
});
const section = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  query: 'byDay',
  title: 'Venduto',
  columns: [{ key: 'day', label: 'Giorno' }, { key: 'revenue', label: 'Venduto' }],
  ...overrides,
});
const valid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ format: 'csv', query: query(), report: { title: 'Vendite', sections: [section()] }, ...overrides });
const withSection = (overrides: Record<string, unknown>): Record<string, unknown> => valid({ report: { title: 'T', sections: [section(overrides)] } });

/** The details of the 422 a body produces. */
function refused(body: Record<string, unknown>): Array<{ field: string; issue: string }> {
  try {
    parseExportRequest(body);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return [...(error.details ?? [])];
  }
  return assert.fail('the body must be refused');
}

test('a valid request is returned with the defaults applied', () => {
  const request = parseExportRequest(valid());
  assert.equal(request.format, 'csv');
  assert.equal(request.query.queries.length, 3);
  assert.deepEqual(request.report, {
    title: 'Vendite',
    sections: [{ query: 'byDay', title: 'Venduto', columns: [{ key: 'day', label: 'Giorno', values: undefined }, { key: 'revenue', label: 'Venduto', values: undefined }], totals: true, chart: undefined }],
  });
});

test('a complete request: values, totals off, chart', () => {
  const request = parseExportRequest(
    valid({
      format: 'pdf',
      report: {
        title: 'T',
        sections: [
          section({
            columns: [{ key: 'day', label: 'Giorno', values: { '2026-05-04': 'Lunedì' } }, { key: 'revenue', label: 'Venduto' }, { key: 'salesCount', label: 'Scontrini' }],
            totals: false,
            chart: { kind: 'bar', measures: ['revenue', 'salesCount'], stacked: true },
          }),
          section({ query: 'grid', columns: [{ key: 'day', label: 'G' }, { key: 'documentType', label: 'D' }, { key: 'revenue', label: 'V' }], chart: { kind: 'heatmap', measures: ['revenue'] } }),
        ],
      },
    }),
  );
  const [first, second] = request.report.sections;
  assert.deepEqual(first?.columns[0]?.values, { '2026-05-04': 'Lunedì' });
  assert.equal(first?.totals, false);
  assert.deepEqual(first?.chart, { kind: 'bar', measures: ['revenue', 'salesCount'], stacked: true });
  assert.deepEqual(second?.chart, { kind: 'heatmap', measures: ['revenue'], stacked: false });
  for (const kind of ['line', 'bar-horizontal', 'pie']) {
    assert.equal(parseExportRequest(withSection({ chart: { kind, measures: ['revenue'] } })).report.sections[0]?.chart?.kind, kind);
  }
});

test('the top level: unknown keys, format, query and report types', () => {
  assert.deepEqual(refused(valid({ groupId: 'x' })), [{ field: 'groupId', issue: 'unknown' }]);
  assert.deepEqual(refused(valid({ format: 'docx' })), [{ field: 'format', issue: 'unknown' }]);
  assert.deepEqual(refused(valid({ format: 1 })), [{ field: 'format', issue: 'unknown' }]);
  assert.deepEqual(refused(valid({ query: [] })).slice(0, 1), [{ field: 'query', issue: 'type' }]);
  assert.deepEqual(refused(valid({ report: 'x' })), [{ field: 'report', issue: 'type' }]);
});

test('every problem is collected and the fields of the query get the prefix `query.`', () => {
  const body = valid({ format: 'nope', query: { from: '2026-05-04', to: '2026-05-03', queries: [{ id: 'q', measures: ['revenue', 'nope'] }] }, report: { title: '', sections: [section({ query: 'q' })], extra: 1 } });
  assert.deepEqual(refused(body), [
    { field: 'format', issue: 'unknown' },
    { field: 'query.to', issue: 'beforeFrom' },
    { field: 'query.queries.0.measures.1', issue: 'unknown' },
    { field: 'report.extra', issue: 'unknown' },
    { field: 'report.title', issue: 'size' },
    // the query is invalid: its names cannot be checked, the other rules still apply
  ]);
});

test('a failure of the query validation that is not a refusal is not swallowed', () => {
  const query = {
    get from(): string {
      throw new Error('boom');
    },
  };
  assert.throws(() => parseExportRequest(valid({ query })), /boom/);
});

test('titles: type, size, control characters', () => {
  assert.deepEqual(refused(valid({ report: { title: 5, sections: [section()] } })), [{ field: 'report.title', issue: 'type' }]);
  assert.deepEqual(refused(valid({ report: { title: 'x'.repeat(121), sections: [section()] } })), [{ field: 'report.title', issue: 'size' }]);
  assert.deepEqual(refused(valid({ report: { title: 'a\u0007b', sections: [section()] } })), [{ field: 'report.title', issue: 'format' }]);
  assert.deepEqual(refused(valid({ report: { title: 'a\u0085b', sections: [section()] } })), [{ field: 'report.title', issue: 'format' }]);
  assert.deepEqual(refused(withSection({ title: 'a\u007fb' })), [{ field: 'report.sections.0.title', issue: 'format' }]);
  assert.equal(parseExportRequest(valid({ report: { title: 'x'.repeat(120), sections: [section()] } })).report.title.length, 120);
});

test('bidirectional controls and separators are refused in every client string', () => {
  for (const character of ['\u200e', '\u200f', '\u2028', '\u2029', '\u202a', '\u202c', '\u202e', '\u2066', '\u2069']) {
    assert.deepEqual(refused(valid({ report: { title: `a${character}b`, sections: [section({ title: `x${character}`, columns: [{ key: 'day', label: `${character}l`, values: { [`k${character}`]: 'v', a: `v${character}` } }] })] } })), [
      { field: 'report.title', issue: 'format' },
      { field: 'report.sections.0.title', issue: 'format' },
      { field: 'report.sections.0.columns.0.label', issue: 'format' },
      { field: 'report.sections.0.columns.0.values', issue: 'format' },
      { field: 'report.sections.0.columns.0.values.a', issue: 'format' },
    ].map((entry) => entry), character);
  }
  assert.equal(parseExportRequest(valid({ report: { title: 'ok \u2013 \u00e8', sections: [section()] } })).report.title, 'ok \u2013 \u00e8');
});

test('sections: type, size, unknown keys, unknown query, totals', () => {
  assert.deepEqual(refused(valid({ report: { title: 'T', sections: 'x' } })), [{ field: 'report.sections', issue: 'type' }]);
  assert.deepEqual(refused(valid({ report: { title: 'T', sections: [] } })), [{ field: 'report.sections', issue: 'size' }]);
  assert.deepEqual(refused(valid({ report: { title: 'T', sections: Array.from({ length: 11 }, () => section()) } })), [{ field: 'report.sections', issue: 'size' }]);
  assert.equal(parseExportRequest(valid({ report: { title: 'T', sections: Array.from({ length: 10 }, () => section()) } })).report.sections.length, 10);
  assert.deepEqual(refused(valid({ report: { title: 'T', sections: [7] } })), [{ field: 'report.sections.0', issue: 'type' }]);
  assert.deepEqual(refused(withSection({ sql: 'x' })), [{ field: 'report.sections.0.sql', issue: 'unknown' }]);
  assert.deepEqual(refused(withSection({ query: 'missing' })), [{ field: 'report.sections.0.query', issue: 'unknownQuery' }]);
  assert.deepEqual(refused(withSection({ query: 3 })), [{ field: 'report.sections.0.query', issue: 'type' }]);
  assert.deepEqual(refused(withSection({ totals: 'yes' })), [{ field: 'report.sections.0.totals', issue: 'type' }]);
});

test('columns: type, size, duplicates, names outside the query, labels', () => {
  const column = (overrides: Record<string, unknown>): Record<string, unknown> => ({ key: 'day', label: 'Giorno', ...overrides });
  assert.deepEqual(refused(withSection({ columns: 'x' })), [{ field: 'report.sections.0.columns', issue: 'type' }]);
  assert.deepEqual(refused(withSection({ columns: [] })), [{ field: 'report.sections.0.columns', issue: 'size' }]);
  assert.deepEqual(refused(withSection({ columns: Array.from({ length: 21 }, () => column({})) })), [{ field: 'report.sections.0.columns', issue: 'size' }]);
  assert.deepEqual(refused(withSection({ columns: [null] })), [{ field: 'report.sections.0.columns.0', issue: 'type' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ extra: 1 })] })), [{ field: 'report.sections.0.columns.0.extra', issue: 'unknown' }]);
  assert.deepEqual(refused(withSection({ columns: [column({}), column({})] })), [{ field: 'report.sections.0.columns.1.key', issue: 'duplicate' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ key: 'place' })] })), [{ field: 'report.sections.0.columns.0.key', issue: 'notInQuery' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ key: 'taxable' })] })), [{ field: 'report.sections.0.columns.0.key', issue: 'notInQuery' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ key: 4 })] })), [{ field: 'report.sections.0.columns.0.key', issue: 'type' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ label: '' })] })), [{ field: 'report.sections.0.columns.0.label', issue: 'size' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ label: 'x'.repeat(61) })] })), [{ field: 'report.sections.0.columns.0.label', issue: 'size' }]);
  assert.deepEqual(refused(withSection({ columns: [column({ label: 'a\nb' })] })), [{ field: 'report.sections.0.columns.0.label', issue: 'format' }]);
  assert.deepEqual(refused(withSection({ columns: Array.from({ length: 20 }, (_, index) => column({ key: 'revenue', label: String(index) })) })).length, 19);
});

test('values: only on dimensions, bounded, free of control characters', () => {
  const path = 'report.sections.0.columns.0';
  const day = (values: unknown): Record<string, unknown> => withSection({ columns: [{ key: 'day', label: 'G', values }] });
  assert.deepEqual(refused(withSection({ columns: [{ key: 'revenue', label: 'V', values: { a: 'b' } }] })), [{ field: `${path}.values`, issue: 'notADimension' }]);
  assert.deepEqual(refused(day('x')), [{ field: `${path}.values`, issue: 'type' }]);
  assert.deepEqual(refused(day([])), [{ field: `${path}.values`, issue: 'type' }]);
  assert.deepEqual(refused(day({})), [{ field: `${path}.values`, issue: 'size' }]);
  assert.deepEqual(refused(day(Object.fromEntries(Array.from({ length: 101 }, (_, index) => [String(index), 'v'])))), [{ field: `${path}.values`, issue: 'size' }]);
  assert.deepEqual(refused(day({ [`${'k'.repeat(81)}`]: 'v' })), [{ field: `${path}.values`, issue: 'size' }]);
  assert.deepEqual(refused(day({ 'a\u0001': 'v' })), [{ field: `${path}.values`, issue: 'format' }]);
  assert.deepEqual(refused(day({ a: 3 })), [{ field: `${path}.values.a`, issue: 'type' }]);
  assert.deepEqual(refused(day({ a: '' })), [{ field: `${path}.values.a`, issue: 'size' }]);
  assert.deepEqual(refused(day({ a: 'x'.repeat(81) })), [{ field: `${path}.values.a`, issue: 'size' }]);
  assert.deepEqual(refused(day({ a: 'a\u009fb' })), [{ field: `${path}.values.a`, issue: 'format' }]);
  // a key such as __proto__ is an ordinary entry
  const parsed = parseExportRequest(day(JSON.parse('{"__proto__":"p","constructor":"c"}')));
  const values = parsed.report.sections[0]?.columns[0]?.values as Record<string, string>;
  assert.deepEqual(Object.keys(values), ['__proto__', 'constructor']);
  assert.equal(Object.getPrototypeOf(values), Object.prototype);
});

test('charts: kind, measures, dimensions, stacked', () => {
  const at = 'report.sections.0.chart';
  const chart = (overrides: Record<string, unknown>): Record<string, unknown> => withSection({ chart: { kind: 'line', measures: ['revenue'], ...overrides } });
  assert.deepEqual(refused(withSection({ chart: 'x' })), [{ field: at, issue: 'type' }]);
  assert.deepEqual(refused(chart({ extra: 1 })), [{ field: `${at}.extra`, issue: 'unknown' }]);
  assert.deepEqual(refused(chart({ kind: 'radar' })), [{ field: `${at}.kind`, issue: 'unknown' }]);
  assert.deepEqual(refused(chart({ kind: 3 })), [{ field: `${at}.kind`, issue: 'unknown' }]);
  assert.deepEqual(refused(chart({ measures: 'revenue' })), [{ field: `${at}.measures`, issue: 'type' }]);
  assert.deepEqual(refused(chart({ measures: [] })), [{ field: `${at}.measures`, issue: 'size' }]);
  assert.deepEqual(refused(chart({ measures: Array.from({ length: 7 }, () => 'revenue') })), [{ field: `${at}.measures`, issue: 'size' }]);
  assert.deepEqual(refused(chart({ measures: [1] })), [{ field: `${at}.measures.0`, issue: 'type' }]);
  assert.deepEqual(refused(chart({ measures: ['revenue', 'revenue'] })), [{ field: `${at}.measures.1`, issue: 'duplicate' }]);
  assert.deepEqual(refused(chart({ measures: ['tax'] })), [{ field: `${at}.measures.0`, issue: 'notInQuery' }]);
  assert.deepEqual(refused(chart({ measures: ['salesCount'] })), [{ field: `${at}.measures.0`, issue: 'notInColumns' }]);
  assert.deepEqual(refused(chart({ stacked: 'yes' })), [{ field: `${at}.stacked`, issue: 'type' }]);
  // pie and heatmap draw one measure
  const two = withSection({ columns: [{ key: 'day', label: 'G' }, { key: 'revenue', label: 'V' }, { key: 'salesCount', label: 'S' }], chart: { kind: 'pie', measures: ['revenue', 'salesCount'] } });
  assert.deepEqual(refused(two), [{ field: `${at}.measures`, issue: 'size' }]);
  // dimensions: exactly one for line/bar/pie, two for heatmap, all of them among the columns
  assert.deepEqual(refused(withSection({ query: 'plain', columns: [{ key: 'revenue', label: 'V' }], chart: { kind: 'line', measures: ['revenue'] } })), [{ field: `${at}.kind`, issue: 'chartNeedsDimensions' }]);
  assert.deepEqual(refused(withSection({ query: 'grid', columns: [{ key: 'day', label: 'G' }, { key: 'documentType', label: 'D' }, { key: 'revenue', label: 'V' }], chart: { kind: 'bar', measures: ['revenue'] } })), [{ field: `${at}.kind`, issue: 'chartNeedsDimensions' }]);
  assert.deepEqual(refused(withSection({ chart: { kind: 'heatmap', measures: ['revenue'] } })), [{ field: `${at}.kind`, issue: 'chartNeedsDimensions' }]);
  assert.deepEqual(refused(withSection({ columns: [{ key: 'revenue', label: 'V' }], chart: { kind: 'line', measures: ['revenue'] } })), [{ field: `${at}.kind`, issue: 'chartNeedsDimensions' }]);
  assert.deepEqual(refused(withSection({ query: 'grid', columns: [{ key: 'day', label: 'G' }, { key: 'revenue', label: 'V' }], chart: { kind: 'heatmap', measures: ['revenue'] } })), [{ field: `${at}.kind`, issue: 'chartNeedsDimensions' }]);
});

test('none: the text of a null value, only on dimensions, same checks as a value', () => {
  const path = 'report.sections.0.columns.0';
  const day = (none: unknown): Record<string, unknown> => withSection({ columns: [{ key: 'day', label: 'G', none }] });
  assert.equal(parseExportRequest(day('Fuori fascia')).report.sections[0]?.columns[0]?.none, 'Fuori fascia');
  assert.equal('none' in (parseExportRequest(withSection({ columns: [{ key: 'day', label: 'G' }] })).report.sections[0]?.columns[0] as object), false);
  assert.deepEqual(refused(withSection({ columns: [{ key: 'revenue', label: 'V', none: 'x' }] })), [{ field: `${path}.none`, issue: 'notADimension' }]);
  assert.deepEqual(refused(day(3)), [{ field: `${path}.none`, issue: 'type' }]);
  assert.deepEqual(refused(day('')), [{ field: `${path}.none`, issue: 'size' }]);
  assert.deepEqual(refused(day('x'.repeat(81))), [{ field: `${path}.none`, issue: 'size' }]);
  assert.deepEqual(refused(day('a\u0001b')), [{ field: `${path}.none`, issue: 'format' }]);
});

test('field, ratio, emptyWhen and partialWhen columns are validated by allowlist, with the field path', () => {
  const body = (columns: unknown[], measures: string[] = ['quantity', 'lineRevenue', 'lineNet'], dimensions: string[] = ['product']): Record<string, unknown> => ({
    format: 'csv',
    query: { from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'p', measures, dimensions }] },
    report: { title: 'T', sections: [{ query: 'p', title: 'S', columns }] },
  });
  const ok = parseExportRequest(
    body([
      { key: 'product', label: 'P' },
      { key: 'productCode', label: 'C' },
      { key: 'productName', label: 'N' },
      { key: 'quantity', label: 'Q', emptyWhen: 'quantity', partialWhen: { base: 'lineNet', whole: 'lineRevenue' } },
      { key: 'avg', label: 'Avg', ratio: { numerator: 'lineRevenue', denominator: 'quantity' } },
      { key: 'share', label: '%', ratio: { numerator: 'lineNet', denominator: 'lineRevenue' }, percent: true },
    ]),
  );
  const columns = ok.report.sections[0]?.columns ?? [];
  assert.deepEqual(columns[3], { key: 'quantity', label: 'Q', values: undefined, emptyWhen: 'quantity', partialWhen: { base: 'lineNet', whole: 'lineRevenue' } });
  assert.deepEqual(columns[5], { key: 'share', label: '%', values: undefined, ratio: { numerator: 'lineNet', denominator: 'lineRevenue' }, percent: true });
  const at = (position: number): string => `report.sections.0.columns.${String(position)}`;
  // a field needs the dimension that returns it, and only the allowlisted ones exist
  assert.deepEqual(refused(body([{ key: 'productCode', label: 'C' }], ['revenue'], ['day'])), [{ field: `${at(0)}.key`, issue: 'notInQuery' }]);
  assert.deepEqual(refused(body([{ key: 'productLabel', label: 'C' }])), [{ field: `${at(0)}.key`, issue: 'notInQuery' }]);
  assert.deepEqual(refused(body([{ key: 'productCode', label: 'C', values: { a: 'b' }, none: 'x' }])), [{ field: `${at(0)}.values`, issue: 'notADimension' }, { field: `${at(0)}.none`, issue: 'notADimension' }]);
  // ratio: id format, not a name of the row, duplicates, measures of the query, shape
  const ratio = { numerator: 'lineRevenue', denominator: 'quantity' };
  assert.deepEqual(refused(body([{ key: 'Avg', label: 'A', ratio }])), [{ field: `${at(0)}.key`, issue: 'format' }]);
  assert.deepEqual(refused(body([{ key: 'a'.repeat(41), label: 'A', ratio }])), [{ field: `${at(0)}.key`, issue: 'format' }]);
  for (const key of ['quantity', 'product', 'productCode']) {
    assert.deepEqual(refused(body([{ key, label: 'A', ratio }])), [{ field: `${at(0)}.key`, issue: 'duplicate' }]);
  }
  assert.deepEqual(refused(body([{ key: 'avg', label: 'A', ratio }, { key: 'avg', label: 'B', ratio }])), [{ field: `${at(1)}.key`, issue: 'duplicate' }]);
  assert.deepEqual(refused(body([{ key: 'avg', label: 'A', ratio: { numerator: 'revenue', denominator: 'quantity' } }])), [{ field: `${at(0)}.ratio.numerator`, issue: 'notInQuery' }]);
  assert.deepEqual(refused(body([{ key: 'avg', label: 'A', ratio: { numerator: 'quantity', denominator: 5, extra: 1 } }])), [{ field: `${at(0)}.ratio.extra`, issue: 'unknown' }, { field: `${at(0)}.ratio.denominator`, issue: 'type' }]);
  assert.deepEqual(refused(body([{ key: 'avg', label: 'A', ratio: 'x' }])), [{ field: `${at(0)}.ratio`, issue: 'type' }]);
  assert.deepEqual(refused(body([{ key: 'quantity', label: 'A', percent: true }])), [{ field: `${at(0)}.percent`, issue: 'notARatio' }]);
  assert.deepEqual(refused(body([{ key: 'avg', label: 'A', ratio, percent: 'yes' }])), [{ field: `${at(0)}.percent`, issue: 'type' }]);
  // emptyWhen and partialWhen: only on a measure column, with measures of the query
  assert.deepEqual(refused(body([{ key: 'product', label: 'A', emptyWhen: 'quantity', partialWhen: { base: 'lineNet', whole: 'lineRevenue' } }])), [{ field: `${at(0)}.emptyWhen`, issue: 'notAMeasure' }, { field: `${at(0)}.partialWhen`, issue: 'notAMeasure' }]);
  assert.deepEqual(refused(body([{ key: 'quantity', label: 'A', emptyWhen: 'revenue', partialWhen: { base: 'revenue', whole: 7, x: 1 } }])), [
    { field: `${at(0)}.emptyWhen`, issue: 'notInQuery' },
    { field: `${at(0)}.partialWhen.x`, issue: 'unknown' },
    { field: `${at(0)}.partialWhen.base`, issue: 'notInQuery' },
    { field: `${at(0)}.partialWhen.whole`, issue: 'type' },
  ]);
  assert.deepEqual(refused(body([{ key: 'quantity', label: 'A', emptyWhen: 3, partialWhen: 'x' }])), [{ field: `${at(0)}.emptyWhen`, issue: 'type' }, { field: `${at(0)}.partialWhen`, issue: 'type' }]);
  // a ratio is not a measure of the query: a chart cannot draw it
  assert.deepEqual(
    refused({ ...body([{ key: 'p', label: 'A', ratio }, { key: 'product', label: 'P' }]), report: { title: 'T', sections: [{ query: 'p', title: 'S', columns: [{ key: 'p', label: 'A', ratio }, { key: 'product', label: 'P' }], chart: { kind: 'bar', measures: ['p'] } }] } }),
    [{ field: 'report.sections.0.chart.measures.0', issue: 'notInQuery' }],
  );
  // with an unknown query the rest of the rules still apply
  assert.deepEqual(refused({ ...body([{ key: 'avg', label: 'A', ratio, emptyWhen: 'z' }]), report: { title: 'T', sections: [{ query: 'nope', title: 'S', columns: [{ key: 'avg', label: 'A', ratio: { numerator: 'a', denominator: 'b' }, emptyWhen: 'z', partialWhen: { base: 'a', whole: 'b' } }] }] } }), [{ field: 'report.sections.0.query', issue: 'unknownQuery' }]);
});

test('unnamed: the text of a value that has no name, only on dimensions, same checks as none', () => {
  const path = 'report.sections.0.columns.0';
  const customer = (unnamed: unknown): Record<string, unknown> => withSection({ query: 'byDay', columns: [{ key: 'day', label: 'G', unnamed }] });
  assert.equal(parseExportRequest(customer('Senza nome')).report.sections[0]?.columns[0]?.unnamed, 'Senza nome');
  assert.equal('unnamed' in (parseExportRequest(valid()).report.sections[0]?.columns[0] as object), false);
  assert.deepEqual(refused(withSection({ columns: [{ key: 'revenue', label: 'V', unnamed: 'x' }] })), [{ field: `${path}.unnamed`, issue: 'notADimension' }]);
  assert.deepEqual(refused(customer(3)), [{ field: `${path}.unnamed`, issue: 'type' }]);
  assert.deepEqual(refused(customer('')), [{ field: `${path}.unnamed`, issue: 'size' }]);
  assert.deepEqual(refused(customer('x'.repeat(81))), [{ field: `${path}.unnamed`, issue: 'size' }]);
  assert.deepEqual(refused(customer('a\u0001b')), [{ field: `${path}.unnamed`, issue: 'format' }]);
});
