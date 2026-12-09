import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFERENCES, cutOfDay, referenceDays } from '../../src/semantic/reference-period.ts';

test('the last twelve months move back by a year whatever the reference: the same dates a year before', () => {
  assert.deepEqual(referenceDays('previousYear', 'last12Months', { from: '2026-01-01', to: '2026-12-09' }), { from: '2025-01-01', to: '2025-12-09' });
  assert.deepEqual(referenceDays('previous', 'last12Months', { from: '2027-04-01', to: '2028-02-29' }), { from: '2026-04-01', to: '2027-02-28' });
});

test('the references are previous and previousYear', () => {
  assert.deepEqual(REFERENCES, ['previous', 'previousYear']);
});

test('previous: a day or a week of B moves back by 7 days', () => {
  assert.deepEqual(referenceDays('previous', 'today', { from: '2026-05-06', to: '2026-05-06' }), { from: '2026-04-29', to: '2026-04-29' });
  assert.deepEqual(referenceDays('previous', 'yesterday', { from: '2026-03-02', to: '2026-03-02' }), { from: '2026-02-23', to: '2026-02-23' });
  assert.deepEqual(referenceDays('previous', 'thisWeek', { from: '2026-05-04', to: '2026-05-10' }), { from: '2026-04-27', to: '2026-05-03' });
  assert.deepEqual(referenceDays('previous', 'lastWeek', { from: '2026-04-27', to: '2026-05-03' }), { from: '2026-04-20', to: '2026-04-26' });
});

test('previous: thisMonth is the days 1 to min(N, length) of the month before', () => {
  // 31 days against a month of 30: the whole month before
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2026-05-01', to: '2026-05-31' }), { from: '2026-04-01', to: '2026-04-30' });
  // 30 days against a month of 31
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2026-06-01', to: '2026-06-30' }), { from: '2026-05-01', to: '2026-05-30' });
  // January against December, March against a leap February, March against a common February
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2026-01-01', to: '2026-01-31' }), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2028-03-01', to: '2028-03-31' }), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2026-03-01', to: '2026-03-31' }), { from: '2026-02-01', to: '2026-02-28' });
  // a shorter run (the days of the month up to N)
  assert.deepEqual(referenceDays('previous', 'thisMonth', { from: '2026-05-01', to: '2026-05-10' }), { from: '2026-04-01', to: '2026-04-10' });
});

test('previous: previousMonth is the whole month before it, thisYear the same dates of the year before', () => {
  assert.deepEqual(referenceDays('previous', 'previousMonth', { from: '2026-04-01', to: '2026-04-30' }), { from: '2026-03-01', to: '2026-03-31' });
  assert.deepEqual(referenceDays('previous', 'previousMonth', { from: '2026-01-01', to: '2026-01-31' }), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(referenceDays('previous', 'thisYear', { from: '2026-01-01', to: '2026-12-31' }), { from: '2025-01-01', to: '2025-12-31' });
  // 29 February becomes 28 February
  assert.deepEqual(referenceDays('previous', 'thisYear', { from: '2028-01-01', to: '2028-02-29' }), { from: '2027-01-01', to: '2027-02-28' });
});

test('previous: explicit days are the same number of days right before the first one', () => {
  assert.deepEqual(referenceDays('previous', undefined, { from: '2026-05-04', to: '2026-05-10' }), { from: '2026-04-27', to: '2026-05-03' });
  assert.deepEqual(referenceDays('previous', undefined, { from: '2026-05-06', to: '2026-05-06' }), { from: '2026-05-05', to: '2026-05-05' });
  assert.deepEqual(referenceDays('previous', undefined, { from: '2026-03-01', to: '2026-03-10' }), { from: '2026-02-19', to: '2026-02-28' });
});

test('previousYear: a single day goes back 364 days (the same weekday), anything longer keeps its calendar dates', () => {
  // 2026-05-06 is a Wednesday and so is 2025-05-07
  assert.deepEqual(referenceDays('previousYear', 'today', { from: '2026-05-06', to: '2026-05-06' }), { from: '2025-05-07', to: '2025-05-07' });
  assert.deepEqual(referenceDays('previousYear', undefined, { from: '2026-01-01', to: '2026-01-01' }), { from: '2025-01-02', to: '2025-01-02' });
  assert.deepEqual(referenceDays('previousYear', 'thisWeek', { from: '2026-05-04', to: '2026-05-10' }), { from: '2025-05-04', to: '2025-05-10' });
  assert.deepEqual(referenceDays('previousYear', 'thisMonth', { from: '2026-05-01', to: '2026-05-31' }), { from: '2025-05-01', to: '2025-05-31' });
  assert.deepEqual(referenceDays('previousYear', undefined, { from: '2028-02-01', to: '2028-02-29' }), { from: '2027-02-01', to: '2027-02-28' });
  assert.deepEqual(referenceDays('previousYear', undefined, { from: '2028-02-29', to: '2028-03-05' }), { from: '2027-02-28', to: '2027-03-05' });
});

test('cutOfDay: the start of the last day of A plus the time elapsed since the last day of B began', () => {
  assert.equal(cutOfDay(1_000, 5_000, 1_900), 5_900);
  assert.equal(cutOfDay(1_000, 5_000, 1_000), 5_000);
});
