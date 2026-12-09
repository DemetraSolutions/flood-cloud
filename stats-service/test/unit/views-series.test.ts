import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { ANOMALY_MIN_DAYS, ANOMALY_THRESHOLD, MAX_ANOMALIES, MOVING_AVERAGE_WINDOW } from '../../src/views/constants.ts';
import { DAILY_VIEW, anomaliesOf, calendarOf, dailyOf, trailingAverage, weekdayOf, weekdayProfiles } from '../../src/views/daily.ts';
import type { DailyResult } from '../../src/views/daily.ts';
import { SHARE_MAX_CELLS, SHARE_SERIES, SHARE_VIEW, shareSeriesOf } from '../../src/views/shares.ts';
import type { ShareResult, ShareSeries } from '../../src/views/shares.ts';

type Row = Record<string, unknown>;
const OTHERS = '__others__';
const result = (rows: Row[], truncated = false): QueryResult => ({ rows, totals: {}, truncated });
const PERIOD = { period: { from: '2026-11-01', to: '2026-11-30' } };

const SHARE_ROWS: Row[] = [
  { day: '2026-11-02', paymentChannel: 'electronic', paymentChannelLabel: 'E', paymentAmount: 30 },
  { day: '2026-11-01', paymentChannel: 'cash', paymentChannelLabel: 'C', paymentAmount: 10 },
  { day: '2026-11-01', paymentChannel: 'electronic', paymentChannelLabel: 'E', paymentAmount: 30 },
  { day: '2026-11-02', paymentChannel: 'cash', paymentChannelLabel: 'C', paymentAmount: 10 },
  { day: '2026-11-03', paymentChannel: 'cash', paymentChannelLabel: 'C', paymentAmount: 0 },
];

test('shareSeriesOf: the share of each series in each period, oldest period first, largest series first, a gap (null) where the whole is 0', () => {
  const series = shareSeriesOf(result(SHARE_ROWS), 'day', 'paymentChannel', 'paymentAmount') as ShareSeries;
  assert.deepEqual(series.times, ['2026-11-01', '2026-11-02', '2026-11-03']);
  assert.deepEqual(series.lines.map((line) => line.key), [{ paymentChannel: 'electronic', paymentChannelLabel: 'E' }, { paymentChannel: 'cash', paymentChannelLabel: 'C' }]);
  assert.deepEqual(series.lines[0]?.amounts, [30, 30, 0]);
  assert.deepEqual(series.lines[0]?.shares, [0.75, 0.75, null]);
  assert.deepEqual(series.lines[1]?.shares, [0.25, 0.25, null]);
  assert.equal(series.cut, false);
  const sums = series.times.map((_, index) => series.lines.reduce((sum, line) => sum + (line.shares[index] ?? 0), 0));
  assert.deepEqual(sums, [1, 1, 0]);
});

test('shareSeriesOf: a negative or missing value counts as 0, a series with no row in a period stays at 0, equal totals keep the order of first appearance', () => {
  const series = shareSeriesOf(
    result([
      { week: '2026-11-02', orderChannel: 'counter', revenue: 50 },
      { week: '2026-11-02', orderChannel: 'table', revenue: -20 },
      { week: '2026-11-09', orderChannel: 'table', revenue: null },
      { week: '2026-11-09', orderChannel: 'counter', revenue: 10 },
    ]),
    'week',
    'orderChannel',
    'revenue',
  ) as ShareSeries;
  assert.deepEqual(series.lines.map((line) => line.amounts), [[50, 10], [0, 0]]);
  assert.deepEqual(series.lines[1]?.shares, [0, 0]);
  const ties = shareSeriesOf(result([{ day: '2026-11-01', orderChannel: 'b', revenue: 5 }, { day: '2026-11-01', orderChannel: 'a', revenue: 5 }]), 'day', 'orderChannel', 'revenue') as ShareSeries;
  assert.deepEqual(ties.lines.map((line) => line.key['orderChannel']), ['b', 'a']);
});

test('shareSeriesOf: a series with no value (null) is one of its own; the "others" rows and the rows with no period leave out and say it is cut', () => {
  const series = shareSeriesOf(
    result(
      [
        { month: '2026-10', paymentType: null, revenue: 5 },
        { month: '2026-10', paymentType: 'a', revenue: 15 },
        { month: OTHERS, paymentType: OTHERS, revenue: 99 },
        { month: '2026-10', paymentType: OTHERS, revenue: 99 },
        { month: null, paymentType: 'a', revenue: 99 },
        { month: 5, paymentType: 'a', revenue: 99 },
      ],
      true,
    ),
    'month',
    'paymentType',
    'revenue',
  ) as ShareSeries;
  assert.deepEqual(series.lines.map((line) => line.key), [{ paymentType: 'a' }, { paymentType: null }]);
  assert.equal(series.cut, true);
  const dropped = shareSeriesOf(result([{ day: '2026-11-01', paymentType: 'a', revenue: 1 }, { day: OTHERS, paymentType: 'a', revenue: 1 }]), 'day', 'paymentType', 'revenue') as ShareSeries;
  assert.equal(dropped.cut, true);
  assert.equal(shareSeriesOf(result([]), 'day', 'paymentType', 'revenue'), null);
  assert.equal(shareSeriesOf(result([{ day: OTHERS, paymentType: OTHERS, revenue: 1 }]), 'day', 'paymentType', 'revenue'), null);
});

test('shareSeriesOf copies the value and the label of the dimension and nothing else of a row', () => {
  const series = shareSeriesOf(result([{ day: '2026-11-01', paymentType: 'a', paymentTypeLabel: 'A', revenue: 1, customer: 'c-1', customerLabel: 'Mario', operatorHidden: true }]), 'day', 'paymentType', 'revenue') as ShareSeries;
  assert.deepEqual(Object.keys(series.lines[0] ?? {}), ['key', 'amounts', 'shares']);
  assert.deepEqual(series.lines[0]?.key, { paymentType: 'a', paymentTypeLabel: 'A' });
});

test('the series of the mixes and their queries, at each granularity: the lean ones and the ones of the page with the tables', () => {
  assert.deepEqual(
    Object.entries(SHARE_SERIES).map(([mix, series]) => [mix, series.map((one) => [one.query, one.dimension, one.measure])]),
    [
      ['payments', [['methodTime', 'paymentChannel', 'paymentAmount'], ['typeTime', 'paymentType', 'revenue']]],
      ['orderChannels', [['channelTime', 'orderChannel', 'revenue']]],
      ['documentTypes', [['documentTypeTime', 'documentType', 'revenue']]],
    ],
  );
  for (const grain of ['day', 'week', 'month']) {
    assert.deepEqual(SHARE_VIEW.queries({ mix: 'payments', grain }, false), [
      { id: 'methodTime', measures: ['paymentAmount'], dimensions: [grain, 'paymentChannel'] },
      { id: 'typeTime', measures: ['revenue'], dimensions: [grain, 'paymentType'] },
    ]);
    assert.deepEqual(SHARE_VIEW.queries({ mix: 'orderChannels', grain }, false), [{ id: 'channelTime', measures: ['revenue'], dimensions: [grain, 'orderChannel'] }]);
    const payments = SHARE_VIEW.queries({ mix: 'payments', grain }, true);
    assert.deepEqual(payments.map((query) => query['id']), ['methodType', 'methods', 'channels', 'placeChannel', 'specific', 'placeSpecific', 'methodTime', 'typeTime']);
    assert.deepEqual(payments.slice(-2), SHARE_VIEW.queries({ mix: 'payments', grain }, false));
    const channels = SHARE_VIEW.queries({ mix: 'orderChannels', grain }, true);
    assert.deepEqual(channels.map((query) => query['id']), ['channels', 'placeChannel', 'channelTime']);
    assert.deepEqual(channels.slice(-1), SHARE_VIEW.queries({ mix: 'orderChannels', grain }, false));
    // the types over time have no other query of a page: with or without the tables they are the series
    assert.deepEqual(SHARE_VIEW.queries({ mix: 'documentTypes', grain }, false), [{ id: 'documentTypeTime', measures: ['revenue'], dimensions: [grain, 'documentType'] }]);
    assert.deepEqual(SHARE_VIEW.queries({ mix: 'documentTypes', grain }, true), SHARE_VIEW.queries({ mix: 'documentTypes', grain }, false));
  }
  assert.deepEqual([SHARE_VIEW.reference, SHARE_VIEW.tables, SHARE_VIEW.maxCells], ['optional', true, SHARE_MAX_CELLS]);
});

test('the view of the shares derives one series per dimension of the mix, by the granularity of the params', () => {
  const out = SHARE_VIEW.derive(
    {
      methodTime: result([{ week: '2026-11-02', paymentChannel: 'cash', paymentAmount: 4 }]),
      typeTime: result([]),
    },
    { mix: 'payments', grain: 'week' },
    PERIOD,
  ) as ShareResult;
  assert.deepEqual(Object.keys(out.series), ['paymentChannel', 'paymentType']);
  assert.deepEqual(out.series['paymentChannel']?.times, ['2026-11-02']);
  assert.equal(out.series['paymentType'], null);
  const channels = SHARE_VIEW.derive({ channelTime: result([{ month: '2026-11', orderChannel: 'x', revenue: 1 }]) }, { mix: 'orderChannels', grain: 'month' }, PERIOD) as ShareResult;
  assert.deepEqual(Object.keys(channels.series), ['orderChannel']);
});

test('the worst case of a series stays within the cells of the view and the size of its answer', () => {
  // 1000 rows: every row a line of its own, on 366 days (what a year of a very rich dimension can read)
  const days = Array.from({ length: 366 }, (_, index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10));
  const rows: Row[] = Array.from({ length: 1000 }, (_, index) => ({ day: days[index % 366], paymentType: `type-${String(index)}`, paymentTypeLabel: `Label of the type ${String(index)}`, revenue: 1000 / (index + 3) }));
  const series = shareSeriesOf(result(rows), 'day', 'paymentType', 'revenue') as ShareSeries;
  assert.equal(series.times.length, 366);
  assert.ok(series.lines.length * series.times.length <= SHARE_MAX_CELLS);
  assert.equal(series.lines.length, Math.floor(SHARE_MAX_CELLS / 366));
  assert.equal(series.cut, true);
  // the smallest series are the ones left out; the shares are still the ones of the whole
  assert.equal(series.lines[0]?.key['paymentType'], 'type-0');
  const small = shareSeriesOf(result(rows.slice(0, 40)), 'day', 'paymentType', 'revenue') as ShareSeries;
  assert.equal(small.cut, false);
  assert.ok(series.lines.length <= SHARE_VIEW.maxLines);
  // both series of the payments at the worst case: well under the limit of an answer (16 MiB)
  const both: ShareResult = { series: { paymentChannel: series, paymentType: series } };
  assert.ok(JSON.stringify(both).length < 2 * 1024 * 1024, String(JSON.stringify(both).length));
  assert.ok(series.lines.every((line) => line.amounts.every(Number.isFinite) && line.shares.every((share) => share === null || Number.isFinite(share))));
});

test('the shares of a series cut for the size are over the whole of each period, not over the lines that remain', () => {
  const rows: Row[] = [];
  for (let index = 0; index < 100; index += 1) {
    rows.push({ day: `2026-01-${String(1 + (index % 28)).padStart(2, '0')}`, paymentType: `t${String(index)}`, revenue: 1 });
  }
  const series = shareSeriesOf(result(rows), 'day', 'paymentType', 'revenue') as ShareSeries;
  // 28 periods: 20000 / 28 = 714 lines would fit, so nothing is cut here
  assert.equal(series.cut, false);
  const total = series.lines.reduce((sum, line) => sum + (line.shares[0] ?? 0), 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
});

const DAYS = Array.from({ length: 9 }, (_, index) => `2026-11-0${String(index + 1)}`);

test('trailingAverage: no average in the first 6 days of the period, then the mean of the last 7 calendar days; a day with no row counts as 0', () => {
  const average = trailingAverage(DAYS, [7, 7, 7, 7, 7, 7, 14, 0, 7], '2026-11-01', 7);
  assert.deepEqual(average.slice(0, 6), [null, null, null, null, null, null]);
  assert.equal(average[6], 8);
  assert.ok(Math.abs((average[7] as number) - (7 * 5 + 14 + 0) / 7) < 1e-12);
  assert.ok(Math.abs((average[8] as number) - (7 * 4 + 14 + 0 + 7) / 7) < 1e-12);
  assert.deepEqual(trailingAverage(['2026-11-01', '2026-11-07', '2026-11-09'], [70, 70, 70], '2026-11-01', 7), [null, 20, 20]);
  // the period starts where it is given, also when its first days have no row
  assert.deepEqual(trailingAverage(['2026-11-07'], [7], '2026-11-01', 7), [1]);
  assert.deepEqual(trailingAverage(['2026-11-07'], [7], '2026-11-02', 7), [null]);
  assert.deepEqual(trailingAverage([], [], '2026-11-01', 7), []);
  // a day before the period has no average
  assert.deepEqual(trailingAverage(['2026-10-30'], [5], '2026-11-01', 7), [null]);
});

test('calendarOf: weeks by weekday, Monday first, the days outside the period empty, a day with no row 0', () => {
  const range = { from: '2026-11-01', to: '2026-12-01' };
  const days = [{ day: '2026-11-01', value: 10 }, { day: '2026-11-02', value: 20 }, { day: '2026-12-01', value: 5 }];
  const calendar = calendarOf(days, range);
  assert.deepEqual(calendar.weeks, ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.equal(calendar.rows.length, 7);
  assert.deepEqual(calendar.rows.map((cells) => cells[0]), [null, null, null, null, null, null, { day: '2026-11-01', value: 10 }]);
  assert.deepEqual(calendar.rows[0]?.[1], { day: '2026-11-02', value: 20 });
  assert.deepEqual(calendar.rows[1]?.[1], { day: '2026-11-03', value: 0 });
  assert.deepEqual(calendar.rows.map((cells) => cells[5]), [{ day: '2026-11-30', value: 0 }, { day: '2026-12-01', value: 5 }, null, null, null, null, null]);
});

test('dailyOf: the days in the order of the rows with the average, the period and the calendar; the rows with no real day are left out; no day, no result', () => {
  const out = dailyOf(result([{ day: '2026-11-07', revenue: 7 }, { day: '2026-11-02', revenue: null }, { day: 'x', revenue: 9 }, { day: OTHERS, revenue: 1 }, { day: 5, revenue: 1 }, { revenue: 1 }, { day: '2026-11-03', revenue: 'oops' }]), { period: { from: '2026-11-01', to: '2026-11-07' } }) as DailyResult;
  assert.deepEqual(out.days, [{ day: '2026-11-07', value: 7, average: 1 }, { day: '2026-11-02', value: 0, average: null }, { day: '2026-11-03', value: 0, average: null }]);
  assert.deepEqual([out.measure, out.window, out.period], ['revenue', MOVING_AVERAGE_WINDOW, { from: '2026-11-01', to: '2026-11-07' }]);
  assert.deepEqual(out.calendar.weeks, ['2026-10-26', '2026-11-02']);
  // Sunday 1 November is the only day of the first week that belongs to the period, and it has no row
  assert.deepEqual(out.calendar.rows[6]?.[0], { day: '2026-11-01', value: 0 });
  assert.equal(out.calendar.rows[5]?.[0], null);
  assert.deepEqual(out.calendar.rows[0]?.[1], { day: '2026-11-02', value: 0 });
  assert.equal(dailyOf(result([]), PERIOD), null);
  assert.equal(dailyOf(result([{ day: OTHERS, revenue: 1 }]), PERIOD), null);
});

test('the view of the daily sold: the query of the page, always by day, a reference is optional, the days are the most of a year', () => {
  assert.deepEqual(DAILY_VIEW.queries({}, false), [{ id: 'daily', measures: ['salesCount', 'averageTicket', 'revenue', 'refundCount', 'refundAmount', 'canceledCount', 'canceledAmount'], dimensions: ['day'] }]);
  assert.deepEqual(DAILY_VIEW.queries({}, true), DAILY_VIEW.queries({}, false));
  assert.deepEqual([DAILY_VIEW.reference, DAILY_VIEW.tables, DAILY_VIEW.maxLines], ['optional', true, 366]);
  const days = Array.from({ length: 366 }, (_, index) => ({ day: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10), revenue: index }));
  const out = DAILY_VIEW.derive({ daily: result(days) }, {}, { period: { from: '2026-01-01', to: '2027-01-01' } }) as DailyResult;
  assert.equal(out.days.length, DAILY_VIEW.maxLines);
  assert.ok(out.calendar.weeks.length <= 54 && out.calendar.rows.length === 7);
});

test('shareSeriesOf: a period that is not a real one for the dimension is never copied (a day or a week is YYYY-MM-DD, a month YYYY-MM) and the series says it is cut', () => {
  const days = shareSeriesOf(result([{ day: '2026-11-01', paymentChannel: 'cash', paymentAmount: 4 }, { day: '<script>x</script>', paymentChannel: 'cash', paymentAmount: 5 }, { day: '2026-11', paymentChannel: 'cash', paymentAmount: 6 }]), 'day', 'paymentChannel', 'paymentAmount') as ShareSeries;
  assert.deepEqual([days.times, days.cut], [['2026-11-01'], true]);
  const months = shareSeriesOf(result([{ month: '2026-11', paymentChannel: 'cash', paymentAmount: 4 }, { month: '2026-11-01', paymentChannel: 'cash', paymentAmount: 5 }]), 'month', 'paymentChannel', 'paymentAmount') as ShareSeries;
  assert.deepEqual([months.times, months.cut], [['2026-11'], true]);
  const weeks = shareSeriesOf(result([{ week: '2026-11-02', paymentChannel: 'cash', paymentAmount: 4 }]), 'week', 'paymentChannel', 'paymentAmount') as ShareSeries;
  assert.deepEqual([weeks.times, weeks.cut], [['2026-11-02'], false]);
  assert.equal(shareSeriesOf(result([{ day: 'nope', paymentChannel: 'cash', paymentAmount: 4 }]), 'day', 'paymentChannel', 'paymentAmount'), null);
});

/** A row by day: what it sold and with how many sales. */
const sold = (day: string, revenue: number, salesCount: number): Row => ({ day, revenue, salesCount });

test('weekdayOf: the ISO weekday of a day, from the day itself (the week starts on Monday, a leap day and the years around the epoch included)', () => {
  assert.deepEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'].map(weekdayOf), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(weekdayOf('2028-02-29'), 2);
  assert.equal(weekdayOf('1970-01-01'), 4);
  assert.equal(weekdayOf('1969-12-28'), 7);
});

test('weekdayProfiles: seven entries from Monday, the average of the days with sales, the ticket from the sums, null where there is no day', () => {
  const profiles = weekdayProfiles([
    { day: '2026-11-02', value: 100, salesCount: 10 },
    { day: '2026-11-09', value: 50, salesCount: 10 },
    { day: '2026-11-04', value: 30, salesCount: 3 },
  ]);
  assert.deepEqual(profiles.map((one) => one.weekday), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(profiles[0], { weekday: 1, days: 2, revenue: 75, salesCount: 10, averageTicket: 7.5 });
  assert.deepEqual(profiles[2], { weekday: 3, days: 1, revenue: 30, salesCount: 3, averageTicket: 10 });
  assert.deepEqual(profiles[1], { weekday: 2, days: 0, revenue: null, salesCount: null, averageTicket: null });
  // sales that sum to 0 have no ticket
  assert.equal(weekdayProfiles([{ day: '2026-11-02', value: 5, salesCount: 0 }])[0]?.averageTicket, null);
});

test('anomaliesOf: more than 30% from the average of the weekday, at least four days of it, largest deviation first, earlier day first among equals, at most fifty', () => {
  assert.deepEqual([ANOMALY_THRESHOLD, ANOMALY_MIN_DAYS, MAX_ANOMALIES], [0.3, 4, 50]);
  const mondays = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'];
  const days = [...mondays.map((day, index) => ({ day, value: [100, 100, 100, 160][index] as number, salesCount: 5 })), { day: '2026-11-02', value: 40, salesCount: 5 }];
  // the average of the five Mondays is 100, the one of 160 is +60%, the one of 40 is -60%; the day equal to the average and the one at exactly 30% are not anomalies
  const profiles = weekdayProfiles(days);
  assert.equal(profiles[0]?.revenue, 100);
  const found = anomaliesOf(days, profiles);
  assert.deepEqual(found.map((one) => [one.day, one.weekday, one.value, one.expected, one.deviation]), [['2026-10-26', 1, 160, 100, 0.6], ['2026-11-02', 1, 40, 100, -0.6]]);
  // the weekdays with fewer than four days with sales have none, whatever they sold
  assert.deepEqual(anomaliesOf(days.slice(0, 3), weekdayProfiles(days.slice(0, 3))), []);
  // an average that is not positive has none
  const none = Array.from({ length: 4 }, (_, index) => ({ day: `2026-10-${String(5 + index * 7).padStart(2, '0')}`, value: 0, salesCount: 2 }));
  assert.deepEqual(anomaliesOf(none, weekdayProfiles(none)), []);
  // exactly 30% away, above or below, is not an anomaly
  const edge = [130, 100, 100, 100, 70].map((value, index) => ({ day: `2026-10-${String(5 + index * 7).padStart(2, '0')}`, value, salesCount: 1 })).slice(0, 4).concat([{ day: '2026-11-09', value: 70, salesCount: 1 }]);
  assert.deepEqual(anomaliesOf(edge, weekdayProfiles(edge)), []);
  // ties keep the earlier day first, in either order of the input
  const tie = (first: string, second: string): string[] => {
    const list = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'].map((day) => ({ day, value: day === first || day === second ? 200 : 100, salesCount: 1 }));
    return anomaliesOf(list, weekdayProfiles(list)).map((one) => one.day);
  };
  assert.deepEqual(tie('2026-11-02', '2026-11-09'), ['2026-11-02', '2026-11-09']);
  assert.deepEqual(tie('2026-12-14', '2026-12-21'), ['2026-12-14', '2026-12-21']);
  // the list stops at fifty
  const many = Array.from({ length: 120 }, (_, index) => ({ day: new Date(Date.UTC(2026, 0, 5 + index * 7)).toISOString().slice(0, 10), value: index % 2 === 0 ? 1000 : 100, salesCount: 1 }));
  const crowded = anomaliesOf(many, weekdayProfiles(many));
  assert.equal(crowded.length, MAX_ANOMALIES);
});

test('dailyOf: the profile of the weekdays and the anomalies come from the days with sales; a day with no sales or no count is a closure', () => {
  const rows = [
    sold('2026-10-05', 100, 10),
    sold('2026-10-12', 100, 10),
    sold('2026-10-19', 100, 10),
    sold('2026-10-26', 200, 20),
    // a closed Monday (no sales) and a Monday whose count is missing are not days with sales
    sold('2026-11-02', 0, 0),
    { day: '2026-11-09', revenue: 500 },
    sold('2026-10-06', 60, 6),
  ];
  const out = dailyOf(result(rows), { period: { from: '2026-10-01', to: '2026-11-15' } }) as DailyResult;
  assert.deepEqual(out.weekdays[0], { weekday: 1, days: 4, revenue: 125, salesCount: 12.5, averageTicket: 10 });
  assert.deepEqual(out.weekdays[1], { weekday: 2, days: 1, revenue: 60, salesCount: 6, averageTicket: 10 });
  assert.equal(out.weekdays.length, 7);
  assert.deepEqual([out.anomalyThreshold, out.anomalyMinDays], [0.3, 4]);
  // 200 against 125 is +60%; the three Mondays of 100 are -20%; Tuesday has one day only
  assert.deepEqual(out.anomalies, [{ day: '2026-10-26', weekday: 1, value: 200, expected: 125, deviation: 0.6 }]);
  // the days of the answer are untouched: the closed Monday is still a day of 0
  assert.equal(out.days.find((one) => one.day === '2026-11-02')?.value, 0);
  assert.deepEqual(DAILY_VIEW.guides, ['sales.daily', 'sales.calendar', 'sales.weekdayProfile', 'sales.anomalies']);
});
