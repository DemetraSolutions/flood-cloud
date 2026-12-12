import assert from 'node:assert/strict';
import type { Document, ObjectId } from 'mongodb';

/** Kind of the stored value a list is sorted by, as in `ListConfig`. */
export type SortKindOf = 'string' | 'date' | 'number';

/**
 * The order a list sort must produce, computed with plain code from the stored documents: the value when it has the expected type (a string of at most 256 bytes, or a date),
 * else null; null first ascending and last descending; the id breaks ties in the same direction.
 *
 * @param documents The stored documents the list covers.
 * @param field Stored field the sort reads.
 * @param kind Expected type of the value.
 * @param descending Whether the order is descending.
 * @returns The hexadecimal ids in the expected order.
 */
export function expectedIds(documents: readonly Document[], field: string, kind: SortKindOf, descending: boolean): string[] {
  const key = (document: Document): string | number | null => {
    const raw: unknown = field.split('.').reduce<unknown>((value, part) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[part] : undefined), document);
    if (kind === 'number') {
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    }
    return kind === 'date' ? (raw instanceof Date ? raw.getTime() : null) : typeof raw === 'string' && Buffer.byteLength(raw) <= 256 ? raw : null;
  };
  const hex = (document: Document): string => (document['_id'] as ObjectId).toHexString();
  const compare = (a: Document, b: Document): number => {
    const [x, y] = [key(a), key(b)];
    const byKey = x === y ? 0 : x === null ? -1 : y === null ? 1 : x < y ? -1 : 1;
    return byKey !== 0 ? byKey : hex(a) < hex(b) ? -1 : 1;
  };
  return [...documents].sort((a, b) => (descending ? compare(b, a) : compare(a, b))).map(hex);
}

/**
 * Follows the cursors of a list to the end.
 *
 * @param page Reads one page given the cursor query (`''` or `&cursor=…`) and returns its ids and next cursor.
 * @returns Every id in the order walked and the size of each page.
 */
export async function walkIds(page: (cursorQuery: string) => Promise<{ ids: string[]; next: string | null }>): Promise<{ ids: string[]; sizes: number[] }> {
  const ids: string[] = [];
  const sizes: number[] = [];
  let next: string | null = null;
  for (let guard = 0; guard < 200; guard += 1) {
    const reply = await page(next === null ? '' : `&cursor=${next}`);
    ids.push(...reply.ids);
    sizes.push(reply.ids.length);
    next = reply.next;
    if (next === null) {
      return { ids, sizes };
    }
  }
  throw new Error('the cursors never ended');
}

/** One sort of a list under test: its public name, the stored field it reads (dotted path allowed) and the kind of value. */
export interface SortCase {
  readonly name: string;
  readonly field: string;
  readonly kind: SortKindOf;
}

/** What `assertSorts` needs to read the list under test. */
export interface SortedList {
  /** The documents the list covers (stored form, `_id` included). */
  readonly documents: readonly Document[];
  /** Reads a page of the list with an extra query string (`&sort=…&limit=…&cursor=…`). */
  readonly read: (extra: string) => Promise<{ readonly status: number; readonly ids: string[]; readonly next: string | null }>;
  readonly sorts: readonly SortCase[];
  /** The sort token of the list when none is asked (`-date`). */
  readonly defaultSort: string;
}

/**
 * Checks every sort of a list in both directions: the order against the plain-code expectation, a walk by cursors with pages of 1, 2 and 3 (nothing lost or repeated, ties included), the default order, the refusal of a cursor of another sort or direction and of a sort outside the allowlist.
 *
 * @param list The list under test.
 */
export async function assertSorts(list: SortedList): Promise<void> {
  const cases = new Map(list.sorts.map((entry) => [entry.name, entry]));
  const expectedOf = (token: string): string[] => {
    const descending = token.startsWith('-');
    const entry = cases.get(descending ? token.slice(1) : token)!;
    return expectedIds(list.documents, entry.field, entry.kind, descending);
  };
  const tokens = list.sorts.flatMap((entry) => [entry.name, `-${entry.name}`]);
  for (const token of tokens) {
    const expected = expectedOf(token);
    assert.ok(expected.length > 3, 'the fixtures must have more documents than a page');
    const whole = await list.read(`&sort=${token}&limit=100`);
    assert.equal(whole.status, 200, token);
    assert.deepEqual(whole.ids, expected, `sort ${token}`);
    for (const limit of [1, 2, 3]) {
      const walked = await walkIds((cursor) => list.read(`&sort=${token}&limit=${String(limit)}${cursor}`));
      assert.deepEqual(walked.ids, expected, `sort ${token}, pages of ${String(limit)}`);
      assert.ok(walked.sizes.every((size) => size <= limit));
    }
    const first = await list.read(`&sort=${token}&limit=1`);
    assert.notEqual(first.next, null);
    for (const other of tokens.filter((candidate) => candidate !== token)) {
      assert.equal((await list.read(`&sort=${other}&limit=1&cursor=${first.next}`)).status, 422, `a cursor of ${token} is not valid for ${other}`);
    }
    assert.equal((await list.read(`&limit=1&cursor=${first.next}`)).status, token === list.defaultSort ? 200 : 422);
  }
  assert.deepEqual((await list.read('&limit=100')).ids, expectedOf(list.defaultSort), 'the default order');
  for (const bad of ['&sort=nope', '&sort=-nope', '&sort=', `&sort=${tokens[0]}&sort=${tokens[1]}`, '&sort=--' + tokens[0]]) {
    assert.equal((await list.read(bad)).status, 422, bad);
  }
}
