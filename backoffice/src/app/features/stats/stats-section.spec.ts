import { Component, Provider, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fakeChartRuntime, statsResult } from '../../../testing/stats';
import { StatsCatalog } from './categories/stats-catalog';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsExportApi } from './stats-export-api';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';
import { StatsGuides } from './stats-guides';
import { StatsSection } from './stats-section';
import { StatsComparison } from './stats-compare';
import { StatsSection as Spec } from './stats-spec';
import {
  AbcResult,
  BalanceResult,
  DailyResult,
  GrowthResult,
  HeatResult,
  MarginsResult,
  ShareResult,
} from './stats-views';
import { OTHERS, StatsResult, StatsRow } from './stats.types';

@Component({
  imports: [StatsSection],
  template: `<fc-stats-section
    [spec]="spec()"
    [results]="results()"
    [loading]="loading()"
    [startHour]="startHour()"
    [days]="days()"
    [timezone]="timezone()"
    [places]="places()"
    [comparison]="comparison()"
    [cancelled]="cancelled()"
    [error]="error()"
    [requestId]="requestId()"
    [exportable]="exportable()"
    [exporting]="exporting()"
    [comparing]="comparing()"
    [placeName]="placeName()"
    [subtitle]="subtitle()"
    [model]="model()"
    [announce]="announce()"
    [grainable]="grainable()"
    [choice]="choice()"
    (open)="opened.push($event)"
    (export)="events.push('export')"
    (choiceChange)="events.push('choice:' + $event)"
    (cancel)="events.push('cancel')"
    (retry)="events.push('retry')"
  />`,
})
class Host {
  readonly spec = signal<Spec>({ kind: 'kpi', id: 'x', title: 'TITLE', query: 'q', measures: [] });
  readonly results = signal<Readonly<Record<string, StatsResult>> | null>(null);
  readonly model = signal<unknown>(null);
  readonly loading = signal(false);
  readonly startHour = signal<string | null>(null);
  readonly days = signal<{ from: string; to: string } | null>(null);
  readonly timezone = signal<string | null>('Europe/Rome');
  readonly places = signal<number | null>(null);
  readonly comparison = signal<StatsComparison | null>(null);
  readonly cancelled = signal(false);
  readonly error = signal<string | null>(null);
  readonly requestId = signal<string | null>(null);
  readonly exportable = signal(false);
  readonly exporting = signal(false);
  readonly comparing = signal(true);
  readonly placeName = signal<string | null>(null);
  readonly subtitle = signal<string | null>(null);
  readonly announce = signal(true);
  readonly grainable = signal(false);
  readonly choice = signal<string | null>(null);
  readonly opened: string[] = [];
  readonly events: string[] = [];
}

const FORMAT = {
  dimension: (key: string, row: Record<string, unknown>) => `${key}=${String(row[key] ?? '')}`,
  measure: (key: string, value: number) => `${key}:${value}`,
  measureWith: (key: string, _options: unknown, read: (measure: string) => number) =>
    `${key}!${read('marginAverage')}`,
  derived: (key: string, read: (measure: string) => number) =>
    `${key}~${read('lineRevenue')}/${read('quantity')}`,
  money: (value: number) => `€${value}`,
  quantity: (value: number) => `#${value}`,
  percent: (value: number) => `${Math.round(value * 100)}%`,
  time: (instant: string, timezone: string) => `${instant}@${timezone}`,
  range: (range: { from: string; to: string }) => `${range.from}..${range.to}`,
  weekdayDay: (day: string) => `wd(${day})`,
  decimalSeparator: () => ',',
};

/** The filters of the section: the granularity and the comparison the cards can change. */
function fakeFilters() {
  const grain = signal<'day' | 'week' | 'month' | null>(null);
  return {
    grain,
    setGrain: vi.fn((value: 'day' | 'week' | 'month' | null) => grain.set(value)),
    setComparison: vi.fn(),
  };
}

function render(
  spec: Spec,
  results: Record<string, StatsResult> | null = null,
  providers: Provider[] = [],
  model: unknown = null,
) {
  const charts = fakeChartRuntime();
  const filters = fakeFilters();
  const saved: { text: string; type: string; name: string }[] = [];
  TestBed.configureTestingModule({
    providers: [
      charts.provider,
      { provide: StatsFormat, useValue: FORMAT },
      { provide: StatsFilters, useValue: filters },
      {
        provide: StatsExportApi,
        useValue: {
          saveText: (text: string, type: string, name: string) => saved.push({ text, type, name }),
        },
      },
      ...providers,
      {
        provide: StatsGuides,
        useValue: {
          load: () => undefined,
          guide: (id: string) =>
            id === 'x.guide' ? { id, title: 'Guida', text: 'Testo', related: [] } : undefined,
        },
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.spec.set(spec);
  fixture.componentInstance.results.set(results);
  fixture.componentInstance.model.set(model);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    host: fixture.componentInstance,
    root,
    filters,
    saved,
    /** The rows of the table of the chart (always in the page for screen readers). */
    chartRows: () =>
      [...root.querySelectorAll('fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.textContent!.trim()),
      ),
    /** The rows of the table of the section. */
    tableRows: () =>
      [...root.querySelectorAll('fc-stats-table tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.textContent!.trim()),
      ),
    footer: () =>
      [...(root.querySelector('fc-stats-table tfoot tr')?.children ?? [])].map((cell) =>
        cell.textContent!.trim(),
      ),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** While the extraction runs the card shows it, and keeps its data (hidden). */
function expectWaiting(root: HTMLElement) {
  expect(root.querySelector('fc-stats-extraction-status')).not.toBeNull();
  expect(root.querySelector<HTMLElement>('.data')!.hidden).toBe(true);
}

const TABLE: Spec = {
  kind: 'table',
  id: 'places',
  title: 'PLACES',
  query: 'places',
  columns: ['place', 'salesCount', 'revenue'],
  chart: { kind: 'bar-horizontal', measure: 'revenue' },
};

describe('StatsSection, a table', () => {
  const RESULTS = {
    places: statsResult(
      [
        { place: 'p1', salesCount: 3, revenue: 30 },
        { place: 'p2', salesCount: 1, revenue: null },
      ],
      { salesCount: 4, revenue: 30 },
    ),
  };

  it('is named by its title and draws the headers, the rows and the totals line', () => {
    const { root, tableRows, footer } = render(TABLE, RESULTS);
    const heading = root.querySelector('h2')!;
    expect(heading.textContent).toBe('PLACES');
    expect(root.querySelector('section')!.getAttribute('aria-labelledby')).toBe(heading.id);
    expect([...root.querySelectorAll('fc-stats-table thead th')].map((h) => h.textContent)).toEqual(
      [
        'STATS.COLUMN.place',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.revenue',
        'STATS.COLUMN.mainShare',
      ],
    );
    expect(tableRows()).toEqual([
      ['place=p1', 'salesCount:3', 'revenue:30', '100%'],
      ['place=p2', 'salesCount:1', 'revenue:0', '0%'],
    ]);
    expect(footer()).toEqual(['STATS.TOTAL', 'salesCount:4', 'revenue:30', '100%']);
  });

  it('draws the chart of the measure over the first dimension', () => {
    const { chartRows, root } = render(TABLE, RESULTS);
    expect(root.querySelector('fc-chart')).not.toBeNull();
    expect(chartRows()).toEqual([
      ['place=p1', 'revenue:30'],
      ['place=p2', 'revenue:0'],
    ]);
  });

  it('shows no totals where the answer has none, and 0 for the measures it left out', () => {
    const { footer } = render(TABLE, { places: statsResult([], {}) });
    expect(footer()).toEqual([]);
  });

  it('blanks the dimensions after the first in the totals line', () => {
    const { footer } = render(
      { ...TABLE, columns: ['place', 'documentType', 'revenue'], chart: undefined },
      {
        places: statsResult([{ place: 'p1', documentType: 'invoice', revenue: 5 }], { revenue: 5 }),
      },
    );
    expect(footer()).toEqual(['STATS.TOTAL', '', 'revenue:5', '100%']);
  });

  it('hides the table when only the chart is wanted, and has no chart when none is asked', () => {
    const only = render({ ...TABLE, table: false }, RESULTS);
    expect(only.root.querySelector('fc-stats-table')).toBeNull();
    expect(only.root.querySelector('fc-chart')).not.toBeNull();
    TestBed.resetTestingModule();
    const plain = render({ ...TABLE, chart: undefined }, RESULTS);
    expect(plain.root.querySelector('fc-chart')).toBeNull();
    expect(plain.root.querySelector('fc-stats-table')).not.toBeNull();
  });

  it('is empty before there is an answer, and shows the extraction while it runs', () => {
    const { host, fixture, root } = render(TABLE);
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
    expect(root.querySelector('fc-stats-extraction-status')).toBeNull();
    expect(root.querySelector<HTMLElement>('.data')!.hidden).toBe(false);
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    expect(root.querySelector('fc-stats-table')).not.toBeNull();
    expect(root.querySelector('fc-chart')).not.toBeNull();
  });

  it('starts a chart by hour at the opening of the store and fills the 24 hours', () => {
    const hours: Spec = {
      ...TABLE,
      columns: ['hour', 'revenue'],
      chart: { kind: 'line', measure: 'revenue' },
    };
    const results = {
      places: statsResult(
        [
          { hour: 5, revenue: 10 },
          { hour: 0, revenue: 7 },
        ],
        { revenue: 17 },
      ),
    };
    const { host, fixture, chartRows } = render(hours, results);
    host.startHour.set('05:00');
    fixture.detectChanges();
    const rows = chartRows();
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual(['hour=5', 'revenue:10']);
    expect(rows[1]).toEqual(['hour=6', 'revenue:0']);
    expect(rows[19]).toEqual(['hour=0', 'revenue:7']);
    expect(rows[23]).toEqual(['hour=4', 'revenue:0']);
  });

  it('keeps the rows of the server for a chart by hour without a start, or without rows', () => {
    const hours: Spec = {
      ...TABLE,
      columns: ['hour', 'revenue'],
      chart: { kind: 'line', measure: 'revenue' },
    };
    const some = render(hours, { places: statsResult([{ hour: 9, revenue: 1 }], { revenue: 1 }) });
    expect(some.chartRows()).toEqual([['hour=9', 'revenue:1']]);
    TestBed.resetTestingModule();
    const none = render(hours, { places: statsResult([], {}) });
    none.host.startHour.set('05:00');
    none.fixture.detectChanges();
    expect(none.chartRows()).toEqual([]);
  });
});

describe('StatsSection, a table with columns from another query', () => {
  const JOINED: Spec = {
    ...TABLE,
    columns: ['place', 'revenue', 'creditNotesAmount'],
    join: {
      query: 'notes',
      dimension: 'place',
      measures: ['creditNotesAmount'],
      title: 'NOTES',
    },
  };

  it('takes them from the row of the other answer of the same store, 0 where it has none', () => {
    const { tableRows, footer } = render(JOINED, {
      places: statsResult(
        [
          { place: 'p1', revenue: 30 },
          { place: 'p2', revenue: 10 },
        ],
        { revenue: 40 },
      ),
      notes: statsResult([{ place: 'p1', creditNotesAmount: 5 }], { creditNotesAmount: 5 }),
    });
    expect(tableRows()).toEqual([
      ['place=p1', 'revenue:30', '75%', 'creditNotesAmount:5'],
      ['place=p2', 'revenue:10', '25%', 'creditNotesAmount:0'],
    ]);
    expect(footer()).toEqual(['STATS.TOTAL', 'revenue:40', '100%', 'creditNotesAmount:5']);
  });

  it('adds the stores that only have rows in the other answer, and works without the first rows', () => {
    const { tableRows, footer } = render(JOINED, {
      places: statsResult([{ place: 'p1', revenue: 30 }], { revenue: 30 }),
      notes: statsResult(
        [
          { place: 'p1', creditNotesAmount: 1 },
          { place: 'p9', creditNotesAmount: 8 },
        ],
        { creditNotesAmount: 9 },
      ),
    });
    expect(tableRows()).toEqual([
      ['place=p1', 'revenue:30', '100%', 'creditNotesAmount:1'],
      ['place=p9', 'revenue:0', '0%', 'creditNotesAmount:8'],
    ]);
    expect(footer()).toEqual(['STATS.TOTAL', 'revenue:30', '100%', 'creditNotesAmount:9']);
  });

  it('joins rows without a value of the dimension to each other', () => {
    const { tableRows } = render(JOINED, {
      places: statsResult([{ revenue: 3 }], { revenue: 3 }),
      notes: statsResult([{ creditNotesAmount: 2 }], { creditNotesAmount: 2 }),
    });
    expect(tableRows()).toEqual([['place=', 'revenue:3', '100%', 'creditNotesAmount:2']]);
  });

  it('is empty while the answers are missing', () => {
    const { root } = render(JOINED, null);
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const only = render(JOINED, { places: statsResult([], {}) });
    expect(only.root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
  });
});

describe('StatsSection, a table with columns summed from another query', () => {
  const SUMMED: Spec = {
    ...TABLE,
    columns: ['place', 'salesCount', 'averageTicket', 'revenue'],
    join: {
      query: 'types',
      dimension: 'place',
      measures: ['salesCount', 'averageTicket'],
      title: 'TYPES',
      sum: true,
    },
  };

  it('sums the rows of each store exactly and computes the ticket over the sums, the totals too', () => {
    const { tableRows, footer } = render(SUMMED, {
      places: statsResult(
        [
          { place: 'p1', revenue: 30.3 },
          { place: 'p2', revenue: 10 },
          { place: null, revenue: 2 },
        ],
        { revenue: 42.3 },
      ),
      types: statsResult(
        [
          { place: 'p1', placeLabel: 'Roma', salesCount: 1, averageTicket: 10.1, revenue: 10.1 },
          { place: 'p1', placeLabel: 'Roma', salesCount: 2, averageTicket: 10.1, revenue: 20.2 },
          { place: null, salesCount: 1, averageTicket: 2, revenue: 2 },
          { place: 'p9', salesCount: 2, averageTicket: 8, revenue: 16 },
        ],
        { salesCount: 6, averageTicket: 1, revenue: 61.5 },
      ),
    });
    // A store the other query lacks has nothing; a store only the other query has is left out.
    expect(tableRows()).toEqual([
      ['place=p1', 'salesCount:3', 'averageTicket:10.1', 'revenue:30.3', '72%'],
      ['place=p2', 'salesCount:0', 'averageTicket:0', 'revenue:10', '24%'],
      ['place=', 'salesCount:1', 'averageTicket:2', 'revenue:2', '5%'],
    ]);
    expect(footer()).toEqual([
      'STATS.TOTAL',
      'salesCount:6',
      'averageTicket:10.25',
      'revenue:42.3',
      '100%',
    ]);
  });

  it('sums only the counts when the ticket is not asked, and has no ticket over no sale', () => {
    const { tableRows, footer } = render(
      {
        ...SUMMED,
        columns: ['place', 'salesCount', 'revenue'],
        join: { ...SUMMED.join!, measures: ['salesCount'] },
      },
      {
        places: statsResult([{ place: 'p1', revenue: 5 }], { revenue: 5 }),
        types: statsResult(
          [
            { place: 'p1', salesCount: 1 },
            { place: 'p1', salesCount: 1 },
          ],
          { salesCount: 2 },
        ),
      },
    );
    expect(tableRows()).toEqual([['place=p1', 'salesCount:2', 'revenue:5', '100%']]);
    expect(footer()).toEqual(['STATS.TOTAL', 'salesCount:2', 'revenue:5', '100%']);
    TestBed.resetTestingModule();
    const none = render(SUMMED, {
      places: statsResult([{ place: 'p1', revenue: 0 }], { revenue: 0 }),
      types: statsResult([], {}),
    });
    expect(none.footer()).toEqual([
      'STATS.TOTAL',
      'salesCount:0',
      'averageTicket:0',
      'revenue:0',
      '–',
    ]);
  });
});

describe('StatsSection, a note on a row', () => {
  const METHODS: Spec = {
    ...TABLE,
    columns: ['paymentChannel', 'paymentAmount'],
    query: 'methods',
    rowNote: { value: 'unpaid', note: 'UNPAID' },
  };

  it('says what a row is when the table has it, and nothing when it has not', () => {
    const { root } = render(METHODS, {
      methods: statsResult(
        [
          { paymentChannel: 'cash', paymentAmount: 10 },
          { paymentChannel: 'unpaid', paymentAmount: 3 },
        ],
        { paymentAmount: 13 },
      ),
    });
    expect([...root.querySelectorAll('.note')].map((note) => note.textContent)).toEqual(['UNPAID']);
    TestBed.resetTestingModule();
    const without = render(METHODS, {
      methods: statsResult([{ paymentChannel: 'cash', paymentAmount: 10 }], { paymentAmount: 10 }),
    });
    expect(without.root.querySelector('.note')).toBeNull();
  });
});

describe('StatsSection, a summary', () => {
  const SUMMARY: Spec = {
    kind: 'summary',
    id: 'excluded',
    title: 'EXCLUDED',
    note: 'NOTE',
    counts: true,
    rows: [
      { label: 'NOTES', query: 'docs', count: 'creditNotesCount', amount: 'creditNotesAmount' },
      { label: 'ONLY_AMOUNT', query: 'sales', amount: 'refundAmount' },
      { label: 'ALL', query: 'sales', count: 'refundCount', amount: 'refundAmount', total: true },
    ],
    export: [],
  };
  const RESULTS = {
    docs: statsResult([], { creditNotesCount: 2, creditNotesAmount: 40 }),
    sales: statsResult([], { refundCount: 1, refundAmount: 6 }),
  };

  it('has a line per measure, the note, and the line that sums up as totals', () => {
    const { root, tableRows, footer } = render(SUMMARY, RESULTS);
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    expect([...root.querySelectorAll('fc-stats-table thead th')].map((h) => h.textContent)).toEqual(
      ['STATS.SUMMARY.ITEM', 'STATS.SUMMARY.COUNT', 'STATS.SUMMARY.AMOUNT'],
    );
    expect(tableRows()).toEqual([
      ['NOTES', 'creditNotesCount:2', 'creditNotesAmount:40'],
      ['ONLY_AMOUNT', '–', 'refundAmount:6'],
    ]);
    expect(footer()).toEqual(['ALL', 'refundCount:1', 'refundAmount:6']);
  });

  it('can do without the count column, the note and the totals line, and shows 0 without an answer', () => {
    const { root, tableRows, footer } = render({
      ...SUMMARY,
      note: undefined,
      counts: false,
      rows: [{ label: 'ROW', query: 'sales', amount: 'refundAmount' }],
    });
    expect(root.querySelector('.note')).toBeNull();
    expect([...root.querySelectorAll('fc-stats-table thead th')].map((h) => h.textContent)).toEqual(
      ['STATS.SUMMARY.ITEM', 'STATS.SUMMARY.AMOUNT'],
    );
    expect(tableRows()).toEqual([['ROW', 'refundAmount:0']]);
    expect(footer()).toEqual([]);
  });
});

describe('StatsSection, big numbers', () => {
  const KPI: Spec = {
    kind: 'kpi',
    id: 'kpi',
    title: 'KPI',
    query: 'kpi',
    measures: ['revenue', 'covers'],
  };

  it('shows each measure with its label and its total', () => {
    const { root } = render(KPI, { kpi: statsResult([], { revenue: 120.5, covers: 8 }) });
    const terms = [...root.querySelectorAll('dt')].map((dt) => dt.textContent);
    const values = [...root.querySelectorAll('dd')].map((dd) => dd.textContent);
    expect(terms).toEqual(['STATS.COLUMN.revenue', 'STATS.COLUMN.covers']);
    expect(values).toEqual(['revenue:120.5', 'covers:8']);
  });

  it('shows 0 for what is empty or null, also before any answer', () => {
    const { root, host, fixture } = render(KPI, { kpi: statsResult([], { revenue: null }) });
    expect([...root.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual([
      'revenue:0',
      'covers:0',
    ]);
    host.results.set(null);
    fixture.detectChanges();
    expect([...root.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual([
      'revenue:0',
      'covers:0',
    ]);
  });

  it('shows the extraction while it runs', () => {
    const { root, host, fixture } = render(KPI);
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
  });

  it('does not draw a table or a chart', () => {
    const { root } = render(KPI);
    expect(root.querySelector('fc-stats-table')).toBeNull();
    expect(root.querySelector('fc-chart')).toBeNull();
  });
});

describe('StatsSection, more on tables', () => {
  it('shows the note under the title', () => {
    const { root } = render({ ...TABLE, note: 'NOTE' }, { places: statsResult([], {}) });
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    TestBed.resetTestingModule();
    expect(render(TABLE).root.querySelector('.note')).toBeNull();
  });

  it('puts the rows outside every time slot last', () => {
    const spec: Spec = {
      ...TABLE,
      columns: ['timeSlot', 'revenue'],
      chart: { kind: 'bar', measure: 'revenue' },
    };
    const { tableRows } = render(spec, {
      places: statsResult(
        [
          { timeSlot: null, revenue: 1 },
          { timeSlot: '00:00-06:00', revenue: 2 },
          { timeSlot: '06:00-12:00', revenue: 3 },
        ],
        { revenue: 6 },
      ),
    });
    expect(tableRows()).toEqual([
      ['timeSlot=00:00-06:00', 'revenue:2', '33%'],
      ['timeSlot=06:00-12:00', 'revenue:3', '50%'],
      ['timeSlot=', 'revenue:1', '17%'],
    ]);
  });

  it('fills the 24 hours of the table too, from the opening, and keeps the rows of the server without one', () => {
    const spec: Spec = { ...TABLE, columns: ['hour', 'revenue'], chart: undefined };
    const results = {
      places: statsResult(
        [
          { hour: 5, revenue: 10 },
          { hour: 0, revenue: 7 },
        ],
        { revenue: 17 },
      ),
    };
    const filled = render(spec, results);
    filled.host.startHour.set('05:00');
    filled.fixture.detectChanges();
    const rows = filled.tableRows();
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual(['hour=5', 'revenue:10', '59%']);
    expect(rows[1]).toEqual(['hour=6', 'revenue:0', '0%']);
    expect(rows[19]).toEqual(['hour=0', 'revenue:7', '41%']);
    expect(filled.footer()).toEqual(['STATS.TOTAL', 'revenue:17', '100%']);
    TestBed.resetTestingModule();
    expect(render(spec, results).tableRows()).toHaveLength(2);
  });
});

describe('StatsSection, a pivot', () => {
  const PIVOT: Spec = {
    kind: 'pivot',
    id: 'pivot',
    title: 'PIVOT',
    note: 'NOTE',
    query: 'q',
    rows: 'paymentChannel',
    columns: 'documentType',
    measure: 'paymentAmount',
    rowValues: ['cash', 'electronic'],
    columnValues: ['receipt', 'invoice'],
  };
  const RESULTS = {
    q: statsResult(
      [
        { paymentChannel: 'cash', documentType: 'receipt', paymentAmount: 10 },
        { paymentChannel: 'cash', documentType: 'receipt', paymentAmount: 5 },
        { paymentChannel: 'cash', documentType: 'quote', paymentAmount: 2 },
        { paymentChannel: 'tickets', documentType: 'invoice', paymentAmount: null },
        { paymentChannel: 'tickets', documentType: 'receipt', paymentAmount: 4 },
      ],
      { paymentAmount: 21 },
    ),
  };

  it('has the fixed rows and columns, the others after them, and the sums of rows and columns', () => {
    const { root, tableRows, footer } = render(PIVOT, RESULTS);
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    expect([...root.querySelectorAll('fc-stats-table thead th')].map((h) => h.textContent)).toEqual(
      [
        'STATS.COLUMN.paymentChannel',
        'documentType=receipt',
        'documentType=invoice',
        'documentType=quote',
        'STATS.TOTAL',
      ],
    );
    expect(tableRows()).toEqual([
      [
        'paymentChannel=cash',
        'paymentAmount:15',
        'paymentAmount:0',
        'paymentAmount:2',
        'paymentAmount:17',
      ],
      [
        'paymentChannel=electronic',
        'paymentAmount:0',
        'paymentAmount:0',
        'paymentAmount:0',
        'paymentAmount:0',
      ],
      [
        'paymentChannel=tickets',
        'paymentAmount:4',
        'paymentAmount:0',
        'paymentAmount:0',
        'paymentAmount:4',
      ],
    ]);
    expect(footer()).toEqual([
      'STATS.TOTAL',
      'paymentAmount:19',
      'paymentAmount:0',
      'paymentAmount:2',
      'paymentAmount:21',
    ]);
  });

  it('is empty without rows, with no note when there is none, and shows the extraction while it runs', () => {
    const { root, host, fixture } = render(
      { ...PIVOT, note: undefined },
      { q: statsResult([], {}) },
    );
    expect(root.querySelector('.note')).toBeNull();
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    TestBed.resetTestingModule();
    expect(render(PIVOT).root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
  });

  it('shows a value the server left empty as an empty text', () => {
    const { tableRows } = render(PIVOT, {
      q: statsResult(
        [
          { paymentChannel: 'cash', paymentAmount: 1 },
          { documentType: 'invoice', paymentAmount: 2 },
        ],
        {},
      ),
    });
    expect(tableRows()[0].slice(0, 4)).toEqual([
      'paymentChannel=cash',
      'paymentAmount:0',
      'paymentAmount:0',
      'paymentAmount:1',
    ]);
  });
});

describe('StatsSection, a heat map', () => {
  const HEAT: Spec = {
    kind: 'heatmap',
    id: 'heat',
    title: 'HEAT',
    query: 'q',
    measures: ['revenue', 'salesCount'],
  };
  // what the view weekdayHourHeat derives from a sale at 05:00 on Monday and one at 00:00 on Sunday:
  // the hours with data are the ones from 00:00 to 05:00
  const grid = (monday: number, sunday: number) =>
    Array.from({ length: 7 }, (_, weekday) =>
      Array.from({ length: 6 }, (_, hour) =>
        weekday === 0 && hour === 5 ? monday : weekday === 6 && hour === 0 ? sunday : null,
      ),
    );
  const MODEL = {
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    hours: [0, 1, 2, 3, 4, 5],
    cells: { revenue: grid(10, 4), salesCount: grid(2, 1) },
  } as unknown as HeatResult;

  it('draws a row per weekday, Monday first, and the hours with data, a cell without data empty', () => {
    const { chartRows, root } = render(HEAT, null, [], MODEL);
    expect(
      [...root.querySelectorAll('fc-chart thead th')].map((h) => h.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', ...[1, 2, 3, 4, 5, 6, 7].map((day) => `weekday=${day}`)]);
    const rows = chartRows();
    // From 00:00 (after the longest stretch with no data, 06:00 to 23:00) to 05:00.
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual(['hour=0', ...Array(6).fill('–'), 'revenue:4']);
    expect(rows[5]).toEqual(['hour=5', 'revenue:10', ...Array(6).fill('–')]);
  });

  it('draws the measure the user picks in the actions, and tells the page', () => {
    const { fixture, chartRows, root, host } = render(HEAT, null, [], MODEL);
    const control = root.querySelector('.actions .stats-control')!;
    expect(control.textContent).toContain('STATS.HEATMAP.MEASURE');
    const select = control.querySelector('select')!;
    expect([...select.options].map((option) => option.value)).toEqual(['revenue', 'salesCount']);
    expect(select.value).toBe('revenue');
    select.value = 'salesCount';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(chartRows()[5]).toEqual(['hour=5', 'salesCount:2', ...Array(6).fill('–')]);
    expect(host.events).toEqual(['choice:salesCount']);
  });

  it('draws the measure the page keeps, its first one for a measure it does not have', () => {
    const { fixture, chartRows, host, root } = render(HEAT, null, [], MODEL);
    host.choice.set('salesCount');
    fixture.detectChanges();
    expect(chartRows()[5]).toEqual(['hour=5', 'salesCount:2', ...Array(6).fill('–')]);
    expect(root.querySelector<HTMLSelectElement>('.stats-control select')!.value).toBe(
      'salesCount',
    );
    host.choice.set('covers');
    fixture.detectChanges();
    expect(chartRows()[5][1]).toBe('revenue:10');
  });

  describe('the days read', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // 20 November, 00:30 in Rome (still the 19th in UTC).
      vi.setSystemTime(new Date('2026-11-19T23:30:00Z'));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('says when the period has too few days for each weekday to be read more than once', () => {
      const { fixture, host, root } = render(HEAT, null, [], MODEL);
      const notes = () => [...root.querySelectorAll('.note')].map((note) => note.textContent);
      expect(notes()).toEqual([]);
      host.days.set({ from: '2026-11-01', to: '2026-11-07' });
      fixture.detectChanges();
      expect(notes()).toEqual(['STATS.HEATMAP.FEW_DAYS {"days":7}']);
      host.days.set({ from: '2026-11-01', to: '2026-11-14' });
      fixture.detectChanges();
      expect(notes()).toEqual([]);
    });

    it('counts only the days of a period in progress that have begun, in the time zone of the answer', () => {
      const { fixture, host, root } = render(HEAT, null, [], MODEL);
      const notes = () => [...root.querySelectorAll('.note')].map((note) => note.textContent);
      host.days.set({ from: '2026-11-10', to: '2026-12-31' });
      fixture.detectChanges();
      expect(notes()).toEqual(['STATS.HEATMAP.FEW_DAYS {"days":11}']);
      host.timezone.set('UTC');
      fixture.detectChanges();
      expect(notes()).toEqual(['STATS.HEATMAP.FEW_DAYS {"days":10}']);
      // A period that has not begun has no data to warn about, nor does an answer without a time zone.
      host.days.set({ from: '2026-12-01', to: '2026-12-31' });
      fixture.detectChanges();
      expect(notes()).toEqual([]);
      host.days.set({ from: '2026-11-10', to: '2026-12-31' });
      host.timezone.set(null);
      fixture.detectChanges();
      expect(notes()).toEqual([]);
    });
  });

  it('offers no picker for a single measure, and shows no drawing without rows', () => {
    const { root } = render({ ...HEAT, measures: ['revenue'] as const }, null, [], MODEL);
    expect(root.querySelector('.stats-control')).toBeNull();
    TestBed.resetTestingModule();
    const empty = render(HEAT, null, [], {
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      hours: [],
      cells: { revenue: grid(0, 0).map(() => []) },
    });
    expect(empty.root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    expect(render(HEAT).root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('keeps the chart, hidden, while the extraction runs', () => {
    const { host, fixture, root } = render(HEAT, null, [], MODEL);
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    expect(root.querySelector('fc-chart')).not.toBeNull();
  });
});

describe('StatsSection, products and operators', () => {
  const PRODUCTS: Spec = {
    kind: 'table',
    id: 'products',
    title: 'PRODUCTS',
    query: 'products',
    columns: ['productCode', 'product', 'quantity', 'averagePrice', 'lineRevenue'],
  };

  it('shows the code of a product as text, the computed columns from the measures of the row and of the totals', () => {
    const { tableRows, footer } = render(PRODUCTS, {
      products: statsResult(
        [
          { product: 'a', productCode: '001', quantity: 2, lineRevenue: 10 },
          { product: 'b', quantity: 1, lineRevenue: 3 },
        ],
        { quantity: 3, lineRevenue: 13 },
      ),
    });
    expect(tableRows()).toEqual([
      ['001', 'product=a', 'quantity:2', '67%', 'averagePrice~10/2', 'lineRevenue:10'],
      ['', 'product=b', 'quantity:1', '33%', 'averagePrice~3/1', 'lineRevenue:3'],
    ]);
    expect(footer()).toEqual([
      'STATS.TOTAL',
      '',
      'quantity:3',
      '100%',
      'averagePrice~13/3',
      'lineRevenue:13',
    ]);
  });

  describe('the operators hidden from the statistics', () => {
    const SENT: Spec = {
      kind: 'table',
      id: 'sent',
      title: 'SENT',
      query: 'sent',
      columns: ['sentBy', 'place', 'quantity', 'averagePrice', 'lineRevenue'],
      hidden: 'sentBy',
      open: true,
      chart: { kind: 'bar', measure: 'lineRevenue' },
    };
    const RESULTS = {
      sent: statsResult(
        [
          { sentBy: 'u1', place: 'p1', placeLabel: 'Roma', quantity: 1, lineRevenue: 4 },
          {
            sentBy: 'h1',
            sentByHidden: true,
            place: 'p1',
            placeLabel: 'Roma',
            quantity: 2,
            lineRevenue: 6,
          },
          {
            sentBy: 'h2',
            sentByHidden: true,
            place: 'p1',
            placeLabel: 'Roma',
            quantity: 1,
            lineRevenue: 2,
          },
          { sentBy: 'h2', sentByHidden: true, place: 'p2', quantity: 5, lineRevenue: 1 },
          { sentBy: 'u2', sentByHidden: false, place: 'p2', quantity: 1, lineRevenue: 1 },
          { sentBy: 'h3', sentByHidden: true, quantity: 1, lineRevenue: 1 },
          { sentBy: null, place: 'p2', quantity: 1, lineRevenue: 1 },
          { sentBy: OTHERS, place: 'p2', quantity: 1, lineRevenue: 1 },
        ],
        { quantity: 13, lineRevenue: 16 },
      ),
    };

    it('sums them in one row per value of the other dimensions, after the others, and the totals stay the server ones', () => {
      const { tableRows, footer, chartRows } = render(SENT, RESULTS);
      expect(tableRows().map((row) => row.slice(0, 2))).toEqual([
        ['sentBy=u1', 'place=p1'],
        ['sentBy=u2', 'place=p2'],
        ['sentBy=', 'place=p2'],
        ['sentBy=__others__', 'place=p2'],
        ['sentBy=__hidden__', 'place=p1'],
        ['sentBy=__hidden__', 'place=p2'],
        ['sentBy=__hidden__', 'place='],
      ]);
      expect(tableRows()[4]).toEqual([
        'sentBy=__hidden__',
        'place=p1',
        'quantity:3',
        'averagePrice~8/3',
        'lineRevenue:8',
        '50%',
      ]);
      expect(tableRows()[5].slice(2)).toEqual([
        'quantity:5',
        'averagePrice~1/5',
        'lineRevenue:1',
        '6%',
      ]);
      expect(footer()).toEqual([
        'STATS.TOTAL',
        '',
        'quantity:13',
        'averagePrice~16/13',
        'lineRevenue:16',
        '100%',
      ]);
      expect(chartRows()).toHaveLength(7);
    });

    it('opens the rows that have an operator, not the null one, the others row and the hidden ones', () => {
      const { root, host } = render(SENT, RESULTS);
      const buttons = [
        ...root.querySelectorAll<HTMLButtonElement>('fc-stats-table tbody th button'),
      ];
      expect(buttons.map((button) => button.textContent!.trim())).toEqual([
        'sentBy=u1',
        'sentBy=u2',
      ]);
      buttons[1].click();
      expect(host.opened).toEqual(['u2']);
    });
  });

  it('says what the row of the amount not spread on products is, only when it is there', () => {
    const { root, fixture, host } = render(PRODUCTS, {
      products: statsResult(
        [
          { product: 'a', quantity: 1, lineRevenue: 2 },
          { product: 'code:000-unallocated', quantity: 0, lineRevenue: 5 },
        ],
        {},
      ),
    });
    expect(root.querySelector('.note')!.textContent).toBe('STATS.PRODUCT.UNALLOCATED_NOTE');
    host.results.set({
      products: statsResult([{ product: 'a', quantity: 1, lineRevenue: 2 }], {}),
    });
    fixture.detectChanges();
    expect(root.querySelector('.note')).toBeNull();
  });

  it('has no row to open unless the block says so', () => {
    const { root } = render(
      { ...PRODUCTS, columns: ['product', 'quantity'] },
      { products: statsResult([{ product: 'a', quantity: 1 }], {}) },
    );
    expect(root.querySelector('fc-stats-table tbody th button')).toBeNull();
  });
});

describe('StatsSection, the tree of the categories', () => {
  it('draws the tree of the catalog under the title and note, and passes up the category the user opens', () => {
    const charts = fakeChartRuntime();
    TestBed.configureTestingModule({
      providers: [
        charts.provider,
        { provide: StatsFormat, useValue: FORMAT },
        { provide: StatsFilters, useValue: fakeFilters() },
        { provide: StatsExportApi, useValue: {} },
        {
          provide: StatsCatalog,
          useValue: {
            nodes: () => [
              {
                id: 'c1',
                name: 'Bibite',
                parentId: null,
                position: null,
                enabled: true,
                children: [],
              },
            ],
            loading: () => false,
            compress: () => false,
          },
        },
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.spec.set({
      kind: 'categoryTree',
      id: 'tree',
      title: 'TREE',
      note: 'NOTE',
      query: 'tree',
    });
    fixture.detectChanges();
    fixture.componentInstance.spec.set({
      kind: 'categoryTree',
      id: 'tree',
      title: 'TREE',
      query: 'tree',
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.note')).toBeNull();
    fixture.componentInstance.spec.set({
      kind: 'categoryTree',
      id: 'tree',
      title: 'TREE',
      note: 'NOTE',
      query: 'tree',
    });
    fixture.componentInstance.results.set({
      tree: statsResult([{ category: 'c1', categoryLevel: 0, quantity: 2, lineRevenue: 8 }], {}),
    });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h2')!.textContent).toBe('TREE');
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    root.querySelector<HTMLButtonElement>('fc-stats-category-tree tbody .link')!.click();
    expect(fixture.componentInstance.opened).toEqual(['c1']);
  });
});

describe('StatsSection, customers', () => {
  const CUSTOMERS: Spec = {
    kind: 'table',
    id: 'customers',
    title: 'CUSTOMERS',
    query: 'customers',
    columns: ['customer', 'revenue', 'revenueShare'],
  };
  const ROWS: StatsRow[] = [
    { customer: null, salesCount: 90, revenue: 800 },
    { customer: 'c1', customerLabel: 'Rossi', salesCount: 6, revenue: 120 },
    { customer: 'unregistered', salesCount: 3, revenue: 50 },
    { customer: 'c2', customerLabel: 'Bianchi', salesCount: 1, revenue: 30 },
    { customer: OTHERS, salesCount: 0, revenue: 0 },
  ];

  it('shows the share of the sold of each row over the sold of the answer, and of the totals', () => {
    const { tableRows, footer } = render(CUSTOMERS, {
      customers: statsResult(ROWS.slice(1, 2), { revenue: 800 }),
    });
    expect(tableRows()).toEqual([['customer=c1', 'revenue:120', '15%']]);
    expect(footer()).toEqual(['STATS.TOTAL', 'revenue:800', '100%']);
  });

  it('has a dash for the share when nothing was sold', () => {
    const { tableRows, footer } = render(CUSTOMERS, {
      customers: statsResult([{ customer: 'c1', revenue: 0 }], {}),
    });
    expect(tableRows()).toEqual([['customer=c1', 'revenue:0', '–']]);
    expect(footer()).toEqual(['STATS.TOTAL', 'revenue:0', '–']);
  });

  describe('a ranking', () => {
    const TOP: Spec = {
      kind: 'table',
      id: 'top',
      title: 'TOP',
      query: 'customers',
      columns: ['customer', 'revenue'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      table: false,
      ranked: 2,
    };

    it('leaves out the sales with no customer, the unregistered ones and the others, and keeps the first rows', () => {
      const { chartRows } = render(TOP, {
        customers: statsResult([...ROWS, { customer: 'c3', revenue: 5 }], { revenue: 1000 }),
      });
      expect(chartRows()).toEqual([
        ['customer=c1', 'revenue:120'],
        ['customer=c2', 'revenue:30'],
      ]);
    });
  });

  describe('the figures', () => {
    const FIGURES: Spec = {
      kind: 'customerFigures',
      id: 'figures',
      title: 'FIGURES',
      query: 'customers',
      distinct: 'distinct',
    };
    const values = (root: HTMLElement) =>
      [...root.querySelectorAll('dd')].map((dd) => dd.textContent);

    it('shows the distinct customers, the sold with a customer and its average ticket', () => {
      const { root } = render(FIGURES, {
        distinct: statsResult([], { customersCount: 2 }),
        customers: statsResult(ROWS, { salesCount: 100, revenue: 1000 }),
      });
      expect([...root.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
        'STATS.COLUMN.customersCount',
        'STATS.CUSTOMERS.FIGURE.REVENUE',
        'STATS.CUSTOMERS.FIGURE.AVERAGE_TICKET',
      ]);
      expect(values(root)).toEqual(['#2', '€200', '€20']);
    });

    it('shows dashes for what the rows cannot tell, and the extraction while it runs', () => {
      const { root, host, fixture } = render(FIGURES, {
        distinct: statsResult([], { customersCount: 2 }),
        customers: statsResult(ROWS.slice(1), { salesCount: 100, revenue: 1000 }, true),
      });
      expect(values(root)).toEqual([
        '#2',
        '–STATS.CARD.NOT_AVAILABLE',
        '–STATS.CARD.NOT_AVAILABLE',
      ]);
      host.loading.set(true);
      fixture.detectChanges();
      expectWaiting(root);
    });
  });
});

describe('StatsSection, the balance of the games', () => {
  const BALANCE: Spec = {
    kind: 'winsBalance',
    id: 'balance',
    title: 'BALANCE',
    note: 'NOTE',
    sold: 'sold',
    soldTypes: 'soldTypes',
    query: 'wins',
  };
  // what the view gamesBalance derives (the service makes the sums and the lines)
  const MODEL: BalanceResult = {
    lines: [
      {
        key: 'g1',
        product: { product: 'g1' },
        winProduct: { winProduct: 'g1' },
        soldAmount: 300,
        winsCount: 2,
        winsAmount: 40,
      },
      {
        key: 'g2',
        product: { product: 'g2' },
        winProduct: null,
        soldAmount: 200,
        winsCount: 0,
        winsAmount: 0,
      },
      {
        key: '__none__',
        product: null,
        winProduct: { winProduct: null },
        soldAmount: 0,
        winsCount: 1,
        winsAmount: 10,
      },
    ],
    soldTotal: 500,
    winsCountTotal: 3,
    winsAmountTotal: 50,
    soldTruncated: false,
    winsTruncated: false,
  };

  it('has a row per game with what it sold, paid and the balance, the winnings with no game last, and the totals', () => {
    const { root, tableRows, footer } = render(BALANCE, null, [], MODEL);
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    expect([...root.querySelectorAll('fc-stats-table thead th')].map((h) => h.textContent)).toEqual(
      [
        'STATS.COLUMN.winProduct',
        'STATS.COLUMN.lineRevenue',
        'STATS.COLUMN.winsCount',
        'STATS.COLUMN.winsAmount',
        'STATS.COLUMN.balance',
      ],
    );
    expect(tableRows()).toEqual([
      ['product=g1', '€300', '#2', '€40', '€260'],
      ['product=g2', '€200', '#0', '€0', '€200'],
      ['winProduct=', '€0', '#1', '€10', '€-10'],
    ]);
    expect(footer()).toEqual(['STATS.TOTAL', '€500', '#3', '€50', '€450']);
    expect(root.textContent).not.toContain('STATS.SECTION.WINS_CUT');
  });

  it('names a game that only has winnings from them, and says when the sold rows were cut', () => {
    const { root, tableRows } = render({ ...BALANCE, note: undefined }, null, [], {
      lines: [
        {
          key: 'g9',
          product: null,
          winProduct: { winProduct: 'g9' },
          soldAmount: 0,
          winsCount: 1,
          winsAmount: 5,
        },
      ],
      soldTotal: 0,
      winsCountTotal: 0,
      winsAmountTotal: 0,
      soldTruncated: true,
      winsTruncated: false,
    });
    expect(root.querySelector('.note')!.textContent).toBe('STATS.SECTION.WINS_CUT');
    expect(tableRows()).toEqual([['winProduct=g9', '€0', '#1', '€5', '€-5']]);
  });

  it('is empty without winnings and without games', () => {
    const { root } = render(BALANCE, null);
    expect(root.querySelector('fc-empty-state')).not.toBeNull();
  });
});

describe('StatsSection, a moving average on a series by day', () => {
  const DAILY: Spec = {
    kind: 'table',
    id: 'daily',
    title: 'DAILY',
    query: 'daily',
    columns: ['day', 'revenue'],
    chart: { kind: 'line', measure: 'revenue', movingAverage: 7 },
    table: false,
  };
  const RESULTS = {
    daily: statsResult([
      { day: '2026-11-01', revenue: 7 },
      { day: '2026-11-06', revenue: 7 },
      { day: '2026-11-07', revenue: 14 },
      { day: '2026-11-09', revenue: 7 },
    ]),
  };

  // what the view salesByDay derives: the average of each day (the service counts a missing day as 0)
  const MODEL = {
    measure: 'revenue',
    window: 7,
    period: { from: '2026-11-01', to: '2026-11-09' },
    days: [
      { day: '2026-11-01', value: 7, average: null },
      { day: '2026-11-06', value: 7, average: null },
      { day: '2026-11-07', value: 14, average: 4 },
      { day: '2026-11-09', value: 7, average: 4 },
    ],
  } as unknown as DailyResult;

  it('draws the trailing average the server derived next to each day of the series', () => {
    const { chartRows, root } = render(DAILY, RESULTS, [], MODEL);
    expect(
      [...root.querySelectorAll('fc-chart thead th')].map((h) => h.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', 'STATS.COLUMN.revenue', 'STATS.SERIES.MOVING_AVERAGE {"days":7}']);
    expect(chartRows()).toEqual([
      ['day=2026-11-01', 'revenue:7', '–'],
      ['day=2026-11-06', 'revenue:7', '–'],
      ['day=2026-11-07', 'revenue:14', 'revenue:4'],
      ['day=2026-11-09', 'revenue:7', 'revenue:4'],
    ]);
  });

  it('has an empty average before the answer of the view', () => {
    const { chartRows } = render(DAILY, RESULTS);
    expect(chartRows().map((row) => row[2])).toEqual(['–', '–', '–', '–']);
  });

  it('has none by week or month, nor on a chart that is not a line', () => {
    const week = render(
      { ...DAILY, columns: ['week', 'revenue'] },
      { daily: statsResult([{ week: '2026-11-02', revenue: 7 }]) },
      [],
      MODEL,
    );
    expect(week.chartRows()).toEqual([['week=2026-11-02', 'revenue:7']]);
    TestBed.resetTestingModule();
    const bars = render(
      { ...DAILY, chart: { kind: 'bar', measure: 'revenue', movingAverage: 7 } },
      RESULTS,
      [],
      MODEL,
    );
    expect(bars.chartRows()[0]).toHaveLength(2);
  });
});

describe('StatsSection, big numbers with a computed figure', () => {
  it('adds the figures computed from the totals after the measures', () => {
    const derived = vi.spyOn(FORMAT, 'derived');
    const { root } = render(
      {
        kind: 'kpi',
        id: 'kpi',
        title: 'KPI',
        query: 'kpi',
        measures: ['discount'],
        derived: ['discountRate'],
      },
      { kpi: statsResult([], { discount: 10, revenue: 90 }) },
    );
    expect([...root.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'STATS.COLUMN.discount',
      'STATS.COLUMN.discountRate',
    ]);
    expect([...root.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual([
      'discount:10',
      'discountRate~0/0',
    ]);
    const read = derived.mock.calls[0]![1];
    expect([read('discount'), read('revenue'), read('quantity')]).toEqual([10, 90, 0]);
    derived.mockRestore();
  });
});

describe('StatsSection, the mix over time', () => {
  const MIX: Spec = {
    kind: 'shareSeries',
    id: 'mix',
    title: 'MIX',
    note: 'NOTE',
    time: 'day',
    dimension: 'paymentChannel',
    measure: 'paymentAmount',
  };
  // what the view shareSeries derives (the shares are the ones of the service)
  const MODEL: ShareResult = {
    series: {
      paymentChannel: {
        times: ['2026-11-01', '2026-11-02'],
        lines: [
          { key: { paymentChannel: 'electronic' }, amounts: [30, 0], shares: [0.75, null] },
          { key: { paymentChannel: 'cash' }, amounts: [10, 0], shares: [0.25, null] },
        ],
        cut: false,
      },
    },
  };

  it('draws the shares of each period with their amounts, and a gap where there is nothing to share', () => {
    const { root, chartRows } = render(MIX, null, [], MODEL);
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    expect(
      [...root.querySelectorAll('fc-chart thead th')].map((h) => h.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', 'paymentChannel=electronic', 'paymentChannel=cash']);
    expect(chartRows()).toEqual([
      ['day=2026-11-01', '75% (paymentAmount:30)', '25% (paymentAmount:10)'],
      ['day=2026-11-02', '–', '–'],
    ]);
    expect(root.textContent).not.toContain('STATS.SERIES.CUT');
  });

  it('says when rows beyond the limit are not in it, and shows the empty state without rows', () => {
    const cut = render(MIX, null, [], {
      series: { paymentChannel: { ...MODEL.series['paymentChannel']!, cut: true } },
    });
    expect(cut.root.textContent).toContain('STATS.SERIES.CUT');
    TestBed.resetTestingModule();
    expect(render(MIX).root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const none = render(MIX, null, [], { series: { paymentChannel: null } });
    expect(none.root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('keeps the chart, hidden, while the extraction runs', () => {
    const { host, fixture, root } = render(MIX, null, [], MODEL);
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    expect(root.querySelector('fc-chart')).not.toBeNull();
  });
});

describe('StatsSection, the calendar of the days', () => {
  const CALENDAR: Spec = {
    kind: 'dayCalendar',
    id: 'cal',
    title: 'CAL',
    note: 'NOTE',
    measure: 'revenue',
  };
  // what the view salesByDay derives for 2 to 9 November, with a day with no row as 0
  const day = (date: string, value: number) => ({ day: date, value });
  const MODEL = {
    measure: 'revenue',
    window: 7,
    period: { from: '2026-11-02', to: '2026-11-09' },
    days: [],
    calendar: {
      weeks: ['2026-11-02', '2026-11-09'],
      rows: [
        [day('2026-11-02', 20), day('2026-11-09', 0)],
        [day('2026-11-03', 0), null],
        [day('2026-11-04', 0), null],
        [day('2026-11-05', 5), null],
        [day('2026-11-06', 0), null],
        [day('2026-11-07', 0), null],
        [day('2026-11-08', 0), null],
      ],
    },
  } as DailyResult;

  it('draws the weeks by weekday, a day with no row as 0 and the days outside the period as empty', () => {
    const { root, chartRows } = render(CALENDAR, null, [], MODEL);
    expect(root.querySelector('.note')!.textContent).toBe('NOTE');
    expect(
      [...root.querySelectorAll('fc-chart thead th')].map((h) => h.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', ...[1, 2, 3, 4, 5, 6, 7].map((day) => `weekday=${day}`)]);
    expect(chartRows()).toEqual([
      [
        'week=2026-11-02',
        'revenue:20',
        'revenue:0',
        'revenue:0',
        'revenue:5',
        'revenue:0',
        'revenue:0',
        'revenue:0',
      ],
      ['week=2026-11-09', 'revenue:0', '–', '–', '–', '–', '–', '–'],
    ]);
  });

  it('is empty until the answer of the view is known', () => {
    const { root } = render(CALENDAR);
    expect(root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('keeps the chart, hidden, while the extraction runs', () => {
    const { host, fixture, root } = render(CALENDAR, null, [], MODEL);
    host.loading.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    expect(root.querySelector('fc-chart')).not.toBeNull();
  });
});

describe('StatsSection, the guide of a block', () => {
  const spec: Spec = {
    kind: 'kpi',
    id: 'x',
    title: 'TITLE',
    query: 'q',
    measures: [],
    guide: 'x.guide',
  };

  it('puts the info button in the corner of the title', () => {
    const { root } = render(spec);
    const top = root.querySelector('.top')!;
    expect(top.querySelector('.heading h2')?.textContent).toBe('TITLE');
    expect(top.querySelector('.info fc-stats-guide button')).not.toBeNull();
  });

  it('draws no guide for a block without one', () => {
    expect(render({ ...spec, guide: undefined }).root.querySelector('fc-stats-guide')).toBeNull();
  });

  it('draws no button for a block whose guide is not there', () => {
    expect(
      render({ ...spec, guide: 'other' }).root.querySelector('fc-stats-guide button'),
    ).toBeNull();
  });
});

describe('StatsSection, the card', () => {
  const SPEC: Spec = { kind: 'kpi', id: 'x', title: 'TITLE', query: 'q', measures: [] };

  it('says which stores it represents', () => {
    const { root, host, fixture } = render(SPEC);
    const places = () => root.querySelector('.context .places')!.textContent!.trim();
    expect(places()).toBe('STATS.CARD.ALL_PLACES');
    host.places.set(1);
    fixture.detectChanges();
    expect(places()).toBe('STATS.CARD.ONE_PLACE');
    host.places.set(3);
    fixture.detectChanges();
    expect(places()).toBe('STATS.CARD.PLACES {"count":3}');
  });

  it('says the period is partial when the comparison cut the day in progress', () => {
    const { root, host, fixture } = render(SPEC);
    expect(root.querySelector('.partial')).toBeNull();
    const side = { timezone: 'Europe/Rome' } as StatsComparison['b'];
    host.comparison.set({ a: side, b: side, queries: {} });
    fixture.detectChanges();
    expect(root.querySelector('.partial')).toBeNull();
    host.comparison.set({ a: side, b: { ...side, cut: '2026-12-04T10:00:00Z' }, queries: {} });
    fixture.detectChanges();
    expect(root.querySelector('.partial')!.textContent).toBe(
      'STATS.CARD.PARTIAL {"time":"2026-12-04T10:00:00Z@Europe/Rome"}',
    );
  });

  it('offers its CSV, and passes up the export, the cancel and the retry of the page', () => {
    const { root, host, fixture } = render(SPEC);
    expect(root.querySelector('.actions button')).toBeNull();
    host.exportable.set(true);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.actions button')!.click();
    host.exporting.set(true);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('.actions button')!.getAttribute('aria-busy')).toBe('true');
    root.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
    host.loading.set(false);
    host.cancelled.set(true);
    fixture.detectChanges();
    expectWaiting(root);
    root.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
    expect(host.events).toEqual(['export', 'cancel', 'retry']);
  });

  it('shows a failure as the error of the card, with "Riprova"', () => {
    const { root, host, fixture } = render(SPEC);
    host.error.set('STATS.ERROR.BUSY');
    host.requestId.set('req-1');
    fixture.detectChanges();
    const state = root.querySelector('.state')!;
    expect(state.textContent).toContain('STATS.ERROR.BUSY');
    expect(state.textContent).toContain('req-1');
    expect(root.querySelector('.data')).toBeNull();
    state.querySelector<HTMLButtonElement>('button')!.click();
    expect(host.events).toEqual(['retry']);
  });

  it('tells the grid how wide its card is', () => {
    const { root, host, fixture } = render(SPEC);
    const card = () => root.querySelector('fc-widget-card')!;
    expect(card().getAttribute('data-span')).toBe('full');
    host.spec.set({ ...SPEC, span: 'half' });
    fixture.detectChanges();
    expect(card().getAttribute('data-span')).toBe('half');
  });

  it('has the subtitle the page gives, and names the one store the page reads', () => {
    const { root, host, fixture } = render(SPEC);
    expect(root.querySelector('.subtitle')).toBeNull();
    host.subtitle.set('dal 01/11 al 30/11');
    host.places.set(1);
    host.placeName.set('Bar Centrale');
    fixture.detectChanges();
    expect(root.querySelector('.subtitle')!.textContent).toBe('dal 01/11 al 30/11');
    expect(root.querySelector('.places')!.textContent!.trim()).toBe('Bar Centrale');
  });

  it('announces the extraction only when it is the first card of the page', () => {
    const { root, host, fixture } = render(SPEC);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-stats-extraction-status [role=status]')).not.toBeNull();
    host.announce.set(false);
    fixture.detectChanges();
    expect(root.querySelector('fc-stats-extraction-status [role=status]')).toBeNull();
    expect(root.querySelector('fc-stats-extraction-status')!.textContent).toContain(
      'STATS.EXTRACTION.WAITING',
    );
  });

  it('says when the answer of a table was cut at the limit', () => {
    const { root } = render(TABLE, {
      places: statsResult([{ place: 'p1', salesCount: 1, revenue: 1 }], {}, true),
    });
    expect(root.querySelector('.note')!.textContent).toBe('STATS.CARD.TRUNCATED');
  });
});

describe('StatsSection, the controls of a series by time', () => {
  const DAILY: Spec = {
    kind: 'table',
    id: 'daily',
    title: 'DAILY',
    query: 'daily',
    columns: ['day', 'revenue'],
    chart: { kind: 'line', measure: 'revenue' },
  };

  it('offers the granularity of the page, automatic first, and changes it', () => {
    const { root, host, fixture, filters } = render(DAILY);
    expect(root.querySelector('.stats-control')).toBeNull();
    host.grainable.set(true);
    fixture.detectChanges();
    const select = root.querySelector<HTMLSelectElement>('.actions .stats-control select')!;
    expect([...select.options].map((option) => [option.value, option.textContent!.trim()])).toEqual(
      [
        ['', 'STATS.FILTER.GRAIN_AUTO'],
        ['day', 'STATS.FILTER.GRAIN_DAY'],
        ['week', 'STATS.FILTER.GRAIN_WEEK'],
        ['month', 'STATS.FILTER.GRAIN_MONTH'],
      ],
    );
    expect(select.value).toBe('');
    select.value = 'week';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(filters.setGrain).toHaveBeenLastCalledWith('week');
    expect(select.value).toBe('week');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(filters.setGrain).toHaveBeenLastCalledWith(null);
  });
});

describe('StatsSection, the cards of the analyses', () => {
  const product = (code: string, figures: Record<string, number | null>) => ({
    product: code,
    productCode: `#${code}`,
    ...figures,
  });
  const cards = (root: HTMLElement) =>
    [...root.querySelectorAll('fc-widget-card')].map((card) => [
      card.querySelector('h2')!.textContent,
      card.getAttribute('data-span'),
      card.querySelector('.info fc-stats-guide') === null ? null : 'guide',
    ]);
  /** Presses "Esporta CSV" of the card at `index` and returns the lines of the file. */
  const csv = (page: ReturnType<typeof render>, index: number) => {
    page.root
      .querySelectorAll('fc-widget-card')
      [index]!.querySelector<HTMLButtonElement>('header .actions button')!
      .click();
    const file = page.saved.at(-1)!;
    expect(file.type).toBe('text/csv;charset=utf-8');
    return { name: file.name, lines: file.text.replace('\uFEFF', '').split('\r\n') };
  };

  it('draws the ABC analysis in three cards, with the measure among the actions of the first', () => {
    const ABC: Spec = {
      kind: 'abc',
      id: 'abc',
      title: 'ABC',
      guide: 'x.guide',
      note: 'ABC_NOTE',
      measure: 'revenue',
    };
    const figures = (count: number, countShare: number, valueShare: number) => ({
      count,
      countShare,
      valueShare,
    });
    const abc: AbcResult = {
      measure: 'revenue',
      valueMeasure: 'lineRevenue',
      limits: { a: 80, b: 95 },
      lines: [
        {
          key: product('a', {}),
          value: 80,
          share: 0.8,
          cumulative: 0.8,
          class: 'A',
          others: false,
        },
        { key: product('b', {}), value: 20, share: 0.2, cumulative: 1, class: 'B', others: false },
      ],
      classes: { A: figures(1, 0.5, 0.8), B: figures(1, 0.5, 0.2), C: figures(0, 0, 0) },
      truncated: false,
      negatives: 0,
      excluded: null,
    };
    const page = render(ABC, {}, [], abc);
    const { root, host, fixture } = page;
    expect(cards(root)).toEqual([
      ['ABC', 'full', 'guide'],
      ['STATS.ABC.PARETO_TITLE', 'full', 'guide'],
      ['STATS.ABC.RANKING_TITLE', 'full', 'guide'],
    ]);
    // The note of the block is in its first card only.
    expect([...root.querySelectorAll('.note')].map((note) => note.textContent)).toEqual([
      'ABC_NOTE',
    ]);
    const select = root.querySelector<HTMLSelectElement>('.stats-control select')!;
    expect([...select.options].map((option) => option.value)).toEqual([
      'revenue',
      'quantity',
      'margin',
    ]);
    expect(select.value).toBe('revenue');
    select.value = 'margin';
    select.dispatchEvent(new Event('change'));
    expect(host.events).toEqual(['choice:margin']);
    host.days.set({ from: '2026-11-01', to: '2026-11-30' });
    host.places.set(2);
    fixture.detectChanges();
    expect(csv(page, 0)).toEqual({
      name: 'abc-2026-11-01_2026-11-30.csv',
      lines: [
        '"ABC"',
        '"STATS.CARD.CSV_PERIOD";"2026-11-01..2026-11-30"',
        '"STATS.FILTER.PLACES";"STATS.CARD.PLACES {""count"":2}"',
        '',
        '"ABC"',
        '"STATS.ABC.CLASS_HEADER";"STATS.ABC.CSV.PRODUCTS";"STATS.ABC.CSV.PRODUCTS_SHARE";"STATS.ABC.CSV.MEASURE_SHARE {""name"":""STATS.ABC.MEASURE.revenue""}"',
        '"A";1;50,00;80,00',
        '"B";1;50,00;20,00',
        '"C";0;0,00;0,00',
        '',
      ],
    });
    expect(csv(page, 1).lines.slice(4)).toEqual([
      '"STATS.ABC.PARETO_TITLE"',
      '"STATS.COLUMN.product";"STATS.ABC.MEASURE.revenue";"STATS.ABC.CUMULATIVE"',
      '"product=a";80,00;80,00',
      '"product=b";20,00;100,00',
      '',
    ]);
    expect(csv(page, 2).lines.slice(5, 8)).toEqual([
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"STATS.ABC.MEASURE.revenue";"STATS.ABC.SHARE";"STATS.ABC.CUMULATIVE";"STATS.ABC.CLASS_HEADER"',
      '"#a";"product=a";80,00;80,00;80,00;"A"',
      '"#b";"product=b";20,00;20,00;100,00;"B"',
    ]);
  });

  it('offers no CSV of the page before there is data, and none for the treemap', () => {
    const ABC: Spec = {
      kind: 'abc',
      id: 'abc',
      title: 'ABC',
      note: 'N',
      measure: 'revenue',
    };
    expect(render(ABC).root.querySelector('header .actions button')).toBeNull();
    TestBed.resetTestingModule();
    const treemap = render(
      { kind: 'treemap', id: 't', title: 'T', note: 'N', query: 't' },
      { t: statsResult([]) },
      [{ provide: StatsCatalog, useValue: { nodes: () => [], loading: () => false } }],
    );
    treemap.host.exportable.set(true);
    treemap.fixture.detectChanges();
    expect(treemap.root.querySelector('header .actions button')).toBeNull();
  });

  it('draws the margins in three cards, the two tables side by side with their own guides', () => {
    const margins: MarginsResult = {
      points: [{ key: product('a', {}), revenue: 100, margin: 50, marginality: 0.5 }],
      medianRevenue: 100,
      medianMarginality: 0.5,
      byMargin: [0],
      toReview: [0],
      excludedCount: 0,
      excludedShare: null,
      truncated: false,
    };
    const page = render(
      { kind: 'margins', id: 'margins', title: 'MARGINS', note: 'N' },
      {},
      [],
      margins,
    );
    expect(cards(page.root)).toEqual([
      ['MARGINS', 'full', null],
      ['STATS.MARGINS.REVIEW', 'half', 'guide'],
      ['STATS.MARGINS.RANKING', 'half', 'guide'],
    ]);
    const row = '"#a";"product=a";100,00;50,00;50,00';
    expect(csv(page, 0).lines.slice(4, 6)).toEqual([
      '"STATS.COLUMN.productCode";"STATS.COLUMN.product";"STATS.COLUMN.lineRevenue";"STATS.COLUMN.marginAverage";"STATS.MARGINS.MARGINALITY"',
      row,
    ]);
    expect(csv(page, 1).lines[5]).toBe(row);
    expect(csv(page, 2).lines[5]).toBe(row);
    // Without the period, the file has no line of it and its name no days.
    expect(page.saved.at(-1)!.name).toBe('stats-margins-ranking.csv');
  });

  describe('the growth', () => {
    const GROWTH: Spec = { kind: 'growth', id: 'growth', title: 'GROWTH', note: 'N' };
    const row = (code: string, a: number, b: number, presence: 'both' | 'a' | 'b' = 'both') => ({
      product: code,
      productCode: `#${code}`,
      values: { lineRevenue: { a, b, diff: b - a, pct: a === 0 ? null : ((b - a) / a) * 100 } },
      presence,
      others: false,
    });
    const RANKED: GrowthResult = {
      growth: [row('up', 10, 30)],
      decline: [row('down', 40, 10)],
      truncated: { a: false, b: false },
    };

    it('draws the chart and the two tables, each on a row of its own (five columns scroll at half width), with their guides', () => {
      const page = render(GROWTH, {}, [], RANKED);
      expect(cards(page.root)).toEqual([
        ['GROWTH', 'full', null],
        ['STATS.GROWTH.UP_TITLE', 'full', 'guide'],
        ['STATS.GROWTH.DOWN_TITLE', 'full', 'guide'],
      ]);
      expect(csv(page, 0).lines.slice(4, 7)).toEqual([
        '"STATS.COLUMN.product";"STATS.GROWTH.DIFFERENCE"',
        '"product=up";20,00',
        '"product=down";-30,00',
      ]);
      expect(csv(page, 1).lines.slice(4, 6)).toEqual([
        '"STATS.COLUMN.product";"STATS.GROWTH.REFERENCE";"STATS.GROWTH.CURRENT";"STATS.GROWTH.DIFFERENCE";"STATS.GROWTH.CSV_CHANGE"',
        '"product=up";10,00;30,00;20,00;200,00',
      ]);
      expect(csv(page, 2).lines[5]).toBe('"product=down";40,00;10,00;-30,00;-75,00');
    });

    it('is one empty card while the comparison is off, inviting to turn it on', () => {
      const { root, host, fixture, filters } = render(GROWTH, {}, [], RANKED);
      host.comparing.set(false);
      fixture.detectChanges();
      expect(cards(root)).toEqual([['GROWTH', 'full', null]]);
      const empty = root.querySelector('fc-widget-card fc-empty-state')!;
      expect(empty.textContent).toContain('STATS.GROWTH.OFF_TITLE');
      expect(root.querySelector('header .actions button')).toBeNull();
      empty.querySelector<HTMLButtonElement>('button')!.click();
      expect(filters.setComparison).toHaveBeenCalledWith('previous');
    });
  });

  it('draws the operators to look at in two cards: the figures and the table', () => {
    const page = render(
      {
        kind: 'attention',
        id: 'attention',
        title: 'ATTENTION',
        note: 'N',
      },
      {},
      [],
      {
        minSales: 30,
        factor: 2,
        signals: [],
        rows: [],
        analysed: 0,
        flagged: 0,
        noSales: 0,
        truncated: false,
      },
    );
    expect(cards(page.root)).toEqual([
      ['ATTENTION', 'full', null],
      ['STATS.ATTENTION.TABLE_TITLE', 'full', null],
    ]);
    expect(csv(page, 0).lines.slice(4, 7)).toEqual([
      '"STATS.SUMMARY.ITEM";"STATS.SUMMARY.COUNT"',
      '"STATS.ATTENTION.ANALYSED";0',
      '"STATS.ATTENTION.FLAGGED";0',
    ]);
    expect(csv(page, 1).lines[4]).toContain('"STATS.ATTENTION.CSV.FLAGS"');
  });

  it('makes the CSV of a mix over time and of the calendar of the days on the page', () => {
    const share = render(
      {
        kind: 'shareSeries',
        id: 'mix',
        title: 'MIX',
        note: 'N',
        time: 'day',
        dimension: 'paymentChannel',
        measure: 'revenue',
      },
      {},
      [],
      {
        series: {
          paymentChannel: {
            times: ['2026-11-01'],
            lines: [
              { key: { paymentChannel: 'cash' }, amounts: [30], shares: [0.75] },
              { key: { paymentChannel: 'card' }, amounts: [10], shares: [0.25] },
            ],
            cut: false,
          },
        },
      },
    );
    expect(csv(share, 0).lines.slice(5, 7)).toEqual([
      '"day=2026-11-01";"paymentChannel=cash";30,00;75,00',
      '"day=2026-11-01";"paymentChannel=card";10,00;25,00',
    ]);
    TestBed.resetTestingModule();
    const calendar = render(
      {
        kind: 'dayCalendar',
        id: 'cal',
        title: 'CAL',
        note: 'N',
        measure: 'salesCount',
      },
      {},
      [],
      {
        days: [],
        calendar: {
          weeks: ['2026-11-02'],
          rows: [
            [{ day: '2026-11-02', value: 3 }],
            [{ day: '2026-11-03', value: 0 }],
            [null],
            [null],
            [null],
            [null],
            [null],
          ],
        },
      },
    );
    expect(csv(calendar, 0).lines.slice(4, 7)).toEqual([
      '"STATS.COLUMN.day";"STATS.COLUMN.salesCount"',
      '"day=2026-11-02";3',
      '"day=2026-11-03";0',
    ]);
  });
});
