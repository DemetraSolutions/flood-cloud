import { compareResult, compareRow } from '../../../testing/stats';
import { comparedAnswer } from './stats-compare';
import { sparkSeriesOf } from './stats-spark';
import { StatsQuery } from './stats.types';

const DAY: StatsQuery = {
  id: 'trend',
  measures: ['revenue', 'averageTicket'],
  dimensions: ['day'],
};
const HOUR: StatsQuery = {
  id: 'trend',
  measures: ['revenue', 'averageTicket'],
  dimensions: ['hour'],
};

/** The comparison of one query, as the page reads it. */
function compared(query: StatsQuery, rows: ReturnType<typeof compareRow>[]) {
  const answer = comparedAnswer(
    {
      meta: { a: {} as never, b: {} as never },
      results: { trend: compareResult(rows) },
    },
    [query],
  );
  return answer.comparison.queries['trend'];
}

describe('sparkSeriesOf', () => {
  it('follows the rows of the plain answer in order, with no reference', () => {
    const rows = [
      { day: '2026-11-01', revenue: 10, averageTicket: 5 },
      { day: '2026-11-03', revenue: 30, averageTicket: null },
    ];
    expect(sparkSeriesOf('day', 'revenue', rows, undefined, 0)).toEqual({
      values: [10, 30],
      reference: null,
    });
    expect(sparkSeriesOf('day', 'averageTicket', rows, undefined, 0).values).toEqual([5, null]);
    expect(sparkSeriesOf('day', 'revenue', [], undefined, 0)).toEqual({
      values: [],
      reference: null,
    });
  });

  it('puts the 24 hours from the opening, an hour with no row being 0 and a ratio of nothing a gap', () => {
    const rows = [
      { hour: 6, revenue: 10, averageTicket: 4 },
      { hour: 4, revenue: 20, averageTicket: 8 },
    ];
    const revenue = sparkSeriesOf('hour', 'revenue', rows, undefined, 5).values;
    expect(revenue).toHaveLength(24);
    expect(revenue[0]).toBe(0);
    expect(revenue[1]).toBe(10);
    expect(revenue[23]).toBe(20);
    const ticket = sparkSeriesOf('hour', 'averageTicket', rows, undefined, 5);
    expect(ticket.values[0]).toBeNull();
    expect(ticket.values[1]).toBe(4);
    expect(ticket.reference).toBeNull();
  });

  it('aligns the reference by position: the day number of each side, a day only one side has being a gap', () => {
    const query = compared(DAY, [
      compareRow(
        { dayIndex: 2, dayA: '2026-10-02', dayB: '2026-11-02' },
        { revenue: [20, 30], averageTicket: [4, 6] },
      ),
      compareRow(
        { dayIndex: 1, dayA: '2026-10-01', dayB: '2026-11-01' },
        { revenue: [10, 15], averageTicket: [5, 5] },
      ),
      // The days to come of the month: only the reference has them.
      compareRow(
        { dayIndex: 3, dayA: '2026-10-03', dayB: null },
        { revenue: [40, 0], averageTicket: [8, 0] },
        'a',
      ),
      // A day only the period has.
      compareRow(
        { dayIndex: 4, dayA: null, dayB: '2026-11-04' },
        { revenue: [0, 7], averageTicket: [0, 7] },
        'b',
      ),
    ]);
    expect(sparkSeriesOf('day', 'revenue', [], query, 0)).toEqual({
      values: [15, 30, null, 7],
      reference: [10, 20, 40, null],
    });
  });

  it('has no reference when side A has no value of the measure', () => {
    const query = compared(DAY, [
      compareRow(
        { dayIndex: 1, dayA: null, dayB: '2026-11-01' },
        { revenue: [0, 5], averageTicket: [0, 5] },
        'b',
      ),
    ]);
    expect(sparkSeriesOf('day', 'revenue', [], query, 0)).toEqual({ values: [5], reference: null });
  });

  it('compares by hour from the opening, an hour only one side has being 0 (a gap for a ratio)', () => {
    const query = compared(HOUR, [
      compareRow({ hour: 5 }, { revenue: [10, 20], averageTicket: [2, 4] }),
      compareRow({ hour: 6 }, { revenue: [30, 0], averageTicket: [6, 0] }, 'a'),
      compareRow({ hour: 7 }, { revenue: [0, 40], averageTicket: [0, 8] }, 'b'),
    ]);
    const revenue = sparkSeriesOf('hour', 'revenue', [], query, 5);
    expect(revenue.values.slice(0, 4)).toEqual([20, 0, 40, 0]);
    expect(revenue.reference!.slice(0, 4)).toEqual([10, 30, 0, 0]);
    const ticket = sparkSeriesOf('hour', 'averageTicket', [], query, 5);
    expect(ticket.values.slice(0, 4)).toEqual([4, null, 8, null]);
    expect(ticket.reference!.slice(0, 4)).toEqual([2, 6, null, null]);
  });
});
