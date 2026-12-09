import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { PROFILE_MAX_PLACES } from '../../src/views/constants.ts';
import { PLACES_PROFILE_VIEW, placesProfileOf } from '../../src/views/places-profile.ts';
import type { PlacesProfileResult } from '../../src/views/places-profile.ts';
import { parseViewRequest } from '../../src/views/schema.ts';

type Row = Record<string, unknown>;
const OTHERS = '__others__';
const result = (rows: Row[], totals: Record<string, number> = {}, truncated = false): QueryResult => ({ rows, totals, truncated });

const SALES = result(
  [
    { place: 'b', placeLabel: 'B', salesCount: 10, revenue: 200, averageTicket: 20, customer: 'secret' },
    { place: 'a', placeLabel: 'A', salesCount: 30, revenue: 900, averageTicket: 30 },
    { place: 'c', placeLabel: 'C', salesCount: 0, revenue: 0, averageTicket: null },
    { place: OTHERS, salesCount: 1, revenue: 1, averageTicket: 1 },
    { salesCount: 1, revenue: 1 },
  ],
  { salesCount: 41, revenue: 1101 },
);
const LINES = result([{ place: 'a', quantity: 40 }, { place: 'b', quantity: 25 }, { place: 'a', quantity: 20 }, { place: OTHERS, quantity: 9 }, { quantity: 7 }, { place: 'z', quantity: 'x' }], { quantity: 100 });

test('placesProfileOf: a point for each store with its figures, the largest first, the quantity joined by store; only the id and the label of the store are copied', () => {
  const out = placesProfileOf(SALES, LINES) as PlacesProfileResult;
  assert.deepEqual(
    out.points,
    [
      { key: { place: 'a', placeLabel: 'A' }, salesCount: 30, revenue: 900, averageTicket: 30, quantity: 60, itemsPerSale: 2 },
      { key: { place: 'b', placeLabel: 'B' }, salesCount: 10, revenue: 200, averageTicket: 20, quantity: 25, itemsPerSale: 2.5 },
      { key: { place: 'c', placeLabel: 'C' }, salesCount: 0, revenue: 0, averageTicket: null, quantity: 0, itemsPerSale: null },
    ],
  );
  assert.ok(!JSON.stringify(out).includes('secret'));
  // the medians are over the stores that have the figure: the store with no sales has no ticket and no items per sale
  assert.deepEqual(out.medians, { salesCount: 10, averageTicket: 25, itemsPerSale: 2.25 });
  // the totals are the ones of the queries (the others included), the ratios recomputed from them
  assert.deepEqual(out.totals, { salesCount: 41, revenue: 1101, averageTicket: 26.85, quantity: 100, itemsPerSale: 2.44 });
  assert.equal(out.truncated, false);
});

test('placesProfileOf: nothing to show without a store; a truncated answer says so; missing totals are 0 with no ratio', () => {
  assert.equal(placesProfileOf(result([]), result([])), null);
  assert.equal(placesProfileOf(result([{ place: OTHERS, salesCount: 1 }]), result([])), null);
  for (const [sales, lines] of [[true, false], [false, true]] as const) {
    const out = placesProfileOf(result([{ place: 'a', salesCount: 1, revenue: 5, averageTicket: 5 }], {}, sales), result([], {}, lines)) as PlacesProfileResult;
    assert.equal(out.truncated, true);
    assert.deepEqual(out.totals, { salesCount: 0, revenue: 0, averageTicket: null, quantity: 0, itemsPerSale: null });
  }
  // a store with no figures at all is a point of zeros
  const bare = placesProfileOf(result([{ place: 'a' }]), result([])) as PlacesProfileResult;
  assert.deepEqual(bare.points[0], { key: { place: 'a' }, salesCount: 0, revenue: 0, averageTicket: null, quantity: 0, itemsPerSale: null });
  assert.deepEqual(bare.medians, { salesCount: 0, averageTicket: null, itemsPerSale: null });
});

test('placesProfileOf: at most a thousand stores, the ones that sold the most', () => {
  const rows = Array.from({ length: PROFILE_MAX_PLACES + 5 }, (_, index) => ({ place: `p${String(index)}`, salesCount: 1, revenue: index, averageTicket: index }));
  const out = placesProfileOf(result(rows), result([])) as PlacesProfileResult;
  assert.equal(out.points.length, PROFILE_MAX_PLACES);
  assert.equal(out.points[0]?.revenue, PROFILE_MAX_PLACES + 4);
  assert.equal(out.points.at(-1)?.revenue, 5);
});

test('the view placesProfile: one period or a reference, the queries by sale and by line apart, the page of the places with the tables, no parameter', () => {
  assert.deepEqual([PLACES_PROFILE_VIEW.id, PLACES_PROFILE_VIEW.sides, PLACES_PROFILE_VIEW.reference, PLACES_PROFILE_VIEW.tables, PLACES_PROFILE_VIEW.maxLines], ['placesProfile', 'one', 'optional', true, 1000]);
  const lean = PLACES_PROFILE_VIEW.queries({}, false);
  assert.deepEqual(lean.map((query) => [query['id'], query['measures']]), [['bySale', ['salesCount', 'revenue', 'averageTicket']], ['byLine', ['quantity']]]);
  // measures of different levels never share a query
  assert.ok(lean.every((query) => query['dimensions'] instanceof Array && (query['dimensions'] as string[]).join() === 'place'));
  const page = PLACES_PROFILE_VIEW.queries({}, true);
  assert.deepEqual(page.map((query) => query['id']), ['places', 'creditNotes', 'byLine']);
  assert.deepEqual(PLACES_PROFILE_VIEW.params.jsonSchema['properties'], {});
  assert.deepEqual(PLACES_PROFILE_VIEW.guides, ['sales.placesScatter', 'sales.itemsPerSale', 'sales.places']);
  // derived from the query of the page when the tables are asked for, from its own query otherwise
  const fromPage = PLACES_PROFILE_VIEW.derive({ places: SALES, creditNotes: result([]), byLine: LINES }, {}, { period: { from: '2026-11-01', to: '2026-11-30' } }) as PlacesProfileResult;
  const lone = PLACES_PROFILE_VIEW.derive({ bySale: SALES, byLine: LINES }, {}, { period: { from: '2026-11-01', to: '2026-11-30' } }) as PlacesProfileResult;
  assert.deepEqual(fromPage, lone);
  // every one of its queries passes the validation of any client
  assert.doesNotThrow(() => parseViewRequest({ view: 'placesProfile', period: 'today', tables: true, reference: 'previousYear' }));
  assert.doesNotThrow(() => parseViewRequest({ view: 'placesProfile', period: 'today' }));
});
