import { compareRow } from '../../../testing/stats';
import {
  abcTableOf,
  attentionTableOf,
  calendarTableOf,
  CsvTexts,
  growthTableOf,
  marginsTableOf,
  shareSeriesTableOf,
} from './stats-export-tables';
import { StatsFormat } from './stats-format';
import { DayCalendarSection, ShareSeriesSection } from './stats-spec';
import { AbcResult, GrowthResult, MarginsResult } from './stats-views';
import { OTHERS, StatsResult, StatsRow } from './stats.types';

/** Keys as they are (with their parameters) and a dimension as its label, else its value. */
const TEXTS: CsvTexts = {
  t: (key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`),
  format: {
    dimension: (dimension: string, row: StatsRow) =>
      String(row[`${dimension}Label`] ?? row[dimension] ?? ''),
  } as unknown as StatsFormat,
};

const result = (rows: StatsRow[], totals: Record<string, number | null> = {}): StatsResult => ({
  rows,
  totals,
  truncated: false,
});

const key = (code: string): StatsRow => ({
  product: code,
  productCode: code,
  productLabel: `Product ${code}`,
});

const figures = (count: number, countShare: number, valueShare: number) => ({
  count,
  countShare,
  valueShare,
});

describe('abcTableOf', () => {
  const ranked: AbcResult = {
    measure: 'revenue',
    valueMeasure: 'lineRevenue',
    limits: { a: 80, b: 95 },
    lines: [
      { key: key('a'), value: 90, share: 0.9, cumulative: 0.9, class: 'A', others: false },
      {
        key: { product: OTHERS, productLabel: 'Altri' },
        value: 10,
        share: 0.1,
        cumulative: 1,
        class: 'C',
        others: true,
      },
    ],
    classes: { A: figures(1, 1, 0.9), B: figures(0, 0, 0), C: figures(0, 0, 0.1) },
    truncated: true,
    negatives: 0,
    excluded: null,
  };

  it('has the figures of each class', () => {
    const table = abcTableOf('figures', 'Classi', 'revenue', ranked, TEXTS);
    expect(table.title).toBe('Classi');
    expect(table.columns).toEqual([
      'STATS.ABC.CLASS_HEADER',
      'STATS.ABC.CSV.PRODUCTS',
      'STATS.ABC.CSV.PRODUCTS_SHARE',
      'STATS.ABC.CSV.MEASURE_SHARE {"name":"STATS.ABC.MEASURE.revenue"}',
    ]);
    expect(table.rows[0]).toEqual([
      'A',
      { kind: 'count', value: 1 },
      { kind: 'amount', value: 100 },
      { kind: 'amount', value: 90 },
    ]);
    expect(table.rows.map((row) => row[0])).toEqual(['A', 'B', 'C']);
  });

  it('has the points of the Pareto chart and the ranking, the others row with no code', () => {
    expect(abcTableOf('pareto', 'Pareto', 'revenue', ranked, TEXTS).rows).toEqual([
      ['Product a', { kind: 'amount', value: 90 }, { kind: 'amount', value: 90 }],
      ['Altri', { kind: 'amount', value: 10 }, { kind: 'amount', value: 100 }],
    ]);
    const ranking = abcTableOf('ranking', 'Classifica', 'quantity', null, TEXTS);
    expect(ranking.columns).toHaveLength(6);
    expect(ranking.rows).toEqual([]);
    expect(abcTableOf('ranking', 'Classifica', 'revenue', ranked, TEXTS).rows[1]).toEqual([
      '',
      'Altri',
      { kind: 'amount', value: 10 },
      { kind: 'amount', value: 10 },
      { kind: 'amount', value: 100 },
      'C',
    ]);
  });

  it('leaves the products with a negative margin out of the Pareto, with no class in the ranking', () => {
    const answer: AbcResult = {
      ...ranked,
      measure: 'margin',
      valueMeasure: 'marginAverage',
      lines: [
        { key: key('a'), value: 10, share: 1, cumulative: 1, class: 'A', others: false },
        { key: key('loss'), value: -5, share: null, cumulative: null, class: null, others: false },
      ],
      truncated: false,
      negatives: 1,
    };
    expect(abcTableOf('pareto', 'P', 'margin', answer, TEXTS).rows).toHaveLength(1);
    expect(abcTableOf('ranking', 'R', 'margin', answer, TEXTS).rows[1]).toEqual([
      'loss',
      'Product loss',
      { kind: 'amount', value: -5 },
      { kind: 'amount', value: null },
      { kind: 'amount', value: null },
      '',
    ]);
  });

  it('has no rows with nothing to class', () => {
    expect(abcTableOf('figures', 'Classi', 'revenue', null, TEXTS).rows).toEqual([]);
  });
});

describe('marginsTableOf', () => {
  const nameless: StatsRow = { product: 'b', productLabel: 'Product b' };
  const margins: MarginsResult = {
    points: [
      { key: key('a'), revenue: 100, margin: 30, marginality: 0.3 },
      { key: nameless, revenue: 100, margin: 2, marginality: 0.02 },
    ],
    medianRevenue: 100,
    medianMarginality: 0.16,
    byMargin: [0, 1],
    toReview: [1],
    excludedCount: 0,
    excludedShare: null,
    truncated: false,
  };

  it('has a row per product of the card, with the code empty when the row has none', () => {
    const table = marginsTableOf('scatter', 'Margini', margins, TEXTS);
    expect(table.columns).toEqual([
      'STATS.COLUMN.productCode',
      'STATS.COLUMN.product',
      'STATS.COLUMN.lineRevenue',
      'STATS.COLUMN.marginAverage',
      'STATS.MARGINS.MARGINALITY',
    ]);
    expect(table.rows).toContainEqual([
      'a',
      'Product a',
      { kind: 'amount', value: 100 },
      { kind: 'amount', value: 30 },
      { kind: 'amount', value: 30 },
    ]);
    expect(table.rows.some((row) => row[0] === '')).toBe(true);
    expect(marginsTableOf('ranking', 'R', margins, TEXTS).rows).toHaveLength(2);
    expect(marginsTableOf('review', 'D', margins, TEXTS).rows.map((row) => row[1])).toEqual([
      'Product b',
    ]);
    expect(marginsTableOf('review', 'D', null, TEXTS).rows).toEqual([]);
  });
});

describe('growthTableOf', () => {
  const row = (code: string, a: number, b: number) =>
    compareRow({ product: code, productLabel: `Product ${code}` }, { lineRevenue: [a, b] });
  const growth: GrowthResult = {
    growth: [row('up', 10, 30)],
    decline: [row('down', 40, 20)],
    truncated: { a: false, b: false },
  };

  it('has the difference of each product of the chart, the growth first', () => {
    expect(growthTableOf('chart', 'Crescita', growth, TEXTS).rows).toEqual([
      ['Product up', { kind: 'amount', value: 20 }],
      ['Product down', { kind: 'amount', value: -20 }],
    ]);
  });

  it('has both values, the difference and the change of the products that grew or declined', () => {
    const up = growthTableOf('up', 'Crescono', growth, TEXTS);
    expect(up.columns).toHaveLength(5);
    expect(up.rows).toHaveLength(1);
    expect(up.rows[0]!.slice(0, 4)).toEqual([
      'Product up',
      { kind: 'amount', value: 10 },
      { kind: 'amount', value: 30 },
      { kind: 'amount', value: 20 },
    ]);
    expect(growthTableOf('down', 'Calano', growth, TEXTS).rows[0]![0]).toBe('Product down');
  });

  it('has no rows without a result', () => {
    expect(growthTableOf('up', 'Crescono', null, TEXTS).rows).toEqual([]);
  });
});

describe('attentionTableOf', () => {
  const sale = (operator: string, figures: Record<string, number>) =>
    ({
      operator,
      operatorLabel: operator,
      place: 'p1',
      placeLabel: 'Centro',
      ...figures,
    }) as StatsRow;
  const answers = {
    sales: result([
      sale('u1', { salesCount: 50, revenue: 500, averageTicket: 10, refundAmount: 15 }),
    ]),
    salesByPlace: result([
      {
        place: 'p1',
        placeLabel: 'Centro',
        salesCount: 100,
        revenue: 1000,
        averageTicket: 10,
        refundAmount: 10,
      },
    ]),
    log: result([]),
    logByPlace: result([]),
  };

  it('has the two big numbers', () => {
    const table = attentionTableOf('figures', 'Attenzione', answers, TEXTS);
    expect(table.rows).toEqual([
      ['STATS.ATTENTION.ANALYSED', { kind: 'count', value: 1 }],
      ['STATS.ATTENTION.FLAGGED', { kind: 'count', value: 1 }],
    ]);
  });

  it('has a row per operator and store with each ratio next to the one of the store', () => {
    const table = attentionTableOf('table', 'Operatori', answers, TEXTS);
    expect(table.columns).toContain(
      'STATS.ATTENTION.CSV.PLACE {"name":"STATS.ATTENTION.SIGNAL.refunds"}',
    );
    const [row] = table.rows;
    expect(row).toHaveLength(table.columns.length);
    expect(row!.slice(0, 6)).toEqual([
      'u1',
      'Centro',
      { kind: 'count', value: 50 },
      { kind: 'amount', value: 500 },
      { kind: 'amount', value: 3 },
      { kind: 'amount', value: 1 },
    ]);
    expect(row!.at(-1)).toEqual({ kind: 'count', value: 1 });
  });
});

describe('shareSeriesTableOf', () => {
  const section: ShareSeriesSection = {
    kind: 'shareSeries',
    id: 'channels',
    title: 'STATS.SECTION.CHANNELS',
    query: 'channels',
    time: 'day',
    dimension: 'paymentChannel',
    measure: 'paymentAmount',
  } as ShareSeriesSection;

  it('has a row per period and part with the amount and its share', () => {
    const answer = result([
      { day: '2026-11-01', paymentChannel: 'cash', paymentAmount: 10 },
      { day: '2026-11-01', paymentChannel: 'card', paymentAmount: 30 },
    ]);
    const table = shareSeriesTableOf('Canali', section, answer, TEXTS);
    expect(table.columns).toEqual([
      'STATS.COLUMN.day',
      'STATS.COLUMN.paymentChannel',
      'STATS.COLUMN.paymentAmount',
      'STATS.ABC.SHARE',
    ]);
    expect(table.rows).toEqual([
      ['2026-11-01', 'card', { kind: 'amount', value: 30 }, { kind: 'amount', value: 75 }],
      ['2026-11-01', 'cash', { kind: 'amount', value: 10 }, { kind: 'amount', value: 25 }],
    ]);
    expect(shareSeriesTableOf('Canali', section, null, TEXTS).rows).toEqual([]);
  });
});

describe('calendarTableOf', () => {
  const section: DayCalendarSection = {
    kind: 'dayCalendar',
    id: 'calendar',
    title: 'STATS.SECTION.CALENDAR',
    query: 'calendar',
    measure: 'salesCount',
    note: 'STATS.CALENDAR.NOTE',
  };
  const answer = result([
    { day: '2026-11-03', salesCount: 4 },
    { day: '2026-11-01', salesCount: 2 },
  ]);

  it('has a row per day of the period in order, the days with no answer at 0', () => {
    const table = calendarTableOf(
      'Calendario',
      section,
      answer,
      { from: '2026-11-01', to: '2026-11-03' },
      TEXTS,
    );
    expect(table.columns).toEqual(['STATS.COLUMN.day', 'STATS.COLUMN.salesCount']);
    expect(table.rows).toEqual([
      ['2026-11-01', { kind: 'count', value: 2 }],
      ['2026-11-02', { kind: 'count', value: 0 }],
      ['2026-11-03', { kind: 'count', value: 4 }],
    ]);
  });

  it('has no rows before the period is known or with no answer', () => {
    expect(calendarTableOf('C', section, answer, null, TEXTS).rows).toEqual([]);
    expect(
      calendarTableOf('C', section, null, { from: '2026-11-01', to: '2026-11-03' }, TEXTS).rows,
    ).toEqual([]);
  });
});
