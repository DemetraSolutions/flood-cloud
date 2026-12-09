import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OTHERS } from '../../src/semantic/compile.ts';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { FOLLOW_UP_MAX_LIMIT, MATRIX_MAX_PLACES, TOP_PRODUCTS } from '../../src/views/constants.ts';
import { PRICE_TREND_VIEW, priceTrendOf } from '../../src/views/product-price-trend.ts';
import type { PriceTrendResult } from '../../src/views/product-price-trend.ts';
import { PRODUCTS_BY_PLACE_VIEW, placeColumns, productsByPlaceOf, shownProducts, topProductRows } from '../../src/views/products-places.ts';
import type { ProductsByPlaceResult } from '../../src/views/products-places.ts';
import type { FollowUp, OnePeriodView } from '../../src/views/registry-types.ts';
import { SHARE_MAX_CELLS } from '../../src/views/shares.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { isProductFilterValue, lineFilter, PRODUCT_CODE_MAX_LENGTH } from '../../src/semantic/compile.ts';
import { parseQueryRequest } from '../../src/semantic/query.schema.ts';

type Row = Record<string, unknown>;
const result = (rows: Row[], truncated = false): QueryResult => ({ rows, totals: {}, truncated });
const product = (id: string, lineRevenue: number, quantity: number, extra: Row = {}): Row => ({ product: id === OTHERS || id.startsWith('code:') ? id : `code:${id}`, productLabel: id.toUpperCase(), productName: `Name ${id}`, productCode: `C-${id}`, lineRevenue, quantity, customer: 'secret', ...extra });

const TOP = result([product('b', 50, 10), product('a', 100, 20), product('z', 0, 0), product(OTHERS, 999, 99), product('code:000-unallocated', 777, 0), { lineRevenue: 1 }]);

test('topProductRows: real products only (never the others row nor the unallocated amount), the one that sold the most first, at most twenty', () => {
  assert.deepEqual(topProductRows(TOP).map((row) => row['product']), ['code:a', 'code:b', 'code:z']);
  const many = result(Array.from({ length: TOP_PRODUCTS + 3 }, (_, index) => product(`p${String(index)}`, index, 1)));
  assert.equal(topProductRows(many).length, TOP_PRODUCTS);
  assert.equal(topProductRows(many)[0]?.['product'], `code:p${String(TOP_PRODUCTS + 2)}`);
});

const placeRow = (place: string, lineRevenue: number | undefined, quantity: number | undefined, extra: Row = {}): Row => ({ place, placeLabel: place.toUpperCase(), ...(lineRevenue === undefined ? {} : { lineRevenue }), ...(quantity === undefined ? {} : { quantity }), ...extra });
const TOTALS = result([placeRow('p2', 40, 8, { customer: 'secret' }), placeRow('p1', 110, 22), placeRow('p3', 0, 0), placeRow(OTHERS, 9, 9), { lineRevenue: 5 }, placeRow('p4', undefined, undefined)]);

test('placeColumns: the stores that sold something of the shown products, the largest first, at most fifty', () => {
  assert.deepEqual(placeColumns(TOTALS).kept.map((row) => row['place']), ['p1', 'p2']);
  assert.equal(placeColumns(TOTALS).truncated, false);
  // a store with a quantity and no revenue (or the other way round) did sell
  assert.deepEqual(placeColumns(result([placeRow('a', 0, 3), placeRow('b', 2, 0)])).kept.map((row) => row['place']), ['b', 'a']);
  // a store with a quantity and no revenue figure at all
  assert.deepEqual(placeColumns(result([placeRow('a', undefined, 3), placeRow('b', undefined, 2)])).kept.map((row) => row['place']), ['a', 'b']);
  const many = result(Array.from({ length: MATRIX_MAX_PLACES + 2 }, (_, index) => placeRow(`p${String(index)}`, index + 1, 1)));
  const wide = placeColumns(many);
  assert.equal(wide.kept.length, MATRIX_MAX_PLACES);
  assert.equal(wide.truncated, true);
  assert.equal(wide.kept[0]?.['place'], `p${String(MATRIX_MAX_PLACES + 1)}`);
});

test('shownProducts: the ids of the products of the first read, as the filter of the next reads takes them', () => {
  assert.deepEqual(shownProducts({ top: TOP }), ['code:a', 'code:b', 'code:z']);
});

test('productsByPlaceOf: the stores of the totals, the cells of the shown products only, the share of the product, null where nothing sold (no row, or 0 and 0); only the allowed keys are copied', () => {
  const cells = result([
    { ...product('a', 60, 12), place: 'p1', placeLabel: 'P1' },
    { ...product('a', 40, 8), place: 'p2', placeLabel: 'P2' },
    { ...product('b', 50, 10), place: 'p1', placeLabel: 'P1' },
    { ...product('z', 0, 0), place: 'p1' },
    { ...product('other', 500, 5), place: 'p2' },
    { ...product('a', 7, 7), place: 'p3' },
    { ...product(OTHERS, 5, 5), place: 'p1' },
    { ...product('a', 1, 1), place: OTHERS },
    { ...product('a', 1, 1) },
    { place: 'p1', lineRevenue: 1 },
  ]);
  const out = productsByPlaceOf(TOP, TOTALS, cells) as ProductsByPlaceResult;
  assert.deepEqual([out.measure, out.limit, out.truncatedPlaces], ['lineRevenue', 20, false]);
  assert.deepEqual(out.places, [
    { key: { place: 'p1', placeLabel: 'P1' }, revenue: 110, quantity: 22 },
    { key: { place: 'p2', placeLabel: 'P2' }, revenue: 40, quantity: 8 },
  ]);
  assert.deepEqual(out.products.map((row) => [row.key, row.revenue, row.quantity, row.cells]), [
    [{ product: 'code:a', productLabel: 'A', productName: 'Name a', productCode: 'C-a' }, 100, 20, [{ revenue: 60, quantity: 12, share: 0.6 }, { revenue: 40, quantity: 8, share: 0.4 }]],
    [{ product: 'code:b', productLabel: 'B', productName: 'Name b', productCode: 'C-b' }, 50, 10, [{ revenue: 50, quantity: 10, share: 1 }, null]],
    [{ product: 'code:z', productLabel: 'Z', productName: 'Name z', productCode: 'C-z' }, 0, 0, [null, null]],
  ]);
  assert.ok(!JSON.stringify(out).includes('secret'));
});

test('productsByPlaceOf: nothing to show without a product; a product with no revenue has no share; two rows of a cell add up; missing figures count 0; more stores than the limit say so', () => {
  assert.equal(productsByPlaceOf(result([]), result([]), result([])), null);
  assert.equal(productsByPlaceOf(result([product(OTHERS, 1, 1)]), result([]), result([])), null);
  // a product with no figures at all is a product of zeros (and is ranked last)
  const bare = productsByPlaceOf(result([{ product: 'code:m' }, { product: 'code:n' }, product('a', 5, 1)]), result([placeRow('p1', 1, 1)]), result([{ product: 'code:m', place: 'p1', lineRevenue: 1, quantity: 1 }])) as ProductsByPlaceResult;
  assert.deepEqual(bare.products.map((row) => [row.key['product'], row.revenue, row.quantity, row.cells[0]?.share]), [['code:a', 5, 1, undefined], ['code:m', 0, 0, null], ['code:n', 0, 0, undefined]]);
  const empty = productsByPlaceOf(result([product('a', 0, 0)]), result([placeRow('p1', 0.3, 0.3)]), result([{ product: 'code:a', place: 'p1' }, { product: 'code:a', place: 'p1', lineRevenue: 0.1, quantity: 0.2 }, { product: 'code:a', place: 'p1', lineRevenue: 0.2, quantity: 0.1 }])) as ProductsByPlaceResult;
  assert.deepEqual(empty.products[0]?.cells, [{ revenue: 0.3, quantity: 0.3, share: null }]);
  assert.deepEqual(empty.places[0], { key: { place: 'p1', placeLabel: 'P1' }, revenue: 0.3, quantity: 0.3 });
  const noFigures = productsByPlaceOf(result([product('a', 5, 1)]), result([{ place: 'p1', lineRevenue: 1 }]), result([])) as ProductsByPlaceResult;
  assert.deepEqual(noFigures.places, [{ key: { place: 'p1' }, revenue: 1, quantity: 0 }]);
  const noRevenue = productsByPlaceOf(result([product('a', 5, 1)]), result([{ place: 'p1', quantity: 2 }]), result([])) as ProductsByPlaceResult;
  assert.deepEqual(noRevenue.places, [{ key: { place: 'p1' }, revenue: 0, quantity: 2 }]);
  const wide = productsByPlaceOf(result([product('a', 5000, 100)]), result(Array.from({ length: MATRIX_MAX_PLACES + 2 }, (_, index) => placeRow(`p${String(index)}`, index + 1, 1))), result([])) as ProductsByPlaceResult;
  assert.equal(wide.places.length, MATRIX_MAX_PLACES);
  assert.equal(wide.truncatedPlaces, true);
  assert.equal(wide.products[0]?.cells.length, MATRIX_MAX_PLACES);
});

/** The queries of a dependent read, in the shape the executor reads them. */
const followQueries = (view: OnePeriodView, position: number, read: Record<string, QueryResult>, params: Record<string, string> = {}): readonly Record<string, unknown>[] => (view.followUps?.[position] as FollowUp).queries(read, params);

test('the view productsByPlace: one period, no reference, no tables, no parameter; the best products first, then two dependent reads narrowed to them and to the largest fifty stores', () => {
  assert.deepEqual([PRODUCTS_BY_PLACE_VIEW.id, PRODUCTS_BY_PLACE_VIEW.sides, PRODUCTS_BY_PLACE_VIEW.reference, PRODUCTS_BY_PLACE_VIEW.tables, PRODUCTS_BY_PLACE_VIEW.maxLines], ['productsByPlace', 'one', 'none', false, MATRIX_MAX_PLACES]);
  assert.deepEqual(PRODUCTS_BY_PLACE_VIEW.filters, { fixed: { freeProduct: 'exclude' }, allowed: [] });
  assert.deepEqual(PRODUCTS_BY_PLACE_VIEW.guides, ['categories.productsByPlace']);
  assert.deepEqual(PRODUCTS_BY_PLACE_VIEW.params.jsonSchema['properties'], {});
  assert.deepEqual(PRODUCTS_BY_PLACE_VIEW.queries({}, false), [{ id: 'top', measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: 21, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  const [totals, cells] = PRODUCTS_BY_PLACE_VIEW.followUps as readonly FollowUp[];
  const read = { top: TOP, placeTotals: TOTALS };
  assert.deepEqual(followQueries(PRODUCTS_BY_PLACE_VIEW, 0, read), [{ id: 'placeTotals', measures: ['lineRevenue', 'quantity'], dimensions: ['place'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  assert.deepEqual(followQueries(PRODUCTS_BY_PLACE_VIEW, 1, read), [{ id: 'cells', measures: ['lineRevenue', 'quantity'], dimensions: ['product', 'place'], limit: 1000, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  assert.deepEqual([totals?.products?.(read, {}), cells?.products?.(read, {}), totals?.places, cells?.places?.(read, {})], [['code:a', 'code:b', 'code:z'], ['code:a', 'code:b', 'code:z'], undefined, ['p1', 'p2']]);
  const derived = PRODUCTS_BY_PLACE_VIEW.derive({ ...read, cells: result([{ ...product('a', 100, 20), place: 'p1' }]) }, {}, { period: { from: '2026-11-01', to: '2026-11-30' } }) as ProductsByPlaceResult;
  assert.equal(derived.products.length, 3);
  assert.doesNotThrow(() => parseViewRequest({ view: 'productsByPlace', period: 'today' }));
  for (const extra of [{ reference: 'previous' }, { tables: true }, { params: { x: 'y' } }]) {
    assert.throws(() => parseViewRequest({ view: 'productsByPlace', period: 'today', ...extra }));
  }
});

test('the lines are narrowed to the products by id, or by code for the lines that have no id (an empty code includes the lines with none)', () => {
  const id = 'e1'.repeat(12);
  assert.deepEqual(lineFilter({ products: [id, 'code:PIZ'] }), { $and: [{ $or: [{ '_lines.pid': { $in: [id] } }, { '_lines.pid': null, '_lines.code': { $in: ['PIZ'] } }] }] });
  assert.deepEqual(lineFilter({ products: ['code:', id] }), { $and: [{ $or: [{ '_lines.pid': { $in: [id] } }, { '_lines.pid': null, '_lines.code': { $in: ['', null] } }] }] });
  // with the other filters, and the filter of the tobaccos (an `$or` of its own) stays
  assert.deepEqual(Object.keys(lineFilter({ products: [id], tgm: true, freeProduct: 'exclude' }, ['f'])).sort(), ['$and', '$or', '_lines.free']);
});

test('the product filter is the server\'s only: a client cannot send it, and its values are an id or the code of a free product', () => {
  assert.throws(() => parseQueryRequest({ period: 'today', filters: { products: ['e1'.repeat(12)] }, queries: [{ id: 'q', measures: ['lineRevenue'] }] }), (error: unknown) => error instanceof HttpError && (error.details as ErrorDetail[]).some((detail) => detail.field === 'filters.products' && detail.issue === 'unknown'));
  for (const good of ['e1'.repeat(12), 'code:PIZ', 'code:', `code:${'x'.repeat(PRODUCT_CODE_MAX_LENGTH)}`, 'code:with space\nand newline']) {
    assert.equal(isProductFilterValue(good), true, good);
  }
  for (const bad of ['E1'.repeat(12), 'e1'.repeat(11), 'e1'.repeat(13), 'PIZ', `code:${'x'.repeat(PRODUCT_CODE_MAX_LENGTH + 1)}`, 'code:a\u0000b', 'e1'.repeat(12).replace('e', 'g'), 5, null, { $ne: 1 }, ['e1'.repeat(12)]]) {
    assert.equal(isProductFilterValue(bad), false, String(bad));
  }
});

const SERIES = result([
  { ...product('a', 20, 4), day: '2026-11-01' },
  { ...product('a', 36, 6), day: '2026-11-03' },
  { ...product('a', 4, 0), day: '2026-11-02' },
  { ...product('b', 10, 5), day: '2026-11-01' },
  { ...product('b', 0, 0), day: '2026-11-03' },
  { ...product('other', 99, 9), day: '2026-11-05' },
  { ...product(OTHERS, 99, 9), day: '2026-11-06' },
  { ...product('a', 99, 9), day: OTHERS },
  { ...product('a', 99, 9) },
  { ...product('a', 99, 9), day: '2026-11-7' },
]);

test('priceTrendOf: the price of each period is its revenue over its quantity, none where the quantity is 0; first, last and change; only the periods and products of the view', () => {
  const out = priceTrendOf(TOP, SERIES, 'day') as PriceTrendResult;
  assert.deepEqual([out.limit, out.grain, out.times, out.cut], [20, 'day', ['2026-11-01', '2026-11-02', '2026-11-03'], false]);
  assert.deepEqual(out.lines.map((line) => line.key['product']), ['code:a', 'code:b', 'code:z']);
  const [a, b, z] = out.lines;
  assert.deepEqual([a?.revenue, a?.quantity, a?.averagePrice, a?.prices, a?.quantities, a?.first, a?.last, a?.change], [100, 20, 5, [5, null, 6], [4, 0, 6], 5, 6, 0.2]);
  // one price only: no change
  assert.deepEqual([b?.averagePrice, b?.prices, b?.quantities, b?.first, b?.last, b?.change], [5, [2, null, null], [5, 0, 0], 2, 2, null]);
  // sold nothing: no price at all
  assert.deepEqual([z?.averagePrice, z?.prices, z?.first, z?.last, z?.change], [null, [null, null, null], null, null, null]);
  assert.ok(!JSON.stringify(out).includes('secret'));
});

test('priceTrendOf: nothing to show without a product; rows of the same period add up; a first price of 0 has no change', () => {
  assert.equal(priceTrendOf(result([]), result([]), 'day'), null);
  const single = priceTrendOf(result([product('a', 10, 2)]), result([{ product: 'code:a', month: '2026-11', lineRevenue: 1, quantity: 1 }, { product: 'code:a', month: '2026-11', lineRevenue: 2 }, { product: 'code:a', month: '2026-12', quantity: 2 }, { product: 'code:a', month: '2027-01', lineRevenue: 3, quantity: 1 }], true), 'month') as PriceTrendResult;
  assert.deepEqual(single.times, ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual(single.lines[0]?.prices, [3, 0, 3]);
  assert.equal(single.lines[0]?.change, 0);
  assert.equal(single.cut, false);
  const zero = priceTrendOf(result([product('a', 10, 2)]), result([{ product: 'code:a', week: '2026-11-02', lineRevenue: 0, quantity: 1 }, { product: 'code:a', week: '2026-11-09', lineRevenue: 5, quantity: 1 }]), 'week') as PriceTrendResult;
  assert.deepEqual([zero.lines[0]?.first, zero.lines[0]?.last, zero.lines[0]?.change], [0, 5, null]);
  const bare = priceTrendOf(result([{ product: 'code:m' }]), result([]), 'day') as PriceTrendResult;
  assert.deepEqual([bare.lines[0]?.revenue, bare.lines[0]?.quantity, bare.lines[0]?.averagePrice], [0, 0, null]);
  const none = priceTrendOf(result([product('a', 10, 2)]), result([]), 'day') as PriceTrendResult;
  assert.deepEqual([none.times, none.lines[0]?.prices, none.cut], [[], [], false]);
});

test('priceTrendOf: a series of more cells than the limit keeps the products that sold the most and says it is cut', () => {
  // 10001 distinct days (years 1000 to 4000, three days each, one more): the four products would need 40004 cells
  const times = Array.from({ length: 10_001 }, (_, index) => `${String(1000 + Math.floor(index / 4)).padStart(4, '0')}-01-0${String((index % 4) + 1)}`);
  const wide = priceTrendOf(
    result([product('a', 100, 10), product('b', 50, 10), product('c', 40, 10), product('d', 30, 10)]),
    result(times.map((day) => ({ product: 'code:a', day, lineRevenue: 1, quantity: 1 }))),
    'day',
  ) as PriceTrendResult;
  assert.equal(wide.times.length, times.length);
  assert.deepEqual(wide.lines.map((line) => line.key['product']), ['code:a']);
  assert.ok(wide.times.length * wide.lines.length <= SHARE_MAX_CELLS);
  assert.equal(wide.cut, true);
});

test('the view productPriceTrend: one period, no reference, no tables, the grain from the closed list, two limited reads', () => {
  assert.deepEqual([PRICE_TREND_VIEW.id, PRICE_TREND_VIEW.sides, PRICE_TREND_VIEW.reference, PRICE_TREND_VIEW.tables, PRICE_TREND_VIEW.maxLines, PRICE_TREND_VIEW.maxCells], ['productPriceTrend', 'one', 'none', false, 1000, SHARE_MAX_CELLS]);
  assert.deepEqual(PRICE_TREND_VIEW.filters, { fixed: { freeProduct: 'exclude' }, allowed: [] });
  assert.deepEqual(PRICE_TREND_VIEW.guides, ['categories.priceTrend']);
  const issues: ErrorDetail[] = [];
  assert.deepEqual(PRICE_TREND_VIEW.params.parse(undefined, issues), { grain: 'day' });
  assert.deepEqual(PRICE_TREND_VIEW.params.parse({ grain: 'week' }, issues), { grain: 'week' });
  assert.deepEqual(issues, []);
  PRICE_TREND_VIEW.params.parse({ grain: 'year' }, issues);
  PRICE_TREND_VIEW.params.parse({ day: 'x' }, issues);
  assert.equal(issues.length, 2);
  assert.deepEqual(PRICE_TREND_VIEW.queries({ grain: 'day' }, false), [{ id: 'top', measures: ['lineRevenue', 'quantity'], dimensions: ['product'], limit: 21, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
  const [follow] = PRICE_TREND_VIEW.followUps as readonly FollowUp[];
  assert.equal(PRICE_TREND_VIEW.followUps?.length, 1);
  assert.deepEqual(follow?.products?.({ top: TOP }, { grain: 'day' }), ['code:a', 'code:b', 'code:z']);
  assert.equal(follow?.places, undefined);
  for (const grain of ['day', 'week', 'month']) {
    // twenty products by the points of a period of 366 days fit the limit: nothing is cut
    assert.deepEqual(followQueries(PRICE_TREND_VIEW, 0, { top: TOP }, { grain }), [{ id: 'series', measures: ['lineRevenue', 'quantity'], dimensions: [grain, 'product'], limit: FOLLOW_UP_MAX_LIMIT, sort: { measure: 'lineRevenue', direction: 'desc' } }]);
    assert.ok(FOLLOW_UP_MAX_LIMIT >= TOP_PRODUCTS * 367);
    assert.doesNotThrow(() => parseViewRequest({ view: 'productPriceTrend', period: 'today', params: { grain } }));
  }
  const derived = PRICE_TREND_VIEW.derive({ top: TOP, series: SERIES }, { grain: 'day' }, { period: { from: '2026-11-01', to: '2026-11-30' } }) as PriceTrendResult;
  assert.equal(derived.times.length, 3);
  for (const extra of [{ reference: 'previous' }, { tables: true }]) {
    assert.throws(() => parseViewRequest({ view: 'productPriceTrend', period: 'today', ...extra }));
  }
});
