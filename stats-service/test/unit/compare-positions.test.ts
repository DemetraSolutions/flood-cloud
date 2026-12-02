import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCompareReport } from '../../src/compare/compare.build.ts';
import type { CompareResponse } from '../../src/compare/compare.execute.ts';
import { compareResults } from '../../src/compare/compare.merge.ts';
import { parseCompareExportRequest } from '../../src/compare/compare.schema.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import type { QueryMeta, QueryResult } from '../../src/semantic/execute.ts';

const meta = (from: string, to = from): QueryMeta => ({
  source: 'raw',
  timezone: 'Europe/Rome',
  places: [{ id: '1'.repeat(24), name: 'Roma', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' }],
  period: { from, to },
  range: null,
  um: false,
});
const result = (rows: Array<Record<string, unknown>>, totals: Record<string, number>): QueryResult => ({ rows, totals, truncated: false });

test('week: rows are aligned by the number of weeks from the Monday of the first day of each period', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['week'], limit: 10 };
  // A starts on a Wednesday (its week is the one of Monday 2026-05-04), B on a Sunday (the week of Monday 2026-06-01)
  const a = result([{ week: '2026-05-11', revenue: 20 }, { week: '2026-05-04', revenue: 10 }, { week: '2026-05-25', revenue: 40 }], { revenue: 70 });
  const b = result([{ week: '2026-06-01', revenue: 12 }, { week: '2026-06-08', revenue: 25 }, { week: '2026-06-29', revenue: 3 }], { revenue: 40 });
  const compared = compareResults(query, a, b, meta('2026-05-06', '2026-05-31'), meta('2026-06-07', '2026-07-05'));
  assert.deepEqual(
    compared.rows.map((row) => [row['weekIndex'], row['weekA'], row['weekB'], row.presence, row.values['revenue']?.a, row.values['revenue']?.b, 'week' in row]),
    [
      [1, '2026-05-04', '2026-06-01', 'both', 10, 12, false],
      [2, '2026-05-11', '2026-06-08', 'both', 20, 25, false],
      [4, '2026-05-25', null, 'a', 40, 0, false],
      [5, null, '2026-06-29', 'b', 0, 3, false],
    ],
  );
  // a period that begins on a Monday: its first week is number 1, the week before it number 0
  const sunday = compareResults(query, result([{ week: '2026-05-04', revenue: 1 }], { revenue: 1 }), result([{ week: '2026-04-27', revenue: 1 }, { week: '2026-05-04', revenue: 2 }], { revenue: 3 }), meta('2026-05-04'), meta('2026-05-04', '2026-05-10'));
  assert.deepEqual(sunday.rows.map((row) => [row['weekIndex'], row['weekA'], row['weekB']]), [[0, null, '2026-04-27'], [1, '2026-05-04', '2026-05-04']]);
  // a first day that is a Sunday: its week begins six days before
  const first = compareResults(query, result([{ week: '2026-05-04', revenue: 1 }], { revenue: 1 }), result([], { revenue: 0 }), meta('2026-05-10', '2026-05-17'), meta('2026-05-10'));
  assert.deepEqual(first.rows.map((row) => [row['weekIndex'], row['weekA']]), [[1, '2026-05-04']]);
});

test('month: rows are aligned by the number of months from the month of the first day of each period, across years', () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue', 'averageTicket'], dimensions: ['month'], limit: 10 };
  const a = result([{ month: '2025-11', revenue: 10, averageTicket: 5 }, { month: '2026-01', revenue: 30, averageTicket: 6 }, { month: '2025-12', revenue: 20, averageTicket: 4 }], { revenue: 60, averageTicket: 5 });
  const b = result([{ month: '2026-03', revenue: 11, averageTicket: 5.5 }, { month: '2026-04', revenue: 21, averageTicket: 7 }], { revenue: 32, averageTicket: 6 });
  const compared = compareResults(query, a, b, meta('2025-11-15', '2026-01-31'), meta('2026-03-01', '2026-04-30'));
  assert.deepEqual(
    compared.rows.map((row) => [row['monthIndex'], row['monthA'], row['monthB'], row.presence, 'month' in row]),
    [[1, '2025-11', '2026-03', 'both', false], [2, '2025-12', '2026-04', 'both', false], [3, '2026-01', null, 'a', false]],
  );
  // the ratio measures are compared as the values of each side: the averages of their own groups
  assert.deepEqual(compared.rows[0]?.values['averageTicket'], { a: 5, b: 5.5, diff: 0.5, pct: 10 });
  assert.deepEqual(compared.totals['averageTicket'], { a: 5, b: 6, diff: 1, pct: 20 });
});

test('week and month keep the position of anything that is not a real week or month, next to another dimension', () => {
  const weeks: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['place', 'week'], limit: 10 };
  const a = result([{ place: 'p1', week: '2026-05-04', revenue: 1 }, { place: 'p1', week: null, revenue: 2 }, { place: 'p1', week: '2026-05-11', revenue: 3 }], { revenue: 6 });
  const compared = compareResults(weeks, a, result([{ place: 'p1', week: '2026-05-11', revenue: 4 }], { revenue: 4 }), meta('2026-05-04', '2026-05-17'), meta('2026-05-04', '2026-05-17'));
  assert.deepEqual(compared.rows.map((row) => [row['place'], row['weekIndex'], row['weekA'], row['weekB']]), [['p1', 1, '2026-05-04', null], ['p1', 2, '2026-05-11', '2026-05-11'], ['p1', null, null, null]]);
  const months: CompiledQuery = { id: 'q', measures: ['revenue'], dimensions: ['month'], limit: 1 };
  const others = compareResults(months, result([{ month: '2026-05', revenue: 1 }, { month: '__others__', revenue: 2 }], { revenue: 3 }), result([], { revenue: 0 }), meta('2026-05-01'), meta('2026-05-01'));
  assert.deepEqual(others.rows.map((row) => [row['monthIndex'], row['monthA'], row.others]), [[1, '2026-05', false], ['__others__', null, true]]);
});

const side = { from: '2026-05-04', to: '2026-05-05' };
const refusal = (body: Record<string, unknown>): ErrorDetail[] => {
  try {
    parseCompareExportRequest(body);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    return [...(error.details as ErrorDetail[])];
  }
  return assert.fail('not refused');
};

test('the export of a week or month comparison: default sections list the position, the dates of both sides and the measures', () => {
  const request = parseCompareExportRequest({ format: 'csv', query: { a: side, b: side, queries: [{ id: 'w', measures: ['revenue'], dimensions: ['week', 'place'] }, { id: 'm', measures: ['revenue'], dimensions: ['month'] }] } });
  assert.deepEqual(request.report.sections.map((section) => section.columns.map((column) => column.key)), [['week', 'weekA', 'weekB', 'place', 'revenue'], ['month', 'monthA', 'monthB', 'revenue']]);
  // the date columns exist only for the dimension the query has
  const columns = (keys: string[]): Record<string, unknown> => ({ format: 'csv', query: { a: side, b: side, queries: [{ id: 'w', measures: ['revenue'], dimensions: ['week'] }] }, report: { title: 't', sections: [{ query: 'w', title: 's', columns: keys.map((key) => ({ key, label: key })) }] } });
  assert.doesNotThrow(() => parseCompareExportRequest(columns(['week', 'weekA', 'weekB', 'revenue'])));
  assert.deepEqual(refusal(columns(['dayA', 'monthB', 'weekA'])).map((issue) => `${issue.field}:${issue.issue}`), ['report.sections.0.columns.0.key:notInQuery', 'report.sections.0.columns.1.key:notInQuery']);
});

test('buildCompareReport: the cells of week and month are the position and the dates of each side', () => {
  const request = parseCompareExportRequest({
    format: 'csv',
    query: { a: side, b: side, queries: [{ id: 'w', measures: ['revenue'], dimensions: ['week'] }, { id: 'm', measures: ['revenue'], dimensions: ['month'] }] },
    report: {
      title: 'Confronto',
      sections: [
        { query: 'w', title: 'Settimane', columns: [{ key: 'week', label: 'N.' }, { key: 'weekA', label: 'A' }, { key: 'weekB', label: 'B' }, { key: 'revenue', label: 'V' }] },
        { query: 'm', title: 'Mesi', columns: [{ key: 'month', label: 'N.' }, { key: 'monthA', label: 'A' }, { key: 'monthB', label: 'B' }, { key: 'revenue', label: 'V' }] },
      ],
    },
  });
  const w = compareResults(request.queries[0] as CompiledQuery, result([{ week: '2026-05-04', revenue: 1 }, { week: '__others__', revenue: 5 }], { revenue: 6 }), result([{ week: '2026-06-01', revenue: 2 }], { revenue: 2 }), meta('2026-05-04'), meta('2026-06-01'));
  const m = compareResults(request.queries[1] as CompiledQuery, result([{ month: '2026-05', revenue: 1 }], { revenue: 1 }), result([{ month: '2026-07', revenue: 2 }], { revenue: 2 }), meta('2026-05-04'), meta('2026-06-01'));
  const response: CompareResponse = { meta: { a: meta('2026-05-04'), b: meta('2026-06-01') }, results: { w, m } };
  const [weeks, months] = buildCompareReport(request, response, 'it', () => Date.UTC(2026, 5, 3, 10, 0)).sections;
  assert.deepEqual(weeks?.rows.map((row) => row.slice(0, 3).map((cell) => cell.text)), [['1', '04/05/26', '01/06/26'], ['Altri', '', '']]);
  assert.deepEqual(months?.rows.map((row) => row.slice(0, 3).map((cell) => cell.text)), [['1', '2026-05', ''], ['2', '', '2026-07']]);
});
