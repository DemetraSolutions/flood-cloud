import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysBetween, daysInMonth, isLeapYear, isMonthEnd, monthDay, monthIndex, monthLabel, windowStart } from '../../src/crm/dates.ts';
import { MAX_CURSOR_CHARS, NAME_KEY_BYTES, decodeCursor, encodeCursor, nameKey } from '../../src/crm/cursor.ts';
import { displayName, normalizeName, searchTerm } from '../../src/crm/text.ts';
import { RFM_MAP, RFM_SEGMENTS, scoreRfm } from '../../src/crm/rfm.ts';
import { parseDecimal } from '../../src/semantic/decimal.ts';
import { bitSet } from '../../src/crm/scan.ts';

const dec = (value: number): ReturnType<typeof parseDecimal> => parseDecimal(String(value));

test('the profiling window is the months that end on the last day, clamped to the length of the month', () => {
  assert.equal(windowStart('2026-12-02', 12), '2025-12-03');
  assert.equal(windowStart('2026-11-30', 12), '2025-12-01');
  assert.equal(windowStart('2026-03-31', 1), '2026-03-01');
  assert.equal(windowStart('2027-03-31', 1), '2027-03-01');
  assert.equal(windowStart('2026-01-31', 1), '2026-01-01');
  assert.equal(windowStart('2026-02-28', 12), '2025-03-01');
  assert.equal(windowStart('2026-05-31', 3), '2026-03-01');
  assert.equal(windowStart('2026-03-15', 36), '2023-03-16');
  assert.equal(windowStart('2024-03-31', 13), '2023-03-01');
  assert.equal(windowStart('2026-12-31', 12), '2026-01-01');
});

test('months, days and leap years', () => {
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(monthIndex('2026-12-02'), 2026 * 12 + 11);
  assert.equal(monthLabel(monthIndex('2026-03-09')), '2026-03');
  assert.equal(monthLabel(monthIndex('0999-12-09')), '0999-12');
  assert.equal(daysBetween('2026-11-20', '2026-11-30'), 10);
  assert.equal(daysBetween('2026-11-30', '2026-11-20'), -10);
  assert.ok(isMonthEnd('2026-11-30') && isMonthEnd('2028-02-29') && !isMonthEnd('2026-11-29'));
  assert.deepEqual(monthDay('2026-12-02'), [12, 2]);
  assert.ok(isLeapYear('2028-05-05') && !isLeapYear('2026-05-05'));
});

test('bits of the months mask', () => {
  assert.ok(bitSet(5, 0) && !bitSet(5, 1) && bitSet(5, 2));
  assert.ok(bitSet(2 ** 39 + 1, 39) && !bitSet(2 ** 39 + 1, 38));
});

test('names are compared without case, diacritics or extra white space', () => {
  assert.equal(normalizeName('  José   ÁLVAREZ '), 'jose alvarez');
  assert.equal(normalizeName('Ｒｏｓｓｉ'), 'rossi');
  assert.equal(displayName('  Mario‮ Rossi\u0001 '), 'Mario Rossi');
  assert.equal(displayName('\u0001 '), null);
});

test('a search term: 2 to 50 characters, no control or bidirectional characters', () => {
  assert.equal(searchTerm(' Ro '), 'ro');
  assert.equal(searchTerm('Ségur'), 'segur');
  assert.equal(searchTerm('a'), null);
  assert.equal(searchTerm(' a '), null);
  assert.equal(searchTerm(''), null);
  assert.equal(searchTerm('x'.repeat(51)), null);
  assert.equal(searchTerm('x'.repeat(50)), 'x'.repeat(50));
  assert.equal(searchTerm('ab\u0000'), null);
  assert.equal(searchTerm('ab‮cd'), null);
  assert.equal(searchTerm('ab‏cd'), null);
  assert.equal(searchTerm('ab cd'), null);
  // two characters that normalize to one
  assert.equal(searchTerm('á'), null);
  assert.equal(searchTerm('😀😀'), '😀😀');
});

test('the cursor is typed by sort field and strict', () => {
  const id = 'a1'.repeat(12);
  for (const [field, value] of [['name', 'rossi'], ['lastSale', '2026-11-20'], ['visits', 4], ['revenue', 12.5], ['revenue', -3], ['daysSinceLastVisit', 0]] as const) {
    assert.deepEqual(decodeCursor(field, encodeCursor({ value, id })), { value, id });
  }
  const make = (value: unknown, who: unknown = id): string => Buffer.from(JSON.stringify([value, who])).toString('base64url');
  assert.equal(decodeCursor('name', make(5)), null);
  assert.equal(decodeCursor('name', make('x'.repeat(NAME_KEY_BYTES + 1))), null);
  assert.equal(decodeCursor('name', make('😀'.repeat(NAME_KEY_BYTES / 4))) === null, false);
  assert.equal(decodeCursor('name', make('😀'.repeat(NAME_KEY_BYTES / 4 + 1))), null);
  assert.equal(decodeCursor('lastSale', make('2026-1-1')), null);
  assert.equal(decodeCursor('lastSale', make(20261101)), null);
  assert.equal(decodeCursor('visits', make('4')), null);
  assert.equal(decodeCursor('visits', make(-1)), null);
  assert.equal(decodeCursor('visits', make(1.5)), null);
  assert.equal(decodeCursor('revenue', make('1')), null);
  assert.equal(decodeCursor('revenue', make(null)), null);
  assert.equal(decodeCursor('visits', make(1, 'ZZ')), null);
  assert.equal(decodeCursor('visits', make(1, 7)), null);
  assert.equal(decodeCursor('visits', Buffer.from('[1]').toString('base64url')), null);
  assert.equal(decodeCursor('visits', Buffer.from('{"a":1}').toString('base64url')), null);
  assert.equal(decodeCursor('visits', Buffer.from('not json').toString('base64url')), null);
  assert.equal(decodeCursor('visits', 'a b'), null);
  assert.equal(decodeCursor('visits', 'a'.repeat(MAX_CURSOR_CHARS + 1)), null);
});

test('the sort key of a name is cut at a character, whatever its size in bytes', () => {
  assert.equal(nameKey('rossi'), 'rossi');
  assert.equal(nameKey(''), '');
  assert.equal(nameKey('x'.repeat(100)), 'x'.repeat(NAME_KEY_BYTES));
  assert.equal(nameKey('😀'.repeat(100)), '😀'.repeat(NAME_KEY_BYTES / 4));
  assert.equal(nameKey(`${'é'.repeat(29)}😀`), 'é'.repeat(29));
  // the longest cursor a name can make is short
  const longest = encodeCursor({ value: nameKey('😀'.repeat(100)), id: 'a1'.repeat(12) });
  assert.ok(longest.length < MAX_CURSOR_CHARS);
});

test('RFM: the map has the eleven segments and every cell', () => {
  assert.equal(RFM_MAP.length, 5);
  assert.ok(RFM_MAP.every((row) => row.length === 5));
  assert.deepEqual([...new Set(RFM_MAP.flat())].sort(), [...RFM_SEGMENTS].sort());
});

test('RFM terciles: ties share the average rank and the segments follow the map (hand-checked)', () => {
  // recency 10 15 18 18 168 234 277, frequency 4 2 2 1 3 2 1, monetary 105 45 32 20 30 40 10 (the fixture of the CRM)
  const inputs = [
    { id: 'A', recency: 10, frequency: 4, monetary: dec(105) },
    { id: 'G', recency: 15, frequency: 2, monetary: dec(45) },
    { id: 'B', recency: 18, frequency: 2, monetary: dec(32) },
    { id: 'I', recency: 18, frequency: 1, monetary: dec(20) },
    { id: 'K', recency: 168, frequency: 3, monetary: dec(30) },
    { id: 'C', recency: 234, frequency: 2, monetary: dec(40) },
    { id: 'L', recency: 277, frequency: 1, monetary: dec(10) },
  ];
  const result = scoreRfm(inputs);
  assert.equal(result.method, 'terciles');
  assert.equal(result.customers, 7);
  const of = (id: string): unknown => result.scores.get(id);
  assert.deepEqual(of('A'), { recency: 5, frequency: 5, monetary: 5, segment: 'champions' });
  assert.deepEqual(of('G'), { recency: 5, frequency: 3, monetary: 5, segment: 'loyal' });
  assert.deepEqual(of('B'), { recency: 3, frequency: 3, monetary: 3, segment: 'needAttention' });
  assert.deepEqual(of('I'), { recency: 3, frequency: 1, monetary: 1, segment: 'promising' });
  assert.deepEqual(of('K'), { recency: 3, frequency: 5, monetary: 3, segment: 'loyal' });
  assert.deepEqual(of('C'), { recency: 1, frequency: 3, monetary: 5, segment: 'atRisk' });
  assert.deepEqual(of('L'), { recency: 1, frequency: 1, monetary: 1, segment: 'lost' });
  assert.deepEqual([result.recency.discriminating, result.frequency.discriminating, result.monetary.discriminating], [true, true, true]);
});

test('RFM quintiles from 25 customers', () => {
  const inputs = Array.from({ length: 25 }, (_, index) => ({ id: String(index), recency: index, frequency: 25 - index, monetary: dec(100 - index) }));
  const result = scoreRfm(inputs);
  assert.equal(result.method, 'quintiles');
  // customer 0 is the most recent, most frequent and biggest: 5 5 5; customer 24 is the opposite
  assert.deepEqual(result.scores.get('0'), { recency: 5, frequency: 5, monetary: 5, segment: 'champions' });
  assert.deepEqual(result.scores.get('24'), { recency: 1, frequency: 1, monetary: 1, segment: 'lost' });
  const counts = [1, 2, 3, 4, 5].map((score) => [...result.scores.values()].filter((entry) => entry.recency === score).length);
  assert.deepEqual(counts, [5, 5, 5, 5, 5]);
});

test('RFM: a dimension where one value is shared by more than 3 customers in 5 does not discriminate', () => {
  const inputs = Array.from({ length: 10 }, (_, index) => ({ id: String(index), recency: index, frequency: index < 7 ? 1 : 2, monetary: dec(index) }));
  const result = scoreRfm(inputs);
  assert.equal(result.frequency.discriminating, false);
  assert.ok([...result.scores.values()].every((entry) => entry.frequency === 3));
  assert.equal(result.recency.discriminating, true);
  // exactly 3 in 5 still discriminates
  assert.equal(scoreRfm(Array.from({ length: 10 }, (_, index) => ({ id: String(index), recency: index, frequency: index < 6 ? 1 : 2, monetary: dec(index) }))).frequency.discriminating, true);
  // a lone customer, and nobody
  assert.equal(scoreRfm([{ id: 'x', recency: 1, frequency: 1, monetary: dec(1) }]).scores.get('x')?.recency, 3);
  assert.equal(scoreRfm([]).customers, 0);
});
