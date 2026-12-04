import { compareRow } from '../../../testing/stats';
import { StatsComparison } from './stats-compare';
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
import { DayCalendarSection, GrowthSection, ShareSeriesSection } from './stats-spec';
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

const product = (code: string, figures: Record<string, number | null>): StatsRow => ({
  product: code,
  productCode: code,
  productLabel: `Product ${code}`,
  ...figures,
});

/** A product with a full cost: its margin and the bases. */
const costed = (code: string, margin: number, net: number): StatsRow =>
  product(code, {
    lineRevenue: net,
    lineNet: net,
    marginAverage: margin,
    lineNetWithAverageCost: net,
  });

describe('abcTableOf', () => {
  const ranked = result(
    [
      product('a', { lineRevenue: 90 }),
      { product: OTHERS, productLabel: 'Altri', lineRevenue: 10 },
    ],
    { lineRevenue: 100 },
  );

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
    const answer = result([costed('a', 10, 20), costed('loss', -5, 10)], { lineRevenue: 30 });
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

  it('has no rows with no answer', () => {
    expect(abcTableOf('figures', 'Classi', 'revenue', null, TEXTS).rows).toEqual([]);
  });
});

describe('marginsTableOf', () => {
  it('has a row per product of the card, with the code empty when the row has none', () => {
    const answer = result([
      costed('a', 30, 100),
      { ...costed('b', 2, 100), productCode: undefined } as unknown as StatsRow,
    ]);
    const table = marginsTableOf('scatter', 'Margini', answer, TEXTS);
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
    expect(marginsTableOf('ranking', 'R', answer, TEXTS).rows).toHaveLength(2);
    expect(marginsTableOf('review', 'D', null, TEXTS).rows).toEqual([]);
  });
});

describe('growthTableOf', () => {
  const section: GrowthSection = {
    kind: 'growth',
    id: 'growth',
    title: 'STATS.GROWTH.TITLE',
    query: 'growth',
    note: 'STATS.GROWTH.NOTE',
  };
  const row = (code: string, a: number, b: number) =>
    compareRow({ product: code, productLabel: `Product ${code}` }, { lineRevenue: [a, b] });
  const rows = [row('up', 10, 30), row('down', 40, 20)];
  const comparison = {
    queries: { growth: { rows, all: rows, totals: {}, truncated: { a: false, b: false } } },
  } as unknown as StatsComparison;

  it('has the difference of each product of the chart, the growth first', () => {
    expect(growthTableOf('chart', 'Crescita', section, comparison, TEXTS).rows).toEqual([
      ['Product up', { kind: 'amount', value: 20 }],
      ['Product down', { kind: 'amount', value: -20 }],
    ]);
  });

  it('has both values, the difference and the change of the products that grew or declined', () => {
    const up = growthTableOf('up', 'Crescono', section, comparison, TEXTS);
    expect(up.columns).toHaveLength(5);
    expect(up.rows).toHaveLength(1);
    expect(up.rows[0]!.slice(0, 4)).toEqual([
      'Product up',
      { kind: 'amount', value: 10 },
      { kind: 'amount', value: 30 },
      { kind: 'amount', value: 20 },
    ]);
    expect(growthTableOf('down', 'Calano', section, comparison, TEXTS).rows[0]![0]).toBe(
      'Product down',
    );
  });

  it('has no rows without a comparison', () => {
    expect(growthTableOf('up', 'Crescono', section, null, TEXTS).rows).toEqual([]);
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
