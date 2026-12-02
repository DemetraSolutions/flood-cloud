import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { MongoClient } from 'mongodb';
import { addDays } from '../../src/semantic/accounting-day.ts';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats, run } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { IDS, seedStatsFixture } from '../helpers/stats-fixture.ts';
import { S10, seedSt10Fixture } from '../helpers/st10-fixture.ts';
import { S9, seedSt9Fixture } from '../helpers/st9-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

before(async () => {
  fixture = await openFixtureClient();
  await seedStatsFixture(fixture, prefix);
  await seedSt9Fixture(fixture, prefix);
  await seedSt10Fixture(fixture, prefix);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const round2 = (value: number): number => Math.round(value * 100) / 100;
/** The Monday of the ISO week of a day. */
const mondayOf = (day: string): string => addDays(day, 1 - (new Date(`${day}T00:00:00Z`).getUTCDay() || 7));

/** Reads the same measures by day, by week and by month in one request. */
async function byPeriods(group: string, body: Record<string, unknown>, measures: string[]): Promise<{ day: QueryResult; week: QueryResult; month: QueryResult }> {
  const { results } = await run(stats.databases, { ...body, queries: ['day', 'week', 'month'].map((dimension) => ({ id: dimension, measures, dimensions: [dimension] })) }, context({ groupId: group }));
  return { day: results['day'] as QueryResult, week: results['week'] as QueryResult, month: results['month'] as QueryResult };
}

/** The additive measures of the rows of a result added up by a key of their `day`. */
function groupDays(day: QueryResult, key: (day: string) => string, measures: string[]): Map<string, Record<string, number>> {
  const groups = new Map<string, Record<string, number>>();
  for (const row of day.rows) {
    const sums = groups.get(key(row['day'] as string)) ?? Object.fromEntries(measures.map((measure) => [measure, 0]));
    for (const measure of measures) {
      sums[measure] = round2((sums[measure] as number) + (row[measure] as number));
    }
    groups.set(key(row['day'] as string), sums);
  }
  return groups;
}

/** Checks that the rows of a week or month dimension are the days of the same data grouped by the Monday or the month, in chronological order. */
function assertGrouped(result: QueryResult, day: QueryResult, dimension: 'week' | 'month', measures: string[]): void {
  const expected = groupDays(day, (value) => (dimension === 'week' ? mondayOf(value) : value.slice(0, 7)), measures);
  assert.deepEqual(result.rows.map((row) => row[dimension]), [...expected.keys()].sort());
  for (const row of result.rows) {
    assert.deepEqual(Object.fromEntries(measures.map((measure) => [measure, row[measure]])), expected.get(row[dimension] as string), `${dimension} ${String(row[dimension])}`);
  }
  assert.deepEqual(result.totals, day.totals);
}

test('sales by week and by month: the Monday and the month of the ACCOUNTING day of each place, chronological, the same data as the days', async () => {
  const measures = ['revenue', 'salesCount'];
  const { day, week, month } = await byPeriods(IDS.groupA, { from: '2026-05-04', to: '2026-06-16', places: [IDS.place1, IDS.place2] }, measures);
  // sales exist in May (the 4th, 5th, 10th) and in June (the 15th and 16th)
  assert.deepEqual(week.rows.map((row) => row['week']), ['2026-05-04', '2026-06-15']);
  assert.deepEqual(month.rows.map((row) => row['month']), ['2026-05', '2026-06']);
  assertGrouped(week, day, 'week', measures);
  assertGrouped(month, day, 'month', measures);
  // a credit note of the night of Sunday the 10th (04:00 local on the 11th) stays in that week, the one written at 05:00 local on the 11th opens the next
  const { week: documents, day: documentDays } = await byPeriods(IDS.groupA, { from: '2026-05-04', to: '2026-05-24', places: [IDS.place1] }, ['creditNotesAmount', 'creditNotesCount']);
  assert.deepEqual(documentDays.rows.filter((row) => ['2026-05-10', '2026-05-11'].includes(row['day'] as string)).map((row) => row['creditNotesCount']), [4, 1]);
  assert.deepEqual(documents.rows.map((row) => row['week']).slice(0, 2), ['2026-05-04', '2026-05-11']);
  assertGrouped(documents, documentDays, 'week', ['creditNotesAmount', 'creditNotesCount']);
});

test('ratio measures and distinct counts are computed on the grouped data, never from the days', async () => {
  const measures = ['revenue', 'salesCount', 'averageTicket', 'averagePerCover', 'customersCount'];
  const { week, month } = await byPeriods(IDS.groupA, { from: '2026-05-04', to: '2026-06-16', places: [IDS.place1, IDS.place2] }, measures);
  for (const [result, dimension, range] of [
    [week, 'week', (key: string): [string, string] => [key < '2026-05-04' ? '2026-05-04' : key, addDays(key, 6) > '2026-06-16' ? '2026-06-16' : addDays(key, 6)]],
    [month, 'month', (key: string): [string, string] => (key === '2026-05' ? ['2026-05-04', '2026-05-31'] : ['2026-06-01', '2026-06-16'])],
  ] as const) {
    for (const row of result.rows) {
      const [from, to] = range(row[dimension] as string);
      const plain = (await run(stats.databases, { from, to, places: [IDS.place1, IDS.place2], queries: [{ id: 'p', measures }] }, context())).results['p'] as QueryResult;
      assert.deepEqual(Object.fromEntries(measures.map((measure) => [measure, row[measure]])), plain.totals, `${dimension} ${String(row[dimension])}`);
    }
  }
  // a customer who buys on several days of a week is ONE customer of the week: the distinct count is not the sum of the days
  const days = (await run(stats.databases, { from: '2026-05-04', to: '2026-05-10', places: [IDS.place1], queries: [{ id: 'd', measures: ['customersCount'], dimensions: ['day'] }, { id: 'w', measures: ['customersCount'], dimensions: ['week'] }] }, context())).results;
  const daily = (days['d'] as QueryResult).rows.reduce((sum, row) => sum + (row['customersCount'] as number), 0);
  assert.ok(((days['w'] as QueryResult).rows[0]?.['customersCount'] as number) <= daily);
});

test('winnings and logs by week and month, and next to another dimension', async () => {
  const wins = ['winsAmount', 'winsCount'];
  const won = await byPeriods(S9.group, { from: '2026-05-01', to: '2026-05-12' }, wins);
  assert.deepEqual(won.week.rows.map((row) => row['week']), ['2026-04-27', '2026-05-04', '2026-05-11']);
  assert.deepEqual(won.month.rows.map((row) => row['month']), ['2026-05']);
  assertGrouped(won.week, won.day, 'week', wins);
  assertGrouped(won.month, won.day, 'month', wins);
  const logs = ['logDiscountOnTotal', 'logPriceChanges'];
  const logged = await byPeriods(S10.group, { from: '2026-05-04', to: '2026-05-05' }, logs);
  assertGrouped(logged.week, logged.day, 'week', logs);
  assertGrouped(logged.month, logged.day, 'month', logs);
  const { results } = await run(stats.databases, { from: '2026-05-01', to: '2026-06-16', queries: [{ id: 'q', measures: ['revenue'], dimensions: ['month', 'place'] }] }, context());
  assert.deepEqual((results['q'] as QueryResult).rows.map((row) => row['month']), [...(results['q'] as QueryResult).rows.map((row) => row['month'] as string)].sort());
});
