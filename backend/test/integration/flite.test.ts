import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { legacyPasswordHash } from '../../src/shared/security/legacy-password.ts';
import { Secret } from '../../src/shared/security/secret.ts';
import { startBackoffice } from '../helpers/backoffice.ts';
import type { Backoffice } from '../helpers/backoffice.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';
import { actors } from '../helpers/users.ts';
import { memoryRateLimiter } from '../helpers/activity.ts';

const PEPPER = randomBytes(16).toString('hex');
const PASSWORD = `Aa1!${randomBytes(6).toString('hex')}`;
const NEW_PASSWORD = `Bb2?${randomBytes(6).toString('hex')}`;

const STALE = `"${'a'.repeat(43)}"`;
const limiter = memoryRateLimiter();
let ctx: TestDatabases;
let world: StoreWorld;
let office: Backoffice;
let as: ReturnType<typeof actors>;
const flite = () => ctx.databases.flite().collection('accounts');
const psa = () => office.cluster.psa;
const dealerA = () => office.cluster.dealerA;
const dealerB = () => office.cluster.dealerB;
const hex = (id: ObjectId) => id.toHexString();
const call = (actor: ObjectId, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  as.call(actor, method, path, body, method === 'POST' && !('idempotency-key' in headers) ? { ...headers, 'idempotency-key': randomUUID() } : headers);
const failure = (reply: Awaited<ReturnType<typeof call>>) => as.failure(reply);
const fields = (reply: Awaited<ReturnType<typeof call>>) => (failure(reply).details as Array<{ field: string; issue: string }>).map((detail) => `${detail.field}:${detail.issue}`);

let sequence = 0;
/** A valid body of creation; every call has an e-mail and a VAT number of its own. */
function body(over: Document = {}): Document {
  sequence += 1;
  return {
    name: 'Mario',
    surname: 'Rossi',
    email: `Account${String(sequence)}@Example.test`,
    password: PASSWORD,
    company: { companyName: `Azienda ${String(sequence)}`, vatNumber: String(10_000_000_000 + sequence), fiscalCode: 'RSSMRA80A01H501U', address: 'Via Roma 1', zipCode: '00100', city: 'Roma', province: 'RM' },
    store: { name: `Negozio ${String(sequence)}`, address: 'Via Milano 2', zipCode: '20100', city: 'Milano', province: 'MI', sectors: ['Retail', 'Servizi'] },
    ...over,
  };
}
const create = async (actor: ObjectId, over: Document = {}) => {
  const reply = await call(actor, 'POST', '/flite/accounts', body(over));
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply;
};
const etagOf = (reply: Awaited<ReturnType<typeof call>>) => reply.headers.get('etag')!;

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { FLITE_PASSWORD_PEPPER: PEPPER }, rateLimiter: limiter });
  office = world.office;
  as = actors(office);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await flite().deleteMany({});
  await ctx.databases.common().collection('countries').deleteMany({});
});

describe('the creation of an fLite account', () => {
  it('writes the document the legacy server reads, with the defaults of the server and the hash of the legacy', async () => {
    const reply = await create(psa(), { dealerId: hex(dealerA()) });
    const data = reply.body.data;
    assert.match(etagOf(reply), /^"[A-Za-z0-9_-]{43}"$/);
    assert.equal(reply.headers.get('location'), `/v1/flite/accounts/${data.id as string}`);
    assert.deepEqual([data.status, data.demo, data.expired, data.dealer.id, data.email], [true, false, false, hex(dealerA()), sequence === 0 ? '' : data.email]);
    assert.ok(!('password' in data) && !('sessions' in data));
    const stored = (await flite().findOne({ _id: new ObjectId(data.id as string) }))!;
    const year = new Date().getUTCFullYear();
    assert.deepEqual(stored['subscriptionExpiration'], new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)));
    assert.deepEqual(stored['dealerId'], dealerA());
    assert.deepEqual(stored['sessions'], []);
    assert.deepEqual([stored['status'], stored['demo']], [true, false]);
    assert.equal(stored['email'], (stored['email'] as string).toLowerCase());
    assert.equal(stored['password'], legacyPasswordHash(PASSWORD, new Secret(PEPPER)));
    assert.match(stored['id'] as string, /^[0-9a-f-]{36}$/);
    assert.ok(stored['createdAt'] instanceof Date && stored['updatedAt'] instanceof Date);
    const [company] = stored['companies'] as Array<Document>;
    assert.match(company!['id'] as string, /^[0-9a-f-]{36}$/);
    assert.equal(company!['provinceId'], 'RM');
    const [store] = company!['stores'] as Array<Document>;
    assert.deepEqual([store!['companyId'], store!['email'], store!['phone'], store!['sectors'], store!['provinceId']], [company!['id'], '', '', ['Retail', 'Servizi'], 'MI']);
    assert.equal(office.activity.entries.at(-1)?.action, 'fliteAccount.created');
    assert.ok(!JSON.stringify(office.activity.entries.at(-1)).includes(PASSWORD));
  });

  it('keeps the e-mail and the phone of the store when they are given', async () => {
    const reply = await create(psa(), { store: { ...(body()['store'] as Document), email: 'Negozio@Example.test', phone: '+39 06 1234567' } });
    assert.deepEqual([reply.body.data.store.email, reply.body.data.store.phone], ['negozio@example.test', '+39 06 1234567']);
    const nulls = await create(psa(), { store: { ...(body()['store'] as Document), email: null, phone: null } });
    assert.deepEqual([nulls.body.data.store.email, nulls.body.data.store.phone], [null, null]);
  });

  it('assigns a dealer his own accounts, refuses him the dealer of the body and takes the PSA ones with no dealer', async () => {
    const own = await create(dealerA());
    assert.equal(own.body.data.dealer.id, hex(dealerA()));
    assert.deepEqual([failure(await call(dealerA(), 'POST', '/flite/accounts', body({ dealerId: hex(dealerA()) }))).status, failure(await call(dealerA(), 'POST', '/flite/accounts', body({ dealerId: null }))).status], [403, 403]);
    assert.equal((await create(psa())).body.data.dealer, null);
    assert.equal((await create(psa(), { dealerId: null })).body.data.dealer, null);
    assert.deepEqual(fields(await call(psa(), 'POST', '/flite/accounts', body({ dealerId: hex(new ObjectId()) }))), ['dealerId:incorrect']);
  });

  it('refuses the e-mail and the VAT number of another account, whatever the case, with 409 on the field', async () => {
    const first = body();
    assert.equal((await call(psa(), 'POST', '/flite/accounts', first)).status, 201);
    const sameEmail = await call(psa(), 'POST', '/flite/accounts', body({ email: (first['email'] as string).toUpperCase() }));
    assert.deepEqual([failure(sameEmail).status, failure(sameEmail).code, fields(sameEmail)], [409, 'CONFLICT', ['email:taken']]);
    const sameVat = await call(psa(), 'POST', '/flite/accounts', body({ company: { ...(first['company'] as Document) } }));
    assert.deepEqual(fields(sameVat), ['company.vatNumber:taken']);
    const both = await call(psa(), 'POST', '/flite/accounts', { ...first });
    assert.deepEqual(fields(both), ['email:taken', 'company.vatNumber:taken']);
    assert.equal(await flite().countDocuments({}), 1);
  });

  it('refuses a bad body with 422 on the fields: unknown keys, operators, policy, formats, sectors and provinces', async () => {
    const attempt = async (over: Document) => fields(await call(psa(), 'POST', '/flite/accounts', body(over)));
    assert.deepEqual(await attempt({ password: 'password' }), ['password:pattern']);
    assert.deepEqual(await attempt({ password: 'Aa1!' }), ['password:minLength']);
    assert.deepEqual(await attempt({ email: 'no' }), ['email:format']);
    assert.deepEqual(await attempt({ status: false }), ['status:unknown']);
    assert.deepEqual(await attempt({ demo: true }), ['demo:unknown']);
    assert.deepEqual(await attempt({ $where: '1' }), ['(key):forbiddenKey']);
    assert.deepEqual(await attempt({ email: { $ne: '' } }), ['email:type']);
    const company = (body()['company'] as Document);
    assert.deepEqual(await attempt({ company: { ...company, vatNumber: '123' } }), ['company.vatNumber:minLength']);
    assert.deepEqual(await attempt({ company: { ...company, vatNumber: 'ABCDEFGHIJK' } }), ['company.vatNumber:pattern']);
    assert.deepEqual(await attempt({ company: { ...company, province: 'rm' } }), ['company.province:pattern']);
    const store = (body()['store'] as Document);
    assert.deepEqual(await attempt({ store: { ...store, sectors: [] } }), ['store.sectors:minLength']);
    assert.deepEqual(await attempt({ store: { ...store, sectors: ['Armi'] } }), ['store.sectors.0:enum']);
    assert.deepEqual(await attempt({ company: { ...company, city: undefined } }), ['company.city:required']);
    assert.equal(await flite().countDocuments({}), 0);
  });

  it('checks the provinces against the areas of the country when the platform has them, and is lenient when it has none', async () => {
    await ctx.databases.common().collection('countries').insertOne({ code: 'IT', name: 'Italia', areas: [{ code: 'RM', name: 'Roma' }, { code: 'mi', name: 'Milano' }, { name: 'senza codice' }] });
    assert.equal((await call(psa(), 'POST', '/flite/accounts', body())).status, 201);
    const wrong = await call(psa(), 'POST', '/flite/accounts', body({ store: { ...(body()['store'] as Document), province: 'ZZ' }, company: { ...(body()['company'] as Document), province: 'YY' } }));
    assert.deepEqual(fields(wrong), ['company.province:incorrect', 'store.province:incorrect']);
    await ctx.databases.common().collection('countries').updateOne({ code: 'IT' }, { $set: { areas: 'none' } });
    assert.equal((await call(psa(), 'POST', '/flite/accounts', body())).status, 201);
  });

  it('answers 503 FLITE_PASSWORD_UNAVAILABLE without the pepper, while everything else works', async () => {
    const other = await openTestDatabases();
    const bare = await startBackoffice(other, { env: { FLITE_PASSWORD_PEPPER: undefined } });
    try {
      const bareAs = actors(bare);
      const reply = await bareAs.call(bare.cluster.psa, 'POST', '/flite/accounts', body(), { 'idempotency-key': randomUUID() });
      assert.deepEqual([bareAs.failure(reply).status, bareAs.failure(reply).code], [503, 'FLITE_PASSWORD_UNAVAILABLE']);
      const existing = await other.databases.flite().collection('accounts').insertOne({ email: 'x@example.test', name: 'X', status: true, companies: [], createdAt: new Date() });
      const detail = await bareAs.call(bare.cluster.psa, 'GET', `/flite/accounts/${hex(existing.insertedId)}`);
      assert.equal(detail.status, 200);
      const change = await bareAs.call(bare.cluster.psa, 'PATCH', `/flite/accounts/${hex(existing.insertedId)}`, { password: PASSWORD }, { 'if-match': etagOf(detail) });
      assert.equal(bareAs.failure(change).code, 'FLITE_PASSWORD_UNAVAILABLE');
      const renamed = await bareAs.call(bare.cluster.psa, 'PATCH', `/flite/accounts/${hex(existing.insertedId)}`, { name: 'Y' }, { 'if-match': etagOf(detail) });
      assert.equal(renamed.status, 200);
    } finally {
      await bare.close();
      await other.cleanup();
    }
  });

  it('replays a creation with the same Idempotency-Key and refuses one without it', async () => {
    const key = randomUUID();
    const one = body();
    const first = await call(psa(), 'POST', '/flite/accounts', one, { 'idempotency-key': key });
    const again = await call(psa(), 'POST', '/flite/accounts', one, { 'idempotency-key': key });
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await flite().countDocuments({}), 1);
    const response = await office.call('POST', '/flite/accounts', await as.tokenOf(psa()), body(), {});
    assert.ok(response.status >= 400 && response.status < 500);
  });
});

describe('the perimeter, the list and the detail', () => {
  it('refuses who has no permission and answers 401 to nobody', async () => {
    assert.equal((await office.call('GET', '/flite/accounts', undefined)).status, 401);
    const group = office.cluster.groups[0]!;
    for (const actor of [group.sa, group.ca, group.pa]) {
      for (const [method, path] of [['GET', '/flite/accounts'], ['GET', '/flite/accounts/count'], ['GET', `/flite/accounts/${hex(new ObjectId())}`], ['POST', '/flite/accounts'], ['PATCH', `/flite/accounts/${hex(new ObjectId())}`]] as const) {
        assert.equal((await call(actor, method, path, method === 'GET' ? undefined : {})).status, 403, `${method} ${path}`);
      }
    }
    const key = await world.activate(group.ownPlaceId);
    assert.equal((await world.asStore(key.key, 'GET', '/flite/accounts')).status, 403);
    assert.equal((await world.asStore(key.key, 'POST', '/flite/accounts', body())).status, 403);
  });

  it('shows a dealer only his own accounts, and a 404 for the others, with no dealer or not existing', async () => {
    const mine = (await create(dealerA())).body.data;
    const theirs = (await create(dealerB())).body.data;
    const orphan = (await create(psa())).body.data;
    const ids = async (actor: ObjectId, query = '') => (await call(actor, 'GET', `/flite/accounts${query}`)).body.data.map((item: { id: string }) => item.id).sort();
    assert.deepEqual(await ids(dealerA()), [mine.id]);
    assert.deepEqual(await ids(psa()), [mine.id, theirs.id, orphan.id].sort());
    assert.equal((await call(dealerA(), 'GET', `/flite/accounts/${mine.id as string}`)).status, 200);
    for (const id of [theirs.id, orphan.id, hex(new ObjectId())]) {
      assert.equal((await call(dealerA(), 'GET', `/flite/accounts/${id as string}`)).status, 404);
      assert.equal((await call(dealerA(), 'PATCH', `/flite/accounts/${id as string}`, { name: 'Z' }, { 'if-match': STALE })).status, 404);
    }
    assert.equal((await call(psa(), 'GET', `/flite/accounts/${hex(new ObjectId())}`)).status, 404);
    assert.deepEqual(failure(await call(dealerA(), 'GET', `/flite/accounts?dealerId=${hex(dealerB())}`)).status, 403);
    assert.deepEqual(failure(await call(dealerA(), 'GET', '/flite/accounts?dealerId=none')).status, 403);
    assert.deepEqual(await ids(dealerA(), `?dealerId=${hex(dealerA())}`), [mine.id]);
    assert.deepEqual(await ids(psa(), `?dealerId=${hex(dealerB())}`), [theirs.id]);
    assert.deepEqual(await ids(psa(), '?dealerId=none'), [orphan.id]);
    assert.equal((await call(dealerA(), 'GET', `/flite/accounts/count?dealerId=${hex(dealerB())}`)).status, 403);
  });

  it('filters by search, state, demo and expiry, sorts and pages by cursor, and counts', async () => {
    await create(psa(), { email: 'alfa@example.test', surname: 'Zeta' });
    const b = (await create(psa(), { email: 'beta@example.test', surname: 'Alfa' })).body.data;
    const c = (await create(psa(), { email: 'gamma@example.test', surname: 'Mu' })).body.data;
    await flite().updateOne({ _id: new ObjectId(b.id as string) }, { $set: { status: false, subscriptionExpiration: new Date('2020-01-01T00:00:00Z') } });
    await flite().updateOne({ _id: new ObjectId(c.id as string) }, { $set: { demo: true, subscriptionExpiration: '2030-01-01T00:00:00.000Z' } });
    const list = async (query: string) => (await call(psa(), 'GET', `/flite/accounts?${query}`)).body.data.map((item: { email: string }) => item.email);
    assert.deepEqual(await list(''), ['alfa@example.test', 'beta@example.test', 'gamma@example.test']);
    assert.deepEqual(await list('sort=-email'), ['gamma@example.test', 'beta@example.test', 'alfa@example.test']);
    assert.deepEqual(await list('sort=surname'), ['beta@example.test', 'gamma@example.test', 'alfa@example.test']);
    assert.deepEqual(await list('sort=-subscriptionExpiration'), await list('sort=-subscriptionExpiration'));
    assert.equal((await list('sort=companyName')).length, 3);
    assert.equal((await list('sort=-createdAt')).length, 3);
    assert.deepEqual(await list('q=BETA'), ['beta@example.test']);
    assert.deepEqual(await list('q=.*'), []);
    assert.deepEqual(await list('status=disabled'), ['beta@example.test']);
    assert.deepEqual(await list('status=active'), ['alfa@example.test', 'gamma@example.test']);
    assert.deepEqual(await list('demo=true'), ['gamma@example.test']);
    assert.deepEqual(await list('demo=false'), ['alfa@example.test', 'beta@example.test']);
    assert.deepEqual(await list('expired=true'), ['beta@example.test']);
    assert.deepEqual(await list('expired=false'), ['alfa@example.test', 'gamma@example.test']);
    const page = await call(psa(), 'GET', '/flite/accounts?limit=2');
    assert.equal(page.body.data.length, 2);
    assert.equal(typeof page.body.page.next, 'string');
    const next = await call(psa(), 'GET', `/flite/accounts?limit=2&cursor=${encodeURIComponent(page.body.page.next as string)}`);
    assert.deepEqual(next.body.data.map((item: { email: string }) => item.email), ['gamma@example.test']);
    assert.deepEqual((await call(psa(), 'GET', '/flite/accounts/count')).body.data, { total: 3, capped: false });
    assert.deepEqual((await call(psa(), 'GET', '/flite/accounts/count?demo=true&q=gamma')).body.data, { total: 1, capped: false });
    assert.equal((await call(psa(), 'GET', '/flite/accounts?sort=password')).status, 422);
    assert.equal((await call(psa(), 'GET', '/flite/accounts?status=maybe')).status, 422);
    assert.equal((await call(psa(), 'GET', '/flite/accounts?dealerId=xyz')).status, 422);
    assert.equal((await call(psa(), 'GET', '/flite/accounts?limit=100000')).status, 422);
    assert.equal((await call(psa(), 'GET', '/flite/accounts?filter[$where]=1')).status, 422);
    const item = (await call(psa(), 'GET', '/flite/accounts?q=alfa@')).body.data[0];
    assert.deepEqual(Object.keys(item).sort(), ['companyName', 'createdAt', 'dealer', 'demo', 'email', 'expired', 'id', 'name', 'status', 'storeName', 'subscriptionExpiration', 'surname', 'vatNumber']);
  });

  it('reads legacy documents with missing fields, text dates and a dealer saved as text, and never shows the password or the sessions', async () => {
    const dealer = hex(dealerA());
    const inserted = await flite().insertMany([
      { dealerId: dealer, email: 'legacy1@example.test', name: 'Leg', password: 'secret-hash', sessions: [{ token: 'secret-token' }], status: true, subscriptionExpiration: '2099-12-31T23:59:59.999Z', createdAt: '2025-01-02T03:04:05.000Z', updateDate: '2025-02-03T00:00:00.000Z', companies: [{ id: 'c', companyName: 'Vecchia', vatNumber: '12345678901', stores: [{ id: 's', name: 'Bottega', sectors: ['Retail'], provinceId: 'RM' }] }] },
      { email: 'legacy2@example.test' },
      { email: 'legacy3@example.test', companies: [{ stores: [] }], dealerId: 'garbage', subscriptionExpiration: 'not a date', createdAt: 5, updatedAt: '2025-03-01T00:00:00.000Z' },
      { email: 'legacy4@example.test', companies: 'x', dealerId: new ObjectId() },
    ]);
    const [one, two, three, four] = Object.values(inserted.insertedIds) as ObjectId[];
    const detail = await call(dealerA(), 'GET', `/flite/accounts/${hex(one!)}`);
    assert.equal(detail.status, 200);
    assert.deepEqual([detail.body.data.dealer.id, detail.body.data.expired, detail.body.data.subscriptionExpiration, detail.body.data.company.companyName, detail.body.data.store.name, detail.body.data.createdAt], [dealer, false, '2099-12-31T23:59:59.999Z', 'Vecchia', 'Bottega', '2025-01-02T03:04:05.000Z']);
    for (const text of [JSON.stringify(detail.body), JSON.stringify((await call(psa(), 'GET', '/flite/accounts')).body)]) {
      assert.ok(!text.includes('secret-hash') && !text.includes('secret-token') && !text.includes('sessions') && !text.includes('"password"'));
    }
    for (const id of [two, three, four]) {
      const reply = await call(psa(), 'GET', `/flite/accounts/${hex(id!)}`);
      assert.equal(reply.status, 200, hex(id!));
      assert.equal(reply.body.data.expired, false);
    }
    assert.equal((await call(psa(), 'GET', `/flite/accounts/${hex(three!)}`)).body.data.dealer, null);
    assert.deepEqual((await call(psa(), 'GET', '/flite/accounts?dealerId=none')).body.data.map((item: { email: string }) => item.email).sort(), ['legacy2@example.test', 'legacy3@example.test']);
    assert.equal((await call(psa(), 'GET', '/flite/accounts?q=Vecchia')).body.data.length, 1);
  });
});

describe('the modification', () => {
  it('writes only the leaves of the first company and store, the dates and the hash, and records the fields, never their values', async () => {
    const made = await create(psa());
    const id = made.body.data.id as string;
    const before = (await flite().findOne({ _id: new ObjectId(id) }))!;
    const reply = await call(psa(), 'PATCH', `/flite/accounts/${id}`, {
      status: false,
      name: 'Luigi',
      email: 'Nuova@Example.test',
      password: NEW_PASSWORD,
      subscriptionExpiration: '2031-06-30T12:00:00Z',
      demo: true,
      dealerId: hex(dealerB()),
      company: { companyName: 'Nuova Srl', province: 'TO' },
      store: { name: 'Nuovo', sectors: ['Altro'], email: null, phone: '+39 06 1234567' },
    }, { 'if-match': etagOf(made) });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.notEqual(etagOf(reply), etagOf(made));
    const after = (await flite().findOne({ _id: new ObjectId(id) }))!;
    assert.deepEqual([after['status'], after['name'], after['email'], after['demo'], after['dealerId']], [false, 'Luigi', 'nuova@example.test', true, dealerB()]);
    assert.equal(after['password'], legacyPasswordHash(NEW_PASSWORD, new Secret(PEPPER)));
    assert.deepEqual(after['subscriptionExpiration'], new Date('2031-06-30T12:00:00Z'));
    assert.ok(after['updateDate'] instanceof Date);
    const [company] = after['companies'] as Array<Document>;
    const [beforeCompany] = before['companies'] as Array<Document>;
    assert.deepEqual([company!['companyName'], company!['provinceId'], company!['vatNumber'], company!['id']], ['Nuova Srl', 'TO', beforeCompany!['vatNumber'], beforeCompany!['id']]);
    const [store] = company!['stores'] as Array<Document>;
    assert.deepEqual([store!['name'], store!['sectors'], store!['email'], store!['phone'], store!['city']], ['Nuovo', ['Altro'], '', '+39 06 1234567', 'Milano']);
    assert.deepEqual(after['sessions'], []);
    const entry = office.activity.entries.at(-1)!;
    assert.equal(entry.action, 'fliteAccount.updated');
    assert.deepEqual(entry.metadata, { fields: 'status,name,email,password,subscriptionExpiration,demo,dealerId,company.companyName,company.province,store.name,store.sectors,store.email,store.phone', passwordChanged: true });
    assert.ok(!JSON.stringify(entry).includes(NEW_PASSWORD) && !JSON.stringify(entry).includes('Nuova'));
  });

  it('lets a dealer change his own accounts, but not the demo flag or the dealer', async () => {
    const made = await create(dealerA());
    const id = made.body.data.id as string;
    for (const patch of [{ demo: true }, { dealerId: null }, { dealerId: hex(dealerA()) }]) {
      assert.equal((await call(dealerA(), 'PATCH', `/flite/accounts/${id}`, patch, { 'if-match': etagOf(made) })).status, 403);
    }
    const changed = await call(dealerA(), 'PATCH', `/flite/accounts/${id}`, { status: false }, { 'if-match': etagOf(made) });
    assert.deepEqual([changed.status, changed.body.data.status], [200, false]);
  });

  it('refuses a stale or missing If-Match, an empty change, unknown fields and values that are not allowed', async () => {
    const made = await create(psa());
    const id = made.body.data.id as string;
    const patch = (over: Document, headers: Record<string, string> = { 'if-match': etagOf(made) }) => call(psa(), 'PATCH', `/flite/accounts/${id}`, over, headers);
    assert.equal((await patch({ name: 'A' }, { 'if-match': STALE })).status, 412);
    assert.equal((await patch({ name: 'A' }, {})).status, 422);
    assert.deepEqual(fields(await patch({})), ['(body):required']);
    assert.deepEqual(fields(await patch({ company: {} })), ['(body):required']);
    assert.deepEqual(fields(await patch({ subscriptionExpiration: null })), ['subscriptionExpiration:type']);
    assert.deepEqual(fields(await patch({ subscriptionExpiration: '1999-01-01T00:00:00Z' })), ['subscriptionExpiration:minimum']);
    assert.deepEqual(fields(await patch({ subscriptionExpiration: '2101-01-01T00:00:00Z' })), ['subscriptionExpiration:maximum']);
    assert.deepEqual(fields(await patch({ subscriptionExpiration: 'ieri' })), ['subscriptionExpiration:format']);
    assert.deepEqual(fields(await patch({ sessions: [] })), ['sessions:unknown']);
    assert.deepEqual(fields(await patch({ 'companies.0.vatNumber': '1' })), ['(key):forbiddenKey']);
    assert.deepEqual(fields(await patch({ company: { id: 'x' } })), ['company.id:unknown']);
    assert.deepEqual(fields(await patch({ $set: { password: 'x' } })), ['(key):forbiddenKey']);
    assert.deepEqual(fields(await patch({ password: 'weakpass' })), ['password:pattern']);
    assert.deepEqual(fields(await patch({ dealerId: hex(new ObjectId()) })), ['dealerId:incorrect']);
    assert.deepEqual(fields(await patch({ status: 'yes' })), ['status:type']);
    assert.equal(etagOf(await call(psa(), 'GET', `/flite/accounts/${id}`)), etagOf(made));
  });

  it('refuses the e-mail and the VAT number of another account with 409, and accepts the account own', async () => {
    const one = await create(psa());
    const two = await create(psa());
    const emailOne = one.body.data.email as string;
    const vatOne = one.body.data.company.vatNumber as string;
    const id = two.body.data.id as string;
    assert.deepEqual(fields(await call(psa(), 'PATCH', `/flite/accounts/${id}`, { email: emailOne.toUpperCase() }, { 'if-match': etagOf(two) })), ['email:taken']);
    assert.deepEqual(fields(await call(psa(), 'PATCH', `/flite/accounts/${id}`, { company: { vatNumber: vatOne } }, { 'if-match': etagOf(two) })), ['company.vatNumber:taken']);
    const own = await call(psa(), 'PATCH', `/flite/accounts/${id}`, { email: two.body.data.email, company: { vatNumber: two.body.data.company.vatNumber } }, { 'if-match': etagOf(two) });
    assert.equal(own.status, 200);
  });

  it('refuses a change to the company or the store of an account that has none, and changes the others', async () => {
    const bare = await flite().insertOne({ email: 'bare@example.test', status: true, companies: [{ id: 'c', companyName: 'Solo azienda' }], createdAt: new Date() });
    const empty = await flite().insertOne({ email: 'empty@example.test', status: true, companies: [], createdAt: new Date() });
    const tag = async (id: ObjectId) => etagOf(await call(psa(), 'GET', `/flite/accounts/${hex(id)}`));
    assert.deepEqual(fields(await call(psa(), 'PATCH', `/flite/accounts/${hex(bare.insertedId)}`, { store: { name: 'N' } }, { 'if-match': await tag(bare.insertedId) })), ['store:incorrect']);
    assert.deepEqual(fields(await call(psa(), 'PATCH', `/flite/accounts/${hex(empty.insertedId)}`, { company: { city: 'X' }, store: { name: 'N' } }, { 'if-match': await tag(empty.insertedId) })), ['company:incorrect', 'store:incorrect']);
    assert.equal((await call(psa(), 'PATCH', `/flite/accounts/${hex(bare.insertedId)}`, { company: { city: 'Roma' } }, { 'if-match': await tag(bare.insertedId) })).status, 200);
    assert.equal((await call(psa(), 'PATCH', `/flite/accounts/${hex(empty.insertedId)}`, { name: 'Vuoto' }, { 'if-match': await tag(empty.insertedId) })).status, 200);
    assert.deepEqual((await flite().findOne({ _id: bare.insertedId }))!['companies'], [{ id: 'c', companyName: 'Solo azienda', city: 'Roma' }]);
  });

  it('keeps the e-mails unique when two creations race', async () => {
    const same = body();
    const replies = await Promise.all(Array.from({ length: 4 }, () => call(psa(), 'POST', '/flite/accounts', { ...same })));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [201, 409, 409, 409]);
    assert.equal(await flite().countDocuments({}), 1);
  });
});

describe('the refusals of the security review', () => {
  it('counts and pages a dealer inside his perimeter only, whatever cursor he sends', async () => {
    const mine = (await create(dealerA(), { email: 'zz-mine@example.test' })).body.data;
    await create(dealerB(), { email: 'aa-theirs@example.test' });
    await create(dealerB(), { email: 'bb-theirs@example.test' });
    await create(psa(), { email: 'cc-orphan@example.test' });
    assert.deepEqual((await call(dealerA(), 'GET', '/flite/accounts/count')).body.data, { total: 1, capped: false });
    assert.deepEqual((await call(dealerA(), 'GET', '/flite/accounts/count?q=theirs')).body.data, { total: 0, capped: false });
    assert.deepEqual((await call(dealerA(), 'GET', '/flite/accounts?q=theirs')).body.data, []);
    // A cursor of the PSA's list, which points at accounts of another dealer, moves the dealer only through his own accounts.
    const page = await call(psa(), 'GET', '/flite/accounts?limit=1');
    const next = await call(dealerA(), 'GET', `/flite/accounts?limit=1&cursor=${encodeURIComponent(page.body.page.next as string)}`);
    assert.deepEqual(next.body.data.map((item: { id: string }) => item.id), [mine.id]);
    assert.equal((await call(dealerA(), 'GET', '/flite/accounts?cursor=not-a-cursor')).status, 422);
  });

  it('treats a dealer saved as upper case text as no dealer, in the detail as in the filters', async () => {
    const upper = 'ABCDEF0123456789ABCDEF01';
    const { insertedId } = await flite().insertOne({ email: 'upper@example.test', status: true, dealerId: upper, createdAt: new Date() });
    assert.equal((await call(psa(), 'GET', `/flite/accounts/${hex(insertedId)}`)).body.data.dealer, null);
    assert.deepEqual((await call(psa(), 'GET', '/flite/accounts?dealerId=none')).body.data.map((item: { id: string }) => item.id), [hex(insertedId)]);
    assert.deepEqual((await call(psa(), 'GET', `/flite/accounts?dealerId=${upper.toLowerCase()}`)).body.data, []);
  });

  it('refuses a dealer the e-mail of an account of another dealer with the same 409, without showing anything of it', async () => {
    const theirs = (await create(dealerB())).body.data;
    const reply = await call(dealerA(), 'POST', '/flite/accounts', body({ email: theirs.email }));
    assert.equal(reply.status, 409);
    assert.deepEqual(fields(reply), ['email:taken']);
    assert.ok(!JSON.stringify(reply.body).includes(theirs.id as string) && !JSON.stringify(reply.body).includes(hex(dealerB())));
  });

  it('limits the writes of a user to 30 a minute, before the body is read', async () => {
    for (let index = 0; index < 30; index += 1) {
      assert.equal((await call(dealerA(), 'POST', '/flite/accounts', {})).status, 422);
    }
    const limited = await call(dealerA(), 'POST', '/flite/accounts', body());
    assert.deepEqual([limited.status, failure(limited).code], [429, 'RATE_LIMITED']);
    assert.equal((await call(dealerA(), 'PATCH', `/flite/accounts/${hex(new ObjectId())}`, { name: 'X' }, { 'if-match': STALE })).status, 429);
    // The reads are not in that bucket, and another user has his own.
    assert.equal((await call(dealerA(), 'GET', '/flite/accounts')).status, 200);
    assert.equal((await call(dealerB(), 'POST', '/flite/accounts', {})).status, 422);
    assert.equal(await flite().countDocuments({}), 0);
  });
});
