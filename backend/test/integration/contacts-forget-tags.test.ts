import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { FORGET_ATTEMPTS, createContactsRepository } from '../../src/modules/contacts/contacts.repository.ts';
import { legacyContact } from '../helpers/contacts.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 8);
let ctx: TestDatabases;

before(async () => {
  ctx = await openTestDatabases();
});
after(async () => {
  await ctx.cleanup();
});

const bound = (target: object, key: string | symbol): unknown => {
  const value = Reflect.get(target, key);
  return typeof value === 'function' ? value.bind(target) : value;
};

/** Databases whose `crm_customer_tags` fails its first `failures` deletions with the error given. */
function flaky(failures: number, error: unknown): { databases: Databases; attempts: () => number } {
  let attempts = 0;
  const databases = {
    ...ctx.databases,
    group: (groupId: ObjectId, clusterId: string) =>
      new Proxy(ctx.databases.group(groupId, clusterId), {
        get: (target, property) =>
          property === 'collection'
            ? (name: string) =>
                name !== 'crm_customer_tags'
                  ? target.collection(name)
                  : new Proxy(target.collection(name), {
                      get: (collection, key) =>
                        key === 'deleteMany'
                          ? (...args: unknown[]) => {
                              attempts += 1;
                              return attempts <= failures ? Promise.reject(error) : (collection.deleteMany as (...call: unknown[]) => Promise<unknown>)(...args);
                            }
                          : bound(collection, key),
                    })
            : bound(target, property),
      }) as Db,
  } as Databases;
  return { databases, attempts: () => attempts };
}

describe('the removal of the CRM tags of a contact that is deleted for good', () => {
  const principal = principalOf('SA', { groupId: G });
  const group = () => ctx.databases.group(G, 'cluster0');
  const seed = async (): Promise<{ id: ObjectId; updateDate: unknown }> => {
    const document = legacyContact();
    await group().collection('contacts').deleteMany({});
    await group().collection('crm_customer_tags').deleteMany({});
    await group().collection('contacts').insertOne({ ...document, trash: true });
    await group().collection('crm_customer_tags').insertOne({ customerId: document['_id'], tagId: document['_id'], origin: 'manual' });
    return { id: document['_id'] as ObjectId, updateDate: document['updateDate'] };
  };

  it('tries again after a failure and goes on when a later attempt works', async () => {
    const access = (await accessFor(principal, G))!;
    const { id, updateDate } = await seed();
    const errors: string[] = [];
    const { databases, attempts } = flaky(FORGET_ATTEMPTS - 1, new TypeError('transient'));
    const repository = createContactsRepository(databases, { error: (message: string) => void errors.push(message) });
    assert.equal(await repository.removeTrashed(principal, access, id, { updateDate }), true);
    assert.equal(attempts(), FORGET_ATTEMPTS);
    assert.equal(await group().collection('crm_customer_tags').countDocuments(), 0);
    assert.deepEqual(errors, []);
  });

  it('logs the failure by the name of the error once the attempts are used up, and still answers that the contact is deleted', async () => {
    const access = (await accessFor(principal, G))!;
    const { id, updateDate } = await seed();
    const logged: Array<[string, Record<string, unknown> | undefined]> = [];
    const { databases, attempts } = flaky(10, Object.assign(new TypeError('secret detail'), { code: 1 }));
    const repository = createContactsRepository(databases, { error: (message: string, fields?: Readonly<Record<string, unknown>>) => void logged.push([message, fields as Record<string, unknown>]) });
    assert.equal(await repository.removeTrashed(principal, access, id, { updateDate }), true);
    assert.equal(attempts(), FORGET_ATTEMPTS);
    assert.deepEqual(logged, [['the CRM tags of a contact could not be removed: they stay invisible', { errorName: 'TypeError', attempts: FORGET_ATTEMPTS }]]);
    assert.ok(!JSON.stringify(logged).includes('secret'));
    // A thrown value that is not an error is named by its type.
    const again = await seed();
    const plain = flaky(10, 'plain text');
    const other = createContactsRepository(plain.databases, { error: (_message: string, fields?: Readonly<Record<string, unknown>>) => void logged.push(['x', fields as Record<string, unknown>]) });
    assert.equal(await other.removeTrashed(principal, access, again.id, { updateDate: again.updateDate }), true);
    assert.equal(logged.at(-1)![1]!['errorName'], 'string');
  });

  it('lets the failure go on when the repository has no logger to report it to', async () => {
    const access = (await accessFor(principal, G))!;
    const { id, updateDate } = await seed();
    const boom = new TypeError('still down');
    const { databases, attempts } = flaky(10, boom);
    await assert.rejects(createContactsRepository(databases).removeTrashed(principal, access, id, { updateDate }), boom);
    assert.equal(attempts(), FORGET_ATTEMPTS);
  });
});
