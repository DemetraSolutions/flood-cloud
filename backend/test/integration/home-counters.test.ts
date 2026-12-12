import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { createHomeController } from '../../src/modules/home/home.controller.ts';
import { createHomeRepository } from '../../src/modules/home/home.repository.ts';
import type { HomeRepository } from '../../src/modules/home/home.repository.ts';
import { GROUP_COUNT_CAP, createHomeService } from '../../src/modules/home/home.service.ts';
import { createHomeRoutes } from '../../src/modules/home/home.routes.ts';
import { minimalCompany, toNewDocument } from '../../src/modules/dealers/dealer.mapper.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { ROLE_CEILING } from '../../src/shared/security/rbac/policy.ts';
import { createRateLimitRules } from '../../src/shared/security/rate-limit/rules.ts';
import { frozenSet } from '../../src/shared/security/frozen.ts';
import type { Permission } from '../../src/shared/security/rbac/permissions.ts';
import { startKeysWorld } from '../helpers/api-keys.ts';
import { testConfig } from '../helpers/app.ts';
import { legacyContact } from '../helpers/contacts.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId, legacyCompany, legacyGroup, legacyPermissions, legacyPlace, legacyUser } from '../helpers/legacy-fixtures.ts';
import { insertCopies } from '../helpers/mirror.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { legacyFullProduct, placeEntry } from '../helpers/products.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const common = () => ctx.databases.common();
let psaId: ObjectId;
let dealerAId: ObjectId;
let dealerBId: ObjectId;
const g = (index: number) => world.group(index);
const groupDb = (index: number) => ctx.databases.group(g(index).groupId, 'cluster0');
const gid = (n: number) => fixtureId('group', n);

/** Every row of a list, following the cursor. */
async function rows(actor: ObjectId, path: string): Promise<Document[]> {
  const all: Document[] = [];
  let cursor: string | null = null;
  do {
    const reply = await call(actor, 'GET', `${path}${path.includes('?') ? '&' : '?'}limit=100${cursor === null ? '' : `&cursor=${cursor}`}`);
    assert.equal(reply.status, 200, path);
    all.push(...(reply.body.data as Document[]));
    cursor = reply.body.page?.next ?? null;
  } while (cursor !== null);
  return all;
}

/**
 * Besides the isolation cluster (two dealers with two groups each): a group in the trash, a demo one and a suspended one, all of dealer A, with a company, a place and a user each; two dealers in the registry; four fLite accounts;
 * a user of the cluster in the trash.
 */
async function seed(): Promise<void> {
  for (const name of ['dealers']) {
    await common().collection(name).deleteMany({});
  }
  await ctx.databases.flite().collection('accounts').deleteMany({});
  await common().collection('groups').deleteMany({ _id: { $in: [gid(101), gid(102), gid(103)] } });
  await common().collection('users').deleteMany({ _id: { $in: [fixtureId('user', 801), fixtureId('user', 802), fixtureId('user', 803)] } });
  await common().collection('users').updateMany({}, { $set: { trash: false } });
  await common().collection('companies').deleteMany({ _id: { $in: [fixtureId('company', 801), fixtureId('company', 802), fixtureId('company', 803)] } });
  await common().collection('places').deleteMany({ _id: { $in: [fixtureId('place', 801), fixtureId('place', 802), fixtureId('place', 803)] } });
  await common().collection('dealers').insertMany([toNewDocument(dealerAId, minimalCompany('Alfa'), 'manual', null, new Date()), toNewDocument(dealerBId, minimalCompany('Beta'), 'manual', null, new Date())]);
  await common().collection('groups').insertMany([
    legacyGroup(101, { name: 'Cestino', dealerId: dealerAId, trash: true }),
    legacyGroup(102, { name: 'Demo', dealerId: dealerAId, demo: true }),
    legacyGroup(103, { name: 'Sospeso', dealerId: dealerAId, status: false }),
  ]);
  for (const [index, group] of [101, 102, 103].entries()) {
    const n = 801 + index;
    await insertCopies(ctx.databases, 'companies', [legacyCompany(n, gid(group))]);
    await insertCopies(ctx.databases, 'places', [legacyPlace(n, gid(group), fixtureId('company', n))]);
    await common().collection('users').insertOne(legacyUser(n, { role: 'SA', groupId: gid(group) }));
  }
  const trashedUser = (await common().collection('users').findOne({ groupId: g(1).groupId, role: 'E' }))!;
  await common().collection('users').updateOne({ _id: trashedUser['_id'] }, { $set: { trash: true } });
  const account = (email: string, dealerId: unknown, extra: Document = {}): Document => ({ email, status: true, demo: false, dealerId, createdAt: new Date(), ...extra });
  await ctx.databases.flite().collection('accounts').insertMany([account('1@a.test', dealerAId), account('2@a.test', dealerAId.toHexString(), { demo: true, status: false }), account('3@b.test', dealerBId), account('4@x.test', null)]);
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
  ({ psa: psaId, dealerA: dealerAId, dealerB: dealerBId } = world.office.cluster);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(seed);

describe('GET /v1/home/counters', () => {
  it('counts for the platform administrator every group that is not in the trash with its companies, places and users, the fLite accounts and the dealers', async () => {
    const reply = await call(psaId, 'GET', '/home/counters');
    assert.equal(reply.status, 200);
    // 4 groups of the cluster, the demo one and the suspended one; the trashed group and what is in it are left out, so are the PSA and the dealers (they belong to no group) and the user in the trash.
    assert.deepEqual(reply.body.data, { groups: 6, demoGroups: 1, companies: 8 + 2, places: 8 + 2, users: 16 + 2 - 1, fliteAccounts: 4, dealers: 2 });
    // The lists show the same rows, with those of the group in the trash on top.
    const inUse = (list: Document[]) => list.filter((row) => row['groupId'] !== gid(101).toHexString());
    assert.equal(inUse(await rows(psaId, '/companies')).length, 10);
    assert.equal(inUse(await rows(psaId, '/places')).length, 10);
    assert.equal(inUse(await rows(psaId, '/users')).filter((row) => row['groupId'] !== null).length, 17);
    assert.equal((await rows(psaId, '/groups')).length, 6);
    assert.equal((await call(psaId, 'GET', '/flite/accounts/count')).body.data.total, 4);
    assert.equal((await rows(psaId, '/dealers')).length, 2);
    assert.ok((await rows(psaId, '/companies')).length > 10, 'the list of the platform administrator also holds the group in the trash');
  });

  it('counts for a dealer exactly what his lists show: his groups in use, their companies, places and users, his own accounts, and no dealers', async () => {
    const own = (await call(dealerAId, 'GET', '/home/counters')).body.data;
    // The groups 0 and 1 (one of their users is in the trash) and the demo one with its user; the suspended group and the trashed one are not his to see.
    assert.deepEqual(own, { groups: 3, demoGroups: 1, companies: 2 * 2 + 1, places: 2 * 2 + 1, users: 4 * 2 - 1 + 1, fliteAccounts: 2, dealers: null });
    assert.deepEqual(
      [(await rows(dealerAId, '/groups')).length, (await rows(dealerAId, '/companies')).length, (await rows(dealerAId, '/places')).length, (await rows(dealerAId, '/users')).length, (await call(dealerAId, 'GET', '/flite/accounts/count')).body.data.total],
      [own.groups, own.companies, own.places, own.users, own.fliteAccounts],
    );
    const other = (await call(dealerBId, 'GET', '/home/counters')).body.data;
    assert.deepEqual(other, { groups: 2, demoGroups: 0, companies: 4, places: 4, users: 8, fliteAccounts: 1, dealers: null });
    assert.deepEqual([(await rows(dealerBId, '/companies')).length, (await rows(dealerBId, '/users')).length], [4, 8]);
  });

  it('is zero for a dealer with nothing and never reads another dealer\'s data', async () => {
    await common().collection('groups').updateMany({ dealerId: dealerBId }, { $set: { dealerId: null } });
    await ctx.databases.flite().collection('accounts').deleteMany({ dealerId: dealerBId });
    assert.deepEqual((await call(dealerBId, 'GET', '/home/counters')).body.data, { groups: 0, demoGroups: 0, companies: 0, places: 0, users: 0, fliteAccounts: 0, dealers: null });
    const platform = (await call(psaId, 'GET', '/home/counters')).body.data;
    assert.equal(platform.groups, 6);
  });

  it('refuses every other role, a missing token and a store key', async () => {
    for (const actor of [g(0).sa, g(0).ca, g(0).pa]) {
      assert.equal((await call(actor, 'GET', '/home/counters')).status, 403);
    }
    assert.equal((await world.office.call('GET', '/home/counters', undefined)).status, 401);
    const key = await world.activate(g(0).ownPlaceId);
    const refused = await world.asStore(key.key, 'GET', '/home/counters');
    assert.deepEqual([refused.status, refused.body.error.code], [403, 'FORBIDDEN']);
    const refusedGroup = await world.asStore(key.key, 'GET', `/groups/${g(0).groupId.toHexString()}/counters`);
    assert.deepEqual([refusedGroup.status, refusedGroup.body.error.code], [403, 'FORBIDDEN']);
  });
});

describe('GET /v1/groups/:groupId/counters', () => {
  const path = (index: number) => `/groups/${g(index).groupId.toHexString()}/counters`;

  /** Two products and two contacts of group 0 for each perimeter: one for every place, one of the own place, one of the other place, one in the trash, a service and a modifier; contacts in and out of the trash. */
  async function seedGroupData(index: number): Promise<void> {
    const db = groupDb(index);
    await db.collection('products').deleteMany({});
    await db.collection('contacts').deleteMany({});
    await db.collection('products').insertMany([
      legacyFullProduct({ code: 'ALL', placesAvailability: [] }),
      legacyFullProduct({ code: 'OWN', placesAvailability: [placeEntry(g(index).ownPlaceId)] }),
      legacyFullProduct({ code: 'OTHER', placesAvailability: [placeEntry(g(index).otherPlaceId)] }),
      legacyFullProduct({ code: 'TRASH', trash: true }),
      legacyFullProduct({ code: 'SERVICE', type: 'service' }),
      legacyFullProduct({ code: 'MOD', variant: { status: true, type: 'pm', pricePercentagePlus: null, pricePercentageMinus: null, description: { it: '' } } }),
    ]);
    await db.collection('contacts').insertMany([legacyContact({ contactCode: 'K1' }), legacyContact({ contactCode: 'K2', customer: false, supplier: true }), legacyContact({ contactCode: 'K3', trash: true })]);
  }

  it('counts for every role of the group exactly the rows its lists show him, with the perimeter of the company, the place and the category', async () => {
    await seedGroupData(0);
    const base = `/groups/${g(0).groupId.toHexString()}`;
    const lists = async (actor: ObjectId) => ({
      companies: (await call(actor, 'GET', `${base}/companies`)).status === 200 ? (await rows(actor, `${base}/companies`)).length : null,
      places: (await call(actor, 'GET', `${base}/places`)).status === 200 ? (await rows(actor, `${base}/places`)).length : null,
      users: (await call(actor, 'GET', `${base}/users`)).status === 200 ? (await rows(actor, `${base}/users`)).length : null,
      products: (await call(actor, 'GET', `${base}/products`)).status === 200 ? (await rows(actor, `${base}/products`)).length : null,
      contacts: (await call(actor, 'GET', `${base}/contacts`)).status === 200 ? (await rows(actor, `${base}/contacts`)).length : null,
    });
    for (const [name, actor] of [['PSA', psaId], ['D', dealerAId], ['SA', g(0).sa], ['CA', g(0).ca], ['PA', g(0).pa]] as const) {
      const reply = await call(actor, 'GET', path(0));
      assert.equal(reply.status, 200, name);
      assert.deepEqual(reply.body.data, { ...(await lists(actor)), capped: [] }, name);
    }
    const sa = (await call(g(0).sa, 'GET', path(0))).body.data;
    assert.deepEqual(sa, { companies: 2, places: 2, users: 4, products: 3, contacts: 2, capped: [] });
    // A company or place administrator sees only the products of every place and of his own: the one of the other place is not his.
    assert.deepEqual((await call(g(0).ca, 'GET', path(0))).body.data, { companies: 1, places: 1, users: 2, products: 2, contacts: 2, capped: [] });
    assert.deepEqual((await call(g(0).pa, 'GET', path(0))).body.data, { companies: null, places: 1, users: 1, products: 2, contacts: 2, capped: [] });
  });

  it('is null for the counters of a list the caller may not read, and never a zero', async () => {
    const reply = await call(g(0).pa, 'GET', path(0));
    // A place administrator holds no permission to read companies: his counter is null, though the group has some.
    assert.equal(reply.body.data.companies, null);
    const principal = principalOf('SA', { groupId: g(0).groupId, permissions: frozenSet<Permission>([...ROLE_CEILING.SA].filter((permission) => !['companies:read', 'contacts:read'].includes(permission))) });
    const access = (await accessFor(principal, g(0).groupId))!;
    const service = createHomeService(createHomeRepository(ctx.databases));
    const counters = await service.groupCounters(principal, access);
    assert.deepEqual([counters.companies, counters.contacts], [null, null]);
    assert.ok(counters.places !== null && counters.users !== null && counters.products !== null);
    const nothing = principalOf('SA', { groupId: g(0).groupId, permissions: frozenSet<Permission>(['places:read'] as Permission[]) });
    assert.deepEqual(await service.groupCounters(nothing, access), { companies: null, places: 2, users: null, products: null, contacts: null, capped: [] });
    const usersOnly = principalOf('SA', { groupId: g(0).groupId, permissions: frozenSet<Permission>(['users:read'] as Permission[]) });
    assert.deepEqual(await service.groupCounters(usersOnly, access), { companies: null, places: null, users: 4, products: null, contacts: null, capped: [] });
  });

  it('answers 404 for a group outside the perimeter or that does not exist, 401 with no token, and 403 to a caller who reads none of the lists', async () => {
    assert.equal((await call(dealerAId, 'GET', path(2))).status, 404);
    assert.equal((await call(dealerBId, 'GET', path(0))).status, 404);
    assert.equal((await call(g(1).sa, 'GET', path(0))).status, 404);
    assert.equal((await call(psaId, 'GET', `/groups/${fixtureId('group', 999).toHexString()}/counters`)).status, 404);
    assert.equal((await call(psaId, 'GET', '/groups/zz/counters')).status, 404);
    assert.equal((await world.office.call('GET', path(0), undefined)).status, 401);
    // A user whose matrix turns every list off reads none of the counters.
    const before = (await common().collection('users').findOne({ _id: g(0).pa }))!['permissions'];
    await common().collection('users').updateOne({ _id: g(0).pa }, { $set: { permissions: legacyPermissions({ status: true, modules: {} }) } });
    const bare = await call(g(0).pa, 'GET', path(0));
    await common().collection('users').updateOne({ _id: g(0).pa }, { $set: { permissions: before } });
    assert.deepEqual([bare.status, bare.body.error.code], [403, 'FORBIDDEN']);
    // A group in the trash or suspended is the PSA's alone (standard group access).
    assert.equal((await call(psaId, 'GET', `/groups/${gid(101).toHexString()}/counters`)).status, 200);
    assert.deepEqual([(await call(dealerAId, 'GET', `/groups/${gid(101).toHexString()}/counters`)).status, (await call(dealerAId, 'GET', `/groups/${gid(103).toHexString()}/counters`)).status], [404, 404]);
  });

  it('counts the trashed group, a demo group and the like exactly as the group lists do', async () => {
    const demo = `/groups/${gid(102).toHexString()}/counters`;
    assert.deepEqual((await call(dealerAId, 'GET', demo)).body.data, { companies: 1, places: 1, users: 1, products: 0, contacts: 0, capped: [] });
  });
});

describe('the rate limit of the home page', () => {
  it('counts the two counters and the overview of the activations together, per user, and leaves the other users and the other pages alone', async () => {
    const other = await openTestDatabases();
    const limited = await startKeysWorld(other, { env: { RATE_LIMIT_HOME_PER_USER: '3' } });
    try {
      const { psa, dealerA } = limited.office.cluster;
      const group = `/groups/${limited.group(0).groupId.toHexString()}/counters`;
      for (const path of ['/home/counters', group, '/activations/overview']) {
        assert.equal((await limited.as.call(psa, 'GET', path)).status, 200, path);
      }
      for (const path of ['/home/counters', group, '/activations/overview']) {
        const refused = await limited.as.call(psa, 'GET', path);
        assert.deepEqual([refused.status, refused.body.error.code], [429, 'RATE_LIMITED'], path);
        assert.ok(Number(refused.headers.get('retry-after')) > 0);
      }
      assert.equal((await limited.as.call(psa, 'GET', '/activations/stats')).status, 200);
      assert.equal((await limited.as.call(psa, 'GET', '/groups')).status, 200);
      assert.equal((await limited.as.call(dealerA, 'GET', '/home/counters')).status, 200);
      assert.equal((await limited.as.call(limited.group(0).sa, 'GET', group)).status, 200);
      // The figures of the home are for the users of the backoffice: a valid public API key authenticates on neither surface for them.
      const key = await limited.makeKey();
      for (const path of ['/home/counters', group, '/activations/overview']) {
        assert.equal((await limited.office.call('GET', path, undefined, undefined, { 'x-api-key': key.secret })).status, 401, path);
        assert.equal((await limited.office.call('GET', path, key.secret)).status, 401, path);
        assert.equal((await limited.asKey(key.secret, path)).status, 404, path);
      }
      const store = await limited.activate(limited.group(0).ownPlaceId);
      assert.equal((await limited.asStore(store.key, 'GET', '/activations/overview')).status, 403);
    } finally {
      await limited.office.close();
      await other.cleanup();
    }
  });

  it('lets a user open the home page twenty times in a minute with the default limit', async () => {
    const other = await openTestDatabases();
    const limited = await startKeysWorld(other, { env: { RATE_LIMIT_HOME_PER_USER: undefined } });
    try {
      const { psa } = limited.office.cluster;
      const group = `/groups/${limited.group(0).groupId.toHexString()}/counters`;
      for (let visit = 1; visit <= 20; visit += 1) {
        const replies = await Promise.all(['/home/counters', group, '/activations/overview'].map((path) => limited.as.call(psa, 'GET', path)));
        assert.deepEqual(replies.map((reply) => reply.status), [200, 200, 200], `visit ${String(visit)}`);
      }
      assert.equal((await limited.as.call(psa, 'GET', '/home/counters')).status, 429);
    } finally {
      await limited.office.close();
      await other.cleanup();
    }
  });
});

describe('the service of the counters', () => {
  const stub = (over: Partial<HomeRepository> = {}): HomeRepository => ({
    countGroups: async () => 0,
    trashedGroupIds: async () => [],
    countCopies: async () => 0,
    countGroupCopies: async () => 0,
    countUsers: async () => 0,
    countDealers: async () => 0,
    countFlite: async () => 0,
    countGroupDocuments: async () => 0,
    ...over,
  });
  const sa = principalOf('SA', { groupId: gid(1) });

  it('reports the products and the contacts that reach the cap as capped, with the cap as value, and the exact count as it is', async () => {
    const access = (await accessFor(sa, gid(1)))!;
    const counts: Record<string, number> = { products: GROUP_COUNT_CAP + 1, contacts: GROUP_COUNT_CAP };
    const asked: number[] = [];
    const repository = stub({ countGroupDocuments: async (_principal, _access, collection, _filter, cap) => { asked.push(cap); return counts[collection]!; } });
    const result = await createHomeService(repository).groupCounters(sa, access);
    assert.deepEqual([result.products, result.contacts, result.capped], [GROUP_COUNT_CAP, GROUP_COUNT_CAP, ['products']]);
    counts['contacts'] = GROUP_COUNT_CAP + 5;
    assert.deepEqual((await createHomeService(repository).groupCounters(sa, access)).capped, ['products', 'contacts']);
    assert.deepEqual(asked, [GROUP_COUNT_CAP, GROUP_COUNT_CAP, GROUP_COUNT_CAP, GROUP_COUNT_CAP]);
    counts['products'] = 3;
    counts['contacts'] = 0;
    assert.deepEqual(await createHomeService(repository).groupCounters(sa, access), { companies: 0, places: 0, users: 0, products: 3, contacts: 0, capped: [] });
  });

  it('refuses the scopes that are not the platform or a dealer without reading anything', async () => {
    let reads = 0;
    const counting = new Proxy(stub(), { get: () => async () => { reads += 1; return 0; } });
    for (const role of ['SA', 'CA', 'PA', 'E'] as const) {
      await assert.rejects(createHomeService(counting).counters(principalOf(role, { groupId: gid(1) })), (error: unknown) => error instanceof AppError && error.code === 'FORBIDDEN');
    }
    assert.equal(reads, 0);
  });

  it('answers 503 and never a zero when a read exceeds its time limit, and lets any other failure through', async () => {
    const expired = new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });
    const failing = (error: Error): Databases => {
      const reject = () => Promise.reject(error);
      const cursor = { toArray: reject };
      return { common: () => ({ collection: () => ({ countDocuments: reject, find: () => cursor }) }), flite: () => ({ collection: () => ({ countDocuments: reject }) }), group: () => ({ collection: () => ({ countDocuments: reject }) }) } as unknown as Databases;
    };
    const repository = createHomeRepository(failing(expired));
    const access = (await accessFor(principalOf('SA', { groupId: gid(1) }), gid(1)))!;
    const sa = principalOf('SA', { groupId: gid(1) });
    for (const read of [
      () => repository.countGroups({}),
      () => repository.trashedGroupIds(),
      () => repository.countUsers({}),
      () => repository.countDealers(),
      () => repository.countFlite({}),
      () => repository.countCopies('places', { kind: 'all' }, [], {}),
      () => repository.countGroupCopies(sa, access, 'places', {}),
      () => repository.countGroupDocuments(sa, access, 'products', {}, 10),
      () => repository.countGroupDocuments(sa, access, 'contacts', {}, 10),
    ]) {
      await assert.rejects(read(), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE' && error.status === 503);
    }
    await assert.rejects(createHomeRepository(failing(new Error('network'))).countDealers(), /network/);
    await assert.rejects(createHomeService(repository).counters(principalOf('PSA')), (error: unknown) => error instanceof AppError && error.status === 503);
  });

  it('fails closed on more groups in the trash than the cap, rather than truncating', async () => {
    const many: Databases = { common: () => ({ collection: () => ({ find: () => ({ toArray: async () => Array.from({ length: 10_001 }, () => ({ _id: new ObjectId() })) }) }) }) } as unknown as Databases;
    await assert.rejects(createHomeRepository(many).trashedGroupIds(), /in the trash/);
  });

  it('declares its two routes as user routes with no store opt-in', () => {
    const rules = createRateLimitRules(testConfig());
    const stubController = new Proxy({}, { get: () => () => undefined }) as never;
    const routes = createHomeRoutes(createHomeController(createHomeService(stub())), rules);
    assert.deepEqual(routes.map((route) => [route.method, route.path]), [['GET', '/home/counters'], ['GET', '/groups/:groupId/counters']]);
    for (const route of routes) {
      assert.equal(route.auth.kind, 'user');
      assert.ok(!('store' in route.auth));
      assert.deepEqual(route.rateLimit, [rules.homePerUser], 'every live count is rate limited');
    }
    assert.equal(createHomeRoutes(stubController, rules).length, 2);
  });
});
