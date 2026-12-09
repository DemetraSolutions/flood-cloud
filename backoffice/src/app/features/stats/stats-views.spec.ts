import {
  categoryAttachResult,
  dailyExtras,
  paceTotals,
  placePoint,
  placesProfileResult,
  productPriceLine,
  productPairsResult,
  productPriceTrendResult,
  productsByPlaceResult,
  stoppedProductsResult,
  todayPaceResult,
  weekdayProfile,
  yearSeasonalityResult,
  compareResult,
  compareRow,
  statsAnswer,
  statsResult,
  viewAnswer,
  viewCompareAnswer,
} from '../../../testing/stats';
import { StatsQuery } from './stats.types';
import {
  anomaliesOf,
  isPlacesProfile,
  isCategoryAttach,
  isProductPairs,
  isProductPriceTrend,
  isProductsByPlace,
  isStoppedProducts,
  isTodayPace,
  isViewResponse,
  isYearSeasonality,
  viewAnswerOf,
  viewRequestOf,
  weekdayProfileOf,
} from './stats-views';

describe('viewRequestOf', () => {
  const body = {
    period: 'thisMonth',
    fromTime: '08:00',
    places: ['p1'],
    // what the page adds to count: the server fixes the filters of its views
    filters: { freeProduct: 'exclude' },
  } as const;

  it('sends the view, its parameters and the perimeter of the page, never its filters', () => {
    expect(viewRequestOf({ view: 'abc', params: { measure: 'margin' } }, body, null)).toEqual({
      view: 'abc',
      params: { measure: 'margin' },
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
    });
    expect(viewRequestOf({ view: 'margins' }, body, null)).toEqual({
      view: 'margins',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
    });
  });

  it('asks the growth only against a reference, which goes in the body', () => {
    expect(viewRequestOf({ view: 'growth' }, body, null)).toBeNull();
    expect(viewRequestOf({ view: 'growth' }, body, 'previousYear')).toEqual({
      view: 'growth',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
      reference: 'previousYear',
    });
  });

  it('sends the reference of any view when the page compares', () => {
    expect(viewRequestOf({ view: 'gamesBalance' }, body, 'previous')).toEqual({
      view: 'gamesBalance',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
      reference: 'previous',
    });
  });

  it('asks for the tables of the page when the view carries them', () => {
    expect(viewRequestOf({ view: 'placeHours', tables: true }, body, 'previous')).toEqual({
      view: 'placeHours',
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
      reference: 'previous',
      tables: true,
    });
  });

  it('sends the grain only to a view that takes it, next to its parameters', () => {
    const server = { view: 'shareSeries', params: { mix: 'payments' }, grain: true } as const;
    expect(viewRequestOf(server, body, null, 'week')).toEqual({
      view: 'shareSeries',
      params: { mix: 'payments', grain: 'week' },
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
    });
    expect(viewRequestOf(server, body, null)).toEqual(
      expect.objectContaining({ params: { mix: 'payments', grain: 'day' } }),
    );
    expect(viewRequestOf({ view: 'salesByDay' }, body, null, 'week')).not.toHaveProperty('params');
  });
});

describe('viewAnswerOf', () => {
  const query: StatsQuery = { id: 'q', measures: ['revenue'], dimensions: ['product'] };

  it('reads a view of one period as the plain answer of its only side', () => {
    const response = viewAnswer('abc', { lines: [] });
    expect(isViewResponse(response)).toBe(true);
    expect(viewAnswerOf(response)).toEqual({
      meta: response.meta,
      comparison: null,
      results: {},
      model: { lines: [] },
      referenceModel: null,
    });
  });

  it('reads the tables of a view of one period as its plain results', () => {
    const tables = { q: statsResult([{ product: 'a', revenue: 3 }], { revenue: 3 }) };
    const answer = viewAnswerOf(viewAnswer('salesByDay', { days: [] }, {}, tables), [query]);
    expect(answer.results).toEqual(tables);
    expect(answer.comparison).toBeNull();
  });

  it('reads a view of two sides as side B and the comparison of the two, with no queries', () => {
    const response = viewCompareAnswer('growth', null);
    const answer = viewAnswerOf(response);
    const meta = response.meta as { a: unknown; b: unknown };
    expect(answer.meta).toBe(meta.b);
    expect(answer.comparison).toEqual({ a: meta.a, b: meta.b, queries: {} });
    expect(answer.results).toEqual({});
    expect(answer.model).toBeNull();
    expect(answer.referenceModel).toBeNull();
  });

  it('reads the tables of a comparison through the comparison of the page, and the model of A', () => {
    const tables = {
      q: compareResult([compareRow({ product: 'a' }, { revenue: [2, 3] })], { revenue: [2, 3] }),
    };
    const response = viewCompareAnswer('placeHours', { b: 1 }, tables, { a: 1 });
    const answer = viewAnswerOf(response, [query]);
    expect(answer.results['q']?.totals).toEqual({ revenue: 3 });
    expect(Object.keys(answer.comparison?.queries ?? {})).toEqual(['q']);
    expect(answer.model).toEqual({ b: 1 });
    expect(answer.referenceModel).toEqual({ a: 1 });
  });

  it('does not take a plain answer for a view', () => {
    expect(isViewResponse(statsAnswer({}))).toBe(false);
  });
});

describe('viewRequestOf for the day in progress', () => {
  it('sends the view and the stores only: the server reads the accounting day of each store', () => {
    const body = {
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1', 'p2'],
      filters: { freeProduct: 'exclude' },
    } as const;
    expect(viewRequestOf({ view: 'todayPace' }, body, 'previous')).toEqual({
      view: 'todayPace',
      places: ['p1', 'p2'],
    });
    expect(viewRequestOf({ view: 'todayPace', tables: true }, { period: 'today' }, null)).toEqual({
      view: 'todayPace',
    });
  });
});

describe('isTodayPace', () => {
  it('accepts the result with and without a reference, a cut, ratios and hours', () => {
    expect(isTodayPace(todayPaceResult())).toBe(true);
    expect(
      isTodayPace(
        todayPaceResult({
          reference: null,
          cut: null,
          daysCounted: 0,
          referenceDays: [],
          hours: [],
          today: paceTotals({ averageTicket: null, averagePerCover: null }),
        }),
      ),
    ).toBe(true);
    expect(
      isTodayPace(todayPaceResult({ hours: [{ hour: 3, today: paceTotals(), reference: null }] })),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = todayPaceResult();
    const without = (key: string) =>
      Object.fromEntries(Object.entries(good).filter(([one]) => one !== key));
    for (const bad of [
      null,
      'text',
      [],
      {},
      without('today'),
      { ...good, today: null },
      { ...good, today: { ...good.today, revenue: '1' } },
      { ...good, today: { ...good.today, revenue: Number.NaN } },
      { ...good, today: { ...good.today, averageTicket: '1' } },
      { ...good, today: { ...good.today, averagePerCover: undefined } },
      { ...good, reference: 3 },
      { ...good, reference: { ...good.today, covers: null } },
      without('projection'),
      { ...good, referenceDays: 'x' },
      { ...good, referenceDays: [1] },
      { ...good, daysCounted: 1.5 },
      { ...good, daysCounted: '4' },
      { ...good, cut: 3 },
      { ...good, hours: {} },
      { ...good, hours: [null] },
      { ...good, hours: [{ hour: 1.5, today: good.today, reference: null }] },
      { ...good, hours: [{ hour: 1, today: 3, reference: null }] },
      { ...good, hours: [{ hour: 1, today: good.today, reference: 3 }] },
      { ...good, hours: [{ hour: 1, today: good.today }] },
    ]) {
      expect(isTodayPace(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('viewRequestOf for the seasonality and the stores', () => {
  it('sends the seasonality with the stores only: the server fixes the twelve months', () => {
    const body = {
      period: 'thisMonth',
      fromTime: '08:00',
      places: ['p1'],
      filters: { freeProduct: 'exclude' },
    } as const;
    expect(viewRequestOf({ view: 'yearSeasonality' }, body, 'previous')).toEqual({
      view: 'yearSeasonality',
      places: ['p1'],
    });
    expect(viewRequestOf({ view: 'yearSeasonality' }, { period: 'today' }, null)).toEqual({
      view: 'yearSeasonality',
    });
  });

  it('sends the profile of the stores with the perimeter, the reference and the tables, and no parameters', () => {
    expect(
      viewRequestOf(
        { view: 'placesProfile', tables: true },
        { period: 'thisMonth', places: ['p1'] },
        'previousYear',
        'week',
      ),
    ).toEqual({
      view: 'placesProfile',
      period: 'thisMonth',
      places: ['p1'],
      reference: 'previousYear',
      tables: true,
    });
  });
});

describe('weekdayProfileOf', () => {
  it('reads the seven weekdays of the result, Monday first', () => {
    expect(weekdayProfileOf(dailyExtras())).toHaveLength(7);
    expect(weekdayProfileOf({ weekdays: weekdayProfile() })![1]).toMatchObject({
      weekday: 2,
      days: 0,
      revenue: null,
    });
  });

  it('is null for an older answer or whatever is not that shape', () => {
    const good = weekdayProfile();
    for (const bad of [
      null,
      'text',
      {},
      { weekdays: 'x' },
      { weekdays: good.slice(0, 6) },
      { weekdays: [...good.slice(0, 6), null] },
      { weekdays: [...good.slice(0, 6), { ...good[6], weekday: 1.5 }] },
      { weekdays: [...good.slice(0, 6), { ...good[6], days: '4' }] },
      { weekdays: [...good.slice(0, 6), { ...good[6], revenue: '1' }] },
      { weekdays: [...good.slice(0, 6), { ...good[6], salesCount: undefined }] },
      { weekdays: [...good.slice(0, 6), { ...good[6], averageTicket: Number.NaN }] },
    ]) {
      expect(weekdayProfileOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('anomaliesOf', () => {
  it('reads the anomalous days with the threshold and the fewest days', () => {
    expect(anomaliesOf(dailyExtras())).toMatchObject({ threshold: 0.3, minDays: 4 });
    expect(anomaliesOf(dailyExtras())!.anomalies).toHaveLength(2);
    expect(anomaliesOf(dailyExtras({ anomalies: [] }))!.anomalies).toEqual([]);
  });

  it('is null for an older answer or whatever is not that shape', () => {
    const good = dailyExtras();
    const day = good.anomalies[0]!;
    for (const bad of [
      null,
      [],
      {},
      { ...good, anomalyThreshold: undefined },
      { ...good, anomalyMinDays: '4' },
      { ...good, anomalies: 'x' },
      { ...good, anomalies: [null] },
      { ...good, anomalies: [{ ...day, day: 7 }] },
      { ...good, anomalies: [{ ...day, weekday: 1.5 }] },
      { ...good, anomalies: [{ ...day, value: '1' }] },
      { ...good, anomalies: [{ ...day, expected: null }] },
      { ...good, anomalies: [{ ...day, deviation: Number.NaN }] },
    ]) {
      expect(anomaliesOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('isPlacesProfile', () => {
  it('accepts the result with stores and without, with ratios that cannot be told', () => {
    expect(isPlacesProfile(placesProfileResult())).toBe(true);
    expect(isPlacesProfile(placesProfileResult({ points: [] }))).toBe(true);
    expect(
      isPlacesProfile(
        placesProfileResult({
          points: [placePoint({ averageTicket: null, itemsPerSale: null })],
          medians: { salesCount: null, averageTicket: null, itemsPerSale: null },
          totals: {
            salesCount: 0,
            revenue: 0,
            averageTicket: null,
            quantity: 0,
            itemsPerSale: null,
          },
        }),
      ),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = placesProfileResult();
    const without = (key: string) =>
      Object.fromEntries(Object.entries(good).filter(([one]) => one !== key));
    for (const bad of [
      null,
      'text',
      [],
      {},
      without('points'),
      without('medians'),
      without('totals'),
      without('truncated'),
      { ...good, points: 'x' },
      { ...good, points: [null] },
      { ...good, points: [{ ...good.points[0], key: 'x' }] },
      { ...good, points: [{ ...good.points[0], salesCount: '1' }] },
      { ...good, points: [{ ...good.points[0], revenue: Number.NaN }] },
      { ...good, points: [{ ...good.points[0], averageTicket: '1' }] },
      { ...good, points: [{ ...good.points[0], quantity: null }] },
      { ...good, points: [{ ...good.points[0], itemsPerSale: undefined }] },
      { ...good, medians: { ...good.medians, salesCount: '1' } },
      { ...good, medians: { ...good.medians, averageTicket: undefined } },
      { ...good, medians: { ...good.medians, itemsPerSale: '1' } },
      { ...good, totals: { ...good.totals, salesCount: null } },
      { ...good, totals: { ...good.totals, revenue: '1' } },
      { ...good, totals: { ...good.totals, averageTicket: '1' } },
      { ...good, totals: { ...good.totals, quantity: null } },
      { ...good, totals: { ...good.totals, itemsPerSale: undefined } },
      { ...good, truncated: 'no' },
    ]) {
      expect(isPlacesProfile(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('isYearSeasonality', () => {
  it('accepts the twelve months with and without a year before, a change and a cut', () => {
    expect(isYearSeasonality(yearSeasonalityResult())).toBe(true);
    expect(
      isYearSeasonality(
        yearSeasonalityResult({
          cut: null,
          totals: { value: 0, previous: null, change: null },
        }),
      ),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = yearSeasonalityResult();
    const month = good.months[1]!;
    const without = (key: string) =>
      Object.fromEntries(Object.entries(good).filter(([one]) => one !== key));
    for (const bad of [
      null,
      'text',
      [],
      {},
      without('months'),
      without('totals'),
      without('cut'),
      { ...good, months: 'x' },
      { ...good, months: [null] },
      { ...good, months: [{ ...month, month: 3 }] },
      { ...good, months: [{ ...month, value: '1' }] },
      { ...good, months: [{ ...month, previous: '1' }] },
      { ...good, months: [{ ...month, change: undefined }] },
      { ...good, months: [{ ...month, partial: 'no' }] },
      { ...good, totals: null },
      { ...good, totals: { ...good.totals, value: null } },
      { ...good, totals: { ...good.totals, previous: '1' } },
      { ...good, totals: { ...good.totals, change: undefined } },
      { ...good, cut: 3 },
    ]) {
      expect(isYearSeasonality(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('viewRequestOf for the products', () => {
  const body = {
    period: 'thisMonth',
    places: ['p1', 'p2'],
    filters: { freeProduct: 'exclude' },
  } as const;

  it('asks the products by store with the perimeter of the page alone', () => {
    expect(viewRequestOf({ view: 'productsByPlace' }, body, null)).toEqual({
      view: 'productsByPlace',
      period: 'thisMonth',
      places: ['p1', 'p2'],
    });
  });

  it('asks the price over time by the granularity of the page', () => {
    expect(viewRequestOf({ view: 'productPriceTrend', grain: true }, body, null, 'week')).toEqual({
      view: 'productPriceTrend',
      params: { grain: 'week' },
      period: 'thisMonth',
      places: ['p1', 'p2'],
    });
  });
});

describe('isProductsByPlace', () => {
  it('accepts the result with products, cells that did not sell and a share that cannot be told', () => {
    expect(isProductsByPlace(productsByPlaceResult())).toBe(true);
    expect(isProductsByPlace(productsByPlaceResult({ products: [], places: [] }))).toBe(true);
    const good = productsByPlaceResult();
    expect(
      isProductsByPlace(
        productsByPlaceResult({
          products: [
            { ...good.products[0]!, cells: [{ revenue: 0, quantity: 0, share: null }, null] },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = productsByPlaceResult();
    const line = good.products[0]!;
    const without = (key: string) =>
      Object.fromEntries(Object.entries(good).filter(([one]) => one !== key));
    for (const bad of [
      null,
      'text',
      [],
      without('limit'),
      without('places'),
      without('products'),
      without('truncatedPlaces'),
      { ...good, limit: '20' },
      { ...good, truncatedPlaces: 'no' },
      { ...good, places: 'x' },
      { ...good, places: [null] },
      { ...good, places: [{ ...good.places[0], key: 'x' }] },
      { ...good, places: [{ ...good.places[0], revenue: '1' }, good.places[1]] },
      { ...good, places: [{ ...good.places[0], quantity: null }, good.places[1]] },
      { ...good, products: 'x' },
      { ...good, products: [null] },
      { ...good, products: [{ ...line, key: 'x' }] },
      { ...good, products: [{ ...line, revenue: Number.NaN }] },
      { ...good, products: [{ ...line, quantity: '1' }] },
      { ...good, products: [{ ...line, cells: 'x' }] },
      // One cell per store.
      { ...good, products: [{ ...line, cells: [line.cells[0]] }] },
      { ...good, products: [{ ...line, cells: [line.cells[0], undefined] }] },
      { ...good, products: [{ ...line, cells: [line.cells[0], 'x'] }] },
      { ...good, products: [{ ...line, cells: [{ revenue: 1, quantity: 1, share: 1 }, 5] }] },
      { ...good, products: [{ ...line, cells: [{ ...line.cells[0], revenue: '1' }, null] }] },
      { ...good, products: [{ ...line, cells: [{ ...line.cells[0], quantity: null }, null] }] },
      { ...good, products: [{ ...line, cells: [{ ...line.cells[0], share: '1' }, null] }] },
    ]) {
      expect(isProductsByPlace(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('isProductPriceTrend', () => {
  it('accepts the result with products, periods without sales and a change that cannot be told', () => {
    expect(isProductPriceTrend(productPriceTrendResult())).toBe(true);
    expect(isProductPriceTrend(productPriceTrendResult({ lines: [], times: [] }))).toBe(true);
    for (const grain of ['week', 'month'] as const) {
      expect(isProductPriceTrend(productPriceTrendResult({ grain }))).toBe(true);
    }
    expect(
      isProductPriceTrend(
        productPriceTrendResult({
          lines: [productPriceLine({ averagePrice: null, first: null, last: null, change: null })],
        }),
      ),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = productPriceTrendResult();
    const line = good.lines[0]!;
    const without = (key: string) =>
      Object.fromEntries(Object.entries(good).filter(([one]) => one !== key));
    const withLine = (values: object) => ({ ...good, lines: [{ ...line, ...values }] });
    for (const bad of [
      null,
      'text',
      [],
      without('limit'),
      without('times'),
      without('lines'),
      without('cut'),
      { ...good, limit: '20' },
      { ...good, cut: 'no' },
      { ...good, grain: 'year' },
      { ...good, times: 'x' },
      { ...good, times: [1, 2] },
      { ...good, lines: 'x' },
      { ...good, lines: [null] },
      withLine({ key: 'x' }),
      withLine({ revenue: '1' }),
      withLine({ quantity: null }),
      withLine({ averagePrice: '1' }),
      withLine({ first: '1' }),
      withLine({ last: '1' }),
      withLine({ change: '1' }),
      // A change is the one of two prices.
      withLine({ first: null }),
      withLine({ last: null }),
      withLine({ prices: 'x' }),
      withLine({ prices: [1] }),
      withLine({ prices: [1, 'x'] }),
      withLine({ quantities: 'x' }),
      withLine({ quantities: [1] }),
      withLine({ quantities: [1, null] }),
    ]) {
      expect(isProductPriceTrend(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('viewRequestOf for the baskets', () => {
  it('sends the view with the perimeter of the page, whatever the filter on the category', () => {
    const body = { period: 'thisMonth', places: ['p1'], filters: { categories: ['c1'] } } as const;
    for (const view of ['stoppedProducts', 'categoryAttach', 'productPairs'] as const) {
      expect(viewRequestOf({ view }, body, null)).toEqual({
        view,
        period: 'thisMonth',
        places: ['p1'],
      });
    }
  });
});

/** Every way to break a result: each of these is not the shape of the view. */
function rejects(guard: (result: unknown) => boolean, bads: readonly unknown[]): void {
  for (const bad of bads) {
    expect(guard(bad), JSON.stringify(bad)).toBe(false);
  }
}

describe('isStoppedProducts', () => {
  it('accepts the result with products, a last day or none, and no products', () => {
    expect(isStoppedProducts(stoppedProductsResult())).toBe(true);
    expect(isStoppedProducts(stoppedProductsResult({ products: [], truncated: true }))).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = stoppedProductsResult();
    const line = good.products[0]!;
    rejects(isStoppedProducts, [
      null,
      'text',
      [],
      { ...good, previousDays: 'x' },
      { ...good, previousDays: { from: '2026-10-01' } },
      { ...good, previousDays: { from: 1, to: '2026-10-30' } },
      { ...good, products: 'x' },
      { ...good, products: [null] },
      { ...good, products: [{ ...line, key: 'x' }] },
      { ...good, products: [{ ...line, previousRevenue: '1' }] },
      { ...good, products: [{ ...line, previousQuantity: Number.NaN }] },
      { ...good, products: [{ ...line, previousSales: null }] },
      { ...good, products: [{ ...line, lastSoldDay: 5 }] },
      { ...good, totals: 'x' },
      { ...good, totals: { products: '2', previousRevenue: 70 } },
      { ...good, totals: { products: 2, previousRevenue: null } },
      { ...good, soldProducts: '5' },
      { ...good, truncated: 'no' },
    ]);
  });
});

describe('isCategoryAttach', () => {
  it('accepts the result with a matrix, pairs with or without a lift, and no categories', () => {
    expect(isCategoryAttach(categoryAttachResult())).toBe(true);
    expect(
      isCategoryAttach(
        categoryAttachResult({ categories: [], cells: [], pairs: [], truncated: true }),
      ),
    ).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = categoryAttachResult();
    const category = good.categories[0]!;
    const pair = good.pairs[0]!;
    rejects(isCategoryAttach, [
      null,
      'text',
      [],
      { ...good, categories: 'x' },
      { ...good, sales: '100' },
      { ...good, minTogether: null },
      { ...good, truncated: 'no' },
      { ...good, categories: [null, ...good.categories.slice(1)] },
      { ...good, categories: [{ ...category, key: 'x' }, ...good.categories.slice(1)] },
      { ...good, categories: [{ ...category, sales: '6' }, ...good.categories.slice(1)] },
      { ...good, categories: [{ ...category, share: null }, ...good.categories.slice(1)] },
      { ...good, cells: 'x' },
      { ...good, cells: good.cells.slice(1) },
      { ...good, cells: ['x', ...good.cells.slice(1)] },
      { ...good, cells: [good.cells[0]!.slice(1), ...good.cells.slice(1)] },
      { ...good, cells: [[null, '0.5', 0], ...good.cells.slice(1)] },
      { ...good, pairs: 'x' },
      { ...good, pairs: [null] },
      { ...good, pairs: [{ ...pair, a: 3 }] },
      { ...good, pairs: [{ ...pair, a: -1 }] },
      { ...good, pairs: [{ ...pair, a: 0.5 }] },
      { ...good, pairs: [{ ...pair, a: '0' }] },
      { ...good, pairs: [{ ...pair, b: 3 }] },
      { ...good, pairs: [{ ...pair, together: '1' }] },
      { ...good, pairs: [{ ...pair, attach: null }] },
      { ...good, pairs: [{ ...pair, lift: '1' }] },
    ]);
  });
});

describe('isProductPairs', () => {
  it('accepts the result with pairs, products with no code or no name, and no pairs', () => {
    expect(isProductPairs(productPairsResult())).toBe(true);
    expect(isProductPairs(productPairsResult({ pairs: [], truncated: true }))).toBe(true);
  });

  it('rejects whatever is not that shape', () => {
    const good = productPairsResult();
    const pair = good.pairs[0]!;
    rejects(isProductPairs, [
      null,
      'text',
      [],
      { ...good, sales: '200' },
      { ...good, consideredProducts: null },
      { ...good, minTogether: '5' },
      { ...good, truncated: 'no' },
      { ...good, pairs: 'x' },
      { ...good, pairs: [null] },
      { ...good, pairs: [{ ...pair, a: 'x' }] },
      { ...good, pairs: [{ ...pair, a: { ...pair.a, product: 1 } }] },
      { ...good, pairs: [{ ...pair, a: { ...pair.a, productCode: 1 } }] },
      { ...good, pairs: [{ ...pair, a: { ...pair.a, productName: 1 } }] },
      { ...good, pairs: [{ ...pair, a: { ...pair.a, sales: '80' } }] },
      { ...good, pairs: [{ ...pair, b: null }] },
      { ...good, pairs: [{ ...pair, together: '30' }] },
      { ...good, pairs: [{ ...pair, support: null }] },
      { ...good, pairs: [{ ...pair, confidenceAB: '1' }] },
      { ...good, pairs: [{ ...pair, confidenceBA: Number.NaN }] },
      { ...good, pairs: [{ ...pair, lift: null }] },
    ]);
  });
});
