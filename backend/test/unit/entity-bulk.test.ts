import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { DELETE_MANY_BODY_LIMIT, MAX_DELETE_MANY, deleteIssueOf, deleteManyBody, removeEach } from '../../src/modules/product-catalog/entity.bulk.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { validate } from '../../src/shared/validation/schema.ts';

describe('entity bulk deletion', () => {
  it('turns the refusals of the single deletion into the reason of a skipped entry, and leaves a fault alone', () => {
    assert.equal(deleteIssueOf(new AppError('NOT_FOUND')), 'notFound');
    assert.equal(deleteIssueOf(new AppError('FORBIDDEN')), 'forbidden');
    assert.equal(deleteIssueOf(new AppError('CONFLICT')), 'conflict');
    assert.equal(deleteIssueOf(new AppError('CONFLICT', { details: [{ field: 'products.1', issue: 'referenced' }] })), 'referenced');
    assert.equal(deleteIssueOf(new AppError('CONFLICT', { details: [{ field: 'x', issue: 'unknown' }] })), null);
    assert.equal(deleteIssueOf(new AppError('INTERNAL_ERROR')), null);
    assert.equal(deleteIssueOf(new Error('boom')), null);
  });

  it('deletes each distinct id once, in order, and goes on after a refusal', async () => {
    const [a, b, c] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const seen: string[] = [];
    const answer = await removeEach([a, b, a, c], async (id) => {
      seen.push(id.toHexString());
      if (id.equals(b)) {
        throw new AppError('CONFLICT');
      }
    });
    assert.deepEqual(seen, [a, b, c].map((id) => id.toHexString()));
    assert.deepEqual(answer.results, [
      { id: a.toHexString(), outcome: 'deleted' },
      { id: b.toHexString(), outcome: 'skipped', issue: 'conflict' },
      { id: c.toHexString(), outcome: 'deleted' },
    ]);
    const boom = new Error('the database is gone');
    await assert.rejects(removeEach([a], () => Promise.reject(boom)), boom);
  });

  it('accepts 1 to 20 ids and nothing else', () => {
    const ids = (count: number) => Array.from({ length: count }, () => new ObjectId().toHexString());
    assert.equal(MAX_DELETE_MANY, 20);
    assert.equal(DELETE_MANY_BODY_LIMIT, '2kb');
    assert.equal(validate(deleteManyBody, { ids: ids(20) }, '').ids.length, 20);
    for (const body of [{ ids: [] }, { ids: ids(21) }, {}, { ids: ids(1), other: 1 }, { ids: ['nope'] }]) {
      assert.throws(() => validate(deleteManyBody, body, ''), AppError, JSON.stringify(body));
    }
  });
});
