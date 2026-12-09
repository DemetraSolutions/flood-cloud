import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { HttpError } from '../../src/http/errors.ts';
import type { Progress } from '../../src/semantic/execute.ts';
import { prepareView } from '../../src/views/execute.ts';
import type { ViewResponse } from '../../src/views/execute.ts';
import { parseViewRequest } from '../../src/views/schema.ts';
import type { TodayPaceResult } from '../../src/views/today-pace.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { context, openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { line, sale } from '../helpers/stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const GROUP = '24'.repeat(12);
const P1 = 'a4'.repeat(12); // the accounting day starts at 04:00, Europe/Rome
const P2 = 'a5'.repeat(12); // the accounting day starts at midnight, Europe/Rome
const P3 = 'a6'.repeat(12); // new: no history at all

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

/** A sale of `total` in a place at an instant. */
const at = (place: string, date: string, total: number): Document => sale({ placeId: oid(place), date, total, cash: total, products: [line({ code: 'X', qt: 1, taxed: total, tax: 10 })] });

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
  // today is Tuesday 2026-05-12, 16:00 in Rome; the references are the Tuesdays of May 5, April 28, 21 and 14 (the cut is 14:00Z of each)
  await group.collection('sales').insertMany([
    // today
    at(P1, '2026-05-12T10:00:00Z', 100),
    at(P1, '2026-05-12T11:00:00Z', 50),
    at(P2, '2026-05-12T09:00:00Z', 30),
    at(P3, '2026-05-12T12:00:00Z', 10),
    // May 5
    at(P1, '2026-05-05T10:00:00Z', 80),
    at(P1, '2026-05-05T16:00:00Z', 40),
    at(P2, '2026-05-05T09:00:00Z', 20),
    at(P2, '2026-05-05T17:00:00Z', 10),
    // April 28: P2 closed
    at(P1, '2026-04-28T10:00:00Z', 60),
    at(P1, '2026-04-28T18:00:00Z', 20),
    // April 21: P1 closed
    at(P2, '2026-04-21T10:00:00Z', 40),
    // April 14: P2 closed
    at(P1, '2026-04-14T11:00:00Z', 100),
    at(P1, '2026-04-14T15:00:00Z', 60),
    // around the change to summer time (March 29), place 2 only: March 24 is cut at 15:00Z, not at 14:00Z
    at(P2, '2026-03-31T10:00:00Z', 20),
    at(P2, '2026-03-24T14:00:00Z', 10),
    at(P2, '2026-03-24T15:30:00Z', 5),
    at(P2, '2026-03-17T10:00:00Z', 40),
  ]);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: GROUP, places: 'all' });

/** Runs the view `todayPace` at an instant. */
async function pace(now: string, body: Record<string, unknown> = {}, onProgress?: (progress: Progress) => void): Promise<ViewResponse> {
  const prepared = await prepareView({ databases: stats.databases, context: ctx, request: parseViewRequest({ view: 'todayPace', ...body }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(now) });
  return prepared.run(onProgress);
}

test('todayPace: today, the reference of the same weekday, the additive projection and the hours; closed days do not count for a place', async () => {
  const answer = await pace('2026-05-12T14:00:00Z');
  assert.equal(answer.view, 'todayPace');
  assert.deepEqual(answer.params, {});
  assert.equal(JSON.stringify(answer).includes('um'), false);
  const result = answer.result as TodayPaceResult;
  // P1 has May 5, April 28 and April 14 (cut 80, 60, 100 -> 80; whole 120, 80, 160 -> 120), P2 has May 5 and April 21 (cut 20, 40 -> 30; whole 30, 40 -> 35), P3 has no reference
  assert.deepEqual(result.measures, ['revenue', 'salesCount', 'averageTicket', 'revenueWithCovers', 'covers', 'averagePerCover']);
  assert.deepEqual(result.today, { revenue: 190, salesCount: 4, averageTicket: 47.5, revenueWithCovers: 0, covers: 0, averagePerCover: null });
  assert.deepEqual(result.reference, { revenue: 110, salesCount: 2, averageTicket: 55, revenueWithCovers: 0, covers: 0, averagePerCover: null });
  // projection: P1 150 + 40, P2 30 + 5, P3 10 (no reference); sales 2 + 1, 1 + 0.5, 1
  assert.deepEqual(result.projection, { revenue: 235, salesCount: 5.5, averageTicket: 42.73, revenueWithCovers: 0, covers: 0, averagePerCover: null });
  assert.deepEqual(result.referenceDays, ['2026-05-05', '2026-04-28', '2026-04-21', '2026-04-14']);
  assert.equal(result.daysCounted, 4);
  assert.equal(result.cut, '2026-05-05T14:00:00.000Z');
  const meta = answer.meta as { period: { from: string; to: string }; cut?: string };
  assert.deepEqual(meta.period, { from: '2026-05-12', to: '2026-05-12' });
  assert.equal(meta.cut, undefined);
  // hours (the local hour of the sale): the reference is the average of the four days the perimeter sold on
  const byHour = new Map(result.hours.map((hour) => [hour.hour, hour]));
  assert.deepEqual([...byHour.keys()], [11, 12, 13, 14, 17, 18, 19, 20]);
  assert.equal(byHour.get(12)?.today.revenue, 100);
  assert.equal(byHour.get(12)?.reference?.revenue, 45);
  assert.equal(byHour.get(12)?.reference?.salesCount, 0.75);
  assert.equal(byHour.get(11)?.today.revenue, 30);
  assert.equal(byHour.get(11)?.reference?.revenue, 5);
  assert.equal(byHour.get(13)?.today.revenue, 50);
  assert.equal(byHour.get(13)?.reference?.revenue, 25);
  assert.equal(byHour.get(19)?.today.revenue, 0);
  assert.equal(byHour.get(19)?.today.averageTicket, null);
  assert.equal(byHour.get(19)?.reference?.revenue, 2.5);
});

test('todayPace: a place selected on its own, with the progress of every read', async () => {
  const progress: Progress[] = [];
  const answer = await pace('2026-05-12T14:00:00Z', { places: [P2] }, (one) => progress.push(one));
  const result = answer.result as TodayPaceResult;
  assert.equal(result.today.revenue, 30);
  assert.equal(result.reference?.revenue, 30);
  assert.equal(result.projection.revenue, 35);
  assert.equal(result.daysCounted, 2);
  assert.equal(progress[0]?.done, 0);
  const last = progress.at(-1) as Progress;
  assert.equal(last.done, last.total);
  assert.ok(progress.every((one, index) => index === 0 || one.done >= (progress[index - 1] as Progress).done));
  // without a listener the answer is the same
  assert.deepEqual(((await pace('2026-05-12T14:00:00Z', { places: [P2] })).result as TodayPaceResult).projection, result.projection);
});

test('todayPace: a place with no history alone has no reference and its projection is what it sold', async () => {
  const result = (await pace('2026-05-12T14:00:00Z', { places: [P3] })).result as TodayPaceResult;
  assert.equal(result.reference, null);
  assert.equal(result.daysCounted, 0);
  assert.equal(result.projection.revenue, 10);
  assert.ok(result.hours.every((hour) => hour.reference === null));
});

test('todayPace: nothing sold anywhere is a null result; a place outside the scope is 404', async () => {
  assert.equal((await pace('2026-01-12T14:00:00Z')).result, null);
  await assert.rejects(
    prepareView({ databases: stats.databases, context: context({ groupId: GROUP, places: [P1] }), request: parseViewRequest({ view: 'todayPace', places: [P2] }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse('2026-05-12T14:00:00Z') }),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

test('todayPace: the cut follows the real elapsed time across the change to summer time', async () => {
  // Tuesday 2026-04-07 16:00 in Rome (CEST); March 31 is CEST, March 24 and 17 are CET, March 10 too: the day of P2 begins at 22:00Z the day before
  const answer = await pace('2026-04-07T14:00:00Z', { places: [P2] });
  const result = answer.result as TodayPaceResult;
  assert.deepEqual(result.referenceDays, ['2026-03-31', '2026-03-24', '2026-03-17', '2026-03-10']);
  // today began at 2026-04-06T22:00Z (16 h elapsed); March 31 began at 2026-03-30T22:00Z and is cut at 14:00Z of March 31
  assert.equal(result.cut, '2026-03-31T14:00:00.000Z');
  // the cut of March 24 (still CET) is 15:00Z: the sale of 15:30Z is not in the reference up to now, only in the whole day
  assert.equal(result.today.revenue, 0);
  assert.equal(result.daysCounted, 3);
  assert.equal(result.reference?.revenue, 23.33);
  assert.equal(result.projection.revenue, 1.67);
});
