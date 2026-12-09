import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { readWarehousePlaces } from '../../src/shared/security/scope/group-mirror.ts';
import { setupPlaceOf, setupRulesOf, SETUP_MAX_STORAGES } from '../../src/modules/warehouse/warehouse-setup.mapper.ts';
import { createWarehouseSetupRepository } from '../../src/modules/warehouse/warehouse-setup.repository.ts';
import { createWarehouseSetupService, SETUP_MAX_PLACES } from '../../src/modules/warehouse/warehouse-setup.service.ts';
import { createWarehouseService } from '../../src/modules/warehouse/warehouse.service.ts';
import type { WarehouseDeps } from '../../src/modules/warehouse/warehouse.service.ts';

/** The setup of the warehouse (the rules and the points of sale of the perimeter with their storages) and the name of the author of a movement, over a real MongoDB. */
let ctx: TestDatabases;
let w: WarehouseWorld;
const hex = (id: ObjectId) => id.toHexString();
const common = () => ctx.databases.common();
const setupPath = (index = 0) => `/groups/${hex(w.world.group(index).groupId)}/warehouse/setup`;
const movementsPath = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse/movements`;
const setup = (actor: ObjectId, index = 0) => w.call(actor, 'GET', setupPath(index));
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code] as const;
const g = () => w.world.group(0);
const secondPlace = fixtureId('place', 2);

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
});

describe('GET warehouse/setup', () => {
  it('gives the rules of the group and the points of sale with their company and storages, and nothing else', async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'warehouseRules.bad': { id: 'bad', type: 'X', name: 'Wrong type' }, 'warehouseRules.noid': { type: 'L', name: 'No id' }, 'warehouseRules.l3': { id: 'l3', type: 'L', quantity: 'weird', counterpart: 'else', default: true, priceType: 'secret', cashL: true } } });
    const reply = await setup(g().sa);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const { rules, places } = reply.body.data as { rules: Document[]; places: Document[] };
    assert.deepEqual(rules.find((rule) => rule['id'] === 'ls'), { id: 'ls', name: 'Load from suppliers', type: 'L', counterpart: 'suppliers', quantity: '+', default: false });
    assert.deepEqual(rules.find((rule) => rule['id'] === 'dc'), { id: 'dc', name: 'Unload to customers', type: 'D', counterpart: 'customers', quantity: '-', default: false });
    assert.deepEqual(rules.find((rule) => rule['id'] === 'l2'), { id: 'l2', name: 'Load indoor', type: 'L', counterpart: null, quantity: '+', default: false });
    assert.deepEqual(rules.find((rule) => rule['id'] === 'l3'), { id: 'l3', name: '', type: 'L', counterpart: null, quantity: '=', default: true });
    assert.equal(rules.some((rule) => rule['id'] === 'bad' || rule['name'] === 'No id'), false);
    for (const rule of rules) {
      assert.deepEqual(Object.keys(rule).sort(), ['counterpart', 'default', 'id', 'name', 'quantity', 'type']);
    }
    assert.deepEqual(places.map((place) => place['id']), [w.otherPlace, w.sisterPlace, w.place, secondPlace].map(hex), 'by name, then by id');
    const own = places.find((place) => place['id'] === hex(w.place))!;
    assert.deepEqual(Object.keys(own).sort(), ['companyId', 'companyName', 'id', 'name', 'storages']);
    assert.deepEqual([own['companyId'], own['companyName'], own['name']], [hex(w.company), 'company-001', 'place-001']);
    assert.equal(places.find((place) => place['id'] === hex(secondPlace))!['companyName'], 'company-002');
    assert.deepEqual(own['storages'], [{ id: hex(w.cashStorage), name: 'Shop', cash: true }, { id: hex(w.secondStorage), name: 'Back', cash: false }]);
  });

  it('revalidates with the tag: 304 for the same tag and 200 once something changed', async () => {
    const path = setupPath();
    const first = await w.call(g().sa, 'GET', path);
    const tag = first.headers.get('etag')!;
    assert.equal((await w.call(g().sa, 'GET', path, undefined, { 'if-none-match': tag })).status, 304);
    await common().collection('places').updateOne({ _id: w.place }, { $set: { name: 'Renamed place' } });
    const changed = await w.call(g().sa, 'GET', path, undefined, { 'if-none-match': tag });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), tag);
  });

  it('leaves out the points of sale in the trash and the ones with no company', async () => {
    const places = common().collection('places');
    await places.updateOne({ _id: w.sisterPlace }, { $set: { trash: true } });
    const noCompany = (await places.findOne({ _id: w.otherPlace }))!['companyId'];
    await places.updateOne({ _id: w.otherPlace }, { $unset: { companyId: '' } });
    try {
      const reply = await setup(g().sa);
      assert.deepEqual(reply.body.data.places.map((place: Document) => place['id']), [hex(w.place), hex(secondPlace)]);
    } finally {
      await places.updateOne({ _id: w.sisterPlace }, { $set: { trash: false } });
      await places.updateOne({ _id: w.otherPlace }, { $set: { companyId: noCompany } });
    }
  });

  it('shows each role only its perimeter: a company administrator his company, a place administrator his points of sale', async () => {
    const placesOf = async (actor: ObjectId): Promise<string[]> => ((await setup(actor)).body.data.places as Array<{ id: string }>).map((place) => place.id).sort();
    const all = [w.place, secondPlace, w.sisterPlace, w.otherPlace].map(hex).sort();
    assert.deepEqual(await placesOf(w.world.office.cluster.psa), all);
    assert.deepEqual(await placesOf(w.world.office.cluster.dealerA), all);
    assert.deepEqual(await placesOf(g().sa), all);
    assert.deepEqual(await placesOf(w.reader), all);
    assert.deepEqual(await placesOf(g().ca), [w.place, w.sisterPlace].map(hex).sort());
    assert.deepEqual(await placesOf(g().pa), [hex(w.place)]);
    assert.deepEqual(await placesOf(w.caOther), [secondPlace, w.otherPlace].map(hex).sort());
    assert.deepEqual(await placesOf(w.paOther), [hex(w.otherPlace)]);
    // A company administrator never reads the name of a company that is not his.
    const seen = (await setup(w.caOther)).body.data.places as Array<{ companyName: string }>;
    assert.deepEqual([...new Set(seen.map((place) => place.companyName))], ['company-002']);
  });

  it('follows warehouse.r, and is closed to the anonymous, to a store key, to another group and to a group without the module', async () => {
    for (const actor of [w.world.office.cluster.psa, w.world.office.cluster.dealerA, g().sa, g().ca, g().pa, w.reader]) {
      assert.equal((await setup(actor)).status, 200, String(actor));
    }
    assert.equal((await setup(w.writer)).status, 403);
    assert.equal((await w.world.office.call('GET', setupPath(), undefined)).status, 401);
    assert.equal((await w.world.office.call('GET', setupPath(), `fc_pk_${'a'.repeat(43)}`)).status, 401);
    assert.equal((await setup(w.world.office.cluster.dealerB)).status, 404);
    assert.equal((await setup(w.world.group(1).sa)).status, 404);
    assert.equal((await setup(g().sa, 1)).status, 404);
    const key = await w.world.activate(w.place);
    assert.equal((await w.world.asStore(key.key, 'GET', setupPath())).status, 403);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    for (const actor of [w.world.office.cluster.psa, g().sa]) {
      assert.deepEqual(failure(await setup(actor)), [403, 'FEATURE_DISABLED']);
    }
  });
});

describe('the pieces of the setup', () => {
  it('reads a rule and a place tolerantly and keeps the storages to the most', () => {
    assert.deepEqual(setupRulesOf([{ id: 'a', type: 'D', quantity: '-', name: 5 }]), [{ id: 'a', name: '', type: 'D', counterpart: null, quantity: '-', default: false }]);
    const companyId = new ObjectId();
    const storages = [...Array.from({ length: SETUP_MAX_STORAGES + 5 }, () => ({ id: new ObjectId(), name: 'S', cash: false })), 'junk', { name: 'no id' }, null];
    const [place] = setupPlaceOf({ _id: new ObjectId(), name: 7, companyId, storages }, new Map());
    assert.deepEqual([place!.name, place!.companyName, place!.storages.length], ['', '', SETUP_MAX_STORAGES]);
    assert.deepEqual(setupPlaceOf({ _id: new ObjectId(), name: 'x', companyId, storages: 'nope' }, new Map([[hex(companyId), 'Acme']])).map((p) => [p.companyName, p.storages]), [['Acme', []]]);
    assert.deepEqual(setupPlaceOf({ _id: new ObjectId(), name: 'x', companyId: 'nope' }, new Map()), []);
  });

  it('refuses with 422 a perimeter of too many points of sale instead of answering a partial list', async () => {
    const stored = Array.from({ length: SETUP_MAX_PLACES + 1 }, () => ({ _id: new ObjectId(), name: 'P', companyId: new ObjectId() }));
    const asked: number[] = [];
    const service = createWarehouseSetupService({
      repository: { findPlaces: async (_p, _a, limit) => (asked.push(limit), stored), companyNames: async () => new Map() },
      stock: { setup: async () => ({ enabled: true, rules: [] }) },
    });
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    await assert.rejects(service.setup(principal, access), (error: { code?: string; details?: unknown }) => error.code === 'VALIDATION_ERROR' && JSON.stringify(error.details) === JSON.stringify([{ field: 'places', issue: 'tooMany' }]));
    assert.deepEqual(asked, [SETUP_MAX_PLACES + 1]);
    const exact = createWarehouseSetupService({
      repository: { findPlaces: async () => stored.slice(0, SETUP_MAX_PLACES), companyNames: async () => new Map() },
      stock: { setup: async () => ({ enabled: true, rules: [] }) },
    });
    assert.equal((await exact.setup(principal, access)).places.length, SETUP_MAX_PLACES);
  });

  it('reads the places only with a verified access and a positive limit, and no company when there is none', async () => {
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    await assert.rejects(readWarehousePlaces(principal, access, ctx.databases, {}, 0), /positive limit/);
    assert.equal((await readWarehousePlaces(principal, access, ctx.databases, {}, 1)).length, 1);
    const repository = createWarehouseSetupRepository(ctx.databases);
    assert.equal((await repository.companyNames(principal, access, [])).size, 0);
    assert.equal((await repository.authorNames(access, [])).size, 0);
    const companies = common().collection('companies');
    await companies.updateOne({ _id: w.company }, { $set: { name: 42 } });
    try {
      assert.deepEqual([...(await repository.companyNames(principal, access, [w.company])).entries()], [[hex(w.company), '']]);
    } finally {
      await companies.updateOne({ _id: w.company }, { $set: { name: 'company-001' } });
    }
  });
});

describe('the name of the author in the detail of a movement', () => {
  const insert = async (userId: ObjectId | undefined, extra: Document = {}): Promise<string> => {
    const _id = new ObjectId();
    await w.db().collection('warehouse').insertOne({ _id, type: 'L', date: new Date('2026-06-15T10:00:00Z'), rule: { id: 'l2', name: 'Load indoor', type: 'L', quantity: '+' }, companyId: w.company, placeId: w.place, storageId: w.cashStorage, ...(userId === undefined ? {} : { userId }), records: [], ...extra });
    return hex(_id);
  };
  const authorOf = async (id: string, actor = g().sa): Promise<Document> => {
    const reply = await w.call(actor, 'GET', `${movementsPath()}/${id}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body.data.author as Document;
  };

  it('is the first name and the surname of a user of the group, never the username, and null when the user is gone, has no name or is not of the group of the access', async () => {
    const author = new ObjectId();
    await common().collection('users').insertOne({ _id: author, groupId: g().groupId, name: ' Anna ', surname: 'Verdi', userName: 'anna.v', email: 'secret@example.com', role: 'E' });
    assert.deepEqual(await authorOf(await insert(author)), { userId: hex(author), storeKeyId: null, name: 'Anna Verdi' });
    await common().collection('users').updateOne({ _id: author }, { $unset: { surname: '' } });
    assert.equal((await authorOf(await insert(author))).name, 'Anna');
    await common().collection('users').updateOne({ _id: author }, { $unset: { name: '' } });
    assert.equal((await authorOf(await insert(author))).name, null, 'the username is never a name');
    await common().collection('users').updateOne({ _id: author }, { $set: { name: 5, surname: 7 } });
    assert.equal((await authorOf(await insert(author))).name, null, 'a name that is not a text counts as none');
    assert.equal((await authorOf(await insert(new ObjectId()))).name, null);
    assert.deepEqual(await authorOf(await insert(undefined)), { userId: null, storeKeyId: null, name: null });
    const storeKey = new ObjectId();
    assert.deepEqual(await authorOf(await insert(g().pa, { storeKeyId: storeKey })), { userId: hex(g().pa), storeKeyId: hex(storeKey), name: (await authorOf(await insert(g().pa)))['name'] });
  });

  it('is null for a user of another group, for the platform administrator and for a dealer: only the people of the group of the access are named', async () => {
    const [foreign, platform, dealer, member] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    await common().collection('users').insertMany([
      { _id: foreign, userName: 'foreign.sa', groupId: w.world.group(1).groupId, name: 'Other', surname: 'Group', role: 'SA' },
      { _id: platform, userName: 'platform.psa', name: 'Platform', surname: 'Admin', role: 'PSA' },
      { _id: dealer, userName: 'dealer.d', groupId: null, name: 'Dealer', surname: 'Person', role: 'D' },
      { _id: member, userName: 'member.e', groupId: g().groupId, name: 'Mem', surname: 'Ber', role: 'E' },
    ]);
    for (const userId of [foreign, platform, dealer]) {
      assert.equal((await authorOf(await insert(userId))).name, null);
    }
    assert.equal((await authorOf(await insert(member))).name, 'Mem Ber');
    // The same detail read as the platform administrator names the people of the group of the access, and still no one outside it.
    assert.equal((await authorOf(await insert(member), w.world.office.cluster.psa)).name, 'Mem Ber');
    assert.equal((await authorOf(await insert(platform), w.world.office.cluster.psa)).name, null);
  });

  it('is not read where the service has no source of names, and the list never carries it', async () => {
    await insert(g().sa);
    const bare = { ...({} as WarehouseDeps) };
    const stored = { _id: new ObjectId(), type: 'L', date: new Date(), userId: new ObjectId(), rule: {}, records: [] };
    const service = createWarehouseService({
      ...bare,
      repository: { findOne: async () => stored } as unknown as WarehouseDeps['repository'],
    });
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    const { detail } = await service.get(principal, access, stored._id);
    assert.equal(detail.author.name, null);
    const listed = await w.call(g().sa, 'GET', movementsPath());
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.some((row: Document) => 'author' in row), false);
  });
});
