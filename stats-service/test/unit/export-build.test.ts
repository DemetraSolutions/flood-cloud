import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReport } from '../../src/export/build.ts';
import { sampleRequest, sampleResponse } from '../helpers/report.ts';

const NOW = Date.UTC(2026, 10, 30, 14, 4);
const sections = (list: Array<Record<string, unknown>>) => ({ report: { title: 'Vendite', sections: list } });
const byDay = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  query: 'byDay',
  title: 'Per giorno',
  columns: [{ key: 'day', label: 'Giorno' }, { key: 'revenue', label: 'Venduto' }, { key: 'salesCount', label: 'Scontrini' }],
  ...overrides,
});
const byPlace = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  query: 'byPlace',
  title: 'Per punto vendita',
  columns: [{ key: 'place', label: 'Punto' }, { key: 'revenue', label: 'Venduto' }],
  ...overrides,
});
const grid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  query: 'grid',
  title: 'Griglia',
  columns: [{ key: 'day', label: 'Giorno' }, { key: 'documentType', label: 'Doc', values: { receipt: 'Scontrino' } }, { key: 'revenue', label: 'Venduto' }],
  ...overrides,
});
const build = (list: Array<Record<string, unknown>>, lang = 'it', response = sampleResponse()) => buildReport(sampleRequest(sections(list)), response, lang, () => NOW);

test('the document: language, title, header, generated line and page label', () => {
  const doc = build([byDay()]);
  assert.equal(doc.lang, 'it');
  assert.equal(doc.title, 'Vendite');
  assert.deepEqual(doc.header, [
    { label: 'Periodo', value: '04/05/26–05/05/26' },
    { label: 'Punti vendita', value: 'Tutti (2)' },
    { label: 'Fuso orario', value: 'Europe/Rome' },
  ]);
  assert.equal(doc.generated, 'Generato il 30/11/26, 15:04');
  assert.equal(doc.pageLabel(1, 3), 'Pagina 1 di 3');
  assert.equal(buildReport(sampleRequest(sections([byDay()])), sampleResponse({ um: true }), 'de', () => NOW).pageLabel(1, 3), 'Page 1 of 3');
});

test('a table: one cell per column, kinds, numbers and the totals row', () => {
  const [section] = build([byDay()]).sections;
  assert.equal(section?.title, 'Per giorno');
  assert.deepEqual(section?.columns, [{ label: 'Giorno', kind: 'text' }, { label: 'Venduto', kind: 'amount' }, { label: 'Scontrini', kind: 'count' }]);
  assert.deepEqual(section?.rows, [
    [{ text: '04/05/26', value: null, kind: 'text' }, { text: '1234,50', value: 1234.5, kind: 'amount' }, { text: '10', value: 10, kind: 'count' }],
    [{ text: '05/05/26', value: null, kind: 'text' }, { text: '0,50', value: 0.5, kind: 'amount' }, { text: '1', value: 1, kind: 'count' }],
  ]);
  assert.deepEqual(section?.totals, [{ text: 'Totale', value: null, kind: 'text' }, { text: '1235,00', value: 1235, kind: 'amount' }, { text: '11', value: 11, kind: 'count' }]);
  assert.equal(section?.note, null);
  assert.equal(section?.chart, null);
  assert.equal(build([byDay({ totals: false })]).sections[0]?.totals, null);
});

test('the totals row: Total in the first text column only, the order of the columns is the client\'s', () => {
  const [section] = build([grid({ columns: [{ key: 'revenue', label: 'V' }, { key: 'day', label: 'G' }, { key: 'documentType', label: 'D' }] })]).sections;
  assert.deepEqual(section?.totals?.map((cell) => cell.text), ['159,00', 'Totale', '']);
  const noText = build([byDay({ columns: [{ key: 'revenue', label: 'V' }] })]).sections[0];
  assert.deepEqual(noText?.totals, [{ text: '1235,00', value: 1235, kind: 'amount' }]);
});

test('English texts and missing numbers', () => {
  const response = sampleResponse();
  const broken = { ...response, results: { ...response.results, byDay: { rows: [{ day: '2026-05-04', revenue: Number.NaN }, { day: null }], totals: {}, truncated: false } } };
  const [section] = build([byDay()], 'en', broken).sections;
  assert.deepEqual(section?.rows[0]?.map((cell) => cell.text), ['5/4/26', '', '']);
  assert.deepEqual(section?.rows[1]?.map((cell) => [cell.text, cell.value]), [['(none)', null], ['', null], ['', null]]);
  assert.deepEqual(section?.totals?.map((cell) => cell.text), ['Total', '', '']);
});

test('the others row and the truncated note', () => {
  const [section] = build([byPlace()]).sections;
  assert.deepEqual(section?.rows.map((row) => row[0]?.text), ['Roma', '2'.repeat(24), 'Altri']);
  assert.equal(section?.note, 'Le righe oltre il limite sono sommate in «Altri».');
  assert.equal(build([byPlace()], 'en').sections[0]?.note, 'The rows beyond the limit are summed in “Others”.');
  assert.equal(build([byPlace()], 'it', sampleResponse({ truncated: false })).sections[0]?.note, null);
  // the others row of a query of two dimensions says Others in every dimension column
  const [two] = build([grid()]).sections;
  assert.deepEqual(two?.rows[3]?.map((cell) => cell.text), ['Altri', 'Altri', '99,00']);
});

test('line and bar charts: categories from the formatted cells, one series per measure, stacked, format of the first measure', () => {
  const [line] = build([byDay({ chart: { kind: 'line', measures: ['revenue', 'salesCount'] } })]).sections;
  assert.equal(line?.chart?.kind, 'line');
  assert.deepEqual(line?.chart?.categories, ['04/05/26', '05/05/26']);
  assert.deepEqual(line?.chart?.series, [{ name: 'Venduto', values: [1234.5, 0.5] }, { name: 'Scontrini', values: [10, 1] }]);
  assert.equal(line?.chart?.stacked, false);
  assert.equal(line?.chart?.format(1234.5), '1234,50');
  const [bar] = build([byDay({ chart: { kind: 'bar-horizontal', measures: ['salesCount', 'revenue'], stacked: true } })]).sections;
  assert.equal(bar?.chart?.stacked, true);
  assert.equal(bar?.chart?.format(7), '7');
  assert.equal(build([byDay({ chart: { kind: 'bar', measures: ['revenue'] } })], 'en').sections[0]?.chart?.format(1234.5), '1,234.50');
});

test('the others row is a bar and a slice, not a point of a line nor a cell of a heat map', () => {
  const place = (kind: string) => build([byPlace({ chart: { kind, measures: ['revenue'] } })]).sections[0]?.chart;
  assert.deepEqual(place('bar')?.categories, ['Roma', '2'.repeat(24), 'Altri']);
  assert.deepEqual(place('pie')?.series, [{ name: 'Venduto', values: [100, 50, 5] }]);
  assert.deepEqual(place('bar-horizontal')?.categories.length, 3);
  assert.deepEqual(place('line')?.categories, ['Roma', '2'.repeat(24)]);
  assert.deepEqual(place('line')?.series, [{ name: 'Venduto', values: [100, 50] }]);
});

test('a heat map: the first dimension on the x axis, one series per value of the second, null where there is no row', () => {
  const chart = build([grid({ chart: { kind: 'heatmap', measures: ['revenue'] } })]).sections[0]?.chart;
  assert.equal(chart?.kind, 'heatmap');
  assert.deepEqual(chart?.categories, ['04/05/26', '05/05/26']);
  assert.deepEqual(chart?.series, [
    { name: 'Scontrino', values: [10, 30] },
    { name: 'invoice', values: [20, null] },
  ]);
  assert.equal(chart?.format(10), '10,00');
});

/** An answer whose `byPlace` query has `count` rows (values count, count-1, ... 1) and whose `grid` has `days` x 2 rows. */
function bigResponse(count: number, days = 1) {
  const response = sampleResponse();
  const rows = Array.from({ length: count }, (_, index) => ({ place: `p${String(index)}`, revenue: index + 1, salesCount: 1 }));
  const grid = Array.from({ length: days }, (_, index) => ['receipt', 'invoice'].map((documentType) => ({ day: `2026-05-${String(1 + (index % 28)).padStart(2, '0')}-${String(index)}`, documentType, revenue: 1 }))).flat();
  return { ...response, results: { ...response.results, byPlace: { rows, totals: { revenue: 0, salesCount: 0 }, truncated: false }, grid: { rows: grid, totals: { revenue: 0 }, truncated: false } } };
}
const drawable = (kind: string, count: number) => build([byPlace({ chart: { kind, measures: ['revenue'] } })], 'it', bigResponse(count)).sections[0]?.chart;
const refusal = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return (error as { status: number; code: string; details: unknown }).details;
  }
  return assert.fail('must be refused');
};

test('a pie of more than 30 slices keeps the biggest 29 and sums the rest into one Others slice', () => {
  assert.equal(drawable('pie', 30)?.categories.length, 30);
  assert.equal(drawable('pie', 30)?.categories[0], 'p0');
  const pie = drawable('pie', 35);
  assert.equal(pie?.categories.length, 30);
  assert.deepEqual(pie?.categories.slice(0, 3), ['p34', 'p33', 'p32']);
  assert.equal(pie?.categories[29], 'Altri');
  // the slices left out are 1..6: 21; the 29 kept are 7..35
  assert.deepEqual(pie?.series[0]?.values.slice(27), [8, 7, 21]);
  assert.equal(drawable('pie', 35)?.series[0]?.values.reduce<number>((sum, value) => sum + (value ?? 0), 0), (35 * 36) / 2);
  // null values count as zero
  const response = bigResponse(31);
  const withNull = { ...response, results: { ...response.results, byPlace: { ...response.results.byPlace, rows: response.results.byPlace.rows.map((row, index) => (index < 2 ? { ...row, revenue: null } : row)) } } };
  assert.equal(build([byPlace({ chart: { kind: 'pie', measures: ['revenue'] } })], 'en', withNull as never).sections[0]?.chart?.categories[29], 'Others');
});

test('line, bar and heat map charts beyond their caps are refused with tooManyCategories', () => {
  const field = 'report.sections.0.chart';
  assert.equal(drawable('line', 400)?.categories.length, 400);
  assert.deepEqual(refusal(() => drawable('line', 401)), [{ field, issue: 'tooManyCategories' }]);
  assert.equal(drawable('bar', 200)?.categories.length, 200);
  assert.deepEqual(refusal(() => drawable('bar', 201)), [{ field, issue: 'tooManyCategories' }]);
  assert.deepEqual(refusal(() => drawable('bar-horizontal', 201)), [{ field, issue: 'tooManyCategories' }]);
  const heat = (days: number) => build([byDay(), grid({ chart: { kind: 'heatmap', measures: ['revenue'] } })], 'it', bigResponse(1, days)).sections[1]?.chart;
  assert.equal(heat(1000)?.categories.length, 1000);
  assert.deepEqual(refusal(() => heat(1001)), [{ field: 'report.sections.1.chart', issue: 'tooManyCategories' }]);
});

test('a null dimension value shows the text the client gave (`none`), else the generic one; the others row is still "Others"', () => {
  const response = sampleResponse();
  const withNull = { ...response, results: { ...response.results, byDay: { rows: [{ day: null, revenue: 1 }, { day: '__others__', revenue: 2 }], totals: {}, truncated: false } } };
  const columns = (none?: string) => [{ key: 'day', label: 'Fascia', ...(none === undefined ? {} : { none }) }, { key: 'revenue', label: 'V' }];
  assert.deepEqual(build([byDay({ columns: columns('Fuori fascia') })], 'it', withNull).sections[0]?.rows.map((row) => row[0]?.text), ['Fuori fascia', 'Altri']);
  assert.deepEqual(build([byDay({ columns: columns() })], 'it', withNull).sections[0]?.rows.map((row) => row[0]?.text), ['(nessuno)', 'Altri']);
});

test('an unnamed value shows the text the client gave, never the raw id; values and labels win; null and others are not touched', () => {
  const response = sampleResponse();
  const rows = [{ day: 'abc', revenue: 1 }, { day: 'def', dayLabel: 'Nome', revenue: 1 }, { day: null, revenue: 1 }, { day: '__others__', revenue: 2 }];
  const withIds = { ...response, results: { ...response.results, byDay: { rows, totals: {}, truncated: false } } };
  const columns = [{ key: 'day', label: 'G', unnamed: 'Senza nome', values: { def: 'Valore' } }, { key: 'revenue', label: 'V' }];
  assert.deepEqual(build([byDay({ columns })], 'it', withIds).sections[0]?.rows.map((row) => row[0]?.text), ['Senza nome', 'Valore', '(nessuno)', 'Altri']);
});

test('field, ratio, emptyWhen and partialWhen columns; the categories are indented by their level; the totals use the same rules', () => {
  const query = {
    from: '2026-05-04',
    to: '2026-05-05',
    queries: [
      { id: 'p', measures: ['quantity', 'lineRevenue', 'lineNet', 'averageCost'], dimensions: ['product'] },
      { id: 'c', measures: ['quantity'], dimensions: ['category'] },
    ],
  };
  const columns = [
    { key: 'productCode', label: 'Codice' },
    { key: 'productName', label: 'Nome' },
    { key: 'quantity', label: 'Q' },
    { key: 'averageCost', label: 'Costo', emptyWhen: 'averageCost', partialWhen: { base: 'lineNet', whole: 'lineRevenue' } },
    { key: 'lineNet', label: 'Netto', partialWhen: { base: 'lineNet', whole: 'lineRevenue' } },
    { key: 'avg', label: 'Media', ratio: { numerator: 'lineRevenue', denominator: 'quantity' } },
    { key: 'pct', label: '%', ratio: { numerator: 'lineNet', denominator: 'lineRevenue' }, percent: true },
  ];
  const request = sampleRequest({ report: { title: 'T', sections: [{ query: 'p', title: 'P', columns }, { query: 'c', title: 'C', columns: [{ key: 'category', label: 'Cat', values: { a: 'Cibo', b: 'Pizze', c: 'Altro' } }, { key: 'quantity', label: 'Q' }] }] } }, query);
  const response = sampleResponse();
  const results = {
    p: {
      rows: [
        { product: 'x', productCode: 'PIZ', productName: 'Pizza', quantity: 3, lineRevenue: 10, lineNet: 9.09, averageCost: 0 }, // no cost: empty; net below revenue: partial
        { product: 'y', productCode: 7, quantity: 0, lineRevenue: 1, lineNet: 1, averageCost: 5 }, // field that is not a text: empty; quantity 0: no ratio
        { product: '__others__', quantity: 2, lineRevenue: 0.07, lineNet: 0.07, averageCost: 1 },
      ],
      totals: { quantity: 5, lineRevenue: 11.07, lineNet: 10.16, averageCost: 6 },
      truncated: false,
    },
    c: {
      rows: [
        { category: 'a', categoryLevel: 0, quantity: 1 },
        { category: 'b', categoryLevel: 1, quantity: 1 },
        { category: 'c', categoryLevel: null, quantity: 1 },
        { category: null, categoryLevel: null, quantity: 1 },
        { category: '__others__', categoryLevel: null, quantity: 1 },
      ],
      totals: { quantity: 4 },
      truncated: false,
    },
  };
  const doc = buildReport(request, { ...response, results: { ...response.results, ...results } }, 'it', () => NOW);
  const [first, second] = doc.sections;
  assert.deepEqual(first?.columns.map((column) => column.kind), ['text', 'text', 'quantity', 'amount', 'amount', 'amount', 'amount']);
  assert.deepEqual(first?.rows[0]?.map((cell) => [cell.text, cell.value]), [['PIZ', null], ['Pizza', null], ['3', 3], ['–', null], ['9,09 (parziale)', 9.09], ['3,33', 3.33], ['90,90', 90.9]]);
  assert.deepEqual(first?.rows[1]?.map((cell) => [cell.text, cell.value]), [['', null], ['', null], ['0', 0], ['5,00', 5], ['1,00', 1], ['', null], ['100,00', 100]]);
  assert.deepEqual(first?.rows[2]?.map((cell) => cell.text), ['', '', '2', '1,00', '0,07', '0,04', '100,00']); // 0.07 / 2 = 0.035 rounds up, exactly
  assert.deepEqual(first?.totals?.map((cell) => cell.text), ['Totale', '', '5', '6,00 (parziale)', '10,16 (parziale)', '2,21', '91,78']);
  assert.deepEqual(second?.rows.map((row) => row[0]?.text), ['Cibo', '  Pizze', 'Altro', '(nessuno)', 'Altri']);
  // in English the suffix is "partial"; a ratio whose measure is missing in the row is empty
  const en = buildReport(request, { ...response, results: { ...response.results, ...results, p: { ...results.p, rows: [{ product: 'x', quantity: 3, lineRevenue: 10, lineNet: 9 }], totals: results.p.totals } } }, 'en', () => NOW);
  assert.deepEqual(en.sections[0]?.rows[0]?.map((cell) => cell.text), ['', '', '3', '', '9.00 (partial)', '3.33', '90.00']);
});
