import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoBulkWriteError, MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { createCrmRepository } from '../../src/modules/crm/crm.repository.ts';
import { createCrmIndexGuard } from '../../src/modules/crm/crm.indexes.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 7);
let ctx: TestDatabases;

const bound = (target: object, key: string | symbol): unknown => {
  const value = Reflect.get(target, key);
  return typeof value === 'function' ? value.bind(target) : value;
};

/** Databases whose collections fail a method of the test's choosing, with the error given. */
function failing(method: string, error: unknown, only?: string): Databases {
  return {
    ...ctx.databases,
    group: (groupId: ObjectId, clusterId: string) => {
      const db = ctx.databases.group(groupId, clusterId);
      return new Proxy(db, {
        get: (target, property) =>
          property === 'collection'
            ? (name: string) =>
                new Proxy(target.collection(name), {
                  get: (collection, key) => (key === method && (only === undefined || only === name) ? () => Promise.reject(error) : bound(collection, key)),
                })
            : bound(target, property),
      }) as Db;
    },
  } as Databases;
}
const bulkError = (codes: number[], upserted: number, asArray = true) =>
  Object.assign(Object.create(MongoBulkWriteError.prototype) as MongoBulkWriteError, {
    writeErrors: asArray ? codes.map((code) => ({ code })) : { code: codes[0] },
    result: { upsertedIds: Object.fromEntries(Array.from({ length: upserted }, (_, index) => [index, new ObjectId()])) },
  });

before(async () => {
  ctx = await openTestDatabases();
});
after(async () => {
  await ctx.cleanup();
});

describe('the repository of the CRM tags over a real database', () => {
  const principal = principalOf('SA', { groupId: G });
  const tagId = new ObjectId();
  const group = () => ctx.databases.group(G, 'cluster0');

  it('treats a duplicate of the unique name as `taken`, and any other failure as a failure', async () => {
    const access = (await accessFor(principal, G))!;
    await createCrmIndexGuard(ctx.databases, { info: () => undefined, error: () => undefined } as never).ensure(principal, access);
    const repository = createCrmRepository(ctx.databases);
    const document: Document = { _id: new ObjectId(), name: 'A', nameLower: 'a', revision: 1 };
    assert.equal(await repository.insertTag(principal, access, document), 'done');
    assert.equal(await repository.insertTag(principal, access, { ...document, _id: new ObjectId() }), 'taken');
    const other: Document = { _id: new ObjectId(), name: 'B', nameLower: 'b', revision: 1 };
    await repository.insertTag(principal, access, other);
    assert.equal(await repository.updateTag(principal, access, other['_id'] as ObjectId, 1, { nameLower: 'a' }), 'taken');
    assert.equal(await repository.updateTag(principal, access, other['_id'] as ObjectId, 5, { nameLower: 'c' }), 'conflict');
    const boom = new Error('boom');
    await assert.rejects(createCrmRepository(failing('insertOne', boom)).insertTag(principal, access, document), boom);
    await assert.rejects(createCrmRepository(failing('updateOne', boom)).updateTag(principal, access, tagId, 1, {}), boom);
    const serverError = new MongoServerError({ message: 'other', code: 13 });
    await assert.rejects(createCrmRepository(failing('insertOne', serverError)).insertTag(principal, access, document), serverError);
  });

  it('writes the earned rows without failing on a duplicate that another read made first, and fails on anything else', async () => {
    const access = (await accessFor(principal, G))!;
    const repository = createCrmRepository(ctx.databases);
    const customers = [new ObjectId(), new ObjectId(), new ObjectId()];
    assert.deepEqual(await repository.insertEarned(principal, access, tagId, [], new Date()), []);
    const first = await repository.insertEarned(principal, access, tagId, customers, new Date());
    assert.equal(first.length, 3);
    assert.equal(await group().collection('crm_customer_tags').countDocuments({ _id: { $in: first } }), 3, 'the ids are the ids of the rows');
    assert.deepEqual(await repository.insertEarned(principal, access, tagId, customers, new Date()), [], 'rows that were there are not listed');
    const duplicated = createCrmRepository(failing('bulkWrite', bulkError([11000, 11000], 2)));
    assert.equal((await duplicated.insertEarned(principal, access, tagId, customers, new Date())).length, 2);
    assert.equal((await createCrmRepository(failing('bulkWrite', bulkError([11000], 1, false))).insertEarned(principal, access, tagId, customers, new Date())).length, 1);
    const mixed = bulkError([11000, 13], 1);
    await assert.rejects(createCrmRepository(failing('bulkWrite', mixed)).insertEarned(principal, access, tagId, customers, new Date()), mixed);
    const plain = new Error('boom');
    await assert.rejects(createCrmRepository(failing('bulkWrite', plain)).insertEarned(principal, access, tagId, customers, new Date()), plain);
  });

  it('removes the assignments of a tag in chunks and stops when its time is over', async () => {
    const access = (await accessFor(principal, G))!;
    const repository = createCrmRepository(ctx.databases);
    const mine = new ObjectId();
    const at = new Date('2026-12-01T10:00:00.000Z');
    await group().collection('crm_customer_tags').insertMany(Array.from({ length: 1500 }, () => ({ customerId: new ObjectId(), tagId: mine, origin: 'earned', assignedAt: at })));
    await group().collection('crm_customer_tags').insertOne({ customerId: new ObjectId(), tagId: mine, origin: 'manual', assignedAt: at });
    const later = new Date('2026-12-02T10:00:00.000Z');
    await group().collection('crm_customer_tags').insertOne({ customerId: new ObjectId(), tagId: mine, origin: 'earned', assignedAt: later });
    assert.deepEqual(await repository.deleteAssignments(principal, access, mine, 0, () => 1), { removed: 1000, more: true });
    assert.deepEqual(await repository.deleteAssignments(principal, access, mine, Date.now() + 60_000, Date.now), { removed: 502, more: false });
    assert.deepEqual(await repository.deleteAssignments(principal, access, mine, Date.now() + 60_000, Date.now), { removed: 0, more: false });
  });

  it('removes rows by their own ids, in chunks, and nothing else', async () => {
    const access = (await accessFor(principal, G))!;
    const repository = createCrmRepository(ctx.databases);
    const tag = new ObjectId();
    const inserted = await group().collection('crm_customer_tags').insertMany(Array.from({ length: 1500 }, () => ({ customerId: new ObjectId(), tagId: tag, origin: 'earned', assignedAt: new Date() })));
    const keep = await group().collection('crm_customer_tags').insertOne({ customerId: new ObjectId(), tagId: tag, origin: 'earned', assignedAt: new Date() });
    assert.equal(await repository.deleteRows(principal, access, Object.values(inserted.insertedIds)), 1500);
    assert.equal(await repository.deleteRows(principal, access, []), 0);
    assert.equal(await group().collection('crm_customer_tags').countDocuments({ _id: keep.insertedId }), 1);
    await group().collection('crm_customer_tags').deleteMany({ tagId: tag });
  });

  it('takes back the rows of a customer that is gone, deleted or opposed to profiling, and of a customer in the trash only for the tags just written', async () => {
    const access = (await accessFor(principal, G))!;
    const repository = createCrmRepository(ctx.databases);
    const [fine, optedOut, deleted, trashed, missing] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    await group().collection('contacts').insertMany([{ _id: fine }, { _id: optedOut, profilingOptOut: true }, { _id: deleted, deleted: true }, { _id: trashed, trash: true }]);
    const [written, older] = [new ObjectId(), new ObjectId()];
    const rows = [fine, optedOut, deleted, trashed, missing].flatMap((customerId) => [written, older].map((tagId) => ({ customerId, tagId, origin: 'manual', assignedAt: new Date() })));
    await group().collection('crm_customer_tags').insertMany(rows);
    assert.equal(await repository.purgeIneligible(principal, access, [fine, optedOut, deleted, trashed, missing], [written]), 2 + 2 + 2 + 1);
    const left = (await group().collection('crm_customer_tags').find({ customerId: { $in: [fine, optedOut, deleted, trashed, missing] } }).toArray()).map((row) => `${(row['customerId'] as ObjectId).equals(fine) ? 'fine' : (row['customerId'] as ObjectId).equals(trashed) ? 'trashed' : 'other'}:${(row['tagId'] as ObjectId).equals(written) ? 'written' : 'older'}`).sort();
    assert.deepEqual(left, ['fine:older', 'fine:written', 'trashed:older']);
    assert.equal(await repository.purgeIneligible(principal, access, [fine], [written]), 0);
    await group().collection('crm_customer_tags').deleteMany({});
    await group().collection('contacts').deleteMany({});
  });

  it('serializes the writes of a scope: concurrent transactions meet a write conflict and run again, so a counter read and written inside never loses an update', async () => {
    const access = (await accessFor(principal, G))!;
    const repository = createCrmRepository(ctx.databases);
    let attempts = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        repository.serialized(principal, access, 'tags', async (tx) => {
          attempts += 1;
          const seen = (await tx.listTags(principal, access)).length;
          await tx.insertTag(principal, access, { _id: new ObjectId(), name: `n${String(seen)}`, nameLower: `probe${String(seen)}`, kind: 'manual', revision: 1 });
          return seen;
        }),
      ),
    );
    const names = (await group().collection('crm_tags').find({ nameLower: /^probe/ }).toArray()).map((tag) => tag['nameLower']);
    assert.equal(new Set(names).size, 6, 'six distinct counts: no two transactions read the same state');
    assert.ok(attempts >= 6);
    assert.equal((await group().collection('crm_locks').findOne({ _id: 'tags' as never }))!['n'] as number >= 6, true);
    // What the work throws aborts the transaction and is thrown again.
    const boom = new Error('abort');
    await assert.rejects(repository.serialized(principal, access, 'segments', async (tx) => {
      await tx.insertSegment(principal, access, { _id: new ObjectId(), name: 'x', nameLower: 'probe-x', revision: 1 });
      throw boom;
    }), boom);
    assert.equal(await group().collection('crm_segments').countDocuments({ nameLower: 'probe-x' }), 0);
    await group().collection('crm_tags').deleteMany({ nameLower: /^probe/ });
  });

  describe('the manual tagging', () => {
    const customerRows = (customer: ObjectId, filter: Document = {}) => group().collection('crm_customer_tags').find({ customerId: customer, ...filter }).toArray();
    const manualTags = async (count: number): Promise<ObjectId[]> => {
      const ids = Array.from({ length: count }, () => new ObjectId());
      await group().collection('crm_tags').insertMany(ids.map((id, n) => ({ _id: id, name: `m${String(n)}`, nameLower: `manual-${id.toHexString()}`, kind: 'manual', revision: 1 })));
      return ids;
    };
    const reset = async () => {
      await group().collection('crm_customer_tags').deleteMany({});
      await group().collection('crm_tags').deleteMany({});
      await group().collection('contacts').deleteMany({});
    };

    it('counts only the rows whose tag still exists: a row left behind by a deleted tag neither takes a place of the 50 nor shows', async () => {
      await reset();
      const access = (await accessFor(principal, G))!;
      const repository = createCrmRepository(ctx.databases);
      const customer = new ObjectId();
      await group().collection('contacts').insertOne({ _id: customer });
      const live = await manualTags(49);
      const orphans = [new ObjectId(), new ObjectId(), new ObjectId()];
      await group().collection('crm_customer_tags').insertMany([...live, ...orphans].map((tagId) => ({ customerId: customer, tagId, origin: 'manual', assignedAt: new Date() })));
      const [fresh] = await manualTags(1);
      assert.deepEqual(await repository.applyManual(principal, access, { customerIds: [customer], add: [fresh!], remove: [], by: new ObjectId(), at: new Date() }), { applied: 1, skipped: 0 });
      const shown = await repository.manualTagsOf(principal, access, customer);
      assert.equal(shown.length, 50);
      assert.ok(!shown.includes(orphans[0]!.toHexString()));
      await reset();
    });

    it('undoes a whole single tagging, the removals included, when the customer would go over 50, and reports the chunks it commits', async () => {
      await reset();
      const access = (await accessFor(principal, G))!;
      const repository = createCrmRepository(ctx.databases);
      const customer = new ObjectId();
      await group().collection('contacts').insertOne({ _id: customer });
      const tags = await manualTags(53);
      const held = tags.slice(0, 50);
      await group().collection('crm_customer_tags').insertMany(held.map((tagId) => ({ customerId: customer, tagId, origin: 'manual', assignedAt: new Date() })));
      const by = new ObjectId();
      await assert.rejects(
        repository.applyManual(principal, access, { customerIds: [customer], abortOnSkip: true, add: tags.slice(50), remove: [held[0]!], by, at: new Date() }),
        (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && error.details?.[0]?.issue === 'tooMany',
      );
      assert.equal((await customerRows(customer)).length, 50, 'the removal was rolled back');
      assert.equal((await customerRows(customer, { tagId: held[0]! })).length, 1);
      // Without the abort the customer is only left out and counted.
      const seen: Array<[number, number]> = [];
      assert.deepEqual(await repository.applyManual(principal, access, { customerIds: [customer], add: tags.slice(50), remove: [], by, at: new Date(), onChunk: (outcome) => void seen.push([outcome.applied, outcome.skipped]) }), { applied: 0, skipped: 1 });
      assert.deepEqual(seen, [[0, 1]]);
      await reset();
    });

    it('keeps the cap of 50 against writers that act at the same time on the same customer', async () => {
      await reset();
      const access = (await accessFor(principal, G))!;
      const repository = createCrmRepository(ctx.databases);
      const customer = new ObjectId();
      await group().collection('contacts').insertOne({ _id: customer });
      const tags = await manualTags(54);
      await group().collection('crm_customer_tags').insertMany(tags.slice(0, 48).map((tagId) => ({ customerId: customer, tagId, origin: 'manual', assignedAt: new Date() })));
      const outcomes = await Promise.all(tags.slice(48).map((tagId) => repository.applyManual(principal, access, { customerIds: [customer], add: [tagId], remove: [], by: new ObjectId(), at: new Date() })));
      assert.equal(outcomes.reduce((total, outcome) => total + outcome.applied, 0), 2, 'two of the six fit');
      assert.equal(outcomes.reduce((total, outcome) => total + outcome.skipped, 0), 4);
      assert.equal((await customerRows(customer)).length, 50);
      await reset();
    });

    it('takes back the rows it made for a contact that opposed profiling, was deleted or trashed while it was writing', async () => {
      await reset();
      const access = (await accessFor(principal, G))!;
      const repository = createCrmRepository(ctx.databases);
      const [fine, optedOut, trashed, missing] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
      await group().collection('contacts').insertMany([{ _id: fine }, { _id: optedOut, profilingOptOut: true }, { _id: trashed, trash: true }]);
      const [added] = await manualTags(1);
      assert.deepEqual(await repository.applyManual(principal, access, { customerIds: [fine, optedOut, trashed, missing], add: [added!], remove: [], by: new ObjectId(), at: new Date() }), { applied: 4, skipped: 0 });
      assert.deepEqual((await group().collection('crm_customer_tags').find({}).toArray()).map((row) => (row['customerId'] as ObjectId).toHexString()), [fine.toHexString()]);
      // Removals alone take no lock and no look at the contacts.
      assert.deepEqual(await repository.applyManual(principal, access, { customerIds: [fine], add: [], remove: [added!], by: new ObjectId(), at: new Date() }), { applied: 1, skipped: 0 });
      assert.equal(await group().collection('crm_customer_tags').countDocuments(), 0);
      await reset();
    });
  });

  it('takes a lock document that another writer made first as made, and fails on any other failure to make one', async () => {
    const access = (await accessFor(principal, G))!;
    const customer = new ObjectId();
    const tagging = { customerIds: [customer], add: [new ObjectId()], remove: [], by: new ObjectId(), at: new Date() };
    // A duplicate is a success: the transaction goes on.
    const duplicated = createCrmRepository(failing('bulkWrite', bulkError([11000], 0), 'crm_locks'));
    assert.deepEqual(await duplicated.applyManual(principal, access, tagging), { applied: 1, skipped: 0 });
    assert.equal(await duplicated.serialized(principal, access, 'tags', async () => 'ran'), 'ran');
    const mixed = bulkError([11000, 13], 0);
    await assert.rejects(createCrmRepository(failing('bulkWrite', mixed, 'crm_locks')).applyManual(principal, access, tagging), mixed);
    await assert.rejects(createCrmRepository(failing('bulkWrite', mixed, 'crm_locks')).serialized(principal, access, 'tags', async () => 1), mixed);
    await group().collection('crm_customer_tags').deleteMany({});
    await group().collection('contacts').deleteMany({});
  });

  it('says whether the indexes are there: true when they were made, false while their creation fails', async () => {
    const access = (await accessFor(principal, G))!;
    const quiet = { info: () => undefined, error: () => undefined } as never;
    assert.equal(await createCrmIndexGuard(ctx.databases, quiet).ensure(principal, access), true);
    const broken = createCrmIndexGuard(failing('createIndex', new MongoServerError({ message: 'no', code: 13, codeName: 'Unauthorized' })), quiet);
    assert.equal(await broken.ensure(principal, access), false);
    assert.equal(await broken.ensure(principal, access), false, 'not tried again before the retry interval');
  });
});
