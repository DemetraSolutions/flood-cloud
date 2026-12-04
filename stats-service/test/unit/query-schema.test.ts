import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import { parseQueryRequest as parseWith } from '../../src/semantic/query.schema.ts';

/** The statistics of the backoffice read the customers: these tests are for a token with `customerData: 'full'`. */
const parseQueryRequest = (body: Record<string, unknown>, options: { readonly reference?: boolean } = {}): ReturnType<typeof parseWith> => parseWith(body, { ...options, customerData: 'full' });

const valid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  from: '2026-05-04',
  to: '2026-05-05',
  queries: [{ id: 'q1', measures: ['revenue'] }],
  ...overrides,
});

/** The details of the 422 a body produces. */
function refused(body: Record<string, unknown>): Array<{ field: string; issue: string }> {
  try {
    parseQueryRequest(body);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return [...(error.details ?? [])];
  }
  return assert.fail('the body must be refused');
}

const query = (overrides: Record<string, unknown>): Record<string, unknown> => valid({ queries: [{ id: 'q1', measures: ['revenue'], ...overrides }] });

test('a valid request is normalized: default limit and dimensions, optional parts kept', () => {
  const request = parseQueryRequest(
    valid({
      fromTime: '05:00',
      toTime: '23:59',
      places: ['1'.repeat(24), '2'.repeat(24)],
      queries: [
        { id: 'a', measures: ['revenue', 'salesCount'], dimensions: ['day', 'place'], limit: 20, sort: { measure: 'revenue', direction: 'asc' } },
        { id: 'b_2-x', measures: ['lineRevenue'], dimensions: ['product'] },
      ],
    }),
  );
  assert.deepEqual(request, {
    from: '2026-05-04',
    to: '2026-05-05',
    period: undefined,
    fromTime: '05:00',
    toTime: '23:59',
    places: ['1'.repeat(24), '2'.repeat(24)],
    filters: undefined,
    queries: [
      { id: 'a', measures: ['revenue', 'salesCount'], dimensions: ['day', 'place'], limit: 20, sort: { measure: 'revenue', direction: 'asc' } },
      { id: 'b_2-x', measures: ['lineRevenue'], dimensions: ['product'], limit: 1000, sort: undefined },
    ],
  });
  const minimal = parseQueryRequest(valid());
  assert.deepEqual([minimal.fromTime, minimal.toTime, minimal.places, minimal.queries[0]?.dimensions], [undefined, undefined, undefined, []]);
});

test('unknown properties are refused at every level', () => {
  assert.deepEqual(refused(valid({ filter: {} })), [{ field: 'filter', issue: 'unknown' }]);
  assert.deepEqual(refused(query({ pipeline: [] })), [{ field: 'queries.0.pipeline', issue: 'unknown' }]);
  assert.deepEqual(refused(query({ sort: { measure: 'revenue', direction: 'asc', x: 1 } })), [{ field: 'queries.0.sort.x', issue: 'unknown' }]);
});

test('the period: format, order, real days, length', () => {
  assert.deepEqual(refused({ queries: valid()['queries'] }), [
    { field: 'from', issue: 'format' },
    { field: 'to', issue: 'format' },
  ]);
  assert.deepEqual(refused(valid({ from: '2026-02-30', to: 5 })), [
    { field: 'from', issue: 'format' },
    { field: 'to', issue: 'format' },
  ]);
  assert.deepEqual(refused(valid({ from: '2026-05-05', to: '2026-05-04' })), [{ field: 'to', issue: 'beforeFrom' }]);
  assert.doesNotThrow(() => parseQueryRequest(valid({ from: '2026-01-01', to: '2026-12-31' })));
  assert.deepEqual(refused(valid({ from: '2026-01-01', to: '2027-01-02' })), [{ field: 'to', issue: 'periodTooLong' }]);
  assert.deepEqual(refused(valid({ fromTime: '5:00', toTime: 7 })), [
    { field: 'fromTime', issue: 'format' },
    { field: 'toTime', issue: 'format' },
  ]);
});

test('the places: list of distinct ids, 1 to 1000', () => {
  assert.deepEqual(refused(valid({ places: 'x' })), [{ field: 'places', issue: 'type' }]);
  assert.deepEqual(refused(valid({ places: [] })), [{ field: 'places', issue: 'size' }]);
  assert.deepEqual(refused(valid({ places: Array.from({ length: 1001 }, () => '1'.repeat(24)) })), [{ field: 'places', issue: 'size' }]);
  assert.deepEqual(refused(valid({ places: ['1'.repeat(24), 'ABC', 5, '1'.repeat(24)] })), [
    { field: 'places.1', issue: 'format' },
    { field: 'places.2', issue: 'format' },
    { field: 'places.3', issue: 'duplicate' },
  ]);
});

test('the queries: count, shape, ids', () => {
  assert.deepEqual(refused(valid({ queries: 'x' })), [{ field: 'queries', issue: 'type' }]);
  assert.deepEqual(refused(valid({ queries: [] })), [{ field: 'queries', issue: 'size' }]);
  assert.deepEqual(refused(valid({ queries: Array.from({ length: 11 }, (_, index) => ({ id: `q${String(index)}`, measures: ['revenue'] })) })), [{ field: 'queries', issue: 'size' }]);
  assert.deepEqual(refused(valid({ queries: [5] })), [{ field: 'queries.0', issue: 'type' }]);
  assert.deepEqual(refused(valid({ queries: [{ measures: ['revenue'] }] })), [{ field: 'queries.0.id', issue: 'format' }]);
  assert.deepEqual(refused(valid({ queries: [{ id: 'a b', measures: ['revenue'] }] })), [{ field: 'queries.0.id', issue: 'format' }]);
  assert.deepEqual(refused(valid({ queries: [{ id: 'x'.repeat(41), measures: ['revenue'] }] })), [{ field: 'queries.0.id', issue: 'format' }]);
  assert.deepEqual(
    refused(valid({ queries: [{ id: 'a', measures: ['revenue'] }, { id: 'a', measures: ['revenue'] }] })),
    [{ field: 'queries.1.id', issue: 'duplicate' }],
  );
});

test('measures and dimensions come from the catalog, without duplicates, within bounds', () => {
  assert.deepEqual(refused(query({ measures: 'revenue' })), [{ field: 'queries.0.measures', issue: 'type' }]);
  assert.deepEqual(refused(query({ measures: [] })), [{ field: 'queries.0.measures', issue: 'size' }]);
  assert.deepEqual(refused(query({ measures: Array.from({ length: 31 }, () => 'revenue') })), [{ field: 'queries.0.measures', issue: 'size' }]);
  assert.deepEqual(refused(query({ measures: ['revenue', 'nope', 5, 'revenue'] })), [
    { field: 'queries.0.measures.1', issue: 'unknown' },
    { field: 'queries.0.measures.2', issue: 'unknown' },
    { field: 'queries.0.measures.3', issue: 'duplicate' },
  ]);
  assert.deepEqual(refused(query({ dimensions: 'day' })), [{ field: 'queries.0.dimensions', issue: 'type' }]);
  assert.deepEqual(refused(query({ dimensions: ['day', 'place', 'hour'] })), [{ field: 'queries.0.dimensions', issue: 'size' }]);
  assert.deepEqual(refused(query({ dimensions: ['$where'] })), [{ field: 'queries.0.dimensions.0', issue: 'unknown' }]);
});

test('limit and sort', () => {
  for (const limit of [0, 1001, 1.5, '10']) {
    assert.deepEqual(refused(query({ limit })), [{ field: 'queries.0.limit', issue: 'range' }], String(limit));
  }
  assert.equal(parseQueryRequest(query({ limit: null })).queries[0]?.limit, 1000);
  assert.equal(parseQueryRequest(query({ limit: 1 })).queries[0]?.limit, 1);
  assert.equal(parseQueryRequest(query({ limit: 1000 })).queries[0]?.limit, 1000);
  assert.deepEqual(refused(query({ sort: 'revenue' })), [{ field: 'queries.0.sort', issue: 'type' }]);
  assert.deepEqual(refused(query({ sort: { measure: 'salesCount', direction: 'up' } })), [
    { field: 'queries.0.sort.measure', issue: 'notInMeasures' },
    { field: 'queries.0.sort.direction', issue: 'unknown' },
  ]);
  assert.deepEqual(refused(query({ sort: { measure: 5, direction: 'desc' } })), [{ field: 'queries.0.sort.measure', issue: 'notInMeasures' }]);
});

test('combinations that make no sense are refused', () => {
  assert.deepEqual(refused(query({ measures: ['revenue', 'lineRevenue'] })), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  assert.deepEqual(refused(query({ dimensions: ['product'] })), [{ field: 'queries.0.dimensions', issue: 'lineDimensionNeedsLineMeasures' }]);
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['lineRevenue'], dimensions: ['day', 'product'] })));
  assert.deepEqual(refused(query({ measures: ['salesCount'], dimensions: ['paymentChannel', 'specificPayment'] })), [{ field: 'queries.0.dimensions', issue: 'incompatible' }]);
  assert.deepEqual(refused(query({ measures: ['revenue'], dimensions: ['paymentChannel'] })), [
    { field: 'queries.0.measures', issue: 'notSummableByDimension' },
  ]);
  assert.deepEqual(refused(query({ measures: ['lineRevenue'], dimensions: ['specificPayment'] })), [
    { field: 'queries.0.measures', issue: 'notSummableByDimension' },
  ]);
  assert.deepEqual(refused(query({ measures: ['paymentAmount'], dimensions: ['day'] })), [{ field: 'queries.0.dimensions', issue: 'paymentAmountRequires:paymentChannel' }]);
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['paymentAmount', 'salesCount'], dimensions: ['documentType', 'paymentChannel'] })));
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['specificPaymentAmount'], dimensions: ['specificPayment'] })));
  assert.deepEqual(refused(query({ measures: ['lineRevenue'], dimensions: ['category', 'rootCategory'] })), [{ field: 'queries.0.dimensions', issue: 'incompatible' }]);
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['lineRevenue'], dimensions: ['category', 'day'] })));
});

test('a long period is accepted whatever the dimensions: the service reads it in slices (the 31-day limit of the line dimensions is gone)', () => {
  const year = { from: '2026-01-01', to: '2026-12-31' };
  for (const dimensions of [['product'], ['product', 'day'], ['category'], ['customer']]) {
    const measures = dimensions.includes('customer') ? ['revenue'] : ['lineRevenue'];
    assert.doesNotThrow(() => parseQueryRequest({ ...year, queries: [{ id: 'a', measures, dimensions }] }), dimensions.join());
  }
  assert.deepEqual(refused({ from: '2026-01-01', to: '2027-01-02', queries: [{ id: 'a', measures: ['lineRevenue'], dimensions: ['product'] }] }), [{ field: 'to', issue: 'periodTooLong' }]);
});

test('a relative period replaces from and to, never both', () => {
  for (const period of ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'previousMonth', 'thisYear']) {
    const request = parseQueryRequest({ period, fromTime: '05:00', queries: [{ id: 'a', measures: ['revenue'] }] });
    assert.deepEqual([request.period, request.from, request.to, request.fromTime], [period, undefined, undefined, '05:00'], period);
  }
  assert.deepEqual(refused(valid({ period: 'today' })), [{ field: 'period', issue: 'conflict' }]);
  assert.deepEqual(refused({ period: 'today', from: '2026-05-04', queries: valid()['queries'] }), [{ field: 'period', issue: 'conflict' }, { field: 'to', issue: 'format' }]);
  assert.deepEqual(refused({ period: 'someday', queries: valid()['queries'] }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(refused({ period: 5, queries: valid()['queries'] }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(refused({ period: { $gt: '' }, queries: valid()['queries'] }), [{ field: 'period', issue: 'unknown' }]);
  // neither a period nor days: as before
  assert.deepEqual(refused({ queries: valid()['queries'] }), [{ field: 'from', issue: 'format' }, { field: 'to', issue: 'format' }]);
  assert.equal(parseQueryRequest(valid()).period, undefined);
});

test('a relative period of a year is accepted for any dimension', () => {
  assert.doesNotThrow(() => parseQueryRequest({ period: 'thisYear', queries: [{ id: 'a', measures: ['lineRevenue'], dimensions: ['product'] }] }));
});

test('the new sale measures and the payment type dimension are in the catalog', () => {
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['revenueWithCovers', 'discountedSales', 'averageDiscount', 'surchargeCount', 'surcharge', 'discount'], dimensions: ['paymentType', 'place'] })));
  // the payment type is one per sale: it is not an expansion, so it mixes with any measure
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['revenue', 'salesCount'], dimensions: ['paymentType'] })));
  assert.deepEqual(refused(query({ measures: ['discountedSales'], dimensions: ['paymentChannel'] })), [{ field: 'queries.0.measures', issue: 'notSummableByDimension' }]);
});

test('document measures: only a place, a company and a date, never mixed with sales', () => {
  const measures = ['creditNotesAmount', 'creditNotesCount', 'deferredInvoicesAmount', 'deferredInvoicesCount'];
  for (const dimension of ['place', 'company', 'day', 'weekday', 'hour']) {
    assert.doesNotThrow(() => parseQueryRequest(query({ measures, dimensions: [dimension] })), dimension);
  }
  assert.doesNotThrow(() => parseQueryRequest(query({ measures, dimensions: ['place', 'day'] })));
  assert.doesNotThrow(() => parseQueryRequest(query({ measures })));
  for (const dimension of ['documentType', 'paymentType', 'timeSlot', 'operator', 'paymentChannel', 'product', 'category']) {
    assert.deepEqual(refused(query({ measures, dimensions: [dimension] })), [{ field: 'queries.0.dimensions', issue: 'notForDocuments' }], dimension);
  }
  assert.deepEqual(refused(query({ measures: ['creditNotesAmount', 'revenue'] })), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  assert.deepEqual(refused(query({ measures: ['creditNotesAmount', 'lineRevenue'] })), [{ field: 'queries.0.measures', issue: 'mixedLevels' }]);
  // a request may hold a query of each level
  assert.doesNotThrow(() => parseQueryRequest({ ...valid(), queries: [{ id: 'a', measures: ['revenue'] }, { id: 'b', measures: ['creditNotesCount'], dimensions: ['place'] }] }));
});

test('invoices: the type and the payment method, each document counted once, never across an expanded dimension', () => {
  const entries = ['invoicePaymentAmount', 'invoicePaymentCount'];
  for (const dimensions of [[], ['invoicePaymentMethod'], ['invoiceType'], ['place', 'invoicePaymentMethod'], ['invoiceType', 'invoicePaymentMethod'], ['company'], ['day'], ['weekday'], ['hour']]) {
    assert.doesNotThrow(() => parseQueryRequest(query({ measures: entries, dimensions })), dimensions.join());
  }
  for (const dimensions of [[], ['invoiceType'], ['place'], ['place', 'invoiceType'], ['company'], ['day'], ['weekday'], ['hour']]) {
    assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['invoiceCount'], dimensions })), dimensions.join());
  }
  // an invoice with several payments would be counted once per payment, by the dimension or by the measures
  const unsafe = [{ field: 'queries.0.measures', issue: 'notSummableByDimension' }];
  assert.deepEqual(refused(query({ measures: ['invoiceCount'], dimensions: ['invoicePaymentMethod'] })), unsafe);
  assert.deepEqual(refused(query({ measures: ['deferredInvoicesCount', 'invoicePaymentCount'] })), unsafe);
  assert.deepEqual(refused(query({ measures: ['invoiceCount', 'invoicePaymentAmount'], dimensions: ['invoicePaymentMethod'] })), unsafe);
  assert.deepEqual(refused(query({ measures: ['invoiceCount', 'invoicePaymentAmount'], dimensions: ['invoiceType', 'invoicePaymentMethod'] })), unsafe);
  // the count of each invoice once stays exact next to the per-entry measures when only the measures expand it
  for (const dimensions of [[], ['invoiceType'], ['place', 'invoiceType'], ['day']]) {
    assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['invoiceCount', 'invoicePaymentAmount', 'invoicePaymentCount'], dimensions })), dimensions.join());
  }
  // the dimensions of the invoices mean nothing for the other documents, nor for the sales
  assert.deepEqual(refused(query({ measures: ['creditNotesAmount'], dimensions: ['invoiceType'] })), [{ field: 'queries.0.dimensions', issue: 'wrongDocumentType' }]);
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['deferredInvoicesAmount'], dimensions: ['invoiceType'] })));
  for (const dimension of ['invoiceType', 'invoicePaymentMethod']) {
    assert.deepEqual(refused(query({ measures: ['revenue'], dimensions: [dimension] })), [{ field: 'queries.0.dimensions', issue: 'documentDimensionNeedsDocumentMeasures' }]);
    assert.deepEqual(refused(query({ measures: ['lineRevenue'], dimensions: [dimension] })), [{ field: 'queries.0.dimensions', issue: 'documentDimensionNeedsDocumentMeasures' }]);
  }
  // the invoice measures are documents: no sale dimension
  assert.deepEqual(refused(query({ measures: ['invoiceCount'], dimensions: ['orderChannel'] })), [{ field: 'queries.0.dimensions', issue: 'notForDocuments' }]);
});

test('the order channel and the POS terminal are one value per sale: they mix with any sale measure and dimension', () => {
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['revenue', 'salesCount', 'averageTicket'], dimensions: ['orderChannel', 'place'] })));
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['revenue', 'electronic'], dimensions: ['place', 'posTerminal'] })));
  assert.doesNotThrow(() => parseQueryRequest(query({ measures: ['paymentAmount'], dimensions: ['paymentChannel', 'documentType'] })));
});
