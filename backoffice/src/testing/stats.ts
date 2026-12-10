import { TestRequest } from '@angular/common/http/testing';
import { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app/app.routes';
import { I18nService } from '../app/core/i18n/i18n.service';
import { ReferenceStore } from '../app/core/reference/reference-store';
import { CHART_RUNTIME } from '../app/shared/ui/chart/chart-runtime';
import { Comparison, CompareResult, CompareRow } from '../app/features/stats/compare/compare-views';
import { StatsExportApi } from '../app/features/stats/stats-export-api';
import { Guide } from '../app/features/stats/stats-guides';
import { StatsCompareMeta, StatsCompareResponse } from '../app/features/stats/stats-compare';
import {
  AnyViewResponse,
  CategoryAttach,
  PaceTotals,
  PlacePoint,
  PlacesProfile,
  ProductPriceLine,
  ProductPairs,
  ProductPriceTrend,
  ProductsByPlace,
  StatsViewResponse,
  StoppedProducts,
  TodayPace,
  WeekdayProfile,
  YearSeasonality,
} from '../app/features/stats/stats-views';
import { StatsMeta, StatsResponse, StatsResult, StatsRow } from '../app/features/stats/stats.types';
import { STATS_PARALLEL_READS } from '../app/features/stats/stats-request-gate';
import { API, backend, provideApiTesting } from './api';
import { signIn } from './session';
import { withGroupLookups } from './reference';

/** Group of the statistics tests. */
export const STATS_GROUP = '665f1c2e9b1d4a0012ab34a1';
/** Full URL of the streamed query of the statistics of {@link STATS_GROUP}. */
export const STATS_QUERY_URL = `${API}/v1/groups/${STATS_GROUP}/stats/query/stream`;
/** Full URL of the streamed comparison of the statistics of {@link STATS_GROUP}. */
export const STATS_COMPARE_URL = `${API}/v1/groups/${STATS_GROUP}/stats/compare/stream`;
/** Full URL of the streamed views of the statistics of {@link STATS_GROUP}. */
export const STATS_VIEW_URL = `${API}/v1/groups/${STATS_GROUP}/stats/views/stream`;
/** Full URL of the currencies of the group, read by the formats of the section. */
export const STATS_CURRENCIES_URL = `${API}/v1/groups/${STATS_GROUP}/lookup/currencies`;

/** Full URL of the guides of the statistics of {@link STATS_GROUP}. */
export const STATS_GUIDES_URL = `${API}/v1/groups/${STATS_GROUP}/stats/guides`;

function statsRoute(): Route {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === 'groups/:groupId/stats') {
        return item;
      }
      const found = find(item.children ?? []);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return find(routes) as Route;
}

/** An answer to one query. */
export function statsResult(
  rows: readonly StatsRow[],
  totals: Readonly<Record<string, number | null>> = {},
  truncated = false,
): StatsResult {
  return { rows, totals, truncated };
}

/** An answer of the server with the given results (`meta.period` is 1 to 30 November by default). */
export function statsAnswer(
  results: Readonly<Record<string, StatsResult>>,
  meta: Partial<StatsMeta> = {},
): StatsResponse {
  return {
    meta: {
      source: 'raw',
      timezone: 'Europe/Rome',
      um: false,
      places: [{ id: 'p1', timezone: 'Europe/Rome', dayStart: '05:00', dayStartSource: 'place' }],
      range: null,
      period: { from: '2026-11-01', to: '2026-11-30' },
      ...meta,
    },
    results,
  };
}

/** The NDJSON a stream route answers with a result: one progress line, then the `result` line. */
export function statsStreamText(
  data: StatsResponse | StatsCompareResponse | AnyViewResponse,
): string {
  return `${JSON.stringify({ type: 'progress', done: 0, total: 1 })}\n${JSON.stringify({ type: 'result', data })}\n`;
}

/** A value on both sides as the server answers it (`pct` is `(b - a) / a * 100` rounded to 2 decimals, `null` when `a` is 0). */
export function comparison(a: number, b: number): Comparison {
  return {
    a,
    b,
    diff: b - a,
    pct: a === 0 ? null : Math.round(((b - a) / a) * 10_000) / 100,
  };
}

/** A value of a comparison as `[a, b]`, or whole. */
type Pair = readonly [number, number] | Comparison;

function whole(value: Pair): Comparison {
  return 'a' in value ? value : comparison(value[0], value[1]);
}

/**
 * A row of a comparison: the fields of its dimensions and the measures as `[a, b]` pairs (or the
 * whole {@link Comparison}).
 */
export function compareRow(
  fields: Readonly<Record<string, string | number | boolean | null>>,
  values: Readonly<Record<string, Pair>>,
  presence: CompareRow['presence'] = 'both',
  others = false,
): CompareRow {
  return {
    ...fields,
    values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, whole(value)])),
    presence,
    others,
  };
}

/** The answer to one query of a comparison. */
export function compareResult(
  rows: readonly CompareRow[],
  totals: Readonly<Record<string, Pair>> = {},
  truncated: { a: boolean; b: boolean } = { a: false, b: false },
): CompareResult {
  return {
    rows,
    totals: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, whole(value)])),
    truncated,
  };
}

/** An answer of the server to a comparison (A is 1 to 30 October, B 1 to 30 November by default). */
export function compareAnswer(
  results: Readonly<Record<string, CompareResult>>,
  meta: { a?: Partial<StatsCompareMeta>; b?: Partial<StatsCompareMeta> } = {},
): StatsCompareResponse {
  const side = (period: StatsMeta['period'], extra: Partial<StatsCompareMeta> | undefined) =>
    statsAnswer({}, { period, ...extra }).meta;
  return {
    meta: {
      a: { ...side({ from: '2026-10-01', to: '2026-10-30' }, meta.a), reference: 'previous' },
      b: side({ from: '2026-11-01', to: '2026-11-30' }, meta.b),
    },
    results,
  };
}

/** Doubles of the chart library and of the observer of sizes, which jsdom lacks: call it before creating a chart. */
export function fakeChartRuntime() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  const options: unknown[] = [];
  return {
    options,
    provider: {
      provide: CHART_RUNTIME,
      useValue: async () => ({
        create: () => ({
          setOption: (option: unknown) => options.push(option),
          resize: vi.fn(),
          dispose: vi.fn(),
        }),
      }),
    },
  };
}

/**
 * Opens the statistics of the group at `url` (the real routes: the shell with the filter bar and
 * the page), the stores being one, Bar Roma, and answers the currencies of the group with euros and the
 * guides with `options.guides` (none by default).
 * The comparison is off (`vs=off`) unless the URL says otherwise: the pages read their plain query.
 */
export async function openStats(
  url: string,
  options: {
    role?: 'SA' | 'PSA';
    /** The permissions of the user (`stats:read` by default). */
    permissions?: string[];
    providers?: Provider[];
    /** What the guides request answers (no guides by default). */
    guides?: readonly Guide[];
  } = {},
) {
  const charts = fakeChartRuntime();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      charts.provider,
      // The pages answer their requests in any order: the turns are tested in `stats-request-gate.spec.ts` and `stats-query.spec.ts`.
      { provide: STATS_PARALLEL_READS, useValue: Number.POSITIVE_INFINITY },
      ...(options.providers ?? []),
      {
        provide: ReferenceStore,
        useValue: {
          page: withGroupLookups(async () => ({
            data: [{ id: '665f1c2e9b1d4a0012ab3421', name: 'Bar Roma' }],
            page: { limit: 100, next: null },
          })),
        },
      },
      provideRouter([statsRoute()], withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: options.role ?? 'SA', permissions: options.permissions ?? ['stats:read'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(
    /[?&]vs=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}vs=off`,
  );
  const root = harness.fixture.nativeElement as HTMLElement;
  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();
  };
  await settle();
  backend()
    .match(STATS_CURRENCIES_URL)
    .forEach((request) => request.flush({ data: [{ code: 'EUR' }] }));
  answerGuides(options.guides);
  await settle();
  return { harness, root, settle, charts };
}

/**
 * The answer of the server to a view of one period (`meta.period` is 1 to 30 November).
 *
 * @param view The name of the view.
 * @param result What the view derived, `null` for nothing to show.
 * @param params The parameters the server normalized.
 * @param tables The plain results of the queries of the page, when they were asked for (`tables`).
 */
export function viewAnswer<R>(
  view: string,
  result: R | null,
  params: Readonly<Record<string, string>> = {},
  tables?: Readonly<Record<string, StatsResult>>,
): StatsViewResponse<R, StatsResult> {
  return {
    view,
    params,
    meta: statsAnswer({}).meta,
    result,
    ...(tables === undefined ? {} : { tables }),
  };
}

/**
 * The answer of the server to a view of two sides, or of one period asked with a reference (A is
 * 1 to 30 October, B 1 to 30 November).
 *
 * @param view The name of the view.
 * @param result What the view derived (side B), `null` for nothing to show.
 * @param tables The comparison of the queries, when they were asked for.
 * @param referenceResult What the view derived from side A: only a view of one period asked with a reference answers it.
 * @param params The parameters the server normalized.
 */
export function viewCompareAnswer<R>(
  view: string,
  result: R | null,
  tables?: Readonly<Record<string, CompareResult>>,
  referenceResult?: R | null,
  params: Readonly<Record<string, string>> = {},
): StatsViewResponse<R, CompareResult> {
  return {
    view,
    params,
    meta: compareAnswer({}).meta,
    result,
    ...(referenceResult === undefined ? {} : { referenceResult }),
    tables,
  };
}

/** The figures of the day in progress of the view `todayPace` (a day with 100 sold in 10 sales, 40 of it with 8 covers). */
export function paceTotals(values: Partial<PaceTotals> = {}): PaceTotals {
  return {
    revenue: 100,
    salesCount: 10,
    averageTicket: 10,
    revenueWithCovers: 40,
    covers: 8,
    averagePerCover: 5,
    ...values,
  };
}

/**
 * The `result` of the view `todayPace`: today 100 in 10 sales, the average of the four weeks 80 in
 * 8, a projection of 200, four reference days, cut at 14:42 Rome time, and one hour (the 9th) with
 * what both sold in it.
 *
 * @param values What to change.
 */
export function todayPaceResult(values: Partial<TodayPace> = {}): TodayPace {
  return {
    measures: [
      'revenue',
      'salesCount',
      'averageTicket',
      'revenueWithCovers',
      'covers',
      'averagePerCover',
    ],
    today: paceTotals(),
    reference: paceTotals({ revenue: 80, salesCount: 8, averageTicket: 10, covers: 4 }),
    projection: paceTotals({ revenue: 200, salesCount: 20, covers: 16 }),
    referenceDays: ['2026-11-26', '2026-11-19', '2026-11-12', '2026-11-05'],
    daysCounted: 4,
    cut: '2026-12-03T13:42:00Z',
    hours: [
      { hour: 9, today: paceTotals({ revenue: 30 }), reference: paceTotals({ revenue: 20 }) },
    ],
    ...values,
  };
}

/**
 * The average weekday of the result of the view `salesByDay`: seven weekdays, Monday first, each
 * with 4 days that sold 100 on average in 10 sales (a ticket of 10), but Tuesday, which had no day
 * with sales.
 *
 * @param values What to change, by ISO weekday.
 */
export function weekdayProfile(
  values: Record<number, Partial<WeekdayProfile>> = {},
): WeekdayProfile[] {
  return Array.from({ length: 7 }, (_, index) => {
    const weekday = index + 1;
    const closed: Partial<WeekdayProfile> =
      weekday === 2 ? { days: 0, revenue: null, salesCount: null, averageTicket: null } : {};
    return {
      weekday,
      days: 4,
      revenue: 100,
      salesCount: 10,
      averageTicket: 10,
      ...closed,
      ...values[weekday],
    };
  });
}

/**
 * What the view `salesByDay` derives besides the days (the average weekday and the anomalous
 * days): two anomalous days (a Saturday 50% over and a Monday 40% under) with the threshold and the minimum of the server.
 *
 * @param values What to change.
 */
export function dailyExtras(
  values: Partial<{
    weekdays: WeekdayProfile[];
    anomalyThreshold: number;
    anomalyMinDays: number;
    anomalies: {
      day: string;
      weekday: number;
      value: number;
      expected: number;
      deviation: number;
    }[];
  }> = {},
) {
  return {
    weekdays: weekdayProfile(),
    anomalyThreshold: 0.3,
    anomalyMinDays: 4,
    anomalies: [
      { day: '2026-11-07', weekday: 6, value: 150, expected: 100, deviation: 0.5 },
      { day: '2026-11-09', weekday: 1, value: 60, expected: 100, deviation: -0.4 },
    ],
    ...values,
  };
}

/** A store of the view `placesProfile`: Bar Roma, 10 sales of 5 (50 sold) with 25 articles, unless changed. */
export function placePoint(values: Partial<PlacePoint> = {}): PlacePoint {
  return {
    key: { place: '665f1c2e9b1d4a0012ab3421', placeLabel: 'Bar Roma' },
    salesCount: 10,
    revenue: 50,
    averageTicket: 5,
    quantity: 25,
    itemsPerSale: 2.5,
    ...values,
  };
}

/**
 * The `result` of the view `placesProfile`: Bar Roma (10 sales, 50 sold, 2.5 articles per sale) and
 * Bar Milano (30 sales, 240 sold, 2 articles per sale), with their medians and totals.
 *
 * @param values What to change.
 */
export function placesProfileResult(values: Partial<PlacesProfile> = {}): PlacesProfile {
  return {
    points: [
      placePoint(),
      placePoint({
        key: { place: '665f1c2e9b1d4a0012ab3422', placeLabel: 'Bar Milano' },
        salesCount: 30,
        revenue: 240,
        averageTicket: 8,
        quantity: 60,
        itemsPerSale: 2,
      }),
    ],
    medians: { salesCount: 20, averageTicket: 6.5, itemsPerSale: 2.25 },
    totals: {
      salesCount: 40,
      revenue: 290,
      averageTicket: 7.25,
      quantity: 85,
      itemsPerSale: 2.125,
    },
    truncated: false,
    ...values,
  };
}

/**
 * The `result` of the view `yearSeasonality`: twelve months from December 2025 to November 2026
 * (the last in progress), the sold of each 100 and the year before 80 (a change of +25%), but the
 * first month, which has no year before; the cut is 14:42 Rome time.
 *
 * @param values What to change.
 */
export function yearSeasonalityResult(values: Partial<YearSeasonality> = {}): YearSeasonality {
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = new Date(Date.UTC(2025, 11 + index, 1)).toISOString().slice(0, 7);
    return {
      month,
      value: 100,
      previous: index === 0 ? null : 80,
      change: index === 0 ? null : 0.25,
      partial: index === 11,
    };
  });
  return {
    measure: 'revenue',
    months,
    totals: { value: 1200, previous: 880, change: 0.3636 },
    cut: '2026-11-24T13:42:00Z',
    ...values,
  };
}

/**
 * The `result` of the view `productsByPlace`: Caffè (80 sold, 60 in Bar Roma and 20 in Bar Milano)
 * and Cornetto (30 sold, all of it in Bar Milano), in two stores; Bar Roma sold 60, Bar Milano 50.
 *
 * @param values What to change.
 */
export function productsByPlaceResult(values: Partial<ProductsByPlace> = {}): ProductsByPlace {
  return {
    measure: 'lineRevenue',
    limit: 20,
    places: [
      {
        key: { place: '665f1c2e9b1d4a0012ab3421', placeLabel: 'Bar Roma' },
        revenue: 60,
        quantity: 30,
      },
      {
        key: { place: '665f1c2e9b1d4a0012ab3422', placeLabel: 'Bar Milano' },
        revenue: 50,
        quantity: 28,
      },
    ],
    products: [
      {
        key: { product: 'p1', productCode: 'C1', productName: 'Caffè' },
        revenue: 80,
        quantity: 40,
        cells: [
          { revenue: 60, quantity: 30, share: 0.75 },
          { revenue: 20, quantity: 10, share: 0.25 },
        ],
      },
      {
        key: { product: 'p2', productCode: null, productName: 'Cornetto' },
        revenue: 30,
        quantity: 18,
        cells: [null, { revenue: 30, quantity: 18, share: 1 }],
      },
    ],
    truncatedPlaces: false,
    ...values,
  };
}

/** A product of the view `productPriceTrend`: Caffè at 1,00 €, then 1,20 € over two days (a change of +20%), unless changed. */
export function productPriceLine(values: Partial<ProductPriceLine> = {}): ProductPriceLine {
  return {
    key: { product: 'p1', productCode: 'C1', productName: 'Caffè' },
    revenue: 22,
    quantity: 20,
    averagePrice: 1.1,
    prices: [1, 1.2],
    quantities: [10, 10],
    first: 1,
    last: 1.2,
    change: 0.2,
    ...values,
  };
}

/**
 * The `result` of the view `productPriceTrend`: two days (1 and 2 November), Caffè (+20%) and
 * Cornetto, which sold only on the second day (no change).
 *
 * @param values What to change.
 */
export function productPriceTrendResult(
  values: Partial<ProductPriceTrend> = {},
): ProductPriceTrend {
  return {
    limit: 20,
    grain: 'day',
    times: ['2026-11-01', '2026-11-02'],
    lines: [
      productPriceLine(),
      productPriceLine({
        key: { product: 'p2', productCode: null, productName: 'Cornetto' },
        revenue: 3,
        quantity: 2,
        averagePrice: 1.5,
        prices: [null, 1.5],
        quantities: [0, 2],
        first: 1.5,
        last: 1.5,
        change: null,
      }),
    ],
    cut: false,
    ...values,
  };
}

/**
 * The `result` of the view `stoppedProducts`: the previous period is 1 to 30 October, Cornetto
 * (sold 60 in 12 sales, last on 28 October, code C2) and a product with no code and no last day
 * (the id only) are stopped; 5 products sold in the chosen period. The totals are the ones of
 * those two products.
 *
 * @param values What to change.
 */
export function stoppedProductsResult(values: Partial<StoppedProducts> = {}): StoppedProducts {
  return {
    previousDays: { from: '2026-10-01', to: '2026-10-30' },
    products: [
      {
        key: { product: 'p2', productCode: 'C2', productName: 'Cornetto' },
        previousRevenue: 60,
        previousQuantity: 40.5,
        previousSales: 12,
        lastSoldDay: '2026-10-28',
      },
      {
        key: { product: 'p9', productCode: null, productName: null },
        previousRevenue: 10,
        previousQuantity: 2,
        previousSales: 1,
        lastSoldDay: null,
      },
    ],
    totals: { products: 2, previousRevenue: 70 },
    soldProducts: 5,
    truncated: false,
    ...values,
  };
}

/**
 * The `result` of the view `categoryAttach`: 100 sales, Bibite (60 sales, 60%), Cibo (50, 50%) and
 * a category with no name (10, 10%); 30 sales have Bibite and Cibo together, so half of the sales
 * with Bibite have Cibo and 60% of the ones with Cibo have Bibite. Three pairs are listed, the last
 * one with a lift that cannot be told (`null`).
 *
 * @param values What to change.
 */
export function categoryAttachResult(values: Partial<CategoryAttach> = {}): CategoryAttach {
  return {
    sales: 100,
    categories: [
      { key: { rootCategory: 'c1', rootCategoryLabel: 'Bibite' }, sales: 60, share: 0.6 },
      { key: { rootCategory: 'c2', rootCategoryLabel: 'Cibo' }, sales: 50, share: 0.5 },
      { key: { rootCategory: null, rootCategoryLabel: null }, sales: 10, share: 0.1 },
    ],
    cells: [
      [null, 0.5, 0],
      [0.6, null, 0.2],
      [0, 1, null],
    ],
    pairs: [
      { a: 2, b: 1, together: 10, attach: 1, lift: 2 },
      { a: 1, b: 0, together: 30, attach: 0.6, lift: 1 },
      { a: 1, b: 2, together: 10, attach: 0.2, lift: null },
    ],
    minTogether: 5,
    truncated: false,
    ...values,
  };
}

/**
 * The `result` of the view `productPairs`: 200 sales, 40 products read; Caffè (code C1, 80 sales)
 * with Cornetto (no code, 60 sales) in 30 sales together (support 15%, confidence 37,5% and 50%,
 * lift 1,25) and Caffè with a product with no name (id only, code X9, 20 sales) in 6 sales.
 *
 * @param values What to change.
 */
export function productPairsResult(values: Partial<ProductPairs> = {}): ProductPairs {
  const caffe = { product: 'p1', productCode: 'C1', productName: 'Caffè', sales: 80 };
  return {
    sales: 200,
    consideredProducts: 40,
    minTogether: 5,
    pairs: [
      {
        a: caffe,
        b: { product: 'p2', productCode: null, productName: 'Cornetto', sales: 60 },
        together: 30,
        support: 0.15,
        confidenceAB: 0.375,
        confidenceBA: 0.5,
        lift: 1.25,
      },
      {
        a: caffe,
        b: { product: 'p7', productCode: 'X9', productName: null, sales: 20 },
        together: 6,
        support: 0.03,
        confidenceAB: 0.075,
        confidenceBA: 0.3,
        lift: 0.75,
      },
    ],
    truncated: false,
    ...values,
  };
}

/** Answers the pending requests of the guides of the statistics with these guides (none by default). */
export function answerGuides(guides: readonly Guide[] = []): void {
  backend()
    .match(STATS_GUIDES_URL)
    .forEach((request) => request.flush({ data: { lang: 'it', guides } }));
}

/** The statistics comparisons not answered yet. */
export function pendingComparisons(): TestRequest[] {
  return backend().match(STATS_COMPARE_URL);
}

/** The statistics views not answered yet. */
export function pendingViews(): TestRequest[] {
  return backend().match(STATS_VIEW_URL);
}

/** The views the cards of the products ask for themselves (the page of the products asks its own queries besides them). */
export const PRODUCT_CARD_VIEWS: readonly string[] = [
  'productsByPlace',
  'productPriceTrend',
  'stoppedProducts',
  'categoryAttach',
  'productPairs',
];

/** The statistics view of the page, not answered yet: the ones of the cards of the products are left out. */
export function pendingPageView(): TestRequest {
  return backend().expectOne(
    (request) =>
      request.url === STATS_VIEW_URL &&
      !PRODUCT_CARD_VIEWS.includes((request.body as { view: string }).view),
  );
}

/** Expects no statistics view of the page to be asked (the ones of the cards of the products do not count). */
export function expectNoPageView(): void {
  backend().expectNone(
    (request) =>
      request.url === STATS_VIEW_URL &&
      !PRODUCT_CARD_VIEWS.includes((request.body as { view: string }).view),
  );
}

/** Answers the views the cards of the products asked for with nothing to show, so a page that does not look at them has no open request. */
export function answerProductCards(): void {
  for (const request of backend().match(STATS_VIEW_URL)) {
    const view = (request.request.body as { view: string }).view;
    if (!request.cancelled && PRODUCT_CARD_VIEWS.includes(view)) {
      request.flush(statsStreamText(viewAnswer(view, null)));
    }
  }
}

/** The statistics queries not answered yet. */
export function pendingQueries(): TestRequest[] {
  return backend().match(STATS_QUERY_URL);
}

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
export const plainText = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');

/**
 * Opens a page of the statistics and gives what its tests need: the pending request, a way to
 * answer it and to find the block with a title.
 */
export async function openStatsPage(
  url: string,
  providers: Provider[] = [],
  guides: readonly Guide[] = [],
) {
  const page = await openStats(url, { providers, guides });
  return {
    ...page,
    /** The request of the page. */
    request: () => backend().expectOne(STATS_QUERY_URL),
    async answer(body: StatsResponse) {
      backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(body));
      await page.settle();
    },
    /** The request of a page that is a view of the server. */
    view: () => backend().expectOne(STATS_VIEW_URL),
    async answerView(data: AnyViewResponse) {
      backend().expectOne(STATS_VIEW_URL).flush(statsStreamText(data));
      await page.settle();
    },
    /** The block (`fc-stats-section`) with this title. */
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
  };
}

/** The cells of the rows (or of the totals line) of the table of a block. */
export function tableCells(block: Element, part: 'tbody' | 'tfoot' = 'tbody') {
  return [...block.querySelectorAll(`fc-stats-table ${part} tr`)].map((row) =>
    [...row.children].map((cell) => plainText(cell.textContent!.trim())),
  );
}

/**
 * The select of a control in the actions of a card (`label.stats-control`, the label in its first
 * `span`), `null` when no card has it.
 *
 * @param root Where to look.
 * @param label The text of the label.
 */
export function cardControl(root: Element, label: string): HTMLSelectElement | null {
  const control = [...root.querySelectorAll('label.stats-control')].find(
    (one) => one.querySelector('span')!.textContent!.trim() === label,
  );
  return control?.querySelector('select') ?? null;
}

/**
 * Stands for the saving of the files of the statistics, so a test reads what a card exports without
 * the browser downloading it.
 */
export function csvSaver() {
  const saveText = vi.fn();
  return {
    /** Goes in the `providers` of {@link openStats}. */
    provider: { provide: StatsExportApi, useValue: { saveText } } as Provider,
    /** How many files were saved. */
    count: () => saveText.mock.calls.length,
    /** The last file saved: its type, its name and its lines. */
    saved: () => {
      const [text, type, name] = saveText.mock.calls.at(-1) as [string, string, string];
      return { type, name, lines: text.split('\r\n') };
    },
  };
}

/** The "Esporta CSV" button of the card in `root` (`null` while it has none). */
export function cardCsvButton(root: Element): HTMLButtonElement | null {
  return root.querySelector<HTMLButtonElement>('fc-widget-card .actions > button');
}
