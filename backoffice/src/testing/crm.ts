import { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app/app.routes';
import { I18nService } from '../app/core/i18n/i18n.service';
import { ReferenceStore } from '../app/core/reference/reference-store';
import {
  CatalogMeasure,
  CrmFilter,
  CrmSegmentDefinition,
  CrmTag,
  RuleCatalog,
} from '../app/features/crm/crm-definitions.types';
import {
  CrmBirthdaysAnswer,
  CrmCardAnswer,
  CrmCustomerRow,
  CrmCustomersAnswer,
  CrmLoyalty,
  CrmMeta,
  CrmOverviewAnswer,
} from '../app/features/crm/crm.types';
import { API, backend, provideApiTesting } from './api';
import { signIn } from './session';
import { Guide } from '../app/features/stats/stats-guides';
import {
  answerGuides,
  fakeChartRuntime,
  STATS_CURRENCIES_URL,
  STATS_GROUP,
  statsStreamText,
} from './stats';
import { withGroupLookups } from './reference';

/** Group of the CRM tests. */
export const CRM_GROUP = STATS_GROUP;
/** A store of the group, the one of the filter bar. */
export const CRM_PLACE = '665f1c2e9b1d4a0012ab3421';
/** A customer of the group. */
export const CRM_CUSTOMER = '665f1c2e9b1d4a0012ab3499';

/** Full URL of a streamed route of the CRM (`overview/stream`, `customers/export/stream`…). */
export const crmUrl = (path: string, group = CRM_GROUP) => `${API}/v1/groups/${group}/crm/${path}`;

/** The route of the CRM of the real application. */
export function crmRoute(): Route {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === 'groups/:groupId/crm') {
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

/** What a CRM answer declares about its data (the window of 12 months ending with the period). */
export function crmMeta(overrides: Partial<CrmMeta> = {}): CrmMeta {
  return {
    timezone: 'Europe/Rome',
    places: [{ id: CRM_PLACE, name: 'Bar Roma' }],
    period: { from: '2026-11-01', to: '2026-11-30' },
    window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
    horizon: 'window',
    dataSince: '2024-03-15',
    ...overrides,
  };
}

/**
 * Opens the CRM of the group at `url` (the real routes: the shell with the filter bar and the
 * page), the stores being one, Bar Roma, and answers the currencies of the group with euros
 * and the guides of the statistics (the info buttons of the blocks ask for them) with `guides`,
 * none by default. The text service answers the key (and the parameters as JSON), so the tests
 * read keys.
 */
export async function openCrm(
  url: string,
  options: {
    permissions?: string[];
    providers?: Provider[];
    /** What the definitions of the group (catalog, tags, segments) answer; empty lists by default. */
    definitions?: { catalog?: RuleCatalog; tags?: CrmTag[]; segments?: CrmSegmentDefinition[] };
    /** What the guides of the statistics answer; none by default. */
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
          page: withGroupLookups(async () => ({
            data: [{ id: CRM_PLACE, name: 'Bar Roma' }],
            page: { limit: 100, next: null },
          })),
        },
      },
      provideRouter([crmRoute()], withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({
    role: 'SA',
    permissions: options.permissions ?? ['crm:read', 'contacts:read', 'sales:read'],
  });
  const harness = await RouterTestingHarness.create();
  const root = harness.fixture.nativeElement as HTMLElement;
  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    harness.fixture.detectChanges();
  };
  const flushCurrencies = async () => {
    backend()
      .match(STATS_CURRENCIES_URL)
      .forEach((request) => request.flush({ data: [{ code: 'EUR' }] }));
    await settle();
  };
  /**
   * Answers the reads of the catalog, the tags and the segments, and the read of the guides of the
   * statistics, when the page asked for them.
   */
  const flushDefinitions = async () => {
    const wanted = options.definitions ?? {};
    const answers: [string, unknown][] = [
      ['rule-catalog', wanted.catalog ?? crmCatalog()],
      ['tags', wanted.tags ?? []],
      ['segments', wanted.segments ?? []],
    ];
    for (const [path, data] of answers) {
      backend()
        .match(crmUrl(path))
        .forEach((request) => request.flush({ data }));
    }
    answerGuides(options.guides);
    await settle();
  };
  await harness.navigateByUrl(url);
  await settle();
  await flushCurrencies();
  await flushDefinitions();
  return {
    flushDefinitions,
    harness,
    root,
    settle,
    charts,
    router: TestBed.inject(Router),
    /** The pending request to a streamed route of the CRM of the group. */
    request: (path: string) => backend().expectOne(crmUrl(path)),
    /** Answers the pending request to a route with the answer, then lets the page draw it. */
    async answer(path: string, data: object) {
      backend()
        .expectOne(crmUrl(path))
        .flush(statsStreamText(data as never));
      await settle();
      await flushCurrencies();
      await flushDefinitions();
    },
    /** The query parameters of the URL now. */
    query: () => TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams,
  };
}

/** A guide of the statistics whose title is its id, so a test reads which guide a button opens. */
export const crmGuide = (id: string): Guide => ({
  id,
  title: id,
  text: 'Che cosa è.',
  related: [],
});

/** The accessible name of the info button of the guide inside an element (`undefined` when none). */
export const guideButton = (scope: Element) =>
  scope.querySelector('fc-stats-guide button')?.getAttribute('aria-label') ?? undefined;

/** The text of an element, with the runs of spaces (and non-breaking ones) collapsed. */
export const squash = (node: Element | null) => node!.textContent!.replace(/[\s  ]+/g, ' ').trim();

/** A full answer of the overview: every block has data, some shares and rates are unknown (`null`). */
export function crmOverview(overrides: Partial<CrmOverviewAnswer> = {}): CrmOverviewAnswer {
  return {
    meta: crmMeta(),
    customers: {
      active: 120,
      new: { customers: 30, revenue: 1500.5 },
      returning: { customers: 60, revenue: 4200 },
      dormant: { customers: 25, asOf: '2026-11-30' },
    },
    frequency: [
      { bucket: '1', customers: 50, revenue: 900, share: 0.2 },
      { bucket: '2-3', customers: 40, revenue: 1800, share: 0.4 },
      { bucket: '4-9', customers: 20, revenue: 2000, share: null },
      { bucket: '10+', customers: 10, revenue: 1000.5, share: 0.1 },
    ],
    concentration: {
      customers: 120,
      revenue: 5700.5,
      top10: { customers: 10, revenue: 1900, share: 0.3333 },
      top10Percent: { customers: 12, revenue: 2500, share: null },
    },
    cohorts: [
      {
        month: '2026-05',
        customers: 40,
        returns: [
          { months: 1, customers: 16, rate: 0.4, complete: true },
          { months: 3, customers: 20, rate: 0.5, complete: true },
          { months: 6, customers: 24, rate: 0.6, complete: true },
          { months: 12, customers: 0, rate: 0, complete: false },
        ],
      },
      {
        month: '2026-10',
        customers: 8,
        returns: [
          { months: 1, customers: 3, rate: null, complete: true },
          { months: 3, customers: 0, rate: null, complete: false },
          { months: 6, customers: 0, rate: null, complete: false },
          { months: 12, customers: 0, rate: null, complete: false },
        ],
      },
    ],
    rfm: {
      method: 'quintiles',
      customers: 110,
      discriminating: { recency: true, frequency: true, monetary: true },
      segments: [
        { segment: 'champions', customers: 20, revenue: 3000, share: 0.5 },
        { segment: 'lost', customers: 30, revenue: 100, share: null },
      ],
    },
    identification: {
      months: [
        {
          month: '2026-10',
          sales: 200,
          revenue: 4000,
          identifiedSales: 80,
          identifiedRevenue: 2000,
          copiesWithoutId: 3,
          salesShare: 0.4,
          revenueShare: 0.5,
        },
        {
          month: '2026-11',
          sales: 0,
          revenue: 0,
          identifiedSales: 0,
          identifiedRevenue: 0,
          copiesWithoutId: 0,
          salesShare: null,
          revenueShare: null,
        },
      ],
      totals: {
        sales: 200,
        revenue: 4000,
        identifiedSales: 80,
        identifiedRevenue: 2000,
        copiesWithoutId: 3,
        salesShare: 0.4,
        revenueShare: 0.5,
      },
    },
    loyalty: crmLoyalty(),
    birthdays: { days: 7, count: 3 },
    ...overrides,
  };
}

/** The loyalty cards of the whole group (or, with `scope: 'perimeter'`, of the stores of the caller). */
export function crmLoyalty(overrides: Partial<CrmLoyalty> = {}): CrmLoyalty {
  return {
    scope: 'group',
    months: [
      { month: '2026-11', pointsEarned: 100, pointsUsed: 40, creditLoaded: 50, creditUsed: 20 },
    ],
    totals: { pointsEarned: 1000, pointsUsed: 400, creditLoaded: 500.5, creditUsed: 200 },
    activeCards: 75,
    prepaidInCirculation: 1234.5,
    pointsHeld: 600,
    cardHolders: 90,
    ...overrides,
  };
}

/** A customer of the directory. */
export function crmRow(overrides: Partial<CrmCustomerRow> = {}): CrmCustomerRow {
  return {
    id: CRM_CUSTOMER,
    name: 'Mario Rossi',
    status: 'returning',
    segment: 'loyal',
    visits: 12,
    visitsInPeriod: 3,
    sales: 14,
    revenue: 840.5,
    revenueInPeriod: 210,
    averageTicket: 60.04,
    averagePerVisit: 70.04,
    firstVisit: '2025-12-20',
    lastVisit: '2026-11-20',
    daysSinceLastVisit: 10,
    ...overrides,
  };
}

/** The answer of the directory with these rows (one page, no further page by default). */
export function crmCustomers(
  items: readonly CrmCustomerRow[] = [crmRow()],
  overrides: Partial<CrmCustomersAnswer> = {},
): CrmCustomersAnswer {
  return {
    meta: crmMeta(),
    items,
    page: { limit: 50, hasMore: false, nextCursor: null },
    totals: { customers: 80, visits: 640, sales: 700, revenue: 40000.25 },
    rfm: {
      method: 'terciles',
      customers: 80,
      discriminating: { recency: true, frequency: true, monetary: true },
    },
    ...overrides,
  };
}

/** The card of a customer with every habit, product, month and (for who reads contacts) contact fact. */
export function crmCard(overrides: Partial<CrmCardAnswer['customer']> = {}): CrmCardAnswer {
  const { segment: _segment, contact: _contact, ...row } = crmRow();
  return {
    meta: crmMeta(),
    customer: {
      ...row,
      margin: { amount: 300.25, coverage: 0.8 },
      habits: {
        weekday: { value: 6, visits: 5, share: 0.4167 },
        timeSlot: { value: '12:00-14:00', visits: 4, share: 0.3333 },
        orderChannel: { value: 'counter', visits: 9, share: 0.75 },
        paymentChannel: { value: 'electronic', visits: 8, share: 0.6667 },
      },
      favoriteProducts: [
        { id: 'p1', code: '000123', name: 'Caffe', quantity: 30 },
        { id: null, code: null, name: null, quantity: 2 },
      ],
      visitsByMonth: [
        { month: '2026-10', visits: 4, revenue: 280 },
        { month: '2026-11', visits: 3, revenue: 210 },
      ],
      contact: {
        hasEmail: true,
        hasPhone: false,
        points: 120,
        cards: 1,
        birthday: { month: 3, day: 12 },
      },
      ...overrides,
    },
  };
}

/** The answer of the upcoming birthdays. */
export function crmBirthdays(overrides: Partial<CrmBirthdaysAnswer> = {}): CrmBirthdaysAnswer {
  return {
    today: '2026-11-30',
    days: 7,
    items: [
      { id: CRM_CUSTOMER, name: 'Mario Rossi', month: 11, day: 30, inDays: 0 },
      { id: '665f1c2e9b1d4a0012ab349a', name: null, month: 12, day: 3, inDays: 3 },
    ],
    ...overrides,
  };
}

const number = (id: string, over: Partial<CatalogMeasure> = {}): CatalogMeasure => ({
  id,
  kind: 'number',
  windows: [],
  param: null,
  min: 0,
  max: 1_000_000,
  decimals: 0,
  ruleAllowed: true,
  segmentOnly: false,
  contact: false,
  margin: false,
  usable: true,
  ...over,
});
const WINDOWS = ['30d', '90d', 'window'] as const;

/** The catalog of the conditions as the server serves it for a group with a profiling window of 12 months. */
export function crmCatalog(over: Partial<RuleCatalog> = {}): RuleCatalog {
  return {
    profilingMonths: 12,
    windows: [...WINDOWS],
    operators: {
      number: ['gte', 'lte', 'eq', 'between'],
      enum: ['in'],
      boolean: ['is'],
      tag: ['has', 'hasNot'],
    },
    enums: {
      status: ['new', 'returning', 'dormant'],
      rfmSegment: ['champions', 'loyal', 'lost'],
    },
    limits: {
      conditions: 20,
      groups: 5,
      inValues: 20,
      tags: 200,
      automaticTags: 50,
      placeSets: 4,
      productIds: 10,
      tagsFilter: 20,
      segments: 100,
      placesPerRule: 100,
    },
    colors: ['blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink', 'gray'],
    measures: [
      number('visits', { windows: [...WINDOWS] }),
      number('sales', { windows: [...WINDOWS] }),
      number('revenue', { windows: [...WINDOWS], max: 1_000_000_000, decimals: 2 }),
      number('averageTicket', { windows: [...WINDOWS], max: 1_000_000_000, decimals: 2 }),
      number('daysSinceLastVisit', { max: 4000 }),
      number('daysSinceFirstVisit', { max: 4000 }),
      {
        ...number('status'),
        kind: 'enum',
        values: ['new', 'returning', 'dormant'],
      },
      {
        ...number('rfmSegment', { ruleAllowed: false, segmentOnly: true }),
        kind: 'enum',
        values: ['champions', 'loyal', 'lost'],
      },
      number('productQuantity', {
        windows: [...WINDOWS],
        param: 'productId',
        max: 1_000_000_000,
        decimals: 3,
      }),
      number('margin', {
        windows: ['window'],
        min: -1_000_000_000,
        max: 1_000_000_000,
        decimals: 2,
        ruleAllowed: false,
        segmentOnly: true,
        margin: true,
      }),
      { ...number('tag', { ruleAllowed: false, segmentOnly: true, param: 'tagId' }), kind: 'tag' },
      { ...number('hasCard', { contact: true }), kind: 'boolean' },
      { ...number('hasEmail', { contact: true }), kind: 'boolean' },
      { ...number('hasPhone', { contact: true }), kind: 'boolean' },
      number('points', { contact: true, max: 1_000_000_000 }),
      number('birthMonth', { contact: true, min: 1, max: 12 }),
    ],
    ...over,
  };
}

/** A filter of one group with one condition. */
export function crmFilter(condition: CrmFilter['groups'][number]['conditions'][number]): CrmFilter {
  return { match: 'all', groups: [{ match: 'all', conditions: [condition] }] };
}

/** An id of a tag of the tests. */
export const CRM_TAG = '665f1c2e9b1d4a0012ab3501';
/** An id of an automatic tag of the tests. */
export const CRM_AUTO_TAG = '665f1c2e9b1d4a0012ab3502';
/** An id of a segment of the tests. */
export const CRM_SEGMENT = '665f1c2e9b1d4a0012ab3601';

/** A manual tag as the server lists it. */
export function crmTag(over: Partial<CrmTag> = {}): CrmTag {
  return {
    id: CRM_TAG,
    name: 'Amico',
    color: 'pink',
    description: null,
    kind: 'manual',
    rule: null,
    template: null,
    usesContactData: false,
    unavailable: false,
    revision: 1,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    ...over,
  };
}

/** An automatic tag (dynamic, over every store) as the server lists it. */
export function crmAutoTag(over: Partial<CrmTag> = {}): CrmTag {
  return crmTag({
    id: CRM_AUTO_TAG,
    name: 'Abituale',
    color: 'blue',
    kind: 'automatic',
    rule: {
      mode: 'dynamic',
      placeIds: [],
      filter: crmFilter({ measure: 'visits', operator: 'gte', value: 12, window: 'window' }),
    },
    ...over,
  });
}

/** A saved segment as the server lists it. */
export function crmSegment(over: Partial<CrmSegmentDefinition> = {}): CrmSegmentDefinition {
  return {
    id: CRM_SEGMENT,
    name: 'Campioni',
    description: 'I clienti migliori',
    filter: crmFilter({ measure: 'rfmSegment', operator: 'in', value: ['champions'] }),
    usesContactData: false,
    usesMargin: false,
    unavailable: false,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    ...over,
  };
}
