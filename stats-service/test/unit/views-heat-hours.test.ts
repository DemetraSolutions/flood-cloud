import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { HEAT_MEASURES, HEAT_WEEKDAYS, HOURS_MAX_PLACES } from '../../src/views/constants.ts';
import { HEAT_VIEW, heatOf, hourOf, hourSpan } from '../../src/views/heat.ts';
import type { HeatResult } from '../../src/views/heat.ts';
import { PLACE_HOURS_VIEW, placesByHourOf } from '../../src/views/place-hours.ts';
import type { PlaceHoursResult } from '../../src/views/place-hours.ts';

type Row = Record<string, unknown>;
const PERIOD = { period: { from: '2026-05-01', to: '2026-05-31' } };
const result = (rows: Row[], truncated = false): QueryResult => ({ rows, totals: {}, truncated });

test('hourSpan: starts after the longest stretch without data and ends at the last hour with data; one hour; every hour; none', () => {
  assert.deepEqual(hourSpan([9, 10, 12]), [9, 10, 11, 12]);
  assert.deepEqual(hourSpan([23, 1, 18, 0, 18]), [18, 19, 20, 21, 22, 23, 0, 1]);
  assert.deepEqual(hourSpan([7]), [7]);
  assert.deepEqual(hourSpan(Array.from({ length: 24 }, (_, hour) => hour)), Array.from({ length: 24 }, (_, hour) => hour));
  assert.deepEqual(hourSpan([]), []);
});

test('hourOf: only a whole number from 0 to 23 is an hour', () => {
  assert.deepEqual([0, 5, 23].map((hour) => hourOf({ hour })), [0, 5, 23]);
  for (const hour of [-1, 24, 1.5, '5', null, undefined, '__others__', Number.NaN]) {
    assert.equal(hourOf({ hour }), null, String(hour));
  }
  assert.equal(hourOf({}), null);
});

const HEAT_ROWS: Row[] = [
  { weekday: 1, hour: 10, revenue: 100, salesCount: 4, averageTicket: 25, covers: 8, averagePerCover: 12.5 },
  { weekday: 2, hour: 12, revenue: 0, salesCount: 0, averageTicket: 0, covers: 0, averagePerCover: 0 },
  { weekday: 3, hour: 11, revenue: 30, salesCount: 2, averageTicket: null, covers: 0, averagePerCover: 0 },
  { weekday: 4, hour: '__others__', revenue: 1 },
  { weekday: 4, hour: null, revenue: 1 },
  { weekday: 4, hour: 30, revenue: 1 },
];

test('heatOf: the hours with data, a value per cell of every measure, empty where there is no row, no sales or no covers', () => {
  const heat: HeatResult = heatOf(result(HEAT_ROWS));
  assert.deepEqual(heat.weekdays, [...HEAT_WEEKDAYS]);
  assert.deepEqual(heat.hours, [10, 11, 12]);
  assert.deepEqual(Object.keys(heat.cells), [...HEAT_MEASURES]);
  for (const measure of HEAT_MEASURES) {
    assert.equal(heat.cells[measure].length, 7, measure);
    assert.ok(heat.cells[measure].every((line) => line.length === 3), measure);
  }
  // Monday at 10, Tuesday at 12
  assert.deepEqual([heat.cells.revenue[0]?.[0], heat.cells.revenue[1]?.[2]], [100, 0]);
  // a cell without a row is empty
  assert.equal(heat.cells.revenue[4]?.[0], null);
  assert.equal(heat.cells.covers[6]?.[0], null);
  // the ratios over no sales or no covers are empty, not 0
  assert.deepEqual([heat.cells.averageTicket[0]?.[0], heat.cells.averageTicket[1]?.[2], heat.cells.averageTicket[2]?.[1]], [25, null, null]);
  assert.deepEqual([heat.cells.averagePerCover[0]?.[0], heat.cells.averagePerCover[2]?.[1]], [12.5, null]);
  // a measure of a row that is not a number is empty
  assert.equal(heat.cells.averageTicket[2]?.[1], null);
});

test('heatOf: a missing denominator is none; no rows have no hour and seven empty lines; a later row of the same cell wins', () => {
  assert.equal(heatOf(result([{ weekday: 1, hour: 9, averageTicket: 5 }])).cells.averageTicket[0]?.[0], null);
  const empty = heatOf(result([]));
  assert.deepEqual([empty.hours, empty.cells.revenue], [[], [[], [], [], [], [], [], []]]);
  const twice = heatOf(result([{ weekday: 1, hour: 9, revenue: 1 }, { weekday: 1, hour: 9, revenue: 2 }]));
  assert.equal(twice.cells.revenue[0]?.[0], 2);
});

test('the heat view: one query by weekday and hour with the five measures, no tables, no reference', () => {
  assert.deepEqual(HEAT_VIEW.queries({}, false), [{ id: 'heat', measures: [...HEAT_MEASURES], dimensions: ['weekday', 'hour'] }]);
  assert.deepEqual(HEAT_VIEW.queries({}, true), HEAT_VIEW.queries({}, false));
  assert.deepEqual([HEAT_VIEW.reference, HEAT_VIEW.tables, HEAT_VIEW.maxLines], ['none', false, 24]);
  assert.deepEqual(HEAT_VIEW.derive({ heat: result(HEAT_ROWS) }, {}, PERIOD), heatOf(result(HEAT_ROWS)));
});

const place = (id: string, revenue: number): Row => ({ place: id, placeLabel: `L-${id}`, revenue });
const hour = (id: string, at: number, revenue: number, salesCount = 1): Row => ({ place: id, hour: at, revenue, salesCount });

test('placesByHourOf: nothing to compare with fewer than two stores, nothing to draw without rows by hour', () => {
  assert.equal(placesByHourOf(result([]), result([])), null);
  assert.equal(placesByHourOf(result([place('a', 5)]), result([hour('a', 9, 5)])), null);
  assert.equal(placesByHourOf(result([place('a', 5), { place: '__others__', revenue: 9 }, { place: null, revenue: 1 }]), result([hour('a', 9, 5)])), null);
  const byPlace = result([place('a', 5), place('b', 4)]);
  assert.equal(placesByHourOf(byPlace, result([])), null);
  assert.equal(placesByHourOf(byPlace, result([{ place: 'a', hour: null, revenue: 1 }, { place: 'a', hour: 99, revenue: 1 }])), null);
});

test('placesByHourOf: the stores on the same hours and the same scale, the ones of another place and the ones without an hour left out', () => {
  const out = placesByHourOf(
    result([place('a', 5), place('b', 50)]),
    result([hour('a', 10, 3), hour('a', 12, 2), hour('b', 11, 40, 4), hour('b', 12, 10), { place: 'zzz', hour: 3, revenue: 999 }, { place: 'b', hour: 14, revenue: 7 }, { place: null, hour: 5, revenue: 1 }, { place: 'b', hour: 15 }]),
  ) as PlaceHoursResult;
  assert.deepEqual(out.places.map((one) => one.key), [{ place: 'b', placeLabel: 'L-b' }, { place: 'a', placeLabel: 'L-a' }]);
  assert.deepEqual(out.hours, [10, 11, 12, 13, 14, 15]);
  assert.deepEqual([out.max, out.more, out.truncated], [40, 0, false]);
  assert.deepEqual(out.places[1]?.hours.map((one) => one.revenue), [3, 0, 2, 0, 0, 0]);
  assert.deepEqual(out.places[0]?.hours[1], { hour: 11, revenue: 40, salesCount: 4 });
  assert.deepEqual(out.places[0]?.hours[5], { hour: 15, revenue: 0, salesCount: 0 });
  assert.deepEqual(Object.keys(out.places[0] ?? {}), ['key', 'revenue', 'hours']);
});

test('placesByHourOf: keeps the stores that sold the most (a stable sort) and counts the others; a scale of 0 when nothing sold', () => {
  assert.equal(HOURS_MAX_PLACES, 12);
  const ids = Array.from({ length: 15 }, (_, index) => `p${String(index)}`);
  const out = placesByHourOf(result(ids.map((id, index) => place(id, index + 1))), result([hour('p14', 9, 14), hour('p0', 9, 1)], true)) as PlaceHoursResult;
  assert.equal(out.places.length, HOURS_MAX_PLACES);
  assert.equal(out.places[0]?.key['place'], 'p14');
  assert.ok(!out.places.some((one) => one.key['place'] === 'p0'));
  assert.deepEqual([out.more, out.truncated], [3, true]);
  assert.ok(out.places.length * out.hours.length <= 12 * PLACE_HOURS_VIEW.maxLines);
  const zero = placesByHourOf(result([place('a', 0), { place: 'b' }]), result([hour('a', 9, 0)])) as PlaceHoursResult;
  assert.equal(zero.max, 0);
});

test('the view of the stores by hour: the queries of the page with the table by hour only when the tables are asked for, a reference is optional', () => {
  assert.deepEqual(PLACE_HOURS_VIEW.queries({}, false).map((query) => query['id']), ['byPlace', 'placeHours']);
  assert.deepEqual(PLACE_HOURS_VIEW.queries({}, true), [
    { id: 'hours', measures: ['salesCount', 'averageTicket', 'revenue'], dimensions: ['hour'] },
    { id: 'byPlace', measures: ['revenue'], dimensions: ['place'], sort: { measure: 'revenue', direction: 'desc' } },
    { id: 'placeHours', measures: ['revenue', 'salesCount'], dimensions: ['place', 'hour'] },
  ]);
  assert.deepEqual([PLACE_HOURS_VIEW.reference, PLACE_HOURS_VIEW.tables], ['optional', true]);
  const byPlace = result([place('a', 5), place('b', 4)]);
  const byHour = result([hour('a', 9, 5)]);
  assert.deepEqual(PLACE_HOURS_VIEW.derive({ byPlace, placeHours: byHour }, {}, PERIOD), placesByHourOf(byPlace, byHour));
});
