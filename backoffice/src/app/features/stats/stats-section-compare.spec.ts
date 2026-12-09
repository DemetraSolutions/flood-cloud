import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  compareAnswer,
  compareResult,
  compareRow,
  comparison,
  fakeChartRuntime,
  statsResult,
} from '../../../testing/stats';
import { StatsComparison, comparedAnswer } from './stats-compare';
import { StatsExportApi } from './stats-export-api';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';
import { StatsSection } from './stats-section';
import { StatsSection as Spec } from './stats-spec';
import { StatsMeasure, StatsQuery, StatsResult } from './stats.types';
import { CompareResult } from './compare/compare-views';

@Component({
  imports: [StatsSection],
  template: `<fc-stats-section
    [spec]="spec()"
    [results]="results()"
    [comparison]="comparison()"
    [queries]="queries()"
    [startHour]="startHour()"
    [model]="model()"
    [referenceModel]="referenceModel()"
  />`,
})
class Host {
  readonly spec = signal<Spec>({ kind: 'kpi', id: 'x', title: 'TITLE', query: 'q', measures: [] });
  readonly results = signal<Readonly<Record<string, StatsResult>> | null>(null);
  readonly comparison = signal<StatsComparison | null>(null);
  readonly queries = signal<readonly StatsQuery[]>([]);
  readonly startHour = signal<string | null>(null);
  readonly model = signal<unknown>(null);
  readonly referenceModel = signal<unknown>(null);
}

const FORMAT = {
  dimension: (key: string, row: Record<string, unknown>) => `${key}=${String(row[key] ?? '')}`,
  measure: (key: string, value: number) => `${key}:${value}`,
  measureWith: (key: string) => key,
  derived: (key: string) => key,
  money: (value: number) => `€${value}`,
  quantity: (value: number) => `#${value}`,
  percent: (value: number) => `${Math.round(value * 1000) / 10}%`,
  weekdayDay: (day: string) => `wd(${day})`,
  dayMonth: (day: string) => `dm(${day})`,
  time: (instant: string, timezone: string) => `t(${instant},${timezone})`,
  range: ({ from, to }: { from: string; to: string }) =>
    from === to
      ? `wd(${from})`
      : `STATS.COMPARISON.RANGE ${JSON.stringify({ from: `dm(${from})`, to: `dm(${to})` })}`,
};

interface Setup {
  readonly spec: Spec;
  readonly queries: readonly StatsQuery[];
  readonly compare: Readonly<Record<string, CompareResult>>;
  readonly meta?: Parameters<typeof compareAnswer>[1];
  readonly startHour?: string;
  /** What the view derived for side B (the one the page draws). */
  readonly model?: unknown;
  /** What the view derived for the reference (side A), when the page compares. */
  readonly referenceModel?: unknown;
}

/** Draws a block with the answer of a comparison read as the page reads it. */
function render({ spec, queries, compare, meta, startHour, model, referenceModel }: Setup) {
  TestBed.resetTestingModule();
  const charts = fakeChartRuntime();
  TestBed.configureTestingModule({
    providers: [
      charts.provider,
      { provide: StatsFormat, useValue: FORMAT },
      { provide: StatsFilters, useValue: { grain: () => null } },
      { provide: StatsExportApi, useValue: {} },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const answer = comparedAnswer(compareAnswer(compare, meta), queries);
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.spec.set(spec);
  fixture.componentInstance.results.set(answer.results);
  fixture.componentInstance.comparison.set(answer.comparison);
  fixture.componentInstance.queries.set(queries);
  fixture.componentInstance.startHour.set(startHour ?? null);
  fixture.componentInstance.model.set(model ?? null);
  fixture.componentInstance.referenceModel.set(referenceModel ?? null);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = (node: Element) => node.textContent!.replace(/\s+/g, ' ').trim();
  return {
    fixture,
    root,
    charts,
    headers: () => [...root.querySelectorAll('fc-stats-table thead th')].map(text),
    rows: () =>
      [...root.querySelectorAll('fc-stats-table tbody tr')].map((row) =>
        [...row.children].map(text),
      ),
    footer: () => [...(root.querySelector('fc-stats-table tfoot tr')?.children ?? [])].map(text),
    cell: (row: number, column: number) =>
      root.querySelectorAll('fc-stats-table tbody tr')[row]!.children[column]!,
    settle: async () => {
      for (let turn = 0; turn < 3; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        fixture.detectChanges();
      }
    },
    chartRows: () =>
      [...root.querySelectorAll('fc-chart tbody tr')].map((row) => [...row.children].map(text)),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const PLACES_QUERY: StatsQuery = {
  id: 'places',
  measures: ['salesCount', 'revenue'],
  dimensions: ['place'],
};

const PLACES: Spec = {
  kind: 'table',
  id: 'places',
  title: 'PLACES',
  query: 'places',
  columns: ['place', 'salesCount', 'revenue'],
};

describe('StatsSection, a table with a comparison', () => {
  it('adds the share of the total and the change after the main measure, with the change of the totals', () => {
    const { headers, rows, footer, root } = render({
      spec: PLACES,
      queries: [PLACES_QUERY],
      compare: {
        places: compareResult(
          [
            compareRow({ place: 'p1' }, { salesCount: [2, 3], revenue: [20, 30] }),
            compareRow({ place: 'p2' }, { salesCount: [4, 1], revenue: [40, 10] }),
          ],
          { salesCount: [6, 4], revenue: [60, 40] },
        ),
      },
    });
    expect(headers()).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.salesCount',
      'STATS.COLUMN.mainShare',
      'STATS.COLUMN.mainChange',
      'STATS.COLUMN.revenue',
    ]);
    expect(rows()).toEqual([
      ['place=p1', 'salesCount:3', '75%', '▲ +50%', 'revenue:30▲ +50%'],
      ['place=p2', 'salesCount:1', '25%', '▼ −75%', 'revenue:10▼ −75%'],
    ]);
    expect(footer()).toEqual([
      'STATS.TOTAL',
      'salesCount:4',
      '100%',
      '▼ −33.3%',
      'revenue:40▼ −33.3%',
    ]);
    expect(root.querySelectorAll('.bar .fill').length).toBe(2);
  });

  it('marks a rise as good and a fall as bad, and the other way round for what is for the worse', () => {
    const { cell } = render({
      spec: { ...PLACES, columns: ['place', 'refundAmount'], mainMeasure: 'refundAmount' },
      queries: [{ id: 'places', measures: ['refundAmount'], dimensions: ['place'] }],
      compare: {
        places: compareResult(
          [
            compareRow({ place: 'p1' }, { refundAmount: [10, 20] }),
            compareRow({ place: 'p2' }, { refundAmount: [20, 10] }),
          ],
          { refundAmount: [30, 30] },
        ),
      },
    });
    expect(cell(0, 3).getAttribute('data-tone')).toBe('bad');
    expect(cell(1, 3).getAttribute('data-tone')).toBe('good');
  });

  it('says "nuovo" for a key that is only in B, "n.d." when the rows of A were cut, and hides the keys only in A', () => {
    const query = { id: 'places', measures: ['revenue'], dimensions: ['place'] } as const;
    const spec: Spec = { ...PLACES, columns: ['place', 'revenue'] };
    const rowsOf = (truncatedA: boolean) =>
      render({
        spec,
        queries: [query],
        compare: {
          places: compareResult(
            [
              compareRow({ place: 'p1' }, { revenue: [10, 30] }),
              compareRow({ place: 'p2' }, { revenue: [0, 5] }, 'b'),
              compareRow({ place: 'p3' }, { revenue: [7, 0] }, 'a'),
            ],
            { revenue: [17, 35] },
            { a: truncatedA, b: false },
          ),
        },
      }).rows();
    expect(rowsOf(false)).toEqual([
      ['place=p1', 'revenue:30', '85.7%', '▲ +200%'],
      ['place=p2', 'revenue:5', '14.3%', 'STATS.COMPARISON.NEW'],
    ]);
    expect(rowsOf(true)[1]).toEqual(['place=p2', 'revenue:5', '14.3%', 'STATS.COMPARISON.UNKNOWN']);
  });

  it('says "nuovo" when A was 0 and B is not, and shows a dash when both are 0', () => {
    const { rows } = render({
      spec: { ...PLACES, columns: ['place', 'revenue'] },
      queries: [{ id: 'places', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        places: compareResult(
          [
            compareRow({ place: 'p1' }, { revenue: comparison(0, 8) }),
            compareRow({ place: 'p2' }, { revenue: [0, 0] }),
          ],
          { revenue: [0, 8] },
        ),
      },
    });
    expect(rows().map((row) => row[3])).toEqual(['STATS.COMPARISON.NEW', '–']);
  });

  it('shows the rows of "others" the way the page draws them, at the end, with their own change', () => {
    const { rows } = render({
      spec: { ...PLACES, columns: ['place', 'revenue'] },
      queries: [{ id: 'places', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        places: compareResult(
          [
            compareRow({ place: '__others__' }, { revenue: [10, 5] }, 'both', true),
            compareRow({ place: 'p1' }, { revenue: [10, 15] }),
          ],
          { revenue: [20, 20] },
        ),
      },
    });
    expect(rows()).toEqual([
      ['place=p1', 'revenue:15', '75%', '▲ +50%'],
      ['place=__others__', 'revenue:5', '25%', '▼ −50%'],
    ]);
  });

  it('chooses the measure of the share and the change: the one of the block, of the chart, of the sort, the first one', () => {
    const base = { ...PLACES, columns: ['place', 'salesCount', 'revenue'] } as const;
    const compare = {
      places: compareResult(
        [compareRow({ place: 'p1' }, { salesCount: [1, 2], revenue: [1, 3] })],
        {
          salesCount: [1, 2],
          revenue: [1, 3],
        },
      ),
    };
    const after = (spec: Spec, sort?: StatsQuery['sort']) => {
      const headers = render({ spec, queries: [{ ...PLACES_QUERY, sort }], compare }).headers();
      return headers[headers.indexOf('STATS.COLUMN.mainShare') - 1];
    };
    expect(after({ ...base, mainMeasure: 'revenue' })).toBe('STATS.COLUMN.revenue');
    expect(after({ ...base, chart: { kind: 'bar-horizontal', measure: 'revenue' } })).toBe(
      'STATS.COLUMN.revenue',
    );
    expect(after(base, { measure: 'revenue', direction: 'desc' })).toBe('STATS.COLUMN.revenue');
    expect(after(base)).toBe('STATS.COLUMN.salesCount');
    // A measure that is not a column of the block is not a choice.
    expect(after({ ...base, mainMeasure: 'refundAmount' })).toBe('STATS.COLUMN.salesCount');
  });

  it('has no share nor change without a measure column, and no share for what is not a sum', () => {
    const only = render({
      spec: { ...PLACES, columns: ['place'] },
      queries: [{ id: 'places', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        places: compareResult([compareRow({ place: 'p1' }, { revenue: [1, 2] })], {
          revenue: [1, 2],
        }),
      },
    });
    expect(only.headers()).toEqual(['STATS.COLUMN.place']);
    const average = render({
      spec: { ...PLACES, columns: ['place', 'averageTicket'] },
      queries: [{ id: 'places', measures: ['averageTicket'], dimensions: ['place'] }],
      compare: {
        places: compareResult([compareRow({ place: 'p1' }, { averageTicket: [1, 2] })], {
          averageTicket: [1, 2],
        }),
      },
    });
    expect(average.headers()).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.averageTicket',
      'STATS.COLUMN.mainChange',
    ]);
  });

  it('does not repeat the share of the sold when the block has it', () => {
    const { headers } = render({
      spec: { ...PLACES, columns: ['place', 'revenue', 'revenueShare'] },
      queries: [{ id: 'places', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        places: compareResult([compareRow({ place: 'p1' }, { revenue: [1, 2] })], {
          revenue: [1, 2],
        }),
      },
    });
    expect(headers()).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.revenue',
      'STATS.COLUMN.mainChange',
      'STATS.COLUMN.revenueShare',
    ]);
  });

  it('sums A and B of the hidden operators, so their change is the one of their sum', () => {
    const { rows } = render({
      spec: { ...PLACES, columns: ['operator', 'revenue'], hidden: 'operator' },
      queries: [{ id: 'places', measures: ['revenue'], dimensions: ['operator'] }],
      compare: {
        places: compareResult(
          [
            compareRow({ operator: 'u1', operatorHidden: false }, { revenue: [10, 20] }),
            compareRow({ operator: 'u2', operatorHidden: true }, { revenue: [1, 2] }),
            compareRow({ operator: 'u3', operatorHidden: true }, { revenue: [3, 1] }),
          ],
          { revenue: [14, 23] },
        ),
      },
    });
    expect(rows()).toEqual([
      ['operator=u1', 'revenue:20', '87%', '▲ +100%'],
      ['operator=__hidden__', 'revenue:3', '13%', '▼ −25%'],
    ]);
  });
});

describe('StatsSection, the average ticket of the hidden rows with a comparison', () => {
  it('is the sold over the sales of the rows summed, for the page and for each side, never the sum of the averages', () => {
    const { rows } = render({
      spec: {
        ...PLACES,
        columns: ['deliveryUser', 'salesCount', 'averageTicket', 'revenue'],
        hidden: 'deliveryUser',
      },
      queries: [
        {
          id: 'places',
          measures: ['salesCount', 'averageTicket', 'revenue'],
          dimensions: ['deliveryUser'],
        },
      ],
      compare: {
        places: compareResult(
          [
            compareRow(
              { deliveryUser: 'u1', deliveryUserHidden: false },
              { salesCount: [2, 4], averageTicket: [10, 10], revenue: [20, 40] },
            ),
            compareRow(
              { deliveryUser: 'u2', deliveryUserHidden: true },
              { salesCount: [1, 1], averageTicket: [10, 30], revenue: [10, 30] },
            ),
            compareRow(
              { deliveryUser: 'u3', deliveryUserHidden: true },
              { salesCount: [1, 3], averageTicket: [30, 10], revenue: [30, 10] },
            ),
          ],
          { salesCount: [4, 8], averageTicket: [15, 10], revenue: [60, 80] },
        ),
      },
    });
    // Side B of the hidden rows: 40 over 4 sales is 10, and 10 against the 20 of side A is half.
    expect(rows()[1]).toEqual([
      'deliveryUser=__hidden__',
      'salesCount:4',
      '50%',
      '▲ +100%',
      'averageTicket:10▼ −50%',
      'revenue:40 0%',
    ]);
  });
});

describe('StatsSection, big numbers with a comparison', () => {
  const KPI: Spec = {
    kind: 'kpi',
    id: 'k',
    title: 'K',
    query: 'q',
    measures: ['revenue', 'refundAmount', 'discount', 'salesCount'],
  };
  const QUERY: StatsQuery = {
    id: 'q',
    measures: ['revenue', 'refundAmount', 'discount', 'salesCount'],
  };

  function figures(
    totals: Parameters<typeof compareResult>[1],
    meta?: Parameters<typeof compareAnswer>[1],
  ) {
    const page = render({
      spec: KPI,
      queries: [QUERY],
      compare: { q: compareResult([], totals) },
      meta,
    });
    const figure = (index: number) => page.root.querySelectorAll('.figure')[index]!;
    return {
      ...page,
      change: (index: number) => figure(index).querySelector('dd.change'),
      reference: (index: number) => figure(index).querySelector('dd.reference')?.textContent,
      value: (index: number) => figure(index).querySelector('dd')!.textContent,
    };
  }

  it('shows the value of B, the change against A with its mark and tone, and what A is', () => {
    const page = figures({
      revenue: [100, 150],
      refundAmount: [10, 20],
      discount: [20, 10],
      salesCount: [8, 4],
    });
    expect(page.value(0)).toBe('revenue:150');
    const text = (index: number) => page.change(index)!.textContent!.replace(/\s+/g, ' ').trim();
    expect(text(0)).toBe('▲ +50%');
    expect(page.change(0)!.getAttribute('data-tone')).toBe('good');
    // A rise of the refunds is for the worse, a fall of the discounts for the better.
    expect(text(1)).toBe('▲ +100%');
    expect(page.change(1)!.getAttribute('data-tone')).toBe('bad');
    expect(text(2)).toBe('▼ −50%');
    expect(page.change(2)!.getAttribute('data-tone')).toBe('good');
    expect(text(3)).toBe('▼ −50%');
    expect(page.change(3)!.getAttribute('data-tone')).toBe('bad');
    expect(page.reference(0)).toBe(
      'STATS.COMPARISON.REFERENCE {"value":"revenue:100","period":"STATS.COMPARISON.RANGE {\\"from\\":\\"dm(2026-10-01)\\",\\"to\\":\\"dm(2026-10-30)\\"}"}',
    );
  });

  it('names the day of A when it is one, and until when it was read when the day in progress was cut', () => {
    const day = figures(
      { revenue: [100, 150] },
      { a: { period: { from: '2026-11-23', to: '2026-11-23' } } },
    );
    expect(day.reference(0)).toContain('"period":"wd(2026-11-23)"');
    const cut = figures(
      { revenue: [100, 150] },
      {
        a: {
          period: { from: '2026-11-23', to: '2026-11-23' },
          cut: '2026-11-23T14:02:00.000Z',
          timezone: 'Europe/Rome',
        },
      },
    );
    expect(cut.reference(0)).toContain(
      'STATS.COMPARISON.UNTIL {\\"days\\":\\"wd(2026-11-23)\\",\\"time\\":\\"t(2026-11-23T14:02:00.000Z,Europe/Rome)\\"}',
    );
  });

  it('says "nuovo" for what A did not have, and has no badge where both sides are 0', () => {
    const page = figures({
      revenue: [0, 5],
      refundAmount: [0, 0],
      discount: [3, 3],
      salesCount: [1, 1],
    });
    expect(page.change(0)!.textContent!.trim()).toBe('STATS.COMPARISON.NEW');
    expect(page.change(1)).toBeNull();
    expect(page.reference(1)).toBeUndefined();
    expect(page.change(2)!.textContent!.trim()).toBe('0%');
    expect(page.change(2)!.getAttribute('data-tone')).toBe('none');
  });

  it('shows the plain numbers when the page does not compare', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        fakeChartRuntime().provider,
        { provide: StatsFormat, useValue: FORMAT },
        { provide: StatsFilters, useValue: { grain: () => null } },
        { provide: StatsExportApi, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.spec.set(KPI);
    fixture.componentInstance.results.set({
      q: statsResult([], { revenue: 5, refundAmount: 0, discount: 0, salesCount: 1 }),
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dd.change')).toBeNull();
  });
});

describe('StatsSection, charts with a comparison', () => {
  const SERIES = (dimension: 'day' | 'week' | 'month') => ({
    spec: {
      kind: 'table',
      id: 's',
      title: 'S',
      query: 's',
      columns: [dimension, 'revenue'],
      chart: { kind: 'line', measure: 'revenue' },
    } satisfies Spec,
    queries: [{ id: 's', measures: ['revenue'], dimensions: [dimension] }] satisfies StatsQuery[],
  });
  const calendarRow = (
    dimension: string,
    index: number,
    a: string | null,
    b: string | null,
    revenue: [number, number],
    presence: 'both' | 'a' | 'b' = 'both',
  ) =>
    compareRow(
      { [`${dimension}Index`]: index, [`${dimension}A`]: a, [`${dimension}B`]: b },
      { revenue },
      presence,
    );
  const lastOption = (page: { charts: { options: unknown[] } }) =>
    page.charts.options.at(-1) as {
      series: { name: string; data: (number | null)[]; lineStyle?: { type: string } }[];
    };

  it.each(['day', 'week', 'month'] as const)(
    'draws the %s of the reference as a dashed series, by position, with a gap where A has no such day',
    async (dimension) => {
      const { spec, queries } = SERIES(dimension);
      const page = render({
        spec,
        queries,
        compare: {
          s: compareResult(
            [
              calendarRow(dimension, 1, 'a1', 'b1', [10, 12]),
              calendarRow(dimension, 2, 'a2', 'b2', [20, 25]),
              calendarRow(dimension, 3, null, 'b3', [0, 7], 'b'),
              calendarRow(dimension, 4, 'a4', null, [9, 0], 'a'),
            ],
            { revenue: [39, 44] },
          ),
        },
      });
      expect(page.chartRows()).toEqual([
        [`${dimension}=b1`, 'revenue:12', 'revenue:10'],
        [`${dimension}=b2`, 'revenue:25', 'revenue:20'],
        [`${dimension}=b3`, 'revenue:7', '–'],
      ]);
      await page.settle();
      const option = lastOption(page);
      expect(option.series.map((series) => series.name)).toEqual([
        'STATS.COLUMN.revenue',
        'STATS.COMPARISON.SERIES',
      ]);
      expect(option.series[1]!.lineStyle).toEqual({ type: 'dashed' });
    },
  );

  it('aligns a chart by hour with the same hours of the reference, from the opening of the store', () => {
    const page = render({
      spec: {
        kind: 'table',
        id: 's',
        title: 'S',
        query: 's',
        columns: ['hour', 'revenue'],
        chart: { kind: 'line', measure: 'revenue' },
      },
      queries: [{ id: 's', measures: ['revenue'], dimensions: ['hour'] }],
      startHour: '22:00',
      compare: {
        s: compareResult(
          [
            compareRow({ hour: 22 }, { revenue: [4, 6] }),
            compareRow({ hour: 23 }, { revenue: [5, 0] }, 'a'),
            compareRow({ hour: 0 }, { revenue: [1, 2] }),
          ],
          { revenue: [10, 8] },
        ),
      },
    });
    const rows = page.chartRows();
    expect(rows).toHaveLength(24);
    expect(rows.slice(0, 3)).toEqual([
      ['hour=22', 'revenue:6', 'revenue:4'],
      ['hour=23', 'revenue:0', 'revenue:5'],
      ['hour=0', 'revenue:2', 'revenue:1'],
    ]);
    expect(rows[3]).toEqual(['hour=1', 'revenue:0', '–']);
  });

  it('has no reference series for bars by time, nor for a line over something that is not time', async () => {
    const bars = render({
      ...SERIES('day'),
      spec: {
        ...SERIES('day').spec,
        chart: { kind: 'bar', measure: 'revenue' },
      },
      compare: {
        s: compareResult([calendarRow('day', 1, 'a1', 'b1', [1, 2])], { revenue: [1, 2] }),
      },
    });
    await bars.settle();
    expect(lastOption(bars).series).toHaveLength(1);
    const places = render({
      spec: {
        kind: 'table',
        id: 's',
        title: 'S',
        query: 's',
        columns: ['place', 'revenue'],
        chart: { kind: 'line', measure: 'revenue' },
      },
      queries: [{ id: 's', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        s: compareResult([compareRow({ place: 'p1' }, { revenue: [1, 2] })], { revenue: [1, 2] }),
      },
    });
    await places.settle();
    expect(lastOption(places).series).toHaveLength(1);
  });

  it('draws the bars of the reference beside the bars of parts, from the comparison of each row', () => {
    const page = render({
      spec: {
        kind: 'table',
        id: 's',
        title: 'S',
        query: 's',
        columns: ['place', 'revenue'],
        chart: { kind: 'bar-horizontal', measure: 'revenue' },
      },
      queries: [{ id: 's', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        s: compareResult(
          [
            compareRow({ place: 'p1' }, { revenue: [4, 10] }),
            compareRow({ place: 'p2' }, { revenue: [0, 3] }, 'b'),
          ],
          { revenue: [4, 13] },
        ),
      },
    });
    expect(page.chartRows()).toEqual([
      ['place=p1', 'revenue:10', 'revenue:4'],
      ['place=p2', 'revenue:3', 'revenue:0'],
    ]);
    // A store that only has rows in the joined answer has nothing to compare with.
    const joined = render({
      spec: {
        kind: 'table',
        id: 's',
        title: 'S',
        query: 's',
        columns: ['place', 'revenue', 'creditNotesCount'],
        chart: { kind: 'bar-horizontal', measure: 'revenue' },
        join: { query: 'n', dimension: 'place', measures: ['creditNotesCount'], title: 'N' },
      },
      queries: [
        { id: 's', measures: ['revenue'], dimensions: ['place'] },
        { id: 'n', measures: ['creditNotesCount'], dimensions: ['place'] },
      ],
      compare: {
        s: compareResult([compareRow({ place: 'p1' }, { revenue: [4, 10] })], { revenue: [4, 10] }),
        n: compareResult([compareRow({ place: 'p9' }, { creditNotesCount: [0, 1] })], {
          creditNotesCount: [0, 1],
        }),
      },
    });
    expect(joined.chartRows()).toEqual([
      ['place=p1', 'revenue:10', 'revenue:4'],
      ['place=p9', 'revenue:0', '–'],
    ]);
  });

  it('draws a breakdown as bars sorted by value, "others" last, with the share beside each bar', async () => {
    const page = render({
      spec: {
        kind: 'table',
        id: 's',
        title: 'S',
        query: 's',
        columns: ['place', 'revenue'],
        chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
      },
      queries: [{ id: 's', measures: ['revenue'], dimensions: ['place'] }],
      compare: {
        s: compareResult(
          [
            compareRow({ place: 'p1' }, { revenue: [1, 10] }),
            compareRow({ place: '__others__' }, { revenue: [1, 50] }, 'both', true),
            compareRow({ place: 'p2' }, { revenue: [1, 30] }),
          ],
          { revenue: [3, 90] },
        ),
      },
    });
    expect(page.chartRows()).toEqual([
      ['place=p2', 'revenue:30', 'revenue:1'],
      ['place=p1', 'revenue:10', 'revenue:1'],
      ['place=__others__', 'revenue:50', 'revenue:1'],
    ]);
    await page.settle();
    const option = page.charts.options.at(-1) as {
      grid: { right: number };
      series: { label: { formatter: (params: { dataIndex: number }) => string } }[];
    };
    const formatter = option.series[0]!.label.formatter;
    expect([0, 1, 2, 3].map((dataIndex) => formatter({ dataIndex }))).toEqual([
      '33.3%',
      '11.1%',
      '55.6%',
      '',
    ]);
    expect(option.grid.right).toBe(64);
  });
});

describe('StatsSection, the changes of the blocks the page computes', () => {
  describe('a pivot', () => {
    const PIVOT: Spec = {
      kind: 'pivot',
      id: 'pivot',
      title: 'PIVOT',
      query: 'q',
      rows: 'paymentChannel',
      columns: 'documentType',
      measure: 'paymentAmount',
      rowValues: ['cash', 'card'],
      columnValues: ['receipt', 'invoice'],
    };
    const QUERY: StatsQuery = {
      id: 'q',
      measures: ['paymentAmount'],
      dimensions: ['paymentChannel', 'documentType'],
    };

    it('has the change of each sum under it, from every row of the reference, a dash where none', () => {
      const { headers, rows, footer } = render({
        spec: PIVOT,
        queries: [QUERY],
        compare: {
          q: compareResult(
            [
              compareRow(
                { paymentChannel: 'cash', documentType: 'receipt' },
                { paymentAmount: [10, 15] },
              ),
              compareRow(
                { paymentChannel: 'card', documentType: 'receipt' },
                { paymentAmount: [4, 0] },
                'a',
              ),
              compareRow(
                { paymentChannel: 'card', documentType: null },
                { paymentAmount: [0, 2] },
                'b',
              ),
              compareRow(
                { paymentChannel: null, documentType: 'quote' },
                { paymentAmount: [1, 0] },
                'a',
              ),
            ],
            { paymentAmount: [14, 17] },
          ),
        },
      });
      expect(headers()).toEqual([
        'STATS.COLUMN.paymentChannel',
        'documentType=receipt',
        'documentType=invoice',
        'documentType=',
        'STATS.TOTAL',
      ]);
      // Cash rose; card/receipt only A had; card with no type only B has; nothing was invoiced;
      // the quote with no method only A had counts in the total of A.
      expect(rows()).toEqual([
        [
          'paymentChannel=cash',
          'paymentAmount:15▲ +50%',
          'paymentAmount:0 –',
          'paymentAmount:0 –',
          'paymentAmount:15▲ +50%',
        ],
        [
          'paymentChannel=card',
          'paymentAmount:0▼ −100%',
          'paymentAmount:0 –',
          'paymentAmount:2 STATS.COMPARISON.NEW',
          'paymentAmount:2▼ −50%',
        ],
      ]);
      expect(footer()).toEqual([
        'STATS.TOTAL',
        'paymentAmount:15▲ +7.1%',
        'paymentAmount:0 –',
        'paymentAmount:2 STATS.COMPARISON.NEW',
        'paymentAmount:17▲ +13.3%',
      ]);
    });
  });

  describe('the balance of the games', () => {
    const BALANCE: Spec = {
      kind: 'winsBalance',
      id: 'balance',
      title: 'BALANCE',
      sold: 'sold',
      soldTypes: 'soldTypes',
      query: 'wins',
    };
    // what the view gamesBalance derives for each side: the games with what they sold and paid
    const line = (key: string, soldAmount: number, winsCount: number, winsAmount: number) => ({
      key,
      product: { product: key },
      winProduct: winsCount === 0 ? null : { winProduct: key },
      soldAmount,
      winsCount,
      winsAmount,
    });
    const balanceOf = (
      lines: ReturnType<typeof line>[],
      totals: [number, number, number],
      soldTruncated = false,
    ) => ({
      lines,
      soldTotal: totals[0],
      winsCountTotal: totals[1],
      winsAmountTotal: totals[2],
      soldTruncated,
      winsTruncated: false,
    });

    it('has the change of every number of a game and of the totals, "nuovo" for a game A had not', () => {
      const { rows, footer } = render({
        spec: BALANCE,
        queries: [],
        compare: {},
        model: balanceOf([line('g1', 300, 2, 40), line('g2', 200, 0, 0)], [500, 2, 40]),
        referenceModel: balanceOf([line('g1', 200, 1, 20)], [400, 1, 20]),
      });
      expect(rows()).toEqual([
        ['product=g1', '€300▲ +50%', '#2▲ +100%', '€40▲ +100%', '€260▲ +44.4%'],
        [
          'product=g2',
          '€200 STATS.COMPARISON.NEW',
          '#0 STATS.COMPARISON.NEW',
          '€0 STATS.COMPARISON.NEW',
          '€200 STATS.COMPARISON.NEW',
        ],
      ]);
      expect(footer()).toEqual([
        'STATS.TOTAL',
        '€500▲ +25%',
        '#2▲ +100%',
        '€40▲ +100%',
        '€460▲ +21.1%',
      ]);
    });

    it('cannot say a game is new when the answers of the reference were cut', () => {
      const { rows } = render({
        spec: BALANCE,
        queries: [],
        compare: {},
        model: balanceOf([line('g1', 300, 0, 0)], [300, 0, 0]),
        referenceModel: balanceOf([], [0, 0, 0], true),
      });
      expect(rows()).toEqual([
        [
          'product=g1',
          '€300 STATS.COMPARISON.UNKNOWN',
          '#0 STATS.COMPARISON.UNKNOWN',
          '€0 STATS.COMPARISON.UNKNOWN',
          '€300 STATS.COMPARISON.UNKNOWN',
        ],
      ]);
    });
  });

  describe('the figures of the customers', () => {
    const FIGURES: Spec = {
      kind: 'customerFigures',
      id: 'figures',
      title: 'FIGURES',
      query: 'customers',
      distinct: 'distinct',
    };
    const QUERIES: StatsQuery[] = [
      { id: 'customers', measures: ['salesCount', 'revenue'], dimensions: ['customer'] },
      { id: 'distinct', measures: ['customersCount'] },
    ];
    const figures = (root: HTMLElement) =>
      [...root.querySelectorAll('.figure')].map((figure) =>
        [...figure.querySelectorAll('dd')].map((dd) => dd.textContent!.replace(/\s+/g, ' ').trim()),
      );

    it('has the change of each figure against the same figure of the reference', () => {
      const { root } = render({
        spec: FIGURES,
        queries: QUERIES,
        compare: {
          customers: compareResult(
            [
              compareRow({ customer: 'c1' }, { salesCount: [4, 6], revenue: [100, 120] }),
              compareRow({ customer: 'c2' }, { salesCount: [0, 0], revenue: [0, 0] }),
            ],
            { salesCount: [4, 6], revenue: [100, 120] },
          ),
          distinct: compareResult([], { customersCount: [2, 2] }),
        },
      });
      const reference = (value: string) =>
        `STATS.COMPARISON.REFERENCE ${JSON.stringify({
          value,
          period: `STATS.COMPARISON.RANGE ${JSON.stringify({ from: 'dm(2026-10-01)', to: 'dm(2026-10-30)' })}`,
        })}`;
      // The ticket is the sold over the sales of each side: 100 / 4 against 120 / 6.
      expect(figures(root)).toEqual([
        ['#2', '0%', reference('#2')],
        ['€120', '▲ +20%', reference('€100')],
        ['€20', '▼ −20%', reference('€25')],
      ]);
    });

    it('has no change for what the rows of a side cannot tell, nor without the answer of the reference', () => {
      const cut = render({
        spec: FIGURES,
        queries: QUERIES,
        compare: {
          customers: compareResult(
            [compareRow({ customer: 'c1' }, { salesCount: [4, 6], revenue: [100, 120] })],
            { salesCount: [4, 6], revenue: [100, 120] },
            { a: true, b: false },
          ),
          distinct: compareResult([], { customersCount: [0, 0] }),
        },
      });
      expect(figures(cut.root)).toEqual([['#0'], ['€120'], ['€20']]);
      const without = render({
        spec: FIGURES,
        queries: QUERIES,
        compare: {
          customers: compareResult(
            [compareRow({ customer: 'c1' }, { salesCount: [4, 6], revenue: [100, 120] })],
            { salesCount: [4, 6], revenue: [100, 120] },
          ),
        },
      });
      expect(figures(without.root)).toEqual([['#0'], ['€120'], ['€20']]);
    });
  });
});

describe('StatsSection, trend under the big numbers', () => {
  const KPI: Spec = {
    kind: 'kpi',
    id: 'k',
    title: 'K',
    query: 'q',
    spark: 'trend',
    measures: ['revenue', 'averageTicket'],
  };
  const trend = (dimension: 'day' | 'hour'): StatsQuery => ({
    id: 'trend',
    measures: ['revenue', 'averageTicket'],
    dimensions: [dimension],
  });
  const TOTALS = { revenue: [100, 150], averageTicket: [10, 12] } as const;

  function sparks(page: ReturnType<typeof render>) {
    return [...page.root.querySelectorAll('.figure fc-sparkline svg')];
  }

  it('draws the trend of each number by day, side A dashed and aligned by position, and names it', () => {
    const page = render({
      spec: KPI,
      queries: [{ id: 'q', measures: ['revenue', 'averageTicket'] }, trend('day')],
      compare: {
        q: compareResult([], TOTALS),
        trend: compareResult([
          compareRow(
            { dayIndex: 1, dayA: '2026-10-01', dayB: '2026-11-01' },
            { revenue: [10, 20], averageTicket: [5, 6] },
          ),
          compareRow(
            { dayIndex: 2, dayA: '2026-10-02', dayB: '2026-11-02' },
            { revenue: [30, 40], averageTicket: [7, 8] },
          ),
        ]),
      },
    });
    const [revenue, ticket] = sparks(page);
    expect(revenue!.getAttribute('aria-label')).toBe(
      'STATS.SPARK.DAY {"measure":"STATS.COLUMN.revenue"}, STATS.SPARK.REFERENCE',
    );
    expect(ticket!.getAttribute('aria-label')).toContain('STATS.COLUMN.averageTicket');
    expect(revenue!.querySelector('path.line')!.getAttribute('d')).toBe('M2 18 L2 18 L98 2');
    expect(revenue!.querySelector('path.reference')!.getAttribute('d')).toBe('M2 26 L2 26 L98 10');
  });

  it('draws the 24 hours from the opening of the store', () => {
    const page = render({
      spec: KPI,
      queries: [{ id: 'q', measures: ['revenue', 'averageTicket'] }, trend('hour')],
      startHour: '05:00',
      compare: {
        q: compareResult([], TOTALS),
        trend: compareResult([
          compareRow({ hour: 5 }, { revenue: [10, 20], averageTicket: [5, 6] }),
        ]),
      },
    });
    const [revenue] = sparks(page);
    expect(revenue!.getAttribute('aria-label')).toContain('STATS.SPARK.HOUR');
    // 05:00 is the first hour of the line, the 23 after it have nothing.
    expect(revenue!.querySelector('path.line')!.getAttribute('d')!.split('L')).toHaveLength(25);
  });

  it('starts at midnight while the answer does not say the opening of the store', () => {
    const page = render({
      spec: KPI,
      queries: [{ id: 'q', measures: ['revenue', 'averageTicket'] }, trend('hour')],
      compare: {
        q: compareResult([], TOTALS),
        trend: compareResult([
          compareRow({ hour: 0 }, { revenue: [10, 20], averageTicket: [5, 6] }),
        ]),
      },
    });
    expect(sparks(page)).toHaveLength(2);
  });
});
