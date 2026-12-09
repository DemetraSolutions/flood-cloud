import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProcessBudget, chargeKey, createBudget, releaseBudget } from '../../src/semantic/merge.ts';
import { byText, charge, forEachRow, round4, smaller, splitProgress } from '../../src/views/baskets.ts';
import { categoryAttachOf } from '../../src/views/category-attach.ts';
import { chosenProducts, productPairsOf } from '../../src/views/product-pairs.ts';
import { STOPPED_MAX, stoppedProductsOf } from '../../src/views/stopped-products.ts';
import type { Held } from '../../src/views/stopped-products.ts';
import { ZERO, parseDecimal } from '../../src/semantic/decimal.ts';

test('forEachRow: every row in order, the event loop gets a turn every `every` rows', async () => {
  const seen: number[] = [];
  await forEachRow([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }], async (row) => void seen.push(row['n'] as number), 2);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
  await forEachRow([], () => assert.fail('no row'));
});

test('charge: takes the memory at once, or waits for a release of an older request', async () => {
  const pool = new ProcessBudget(20);
  const older = createBudget(100, pool);
  await chargeKey(older, 8);
  const newer = createBudget(100, pool);
  let done = false;
  const waiting = charge(newer, 8).then(() => {
    done = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  releaseBudget(older);
  await waiting;
  assert.equal(done, true);
  releaseBudget(newer);
  assert.equal(pool.used, 0);
});

test('splitProgress: the two reads count as one, and nothing is told without a listener', () => {
  assert.deepEqual([splitProgress(undefined).first, splitProgress(undefined).second], [undefined, undefined]);
  const told: Array<{ done: number; total: number }> = [];
  const { first, second } = splitProgress((progress) => void told.push(progress));
  first?.({ done: 0, total: 3 });
  first?.({ done: 3, total: 3 });
  second?.({ done: 0, total: 2 });
  second?.({ done: 2, total: 2 });
  assert.deepEqual(told, [{ done: 0, total: 6 }, { done: 3, total: 6 }, { done: 3, total: 5 }, { done: 5, total: 5 }]);
});

test('the small helpers: four decimals, text order, the smaller name', () => {
  assert.equal(round4(0.123456), 0.1235);
  assert.equal(round4(2), 2);
  assert.deepEqual([byText('a', 'b'), byText('b', 'a'), byText('a', 'a')], [-1, 1, 0]);
  assert.deepEqual([smaller(null, 'b'), smaller('b', 'a'), smaller('a', 'b'), smaller('a', 3), smaller(null, null)], ['b', 'a', 'a', 'a', null]);
});

const held = (revenue: string, code: string | null = 'C', name: string | null = 'N'): Held => ({ sales: 1, revenue: parseDecimal(revenue), quantity: parseDecimal('2'), last: '2026-01-01', code, name });

test('stoppedProductsOf: null without sales, ties by key, names missing or with control characters, the cut at 200 with the totals over all', () => {
  const days = { from: '2026-01-01', to: '2026-01-07' };
  assert.equal(stoppedProductsOf(new Map(), false, 0, days), null);
  const empty = stoppedProductsOf(new Map(), true, 3, days);
  assert.deepEqual([empty?.products, empty?.totals, empty?.soldProducts, empty?.truncated], [[], { products: 0, previousRevenue: 0 }, 3, false]);
  const some = stoppedProductsOf(new Map([['b', held('5')], ['a', held('5', null, null)], ['c', held('9', 'x\u0000y', 'n')]]), true, 0, days);
  assert.deepEqual(some?.products.map((one) => [one.key.product, one.key.productCode, one.key.productName]), [['c', 'xy', 'n'], ['a', null, null], ['b', 'C', 'N']]);
  const many = new Map(Array.from({ length: STOPPED_MAX + 1 }, (_, i) => [`k${String(i).padStart(3, '0')}`, held(String(i + 1))] as const));
  const cut = stoppedProductsOf(many, true, 0, days);
  assert.deepEqual([cut?.products.length, cut?.truncated, cut?.totals.products, cut?.totals.previousRevenue], [STOPPED_MAX, true, STOPPED_MAX + 1, ((STOPPED_MAX + 1) * (STOPPED_MAX + 2)) / 2]);
  assert.equal(ZERO.toString().length > 0, true);
});

test('productPairsOf: null without sales, pairs below the threshold left out, missing names, order by sales together then lift then ids', () => {
  const products = new Map([['a', { sales: 10, code: 'A', name: null }], ['b', { sales: 10, code: null, name: 'B' }], ['c', { sales: 5, code: 'C', name: 'C' }]]);
  assert.equal(productPairsOf(0, products, [], []), null);
  const result = productPairsOf(20, products, ['a', 'b', 'c'], [{ a: 'b', b: 'a', n: 6 }, { a: 'c', b: 'a', n: 5 }, { a: 'c', b: 'b', n: 4 }, { a: 'c', b: 'b', n: 5 }]);
  assert.deepEqual(result?.pairs.map((one) => [one.a.product, one.b.product, one.together, one.lift]), [['a', 'b', 6, 1.2], ['a', 'c', 5, 2], ['b', 'c', 5, 2]]);
  assert.deepEqual([result?.pairs[0]?.b.productCode, result?.pairs[0]?.a.productName], [null, null]);
  // a key that is not a product filter value (a code too long, a NUL) is never considered
  const wild = new Map([['code:' + 'x'.repeat(201), { sales: 9, code: null, name: null }], ['code:a\u0000b', { sales: 9, code: null, name: null }], ['code:' + 'x'.repeat(200), { sales: 8, code: null, name: null }], ['e1'.repeat(12), { sales: 7, code: null, name: null }]]);
  assert.deepEqual(chosenProducts(wild), ['code:' + 'x'.repeat(200), 'e1'.repeat(12)]);
  const [ida, idb, idc] = ['a1'.repeat(12), 'b2'.repeat(12), 'c3'.repeat(12)] as [string, string, string];
  assert.deepEqual(chosenProducts(new Map([[idb, { sales: 2, code: null, name: null }], [ida, { sales: 2, code: null, name: null }], [idc, { sales: 3, code: null, name: null }]])), [idc, ida, idb]);
});

test('categoryAttachOf: null without sales, one category, labels from the catalog, the cut of the pairs is told', () => {
  const keys = Array.from({ length: 8 }, (_, i) => `k${String(i)}`);
  const pairs = keys.flatMap((a, i) => keys.slice(i + 1).map((b) => ({ a, b, n: 5 })));
  const cut = categoryAttachOf(5, new Map(keys.map((key) => [key, 5] as const)), pairs, new Map());
  assert.deepEqual([cut?.categories.length, cut?.pairs.length, cut?.truncated], [8, 50, true]);
  assert.equal(categoryAttachOf(0, new Map(), [], new Map()), null);
  const one = categoryAttachOf(4, new Map([['x', 4]]), [], new Map([['x', 'X']]));
  assert.deepEqual([one?.categories, one?.cells, one?.pairs], [[{ key: { rootCategory: 'x', rootCategoryLabel: 'X' }, sales: 4, share: 1 }], [[null]], []]);
});
