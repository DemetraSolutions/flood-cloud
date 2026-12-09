import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, candidatesOf } from '../../src/crm/directory.ts';
import type { DirectoryFilters, DirectoryQuery } from '../../src/crm/directory.ts';
import type { ContactFacts } from '../../src/crm/contacts.ts';
import { SORT_FIELDS, encodeCursor } from '../../src/crm/cursor.ts';
import { money } from '../../src/crm/profile.ts';
import type { Profile } from '../../src/crm/profile.ts';
import type { RfmScore } from '../../src/crm/rfm.ts';
import { parseDecimal } from '../../src/semantic/decimal.ts';

const hex = (n: number): string => n.toString(16).padStart(2, '0').repeat(12);

function profile(n: number, name: string | null, extra: Partial<Profile> = {}): Profile {
  const revenue = parseDecimal(String(n * 10));
  return {
    id: hex(n), name, status: 'returning', visits: n, visitsInPeriod: 1, sales: n, revenue: money(revenue), revenueInPeriod: 5, revenueExact: revenue, revenueInPeriodExact: parseDecimal('5'),
    averageTicket: 10, averagePerVisit: 10, firstVisit: '2026-01-01', lastVisit: `2026-11-${String(10 + n).padStart(2, '0')}`, daysSinceLastVisit: 30 - n, margin: null, ...extra,
  };
}

const score = (segment: RfmScore['segment']): RfmScore => ({ recency: 3, frequency: 3, monetary: 3, segment });
const contact = (cards: number): ContactFacts => ({ minor: false, birthMonth: null, birthDay: null, hasEmail: true, hasPhone: false, points: 2, cards });

const profiles = [profile(1, 'Mario Rossi'), profile(2, 'mario rossi'), profile(3, 'Élodie Blanc', { status: 'new' }), profile(4, null, { status: 'dormant' }), profile(5, 'Zoe', { margin: { amount: 1, coverage: null } })];
const scores = new Map(profiles.map((entry, index) => [entry.id, score(index === 2 ? 'champions' : 'lost')]));
const contacts = new Map(profiles.map((entry, index) => [entry.id, contact(index === 1 ? 2 : 0)]));
const all = candidatesOf(profiles, scores, contacts);

const query = (overrides: Partial<DirectoryQuery> = {}, filters: DirectoryFilters = {}): DirectoryQuery => ({ filters, sort: 'name', direction: 'asc', limit: 50, ...overrides });
const ids = (rows: ReadonlyArray<{ id: string }>): number[] => rows.map((row) => Number.parseInt(row.id.slice(0, 2), 16));

test('rows carry the margin and the contact only when they are allowed', () => {
  const [first, , , , fifth] = all;
  assert.deepEqual(first?.row.contact, { hasEmail: true, hasPhone: false, points: 2, cards: 0 });
  assert.equal(first?.row.margin, undefined);
  assert.deepEqual(fifth?.row.margin, { amount: 1, coverage: null });
  const bare = candidatesOf(profiles, scores, null);
  assert.ok(bare.every((entry) => entry.row.contact === undefined && entry.contact === null));
});

test('the directory is sorted by every field, both ways, and ties are broken by id ascending', () => {
  // names: 'élodie blanc' normalizes to 'elodie blanc'; a missing name sorts as the empty text
  assert.deepEqual(ids(arrange(all, query()).page.items), [4, 3, 1, 2, 5]);
  assert.deepEqual(ids(arrange(all, query({ direction: 'desc' })).page.items), [5, 1, 2, 3, 4]);
  assert.deepEqual(ids(arrange(all, query({ sort: 'visits', direction: 'desc' })).page.items), [5, 4, 3, 2, 1]);
  assert.deepEqual(ids(arrange(all, query({ sort: 'revenue', direction: 'asc' })).page.items), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(arrange(all, query({ sort: 'lastSale', direction: 'desc' })).page.items), [5, 4, 3, 2, 1]);
  assert.deepEqual(ids(arrange(all, query({ sort: 'daysSinceLastVisit', direction: 'asc' })).page.items), [5, 4, 3, 2, 1]);
  const tied = candidatesOf([profile(7, 'Aa', { visits: 3 }), profile(6, 'Bb', { visits: 3 }), profile(8, 'Cc', { visits: 3 })], new Map([7, 6, 8].map((n) => [hex(n), score('lost')])), null);
  assert.deepEqual(ids(arrange(tied, query({ sort: 'visits', direction: 'desc' })).page.items), [6, 7, 8]);
});

test('the pages follow one another with the cursor, whatever the field and the direction', () => {
  for (const sort of SORT_FIELDS) {
    for (const direction of ['asc', 'desc'] as const) {
      const whole = ids(arrange(all, query({ sort, direction })).page.items);
      const collected: number[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 10; guard += 1) {
        const { page } = arrange(all, query({ sort, direction, limit: 2, ...(cursor === undefined ? {} : { cursor }) }));
        collected.push(...ids(page.items));
        assert.equal(page.hasMore, page.nextCursor !== null);
        if (page.nextCursor === null) {
          break;
        }
        assert.ok(page.nextCursor.length <= 200);
        cursor = page.nextCursor;
      }
      assert.deepEqual(collected, whole, `${sort} ${direction}`);
    }
  }
  // a cursor past the last row is an empty last page
  const past = arrange(all, query({ sort: 'visits', direction: 'asc', cursor: encodeCursor({ value: 99, id: hex(1) }) }));
  assert.deepEqual(past.page, { items: [], limit: 50, hasMore: false, nextCursor: null });
  // a name longer than the key is cut: the cursor stays short
  const long = candidatesOf([profile(9, 'x'.repeat(80))], new Map([[hex(9), score('lost')]]), null);
  assert.ok(arrange(long, query({ limit: 1 })).page.items.length === 1);
});

test('the search is a prefix of the normalized name', () => {
  assert.deepEqual(ids(arrange(all, query({ search: 'mario' })).page.items), [1, 2]);
  assert.deepEqual(ids(arrange(all, query({ search: 'elodie' })).page.items), [3]);
  assert.deepEqual(ids(arrange(all, query({ search: 'rossi' })).page.items), []);
  assert.deepEqual(ids(arrange(all, query({ search: 'zz' })).page.items), []);
  // a customer with no name never matches a search
  assert.deepEqual(ids(arrange(all, query({ search: 'ma' })).page.items), [1, 2]);
});

test('every filter, alone and together; the totals are those of what the filters kept', () => {
  const only = (filters: DirectoryFilters): number[] => ids(arrange(all, query({}, filters)).page.items);
  assert.deepEqual(only({ status: 'new' }), [3]);
  assert.deepEqual(only({ segment: 'champions' }), [3]);
  assert.deepEqual(only({ minVisits: 2, maxVisits: 4 }), [4, 3, 2]);
  assert.deepEqual(only({ minRevenue: 30, maxRevenue: 40 }), [4, 3]);
  assert.deepEqual(only({ minDaysSinceLastVisit: 26, maxDaysSinceLastVisit: 27 }), [4, 3]);
  assert.deepEqual(only({ hasCard: true }), [2]);
  assert.deepEqual(only({ hasCard: false }), [4, 3, 1, 5]);
  assert.deepEqual(only({ status: 'new', segment: 'lost' }), []);
  const { totals, kept } = arrange(all, query({ limit: 1 }, { minVisits: 3 }));
  assert.deepEqual(totals, { customers: 3, visits: 12, sales: 12, revenue: 120 });
  assert.equal(kept.length, 3);
  // without contact data no row has a card: the filter refuses (that is the schema's job), and here it keeps nothing
  assert.deepEqual(ids(arrange(candidatesOf(profiles, scores, null), query({}, { hasCard: true })).page.items), []);
  assert.deepEqual(ids(arrange(candidatesOf(profiles, scores, null), query({}, { hasCard: false })).page.items), []);
});
