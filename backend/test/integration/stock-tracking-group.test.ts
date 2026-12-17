import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createManagedGroupsRepository } from '../../src/modules/groups/groups.repository.ts';
import { createGroupsService } from '../../src/modules/groups/groups.service.ts';
import { principalOf } from '../helpers/principal.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { MAX_REPORTED_PLACES } from '../../src/modules/groups/groups.stock-tracking.ts';
import { MAX_KEY_SUMMARY_PLACES } from '../../src/modules/store-keys/store-keys.repository.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { legacyFullProduct } from '../helpers/products.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const common = () => ctx.databases.common();
const groups = () => common().collection('groups');
const gid = () => world.group(0).groupId;
const path = () => `/groups/${gid().toHexString()}`;
const psa = () => world.office.cluster.psa;
const dealer = () => world.office.cluster.dealerA;
const own = () => world.group(0).ownPlaceId;
const other = () => world.group(0).otherPlaceId;
const products = () => ctx.databases.group(gid(), 'cluster0').collection('products');
const turnOn = (actor = psa()) => call(actor, 'PATCH', path(), { features: { stockTracking: true } });
const details = (reply: ReturnType<typeof failure>) => (reply.details ?? assert.fail(JSON.stringify(reply))) as Array<{ field: string; issue: string }>;
const stored = async (): Promise<Document> => (await groups().findOne({ _id: gid() }))!;

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await common().collection('storeKeys').deleteMany({});
  await common().collection('storeActivationCodes').deleteMany({});
  await common().collection('places').deleteMany({ _id: { $nin: [own(), other()] }, groupId: gid() });
  await common().collection('places').updateMany({}, { $set: { status: true, trash: false, expirationDate: null } });
  await common().collection('companies').updateMany({}, { $set: { trash: false } });
  await groups().updateOne({ _id: gid() }, { $set: { 'settings.warehouse': true, 'settings.stockTracking': false } });
  await products().deleteMany({});
});

describe('the feature stockTracking of a group', () => {
  it('is in the catalog and off by default, shown by the detail of the group and by /me', async () => {
    await groups().updateOne({ _id: gid() }, { $unset: { 'settings.stockTracking': '' } });
    const read = await call(psa(), 'GET', path());
    assert.equal(read.body.data.features.stockTracking, false);
    assert.equal((await call(world.group(0).sa, 'GET', '/me')).body.data.groupFeatures.stockTracking, false);
  });

  it('is turned on by the PSA and by the dealer once every place that is not in the trash has an active store key', async () => {
    const refused = failure(await turnOn());
    assert.equal(refused.status, 409);
    assert.deepEqual(details(refused), [
      { field: 'features.stockTracking', issue: 'stockTrackingNeedsStoreKeys' },
      ...[own(), other()].map((id) => ({ field: `places.${id.toHexString()}`, issue: 'noStoreKey' })).sort((a, b) => (a.field < b.field ? -1 : 1)),
    ]);
    assert.equal((await stored())['settings'].stockTracking, false);
    await world.activate(own(), 0);
    assert.deepEqual(details(failure(await turnOn())), [
      { field: 'features.stockTracking', issue: 'stockTrackingNeedsStoreKeys' },
      { field: `places.${other().toHexString()}`, issue: 'noStoreKey' },
    ]);
    // A place in the trash needs no key. The indexes of the tracked products are not there until the feature is on.
    await common().collection('places').updateOne({ _id: other() }, { $set: { trash: true } });
    await products().drop().catch(() => undefined);
    assert.deepEqual((await products().indexes().catch(() => [])).map((index) => index.name).filter((name) => name?.endsWith('_partial')), []);
    const mark = world.office.activity.entries.length;
    const done = await turnOn(dealer());
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.features.stockTracking, true);
    assert.equal((await stored())['settings'].stockTracking, true);
    // Turning it on starts the creation of the indexes of the tracked products (in the background: wait for them).
    const partial = async () => (await products().indexes().catch(() => [])).map((index) => index.name).filter((name) => name?.endsWith('_partial')).sort();
    for (let attempt = 0; attempt < 50 && (await partial()).length < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepEqual(await partial(), ['lots.expiry_1_partial', 'serials.number_1_partial', 'tracking_1__id_1_partial']);
    assert.equal(world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'group.updated').length, 1);
    // Repeating the value is not a change: nothing is checked, even with the key gone.
    await common().collection('storeKeys').deleteMany({});
    assert.equal((await turnOn()).status, 200);
  });

  it('is refused for the group administrator like every feature, and turned on with no place at all', async () => {
    assert.equal(failure(await turnOn(world.group(0).sa)).status, 403);
    await common().collection('places').updateMany({ groupId: gid() }, { $set: { trash: true } });
    assert.equal((await turnOn()).status, 200);
  });

  it('needs the function warehouse, and the warehouse cannot be turned off while it is on', async () => {
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.warehouse': false } });
    const refused = failure(await turnOn());
    assert.deepEqual([refused.status, details(refused)], [409, [{ field: 'features.stockTracking', issue: 'stockTrackingNeedsWarehouse' }]]);
    assert.equal(failure(await call(psa(), 'PATCH', path(), { features: { stockTracking: true, warehouse: false } })).status, 409);
    // Both in one request: the warehouse and the tracking are turned on together (after the keys).
    await world.activate(own(), 0);
    await world.activate(other(), 0);
    assert.equal((await call(psa(), 'PATCH', path(), { features: { stockTracking: true, warehouse: true } })).status, 200);
    const off = failure(await call(psa(), 'PATCH', path(), { features: { warehouse: false } }));
    assert.deepEqual([off.status, details(off)], [409, [{ field: 'features.stockTracking', issue: 'stockTrackingNeedsWarehouse' }]]);
    assert.equal((await call(psa(), 'PATCH', path(), { features: { warehouse: false, stockTracking: false } })).status, 200);
    assert.deepEqual([(await stored())['settings'].warehouse, (await stored())['settings'].stockTracking], [false, false]);
  });

  it('is turned off only when no product, the ones in the trash included, tracks lots or serial numbers', async () => {
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.stockTracking': true } });
    await products().insertMany([legacyFullProduct({ tracking: 'serial', trash: true }), legacyFullProduct({ code: 'C-2' })]);
    const refused = failure(await call(psa(), 'PATCH', path(), { features: { stockTracking: false } }));
    assert.deepEqual([refused.status, details(refused)], [409, [{ field: 'features.stockTracking', issue: 'stockTrackingInUse' }]]);
    // Turning the warehouse off at the same time does not get round it.
    assert.equal(failure(await call(psa(), 'PATCH', path(), { features: { stockTracking: false, warehouse: false } })).status, 409);
    await products().updateMany({}, { $unset: { tracking: '' } });
    assert.equal((await call(psa(), 'PATCH', path(), { features: { stockTracking: false } })).status, 200);
    assert.equal((await stored())['settings'].stockTracking, false);
  });

  it('names at most fifty places without a key, and refuses a group with more places than one read can check', async () => {
    const copy = (await common().collection('places').findOne({ _id: own() }))!;
    const make = (count: number) => Array.from({ length: count }, () => ({ ...copy, _id: new ObjectId() }));
    await common().collection('places').insertMany(make(60));
    const many = failure(await turnOn());
    assert.equal(many.status, 409);
    assert.equal(details(many).length, 1 + MAX_REPORTED_PLACES);
    assert.equal(details(many)[0]!.issue, 'stockTrackingNeedsStoreKeys');
    await common().collection('places').deleteMany({ _id: { $nin: [own(), other()] }, groupId: gid() });
    await common().collection('places').insertMany(make(MAX_KEY_SUMMARY_PLACES));
    const tooMany = failure(await turnOn());
    assert.deepEqual([tooMany.status, details(tooMany)], [409, [{ field: 'features.stockTracking', issue: 'stockTrackingNeedsStoreKeys' }]]);
  });

  it('answers 404 to a dealer of another group', async () => {
    assert.equal(failure(await turnOn(world.office.cluster.dealerB)).status, 404);
  });
});

describe('the switch is conditional on the flags it was decided on', () => {
  it('answers 412 and writes nothing when warehouse or stockTracking changed between the check and the write, and starts the indexes only after a write that applied', async () => {
    let started = 0;
    const repository = createManagedGroupsRepository(ctx.databases);
    const service = (between: () => Promise<unknown>) =>
      createGroupsService({
        groups: repository,
        users: { findIdsOfGroup: () => Promise.resolve([]), clearLegacyTokensOfMany: () => Promise.resolve(0) },
        sessions: { revokeAllOfUsers: () => Promise.resolve(0) },
        mcpTokens: { revokeAllOfUsers: () => Promise.resolve(0) },
        stockTracking: { placesWithoutKey: async () => (await between(), { placeIds: [], tooMany: false }), hasTrackedProducts: async () => (await between(), false), ensureIndexes: () => void (started += 1) },
        activityLog: memoryActivityLog(),
        logger: memoryLogger().logger,
        transaction: (work) => work(undefined as never),
        now: Date.now,
      });
    const access = { groupId: gid(), clusterId: 'cluster0', crossGroup: true, features: {} } as never;
    const client = { requestId: 'req-12345678', ip: null, userAgent: null };
    const flags = async () => ((await stored())['settings'] as Document);
    // Turned on while another request switched the warehouse off in between.
    await assert.rejects(service(() => groups().updateOne({ _id: gid() }, { $set: { 'settings.warehouse': false } })).update(principalOf('PSA'), access, { features: { stockTracking: true, warehouse: true } }, client), { code: 'PRECONDITION_FAILED' });
    assert.deepEqual([(await flags()).stockTracking, (await flags()).warehouse], [false, false]);
    // Turned off while another request switched it off already: the flag no longer is what the check read.
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.warehouse': true, 'settings.stockTracking': true } });
    await assert.rejects(service(() => groups().updateOne({ _id: gid() }, { $set: { 'settings.stockTracking': false } })).update(principalOf('PSA'), access, { features: { stockTracking: false } }, client), { code: 'PRECONDITION_FAILED' });
    // Untouched in between: the same request goes through.
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.stockTracking': true } });
    assert.equal((await service(() => Promise.resolve()).update(principalOf('PSA'), access, { features: { stockTracking: false } }, client)).features.stockTracking, false);
    // None of the refused or applied-off requests started the indexes; the one that switches the tracking on does, after its write.
    assert.equal(started, 0);
    assert.equal((await service(() => Promise.resolve()).update(principalOf('PSA'), access, { features: { stockTracking: true } }, client)).features.stockTracking, true);
    assert.equal(started, 1);
  });
});
