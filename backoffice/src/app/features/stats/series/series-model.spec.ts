import { OTHERS, StatsRow } from '../stats.types';
import { calendarModel, shareModel, trailingAverage } from './series-model';

const result = (rows: StatsRow[], truncated = false) => ({ rows, totals: {}, truncated });

describe('shareModel', () => {
  const rows: StatsRow[] = [
    { day: '2026-11-02', paymentChannel: 'electronic', paymentAmount: 30 },
    { day: '2026-11-01', paymentChannel: 'cash', paymentAmount: 10 },
    { day: '2026-11-01', paymentChannel: 'electronic', paymentAmount: 30 },
    { day: '2026-11-02', paymentChannel: 'cash', paymentAmount: 10 },
    { day: '2026-11-03', paymentChannel: 'cash', paymentAmount: 0 },
  ];

  it('is the share of each series in each period, the periods oldest first and the largest series first', () => {
    const model = shareModel(result(rows), 'day', 'paymentChannel', 'paymentAmount')!;
    expect(model.times).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(model.lines.map((line) => line.row['paymentChannel'])).toEqual(['electronic', 'cash']);
    expect(model.lines[0]!.amounts).toEqual([30, 30, 0]);
    expect(model.lines[0]!.shares).toEqual([0.75, 0.75, null]);
    expect(model.lines[1]!.shares).toEqual([0.25, 0.25, null]);
    expect(model.cut).toBe(false);
  });

  it('adds up to 1 in every period that has an amount, and has a gap (null, never NaN) where the whole is 0', () => {
    const model = shareModel(result(rows), 'day', 'paymentChannel', 'paymentAmount')!;
    const sums = model.times.map((_, index) =>
      model.lines.reduce((sum, line) => sum + (line.shares[index] ?? 0), 0),
    );
    expect(sums).toEqual([1, 1, 0]);
    expect(model.lines.flatMap((line) => line.shares).some(Number.isNaN)).toBe(false);
  });

  it('counts a negative or missing value as 0 and keeps the series with no row in a period at 0', () => {
    const model = shareModel(
      result([
        { week: '2026-11-02', orderChannel: 'counter', revenue: 50 },
        { week: '2026-11-02', orderChannel: 'table', revenue: -20 },
        { week: '2026-11-09', orderChannel: 'table', revenue: null },
        { week: '2026-11-09', orderChannel: 'counter', revenue: 10 },
      ]),
      'week',
      'orderChannel',
      'revenue',
    )!;
    expect(model.lines.map((line) => line.amounts)).toEqual([
      [50, 10],
      [0, 0],
    ]);
    expect(model.lines[1]!.shares).toEqual([0, 0]);
  });

  it('names a series with no value (null) as one of its own and leaves out the rows of the "others" row', () => {
    const model = shareModel(
      result(
        [
          { month: '2026-10', paymentType: null, revenue: 5 },
          { month: '2026-10', paymentType: 'a', revenue: 15 },
          { month: OTHERS, paymentType: OTHERS, revenue: 99 },
          { month: '2026-10', paymentType: OTHERS, revenue: 99 },
          { month: null, paymentType: 'a', revenue: 99 },
        ],
        true,
      ),
      'month',
      'paymentType',
      'revenue',
    )!;
    expect(model.lines.map((line) => line.row['paymentType'])).toEqual(['a', null]);
    expect(model.cut).toBe(true);
  });

  it('says it is cut when rows were left out even if the server did not flag them', () => {
    const model = shareModel(
      result([
        { day: '2026-11-01', paymentType: 'a', revenue: 1 },
        { day: OTHERS, paymentType: 'a', revenue: 1 },
      ]),
      'day',
      'paymentType',
      'revenue',
    );
    expect(model!.cut).toBe(true);
  });

  it('has no model without rows to share', () => {
    expect(shareModel(null, 'day', 'paymentType', 'revenue')).toBeNull();
    expect(shareModel(result([]), 'day', 'paymentType', 'revenue')).toBeNull();
    expect(
      shareModel(
        result([{ day: OTHERS, paymentType: OTHERS, revenue: 1 }]),
        'day',
        'paymentType',
        'revenue',
      ),
    ).toBeNull();
  });
});

describe('trailingAverage', () => {
  const days = Array.from({ length: 9 }, (_, index) => `2026-11-0${index + 1}`);

  it('has no average in the first 6 days of the period, then the mean of the last 7 calendar days', () => {
    const values = [7, 7, 7, 7, 7, 7, 14, 0, 7];
    const average = trailingAverage(days, values, '2026-11-01', 7);
    expect(average.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(average[6]).toBe(8);
    expect(average[7]).toBeCloseTo((7 * 5 + 14 + 0) / 7);
    expect(average[8]).toBeCloseTo((7 * 4 + 14 + 0 + 7) / 7);
  });

  it('counts a calendar day with no row inside the period as 0', () => {
    const average = trailingAverage(
      ['2026-11-01', '2026-11-07', '2026-11-09'],
      [70, 70, 70],
      '2026-11-01',
      7,
    );
    // Days 2 to 6 sold nothing: (70 + 0 * 5 + 70) / 7; the 9th reaches back to the 3rd: (0 * 4 + 70 + 0 + 70) / 7.
    expect(average).toEqual([null, 20, 20]);
  });

  it('starts at the period it is given, also when its first days have no row', () => {
    expect(trailingAverage(['2026-11-07'], [7], '2026-11-01', 7)).toEqual([1]);
    expect(trailingAverage(['2026-11-07'], [7], '2026-11-02', 7)).toEqual([null]);
  });

  it('takes the first day of the rows when the period is not known, and has nothing without rows', () => {
    expect(trailingAverage(['2026-11-03', '2026-11-09'], [7, 7], null, 7)).toEqual([null, 2]);
    expect(trailingAverage([], [], null, 7)).toEqual([]);
  });
});

describe('calendarModel', () => {
  // 2026-11-01 is a Sunday, 2026-12-01 a Tuesday.
  const range = { from: '2026-11-01', to: '2026-12-01' };

  it('lays the days out as weeks by weekday, Monday first, with the days outside the period empty', () => {
    const model = calendarModel(
      result([
        { day: '2026-11-01', revenue: 10 },
        { day: '2026-11-02', revenue: 20 },
        { day: '2026-12-01', revenue: 5 },
      ]),
      range,
      'revenue',
    )!;
    expect(model.weeks).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
    ]);
    expect(model.rows).toHaveLength(7);
    // Week of 26 Oct: only Sunday 1 November is in the period.
    expect(model.rows.map((cells) => cells[0])).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      { day: '2026-11-01', value: 10 },
    ]);
    // Monday 2 November sold 20, Tuesday 3 had no row: 0.
    expect(model.rows[0]![1]).toEqual({ day: '2026-11-02', value: 20 });
    expect(model.rows[1]![1]).toEqual({ day: '2026-11-03', value: 0 });
    // Week of 30 Nov: Monday and Tuesday are in the period, the rest is not.
    expect(model.rows.map((cells) => cells[5])).toEqual([
      { day: '2026-11-30', value: 0 },
      { day: '2026-12-01', value: 5 },
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('reads a value that is not a number as 0 and ignores rows with no real day', () => {
    const model = calendarModel(
      result([
        { day: '2026-11-02', revenue: null },
        { day: 'x', revenue: 9 },
      ]),
      { from: '2026-11-02', to: '2026-11-02' },
      'revenue',
    )!;
    expect(model.weeks).toEqual(['2026-11-02']);
    expect(model.rows[0]![0]).toEqual({ day: '2026-11-02', value: 0 });
  });

  it('has no model without rows', () => {
    expect(calendarModel(null, range, 'revenue')).toBeNull();
    expect(calendarModel(result([{ day: OTHERS, revenue: 1 }]), range, 'revenue')).toBeNull();
  });
});
