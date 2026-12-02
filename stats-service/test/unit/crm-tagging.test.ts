import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ErrorDetail } from '../../src/http/errors.ts';
import { HttpError } from '../../src/http/errors.ts';
import { parseEligibility, parsePreviewTag, parseSegment, parseSegmentPreview, parseTagFilter, parseTagPreview, parseTagging, placeSetKey } from '../../src/crm/tagging.ts';

const hex = (n: number): string => n.toString(16).padStart(24, '0');
const rule = { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 1, window: 'window' }] }] };
const automatic = (n: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: hex(n), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule, usesContactData: false, ...extra });
const manual = (n: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: hex(n), revision: 0, kind: 'manual', placeIds: [], usesContactData: false, ...extra });
const productRule = (n: number): Record<string, unknown> => ({ match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(n) }] }] });

const tagging = (raw: unknown): { value: unknown; issues: ErrorDetail[] } => {
  const issues: ErrorDetail[] = [];
  return { value: parseTagging(raw, 't', issues), issues };
};
const fields = (issues: ErrorDetail[]): string[] => issues.map((issue) => `${issue.field}:${issue.issue}`);
const refused = (run: () => unknown): ErrorDetail[] => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 422);
    return error.details as ErrorDetail[];
  }
  throw new Error('not refused');
};

test('placeSetKey is the same for the same set and empty for the whole group', () => {
  assert.equal(placeSetKey([]), '');
  assert.equal(placeSetKey(['a', 'b']), 'a,b');
});

test('parseTagging accepts manual and automatic tags and derives what they use', () => {
  const { value, issues } = tagging({ tags: [manual(1, { usesContactData: true }), automatic(2, { placeIds: [hex(9), hex(8)], mode: 'earned' }), automatic(3, { filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'hasEmail', operator: 'is', value: true }] }] } })] });
  assert.deepEqual(issues, []);
  const tags = (value as { tags: Array<{ id: string; mode: string | null; placeIds: string[]; tainted: boolean; filter: unknown; traits: unknown }> }).tags;
  assert.equal(tags.length, 3);
  assert.deepEqual([tags[0]?.mode, tags[0]?.filter, tags[0]?.traits, tags[0]?.tainted], [null, null, null, true]);
  assert.deepEqual(tags[1]?.placeIds, [hex(8), hex(9)]);
  assert.equal(tags[1]?.tainted, false);
  assert.equal(tags[2]?.tainted, true);
});

test('parseTagging refuses every malformed shape with a path and a code', () => {
  assert.deepEqual(fields(tagging('x').issues), ['t:type']);
  assert.deepEqual(fields(tagging({}).issues), ['t.tags:required']);
  assert.deepEqual(fields(tagging({ tags: 'x' }).issues), ['t.tags:type']);
  assert.deepEqual(fields(tagging({ tags: Array.from({ length: 201 }, () => 1) }).issues), ['t.tags:size']);
  assert.deepEqual(fields(tagging({ tags: [], extra: 1 }).issues), ['t.extra:unknown']);
  assert.deepEqual(fields(tagging({ tags: ['x'] }).issues), ['t.tags.0:type']);
  assert.deepEqual(fields(tagging({ tags: [manual(1), manual(1)] }).issues), ['t.tags.1.id:duplicate']);
  // ids and revisions
  assert.deepEqual(fields(tagging({ tags: [manual(1, { id: undefined })] }).issues), ['t.tags.0.id:required']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { id: 'X' })] }).issues), ['t.tags.0.id:format']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { revision: undefined })] }).issues), ['t.tags.0.revision:required']);
  for (const revision of [-1, 1.5, 2_000_000_000, '1']) {
    assert.deepEqual(fields(tagging({ tags: [manual(1, { revision })] }).issues), ['t.tags.0.revision:range']);
  }
  // kind
  assert.deepEqual(fields(tagging({ tags: [manual(1, { kind: undefined })] }).issues), ['t.tags.0.kind:required']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { kind: 'other' })] }).issues), ['t.tags.0.kind:unknown']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { usesContactData: undefined })] }).issues), ['t.tags.0.usesContactData:required']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { usesContactData: 1 })] }).issues), ['t.tags.0.usesContactData:type']);
  // manual: no mode, no filter, no places
  assert.deepEqual(fields(tagging({ tags: [manual(1, { mode: 'dynamic', filter: rule })] }).issues), ['t.tags.0.mode:unknown', 't.tags.0.filter:unknown']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { placeIds: [hex(1)] })] }).issues), ['t.tags.0.placeIds:unknown']);
  assert.deepEqual(fields(tagging({ tags: [manual(1, { placeIds: undefined })] }).issues), ['t.tags.0.placeIds:required']);
  // automatic
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { mode: undefined })] }).issues), ['t.tags.0.mode:required']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { mode: 'x' })] }).issues), ['t.tags.0.mode:unknown']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { placeIds: undefined })] }).issues), ['t.tags.0.placeIds:required']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { placeIds: 'x' })] }).issues), ['t.tags.0.placeIds:type']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { placeIds: Array.from({ length: 1001 }, (_, i) => hex(i)) })] }).issues), ['t.tags.0.placeIds:size']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { placeIds: [hex(1), 'x', hex(1)] })] }).issues), ['t.tags.0.placeIds.1:format', 't.tags.0.placeIds.2:duplicate']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { filter: undefined })] }).issues), ['t.tags.0.filter:type']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'margin', operator: 'gte', value: 1, window: 'window' }] }] } })] }).issues), ['t.tags.0.filter.groups.0.conditions.0.measure:forbidden']);
  assert.deepEqual(fields(tagging({ tags: [automatic(1, { unknownKey: 1 })] }).issues), ['t.tags.0.unknownKey:unknown']);
});

test('parseTagging applies the caps: automatic tags, place sets and products', () => {
  const many = Array.from({ length: 51 }, (_, i) => automatic(i + 1));
  assert.deepEqual(fields(tagging({ tags: many }).issues), ['t.tags:tooManyAutomatic']);
  assert.equal(tagging({ tags: many.slice(0, 50) }).issues.length, 0);
  const scopes = Array.from({ length: 5 }, (_, i) => automatic(i + 1, { placeIds: [hex(100 + i)] }));
  assert.deepEqual(fields(tagging({ tags: scopes }).issues), ['t.tags:tooManyScopes']);
  assert.equal(tagging({ tags: scopes.slice(0, 4) }).issues.length, 0);
  // the same set in another order is the same set
  assert.equal(tagging({ tags: [automatic(1, { placeIds: [hex(5), hex(6)] }), automatic(2, { placeIds: [hex(6), hex(5)] }), automatic(3), automatic(4, { placeIds: [hex(7)] }), automatic(5, { placeIds: [hex(8)] })] }).issues.length, 0);
  const products = Array.from({ length: 11 }, (_, i) => automatic(i + 1, { filter: productRule(500 + i) }));
  assert.deepEqual(fields(tagging({ tags: products }).issues), ['t.tags:tooManyProducts']);
  assert.equal(tagging({ tags: products.slice(0, 10) }).issues.length, 0);
});

test('parsePreviewTag needs no id and no revision, never uses them, and takes automatic tags only', () => {
  const run = (raw: unknown): { value: ReturnType<typeof parsePreviewTag>; issues: ErrorDetail[] } => {
    const issues: ErrorDetail[] = [];
    return { value: parsePreviewTag(raw, 'tag', issues), issues };
  };
  const bare = { kind: 'automatic', mode: 'earned', placeIds: [], filter: rule, usesContactData: false };
  const { value, issues } = run(bare);
  assert.deepEqual(issues, []);
  assert.equal(value?.id, '0'.repeat(24));
  assert.equal(value?.revision, 0);
  // an id and a revision that are sent are checked but never used
  const given = run({ ...bare, id: hex(7), revision: 4 });
  assert.equal(given.value?.id, '0'.repeat(24));
  assert.equal(given.value?.revision, 0);
  assert.deepEqual(fields(run({ ...bare, id: 'bad' }).issues), ['tag.id:format']);
  assert.deepEqual(fields(run({ ...bare, revision: -1 }).issues), ['tag.revision:range']);
  assert.deepEqual(fields(run({ ...bare, kind: 'manual', mode: undefined, filter: undefined }).issues), ['tag.kind:unknown']);
  assert.deepEqual(fields(run('x').issues), ['tag:type']);
  const cites = { match: 'all', groups: [{ match: 'all', conditions: Array.from({ length: 11 }, (_, i) => ({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(i + 1) })) }] };
  assert.deepEqual(fields(run({ ...bare, filter: cites }).issues), ['tag.filter:tooManyProducts']);
});

test('parseSegment validates the filter as a segment and merges the flags with what the filter uses', () => {
  const run = (raw: unknown): { value: ReturnType<typeof parseSegment>; issues: ErrorDetail[] } => {
    const issues: ErrorDetail[] = [];
    return { value: parseSegment(raw, 's', issues), issues };
  };
  const margin = { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'margin', operator: 'gte', value: 1, window: 'window' }] }] };
  const ok = run({ filter: margin, usesContactData: false, usesMargin: false });
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.value?.id, null);
  assert.equal(ok.value?.usesMargin, true);
  assert.equal(ok.value?.usesContactData, false);
  const flagged = run({ id: hex(3), filter: rule, usesContactData: true, usesMargin: true });
  assert.equal(flagged.value?.id, hex(3));
  assert.equal(flagged.value?.usesContactData, true);
  assert.equal(flagged.value?.usesMargin, true);
  assert.deepEqual(fields(run('x').issues), ['s:type']);
  assert.deepEqual(fields(run({ id: 'bad', filter: rule, usesContactData: false, usesMargin: false }).issues), ['s.id:format']);
  assert.deepEqual(fields(run({ id: 5, filter: rule, usesContactData: false, usesMargin: false }).issues), ['s.id:format']);
  assert.deepEqual(fields(run({ filter: rule, extra: 1, usesContactData: false, usesMargin: false }).issues), ['s.extra:unknown']);
  assert.deepEqual(fields(run({ filter: rule }).issues), ['s.usesContactData:required', 's.usesMargin:required']);
  assert.deepEqual(fields(run({ filter: rule, usesContactData: 'x', usesMargin: 1 }).issues), ['s.usesContactData:type', 's.usesMargin:type']);
  assert.deepEqual(fields(run({ usesContactData: false, usesMargin: false }).issues), ['s.filter:type']);
  const cites = { match: 'all', groups: [{ match: 'all', conditions: Array.from({ length: 11 }, (_, i) => ({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(i + 1) })) }] };
  assert.deepEqual(fields(run({ filter: cites, usesContactData: false, usesMargin: false }).issues), ['s.filter:tooManyProducts']);
});

test('parseTagFilter takes all or any of 1 to 20 distinct tag ids', () => {
  const run = (raw: unknown): { value: ReturnType<typeof parseTagFilter>; issues: ErrorDetail[] } => {
    const issues: ErrorDetail[] = [];
    return { value: parseTagFilter(raw, 'f', issues), issues };
  };
  assert.deepEqual(run({ match: 'any', ids: [hex(1), hex(2)] }).value, { match: 'any', ids: [hex(1), hex(2)] });
  assert.deepEqual(fields(run('x').issues), ['f:type']);
  assert.deepEqual(fields(run({ ids: [hex(1)] }).issues), ['f.match:required']);
  assert.deepEqual(fields(run({ match: 'x', ids: [hex(1)], extra: 1 }).issues), ['f.extra:unknown', 'f.match:unknown']);
  assert.deepEqual(fields(run({ match: 'all' }).issues), ['f.ids:required']);
  assert.deepEqual(fields(run({ match: 'all', ids: 'x' }).issues), ['f.ids:type']);
  assert.deepEqual(fields(run({ match: 'all', ids: [] }).issues), ['f.ids:size']);
  assert.deepEqual(fields(run({ match: 'all', ids: Array.from({ length: 21 }, (_, i) => hex(i)) }).issues), ['f.ids:size']);
  assert.deepEqual(fields(run({ match: 'all', ids: [hex(1), 'x', hex(1)] }).issues), ['f.ids.1:format', 'f.ids.2:duplicate']);
});

test('parseEligibility takes 1 to 500 distinct ids and refuses the rest with a path and a code', () => {
  assert.deepEqual(parseEligibility({ customerIds: [hex(1), hex(2)] }), { customerIds: [hex(1), hex(2)] });
  assert.deepEqual(refused(() => parseEligibility({})).map((i) => i.issue), ['required']);
  assert.deepEqual(refused(() => parseEligibility({ customerIds: 'x' })).map((i) => i.issue), ['type']);
  assert.deepEqual(refused(() => parseEligibility({ customerIds: [] })).map((i) => i.issue), ['size']);
  assert.deepEqual(refused(() => parseEligibility({ customerIds: Array.from({ length: 501 }, (_, i) => hex(i)) })).map((i) => i.issue), ['size']);
  assert.deepEqual(refused(() => parseEligibility({ customerIds: [hex(1), 5, hex(1)], more: 1 })).map((i) => `${i.field}:${i.issue}`), ['more:unknown', 'customerIds.1:format', 'customerIds.2:duplicate']);
});

test('the preview parsers return the validated request or refuse with 422', () => {
  const tag = { kind: 'automatic', mode: 'dynamic', placeIds: [], filter: rule, usesContactData: false };
  assert.equal(parseTagPreview({ tag }).tag.mode, 'dynamic');
  assert.deepEqual(refused(() => parseTagPreview({ tag, extra: 1 })).map((i) => i.field), ['extra']);
  assert.deepEqual(refused(() => parseTagPreview({})).map((i) => i.field), ['tag']);
  assert.deepEqual(refused(() => parseTagPreview({ tag: { ...tag, kind: 5 } })).map((i) => i.field), ['tag.kind']);
  const segment = { filter: rule, usesContactData: false, usesMargin: false };
  assert.equal(parseSegmentPreview({ segment }).tagging, undefined);
  assert.equal(parseSegmentPreview({ segment, tagging: { tags: [manual(1)] } }).tagging?.tags.length, 1);
  assert.deepEqual(refused(() => parseSegmentPreview({ segment, tagging: { tags: 'x' } })).map((i) => i.field), ['tagging.tags']);
  assert.deepEqual(refused(() => parseSegmentPreview({})).map((i) => i.field), ['segment']);
});
