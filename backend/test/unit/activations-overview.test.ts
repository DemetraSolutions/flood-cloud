import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { MAX_OVERVIEW_DEALERS, MAX_OVERVIEW_PLANS, OVERVIEW_LATEST, createOverviewAccumulator } from '../../src/modules/activations/activations.overview.ts';
import type { ActivationOverview } from '../../src/modules/activations/activations.overview.ts';
import type { Line } from '../../src/modules/activations/activations.types.ts';

const line = (activatedAt: string, over: Partial<Line> = {}): Line => ({
  groupId: new ObjectId(),
  groupName: 'Gruppo',
  companyId: new ObjectId(),
  companyName: 'Azienda',
  placeId: new ObjectId(),
  placeName: 'Negozio',
  activatedAt: new Date(activatedAt),
  plan: 'basic',
  items: [],
  monthlyCents: 2000,
  months: 0,
  amountCents: 0,
  flags: [],
  ...over,
});
const fliteLine = (activatedAt: string, over: Partial<Line> = {}): Line => line(activatedAt, { plan: null, product: 'flite', email: 'a@example.com', placeName: '', companyName: '', groupName: 'a@example.com', monthlyCents: 500, ...over });
const names = (key: string): string => (key === 'none' ? 'Senza rivenditore' : `Dealer ${key}`);

/** Runs the accumulator over lines (`[line, dealerKey]` for a place, `[line, dealerKey, true]` for an fLite account) and closes it. */
function overview(now: string, lines: ReadonlyArray<readonly [Line, string] | readonly [Line, string, true]>, ranking = true): ActivationOverview {
  const accumulator = createOverviewAccumulator(new Date(now));
  for (const [entry, key, flite] of lines) {
    (flite === true ? accumulator.addFlite : accumulator.add)(entry, key);
  }
  return accumulator.finish({ dealerName: names, ranking });
}
const total = (values: ReadonlyArray<number | null>): number => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

/** The invariants of the contract. */
function assertInvariants(result: ActivationOverview): void {
  assert.equal(total(result.daily.points.map((point) => point.current)), result.month.current.total);
  assert.equal(total(result.daily.points.map((point) => point.previous)), result.month.previous.total);
  assert.equal(total(result.monthly.points.map((point) => (point.current === null ? null : point.current.places + point.current.fliteAccounts))), result.year.current.total);
  assert.equal(total(result.monthly.points.map((point) => point.previous.places + point.previous.fliteAccounts)), result.year.previous.total);
  assert.equal(total(result.monthly.points.map((point) => point.current?.monthlyCents ?? 0)), result.year.current.monthlyCents);
  for (const span of [result.month, result.year]) {
    assert.ok(span.previousToDate.total <= span.previous.total && span.previousToDate.monthlyCents <= span.previous.monthlyCents);
    for (const figures of [span.current, span.previousToDate, span.previous]) {
      assert.equal(figures.total, figures.places + figures.fliteAccounts);
    }
  }
}

describe('the overview of the activations', () => {
  it('closes an empty accumulator with zeros, the days of both months and the twelve months', () => {
    const result = overview('2026-12-12T10:00:00Z', []);
    assert.equal(result.generatedAt, '2026-12-12T10:00:00.000Z');
    assert.equal(result.today, '2026-12-12');
    const zero = { places: 0, fliteAccounts: 0, total: 0, monthlyCents: 0, fliteMonthlyCents: 0 };
    assert.deepEqual(result.month, { current: zero, previousToDate: zero, previous: zero });
    assert.deepEqual(result.year, { current: zero, previousToDate: zero, previous: zero });
    assert.deepEqual([result.daily.currentMonth, result.daily.previousMonth], ['2026-12', '2026-11']);
    // December has 31 days and November 30: the days to come are null for the current month, the 31st of November does not exist.
    assert.equal(result.daily.points.length, 31);
    assert.deepEqual(result.daily.points[0], { day: 1, current: 0, previous: 0 });
    assert.deepEqual(result.daily.points[11], { day: 12, current: 0, previous: 0 });
    assert.deepEqual(result.daily.points[12], { day: 13, current: null, previous: 0 });
    assert.deepEqual(result.daily.points[30], { day: 31, current: null, previous: null });
    assert.deepEqual([result.monthly.currentYear, result.monthly.previousYear, result.monthly.points.length], [2026, 2025, 12]);
    assert.deepEqual(result.monthly.points[11], { month: 12, current: { places: 0, fliteAccounts: 0, monthlyCents: 0 }, previous: { places: 0, fliteAccounts: 0, monthlyCents: 0 } });
    assert.deepEqual([result.plans, result.byDealer, result.latest], [[], [], []]);
    assert.equal(overview('2026-12-12T10:00:00Z', [], false).byDealer, null);
    assertInvariants(result);
  });

  it('counts the month, the year and their previous spans, up to the same day and time of the wall clock, the boundaries included', () => {
    // 12 December 2026, 11:00 in Rome.
    const result = overview('2026-12-12T10:00:00Z', [
      [line('2026-12-03T09:00:00Z'), 'a'],
      [line('2026-12-12T10:00:00.000Z', { monthlyCents: 100 }), 'a'],
      [line('2026-12-12T10:00:00.001Z'), 'a'],
      [line('2026-12-20T10:00:00Z'), 'a'],
      [line('2026-11-12T10:00:00Z', { monthlyCents: 300 }), 'a'],
      [line('2026-11-12T10:00:00.001Z', { monthlyCents: 400 }), 'a'],
      [line('2026-11-30T10:00:00Z', { monthlyCents: 700 }), 'a'],
      [line('2026-06-05T10:00:00Z'), 'b'],
      [line('2025-12-12T10:00:00Z', { monthlyCents: 1100 }), 'a'],
      [line('2025-12-12T10:00:00.001Z', { monthlyCents: 1200 }), 'a'],
      [line('2025-12-31T10:00:00Z', { monthlyCents: 1300 }), 'a'],
      [line('2025-01-01T10:00:00Z', { monthlyCents: 1400 }), 'a'],
      [line('2024-12-31T10:00:00Z'), 'a'],
      [fliteLine('2026-12-05T10:00:00Z'), 'a', true],
      [fliteLine('2025-12-05T10:00:00Z'), 'a', true],
    ]);
    // Counted: a future activation is not (20 December, and one millisecond after now), nor one of two years ago.
    assert.deepEqual(result.month.current, { places: 2, fliteAccounts: 1, total: 3, monthlyCents: 2000 + 100 + 500, fliteMonthlyCents: 500 });
    assert.deepEqual(result.month.previousToDate, { places: 1, fliteAccounts: 0, total: 1, monthlyCents: 300, fliteMonthlyCents: 0 });
    assert.deepEqual(result.month.previous, { places: 3, fliteAccounts: 0, total: 3, monthlyCents: 300 + 400 + 700, fliteMonthlyCents: 0 });
    assert.deepEqual(result.year.current, { places: 6, fliteAccounts: 1, total: 7, monthlyCents: 2000 + 100 + 300 + 400 + 700 + 2000 + 500, fliteMonthlyCents: 500 });
    assert.deepEqual(result.year.previous, { places: 4, fliteAccounts: 1, total: 5, monthlyCents: 1100 + 1200 + 1300 + 1400 + 500, fliteMonthlyCents: 500 });
    // Up to the 12th of December at 11:00 of the previous year: the 12th at that time itself, the 1st of January and the fLite account of the 5th; not one millisecond later, nor the 31st.
    assert.deepEqual(result.year.previousToDate, { places: 2, fliteAccounts: 1, total: 3, monthlyCents: 1100 + 1400 + 500, fliteMonthlyCents: 500 });
    assert.deepEqual(result.daily.points[2], { day: 3, current: 1, previous: 0 });
    assert.deepEqual(result.daily.points[4], { day: 5, current: 1, previous: 0 });
    assert.deepEqual(result.daily.points[11], { day: 12, current: 1, previous: 2 });
    assert.deepEqual(result.daily.points[29], { day: 30, current: null, previous: 1 });
    assert.deepEqual(result.monthly.points[5], { month: 6, current: { places: 1, fliteAccounts: 0, monthlyCents: 2000 }, previous: { places: 0, fliteAccounts: 0, monthlyCents: 0 } });
    assert.deepEqual(result.monthly.points[11]!.previous, { places: 3, fliteAccounts: 1, monthlyCents: 1100 + 1200 + 1300 + 500 });
    assert.deepEqual(result.monthly.points[0]!.previous, { places: 1, fliteAccounts: 0, monthlyCents: 1400 });
    assertInvariants(result);
  });

  it('compares the clock on the wall, not the milliseconds elapsed: the hours of a change of the clocks do not move the boundary', () => {
    // 25 October 2026, 11:00 in Rome (winter time, the clocks went back at night): a month ago the same 11:00 on the wall was 09:00 UTC, in summer time.
    const result = overview('2026-10-25T10:00:00Z', [
      [line('2026-09-25T09:00:00Z', { monthlyCents: 100 }), 'a'],
      [line('2026-09-25T09:00:00.001Z', { monthlyCents: 200 }), 'a'],
      [line('2026-09-25T08:59:59.999Z', { monthlyCents: 400 }), 'a'],
      [line('2025-10-25T09:00:00Z', { monthlyCents: 800 }), 'a'],
      [line('2025-10-25T09:00:00.001Z', { monthlyCents: 1600 }), 'a'],
    ]);
    assert.equal(result.month.previousToDate.monthlyCents, 100 + 400);
    assert.equal(result.year.previousToDate.monthlyCents, 800);
    assertInvariants(result);
    // The night the clocks go forward: 29 March 2026 at 12:00 Rome (10:00Z), the month before ended on 28 February at 23:xx; 02:30 on the wall never existed that night.
    const spring = overview('2026-03-29T10:00:00Z', [[line('2026-02-28T22:59:59Z'), 'a'], [line('2026-03-29T00:59:59Z', { monthlyCents: 10 }), 'a'], [line('2026-03-29T01:00:00Z', { monthlyCents: 20 }), 'a']]);
    assert.equal(spring.month.current.monthlyCents, 30);
    assert.equal(spring.month.previousToDate.total, 1);
    assert.equal(spring.month.current.places, 2);
    assertInvariants(spring);
  });

  it('takes the month of Rome at the turn of a month and of a year', () => {
    // 00:30 of 1 January 2027 in Rome is 23:30 UTC of 31 December: the year, the month and today are the new ones.
    const result = overview('2026-12-31T23:30:00Z', [
      [line('2026-12-31T22:59:59.999Z'), 'a'],
      [line('2026-12-31T23:00:00Z', { monthlyCents: 300 }), 'a'],
      [line('2026-11-30T22:59:59Z', { monthlyCents: 500 }), 'a'],
    ]);
    assert.equal(result.today, '2027-01-01');
    assert.deepEqual([result.daily.currentMonth, result.daily.previousMonth, result.monthly.currentYear, result.monthly.previousYear], ['2027-01', '2026-12', 2027, 2026]);
    assert.deepEqual([result.month.current.total, result.month.previous.total, result.year.current.total, result.year.previous.total], [1, 1, 1, 2]);
    // Day 1 of the new month is today: the days after it are still to come.
    assert.deepEqual(result.daily.points[0], { day: 1, current: 1, previous: 0 });
    assert.deepEqual(result.daily.points[1], { day: 2, current: null, previous: 0 });
    assert.deepEqual(result.daily.points[30], { day: 31, current: null, previous: 1 });
    assert.deepEqual(result.monthly.points[1]!.current, null);
    assertInvariants(result);
    // A January: the previous month is the December of the previous year, and the whole of it is part of the previous year.
    const january = overview('2027-01-15T10:00:00Z', [[line('2026-12-20T10:00:00Z'), 'a'], [line('2026-12-01T10:00:00Z'), 'a'], [line('2026-01-10T10:00:00Z'), 'a'], [line('2025-12-31T10:00:00Z'), 'a']]);
    assert.deepEqual([january.month.previous.total, january.month.previousToDate.total, january.year.previous.total, january.year.previousToDate.total], [2, 1, 3, 1]);
    assertInvariants(january);
  });

  it('takes the whole previous month when it has no such day: the 31st against a month of 30 days', () => {
    // 31 December 2026 11:00: November has 30 days, so every activation of November is "up to date", even the last minute of the 30th.
    const result = overview('2026-12-31T10:00:00Z', [[line('2026-11-30T22:59:00Z'), 'a'], [line('2026-11-01T10:00:00Z'), 'a']]);
    assert.equal(result.month.previousToDate.total, 2);
    assert.equal(result.month.previous.total, 2);
    assert.equal(result.daily.points.length, 31);
    assert.deepEqual(result.daily.points[30], { day: 31, current: 0, previous: null });
    // 30 March 2027 and 31 March 2027 against a February of 28 days.
    const march = overview('2027-03-31T10:00:00Z', [[line('2027-02-28T22:00:00Z'), 'a'], [line('2027-02-10T10:00:00Z'), 'a']]);
    assert.deepEqual([march.month.previousToDate.total, march.daily.points.length, march.daily.points[28]], [2, 31, { day: 29, current: 0, previous: null }]);
    // A leap February has its 29th, and the 31st of March takes it whole.
    const leap = overview('2028-03-31T10:00:00Z', [[line('2028-02-29T22:00:00Z'), 'a']]);
    assert.deepEqual([leap.month.previousToDate.total, leap.daily.points[28]], [1, { day: 29, current: 0, previous: 1 }]);
    // A day of the month before that exists is cut at the time: the 30th of November at 11:00 against 10:59 on the 30th of October.
    const exact = overview('2026-11-30T10:00:00Z', [[line('2026-10-30T10:00:00Z'), 'a'], [line('2026-10-30T10:00:01Z'), 'a'], [line('2026-10-31T10:00:00Z'), 'a']]);
    assert.deepEqual([exact.month.previousToDate.total, exact.month.previous.total], [1, 3]);
  });

  it('cuts the previous year of the 29th of February at the end of the 28th', () => {
    // 29 February 2028, 11:00: 2027 has no 29th.
    const result = overview('2028-02-29T10:00:00Z', [
      [line('2027-02-28T22:59:59Z', { monthlyCents: 1 }), 'a'],
      [line('2027-03-01T00:30:00Z', { monthlyCents: 2 }), 'a'],
      [line('2027-01-01T10:00:00Z', { monthlyCents: 4 }), 'a'],
      [line('2028-02-29T00:30:00Z', { monthlyCents: 8 }), 'a'],
    ]);
    assert.deepEqual([result.year.previousToDate.monthlyCents, result.year.previous.monthlyCents], [1 + 4, 1 + 2 + 4]);
    assert.deepEqual([result.year.current.total, result.month.current.total], [1, 1]);
    // From 29 February of a leap year: its day exists, the previous month January has 31 days.
    assert.equal(result.daily.points.length, 31);
    assertInvariants(result);
    // 28 February 2027: the previous year goes up to the same day and time, 11:00 of the 28th, and the 1st of March is after it.
    const plain = overview('2027-02-28T10:00:00Z', [[line('2026-02-28T09:00:00Z'), 'a'], [line('2026-02-28T22:59:59Z'), 'a'], [line('2026-03-01T00:30:00Z'), 'a']]);
    assert.deepEqual([plain.year.previousToDate.total, plain.year.previous.total], [1, 3]);
    // 1 March 2028: February of 2028 is all after the 1st at 11:00 of that month, and 1 March 2027 is cut at the same time.
    const march = overview('2028-03-01T10:00:00Z', [[line('2028-02-29T22:00:00Z'), 'a'], [line('2027-03-01T10:00:00Z'), 'a'], [line('2027-03-01T10:00:01Z'), 'a']]);
    assert.deepEqual([march.month.previous.total, march.month.previousToDate.total, march.year.previousToDate.total], [1, 0, 1]);
  });

  it('ignores the activations dated after now', () => {
    const result = overview('2026-12-12T10:00:00Z', [[line('2026-12-12T10:00:00.001Z'), 'a'], [line('2027-01-01T10:00:00Z'), 'a', ], [fliteLine('2026-12-30T10:00:00Z'), 'a', true]]);
    assert.deepEqual([result.month.current.total, result.year.current.total, result.latest, result.plans, result.byDealer], [0, 0, [], [], []]);
  });

  it('keeps the five latest, newest first and by id when they are at the same instant, with the view of a place and of an fLite account', () => {
    const lines = Array.from({ length: 6 }, (_, index) => line(`2026-12-0${String(index + 1)}T10:00:00Z`, { placeName: `P${String(index)}` }));
    const twinA = line('2026-12-10T10:00:00Z', { placeId: ObjectId.createFromHexString('a'.repeat(24)), placeName: 'twin-a' });
    const twinB = line('2026-12-10T10:00:00Z', { placeId: ObjectId.createFromHexString('b'.repeat(24)), placeName: 'twin-b', groupName: '', companyName: '', plan: null, monthlyCents: 0 });
    const flite = fliteLine('2026-12-11T10:00:00Z', { companyName: 'Cliente' });
    const result = overview('2026-12-12T10:00:00Z', [...lines.map((entry) => [entry, 'd1'] as const), [twinA, 'none'], [twinB, 'none'], [flite, 'd1', true]]);
    assert.equal(result.latest.length, OVERVIEW_LATEST);
    assert.deepEqual(result.latest.map((entry) => entry.name), ['a@example.com', 'twin-b', 'twin-a', 'P5', 'P4']);
    assert.deepEqual(result.latest[0], { kind: 'flite', activatedAt: '2026-12-11T10:00:00.000Z', name: 'a@example.com', companyName: 'Cliente', groupId: null, groupName: null, dealerName: 'Dealer d1', plan: null, monthlyCents: 500 });
    assert.deepEqual(result.latest[1], { kind: 'place', activatedAt: '2026-12-10T10:00:00.000Z', name: 'twin-b', companyName: null, groupId: twinB.groupId.toHexString(), groupName: null, dealerName: 'Senza rivenditore', plan: null, monthlyCents: 0 });
    assert.deepEqual(result.latest[3], { kind: 'place', activatedAt: '2026-12-06T10:00:00.000Z', name: 'P5', companyName: 'Azienda', groupId: lines[5]!.groupId.toHexString(), groupName: 'Gruppo', dealerName: 'Dealer d1', plan: 'basic', monthlyCents: 2000 });
    // An fLite account that has a store name shows it.
    assert.equal(overview('2026-12-12T10:00:00Z', [[fliteLine('2026-12-11T10:00:00Z', { placeName: 'Bar Sport' }), 'a', true]]).latest[0]!.name, 'Bar Sport');
    const { email, ...anonymous } = fliteLine('2026-12-11T10:00:00Z');
    assert.equal(email, 'a@example.com');
    assert.equal(overview('2026-12-12T10:00:00Z', [[anonymous, 'a', true]]).latest[0]!.name, '');
  });

  it('counts the plans of the year by places, most first, at most twenty, with the fee of the whole line', () => {
    const lines: Array<readonly [Line, string]> = [
      [line('2026-03-01T10:00:00Z', { plan: 'basic', monthlyCents: 2000 }), 'a'],
      [line('2026-04-01T10:00:00Z', { plan: 'basic', monthlyCents: 6000 }), 'a'],
      [line('2026-05-01T10:00:00Z', { plan: null, monthlyCents: 0 }), 'a'],
      [line('2026-05-02T10:00:00Z', { plan: 'pro', monthlyCents: 9000 }), 'a'],
      [line('2026-05-03T10:00:00Z', { plan: 'alfa', monthlyCents: 9000 }), 'a'],
      [line('2026-05-04T10:00:00Z', { plan: 'zeta', monthlyCents: 100 }), 'a'],
      [line('2025-05-04T10:00:00Z', { plan: 'old' }), 'a'],
    ];
    const result = overview('2026-12-12T10:00:00Z', [...lines, [fliteLine('2026-05-05T10:00:00Z'), 'a', true]]);
    assert.deepEqual(result.plans, [
      { plan: 'basic', places: 2, monthlyCents: 8000 },
      { plan: 'alfa', places: 1, monthlyCents: 9000 },
      { plan: 'pro', places: 1, monthlyCents: 9000 },
      { plan: 'zeta', places: 1, monthlyCents: 100 },
      { plan: null, places: 1, monthlyCents: 0 },
    ]);
    const many = overview('2026-12-12T10:00:00Z', Array.from({ length: 25 }, (_, index) => [line('2026-05-05T10:00:00Z', { plan: `plan-${String(index).padStart(2, '0')}` }), 'a'] as const));
    assert.equal(many.plans.length, MAX_OVERVIEW_PLANS);
  });

  it('ranks the dealers of the year by activations, then by fee, at most ten, and only when asked', () => {
    const entries: Array<readonly [Line, string] | readonly [Line, string, true]> = [
      [line('2026-05-05T10:00:00Z', { monthlyCents: 100 }), 'big'],
      [line('2026-05-06T10:00:00Z', { monthlyCents: 100 }), 'big'],
      [fliteLine('2026-05-07T10:00:00Z', { monthlyCents: 50 }), 'big', true],
      [line('2026-05-05T10:00:00Z', { monthlyCents: 5000 }), 'rich'],
      [line('2026-05-05T10:00:00Z', { monthlyCents: 7000 }), 'none'],
      [fliteLine('2026-05-05T10:00:00Z', { monthlyCents: 7000 }), 'none', true],
      [line('2025-05-05T10:00:00Z', { monthlyCents: 90000 }), 'old'],
      [line('2026-05-05T10:00:00Z', { monthlyCents: 5000 }), 'also-rich'],
    ];
    const result = overview('2026-12-12T10:00:00Z', entries);
    assert.deepEqual(result.byDealer, [
      { dealerId: null, dealerName: 'Senza rivenditore', places: 1, fliteAccounts: 1, monthlyCents: 14000 },
      { dealerId: 'big', dealerName: 'Dealer big', places: 2, fliteAccounts: 1, monthlyCents: 250 },
    ].concat([
      { dealerId: 'also-rich', dealerName: 'Dealer also-rich', places: 1, fliteAccounts: 0, monthlyCents: 5000 },
      { dealerId: 'rich', dealerName: 'Dealer rich', places: 1, fliteAccounts: 0, monthlyCents: 5000 },
    ]).sort((a, b) => b.places + b.fliteAccounts - (a.places + a.fliteAccounts) || b.monthlyCents - a.monthlyCents || (a.dealerId ?? 'none').localeCompare(b.dealerId ?? 'none')));
    const many = overview('2026-12-12T10:00:00Z', Array.from({ length: 14 }, (_, index) => [line('2026-05-05T10:00:00Z'), `d${String(index)}`] as const));
    assert.equal(many.byDealer!.length, MAX_OVERVIEW_DEALERS);
    assert.equal(overview('2026-12-12T10:00:00Z', entries, false).byDealer, null);
  });
});
