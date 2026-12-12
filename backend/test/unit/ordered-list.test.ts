import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { SORT_KEY } from '../../src/shared/http/list.ts';
import type { ListConfig } from '../../src/shared/http/list.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { MAX_SORTED_ROWS, orderedParams, orderedQueryShape, readOrdered } from '../../src/shared/http/ordered-list.ts';
import type { OrderedRead } from '../../src/shared/http/ordered-list.ts';
import { object, validate } from '../../src/shared/validation/schema.ts';

const config: ListConfig = {
  sorts: { date: { field: 'date', kind: 'date' }, total: { field: 'total', kind: 'number' } },
  defaultSort: '-date',
  searchFields: [],
};

/** A cursor as the server writes it, for a sort, a value and an id. */
const cursorOf = (token: string, value: unknown, id = new ObjectId()): string => Buffer.from(JSON.stringify({ ver: 1, s: token, v: value, id: id.toHexString() })).toString('base64url');

describe('orderedQueryShape and orderedParams', () => {
  const schema = object(orderedQueryShape(config));

  it('accepts the sorts of the config and their descending form, and nothing else', () => {
    assert.deepEqual(validate(schema, { sort: '-total', cursor: 'abc' }, '(query)'), { sort: '-total', cursor: 'abc' });
    assert.throws(() => validate(schema, { sort: 'name' }, '(query)'));
    assert.throws(() => validate(schema, { cursor: 'a'.repeat(2201) }, '(query)'));
  });

  it('uses the default sort and the default size, and decodes a cursor of the same sort only', () => {
    assert.deepEqual(orderedParams({}, config, 20), { limit: 20, sort: '-date', q: null, cursor: null });
    assert.equal(orderedParams({ limit: 5, sort: 'total' }, config, 20).limit, 5);
    const id = new ObjectId();
    assert.deepEqual(orderedParams({ cursor: cursorOf('-date', 1000, id) }, config, 20).cursor, { value: 1000, id });
    assert.throws(() => orderedParams({ cursor: cursorOf('date', 1000), sort: 'total' }, config, 20));
  });
});

describe('readOrdered', () => {
  const reads = (log: { find: unknown[][]; aggregate: Document[][] }, found: Document[]): OrderedRead => ({
    find: async (filter, sort, limit) => (log.find.push([filter, sort, limit]), found),
    aggregate: async (pipeline) => (log.aggregate.push(pipeline), found),
  });
  const first = { _id: new ObjectId(), date: new Date('2026-05-02T00:00:00Z') };
  const second = { _id: new ObjectId(), date: new Date('2026-05-01T00:00:00Z') };

  it('reads the date in index order, one more than the page, with the keyset condition, and cuts the cursor from the last document', async () => {
    const log = { find: [] as unknown[][], aggregate: [] as Document[][] };
    const descending = await readOrdered(orderedParams({ limit: 1 }, config, 20), config, 'date', { a: 1 }, { date: 1 }, reads(log, [first, second]));
    assert.deepEqual(descending.items.map((item) => item['_id']), [first['_id']]);
    assert.deepEqual(descending.items[0]![SORT_KEY], first.date);
    assert.equal(descending.page.limit, 1);
    assert.deepEqual(orderedParams({ limit: 1, cursor: descending.page.next! }, config, 20).cursor, { value: first.date.getTime(), id: first._id });
    assert.deepEqual(log.find[0], [{ $and: [{ a: 1 }, { date: { $type: 'date' } }] }, { date: -1, _id: -1 }, 2]);
    const ascending = await readOrdered(orderedParams({ limit: 5, sort: 'date', cursor: cursorOf('date', 1000, first._id) }, config, 20), config, 'date', {}, { date: 1 }, reads(log, [second]));
    assert.equal(ascending.page.next, null);
    assert.deepEqual(log.find[1], [{ $and: [{}, { date: { $type: 'date' } }, { $or: [{ date: { $gt: new Date(1000) } }, { date: new Date(1000), _id: { $gt: first._id } }] }] }, { date: 1, _id: 1 }, 6]);
    assert.equal(log.aggregate.length, 0);
  });

  it('refuses a cursor of the indexed sort that holds no date', async () => {
    const log = { find: [] as unknown[][], aggregate: [] as Document[][] };
    await assert.rejects(readOrdered(orderedParams({ cursor: cursorOf('-date', null) }, config, 20), config, 'date', {}, { date: 1 }, reads(log, [])), (error: { details?: unknown }) => JSON.stringify(error.details) === JSON.stringify([{ field: 'cursor', issue: 'format' }]));
    assert.equal(log.find.length, 0);
  });

  it('runs one bounded aggregation for any other sort: the filter cut one past the bound, counted and sorted in the same pass, the rows projected before the sort', async () => {
    const log = { find: [] as unknown[][], aggregate: [] as Document[][] };
    const facet = (n: number | null, page: Document[]): Document[] => [{ total: n === null ? [] : [{ n }], page }];
    const page = await readOrdered(orderedParams({ sort: '-total', limit: 2 }, config, 20), config, 'date', { a: 1 }, { total: 1 }, reads(log, facet(1, [{ _id: first._id, [SORT_KEY]: 5 }])));
    assert.equal(page.items.length, 1);
    assert.equal(log.find.length, 0);
    assert.equal(log.aggregate.length, 1);
    const [match, cut, { $facet: stages }] = log.aggregate[0]! as [Document, Document, { $facet: { total: Document[]; page: Document[] } }];
    assert.deepEqual([match, cut, stages.total], [{ $match: { a: 1 } }, { $limit: MAX_SORTED_ROWS + 1 }, [{ $count: 'n' }]]);
    assert.deepEqual(stages.page.map((stage) => Object.keys(stage)[0]), ['$addFields', '$project', '$sort', '$limit']);
    assert.deepEqual(stages.page.slice(1), [{ $project: { total: 1, [SORT_KEY]: 1 } }, { $sort: { [SORT_KEY]: -1, _id: -1 } }, { $limit: 3 }]);
    // With a cursor, its condition comes right after the key; an empty set has no count.
    const next = await readOrdered(orderedParams({ sort: '-total', cursor: cursorOf('-total', 5, first._id) }, config, 20), config, 'date', {}, { total: 1 }, reads(log, facet(null, [])), 10);
    assert.deepEqual(next, { items: [], page: { limit: 20, next: null } });
    assert.deepEqual(((log.aggregate[1]![2] as { $facet: { page: Document[] } }).$facet.page).map((stage) => Object.keys(stage)[0]), ['$addFields', '$match', '$project', '$sort', '$limit']);
    assert.deepEqual(log.aggregate[1]![1], { $limit: 11 });
  });

  it('refuses another sort on a set larger than its bound, rather than sorting a part of it', async () => {
    const log = { find: [] as unknown[][], aggregate: [] as Document[][] };
    const facet = (n: number): Document[] => [{ total: [{ n }], page: [{ _id: first._id, [SORT_KEY]: 5 }] }];
    const params = orderedParams({ sort: 'total' }, config, 20);
    assert.equal((await readOrdered(params, config, 'date', {}, { total: 1 }, reads(log, facet(3)), 3)).items.length, 1);
    await assert.rejects(
      readOrdered(params, config, 'date', {}, { total: 1 }, reads(log, facet(4)), 3),
      (error: unknown) => error instanceof AppError && error.status === 422 && JSON.stringify(error.details) === JSON.stringify([{ field: 'sort', issue: 'tooMany' }]) && /more than 3 items/.test(error.message),
    );
  });
});
