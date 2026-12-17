import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createStoreEventsRepository } from '../../src/modules/store-events/store-events.repository.ts';
import type { StoreChannelChange } from '../../src/modules/store-events/store-events.repository.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';

/** The channels of the stores in the common database (step OP2): connection, generation and the change stream, over a real MongoDB. */
let ctx: TestDatabases;
const GROUP = new ObjectId();
const connection = (id: string) => ({ id, instanceId: 'pod-1', openedAt: new Date() });
const channels = () => ctx.databases.common().collection('storeChannels');
const repository = () => createStoreEventsRepository(ctx.databases);

before(async () => {
  ctx = await openTestDatabases();
});
after(async () => {
  await ctx.cleanup();
});
beforeEach(async () => {
  await channels().deleteMany({});
});

describe('the connection of a store stream', () => {
  it('opens a channel that is not there with the generation 1, and raises the generation at every opening, writing the group only once', async () => {
    const place = new ObjectId();
    assert.equal(await repository().openChannel(GROUP, place, connection('a')), 1);
    assert.equal(await repository().openChannel(new ObjectId(), place, connection('b')), 2);
    const channel = (await channels().findOne({ _id: place }))!;
    assert.deepEqual([channel['generation'], channel['groupId'], channel['connection'].id], [2, GROUP, 'b']);
  });

  it('releases only the connection that is its own, and never lowers the generation', async () => {
    const place = new ObjectId();
    await repository().openChannel(GROUP, place, connection('a'));
    await repository().releaseChannel(place, 'other');
    assert.equal((await channels().findOne({ _id: place }))!['connection'].id, 'a');
    await repository().releaseChannel(place, 'a');
    const channel = (await channels().findOne({ _id: place }))!;
    assert.deepEqual([channel['connection'], channel['generation']], [null, 1]);
  });

  it('invalidates a channel that is there, raising the generation and clearing the connection, and creates nothing for a place that has no channel', async () => {
    const place = new ObjectId();
    await repository().openChannel(GROUP, place, connection('a'));
    await repository().invalidateChannel(place);
    const channel = (await channels().findOne({ _id: place }))!;
    assert.deepEqual([channel['connection'], channel['generation']], [null, 2]);
    const nobody = new ObjectId();
    await repository().invalidateChannel(nobody);
    assert.equal(await channels().countDocuments({ _id: nobody }), 0);
  });

  it('reads the capabilities a server declared, ignoring what is not a list of texts, and forgets them when the key ends', async () => {
    const [declared, junk, bare] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await channels().insertMany([{ _id: declared, groupId: GROUP, capabilities: ['tablePayments', 5, null, 'other'] }, { _id: junk, groupId: GROUP, capabilities: 'tablePayments' }, { _id: bare, groupId: GROUP }]);
    const read = async () => Object.fromEntries((await repository().presences([declared, junk, bare])).map((presence) => [presence.placeId.toHexString(), presence.capabilities]));
    assert.deepEqual(await read(), { [declared.toHexString()]: ['tablePayments', 'other'], [junk.toHexString()]: [], [bare.toHexString()]: [] });
    await repository().invalidateChannel(declared);
    assert.deepEqual((await read())[declared.toHexString()], []);
  });

  it('reads the signal and the generation of the channels that exist, with 0 for what is not written yet', async () => {
    const [full, bare, missing] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await channels().insertMany([{ _id: full, groupId: GROUP, lastSeq: 7, generation: 3 }, { _id: bare, groupId: GROUP }]);
    const states = await repository().channelStates([full, bare, missing]);
    assert.deepEqual(states.sort((a, b) => a.placeId.toHexString().localeCompare(b.placeId.toHexString())), [{ placeId: full, lastSeq: 7, generation: 3 }, { placeId: bare, lastSeq: 0, generation: 0 }].sort((a, b) => a.placeId.toHexString().localeCompare(b.placeId.toHexString())));
  });
});

describe('the change stream of the channels', () => {
  it('delivers what moves the signal or the generation, in the order it happened, and nothing of what does not', async () => {
    const watcher = repository().watchChannels();
    try {
      assert.equal(await watcher.tryNext(), null, 'the cursor is established and there is nothing yet');
      const [first, second] = [new ObjectId(), new ObjectId()];
      await repository().announce(GROUP, first, 4);
      await repository().openChannel(GROUP, first, connection('a'));
      await channels().updateOne({ _id: first }, { $set: { ackedSeq: 4, seenAt: new Date() } });
      await repository().releaseChannel(first, 'a');
      await repository().announce(GROUP, first, 2);
      await repository().announce(GROUP, first, 9);
      await channels().replaceOne({ _id: second }, { groupId: GROUP, lastSeq: 1, generation: 5, secret: 'never delivered' }, { upsert: true });
      await channels().replaceOne({ _id: second }, { groupId: GROUP, lastSeq: 2, generation: 6, secret: 'never delivered' });
      const changes: StoreChannelChange[] = [];
      while (changes.length < 5) {
        changes.push(await Promise.race([watcher.next(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no change in time')), 5000).unref())]));
      }
      assert.deepEqual(changes, [
        { placeId: first, lastSeq: 4, generation: undefined },
        { placeId: first, lastSeq: undefined, generation: 1 },
        { placeId: first, lastSeq: 9, generation: undefined },
        { placeId: second, lastSeq: 1, generation: 5 },
        { placeId: second, lastSeq: 2, generation: 6 },
      ]);
      assert.equal(await watcher.tryNext(), null);
    } finally {
      await watcher.close();
    }
  });

  it('gives the first change that was already there when the cursor is established', async () => {
    const place = new ObjectId();
    const watcher = repository().watchChannels();
    try {
      assert.equal(await watcher.tryNext(), null);
      await repository().announce(GROUP, place, 3);
      let change: StoreChannelChange | null = null;
      for (let n = 0; n < 100 && change === null; n += 1) {
        change = await watcher.tryNext();
      }
      assert.deepEqual(change, { placeId: place, lastSeq: 3, generation: undefined });
    } finally {
      await watcher.close();
    }
  });
});
