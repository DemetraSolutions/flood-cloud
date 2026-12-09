import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { HttpError } from '../../src/http/errors.ts';
import type { DailyResult } from '../../src/views/daily.ts';
import { prepareView } from '../../src/views/execute.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import type { PlacesProfileResult } from '../../src/views/places-profile.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { ShareResult } from '../../src/views/shares.ts';
import type { SeasonalityResult } from '../../src/views/year-seasonality.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { line, sale } from '../helpers/stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const GROUP = '25'.repeat(12);
const P1 = 'b4'.repeat(12); // the accounting day starts at 04:00, Europe/Rome
const P2 = 'b5'.repeat(12); // the accounting day starts at midnight, Europe/Rome
const P3 = 'b6'.repeat(12); // no sales at all

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

/** A sale of `total` in a place at an instant, with one line of one unit. */
const at = (place: string, date: string, total: number, extra: Partial<Parameters<typeof sale>[0]> = {}): Document => sale({ placeId: oid(place), date, total, cash: total, products: [line({ code: 'X', qt: 1, taxed: total, tax: 10 })], ...extra });

before(async () => {
  fixture = await openFixtureClient();
  const common = fixture.db(`${prefix}development_common`);
  const group = fixture.db(`${prefix}development_${GROUP}`);
  await common.collection('groups').insertOne({ _id: oid(GROUP), name: 'T', settings: { stats: { openingTime: null } } });
  await group.collection('places').insertMany([
    { _id: oid(P1), name: 'Uno', timezone: 'Europe/Rome', general: { operatingTime: '04:00' }, trash: false },
    { _id: oid(P2), name: 'Due', timezone: 'Europe/Rome', general: { operatingTime: null }, trash: false },
    { _id: oid(P3), name: 'Tre', timezone: 'Europe/Rome', general: { operatingTime: null }, trash: false },
  ]);
  await group.collection('sales').insertMany([
    // the weekdays: Mondays of October and November 2026 (Rome; the clocks went back on October 25), place 2 sells 100 a Monday, 200 on October 26 and is closed on November 2;
    // that day place 1 sells 50 at 02:30 on Tuesday the 3rd, which for it is still Monday's accounting day
    at(P2, '2026-10-05T10:00:00Z', 100),
    at(P2, '2026-10-12T10:00:00Z', 100),
    at(P2, '2026-10-19T10:00:00Z', 100),
    at(P2, '2026-10-26T10:00:00Z', 200),
    at(P1, '2026-11-03T01:30:00Z', 50),
    at(P2, '2026-11-09T10:00:00Z', 100),
    at(P2, '2026-10-06T10:00:00Z', 60),
    // the document types, September 2026
    at(P2, '2026-09-07T10:00:00Z', 30),
    at(P2, '2026-09-07T11:00:00Z', 10, { receiptType: 'invoice' }),
    at(P2, '2026-09-08T10:00:00Z', 20),
    // the profile of the places, August 2026: place 1 has two sales and five items, place 2 one sale of half a unit (sold by weight)
    sale({ placeId: oid(P1), date: '2026-08-10T10:00:00Z', total: 100, cash: 100, products: [line({ code: 'A', qt: 3, taxed: 20, tax: 10 }), line({ code: 'B', qt: 1, taxed: 40, tax: 10 })] }),
    sale({ placeId: oid(P1), date: '2026-08-11T10:00:00Z', total: 20, cash: 20, products: [line({ code: 'A', qt: 1, taxed: 20, tax: 10 })] }),
    sale({ placeId: oid(P2), date: '2026-08-10T10:00:00Z', total: 30, cash: 30, products: [line({ code: 'W', qt: 0.5, taxed: 60, tax: 10 })] }),
    // the seasonality: today is 2026-12-09 (Rome 11:00), the same moment a year before is 2025-12-09T10:00Z
    at(P2, '2026-01-15T10:00:00Z', 100),
    at(P2, '2026-12-03T10:00:00Z', 40),
    at(P2, '2026-12-09T08:00:00Z', 10),
    // 03:00 in Rome is still November 30 for place 1
    at(P1, '2026-12-01T02:00:00Z', 25),
    at(P2, '2025-01-20T10:00:00Z', 80),
    at(P2, '2025-11-05T10:00:00Z', 60),
    at(P2, '2025-12-05T10:00:00Z', 30),
    at(P2, '2025-12-09T09:00:00Z', 15),
    // after the cut of the same day: not in the reference up to now
    at(P2, '2025-12-09T11:00:00Z', 500),
    // after the day of the reference ended: not in it at all
    at(P2, '2025-12-20T10:00:00Z', 300),
    // place 1 around the 04:00 of its day: November 30 (7, and 3 after the cut of scenario two), December 9 at 04:30 and December 8 at 03:30
    at(P1, '2025-12-01T02:00:00Z', 7),
    at(P1, '2025-12-01T02:40:00Z', 3),
    at(P1, '2025-12-09T03:30:00Z', 11),
    at(P1, '2025-12-09T02:30:00Z', 4),
  ]);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: GROUP, places: 'all' });

/** Runs a view at an instant. */
async function run(body: Record<string, unknown>, now = '2026-12-09T10:00:00Z', scope = ctx): Promise<ViewResponse> {
  const prepared = await prepareView({ databases: stats.databases, context: scope, request: parseViewRequest(body), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(now) });
  return prepared.run();
}

test('salesByDay: the profile of the weekdays and the anomalies, from the accounting day of each place (02:30 of a Tuesday is Monday for a day that starts at 04:00)', async () => {
  const answer = await run({ view: 'salesByDay', from: '2026-10-01', to: '2026-11-15' });
  const result = answer.result as DailyResult;
  // the Mondays with sales: 5, 12, 19 and 26 October (100, 100, 100, 200), 2 November (50, place 1) and 9 November (100): the closed ones leave no row
  const monday = result.weekdays[0];
  assert.deepEqual([monday?.weekday, monday?.days, monday?.salesCount], [1, 6, 1]);
  assert.equal(monday?.revenue, 650 / 6);
  assert.equal(monday?.averageTicket, 650 / 6);
  assert.deepEqual(result.weekdays[1], { weekday: 2, days: 1, revenue: 60, salesCount: 1, averageTicket: 60 });
  assert.deepEqual(result.weekdays.map((one) => one.days), [6, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual([result.anomalyThreshold, result.anomalyMinDays], [0.3, 4]);
  // 200 is +84.6% from 108.33 and 50 is -53.8%; the 100s are -7.7%; Tuesday has one day only
  assert.deepEqual(result.anomalies.map((one) => [one.day, one.weekday, one.value]), [['2026-10-26', 1, 200], ['2026-11-02', 1, 50]]);
  assert.equal(result.anomalies[0]?.expected, 650 / 6);
  assert.equal(result.anomalies[0]?.deviation, (200 - 650 / 6) / (650 / 6));
  assert.ok((result.anomalies[1]?.deviation as number) < 0);
  // the days of the answer: November 3 has no sales for place 1's Monday... it is on November 2
  assert.equal(result.days.some((one) => one.day === '2026-11-03'), false);
  assert.equal(result.days.find((one) => one.day === '2026-11-02')?.value, 50);
});

test('salesByDay: with a reference both sides have their own profile, and the tables give the query of the page', async () => {
  const answer = await run({ view: 'salesByDay', from: '2026-10-05', to: '2026-10-11', reference: 'previous', tables: true });
  const result = answer.result as DailyResult;
  const reference = answer.referenceResult as DailyResult | null;
  assert.deepEqual(result.weekdays.map((one) => one.days), [1, 1, 0, 0, 0, 0, 0]);
  assert.equal(reference, null);
  assert.deepEqual(result.anomalies, []);
  assert.deepEqual(Object.keys(answer.tables ?? {}), ['daily']);
});

test('shareSeries documentTypes: the sold by type of document over time, each day shared among its types', async () => {
  const answer = await run({ view: 'shareSeries', from: '2026-09-01', to: '2026-09-30', params: { mix: 'documentTypes', grain: 'day' }, tables: true });
  const result = answer.result as ShareResult;
  assert.deepEqual(Object.keys(result.series), ['documentType']);
  const series = result.series['documentType'];
  assert.deepEqual(series?.times, ['2026-09-07', '2026-09-08']);
  assert.deepEqual(series?.lines.map((one) => one.key), [{ documentType: 'receipt' }, { documentType: 'invoice' }]);
  assert.deepEqual(series?.lines[0]?.amounts, [30, 20]);
  assert.deepEqual(series?.lines[0]?.shares, [0.75, 1]);
  assert.deepEqual(series?.lines[1]?.shares, [0.25, 0]);
  assert.equal(series?.cut, false);
  assert.deepEqual(Object.keys(answer.tables ?? {}), ['documentTypeTime']);
  // by month, and the whole answer has nothing to share outside the period
  const month = (await run({ view: 'shareSeries', from: '2026-09-01', to: '2026-09-30', params: { mix: 'documentTypes', grain: 'month' } })).result as ShareResult;
  assert.deepEqual(month.series['documentType']?.times, ['2026-09']);
  assert.equal(((await run({ view: 'shareSeries', from: '2026-03-01', to: '2026-03-31', params: { mix: 'documentTypes' } })).result as ShareResult).series['documentType'], null);
});

test('placesProfile: a point for each store with sales, tickets and items per sale (the quantity from the lines), the medians and the totals', async () => {
  const answer = await run({ view: 'placesProfile', from: '2026-08-01', to: '2026-08-31' });
  const result = answer.result as PlacesProfileResult;
  assert.deepEqual(
    result.points.map((point) => [point.key['place'], point.key['placeLabel'], point.salesCount, point.revenue, point.averageTicket, point.quantity, point.itemsPerSale]),
    [[P1, 'Uno', 2, 120, 60, 5, 2.5], [P2, 'Due', 1, 30, 30, 0.5, 0.5]],
  );
  assert.deepEqual(result.medians, { salesCount: 1.5, averageTicket: 45, itemsPerSale: 1.5 });
  assert.deepEqual(result.totals, { salesCount: 3, revenue: 150, averageTicket: 50, quantity: 5.5, itemsPerSale: 1.83 });
  assert.equal(result.truncated, false);
  assert.equal(answer.tables, undefined);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(result.points[0]?.key))), ['place', 'placeLabel']);
});

test('placesProfile: with the tables the queries of the page come with the view, with a reference the same profile of the period before; nothing sold is null', async () => {
  const answer = await run({ view: 'placesProfile', from: '2026-08-01', to: '2026-08-31', tables: true, reference: 'previousYear' });
  assert.deepEqual(Object.keys(answer.tables ?? {}), ['places', 'creditNotes', 'byLine']);
  assert.equal((answer.result as PlacesProfileResult).points.length, 2);
  assert.equal(answer.referenceResult, null);
  assert.equal((await run({ view: 'placesProfile', from: '2026-03-01', to: '2026-03-31' })).result, null);
});

test('yearSeasonality: twelve months from the oldest, the year before up to the same day and hour, the month of place 1 on its own accounting day', async () => {
  const answer = await run({ view: 'yearSeasonality' });
  assert.equal(answer.view, 'yearSeasonality');
  assert.equal(JSON.stringify(answer).includes('um'), false);
  const result = answer.result as SeasonalityResult;
  assert.equal(result.measure, 'revenue');
  assert.deepEqual(result.months.map((one) => one.month), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(result.months[0], { month: '2026-01', value: 100, previous: 80, change: 0.25, partial: false });
  assert.deepEqual(result.months[1], { month: '2026-02', value: 0, previous: 0, change: null, partial: false });
  // the other months of the fixture are the ones of the tests above: August 150, September 60, October 560
  assert.deepEqual(result.months.slice(7, 10).map((one) => [one.month, one.value, one.previous]), [['2026-08', 150, 0], ['2026-09', 60, 0], ['2026-10', 560, 0]]);
  // November: place 1's sale of 03:00 on December 1 is on November 30 (25), with the Mondays 2 (50, place 1's 02:30 of the 3rd) and 9 (100); the year before 60 + 7 + 3 (place 1's two sales of that night, before the cut of its day)
  assert.deepEqual(result.months[10], { month: '2026-11', value: 175, previous: 70, change: (175 - 70) / 70, partial: false });
  // the month in progress: place 2's 40 and 10; the year before up to 10:00Z of December 9: 30 + 15 + place 1's 11 and 4, not the 500 of 11:00Z, not the 300 of December 20
  assert.deepEqual(result.months[11], { month: '2026-12', value: 50, previous: 60, change: (50 - 60) / 60, partial: true });
  assert.deepEqual(result.totals, { value: 1095, previous: 210, change: (1095 - 210) / 210 });
  assert.equal(result.cut, '2025-12-09T10:00:00.000Z');
  const meta = answer.meta as { period: { from: string; to: string }; cut?: string };
  assert.deepEqual(meta.period, { from: '2026-01-01', to: '2026-12-31' });
});

test('yearSeasonality: a place whose day starts at 04:00 is still in November at 03:30 of December 1; its month in progress is cut at its own hour', async () => {
  const answer = await run({ view: 'yearSeasonality', places: [P1] }, '2026-12-01T02:30:00Z');
  const result = answer.result as SeasonalityResult;
  assert.deepEqual([result.months[0]?.month, result.months[11]?.month], ['2025-12', '2026-11']);
  // 2025-12: its December 8 (4) and 9 (11) of the year before; nothing in December 2024
  assert.deepEqual(result.months[0], { month: '2025-12', value: 15, previous: 0, change: null, partial: false });
  // 2026-11: the 25 of 03:00 and the 50 of the 3rd; the year before is read up to 02:30Z of December 1 (its November 30 began at 03:00Z): the 7 of 02:00Z, not the 3 of 02:40Z
  assert.deepEqual(result.months[11], { month: '2026-11', value: 75, previous: 7, change: (75 - 7) / 7, partial: true });
  assert.equal(result.cut, '2025-12-01T02:30:00.000Z');
  assert.deepEqual(result.totals, { value: 210, previous: 7, change: (210 - 7) / 7 });
  assert.deepEqual((answer.meta as { period: { from: string; to: string } }).period, { from: '2025-12-01', to: '2026-11-30' });
});

test('yearSeasonality: no row at all a year before means no previous (null); a reference with data gives 0 for a month with none; no sales anywhere is a null result; a place outside the scope is 404', async () => {
  // place 1 sold in August 2026 and has nothing in the year before up to then: no previous, not 0
  const fresh = (await run({ view: 'yearSeasonality', places: [P1] }, '2026-08-12T10:00:00Z')).result as SeasonalityResult;
  assert.deepEqual([fresh.months[0]?.month, fresh.months[11]?.month, fresh.months[11]?.value], ['2025-09', '2026-08', 120]);
  assert.ok(fresh.months.every((one) => one.previous === null && one.change === null));
  assert.deepEqual([fresh.totals.previous, fresh.totals.change], [null, null]);
  const alone = (await run({ view: 'yearSeasonality', places: [P3] })).result;
  assert.equal(alone, null);
  const recent = (await run({ view: 'yearSeasonality' }, '2027-03-09T10:00:00Z')).result as SeasonalityResult;
  // the window is April 2026 to March 2027: the year before is 2025-04 to 2026-03 (the January of 2026 is there, the sales of 2025 before April are not)
  assert.deepEqual([recent.months[0]?.month, recent.months[11]?.month], ['2026-04', '2027-03']);
  assert.ok(recent.months.every((one) => one.previous !== null));
  assert.deepEqual(recent.months.at(-1), { month: '2027-03', value: 0, previous: 0, change: null, partial: true });
  const never = (await run({ view: 'yearSeasonality', places: [P2] }, '2024-06-10T10:00:00Z')).result as SeasonalityResult | null;
  assert.equal(never, null);
  await assert.rejects(run({ view: 'yearSeasonality', places: [P2] }, '2026-12-09T10:00:00Z', context({ groupId: GROUP, places: [P1] })), (error: unknown) => error instanceof HttpError && error.status === 404);
});

test('yearSeasonality: the progress of the two reads is reported, and without a listener the answer is the same', async () => {
  const progress: Array<{ done: number; total: number }> = [];
  const prepared = await prepareView({ databases: stats.databases, context: ctx, request: parseViewRequest({ view: 'yearSeasonality' }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse('2026-12-09T10:00:00Z') });
  const answer = await prepared.run((one) => progress.push(one));
  assert.equal(progress[0]?.done, 0);
  assert.equal(progress.at(-1)?.done, progress.at(-1)?.total);
  assert.deepEqual((await run({ view: 'yearSeasonality' })).result, answer.result);
});
