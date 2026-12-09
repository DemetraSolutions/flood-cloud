import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { containsExpression, rankKey, runSearchPlan, searchPipeline, searchPlan, SEARCH_FETCH } from '../../src/shared/http/search-rank.ts';

describe('the ranking of the global search', () => {
  it('builds a rank key that is the lower case title when nothing can start with the text, and a prefix flag otherwise', () => {
    assert.deepEqual(rankKey('a.b', { $literal: 't' }, []), { $concat: ['1', { $toLower: { $literal: 't' } }] });
    const key = rankKey('a.b', { $literal: 't' }, [{ $literal: 'x' }]) as { $concat: [{ $cond: [{ $or: Array<{ $regexMatch: { regex: string } }> }, string, string] }, unknown] };
    assert.equal(key.$concat[0].$cond[0].$or[0]!.$regexMatch.regex, '^a\\.b');
  });

  it('escapes the text in the conditions and orders by the key, then the id, with a cap and a projection', () => {
    assert.deepEqual(containsExpression({ $literal: 'x' }, 'a+b'), { $expr: { $regexMatch: { input: { $literal: 'x' }, regex: { $literal: 'a\\+b' }, options: 'i' } } });
    const stages = searchPipeline({ a: 1 }, [{ $addFields: { z: 1 } }], { $literal: 'k' }, { a: 1 });
    assert.deepEqual(stages.map((stage) => Object.keys(stage)[0]), ['$match', '$addFields', '$addFields', '$sort', '$limit', '$project']);
    assert.deepEqual(stages[4], { $limit: SEARCH_FETCH });
  });

  it('plans only the queries a type needs and runs them apart', async () => {
    const spec = { visible: {}, exact: null, name: null, title: { $literal: 't' }, prefixes: [], projection: { a: 1 as const } };
    assert.deepEqual(searchPlan('x', spec), { exact: null, named: null });
    const both = searchPlan('x', { ...spec, exact: { a: 'x' }, name: { b: 'x' } });
    assert.ok(both.exact !== null && both.named !== null);
    const ran: unknown[] = [];
    const read = await runSearchPlan(both, async (pipeline) => (ran.push(pipeline), [{ _id: ran.length }]));
    assert.equal(ran.length, 2);
    assert.equal(read.exact.length + read.named.length, 2);
    assert.deepEqual(await runSearchPlan({ exact: null, named: null }, async () => assert.fail('nothing to run')), { exact: [], named: [] });
  });
});
