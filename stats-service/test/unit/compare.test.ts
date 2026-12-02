import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { buildCompareReport } from '../../src/compare/compare.build.ts';
import { compareResults, compareValues } from '../../src/compare/compare.merge.ts';
import { parseCompareExportRequest, parseCompareRequest } from '../../src/compare/compare.schema.ts';
import type { CompareResponse } from '../../src/compare/compare.execute.ts';
import { renderPdf } from '../../src/export/pdf/render.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import type { QueryMeta, QueryResult } from '../../src/semantic/execute.ts';

const meta = (from: string, filters?: QueryMeta['filters']): QueryMeta => ({
  source: 'raw',
  timezone: 'Europe/Rome',
  places: [{ id: '1'.repeat(24), name: 'Roma', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' }],
  period: { from, to: from },
  range: null,
  um: false,
  ...(filters === undefined ? {} : { filters }),
});
const result = (rows: Array<Record<string, unknown>>, totals: Record<string, number>, truncated = false): QueryResult => ({ rows, totals, truncated });

const refusal = (body: Record<string, unknown>, parse: (body: Record<string, unknown>) => unknown = parseCompareRequest): ErrorDetail[] => {
  try {
    parse(body);
  } catch (error) {
    assert.ok(error instanceof HttpError && error.status === 422 && error.code === 'VALIDATION_ERROR');
    return [...(error.details as ErrorDetail[])];
  }
  throw new Error('not refused');
};
const queries = [{ id: 'q', measures: ['revenue'], dimensions: ['place'] }];
const side = { from: '2026-05-04', to: '2026-05-05' };

// ---------- compareValues ----------

test('compareValues: exact difference, exact percent rounded half away from zero, null when A is 0', () => {
  assert.deepEqual(compareValues(10, 12.5), { a: 10, b: 12.5, diff: 2.5, pct: 25 });
  assert.deepEqual(compareValues(0, 5), { a: 0, b: 5, diff: 5, pct: null });
  assert.deepEqual(compareValues(0, 0), { a: 0, b: 0, diff: 0, pct: null });
  // the float subtraction 0.3 - 0.1 is 0.19999999999999998: here it is exact
  assert.deepEqual(compareValues(0.1, 0.3), { a: 0.1, b: 0.3, diff: 0.2, pct: 200 });
  assert.equal(compareValues(0.3, 0.1).diff, -0.2);
  // 1/8 % = 0.125 rounds away from zero, on both signs
  assert.equal(compareValues(8, 8.01).pct, 0.13);
  assert.equal(compareValues(8, 7.99).pct, -0.13);
  assert.equal(compareValues(3, 4).pct, 33.33);
  assert.equal(compareValues(3, 2).pct, -33.33);
  // a negative base: the sign of the percent follows (b - a) / a
  assert.deepEqual(compareValues(-4, -2), { a: -4, b: -2, diff: 2, pct: -50 });
  assert.equal(compareValues(5, 5).diff, 0);
  assert.ok(Object.is(compareValues(5, 5).diff, 0) && Object.is(compareValues(5, 5).pct, 0));
  assert.equal(compareValues(1e21, 2e21).pct, 100);
});

// ---------- compareResults ----------

test('compareResults: union of the keys, A first then B only, missing side is 0, presence', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place'], limit: 10 };
  const a = result([{ place: 'p1', placeLabel: 'Roma', revenue: 100, salesCount: 4 }, { place: 'p2', revenue: 50, salesCount: 2 }], { revenue: 150, salesCount: 6 });
  const b = result([{ place: 'p2', placeLabel: 'Napoli', revenue: 60, salesCount: 3 }, { place: 'p3', placeLabel: 'Bari', revenue: 5, salesCount: 1 }], { revenue: 65, salesCount: 4 }, true);
  const compared = compareResults(query, a, b, meta('2026-05-04'), meta('2026-05-04'));
  assert.deepEqual(
    compared.rows.map((row) => [row['place'], row['placeLabel'], row.presence, row.others, row.values['revenue']?.diff, row.values['salesCount']?.pct]),
    [['p1', 'Roma', 'a', false, -100, -100], ['p2', 'Napoli', 'both', false, 10, 50], ['p3', 'Bari', 'b', false, 5, null]],
  );
  assert.deepEqual(compared.totals['revenue'], { a: 150, b: 65, diff: -85, pct: -56.67 });
  assert.deepEqual(compared.truncated, { a: false, b: true });
});

test('compareResults: the day dimension aligns the rows by day number, __others__ is its own row at the end', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['day'], limit: 3 };
  const a = result(
    [{ day: '2026-05-04', revenue: 10 }, { day: '2026-05-05', revenue: 20 }, { day: '__others__', revenue: 5 }],
    { revenue: 35 },
  );
  // B starts on another date and is longer: its day 3 has no counterpart in A, its day 1 and 2 do
  const b = result(
    [{ day: '2026-06-10', revenue: 12 }, { day: '2026-06-12', revenue: 7 }, { day: '2026-06-11', revenue: 18 }, { day: '__others__', revenue: 1 }],
    { revenue: 38 },
    true,
  );
  const compared = compareResults(query, a, b, meta('2026-05-04'), meta('2026-06-10'));
  assert.deepEqual(
    compared.rows.map((row) => [row['dayIndex'], row['dayA'], row['dayB'], row.presence, row.others, row.values['revenue']?.diff, 'day' in row]),
    [
      [1, '2026-05-04', '2026-06-10', 'both', false, 2, false],
      [2, '2026-05-05', '2026-06-11', 'both', false, -2, false],
      [3, null, '2026-06-12', 'b', false, 7, false],
      ['__others__', null, null, 'both', true, -4, false],
    ],
  );
});

test('compareResults: two dimensions keep the pair as the key, a null value is a key, a side may have no rows', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['day', 'documentType'], limit: 10 };
  const a = result([{ day: '2026-05-05', documentType: null, revenue: 1 }, { day: '2026-05-04', documentType: 'receipt', revenue: 2 }], { revenue: 3 });
  const empty = result([], { revenue: 0 });
  const compared = compareResults(query, a, empty, meta('2026-05-04'), meta('2026-05-04'));
  assert.deepEqual(compared.rows.map((row) => [row['dayIndex'], row['documentType'], row.presence]), [[1, 'receipt', 'a'], [2, null, 'a']]);
  assert.deepEqual(compareResults(query, empty, empty, meta('2026-05-04'), meta('2026-05-04')).rows, []);
  // a side that has no value for a day dimension at all (`null`): not a date, so it is no day number
  const odd = result([{ day: null, revenue: 4 }], { revenue: 4 });
  assert.deepEqual(compareResults({ ...query, dimensions: ['day'] }, odd, empty, meta('2026-05-04'), meta('2026-05-04')).rows.map((row) => [row['dayIndex'], row['dayA']]), [[null, null]]);
});

test('compareResults: the day order holds whatever the order of the sides (others and null days first)', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['day'], limit: 10 };
  const a = result([{ day: '__others__', revenue: 1 }, { day: null, revenue: 2 }, { day: '2026-05-06', revenue: 3 }, { day: '2026-05-04', revenue: 4 }], { revenue: 10 });
  const compared = compareResults(query, a, result([{ day: null, revenue: 1 }, { day: '2026-05-05', revenue: 1 }], { revenue: 2 }), meta('2026-05-04'), meta('2026-05-04'));
  assert.deepEqual(compared.rows.map((row) => row['dayIndex']), [1, 2, 3, null, '__others__']);
});

test('compareResults: a measure that is not a number counts as 0', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: [], limit: 10 };
  const compared = compareResults(query, result([{ revenue: 'x' }], { revenue: 1 }), result([{ revenue: 2 }], { revenue: 2 }), meta('2026-05-04'), meta('2026-05-04'));
  assert.deepEqual(compared.rows[0]?.values['revenue'], { a: 0, b: 2, diff: 2, pct: null });
});

// ---------- schema ----------

test('parseCompareRequest: each side goes through the generic schema, the problems carry the side prefix and queries are reported once', () => {
  const ok = parseCompareRequest({ a: side, b: { period: 'yesterday', places: ['1'.repeat(24)] }, queries });
  assert.equal(ok.a.from, '2026-05-04');
  assert.equal(ok.b.period, 'yesterday');
  assert.deepEqual(ok.b.places, ['1'.repeat(24)]);
  assert.equal(ok.queries.length, 1);
  assert.deepEqual(ok.a.queries, ok.queries);

  assert.deepEqual(refusal({ a: side, b: { ...side, to: 'x' }, queries, extra: 1 }), [{ field: 'extra', issue: 'unknown' }, { field: 'b.to', issue: 'format' }]);
  assert.deepEqual(refusal({ b: side, queries }), [{ field: 'a', issue: 'required' }]);
  assert.deepEqual(refusal({ a: [], b: 5, queries }), [{ field: 'a', issue: 'type' }, { field: 'b', issue: 'type' }]);
  assert.deepEqual(refusal({ a: { ...side, queries: [] }, b: side, queries }), [{ field: 'a.queries', issue: 'unknown' }]);
  // an unknown filter, a rule between the filters and the queries, both sides wrong, queries wrong once
  assert.deepEqual(refusal({ a: { ...side, filters: { categories: ['f1'.repeat(12)] } }, b: { ...side, filters: { x: 1 } }, queries }), [
    { field: 'a.filters.categories', issue: 'needsLineMeasures' },
    { field: 'b.filters.x', issue: 'unknown' },
  ]);
  assert.deepEqual(refusal({ a: side, b: side, queries: [{ id: 'q', measures: ['nope'], dimensions: [] }] }), [{ field: 'queries.0.measures.0', issue: 'unknown' }]);
  assert.deepEqual(refusal({ a: side, b: side }), [{ field: 'queries', issue: 'type' }]);
  assert.ok(refusal({ a: { period: 'today', from: '2026-05-04' }, b: side, queries }).every((issue) => issue.field.startsWith('a.')));
});

const report = { title: 'Confronto', sections: [{ query: 'q', title: 'Per punto vendita', columns: [{ key: 'place', label: 'Punto vendita', values: { x: 'Y' }, none: 'n', unnamed: 'u' }, { key: 'revenue', label: 'Venduto' }], totals: true }] };

test('parseCompareExportRequest: format, report and the columns of a section', () => {
  const ok = parseCompareExportRequest({ format: 'xlsx', query: { a: side, b: side, queries }, report });
  assert.equal(ok.format, 'xlsx');
  assert.equal(ok.report.sections[0]?.totals, true);
  assert.deepEqual(ok.report.sections[0]?.columns[0], { key: 'place', label: 'Punto vendita', values: { x: 'Y' }, none: 'n', unnamed: 'u' });
  const withDay = parseCompareExportRequest({ format: 'csv', query: { a: side, b: side, queries: [{ id: 'q', measures: ['revenue'], dimensions: ['day'] }, { id: 'p', measures: ['quantity'], dimensions: ['product'] }] }, report: { title: 't', sections: [{ query: 'q', title: 's', columns: [{ key: 'day', label: 'g' }, { key: 'dayA', label: 'A' }, { key: 'dayB', label: 'B' }, { key: 'revenue', label: 'R' }] }, { query: 'p', title: 'p', columns: [{ key: 'productCode', label: 'c' }, { key: 'product', label: 'p' }] }] } });
  assert.equal(withDay.report.sections[0]?.totals, false);

  const bad = (overrides: Record<string, unknown>): ErrorDetail[] => refusal({ format: 'csv', query: { a: side, b: side, queries }, report, ...overrides }, parseCompareExportRequest);
  assert.deepEqual(bad({ format: 'doc' }), [{ field: 'format', issue: 'unknown' }]);
  assert.deepEqual(bad({ format: undefined }), [{ field: 'format', issue: 'required' }]);
  const section = (overrides: Record<string, unknown>): ErrorDetail[] => bad({ report: { title: 't', sections: [{ query: 'q', title: 's', columns: [{ key: 'place', label: 'P' }], ...overrides }] } });
  const defaults = parseCompareExportRequest({ format: 'csv', query: { a: side, b: side, queries: [{ id: 'd', measures: ['revenue'], dimensions: ['day', 'place'] }] } });
  assert.equal(defaults.report.title, 'Comparison');
  assert.deepEqual(defaults.report.sections, [{ query: 'd', title: 'd', totals: true, columns: ['day', 'dayA', 'dayB', 'place', 'revenue'].map((key) => ({ key, label: key })) }]);
  assert.deepEqual(bad({ query: undefined }), [{ field: 'query', issue: 'required' }]);
  assert.deepEqual(bad({ query: 3 }), [{ field: 'query', issue: 'type' }]);
  assert.deepEqual(bad({ query: 3, report: undefined }), [{ field: 'query', issue: 'type' }]);
  assert.deepEqual(section({ columns: [{ key: 5, label: 'x' }] }), [{ field: 'report.sections.0.columns.0.key', issue: 'type' }]);
  assert.deepEqual(bad({ extra: 1, query: { a: side, b: { ...side, to: 'x' }, queries, z: 1 } }), [{ field: 'extra', issue: 'unknown' }, { field: 'query.z', issue: 'unknown' }, { field: 'query.b.to', issue: 'format' }]);
  assert.deepEqual(bad({ query: { a: side, b: side } }), [{ field: 'query.queries', issue: 'type' }]);
  assert.deepEqual(bad({ report: 3 }), [{ field: 'report', issue: 'type' }]);
  assert.deepEqual(bad({ report: { title: 't', sections: [], x: 1 } }), [{ field: 'report.x', issue: 'unknown' }, { field: 'report.sections', issue: 'size' }]);
  assert.deepEqual(bad({ report: { title: 5, sections: 'x' } }), [{ field: 'report.title', issue: 'type' }, { field: 'report.sections', issue: 'type' }]);
  assert.deepEqual(bad({ report: { title: '', sections: [3] } }), [{ field: 'report.title', issue: 'size' }, { field: 'report.sections.0', issue: 'type' }]);
  assert.deepEqual(bad({ report: { title: 'a\u0000b', sections: Array.from({ length: 11 }, () => ({})) } }), [{ field: 'report.title', issue: 'format' }, { field: 'report.sections', issue: 'size' }]);
  assert.deepEqual(section({ query: 'zz' }), [{ field: 'report.sections.0.query', issue: 'notInQuery' }]);
  assert.deepEqual(section({ query: 5, x: 1, totals: 'yes', chart: { kind: 'bar' } }).map((issue) => issue.issue), ['unknown', 'type', 'type']);
  assert.deepEqual(section({ columns: 'x' }), [{ field: 'report.sections.0.columns', issue: 'type' }]);
  assert.deepEqual(section({ columns: [] }), [{ field: 'report.sections.0.columns', issue: 'size' }]);
  assert.deepEqual(section({ columns: [3, { key: 'place', label: 'P', x: 1, values: 3, none: 5, unnamed: '' }] }).map((issue) => `${issue.field}:${issue.issue}`), [
    'report.sections.0.columns.0:type',
    'report.sections.0.columns.1.x:unknown',
    'report.sections.0.columns.1.values:type',
    'report.sections.0.columns.1.none:type',
    'report.sections.0.columns.1.unnamed:size',
  ]);
  assert.deepEqual(section({ columns: [{ key: 'place', label: 'P' }, { key: 'place', label: 'P' }, { key: 'day', label: 'D' }, { key: 'dayA', label: 'D' }, { key: 'productCode', label: 'c' }, { key: 'salesCount', label: 'S' }] }).map((issue) => `${issue.field}:${issue.issue}`), [
    'report.sections.0.columns.1.key:duplicate',
    'report.sections.0.columns.2.key:notInQuery',
    'report.sections.0.columns.3.key:notInQuery',
    'report.sections.0.columns.4.key:notInQuery',
    'report.sections.0.columns.5.key:notInQuery',
  ]);
  assert.deepEqual(section({ columns: [{ key: 'place', label: 'P', values: {} }] }), [{ field: 'report.sections.0.columns.0.values', issue: 'size' }]);
  assert.deepEqual(section({ columns: [{ key: 'place', label: 'P', values: { '': 'x', ok: 'a\u0000' } }] }).map((issue) => `${issue.field}:${issue.issue}`), ['report.sections.0.columns.0.values:format', 'report.sections.0.columns.0.values.ok:format']);
  // five measures are twenty columns: the sixth does not fit
  const many = ['revenue', 'salesCount', 'covers', 'tipsCount', 'discountedSales'];
  assert.deepEqual(
    refusal({ format: 'csv', query: { a: side, b: side, queries: [{ id: 'q', measures: many, dimensions: ['place'] }] }, report: { title: 't', sections: [{ query: 'q', title: 's', columns: [{ key: 'place', label: 'P' }, ...many.map((key) => ({ key, label: key }))] }] } }, parseCompareExportRequest),
    [{ field: 'report.sections.0.columns', issue: 'size' }],
  );
  // a side that is wrong: its problems only (the sections cannot be checked against queries that did not validate)
  assert.deepEqual(bad({ query: { a: 3, b: side, queries } }), [{ field: 'query.a', issue: 'type' }]);
  assert.deepEqual(bad({ query: { a: { ...side, queries: [] }, b: side, queries } }), [{ field: 'query.a.queries', issue: 'unknown' }]);
});

// ---------- build ----------

test('buildCompareReport: header per side, four columns per measure, totals, day columns, the note', () => {
  const request = parseCompareExportRequest({
    format: 'csv',
    query: {
      a: { from: '2026-05-04', to: '2026-05-05', places: ['1'.repeat(24)] },
      b: { from: '2026-06-01', to: '2026-06-02' },
      queries: [{ id: 'q', measures: ['revenue', 'salesCount'], dimensions: ['place'] }, { id: 'd', measures: ['revenue'], dimensions: ['day'] }, { id: 'p', measures: ['quantity'], dimensions: ['product'] }],
    },
    report: {
      title: 'Confronto',
      sections: [
        { query: 'q', title: 'Punti', columns: [{ key: 'place', label: 'Punto vendita', values: { p9: 'Nove' } }, { key: 'revenue', label: 'Venduto' }, { key: 'salesCount', label: 'Scontrini' }], totals: true },
        { query: 'd', title: 'Giorni', columns: [{ key: 'day', label: 'N.' }, { key: 'dayA', label: 'Giorno A' }, { key: 'dayB', label: 'Giorno B' }, { key: 'revenue', label: 'Venduto' }] },
        { query: 'p', title: 'Prodotti', columns: [{ key: 'productCode', label: 'Codice' }, { key: 'product', label: 'Prodotto', unnamed: 'Senza nome' }, { key: 'quantity', label: 'Quantità' }], totals: true },
      ],
    },
  });
  const q = compareResults(
    request.queries[0] as CompiledQuery,
    result([{ place: 'p1', placeLabel: 'Roma', revenue: 100, salesCount: 4 }], { revenue: 100, salesCount: 4 }),
    result([{ place: 'p9', revenue: 0, salesCount: 0 }, { place: '__others__', revenue: 1, salesCount: 1 }], { revenue: 1, salesCount: 1 }, true),
    meta('2026-05-04'),
    meta('2026-06-01'),
  );
  const d = compareResults(
    request.queries[1] as CompiledQuery,
    result([{ day: '2026-05-04', revenue: 10 }, { day: '__others__', revenue: 1 }], { revenue: 11 }),
    result([{ day: '2026-06-02', revenue: 30 }], { revenue: 30 }),
    meta('2026-05-04'),
    meta('2026-06-01'),
  );
  const p = compareResults(
    request.queries[2] as CompiledQuery,
    result([{ product: 'x1', productCode: 'PIZ', quantity: 10 }], { quantity: 10 }),
    result([{ product: 'x2', productName: 'n', quantity: 3 }], { quantity: 3 }),
    meta('2026-05-04'),
    meta('2026-06-01'),
  );
  const response: CompareResponse = { meta: { a: meta('2026-05-04', { operators: ['Maria'] }), b: meta('2026-06-01') }, results: { q, d, p } };
  const document = buildCompareReport(request, response, 'it', () => Date.UTC(2026, 5, 3, 10, 0));
  assert.equal(document.title, 'Confronto');
  assert.deepEqual(document.header.map((line) => line.label), ['A · Periodo', 'A · Punti vendita', 'A · Fuso orario', 'A · Operatori', 'B · Periodo', 'B · Punti vendita', 'B · Fuso orario']);
  assert.equal(document.generated, 'Generato il 03/06/26, 12:00');
  const [points, days, products] = document.sections;
  assert.deepEqual(points?.columns.map((column) => `${column.label}:${column.kind}`), [
    'Punto vendita:text', 'Venduto (A):amount', 'Venduto (B):amount', 'Venduto Δ:amount', 'Venduto %:amount', 'Scontrini (A):count', 'Scontrini (B):count', 'Scontrini Δ:count', 'Scontrini %:amount',
  ]);
  assert.deepEqual(points?.rows.map((row) => row.map((cell) => cell.text)), [
    ['Roma', '100,00', '0,00', '-100,00', '-100,00%', '4', '0', '-4', '-100,00%'],
    ['Nove', '0,00', '0,00', '0,00', '–', '0', '0', '0', '–'],
    ['Altri', '0,00', '1,00', '1,00', '–', '0', '1', '1', '–'],
  ]);
  assert.deepEqual(points?.totals?.map((cell) => cell.text), ['Totale', '100,00', '1,00', '-99,00', '-99,00%', '4', '1', '-3', '-75,00%']);
  assert.equal(points?.totals?.[4]?.value, -99);
  assert.equal(points?.rows[1]?.[4]?.value, null);
  assert.equal(points?.note, 'Le righe oltre il limite sono sommate in «Altri».');
  assert.deepEqual(days?.rows.map((row) => row.map((cell) => cell.text)), [
    ['1', '04/05/26', '', '10,00', '0,00', '-10,00', '-100,00%'],
    ['2', '', '02/06/26', '0,00', '30,00', '30,00', '–'],
    ['Altri', '', '', '1,00', '0,00', '-1,00', '-100,00%'],
  ]);
  assert.equal(days?.totals, null);
  assert.equal(days?.note, null);
  assert.deepEqual(products?.rows.map((row) => row.map((cell) => cell.text)), [['PIZ', 'Senza nome', '10', '0', '-10', '-100,00%'], ['', 'Senza nome', '0', '3', '3', '–']]);
  assert.equal(products?.chart, null);
});

test('the default layout splits a query with many measures into sections of at most 20 columns; the PDF of a wide comparison renders in landscape', () => {
  const measures = ['revenue', 'salesCount', 'covers', 'tipsCount', 'discountedSales', 'refundCount', 'canceledCount', 'surchargeCount', 'paymentAnomalies'];
  const request = parseCompareExportRequest({ format: 'pdf', query: { a: side, b: side, queries: [{ id: 'wide', measures, dimensions: ['day', 'place'] }, { id: 'one', measures: ['revenue'] }] } });
  const sections = request.report.sections;
  assert.deepEqual(sections.map((section) => [section.query, section.title, section.columns.length]), [['wide', 'wide (1/3)', 8], ['wide', 'wide (2/3)', 8], ['wide', 'wide (3/3)', 5], ['one', 'one', 1]]);
  assert.deepEqual(sections[1]?.columns.map((column) => column.key), ['day', 'dayA', 'dayB', 'place', 'discountedSales', 'refundCount', 'canceledCount', 'surchargeCount']);
  // four measures and the day with another dimension: 4 + 4 x 4 = 20 columns, the limit
  assert.ok(sections.every((section) => section.columns.length + 3 * section.columns.filter((column) => measures.includes(column.key)).length <= 20));
  const row = (index: number): Record<string, unknown> => ({ day: `2026-05-0${String(index + 1)}`, place: 'p1', placeLabel: 'Roma', ...Object.fromEntries(measures.map((measure) => [measure, 1000.5 * (index + 1)])) });
  const totals = Object.fromEntries(measures.map((measure) => [measure, 3001.5]));
  const wide = request.queries[0] as CompiledQuery;
  const response: CompareResponse = {
    meta: { a: meta('2026-05-01'), b: meta('2026-05-01') },
    results: {
      wide: compareResults(wide, result([row(0), row(1)], totals), result([row(1), row(2)], totals), meta('2026-05-01'), meta('2026-05-01')),
      one: compareResults({ id: 'one', measures: ['revenue'], dimensions: [], limit: 10 }, result([{ revenue: 1 }], { revenue: 1 }), result([{ revenue: 2 }], { revenue: 2 }), meta('2026-05-01'), meta('2026-05-01')),
    },
  };
  const document = buildCompareReport(request, response, 'it', () => Date.UTC(2026, 4, 6));
  const widest = Math.max(...document.sections.map((section) => section.columns.length));
  assert.equal(widest, 8 + 12);
  const pdf = renderPdf(document, { now: new Date(Date.UTC(2026, 4, 6)) });
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(pdf.toString('latin1'), /MediaBox \[0 0 841\.\d+ 595\.\d+\]/);
});
