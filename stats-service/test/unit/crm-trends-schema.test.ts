import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/http/errors.ts';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { MAX_TREND_SEGMENTS, MAX_TREND_TAGS, TRENDS_MONTHS, TRENDS_SECTIONS, parseTrends } from '../../src/crm/trends-schema.ts';

const hex = (n: number): string => n.toString(16).padStart(24, '0');
const rule = { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 1, window: 'window' }] }] };
const tag = (n: number): Record<string, unknown> => ({ id: hex(n), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule, usesContactData: false });
const segment = (n: number | null): Record<string, unknown> => ({ ...(n === null ? {} : { id: hex(n) }), filter: rule, usesContactData: false, usesMargin: false });
const base = { to: '2026-11', months: 3 };

/** The issues of a refused body, as `field:issue`. */
function refused(body: Record<string, unknown>): string[] {
  try {
    parseTrends(body);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return (error.details as ErrorDetail[]).map((issue) => `${issue.field}:${issue.issue}`);
  }
  throw new Error('not refused');
}

test('the sections and the lengths of period are fixed', () => {
  assert.deepEqual([...TRENDS_SECTIONS], ['overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments']);
  assert.deepEqual([...TRENDS_MONTHS], [1, 3, 6, 12]);
  assert.equal(MAX_TREND_TAGS, 20);
  assert.equal(MAX_TREND_SEGMENTS, 10);
});

test('the sections without tags: the section, the month and the length, and one place or one company', () => {
  assert.deepEqual(parseTrends({ section: 'overview', ...base }), { section: 'overview', to: '2026-11', months: 3 });
  for (const section of ['cohorts', 'rfm', 'birthdays']) {
    for (const months of TRENDS_MONTHS) {
      assert.equal(parseTrends({ section, to: '2026-01', months }).months, months);
    }
  }
  assert.equal(parseTrends({ section: 'rfm', ...base, placeId: hex(7) }).placeId, hex(7));
  assert.equal(parseTrends({ section: 'rfm', ...base, companyId: hex(8) }).companyId, hex(8));
});

test('every key that is not listed is refused, whatever the section: no free period, no list of places, no filter, no customer', () => {
  for (const key of ['from', 'period', 'places', 'customerId', 'customers', 'filters', 'search', 'cursor', 'limit', 'format', 'days', 'segment', 'ids', '$where', 'userId']) {
    assert.deepEqual(refused({ section: 'overview', ...base, [key]: 1 }), [`${key}:unknown`], key);
  }
  // tagging and segments belong to their own sections only
  assert.deepEqual(refused({ section: 'overview', ...base, tagging: { tags: [] } }), ['tagging:unknown']);
  assert.deepEqual(refused({ section: 'rfm', ...base, segments: [] }), ['segments:unknown']);
  assert.deepEqual(refused({ section: 'tags', ...base, tagging: { tags: [tag(1)] }, segments: [] }), ['segments:unknown']);
  // a key of 100 characters is cut in the answer
  assert.deepEqual(refused({ section: 'overview', ...base, ['k'.repeat(100)]: 1 }), [`${'k'.repeat(64)}:unknown`]);
});

test('the section, the month and the length', () => {
  assert.deepEqual(refused({ ...base }), ['section:required']);
  assert.deepEqual(refused({ section: 'loyalty', ...base }), ['section:unknown']);
  assert.deepEqual(refused({ section: 5, ...base }), ['section:unknown']);
  assert.deepEqual(refused({ section: 'rfm' }), ['to:required', 'months:required']);
  for (const to of ['2026-13', '2026-00', '2026-1', '26-11', '2026-11-01', 5, null, '']) {
    assert.deepEqual(refused({ section: 'rfm', to, months: 3 }), ['to:format'], String(to));
  }
  for (const months of [0, 2, 4, 5, 7, 13, 24, 36, '3', 3.5, null, -1]) {
    assert.deepEqual(refused({ section: 'rfm', to: '2026-11', months }), ['months:range'], String(months));
  }
});

test('the perimeter is one place or one company, never both and never a list', () => {
  assert.deepEqual(refused({ section: 'rfm', ...base, placeId: 'X' }), ['placeId:format']);
  assert.deepEqual(refused({ section: 'rfm', ...base, placeId: [hex(1)] }), ['placeId:format']);
  assert.deepEqual(refused({ section: 'rfm', ...base, companyId: 'AB'.repeat(12) }), ['companyId:format']);
  assert.deepEqual(refused({ section: 'rfm', ...base, placeId: hex(1), companyId: hex(2) }), ['companyId:conflict']);
});

test('tags: 1 to 20 definitions, each checked like a read checks them', () => {
  const ok = parseTrends({ section: 'tags', ...base, tagging: { tags: [tag(1), tag(2)] } });
  assert.deepEqual(ok.tagging?.tags.map((one) => one.id), [hex(1), hex(2)]);
  assert.equal(ok.segments, undefined);
  assert.equal(parseTrends({ section: 'tags', ...base, tagging: { tags: Array.from({ length: 20 }, (_, at) => tag(at + 1)) } }).tagging?.tags.length, 20);
  assert.deepEqual(refused({ section: 'tags', ...base, tagging: { tags: [] } }), ['tagging.tags:size']);
  assert.deepEqual(refused({ section: 'tags', ...base, tagging: { tags: Array.from({ length: 21 }, (_, at) => tag(at + 1)) } }), ['tagging.tags:size']);
  assert.deepEqual(refused({ section: 'tags', ...base }), ['tagging:type']);
  assert.deepEqual(refused({ section: 'tags', ...base, tagging: { tags: [{ ...tag(1), name: 'Mario Rossi VIP' }] } }), ['tagging.tags.0.name:unknown']);
  assert.deepEqual(refused({ section: 'tags', ...base, tagging: { tags: [{ ...tag(1), filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: '$ne', value: 1, window: 'window' }] }] } }] } }).length > 0, true);
});

test('segments: 1 to 10, each with its id, distinct; the tags they cite are optional', () => {
  const ok = parseTrends({ section: 'segments', ...base, segments: [segment(1), segment(2)], tagging: { tags: [tag(3)] } });
  assert.deepEqual(ok.segments?.map((one) => one.id), [hex(1), hex(2)]);
  assert.equal(ok.tagging?.tags.length, 1);
  const without = parseTrends({ section: 'segments', ...base, segments: [segment(1)] });
  assert.equal(without.tagging, undefined);
  assert.equal(parseTrends({ section: 'segments', ...base, segments: Array.from({ length: 10 }, (_, at) => segment(at + 1)) }).segments?.length, 10);
  assert.deepEqual(refused({ section: 'segments', ...base }), ['segments:required']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: 'x' }), ['segments:type']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: [] }), ['segments:size']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: Array.from({ length: 11 }, (_, at) => segment(at + 1)) }), ['segments:size']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: [segment(null)] }), ['segments.0.id:required']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: [segment(1), segment(1)] }), ['segments.1.id:duplicate']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: ['x'] }), ['segments.0:type']);
  assert.deepEqual(refused({ section: 'segments', ...base, segments: [segment(1)], tagging: 'x' }), ['tagging:type']);
  // the tagging of the segments is not capped at 20 tags: a segment may cite any tag
  assert.equal(parseTrends({ section: 'segments', ...base, segments: [segment(1)], tagging: { tags: Array.from({ length: 30 }, (_, at) => tag(at + 100)) } }).tagging?.tags.length, 30);
});
