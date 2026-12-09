import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { TOP_PRODUCTS } from '../../src/views/constants.ts';
import { shownProducts, topProductRows } from '../../src/views/products-places.ts';

const row = (product: unknown, lineRevenue: number): Record<string, unknown> => ({ product, lineRevenue });
const result = (rows: Array<Record<string, unknown>>): QueryResult => ({ rows } as unknown as QueryResult);

test('the top products leave out a key that is no product filter value: the next one takes its place', () => {
  const ids = Array.from({ length: TOP_PRODUCTS + 1 }, (_, index) => `a${index.toString(16).padStart(23, '0')}`);
  const rows = [row('code:' + 'x'.repeat(201), 1000), row('code:a\u0000b', 900), ...ids.map((id, index) => row(id, 500 - index))];
  const shown = shownProducts({ top: result(rows) });
  assert.deepEqual(shown, ids.slice(0, TOP_PRODUCTS));
  assert.equal(topProductRows(result([row('code:ok', 5), row(7, 9)])).length, 1);
});
