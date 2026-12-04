import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCompareExportRequest, parseCompareRequest } from '../../src/compare/compare.schema.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';

const queries = [{ id: 'q', measures: ['revenue'], dimensions: ['week'] }];

function refused(parse: () => unknown): ErrorDetail[] {
  try {
    parse();
  } catch (error) {
    assert.ok(error instanceof HttpError && error.status === 422 && error.code === 'VALIDATION_ERROR');
    return [...(error.details as ErrorDetail[])];
  }
  return assert.fail('the body must be refused');
}

test('side A of a comparison may refer to the period of B instead of having its own', () => {
  for (const reference of ['previous', 'previousYear']) {
    const request = parseCompareRequest({ a: { reference, places: ['1'.repeat(24)], fromTime: '08:00', toTime: '23:00', filters: { customers: ['8'.repeat(24)] } }, b: { period: 'thisMonth' }, queries }, 'full');
    assert.deepEqual([request.a.reference, request.a.period, request.a.from, request.a.to], [reference, undefined, undefined, undefined]);
    assert.deepEqual([request.a.places, request.a.fromTime, request.a.toTime, request.a.filters?.customers], [['1'.repeat(24)], '08:00', '23:00', ['8'.repeat(24)]]);
    assert.equal(request.b.period, 'thisMonth');
    assert.ok(!('reference' in request.b));
  }
  // a side with its own period has no reference key at all
  assert.ok(!('reference' in parseCompareRequest({ a: { period: 'today' }, b: { from: '2026-05-01', to: '2026-05-02' }, queries }).a));
  // the reference may stand beside explicit days of B
  assert.equal(parseCompareRequest({ a: { reference: 'previous' }, b: { from: '2026-05-01', to: '2026-05-02' }, queries }).b.from, '2026-05-01');
});

test('a reference never comes with period, from or to, and only two values exist', () => {
  const at = (a: Record<string, unknown>, b: Record<string, unknown> = { period: 'today' }): ErrorDetail[] => refused(() => parseCompareRequest({ a, b, queries }));
  assert.deepEqual(at({ reference: 'previous', period: 'today' }), [{ field: 'a.reference', issue: 'conflict' }]);
  assert.deepEqual(at({ reference: 'previous', from: '2026-05-01', to: '2026-05-02' }), [{ field: 'a.reference', issue: 'conflict' }]);
  assert.deepEqual(at({ reference: 'previousYear', to: '2026-05-02' }), [{ field: 'a.reference', issue: 'conflict' }]);
  assert.deepEqual(at({ reference: 'next' }), [{ field: 'a.reference', issue: 'unknown' }]);
  assert.deepEqual(at({ reference: 5 }), [{ field: 'a.reference', issue: 'unknown' }]);
  assert.deepEqual(at({ reference: null }), [{ field: 'a.reference', issue: 'unknown' }]);
  assert.deepEqual(at({ reference: { $gt: '' } }), [{ field: 'a.reference', issue: 'unknown' }]);
  // the rest of the side is validated as ever
  assert.deepEqual(at({ reference: 'previous', fromTime: '25:00' }), [{ field: 'a.fromTime', issue: 'format' }]);
  // an invalid B is still reported, and a side without period or reference is as before
  assert.deepEqual(at({ reference: 'previous' }, {}), [{ field: 'b.from', issue: 'format' }, { field: 'b.to', issue: 'format' }]);
  assert.deepEqual(at({}), [{ field: 'a.from', issue: 'format' }, { field: 'a.to', issue: 'format' }]);
});

test('the reference exists on side A only, never on B or in a plain query', () => {
  assert.deepEqual(refused(() => parseCompareRequest({ a: { reference: 'previous' }, b: { reference: 'previous' }, queries })), [{ field: 'b.reference', issue: 'unknown' }, { field: 'b.from', issue: 'format' }, { field: 'b.to', issue: 'format' }]);
  assert.deepEqual(refused(() => parseCompareRequest({ a: { period: 'today' }, b: { period: 'today', reference: 'previous' }, queries })), [{ field: 'b.reference', issue: 'unknown' }]);
  assert.deepEqual(refused(() => parseQueryRequest({ reference: 'previous', queries })), [{ field: 'reference', issue: 'unknown' }, { field: 'from', issue: 'format' }, { field: 'to', issue: 'format' }]);
  assert.deepEqual(refused(() => parseQueryRequest({ period: 'today', reference: 'previous', queries })), [{ field: 'reference', issue: 'unknown' }]);
});

test('the export of a comparison takes the reference too, reported under query.', () => {
  const ok = parseCompareExportRequest({ format: 'csv', query: { a: { reference: 'previousYear' }, b: { period: 'today' }, queries } });
  assert.equal(ok.a.reference, 'previousYear');
  assert.deepEqual(refused(() => parseCompareExportRequest({ format: 'csv', query: { a: { reference: 'previous', period: 'today' }, b: { period: 'today' }, queries } })), [{ field: 'query.a.reference', issue: 'conflict' }]);
});

test('at most one of day, week and month in a query, for every level', () => {
  const conflict = [{ field: 'queries.0.dimensions', issue: 'conflict' }];
  const dims = (measures: string[], dimensions: string[]): ErrorDetail[] => refused(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures, dimensions }] }));
  for (const pair of [['day', 'week'], ['week', 'month'], ['day', 'month'], ['month', 'day']]) {
    assert.deepEqual(dims(['revenue'], pair), conflict, pair.join());
  }
  // the early returns of the documents, the winnings and the logs do not skip the rule
  assert.deepEqual(dims(['creditNotesAmount'], ['week', 'month']), conflict);
  assert.deepEqual(dims(['winsAmount'], ['day', 'week']), conflict);
  assert.deepEqual(dims(['logPriceChanges'], ['day', 'month']), conflict);
  // each alone, and beside another dimension, is fine at every level
  for (const dimension of ['day', 'week', 'month']) {
    for (const measures of [['revenue'], ['lineRevenue'], ['creditNotesAmount'], ['invoiceCount'], ['winsAmount'], ['logPriceChanges']]) {
      assert.doesNotThrow(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures, dimensions: [dimension] }] }), `${dimension} ${measures.join()}`);
      assert.doesNotThrow(() => parseQueryRequest({ period: 'today', queries: [{ id: 'q', measures, dimensions: [dimension, 'place'] }] }), `${dimension} place ${measures.join()}`);
    }
  }
});
