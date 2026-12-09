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
import { Guide } from '../app/features/stats/stats-guides';
import { StatsCompareMeta, StatsCompareResponse } from '../app/features/stats/stats-compare';
import {
  AnyViewResponse,
  PaceTotals,
  PlacePoint,
  PlacesProfile,
  StatsViewResponse,
  TodayPace,
  WeekdayProfile,
  YearSeasonality,
} from '../app/features/stats/stats-views';
import { StatsMeta, StatsResponse, StatsResult, StatsRow } from '../app/features/stats/stats.types';
import { API, backend, provideApiTesting } from './api';
import { signIn } from './session';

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
      ...(options.providers ?? []),
      {
        provide: ReferenceStore,
        useValue: {
          page: async () => ({
            data: [{ id: '665f1c2e9b1d4a0012ab3421', name: 'Bar Roma' }],
            page: { limit: 100, next: null },
          }),
        },
      },
      provideRouter([statsRoute()], withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: options.role ?? 'SA', permissions: ['stats:read'] });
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
