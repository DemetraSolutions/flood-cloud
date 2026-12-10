import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { createUsersRepository } from '../../src/modules/users/users.repository.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { LIST_MAX_TIME_MS } from '../../src/shared/http/list.ts';

const expired = () => new MongoServerError({ message: 'operation exceeded time limit', code: 50 });

/** A users repository over a collection whose two reads of the login are scripted. */
function repositoryWith(reads: { findOne: (filter: Document, options: Document) => Promise<Document | null>; find: (filter: Document, options: Document) => Promise<Document[]> }) {
  const collection = { findOne: reads.findOne, find: (filter: Document, options: Document) => ({ toArray: () => reads.find(filter, options) }) };
  return createUsersRepository({ common: () => ({ collection: () => collection }) } as never as Databases);
}

const unavailable = (error: unknown): boolean => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE';

describe('the time limit of the search of the user of a login', () => {
  it('bounds both reads, the exact one and the case-insensitive one', async () => {
    const seen: Array<number | undefined> = [];
    const repository = repositoryWith({
      findOne: (_filter, options) => (seen.push(options['maxTimeMS'] as number | undefined), Promise.resolve(null)),
      find: (_filter, options) => (seen.push(options['maxTimeMS'] as number | undefined), Promise.resolve([])),
    });
    assert.equal(await repository.findByUsernameForLogin('Ada'), null);
    assert.deepEqual(seen, [LIST_MAX_TIME_MS, LIST_MAX_TIME_MS]);
  });

  it('answers 503 when either read runs out of time: the answer is unknown, never "no such user"', async () => {
    const first = repositoryWith({ findOne: () => Promise.reject(expired()), find: () => Promise.resolve([]) });
    await assert.rejects(first.findByUsernameForLogin('ada'), unavailable);
    const second = repositoryWith({ findOne: () => Promise.resolve(null), find: () => Promise.reject(expired()) });
    await assert.rejects(second.findByUsernameForLogin('ada'), unavailable);
  });

  it('lets any other failure of the database propagate unchanged', async () => {
    const down = new Error('database down');
    const repository = repositoryWith({ findOne: () => Promise.reject(down), find: () => Promise.resolve([]) });
    await assert.rejects(repository.findByUsernameForLogin('ada'), (error: unknown) => error === down);
  });
});
