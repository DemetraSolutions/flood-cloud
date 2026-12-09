import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { addUser, startBackoffice } from '../helpers/backoffice.ts';
import type { Backoffice } from '../helpers/backoffice.ts';
import { TEST_CLUSTER, openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { actors } from '../helpers/users.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import { LEGACY_MODULE_NAMES, encryptLegacy, legacyEncryptionKey, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { SEARCH_REQUESTS_PER_MINUTE } from '../../src/shared/security/rate-limit/rules.ts';

let ctx: TestDatabases;
let office: Backoffice;
let as: ReturnType<typeof actors>;
/** The limiter of the app: the counters start from zero at every test, so a test never spends the searches of another. */
const limiter = memoryRateLimiter();
/** The first name of a contact that is still encrypted (the legacy format `<hex>$<hex>`), whose card is CARD2. */
let hiddenName = '';

const group = (n: number) => office.cluster.groups[n]!;
const db = (n: number) => ctx.databases.group(group(n).groupId, TEST_CLUSTER);
const path = (n: number, q: string): string => `/groups/${group(n).groupId.toHexString()}/search?q=${encodeURIComponent(q)}`;
const across = (q: string): string => `/search?q=${encodeURIComponent(q)}`;

interface Section { type: string; more: boolean; items: Array<Record<string, unknown>> }
/** The sections of a successful reply, by type. */
const sectionsOf = (reply: { status: number; body: any }): Record<string, Section> => {
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return Object.fromEntries((reply.body.data.sections as Section[]).map((section) => [section.type, section]));
};
const titles = (section: Section | undefined): unknown[] => (section?.items ?? []).map((item) => item['title']);

const otherPlace = (n: number): ObjectId => group(n).otherPlaceId;

before(async () => {
  ctx = await openTestDatabases();
  office = await startBackoffice(ctx, { rateLimiter: limiter });
  as = actors(office);
  const key = legacyEncryptionKey();
  hiddenName = encryptLegacy('Nascosto', key);
  await db(0).collection('products').insertMany([
    { _id: new ObjectId(), type: 'product', name: { it: 'Tazza grande' }, code: 'espresso' },
    { _id: new ObjectId(), type: 'product', name: { it: 'Espresso' }, code: 'ZZ1' },
    { _id: new ObjectId(), type: 'product', name: { it: 'Caffè espresso' }, code: 'CAF1', barcode: { value: '8001234567890' } },
    { _id: new ObjectId(), type: 'service', name: { it: 'Espresso servizio' }, code: 'S1' },
    { _id: new ObjectId(), type: 'product', variant: { status: true }, name: { it: 'Espresso extra' }, code: 'M1' },
    { _id: new ObjectId(), type: 'tobaccos', name: { it: 'Espresso tabacco' }, code: 'T1' },
    { _id: new ObjectId(), type: 'product', name: { it: 'Espresso cestinato' }, code: 'TR', trash: true },
    { _id: new ObjectId(), type: 'product', name: { it: 'Espresso riservato' }, code: 'RES', placesAvailability: [{ id: otherPlace(0) }] },
    { _id: new ObjectId(), type: 'product', code: 'NONAME-CODE' },
    ...Array.from({ length: 7 }, (_, index) => ({ _id: new ObjectId(), type: 'product', name: { it: `Panino ${String(index)}` }, code: `PAN${String(index)}` })),
  ]);
  await db(1).collection('products').insertOne({ _id: new ObjectId(), type: 'product', name: { it: 'Espresso altro gruppo' }, code: 'espresso' });
  await db(0).collection('contacts').insertMany([
    { _id: new ObjectId(), customer: true, name: 'Mario', surname: 'Rossi', contactCode: 'K-77', email: 'mario@example.test', fidelities: [{ code: 'CARD1', points: 3 }] },
    { _id: new ObjectId(), customer: true, companyName: 'Rossi Impianti', companyCode: 'RI-1', companyEmail: 'info@rossi.test' },
    { _id: new ObjectId(), customer: true, name: encryptLegacy('Segreto', key), surname: encryptLegacy('Cifrato', key), contactCode: 'K-99' },
    { _id: new ObjectId(), customer: true, name: 'Rossi', surname: 'Cestinato', contactCode: 'K-TR', trash: true },
    { _id: new ObjectId(), customer: true, name: hiddenName, surname: encryptLegacy('Segreto2', key), fidelities: [{ code: 'CARD2', points: 0 }] },
  ]);
  await db(1).collection('contacts').insertOne({ _id: new ObjectId(), customer: true, name: 'Rossi', surname: 'Altrove', contactCode: 'K-77' });
  await db(0).collection('fidelity_cards').insertMany([{ _id: new ObjectId(), code: 'CARD1', status: true }, { _id: new ObjectId(), code: 'CARD2', status: true }]);
  await db(1).collection('fidelity_cards').insertOne({ _id: new ObjectId(), code: 'CARD1', status: true });
  await ctx.databases.common().collection('dealers').insertMany([
    { _id: new ObjectId(), businessName: 'Rivenditore Uno', vatNumber: 'IT00000000001' },
    { _id: new ObjectId(), businessName: 'Altro', vatNumber: 'IT00000000002' },
  ]);
});
beforeEach(() => limiter.reset());
after(async () => {
  await office.close();
  await ctx.cleanup();
});

describe('global search of a group: products', () => {
  it('puts the exact code first, then the names that start with the text, then the ones that contain it', async () => {
    const products = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'espresso'))).products!;
    assert.deepEqual(titles(products), ['Tazza grande', 'Espresso', 'Espresso riservato', 'Caffè espresso']);
    assert.deepEqual(products.items.map((item) => item['match']), ['code', 'name', 'name', 'name']);
    assert.deepEqual(products.items.map((item) => item['family']), ['products', 'products', 'products', 'products']);
    assert.equal(products.more, false);
    assert.deepEqual(Object.keys(products.items[0]!).sort(), ['family', 'id', 'match', 'subtitle', 'title']);
  });

  it('finds a product by its barcode and shows its code', async () => {
    const [item] = sectionsOf(await as.call(group(0).sa, 'GET', path(0, '8001234567890'))).products!.items;
    assert.deepEqual([item!['title'], item!['subtitle'], item!['match']], ['Caffè espresso', 'CAF1', 'code']);
  });

  it('shows five of them, tells that there are more and falls back to the code when there is no name', async () => {
    const panini = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'panino'))).products!;
    assert.equal(panini.items.length, 5);
    assert.equal(panini.more, true);
    assert.deepEqual(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'NONAME-CODE'))).products), ['NONAME-CODE']);
  });

  it('leaves out the families whose feature is off, the trashed ones and the ones of another group, and brings them back with the feature', async () => {
    const reach = async (): Promise<unknown[]> => titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'espresso'))).products);
    assert.ok(!(await reach()).some((title) => ['Espresso servizio', 'Espresso extra', 'Espresso tabacco', 'Espresso cestinato', 'Espresso altro gruppo'].includes(title as string)));
    await ctx.databases.common().collection('groups').updateOne({ _id: group(0).groupId }, { $set: { 'settings.services': true, 'settings.productsVariants': true, 'settings.tobaccosGamesMonopoly': true } });
    const on = await as.call(group(0).sa, 'GET', path(0, 'espresso'));
    const items = sectionsOf(on).products!.items;
    assert.deepEqual(items.map((item) => item['family']).sort(), ['modifiers', 'products', 'products', 'products', 'services']);
    // Five are shown: the sixth (the tobacco) is only told with `more`.
    assert.equal(sectionsOf(on).products!.more, true);
    assert.ok(!items.some((item) => item['title'] === 'Espresso cestinato'));
    await ctx.databases.common().collection('groups').updateOne({ _id: group(0).groupId }, { $set: { 'settings.services': false, 'settings.productsVariants': false, 'settings.tobaccosGamesMonopoly': false } });
  });

  it('keeps a product of another group out of the answer, whatever the text, also its exact code', async () => {
    const own = sectionsOf(await as.call(group(1).sa, 'GET', path(1, 'espresso'))).products!;
    assert.deepEqual(titles(own), ['Espresso altro gruppo']);
    const none = await as.call(group(1).sa, 'GET', path(1, 'CAF1'));
    assert.deepEqual(none.body.data, { sections: [], partial: [] });
  });

  it('shows the products reserved to other places to the administrator of the group only', async () => {
    assert.ok(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'riservato'))).products).includes('Espresso riservato'));
    for (const actor of [group(0).ca, group(0).pa]) {
      assert.equal(sectionsOf(await as.call(actor, 'GET', path(0, 'riservato'))).products, undefined);
    }
  });
});

describe('global search of a group: contacts and fidelity cards', () => {
  it('finds a contact by name, by the two words in any order and by its codes, whatever the case', async () => {
    for (const q of ['mario', 'ROSSI mario', 'rossi mario', 'mario rossi']) {
      assert.ok(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, q))).contacts).includes('Mario Rossi'), q);
    }
    for (const q of ['K-77', 'k-77', 'mario@example.test', 'RI-1', 'info@rossi.test']) {
      const contacts = sectionsOf(await as.call(group(0).sa, 'GET', path(0, q))).contacts!;
      assert.equal(contacts.items[0]!['match'], 'code', q);
    }
    assert.deepEqual(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'impianti'))).contacts), ['Rossi Impianti']);
  });

  it('never returns nor matches the texts that are still encrypted, leaves out the trashed contacts and the ones of another group', async () => {
    const reply = await as.call(group(0).sa, 'GET', path(0, 'K-99'));
    const found = sectionsOf(reply).contacts!.items[0]!;
    assert.equal(JSON.stringify(found).includes('$'), false);
    assert.equal(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'Segreto'))).contacts, undefined);
    assert.equal(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'cestinato'))).contacts, undefined);
    assert.equal(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'altrove'))).contacts, undefined);
    assert.equal(sectionsOf(await as.call(group(1).sa, 'GET', path(1, 'K-77'))).contacts!.items.length, 1);
  });

  it('finds a card by its code, with the name of its holder, and by the name of the holder', async () => {
    const byCode = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'card1'))).fidelityCards!;
    assert.deepEqual(byCode.items.map((item) => [item['title'], item['subtitle'], item['match']]), [['CARD1', 'Mario Rossi', 'code']]);
    const byName = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'mario'))).fidelityCards!;
    assert.deepEqual(byName.items.map((item) => [item['title'], item['match']]), [['CARD1', 'name']]);
    assert.deepEqual(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'card2'))).fidelityCards), ['CARD2']);
    for (const q of ['rossi mario', 'Mario Rossi']) {
      assert.deepEqual(titles(sectionsOf(await as.call(group(0).sa, 'GET', path(0, q))).fidelityCards), ['CARD1'], q);
    }
  });

  it('never finds a card through the ciphertext of the name of its holder', async () => {
    for (const q of [hiddenName.slice(0, 8), hiddenName.split('$')[1]!.slice(0, 8), 'Nascosto']) {
      assert.equal(sectionsOf(await as.call(group(0).sa, 'GET', path(0, q))).fidelityCards, undefined, q);
    }
    assert.equal(titles(sectionsOf(await as.call(group(1).sa, 'GET', path(1, 'card1'))).fidelityCards).length, 1);
  });
});

describe('global search of a group: companies, places and users for every role', () => {
  const cases = (): Array<[string, ObjectId, number, number]> => [
    // role, actor, companies seen, places seen
    ['SA', group(0).sa, 2, 2],
    ['CA', group(0).ca, 1, 1],
    ['PA', group(0).pa, 0, 1],
  ];

  it('shows each role what its lists show and not more', async () => {
    for (const [role, actor, companies, places] of cases()) {
      const sections = sectionsOf(await as.call(actor, 'GET', path(0, 'company-')));
      assert.equal(sections['companies']?.items.length ?? 0, companies, role);
      const withPlaces = sectionsOf(await as.call(actor, 'GET', path(0, 'place-')));
      assert.equal(withPlaces['places']?.items.length ?? 0, places, role);
    }
    const lists = async (actor: ObjectId, resource: string): Promise<number> => {
      const reply = await as.call(actor, 'GET', `/groups/${group(0).groupId.toHexString()}/${resource}?limit=100`);
      return reply.status === 200 ? (reply.body.data as unknown[]).length : 0;
    };
    for (const [role, actor, companies, places] of cases()) {
      assert.equal(await lists(actor, 'companies'), companies, role);
      assert.equal(await lists(actor, 'places'), places, role);
    }
  });

  it('shows each role, among the users, the ones of its list and not more (the platform and the dealer included)', async () => {
    const callers: Array<[string, ObjectId]> = [['PSA', office.cluster.psa], ['D', office.cluster.dealerA], ...cases().map(([role, actor]): [string, ObjectId] => [role, actor])];
    for (const [role, actor] of callers) {
      const listed = await as.call(actor, 'GET', `/groups/${group(0).groupId.toHexString()}/users?limit=100`);
      const listedIds = listed.status === 200 ? (listed.body.data as Array<{ id: string; username: string }>).filter((user) => user.username.includes('user-')).map((user) => user.id) : [];
      const found = sectionsOf(await as.call(actor, 'GET', path(0, 'user-'))).users;
      const foundIds = (found?.items ?? []).map((item) => item['id'] as string);
      assert.ok(listedIds.length > 0 || role === 'PA', role);
      assert.equal(foundIds.length, Math.min(5, listedIds.length), role);
      assert.ok(foundIds.every((id) => listedIds.includes(id)), role);
      assert.equal(found?.more ?? false, listedIds.length > 5, role);
    }
  });

  it('finds a company by its exact code, a place by its city and a user by its user name, and keeps other groups out whatever the code', async () => {
    const group0 = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'C001')));
    assert.equal(group0['companies']!.items[0]!['match'], 'code');
    const city = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'fixtureville')));
    assert.equal(city['places']!.items.length, 2);
    const user = sectionsOf(await as.call(group(0).sa, 'GET', path(0, 'user-0')));
    assert.ok(user['users']!.items.every((item) => !('groupId' in item)));
    // The company of group 1 has another code: nothing of it shows in group 0, and the codes of group 0 are not found from group 1.
    const group1 = sectionsOf(await as.call(group(1).sa, 'GET', path(1, 'C001')));
    assert.equal(group1['companies'], undefined);
  });
});

describe('global search of a group: access', () => {
  it('answers 404 for a group the caller does not reach, 403 without any permission, 401 without a token', async () => {
    assert.equal((await as.call(group(0).sa, 'GET', path(2, 'espresso'))).status, 404);
    assert.equal((await as.call(group(0).sa, 'GET', path(1, 'espresso'))).status, 404);
    const response = await office.call('GET', path(0, 'espresso'), undefined);
    assert.equal(response.status, 401);
    const nothing = await addUser(ctx, office, { permissions: legacyPermissions({ status: true }) });
    assert.deepEqual(as.failure(await as.call(nothing.id, 'GET', path(0, 'espresso'))), { status: 403, code: 'FORBIDDEN', details: undefined });
  });

  it('answers the platform and the dealer of the group', async () => {
    assert.ok(titles(sectionsOf(await as.call(office.cluster.psa, 'GET', path(0, 'espresso'))).products).length > 0);
    assert.ok(titles(sectionsOf(await as.call(office.cluster.dealerA, 'GET', path(0, 'espresso'))).products).length > 0);
    assert.equal((await as.call(office.cluster.dealerA, 'GET', path(2, 'espresso'))).status, 404);
  });

  it('sends no-store with every answer', async () => {
    const reply = await as.call(group(0).sa, 'GET', path(0, 'espresso'));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal((await as.call(office.cluster.psa, 'GET', across('group'))).headers.get('cache-control'), 'no-store');
  });
});

describe('global search across groups', () => {
  it('answers the platform for every group, with the group of each record, and the dealers', async () => {
    const sections = sectionsOf(await as.call(office.cluster.psa, 'GET', across('group-00')));
    assert.ok((sections['groups']?.items.length ?? 0) > 0);
    const dealers = sectionsOf(await as.call(office.cluster.psa, 'GET', across('rivenditore')));
    assert.deepEqual(dealers['dealers']!.items.map((item) => [item['title'], item['match']]), [['Rivenditore Uno', 'name']]);
    const byVat = sectionsOf(await as.call(office.cluster.psa, 'GET', across('it00000000002')));
    assert.deepEqual(byVat['dealers']!.items.map((item) => [item['title'], item['subtitle'], item['match']]), [['Altro', 'IT00000000002', 'code']]);
    const companies = sectionsOf(await as.call(office.cluster.psa, 'GET', across('C001')));
    assert.ok(companies['companies']!.items.every((item) => typeof item['groupId'] === 'string'));
    const places = sectionsOf(await as.call(office.cluster.psa, 'GET', across('fixtureville')));
    assert.ok(places['places']!.items.every((item) => typeof item['groupId'] === 'string'));
    const users = sectionsOf(await as.call(office.cluster.psa, 'GET', across('user-0')));
    assert.ok(users['users']!.items.some((item) => typeof item['groupId'] === 'string'));
  });

  it('limits a dealer to the groups of the dealer, never shows the dealers and hides what the platform alone sees', async () => {
    const mine = sectionsOf(await as.call(office.cluster.dealerA, 'GET', across('fixtureville')));
    const mineGroups = new Set(mine['places']!.items.map((item) => item['groupId']));
    assert.deepEqual([...mineGroups].sort(), [group(0).groupId.toHexString(), group(1).groupId.toHexString()].sort());
    assert.equal(sectionsOf(await as.call(office.cluster.dealerA, 'GET', across('rivenditore'))).dealers, undefined);
    await ctx.databases.common().collection('groups').updateOne({ _id: group(1).groupId }, { $set: { status: false } });
    try {
      const visibleToDealer = sectionsOf(await as.call(office.cluster.dealerA, 'GET', across('group-00')))['groups']?.items.map((item) => item['id']) ?? [];
      const visibleToPlatform = sectionsOf(await as.call(office.cluster.psa, 'GET', across('group-00')))['groups']!.items.map((item) => item['id']);
      assert.ok(!visibleToDealer.includes(group(1).groupId.toHexString()));
      assert.ok(visibleToPlatform.includes(group(1).groupId.toHexString()));
    } finally {
      await ctx.databases.common().collection('groups').updateOne({ _id: group(1).groupId }, { $set: { status: true } });
    }
  });

  it('answers a dealer that has no group with nothing at all', async () => {
    const lonely = await addUser(ctx, office, { role: 'D', groupId: null, dealerId: null });
    for (const q of ['fixtureville', 'company', 'user-0', 'group', lonely.name]) {
      const reply = await as.call(lonely.id, 'GET', across(q));
      assert.equal(reply.status, 200, q);
      assert.deepEqual(reply.body.data.sections, [], q);
    }
  });

  it('refuses every role that is neither the platform nor a dealer', async () => {
    for (const actor of [group(0).sa, group(0).ca, group(0).pa]) {
      const reply = await as.call(actor, 'GET', across('group'));
      assert.deepEqual(as.failure(reply), { status: 403, code: 'FORBIDDEN', details: undefined });
    }
  });
});

describe('global search: the query', () => {
  const rejected = async (query: string): Promise<void> => {
    for (const target of [path(0, 'x').split('?')[0]! + query, `/search${query}`]) {
      const actor = target.startsWith('/groups') ? group(0).sa : office.cluster.psa;
      const reply = await as.call(actor, 'GET', target);
      assert.equal(reply.status, 422, `${target} -> ${String(reply.status)}`);
      assert.equal(reply.body.error.code, 'VALIDATION_ERROR');
      assert.equal(JSON.stringify(reply.body).includes('SECRETTEXT'), false);
    }
  };

  it('answers 422 for a missing, short, long, control or unknown-parameter query, and never echoes the text', async () => {
    await rejected('');
    await rejected('?q=a');
    await rejected(`?q=${'SECRETTEXT'.padEnd(65, 'x')}`);
    await rejected('?q=SECRETTEXT%00');
    await rejected('?q=SECRETTEXT%E2%80%AEx');
    await rejected('?q=SECRETTEXT&other=1');
    await rejected('?q=SECRETTEXT&q=SECRETTEXT');
    await rejected('?q=%20a%20');
  });

  it('answers 422 for an operator or a nested value in place of the text', async () => {
    await rejected('?q[$ne]=SECRETTEXT');
    await rejected('?q[$gt]=');
    await rejected('?q[a][b]=SECRETTEXT');
  });

  it('matches a text literally on both routes: no pattern of a regular expression finds anything', async () => {
    for (const q of ['.*', 'a|b', '(a', '[a-z]+', '^C0', 'C00.', '\\w+', 'ro.si']) {
      assert.deepEqual((await as.call(group(0).sa, 'GET', path(0, q))).body.data, { sections: [], partial: [] }, q);
      assert.deepEqual((await as.call(office.cluster.psa, 'GET', across(q))).body.data, { sections: [], partial: [] }, q);
    }
  });

  it('accepts two characters after the trim and sixty-four of them', async () => {
    assert.equal((await as.call(group(0).sa, 'GET', `${path(0, '  ab  ')}`)).status, 200);
    assert.equal((await as.call(group(0).sa, 'GET', path(0, 'x'.repeat(64)))).status, 200);
  });
});

describe('global search: rate limit', () => {
  /** The buckets of the limits exceeded since the entry `mark` of the activity log. */
  const exceeded = (mark: number): unknown[] => office.activity.entries.slice(mark).filter((entry) => entry.action === 'rateLimit.exceeded').map((entry) => entry.metadata?.['bucket']);

  it('answers 429 from the sixty-first request of the same user, with its own bucket', async () => {
    const full = { r: true, w: true };
    const user = await addUser(ctx, office, { permissions: legacyPermissions({ status: true, modules: Object.fromEntries(LEGACY_MODULE_NAMES.map((name) => [name, name === 'logs' ? { r: true } : full])) }) });
    let last = 200;
    const mark = office.activity.entries.length;
    for (let index = 0; index < SEARCH_REQUESTS_PER_MINUTE; index += 1) {
      last = (await as.call(user.id, 'GET', path(0, 'espresso'))).status;
      assert.equal(last, 200);
    }
    const limited = await as.call(user.id, 'GET', path(0, 'espresso'));
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after') !== null);
    assert.deepEqual(exceeded(mark), ['search:user']);
    assert.equal((await as.call(group(0).sa, 'GET', path(0, 'espresso'))).status, 200);
  });

  it('limits the search across groups with the same bucket', async () => {
    const dealer = await addUser(ctx, office, { role: 'D', groupId: null, dealerId: null });
    const mark = office.activity.entries.length;
    for (let index = 0; index < SEARCH_REQUESTS_PER_MINUTE; index += 1) {
      assert.equal((await as.call(dealer.id, 'GET', across('group'))).status, 200);
    }
    const limited = await as.call(dealer.id, 'GET', across('group'));
    assert.deepEqual(as.failure(limited), { status: 429, code: 'RATE_LIMITED', details: undefined });
    assert.ok(limited.headers.get('retry-after') !== null);
    assert.deepEqual(exceeded(mark), ['search:user']);
  });
});

describe('global search: the store key', () => {
  it('is refused to the server of a point of sale on the search of a group, and the search across groups does not take it either', async () => {
    const other = await openTestDatabases();
    const world = await startStoreWorld(other);
    try {
      const key = await world.activate(world.group(0).ownPlaceId);
      const own = `/groups/${world.group(0).groupId.toHexString()}/search?q=espresso`;
      for (const target of [own, '/search?q=espresso']) {
        const reply = await world.asStore(key.key, 'GET', target);
        assert.equal(reply.status, 403, target);
        assert.equal(reply.body.data, undefined, target);
      }
    } finally {
      await world.office.close();
      await other.cleanup();
    }
  });
});
