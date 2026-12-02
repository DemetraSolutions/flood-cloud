import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import { encodeCursor } from '../../src/crm/cursor.ts';
import { DEFAULT_LIMIT, MAX_LIMIT, parseBirthdays, parseCustomer, parseCustomers, parseOverview, splitFormat } from '../../src/crm/schema.ts';

const id = 'a1'.repeat(12);
const days = { from: '2026-11-01', to: '2026-11-30' };

function issuesOf(run: () => unknown): Array<{ field: string; issue: string }> {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof HttpError && error.status === 422 && error.code === 'VALIDATION_ERROR');
    return error.details as Array<{ field: string; issue: string }>;
  }
  throw new Error('not refused');
}

test('the directory request: defaults, a full request and the period', () => {
  const minimal = parseCustomers(days, true, true);
  assert.deepEqual(minimal.query, { search: undefined, filters: {}, sort: 'name', direction: 'asc', limit: DEFAULT_LIMIT, cursor: undefined });
  assert.deepEqual([minimal.from, minimal.to, minimal.period, minimal.places], ['2026-11-01', '2026-11-30', undefined, undefined]);
  assert.equal(parseCustomers({ period: 'thisMonth' }, true, true).period, 'thisMonth');
  assert.equal(parseCustomers({ ...days, sort: 'revenue' }, true, true).query.direction, 'desc');
  assert.equal(parseCustomers({ ...days, sort: 'daysSinceLastVisit' }, true, true).query.direction, 'asc');
  const cursor = encodeCursor({ value: 3, id });
  const full = parseCustomers(
    { ...days, places: [id], search: ' Ro ', filters: { status: 'new', segment: 'champions', minVisits: 1, maxVisits: 9, minRevenue: 0, maxRevenue: 100.5, minDaysSinceLastVisit: 0, maxDaysSinceLastVisit: 40, hasCard: false }, sort: 'visits', direction: 'asc', limit: MAX_LIMIT, cursor },
    true,
    true,
  );
  assert.deepEqual(full.places, [id]);
  assert.deepEqual(full.query, { search: 'ro', filters: { status: 'new', segment: 'champions', minVisits: 1, maxVisits: 9, minRevenue: 0, maxRevenue: 100.5, minDaysSinceLastVisit: 0, maxDaysSinceLastVisit: 40, hasCard: false }, sort: 'visits', direction: 'asc', limit: 200, cursor });
});

test('the directory request refuses everything it does not know, by field and without repeating the client text', () => {
  const bad = (body: Record<string, unknown>, contact = true, paged = true): Array<{ field: string; issue: string }> => issuesOf(() => parseCustomers(body, contact, paged));
  assert.deepEqual(bad({ ...days, extra: 1 }), [{ field: 'extra', issue: 'unknown' }]);
  assert.deepEqual(bad({}), [{ field: 'from', issue: 'format' }, { field: 'to', issue: 'format' }]);
  assert.deepEqual(bad({ ...days, period: 'today' }), [{ field: 'period', issue: 'conflict' }]);
  assert.deepEqual(bad({ period: 'soon' }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(bad({ period: 7 }), [{ field: 'period', issue: 'unknown' }]);
  assert.deepEqual(bad({ from: '2026-11-30', to: '2026-11-01' }), [{ field: 'to', issue: 'beforeFrom' }]);
  assert.deepEqual(bad({ from: '2025-01-01', to: '2026-11-30' }), [{ field: 'to', issue: 'periodTooLong' }]);
  assert.deepEqual(bad({ from: '2026-02-30', to: '2026-03-01' }), [{ field: 'from', issue: 'format' }]);
  assert.deepEqual(bad({ ...days, places: 'x' }), [{ field: 'places', issue: 'type' }]);
  assert.deepEqual(bad({ ...days, places: [] }), [{ field: 'places', issue: 'size' }]);
  assert.deepEqual(bad({ ...days, places: [id, id, 'X', 5] }), [{ field: 'places.1', issue: 'duplicate' }, { field: 'places.2', issue: 'format' }, { field: 'places.3', issue: 'format' }]);
  // the search term is never repeated
  for (const search of ['a', 'x'.repeat(51), 'ab‮cd', 5, null]) {
    const found = bad({ ...days, search });
    assert.deepEqual(found, [{ field: 'search', issue: 'format' }]);
    assert.ok(!JSON.stringify(found).includes('202e'));
  }
  assert.deepEqual(bad({ ...days, sort: 'secret' }), [{ field: 'sort', issue: 'unknown' }]);
  assert.deepEqual(bad({ ...days, direction: 'up' }), [{ field: 'direction', issue: 'unknown' }]);
  for (const limit of [0, 201, 1.5, '5', null]) {
    assert.deepEqual(bad({ ...days, limit }), [{ field: 'limit', issue: 'range' }]);
  }
  assert.deepEqual(bad({ ...days, limit: 5 }, true, false), [{ field: 'limit', issue: 'unknown' }]);
  assert.deepEqual(bad({ ...days, cursor: 'x' }, true, false), [{ field: 'cursor', issue: 'unknown' }]);
});

test('the cursor must be one this service wrote for the sort field', () => {
  const bad = (cursor: unknown, sort: unknown = 'visits'): unknown => issuesOf(() => parseCustomers({ ...days, sort, cursor }, true, true));
  assert.deepEqual(bad(5), [{ field: 'cursor', issue: 'format' }]);
  assert.deepEqual(bad('x'.repeat(201)), [{ field: 'cursor', issue: 'format' }]);
  assert.deepEqual(bad(encodeCursor({ value: 'abc', id })), [{ field: 'cursor', issue: 'format' }]);
  assert.deepEqual(bad('!!!'), [{ field: 'cursor', issue: 'format' }]);
  assert.deepEqual(bad(encodeCursor({ value: 3, id }), 'secret'), [{ field: 'sort', issue: 'unknown' }]);
  assert.equal(parseCustomers({ ...days, sort: 'revenue', cursor: encodeCursor({ value: 12.5, id }) }, true, true).query.cursor, encodeCursor({ value: 12.5, id }));
});

test('the filters of the directory', () => {
  const bad = (filters: unknown, contact = true): unknown => issuesOf(() => parseCustomers({ ...days, filters }, contact, true));
  assert.deepEqual(bad(5), [{ field: 'filters', issue: 'type' }]);
  assert.deepEqual(bad([]), [{ field: 'filters', issue: 'type' }]);
  assert.deepEqual(bad({ extra: 1 }), [{ field: 'filters.extra', issue: 'unknown' }]);
  assert.deepEqual(bad({ status: 'gone' }), [{ field: 'filters.status', issue: 'unknown' }]);
  assert.deepEqual(bad({ status: 5 }), [{ field: 'filters.status', issue: 'unknown' }]);
  assert.deepEqual(bad({ segment: 'kings' }), [{ field: 'filters.segment', issue: 'unknown' }]);
  assert.deepEqual(bad({ minVisits: -1, maxVisits: 1.5, minDaysSinceLastVisit: '3', maxDaysSinceLastVisit: 1e13 }), [
    { field: 'filters.minVisits', issue: 'range' },
    { field: 'filters.maxVisits', issue: 'range' },
    { field: 'filters.minDaysSinceLastVisit', issue: 'range' },
    { field: 'filters.maxDaysSinceLastVisit', issue: 'range' },
  ]);
  assert.deepEqual(bad({ minRevenue: -1, maxRevenue: Number.POSITIVE_INFINITY }), [{ field: 'filters.minRevenue', issue: 'range' }, { field: 'filters.maxRevenue', issue: 'range' }]);
  assert.deepEqual(bad({ minVisits: 5, maxVisits: 2, minRevenue: 9, maxRevenue: 1, minDaysSinceLastVisit: 9, maxDaysSinceLastVisit: 1 }), [
    { field: 'filters.maxVisits', issue: 'beforeMin' },
    { field: 'filters.maxRevenue', issue: 'beforeMin' },
    { field: 'filters.maxDaysSinceLastVisit', issue: 'beforeMin' },
  ]);
  assert.deepEqual(bad({ hasCard: 'yes' }), [{ field: 'filters.hasCard', issue: 'type' }]);
  // a filter on the cards is a filter on contact data
  assert.deepEqual(bad({ hasCard: true }, false), [{ field: 'filters.hasCard', issue: 'forbidden' }]);
  assert.equal(parseCustomers({ ...days, filters: { hasCard: true } }, true, true).query.filters.hasCard, true);
});

test('the card request', () => {
  assert.deepEqual(parseCustomer({ ...days, customerId: id }), { from: '2026-11-01', to: '2026-11-30', period: undefined, places: undefined, customerId: id });
  for (const customerId of [undefined, 5, id.toUpperCase(), 'a'.repeat(23), `${id}0`, { $ne: null }]) {
    assert.deepEqual(issuesOf(() => parseCustomer({ ...days, customerId })), [{ field: 'customerId', issue: 'format' }]);
  }
  assert.deepEqual(issuesOf(() => parseCustomer({ ...days, customerId: id, extra: 1 })), [{ field: 'extra', issue: 'unknown' }]);
});

test('the overview and the birthdays requests', () => {
  assert.equal(parseOverview(days).birthdayDays, 7);
  assert.equal(parseOverview({ ...days, days: 31 }).birthdayDays, 31);
  assert.deepEqual(issuesOf(() => parseOverview({ ...days, days: 32 })), [{ field: 'days', issue: 'range' }]);
  assert.deepEqual(issuesOf(() => parseOverview({ ...days, days: 0 })), [{ field: 'days', issue: 'range' }]);
  assert.deepEqual(issuesOf(() => parseOverview({ ...days, x: 1 })), [{ field: 'x', issue: 'unknown' }]);
  assert.deepEqual(parseBirthdays({}), { places: undefined, days: 7 });
  assert.deepEqual(parseBirthdays({ places: [id], days: 1 }), { places: [id], days: 1 });
  assert.deepEqual(issuesOf(() => parseBirthdays({ days: 'a', places: [5], period: 'today' })), [{ field: 'period', issue: 'unknown' }, { field: 'places.0', issue: 'format' }, { field: 'days', issue: 'range' }]);
});

test('the format of an export', () => {
  assert.deepEqual(splitFormat({ format: 'csv', from: 'x' }), { format: 'csv', rest: { from: 'x' } });
  assert.equal(splitFormat({ format: 'xlsx' }).format, 'xlsx');
  assert.equal(splitFormat({ format: 'pdf' }).format, 'pdf');
  assert.deepEqual(issuesOf(() => splitFormat({})), [{ field: 'format', issue: 'required' }]);
  for (const format of ['docx', 5, null]) {
    assert.deepEqual(issuesOf(() => splitFormat({ format })), [{ field: 'format', issue: 'unknown' }]);
  }
});
