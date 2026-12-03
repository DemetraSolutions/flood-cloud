import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fakeChartRuntime, statsResult } from '../../../testing/stats';
import { StatsCatalog } from './categories/stats-catalog';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsFormat } from './stats-format';
import { StatsGuides } from './stats-guides';
import { StatsSection } from './stats-section';
import { StatsSection as Spec } from './stats-spec';
import { OTHERS, StatsResult, StatsRow } from './stats.types';

@Component({
  imports: [StatsSection],
  template: `<fc-stats-section
    [spec]="spec()"
    [results]="results()"
    [loading]="loading()"
    [startHour]="startHour()"
    [days]="days()"
    (open)="opened.push($event)"
  />`,
})
class Host {
  readonly spec = signal<Spec>({ kind: 'kpi', id: 'x', title: 'TITLE', query: 'q', measures: [] });
  readonly results = signal<Readonly<Record<string, StatsResult>> | null>(null);
  readonly loading = signal(false);
  readonly startHour = signal<string | null>(null);
  readonly days = signal<{ from: string; to: string } | null>(null);
  readonly opened: string[] = [];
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
};

function render(spec: Spec, results: Record<string, StatsResult> | null = null) {
  const charts = fakeChartRuntime();
  TestBed.configureTestingModule({
    providers: [
      charts.provider,
      { provide: StatsFormat, useValue: FORMAT },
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
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    host: fixture.componentInstance,
    root,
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

  it('is empty before there is an answer, and shows its loading state', () => {
    const { host, fixture, root } = render(TABLE);
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-stats-table fc-skeleton')).not.toBeNull();
    expect(root.querySelector('fc-chart fc-skeleton')).not.toBeNull();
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

  it('shows a skeleton while loading', () => {
    const { root, host, fixture } = render(KPI);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('dl')).toBeNull();
    expect(root.querySelector('fc-skeleton')).not.toBeNull();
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

  it('is empty without rows, with no note when there is none, and shows its loading state', () => {
    const { root, host, fixture } = render(
      { ...PIVOT, note: undefined },
      { q: statsResult([], {}) },
    );
    expect(root.querySelector('.note')).toBeNull();
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-stats-table fc-skeleton')).not.toBeNull();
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
  const RESULTS = {
    q: statsResult(
      [
        { weekday: 1, hour: 5, revenue: 10, salesCount: 2 },
        { weekday: 7, hour: 0, revenue: 4, salesCount: 1 },
      ],
      {},
    ),
  };

  it('draws a row per weekday, Monday first, and the 24 hours from the opening', () => {
    const { host, fixture, chartRows, root } = render(HEAT, RESULTS);
    host.startHour.set('05:00');
    fixture.detectChanges();
    expect(root.querySelector('fc-chart')).not.toBeNull();
    expect(
      [...root.querySelectorAll('fc-chart thead th')].map((h) => h.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', ...[1, 2, 3, 4, 5, 6, 7].map((day) => `weekday=${day}`)]);
    const rows = chartRows();
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual(['hour=5', 'revenue:10', ...Array(5).fill('revenue:0'), 'revenue:0']);
    expect(rows[19]).toEqual(['hour=0', ...Array(6).fill('revenue:0'), 'revenue:4']);
  });

  it('starts at midnight while the opening is not known, and draws the measure the user picks', () => {
    const { fixture, chartRows, root } = render(HEAT, RESULTS);
    expect(chartRows()[0][0]).toBe('hour=0');
    const select = root.querySelector<HTMLSelectElement>('fc-select select')!;
    expect([...select.options].map((option) => option.value)).toEqual(['revenue', 'salesCount']);
    expect(select.value).toBe('revenue');
    select.value = 'salesCount';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(chartRows()[0]).toEqual(['hour=0', ...Array(6).fill('salesCount:0'), 'salesCount:1']);
  });

  it('offers no picker for a single measure, and shows no drawing without rows', () => {
    const { root } = render({ ...HEAT, measures: ['revenue'] }, RESULTS);
    expect(root.querySelector('fc-select')).toBeNull();
    TestBed.resetTestingModule();
    const empty = render(HEAT, { q: statsResult([], {}) });
    expect(empty.root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    expect(render(HEAT).root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('shows the loading state of the chart', () => {
    const { host, fixture, root } = render(HEAT, RESULTS);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-chart fc-skeleton')).not.toBeNull();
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

    it('shows dashes for what the rows cannot tell, and a skeleton while loading', () => {
      const { root, host, fixture } = render(FIGURES, {
        distinct: statsResult([], { customersCount: 2 }),
        customers: statsResult(ROWS.slice(1), { salesCount: 100, revenue: 1000 }, true),
      });
      expect(values(root)).toEqual(['#2', '–', '–']);
      host.loading.set(true);
      fixture.detectChanges();
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(root.querySelector('dl')).toBeNull();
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
  const RESULTS = {
    soldTypes: statsResult([
      { productType: 'games', lineRevenue: 500 },
      { productType: 'tobaccos', lineRevenue: 2000 },
    ]),
    sold: statsResult([
      { productType: 'games', product: 'g1', lineRevenue: 300 },
      { productType: 'tobaccos', product: 't1', lineRevenue: 2000 },
      { productType: 'games', product: 'g2', lineRevenue: 200 },
    ]),
    wins: statsResult(
      [
        { winProduct: 'g1', winsCount: 2, winsAmount: 40 },
        { winProduct: null, winsCount: 1, winsAmount: 10 },
      ],
      { winsCount: 3, winsAmount: 50 },
    ),
  };

  it('has a row per game with what it sold, paid and the balance, the winnings with no game last, and the totals', () => {
    const { root, tableRows, footer } = render(BALANCE, RESULTS);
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
    const { root, tableRows } = render(
      { ...BALANCE, note: undefined },
      {
        ...RESULTS,
        sold: statsResult([], {}, true),
        wins: statsResult([{ winProduct: 'g9', winsCount: 1, winsAmount: 5 }], {}),
      },
    );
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

  it('adds the trailing average of 7 calendar days after the first 6 days of the period, a missing day counting as 0', () => {
    const { host, fixture, chartRows, root } = render(DAILY, RESULTS);
    host.days.set({ from: '2026-11-01', to: '2026-11-09' });
    fixture.detectChanges();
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

  it('starts at the first row while the period is not known', () => {
    const { chartRows } = render(DAILY, RESULTS);
    expect(chartRows().map((row) => row[2])).toEqual(['–', '–', 'revenue:4', 'revenue:4']);
  });

  it('has none by week or month, nor on a chart that is not a line', () => {
    const week = render(
      { ...DAILY, columns: ['week', 'revenue'] },
      { daily: statsResult([{ week: '2026-11-02', revenue: 7 }]) },
    );
    expect(week.chartRows()).toEqual([['week=2026-11-02', 'revenue:7']]);
    TestBed.resetTestingModule();
    const bars = render(
      { ...DAILY, chart: { kind: 'bar', measure: 'revenue', movingAverage: 7 } },
      RESULTS,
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
    query: 'mix',
    time: 'day',
    dimension: 'paymentChannel',
    measure: 'paymentAmount',
  };
  const RESULTS = {
    mix: statsResult([
      { day: '2026-11-01', paymentChannel: 'cash', paymentAmount: 10 },
      { day: '2026-11-01', paymentChannel: 'electronic', paymentAmount: 30 },
      { day: '2026-11-02', paymentChannel: 'cash', paymentAmount: 0 },
    ]),
  };

  it('draws the shares of each period with their amounts, and a gap where there is nothing to share', () => {
    const { root, chartRows } = render(MIX, RESULTS);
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
    const cut = render(MIX, { mix: { ...RESULTS.mix, truncated: true } });
    expect(cut.root.textContent).toContain('STATS.SERIES.CUT');
    TestBed.resetTestingModule();
    expect(render(MIX).root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('shows the loading state of the chart', () => {
    const { host, fixture, root } = render(MIX, RESULTS);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-chart fc-skeleton')).not.toBeNull();
  });
});

describe('StatsSection, the calendar of the days', () => {
  const CALENDAR: Spec = {
    kind: 'dayCalendar',
    id: 'cal',
    title: 'CAL',
    note: 'NOTE',
    query: 'daily',
    measure: 'revenue',
  };
  const RESULTS = {
    daily: statsResult([
      { day: '2026-11-02', revenue: 20 },
      { day: '2026-11-05', revenue: 5 },
    ]),
  };

  it('draws the weeks by weekday, a day with no row as 0 and the days outside the period as empty', () => {
    const { host, fixture, root, chartRows } = render(CALENDAR, RESULTS);
    host.days.set({ from: '2026-11-02', to: '2026-11-09' });
    fixture.detectChanges();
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

  it('is empty until the period and the rows are known', () => {
    const { root } = render(CALENDAR, RESULTS);
    expect(root.querySelector('fc-chart fc-empty-state')).not.toBeNull();
  });

  it('shows the loading state of the chart', () => {
    const { host, fixture, root } = render(CALENDAR, RESULTS);
    host.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('fc-chart fc-skeleton')).not.toBeNull();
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

  it('puts the info button next to the title', () => {
    const { root } = render(spec);
    const heading = root.querySelector('.heading')!;
    expect(heading.querySelector('h2')?.textContent).toBe('TITLE');
    expect(heading.querySelector('fc-stats-guide button')).not.toBeNull();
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
