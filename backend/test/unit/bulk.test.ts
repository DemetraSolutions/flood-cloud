import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { bulkEach } from '../../src/shared/bulk/bulk.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { versionOfContentTag } from '../../src/shared/http/if-match.ts';
import { trashEach, trashManyIssueOf } from '../../src/shared/trash/trash.ts';
import { deleteIssueOf } from '../../src/modules/documents/documents.write.service.ts';
import { cancelIssueOf } from '../../src/modules/warehouse/warehouse.service.ts';
import { resetIssueOf } from '../../src/modules/sales/sales.invoicing.service.ts';

/** The helpers of the bulk operations: the loop that keeps going after a refusal, and the table that turns the refusal of a single operation into the reason of a skipped item. */
const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });

describe('bulkEach', () => {
  it('runs each distinct id once, in order, turns a refusal into a skipped item and throws a fault', async () => {
    const [a, b, c] = [new ObjectId(), new ObjectId(), new ObjectId()];
    const seen: string[] = [];
    const answer = await bulkEach(
      [a, b, a, c],
      'done',
      async (id) => {
        seen.push(id.toHexString());
        if (id.equals(b)) {
          throw new AppError('NOT_FOUND');
        }
      },
      (error) => (error instanceof AppError ? 'refused' : null),
    );
    assert.deepEqual(seen, [a, b, c].map((id) => id.toHexString()));
    assert.deepEqual(answer.results, [
      { id: a.toHexString(), outcome: 'done' },
      { id: b.toHexString(), outcome: 'skipped', issue: 'refused' },
      { id: c.toHexString(), outcome: 'done' },
    ]);
    const boom = new Error('the database is gone');
    await assert.rejects(
      bulkEach([a], 'done', () => Promise.reject(boom), () => null),
      boom,
    );
  });
});

describe('the reasons of a skipped item', () => {
  it('reads the refusals of the single move to the trash, and leaves a fault alone', async () => {
    assert.equal(trashManyIssueOf(new AppError('NOT_FOUND')), 'notFound');
    assert.equal(trashManyIssueOf(new AppError('FORBIDDEN')), 'forbidden');
    assert.equal(trashManyIssueOf(new AppError('PRECONDITION_FAILED')), 'conflict');
    assert.equal(trashManyIssueOf(new AppError('CONFLICT')), 'alreadyTrashed');
    assert.equal(trashManyIssueOf(conflict('places', 'referenced')), null);
    assert.equal(trashManyIssueOf(new AppError('CONFLICT', { message: 'something else' })), null);
    assert.equal(trashManyIssueOf(new AppError('SERVICE_UNAVAILABLE')), null);
    assert.equal(trashManyIssueOf(new Error('boom')), null);
    const id = new ObjectId();
    assert.deepEqual((await trashEach([id, id], async () => undefined)).results, [{ id: id.toHexString(), outcome: 'trashed' }]);
  });

  it('reads the refusals of the single deletion of a document', () => {
    assert.equal(deleteIssueOf(new AppError('NOT_FOUND')), 'notFound');
    assert.equal(deleteIssueOf(new AppError('FORBIDDEN')), 'forbidden');
    assert.equal(deleteIssueOf(new AppError('PRECONDITION_FAILED')), 'conflict');
    assert.equal(deleteIssueOf(conflict('type', 'fiscal')), 'fiscal');
    assert.equal(deleteIssueOf(conflict('type', 'passive')), 'passive');
    assert.equal(deleteIssueOf(conflict('type', 'other')), null);
    assert.equal(deleteIssueOf(conflict('status', 'invoiced')), 'invoiced');
    assert.equal(deleteIssueOf(conflict('movementCreated', 'loaded')), 'loaded');
    assert.equal(deleteIssueOf(conflict('number', 'numberTaken')), null);
    assert.equal(deleteIssueOf(new AppError('CONFLICT')), null);
    assert.equal(deleteIssueOf(new AppError('SERVICE_UNAVAILABLE')), null);
    assert.equal(deleteIssueOf(new Error('boom')), null);
  });

  it('reads the refusals of the single cancellation of a movement', () => {
    assert.equal(cancelIssueOf(new AppError('NOT_FOUND')), 'notFound');
    assert.equal(cancelIssueOf(new AppError('FORBIDDEN')), 'forbidden');
    assert.equal(cancelIssueOf(new AppError('PRECONDITION_FAILED')), 'conflict');
    assert.equal(cancelIssueOf(conflict('origin', 'notManual')), 'notManual');
    assert.equal(cancelIssueOf(conflict('canceled', 'already')), 'alreadyCanceled');
    assert.equal(cancelIssueOf(conflict('reversal', 'impossible')), 'impossible');
    assert.equal(cancelIssueOf(new AppError('CONFLICT')), null);
    assert.equal(cancelIssueOf(new AppError('SERVICE_UNAVAILABLE')), null);
    assert.equal(cancelIssueOf(new Error('boom')), null);
  });

  it('reads the refusals of the single reset of a sale', () => {
    assert.equal(resetIssueOf(new AppError('NOT_FOUND')), 'notFound');
    assert.equal(resetIssueOf(new AppError('FORBIDDEN')), 'forbidden');
    assert.equal(resetIssueOf(new AppError('PRECONDITION_FAILED')), 'conflict');
    assert.equal(resetIssueOf(conflict('receiptType', 'notAllowed')), 'notAllowed');
    assert.equal(resetIssueOf(conflict('status', 'notInvoiced')), 'notInvoiced');
    assert.equal(resetIssueOf(new AppError('CONFLICT')), null);
    assert.equal(resetIssueOf(conflict('other', 'x')), null);
    assert.equal(resetIssueOf(new AppError('SERVICE_UNAVAILABLE')), null);
    assert.equal(resetIssueOf(new Error('boom')), null);
  });
});

describe('versionOfContentTag', () => {
  it('gives the version inside a weak or a strong tag', () => {
    const version = 'a'.repeat(43);
    assert.equal(versionOfContentTag(`W/"${version}"`), version);
    assert.equal(versionOfContentTag(`"${version}"`), version);
  });
});
