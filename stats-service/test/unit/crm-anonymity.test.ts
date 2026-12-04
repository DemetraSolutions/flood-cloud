import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIDDEN_CELL, MIN_CUSTOMERS, MIN_RATE_COHORT, ROUND_AMOUNTS_TO, TOP_GROUP, cohortRate, concentrationShares, countsOf, protectPartition, publishableSet, roundAmount, shareOf } from '../../src/crm/anonymity.ts';
import type { Cell, Part } from '../../src/crm/anonymity.ts';
import { adultCutoff } from '../../src/crm/dates.ts';
import { ZERO, parseDecimal, toNumber } from '../../src/semantic/decimal.ts';

const dec = (value: number | string): ReturnType<typeof parseDecimal> => parseDecimal(String(value));

/** A slice of `customers` customers with `documents` documents and an amount (the biggest customer holds `top`). */
const part = (customers: number, revenue = 0, top = 0, documents = customers): Part => ({ customers, documents, revenue: dec(revenue), top: dec(top) });
const hiddenOf = (cells: readonly Cell[]): number[] => cells.flatMap((cell, at) => (cell.suppressed ? [at] : []));

test('the thresholds are the ones of the design', () => {
  assert.equal(MIN_CUSTOMERS, 10);
  assert.equal(ROUND_AMOUNTS_TO, 10);
  assert.equal(MIN_RATE_COHORT, 20);
});

test('amounts are rounded half away from zero to a multiple of 10 and shares to 0.1%', () => {
  assert.equal(roundAmount(dec('14.99')), 10);
  assert.equal(roundAmount(dec('15')), 20);
  assert.equal(roundAmount(dec('-15')), -20);
  assert.equal(roundAmount(dec('4.99')), 0);
  assert.equal(roundAmount(ZERO), 0);
  assert.equal(shareOf(dec(1), dec(3)), 0.333);
  assert.equal(shareOf(dec(2), dec(3)), 0.667);
  assert.equal(shareOf(dec(1), ZERO), null);
});

test('a partition with nothing small is published as it is, with the shares of the rounded amounts', () => {
  const answer = protectPartition([part(30, 1004), part(20, 496), part(0)], true);
  assert.equal(answer.total, 50);
  assert.deepEqual(answer.cells[0], { customers: 30, customerShare: 0.6, revenue: 1000, revenueShare: 0.667, suppressed: false });
  // 500 / 1500: the exact amounts (1004 and 496 over 1500) would give 0.669 and 0.331
  assert.deepEqual(answer.cells[1], { customers: 20, customerShare: 0.4, revenue: 500, revenueShare: 0.333, suppressed: false });
  // a slice with nobody hides nobody
  assert.deepEqual(answer.cells[2], { customers: 0, customerShare: 0, revenue: 0, revenueShare: 0, suppressed: false });
});

test('the share of an amount is worked out from rounded amounts, so it never gives back more than the rounded amount does', () => {
  // exact: 2004 and 2006 would be 0.4995 and 0.5005; the share of the rounded values (2000 and 2010) is what is published
  const answer = protectPartition([part(10, 2004), part(10, 2006)], true);
  assert.deepEqual(answer.cells.map((cell) => [cell.revenue, cell.revenueShare]), [[2000, 0.499], [2010, 0.501]]);
});

test('K - 1 customers is hidden, K is shown; with the documents too', () => {
  const small = protectPartition([part(9, 90, 10), part(40, 400, 10), part(50, 500, 10)], true);
  // the 9 is hidden, and the smallest slice that is left (40) with it, so that the total never gives the 9 back
  assert.deepEqual(hiddenOf(small.cells), [0, 1]);
  assert.deepEqual(small.cells[0], HIDDEN_CELL);
  assert.equal(small.total, 99);
  assert.deepEqual(hiddenOf(protectPartition([part(10, 100, 10), part(40), part(50)], true).cells), []);
  // enough customers but fewer than K documents is hidden like a small slice
  const documents = protectPartition([part(20, 100, 10, 9), part(40, 100, 10), part(50, 100, 10)], true);
  assert.deepEqual(hiddenOf(documents.cells), [0, 1]);
});

test('complementary suppression: one hidden slice drags the smallest shown one; the hidden ones add up to at least K and are at least two', () => {
  // 3 and 4: both hidden, but they add up to 7 < K: the smallest shown (15) is hidden too
  const answer = protectPartition([part(3), part(4), part(15), part(30)], false);
  assert.deepEqual(hiddenOf(answer.cells), [0, 1, 2]);
  assert.equal(answer.total, 52);
  // two hidden that already reach K are enough: nothing more is hidden (5 and 5, then 5 and 6)
  assert.deepEqual(hiddenOf(protectPartition([part(5), part(5, 0, 0, 10), part(30)], false).cells), [0, 1]);
  assert.deepEqual(hiddenOf(protectPartition([part(5), part(6, 0, 0, 5), part(30)], false).cells), [0, 1]);
  // a tie goes to the first
  assert.deepEqual(hiddenOf(protectPartition([part(2), part(20), part(20)], false).cells), [0, 1]);
  // an empty slice is never the one dragged along
  assert.deepEqual(hiddenOf(protectPartition([part(2), part(0), part(30)], false).cells), [0, 2]);
});

test('when no choice reaches K the whole partition is hidden, total included', () => {
  const answer = protectPartition([part(3), part(4)], true);
  assert.equal(answer.total, null);
  assert.deepEqual(answer.cells, [HIDDEN_CELL, HIDDEN_CELL]);
  assert.deepEqual(protectPartition([part(2), part(0)], true).cells, [HIDDEN_CELL, HIDDEN_CELL]);
});

test('dominance: a slice of K customers with one holding more than half shows no amount and no share, and no slice of the partition shows an amount or a share', () => {
  const answer = protectPartition([part(10, 1000, 600), part(20, 1000, 100)], true);
  assert.deepEqual(answer.cells[0], { customers: 10, customerShare: 0.333, revenue: null, revenueShare: null, suppressed: false });
  // all or nothing: the other one shows no amount either (the missing amount would come back from another partition of the same customers: the reproduction of the second review, a frequency that shows all and an RFM that hides one)
  assert.deepEqual(answer.cells[1], { customers: 20, customerShare: 0.667, revenue: null, revenueShare: null, suppressed: false });
  // exactly half is not more than half
  assert.equal(protectPartition([part(10, 1000, 500), part(20, 1000, 100)], true).cells[0]?.revenue, 1000);
  // a slice with no amount (or a negative one) is not dominated
  assert.equal(protectPartition([part(10, 0, 0), part(20, 1000, 100)], true).cells[0]?.revenue, 0);
  assert.equal(protectPartition([part(10, -100, 60), part(20, 1000, 100)], true).cells[0]?.revenue, -100);
  // a partition with no amounts has no dominance and no revenue
  assert.deepEqual(protectPartition([part(10, 1000, 900), part(20)], false).cells[0], { customers: 10, customerShare: 0.333, revenue: null, revenueShare: null, suppressed: false });
});

test('an amount that rounds to nothing has no share; a partition of nobody has no customer share', () => {
  const answer = protectPartition([part(10, 1), part(20, 2)], true);
  assert.deepEqual(answer.cells.map((cell) => [cell.revenue, cell.revenueShare]), [[0, null], [0, null]]);
  const nobody = protectPartition([part(0), part(0)], true);
  assert.equal(nobody.total, 0);
  assert.deepEqual(nobody.cells[0], { customers: 0, customerShare: null, revenue: 0, revenueShare: null, suppressed: false });
});

test('sets that overlap: published only when the set and the rest of the population are at least K, and so are its documents', () => {
  assert.ok(publishableSet(10, 20, 10));
  assert.ok(!publishableSet(9, 100, 100));
  assert.ok(!publishableSet(1, 100, 100));
  assert.ok(!publishableSet(91, 100, 500));
  assert.ok(!publishableSet(99, 100, 500));
  assert.ok(!publishableSet(100, 100, 500));
  assert.ok(!publishableSet(0, 100, 0));
  assert.ok(!publishableSet(30, 100, 9));
});

test('the concentration is shares only, and only when the group and the rest are large enough', () => {
  const amounts = (size: number): ReturnType<typeof parseDecimal>[] => Array.from({ length: size }, (_, at) => dec(size - at));
  // 19 customers: the best ten are most of the base, nothing is shown (the best tenth is 2 customers)
  assert.deepEqual(concentrationShares(amounts(19)), { top10Share: null, top10PercentShare: null });
  assert.deepEqual(concentrationShares([]), { top10Share: null, top10PercentShare: null });
  // 20 customers: 20 + 19 + ... + 11 = 155 of 210 (rounded 160 over 210)
  assert.equal(concentrationShares(amounts(20)).top10Share, shareOf(dec(160), dec(210)));
  assert.equal(concentrationShares(amounts(20)).top10PercentShare, null);
  // 100 customers: the best tenth is 10 and the rest 90
  const hundred = concentrationShares(amounts(100));
  assert.equal(hundred.top10Share, shareOf(dec(roundAmount(dec(955))), dec(roundAmount(dec(5050)))));
  assert.equal(hundred.top10PercentShare, hundred.top10Share);
  // 99 customers: the tenth is 10, the rest 89: also published; 91 customers: the tenth is 10 (ceil), the rest 81
  assert.notEqual(concentrationShares(amounts(99)).top10PercentShare, null);
  // 91 customers: ceil(91/10) = 10 and 81 rest: shown; below 91 the tenth is 9 customers: hidden
  assert.notEqual(concentrationShares(amounts(91)).top10PercentShare, null);
  assert.equal(concentrationShares(amounts(90)).top10PercentShare, null);
  // 101 to 190 customers: the tenth is 11 to 19 and the difference with the best ten would be the amount of 1 to 9 customers: nothing of the tenth; 200 or more, the tenth is 20 and shows
  for (const size of [101, 109, 110, 150, 190]) {
    assert.equal(concentrationShares(amounts(size)).top10PercentShare, null, String(size));
    assert.notEqual(concentrationShares(amounts(size)).top10Share, null, String(size));
  }
  for (const size of [191, 200, 400]) {
    assert.notEqual(concentrationShares(amounts(size)).top10PercentShare, null, String(size));
  }
});

test('the difference of two groups of the concentration is never the amount of 1 to 9 customers (a property over the sizes of a population)', () => {
  for (let size = 1; size <= 450; size += 1) {
    const shares = concentrationShares(Array.from({ length: size }, (_, at) => dec(size - at)));
    const tenth = Math.max(1, Math.ceil(size / 10));
    // the groups that are published are the best ten and the best tenth: they differ by none or by at least K customers
    if (shares.top10Share !== null && shares.top10PercentShare !== null) {
      const gap = Math.abs(tenth - TOP_GROUP);
      assert.ok(gap === 0 || gap >= MIN_CUSTOMERS, `${String(size)}: ${String(gap)}`);
    }
  }
  // the reproduction of the review: 10 customers of 1000, the 11th of 777, 90 of 100 (101 customers): only one of the two shares leaves
  const revenues = [...Array.from({ length: 10 }, () => 1000), 777, ...Array.from({ length: 90 }, () => 100)].map(dec);
  const shares = concentrationShares(revenues);
  assert.notEqual(shares.top10Share, null);
  assert.equal(shares.top10PercentShare, null);
});

test('the amounts of a slice that is not the one that shows them are never published: a slice of counts only', () => {
  assert.deepEqual(countsOf({ customers: 30, customerShare: 0.6, revenue: 1000, revenueShare: 0.667, suppressed: false }), { customers: 30, customerShare: 0.6, suppressed: false });
  assert.deepEqual(countsOf(HIDDEN_CELL), { customers: null, customerShare: null, suppressed: true });
  // new and returning as counts: a partition with no amounts shows none, even when one customer holds nearly all (the slices of the reproduction of the review)
  const novelty = protectPartition([part(10, 3500, 3000), part(50, 5000, 300)], false);
  assert.deepEqual(novelty.cells.map((cell) => [cell.customers, cell.revenue, cell.revenueShare]), [[10, null, null], [50, null, null]]);
});

test('the slices that are hidden are taken as one: a customer who holds most of what they add up to shows no amount in the partition (the reproduction of the review)', () => {
  // fascia 10+ is one customer of 4321.09, hidden with 4-9 (12 customers): 6221.09 of the hidden ones, 69% of a single customer
  const answer = protectPartition([part(30, 1500, 90, 30), part(25, 2600, 200, 60), part(12, 1900, 250, 70), part(1, 4321.09, 4321.09, 14)], true);
  assert.deepEqual(hiddenOf(answer.cells), [2, 3]);
  assert.equal(answer.total, 68);
  assert.ok(answer.cells.every((cell) => cell.revenue === null && cell.revenueShare === null), JSON.stringify(answer.cells));
  // the counts stay
  assert.deepEqual(answer.cells[0], { customers: 30, customerShare: 0.441, revenue: null, revenueShare: null, suppressed: false });
  // the same slices where nobody holds most of the hidden ones: the amounts and the shares are published
  const fair = protectPartition([part(30, 1500, 90, 30), part(25, 2600, 200, 60), part(12, 1900, 250, 70), part(1, 1000, 1000, 14)], true);
  assert.ok(fair.cells.filter((cell) => !cell.suppressed).every((cell) => cell.revenue !== null && cell.revenueShare !== null));
  // exactly half is not more than half
  const half = protectPartition([part(30, 1500, 90, 30), part(25, 2600, 200, 60), part(12, 1000, 250, 70), part(1, 1000, 1000, 14)], true);
  assert.ok(half.cells.filter((cell) => !cell.suppressed).every((cell) => cell.revenue !== null));
});

test('property: when some slices are hidden, the shown amounts say nothing of a customer who holds most of the hidden ones', () => {
  let seed = 4_202_612;
  const next = (limit: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return seed % limit;
  };
  let checked = 0;
  for (let round = 0; round < 600; round += 1) {
    const parts = Array.from({ length: 2 + next(6) }, () => {
      const customers = next(3) === 0 ? 1 + next(12) : 5 + next(40);
      const revenue = customers * (1 + next(60));
      return part(customers, revenue, Math.min(revenue, next(revenue + 1)), customers + next(4));
    });
    const answer = protectPartition(parts, true);
    const shut = parts.filter((_, at) => answer.cells[at]?.suppressed === true);
    if (answer.total === null || shut.length === 0 || answer.cells.every((cell) => cell.revenue === null)) {
      continue;
    }
    // an amount is shown: no customer holds more than half of what the hidden slices add up to
    const sum = shut.reduce((total, one) => total + toNumber(one.revenue), 0);
    const largest = Math.max(...shut.map((one) => toNumber(one.top)));
    assert.ok(sum === 0 || 2 * largest <= sum, `${String(round)}: ${String(largest)} of ${String(sum)}`);
    checked += 1;
  }
  assert.ok(checked > 50);
});

test('two partitions of the same customers never give back an amount: the one with a dominated slice shows no amount at all (the reproduction of the second review)', () => {
  const frequency = protectPartition([part(20, 2000, 200), part(20, 2500, 300), part(10, 1000, 200), part(10, 3000, 900)], true);
  const rfm = protectPartition([part(10, 3500, 3000), part(25, 2500, 300), part(25, 2500, 300)], true);
  assert.ok(rfm.cells.every((cell) => cell.revenue === null && cell.revenueShare === null));
  assert.ok(frequency.cells.every((cell) => cell.revenue !== null));
  // the same, with the dominated slice in the partition that is hidden in part: the shown slices have no amount either
  const some = protectPartition([part(10, 3500, 3000), part(25, 2500, 300), part(3, 100, 40), part(5, 100, 40)], true);
  assert.ok(some.cells.every((cell) => cell.revenue === null));
});

test('the groups of the concentration are held by nobody: a share leaves only when no customer holds more than half of the group, of the rest or of the group between the two shares (the reproductions of the second review)', () => {
  const list = (...groups: Array<[number, number]>): ReturnType<typeof dec>[] => groups.flatMap(([size, euros]) => Array.from({ length: size }, () => dec(euros)));
  // 200 customers: one of 8000, nine of 300, 190 of 100: the best ten are 75% a single customer
  assert.deepEqual(concentrationShares(list([1, 8000], [9, 300], [190, 100])), { top10Share: null, top10PercentShare: null });
  // the rest is held by one: the 11th of 5000 over 189 of 10
  assert.equal(concentrationShares(list([10, 1000], [1, 5000], [189, 10])).top10Share, null);
  // 200 customers: ten of 1000, one of 900, nine of 20, 180 of 10: the best ten and the best tenth are fine, the group between them (900 of 1080) is not: the tenth does not leave, the best ten do
  const between = concentrationShares(list([10, 1000], [1, 900], [9, 20], [180, 10]));
  assert.notEqual(between.top10Share, null);
  assert.equal(between.top10PercentShare, null);
  // the same with nobody dominating: both leave
  const fair = concentrationShares(list([10, 1000], [10, 100], [180, 10]));
  assert.notEqual(fair.top10Share, null);
  assert.notEqual(fair.top10PercentShare, null);
  // 91 to 100 customers: the best ten and the best tenth are the same group, no difference to look at
  assert.notEqual(concentrationShares(list([10, 1000], [81, 10])).top10PercentShare, null);
  // a population of nothing is held by nobody
  assert.deepEqual(concentrationShares(list([30, 0])), { top10Share: shareOf(dec(0), dec(0)), top10PercentShare: null });
});

test('property: of every group a share can give back (the best ten, the best tenth, the group between them, the rest) no customer holds more than half', () => {
  let seed = 7_202_612;
  const next = (limit: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return seed % limit;
  };
  let published = 0;
  for (let round = 0; round < 500; round += 1) {
    const size = 20 + next(250);
    const euros = Array.from({ length: size }, () => (next(8) === 0 ? 100 * (1 + next(500)) : 1 + next(120))).sort((a, b) => b - a);
    const shares = concentrationShares(euros.map(dec));
    const tenth = Math.ceil(size / 10);
    const spread = (from: number, to: number): boolean => 2 * (euros[from] as number) <= euros.slice(from, to).reduce((sum, value) => sum + value, 0);
    if (shares.top10Share !== null) {
      assert.ok(spread(0, TOP_GROUP) && spread(TOP_GROUP, size), `best ten, round ${String(round)}`);
      published += 1;
    }
    if (shares.top10PercentShare !== null) {
      assert.ok(spread(0, tenth) && spread(tenth, size), `tenth, round ${String(round)}`);
      if (shares.top10Share !== null && tenth > TOP_GROUP) {
        assert.ok(spread(TOP_GROUP, tenth), `between, round ${String(round)}`);
      }
    }
  }
  assert.ok(published > 20);
});

test('the rate of return of a cohort: from 20 customers, with the ones who came back and the ones who did not each none or at least K', () => {
  assert.equal(cohortRate(19, 0), null);
  assert.equal(cohortRate(20, 10), 0.5);
  assert.equal(cohortRate(20, 9), null);
  assert.equal(cohortRate(20, 11), null);
  assert.equal(cohortRate(30, 0), 0);
  assert.equal(cohortRate(30, 30), 1);
  assert.equal(cohortRate(30, 20), 0.67);
  assert.equal(cohortRate(300, 1), null);
});

test('property: on random populations every published count is none or at least K, the hidden slices are at least two and add up to at least K, and the shares come from the rounded amounts', () => {
  // a fixed seed: the same populations every run
  let seed = 20_261_204;
  const next = (limit: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return seed % limit;
  };
  for (let round = 0; round < 400; round += 1) {
    const slices = 2 + next(10);
    const parts = Array.from({ length: slices }, () => {
      const customers = next(4) === 0 ? 0 : next(3) === 0 ? 1 + next(12) : 5 + next(60);
      const revenue = customers * (1 + next(80));
      return part(customers, revenue, customers === 0 ? 0 : Math.min(revenue, next(Math.max(1, revenue))), customers + next(6));
    });
    const answer = protectPartition(parts, true);
    if (answer.total === null) {
      assert.ok(answer.cells.every((cell) => cell.suppressed && cell.customers === null));
      continue;
    }
    assert.equal(answer.total, parts.reduce((sum, one) => sum + one.customers, 0));
    const hidden = hiddenOf(answer.cells);
    if (hidden.length > 0) {
      assert.ok(hidden.length >= 2);
      assert.ok(hidden.reduce((sum, at) => sum + (parts[at] as Part).customers, 0) >= MIN_CUSTOMERS);
    }
    const rounded = roundAmount(parts.reduce((sum, one) => dec(toNumber(sum) + toNumber(one.revenue)), ZERO));
    answer.cells.forEach((cell, at) => {
      if (cell.suppressed) {
        assert.deepEqual(cell, HIDDEN_CELL);
        return;
      }
      assert.ok(cell.customers === 0 || (cell.customers as number) >= MIN_CUSTOMERS);
      assert.ok(cell.revenue === null || cell.revenue % ROUND_AMOUNTS_TO === 0);
      if (cell.revenueShare !== null) {
        assert.equal(cell.revenueShare, shareOf(dec(cell.revenue as number), dec(rounded)));
        assert.equal((parts[at] as Part).customers, cell.customers);
      }
    });
  }
});

test('the age is counted at the end of the period: the last millisecond of the same day 18 years earlier, the day clamped to the month', () => {
  assert.equal(adultCutoff('2026-11-30').toISOString(), '2008-11-30T23:59:59.999Z');
  assert.equal(adultCutoff('2026-01-01').toISOString(), '2008-01-01T23:59:59.999Z');
  // 29 February: a common year 18 years earlier has 28 days; a leap one keeps the day
  assert.equal(adultCutoff('2028-02-29').toISOString(), '2010-02-28T23:59:59.999Z');
  assert.equal(adultCutoff('2020-02-29').toISOString(), '2002-02-28T23:59:59.999Z');
  assert.equal(adultCutoff('2026-02-28').toISOString(), '2008-02-28T23:59:59.999Z');
  assert.equal(adultCutoff('2044-02-29').toISOString(), '2026-02-28T23:59:59.999Z');
});
