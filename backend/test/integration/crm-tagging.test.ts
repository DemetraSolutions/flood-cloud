import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { legacyContact } from '../helpers/contacts.ts';
import { crmBase, crmMatrix, crmPerimeterUser, crmUser, etagOf, hex, rotating, single, startCrmWorld, visitsFilter } from '../helpers/crm-world.ts';
import type { Answer, CrmWorld, Rotating } from '../helpers/crm-world.ts';
import type { SeenStatsRequest, StatsReply } from '../helpers/fake-stats.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';

let main: CrmWorld;
let sa: Rotating;
let group: ReturnType<CrmWorld['world']['group']>;

const base = (resource: string, index = 0): string => crmBase(main, resource, index);
const db = (name: string, index = 0) => main.ctx.databases.group(main.world.group(index).groupId, 'cluster0').collection(name);
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const errors = (answer: Pick<Answer, 'body'>): Array<[string, string]> => (answer.body?.error?.details ?? []).map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);
const refused = (answer: Pick<Answer, 'status' | 'body'> & { text?: string }, ...details: Array<[string, string]>): void => {
  assert.equal(answer.status, 422, JSON.stringify(answer.body));
  assert.deepEqual(errors(answer), details);
};
const reset = async (): Promise<void> => {
  for (const name of ['crm_tags', 'crm_customer_tags', 'crm_segments', 'contacts']) {
    await db(name).deleteMany({});
  }
  main.fake.seen.length = 0;
  main.fake.reply({});
};
/** The contacts of the customers the tests tag: a customer who is not a contact is gone, and the writers take back the rows they made for him. */
const known = async (...ids: Array<string | ObjectId>): Promise<void> => {
  await db('contacts').insertMany(ids.map((id) => legacyContact({ _id: typeof id === 'string' ? new ObjectId(id) : id })));
};
const makeTag = async (body: Document): Promise<Answer> => {
  const answer = await sa.call('POST', base('tags'), body, key());
  assert.equal(answer.status, 201, answer.text);
  return answer;
};
const manualTag = (name: string): Promise<Answer> => makeTag({ name, color: 'blue', kind: 'manual' });
const autoTag = (name: string, mode: 'dynamic' | 'earned', extra: Document = {}): Promise<Answer> => makeTag({ name, color: 'green', kind: 'automatic', rule: { mode, placeIds: [], filter: visitsFilter(), ...extra } });
const idOf = (answer: Answer): string => answer.body.data.id;
const rows = (filter: Document = {}) => db('crm_customer_tags').find(filter).toArray();
const eligibleAll = (): StatsReply => ({ json: { data: { eligible: [] } } });
/** A fake that finds every customer asked for eligible. */
const everyoneEligible = (request: SeenStatsRequest): StatsReply => ({ json: { data: { eligible: (JSON.parse(request.rawBody) as { customerIds: string[] }).customerIds } } });
const lastSeen = (): SeenStatsRequest => main.fake.seen.at(-1)!;
const BODY = { period: { from: '2026-11-01', to: '2026-11-30' }, filters: { minVisits: 3 }, sort: 'revenue', limit: 50 };
/** An export, which is a file: the answer is not JSON. */
const download = async (resource: string, body: unknown): Promise<Answer> => main.raw(await main.world.as.tokenOf(await crmUser(main)), 'POST', base(resource), JSON.stringify(body), { 'content-type': 'application/json' });
const read = (body: Document = BODY, resource = 'customers', actor: Rotating = sa): Promise<Answer> => actor.call('POST', base(resource), body);

before(async () => {
  main = await startCrmWorld();
  group = main.world.group(0);
  sa = rotating(main);
});
after(async () => {
  await main.close();
});

describe('the manual tagging of one customer', () => {
  it('asks the statistics service whether the customer is eligible, adds and removes the manual tags, and answers the manual tags he holds', async () => {
    await reset();
    const [friend, deal, event] = [await manualTag('Amico'), await manualTag('Convenzione'), await manualTag('Evento')];
    const customer = hex(new ObjectId());
    await known(customer);
    main.fake.reply(everyoneEligible);
    const mark = main.world.office.activity.entries.length;
    const first = await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(friend), idOf(deal)] });
    assert.equal(first.status, 200, first.text);
    assert.deepEqual([first.body.data.customerId, [...first.body.data.tags].sort()], [customer, [idOf(friend), idOf(deal)].sort()]);
    assert.equal(lastSeen().target, '/internal/v1/crm/eligibility');
    assert.equal(lastSeen().rejected, null);
    assert.deepEqual(JSON.parse(lastSeen().rawBody), { customerIds: [customer] });
    assert.deepEqual(lastSeen().context!.places, 'all');
    const both = await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(event)], remove: [idOf(friend)] });
    assert.deepEqual([...both.body.data.tags].sort(), [idOf(deal), idOf(event)].sort());
    const stored = await rows({ customerId: new ObjectId(customer) });
    assert.deepEqual(stored.map((row) => row['origin']), ['manual', 'manual']);
    assert.ok(stored.every((row) => row['assignedBy'] instanceof ObjectId && row['assignedAt'] instanceof Date));
    // Adding a tag already held changes nothing (and keeps the first date).
    const again = await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(deal)] });
    assert.equal(again.status, 200);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: new ObjectId(customer) }), 2);
    const entries = main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'crm.customerTagged');
    assert.equal(entries.length, 3);
    assert.deepEqual(entries[0]!.metadata, { tagIds: [idOf(friend), idOf(deal)].join(','), added: 2, removed: 0 });
    assert.ok(!JSON.stringify(entries).includes(customer), 'no customer id in the log');
  });

  it('answers 404 for a customer that is not eligible (not in the perimeter, opted out, in the trash, or not there: the same absence) and writes nothing', async () => {
    await reset();
    const friend = await manualTag('Amico');
    main.fake.reply(eligibleAll());
    const missing = await sa.call('POST', base('customer/tags'), { customerId: hex(new ObjectId()), add: [idOf(friend)] });
    assert.equal(missing.status, 404);
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
    // The service names an id nobody asked for, or something that is not an id: it is ignored.
    main.fake.reply({ json: { data: { eligible: [hex(new ObjectId()), 'x', 7, null] } } });
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: hex(new ObjectId()), add: [idOf(friend)] })).status, 404);
    main.fake.reply({ json: { data: 'nonsense' } });
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: hex(new ObjectId()), add: [idOf(friend)] })).status, 404);
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
  });

  it('refuses tags that are not there, are automatic, are in both lists, or nothing to do, before the statistics service is asked', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const auto = await autoTag('Abituale', 'dynamic');
    const customer = hex(new ObjectId());
    const unknown = hex(new ObjectId());
    main.fake.reply(everyoneEligible);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, add: [unknown] }), ['add.0', 'incorrect']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, remove: [unknown] }), ['remove.0', 'incorrect']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(auto)] }), ['add.0', 'notManual']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, remove: [idOf(auto)] }), ['remove.0', 'notManual']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(friend)], remove: [idOf(friend)] }), ['remove.0', 'incorrect']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer }), ['add', 'required']);
    refused(await sa.call('POST', base('customer/tags'), { customerId: customer, add: [], remove: [] }), ['add', 'required']);
    assert.equal(main.fake.seen.length, 0);
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: 'nope', add: [idOf(friend)] })).status, 422);
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(friend), idOf(friend)] })).status, 422);
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: customer, add: Array.from({ length: 21 }, () => hex(new ObjectId())) })).status, 422);
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: customer, add: [idOf(friend)], extra: 1 })).status, 422);
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: customer, add: [hex(new ObjectId()).toUpperCase().replace(/[0-9]/g, 'A')] })).status, 422);
  });

  it('never removes an earned row by hand, and refuses more than 50 manual tags on a customer', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const friend = await manualTag('Amico');
    const customer = new ObjectId();
    await known(customer);
    await db('crm_customer_tags').insertOne({ customerId: customer, tagId: new ObjectId(idOf(earned)), origin: 'earned', assignedAt: new Date() });
    main.fake.reply(everyoneEligible);
    // An earned tag is not a manual one: it cannot be named at all.
    refused(await sa.call('POST', base('customer/tags'), { customerId: hex(customer), remove: [idOf(earned)] }), ['remove.0', 'notManual']);
    // A manual row with the same customer is removed, the earned one stays.
    await sa.call('POST', base('customer/tags'), { customerId: hex(customer), add: [idOf(friend)] });
    await sa.call('POST', base('customer/tags'), { customerId: hex(customer), remove: [idOf(friend)] });
    assert.deepEqual((await rows({ customerId: customer })).map((row) => row['origin']), ['earned']);
    // The cap: 50 manual tags are held, the 51st is refused.
    const many = await Promise.all(Array.from({ length: 51 }, (_, n) => manualTag(`Manuale ${String(n)}`)));
    const ids = many.map(idOf);
    const holder = hex(new ObjectId());
    await known(holder);
    for (let n = 0; n < 50; n += 20) {
      assert.equal((await sa.call('POST', base('customer/tags'), { customerId: holder, add: ids.slice(n, Math.min(n + 20, 50)) })).status, 200);
    }
    refused(await sa.call('POST', base('customer/tags'), { customerId: holder, add: [ids[50]!] }), ['add', 'tooMany']);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: new ObjectId(holder), origin: 'manual' }), 50);
    // Naming tags already held is no addition.
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: holder, add: [ids[0]!] })).status, 200);
    // A removal in the same request frees the room.
    assert.equal((await sa.call('POST', base('customer/tags'), { customerId: holder, add: [ids[50]!], remove: [ids[0]!] })).status, 200);
  });

  it('works inside the perimeter of a company or place administrator: the places he may reach are in the token of the eligibility check', async () => {
    await reset();
    const friend = await manualTag('Amico');
    main.fake.reply(everyoneEligible);
    const ca = await crmPerimeterUser(main, 'CA', [group.ownPlaceId]);
    const pa = await crmPerimeterUser(main, 'PA', [group.ownPlaceId, group.otherPlaceId]);
    const customer = hex(new ObjectId());
    for (const [actor, places] of [[ca, [hex(group.ownPlaceId)]], [pa, [hex(group.ownPlaceId), hex(group.otherPlaceId)]]] as const) {
      const answer = await main.world.as.call(actor, 'POST', base('customer/tags'), { customerId: customer, add: [idOf(friend)] });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.deepEqual([...(lastSeen().context!.places as string[])].sort(), [...places].sort());
      assert.equal(lastSeen().context!.actor.kind, 'user');
    }
    // What the service does not find in the perimeter is a 404, the same as a customer that does not exist.
    main.fake.reply(eligibleAll());
    assert.equal((await main.world.as.call(pa, 'POST', base('customer/tags'), { customerId: hex(new ObjectId()), add: [idOf(friend)] })).status, 404);
  });

  it('does not reach the tags of another group: the tag is unknown there, the group is another one', async () => {
    await reset();
    const friend = await manualTag('Amico');
    main.fake.reply(everyoneEligible);
    assert.equal((await sa.call('POST', base('customer/tags', 1), { customerId: hex(new ObjectId()), add: [idOf(friend)] })).status, 404);
    const other = main.world.group(1).sa;
    await main.ctx.databases.common().collection('users').updateOne({ _id: other }, { $set: { 'permissions.crm': { r: true, w: true } } });
    refused(await main.world.as.call(other, 'POST', base('customer/tags', 1), { customerId: hex(new ObjectId()), add: [idOf(friend)] }), ['add.0', 'incorrect']);
    assert.equal(main.fake.seen.length, 0);
  });
});

describe('the bulk manual tagging', () => {
  it('needs an Idempotency-Key, answers counts only, and does not say which customers were found', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const customers = Array.from({ length: 4 }, () => hex(new ObjectId()));
    await known(...customers);
    main.fake.reply((request) => ({ json: { data: { eligible: (JSON.parse(request.rawBody) as { customerIds: string[] }).customerIds.slice(0, 3) } } }));
    assert.equal((await sa.call('POST', base('customers/tags'), { customerIds: customers, add: [idOf(friend)] })).status, 422);
    const idempotencyKey = key();
    const done = await sa.call('POST', base('customers/tags'), { customerIds: customers, add: [idOf(friend)] }, idempotencyKey);
    assert.equal(done.status, 200, done.text);
    assert.deepEqual(done.body.data, { applied: 3, notFound: 1, skipped: 0 });
    assert.ok(!done.text.includes(customers[0]!));
    const seen = main.fake.seen.length;
    const replay = await sa.call('POST', base('customers/tags'), { customerIds: customers, add: [idOf(friend)] }, idempotencyKey);
    assert.deepEqual(replay.body.data, done.body.data);
    assert.equal(main.fake.seen.length, seen, 'a replay does not ask again');
    assert.equal(await db('crm_customer_tags').countDocuments(), 3);
    const removed = await sa.call('POST', base('customers/tags'), { customerIds: customers, remove: [idOf(friend)] }, key());
    assert.deepEqual(removed.body.data, { applied: 3, notFound: 1, skipped: 0 });
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
  });

  it('refuses a list that is empty, has repeats, is over 500 or a body over 32 kB, and the tags that do not fit', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const auto = await autoTag('Abituale', 'dynamic');
    main.fake.reply(everyoneEligible);
    assert.equal((await sa.call('POST', base('customers/tags'), { customerIds: [], add: [idOf(friend)] }, key())).status, 422);
    const id = hex(new ObjectId());
    assert.equal((await sa.call('POST', base('customers/tags'), { customerIds: [id, id], add: [idOf(friend)] }, key())).status, 422);
    assert.equal((await sa.call('POST', base('customers/tags'), { customerIds: Array.from({ length: 501 }, () => hex(new ObjectId())), add: [idOf(friend)] }, key())).status, 422);
    refused(await sa.call('POST', base('customers/tags'), { customerIds: [id], add: [idOf(auto)] }, key()), ['add.0', 'notManual']);
    refused(await sa.call('POST', base('customers/tags'), { customerIds: [id], add: [hex(new ObjectId())] }, key()), ['add.0', 'incorrect']);
    refused(await sa.call('POST', base('customers/tags'), { customerIds: [id] }, key()), ['add', 'required']);
    const token = await main.world.as.tokenOf(sa.user());
    assert.equal((await main.raw(token, 'POST', base('customers/tags'), JSON.stringify({ customerIds: [id], add: [idOf(friend)], pad: 'x'.repeat(40_000) }), { 'content-type': 'application/json', ...key() })).status, 413);
    assert.equal(main.fake.seen.length, 0);
  });

  it('tags 500 customers in chunks, skips those that would go over 50 manual tags and counts them', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const full = new ObjectId();
    const others = await Promise.all(Array.from({ length: 50 }, (_, n) => manualTag(`Altro ${String(n)}`)));
    await db('crm_customer_tags').insertMany(others.map((tag) => ({ customerId: full, tagId: new ObjectId(idOf(tag)), origin: 'manual', assignedAt: new Date() })));
    const customers = [hex(full), ...Array.from({ length: 249 }, () => hex(new ObjectId()))];
    await known(...customers);
    main.fake.reply(everyoneEligible);
    const done = await sa.call('POST', base('customers/tags'), { customerIds: customers, add: [idOf(friend)] }, key());
    assert.deepEqual(done.body.data, { applied: 249, notFound: 0, skipped: 1 });
    const big = Array.from({ length: 500 }, () => hex(new ObjectId()));
    await known(...big);
    const all = await sa.call('POST', base('customers/tags'), { customerIds: big, add: [idOf(friend)] }, key());
    assert.deepEqual(all.body.data, { applied: 500, notFound: 0, skipped: 0 });
    assert.equal(await db('crm_customer_tags').countDocuments({ tagId: new ObjectId(idOf(friend)) }), 749);
  });

  it('limits the tagging to 30 writes a minute and counts it on the reads too', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const actor = await crmUser(main);
    const token = await main.world.as.tokenOf(actor);
    main.fake.reply(everyoneEligible);
    const one = hex(new ObjectId());
    await known(one);
    const body = JSON.stringify({ customerId: one, add: [idOf(friend)] });
    const statuses: number[] = [];
    for (let n = 0; n < 21; n += 1) {
      statuses.push((await main.raw(token, 'POST', base('customer/tags'), body, { 'content-type': 'application/json' })).status);
    }
    assert.deepEqual(statuses.slice(0, 20), Array(20).fill(200));
    const over = await main.raw(token, 'POST', base('customer/tags'), '{"broken":', { 'content-type': 'application/json' });
    assert.deepEqual([statuses[20], over.status, over.body.error.code], [429, 429, 'RATE_LIMITED']);
    main.fake.reply({});
  });
});

describe('the reads of the directory and the card with tags and segments', () => {
  it('sends the definitions of the tags the reader may see, in the agreed form, and none when there is no tag', async () => {
    await reset();
    await read();
    assert.ok(!('tagging' in JSON.parse(lastSeen().rawBody)));
    const friend = await manualTag('Amico');
    const dynamic = await autoTag('Abituale', 'dynamic', { placeIds: [hex(group.ownPlaceId)] });
    const earned = await autoTag('Traguardo', 'earned');
    const tainted = await makeTag({ name: 'Punti', color: 'red', kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: single({ measure: 'points', operator: 'gte', value: 5 }) } });
    for (const resource of ['customers', 'customer']) {
      await read(resource === 'customer' ? { ...BODY, customerId: hex(new ObjectId()) } : BODY, resource);
      const sent = JSON.parse(lastSeen().rawBody);
      assert.deepEqual(Object.keys(sent).slice(-1), ['tagging']);
      const byId = new Map<string, any>(sent.tagging.tags.map((tag: { id: string }) => [tag.id, tag]));
      assert.equal(byId.size, 4);
      assert.deepEqual(byId.get(idOf(friend)), { id: idOf(friend), revision: 1, kind: 'manual', placeIds: [], usesContactData: false });
      assert.deepEqual(byId.get(idOf(dynamic)), { id: idOf(dynamic), revision: 1, kind: 'automatic', mode: 'dynamic', placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(), usesContactData: false });
      assert.equal(byId.get(idOf(earned)).mode, 'earned');
      assert.equal(byId.get(idOf(tainted)).usesContactData, true);
    }
    // The overview and the birthdays never carry tags.
    for (const resource of ['overview', 'birthdays']) {
      await read(BODY, resource);
      assert.ok(!('tagging' in JSON.parse(lastSeen().rawBody)), resource);
    }
    // Without contacts:read the tags that depend on contact data are left out altogether.
    const noContacts = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { contacts: false }) });
    await read(BODY, 'customers', noContacts);
    assert.deepEqual(JSON.parse(lastSeen().rawBody).tagging.tags.map((tag: { id: string }) => tag.id).sort(), [idOf(friend), idOf(dynamic), idOf(earned)].sort());
  });

  it('sends the client body untouched apart from the tagging: same members, same order, filters kept, tags in the exports too', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const body = { sort: 'revenue', filters: { minVisits: 3, tags: { match: 'any', ids: [idOf(friend)] } }, limit: 5, period: BODY.period };
    await read(body);
    assert.deepEqual(Object.keys(JSON.parse(lastSeen().rawBody)), ['sort', 'filters', 'limit', 'period', 'tagging']);
    assert.deepEqual(JSON.parse(lastSeen().rawBody).filters, body.filters);
    main.fake.reply({ binary: Buffer.from('a\n'), contentType: 'text/csv; charset=utf-8' });
    const exported = await download('customers/export', { format: 'csv', query: body });
    assert.equal(exported.status, 200, exported.text);
    const sent = JSON.parse(lastSeen().rawBody);
    assert.deepEqual(Object.keys(sent.query), ['sort', 'filters', 'limit', 'period', 'tagging']);
    assert.equal(sent.query.tagging.tags.length, 1);
    main.fake.reply({});
  });

  it('sends an export only the tags it cites, by its tag filter or by the tag conditions of its segment, and none when it cites none', async () => {
    await reset();
    const [friend, deal, event] = [await manualTag('Amico'), await manualTag('Convenzione'), await autoTag('Abituale', 'dynamic')];
    main.fake.reply({ binary: Buffer.from('a\n'), contentType: 'text/csv; charset=utf-8' });
    const taggingOf = (): Array<{ id: string }> => (JSON.parse(lastSeen().rawBody) as { query: { tagging?: { tags: Array<{ id: string }> } } }).query.tagging?.tags ?? [];
    assert.equal((await download('customers/export', { format: 'csv', query: BODY })).status, 200);
    assert.deepEqual(taggingOf(), [], 'no filter, no tag evaluated');
    assert.equal((await download('customers/export', { format: 'csv', query: { ...BODY, filters: { tags: { match: 'any', ids: [idOf(deal)] } } } })).status, 200);
    assert.deepEqual(taggingOf().map((tag) => tag.id), [idOf(deal)]);
    const segment = await sa.call('POST', base('segments'), { name: 'Con tag', filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'tag', operator: 'has', param: idOf(event) }] }] } }, key());
    assert.equal(segment.status, 201, segment.text);
    assert.equal((await download('customers/export', { format: 'csv', query: { ...BODY, filters: { tags: { match: 'all', ids: [idOf(friend)] }, segmentId: segment.body.data.id } } })).status, 200);
    assert.deepEqual(taggingOf().map((tag) => tag.id).sort(), [idOf(event), idOf(friend)].sort());
    // The directory still gets every tag the reader may see.
    await read(BODY);
    assert.equal((JSON.parse(lastSeen().rawBody) as { tagging: { tags: unknown[] } }).tagging.tags.length, 3);
    main.fake.reply({});
  });

  it('refuses a tag filter with a tag that is not there, a tagging or an earned member from the client, and a segment object', async () => {
    await reset();
    const friend = await manualTag('Amico');
    refused(await read({ ...BODY, filters: { tags: { match: 'all', ids: [hex(new ObjectId())] } } }), ['filters.tags.ids.0', 'incorrect']);
    refused(await read({ ...BODY, tagging: { tags: [] } }), ['tagging', 'unknown']);
    refused(await read({ ...BODY, earned: {} }), ['earned', 'unknown']);
    refused(await read({ ...BODY, filters: { segment: { filter: visitsFilter() } } }), ['filters.segment', 'notAllowed']);
    refused(await read({ ...BODY, filters: { tags: { match: 'all', ids: [] } } }), ['filters.tags.ids', 'required']);
    refused(await read({ ...BODY, filters: { tags: { match: 'some', ids: [idOf(friend)] } } }), ['filters.tags.match', 'enum']);
    refused(await read({ ...BODY, filters: { tags: { match: 'all', ids: [idOf(friend), idOf(friend)] } } }), ['filters.tags.ids.1', 'incorrect']);
    refused(await read({ ...BODY, filters: { segmentId: 'x' } }), ['filters.segmentId', 'format']);
    refused(await read({ ...BODY, filters: { segmentId: hex(new ObjectId()) } }), ['filters.segmentId', 'incorrect']);
    refused(await read({ ...BODY, filters: { segmentId: hex(new ObjectId()), segment: 'champions' } }), ['filters.segmentId', 'incorrect']);
    assert.equal(main.fake.seen.length, 0);
    refused(await download('customers/export', { format: 'csv', query: { ...BODY, tagging: {} } }), ['query.tagging', 'unknown']);
  });

  it('turns a saved segment into the filter the service evaluates, and refuses what the reader may not use', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const filter = single({ measure: 'tag', operator: 'has', param: idOf(friend) });
    const segment = (await sa.call('POST', base('segments'), { name: 'Amici', filter }, key())).body.data;
    await read({ ...BODY, filters: { segmentId: segment.id, minVisits: 2 } });
    const sent = JSON.parse(lastSeen().rawBody);
    assert.deepEqual(sent.filters, { minVisits: 2, segment: { id: segment.id, filter, usesContactData: false, usesMargin: false } });
    // A client that sends the RFM text keeps it as it is (the service validates it).
    await read({ ...BODY, filters: { segment: 'champions' } });
    assert.equal(JSON.parse(lastSeen().rawBody).filters.segment, 'champions');
    // Margin and contact data are for the readers who hold the permissions.
    const margin = (await sa.call('POST', base('segments'), { name: 'Margine', filter: single({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }) }, key())).body.data;
    const points = (await sa.call('POST', base('segments'), { name: 'Punti', filter: single({ measure: 'points', operator: 'gte', value: 1 }) }, key())).body.data;
    const tainted = await makeTag({ name: 'Punti tag', color: 'red', kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: single({ measure: 'points', operator: 'gte', value: 5 }) } });
    const viaTag = (await sa.call('POST', base('segments'), { name: 'Via tag', filter: single({ measure: 'tag', operator: 'has', param: idOf(tainted) }) }, key())).body.data;
    const noMargin = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { stats: false, contacts: true }) });
    const noContacts = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { stats: true, contacts: false }) });
    assert.equal((await read({ ...BODY, filters: { segmentId: segment.id } }, 'customers', noContacts)).status, 200, 'a segment on a tag that does not depend on contact data is open to the reader without contacts');
    refused(await read({ ...BODY, filters: { segmentId: margin.id } }, 'customers', noMargin), ['filters.segmentId', 'unavailable']);
    refused(await read({ ...BODY, filters: { segmentId: points.id } }, 'customers', noContacts), ['filters.segmentId', 'unavailable']);
    refused(await read({ ...BODY, filters: { segmentId: viaTag.id } }, 'customers', noContacts), ['filters.segmentId', 'unavailable']);
    refused(await read({ ...BODY, filters: { tags: { match: 'all', ids: [idOf(tainted)] } } }, 'customers', noContacts), ['filters.tags.ids.0', 'unavailable']);
    assert.equal((await read({ ...BODY, filters: { segmentId: margin.id } })).status, 200);
    assert.equal((await read({ ...BODY, filters: { segmentId: viaTag.id } })).status, 200);
    assert.deepEqual([viaTag.usesContactData, JSON.parse(lastSeen().rawBody).filters.segment.usesContactData], [true, true], 'a segment that cites a tag that depends on contact data depends on it too');
  });

  it('refuses a body that would not fit in the request of the service with 413, before the service is called', async () => {
    await reset();
    const at = new Date();
    const crowd = Array.from({ length: 100 }, () => hex(new ObjectId())).sort();
    // 20 tags of 100 places weigh about 55 kB of definitions: with a client body of 12 kB the request goes over 64 kB.
    await db('crm_tags').insertMany(Array.from({ length: 20 }, (_, n) => ({ _id: new ObjectId(), name: `a${String(n)}`, nameLower: `a${String(n)}`, color: 'blue', description: null, kind: 'automatic', rule: { mode: 'dynamic', placeIds: crowd, filter: visitsFilter(n + 1), usesContactData: false }, template: null, revision: 1, createdAt: at, updatedAt: at })));
    main.fake.seen.length = 0;
    const answer = await read({ ...BODY, filters: { search: 'x'.repeat(14_000) } });
    assert.equal(answer.status, 413, answer.text);
    assert.equal(main.fake.seen.length, 0);
  });
});

describe('the earned tags written by a read', () => {
  /** What the service answers: the candidates for the earned tag a read was sent, read from the body of the request (revision included). */
  const earnedReply = (customers: (tagId: string) => string[], mutate?: (tagId: string) => Promise<void>): ((request: SeenStatsRequest) => StatsReply) => {
    return (request) => {
      const sent = JSON.parse(request.rawBody) as { tagging?: { tags: Array<{ id: string; revision: number; mode?: string }> } };
      const tags = (sent.tagging?.tags ?? []).filter((tag) => tag.mode === 'earned');
      void mutate;
      return { json: { data: { rows: [], earned: { candidates: tags.map((tag) => ({ tagId: tag.id, revision: tag.revision, customerIds: customers(tag.id) })), truncated: false } } } };
    };
  };

  it('writes the candidates of the service once, answers without them and says nothing was cut', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const dynamic = await autoTag('Abituale', 'dynamic');
    const customers = Array.from({ length: 3 }, () => hex(new ObjectId()));
    const more = hex(new ObjectId());
    await known(...customers, more);
    main.fake.reply(earnedReply(() => customers));
    const first = await read();
    assert.equal(first.status, 200, first.text);
    assert.deepEqual(first.body.data, { rows: [], earnedTruncated: false });
    const stored = await rows({ tagId: new ObjectId(idOf(earned)) });
    assert.deepEqual(stored.map((row) => hex(row['customerId'])).sort(), [...customers].sort());
    assert.ok(stored.every((row) => row['origin'] === 'earned' && row['assignedAt'] instanceof Date && !('assignedBy' in row)));
    assert.equal(await db('crm_customer_tags').countDocuments({ tagId: new ObjectId(idOf(dynamic)) }), 0);
    await read();
    assert.equal(await db('crm_customer_tags').countDocuments(), 3, 'a second read finds the rows there');
    // The card of one customer and the streamed read write too.
    main.fake.reply(earnedReply(() => [more]));
    assert.equal((await read({ ...BODY, customerId: hex(new ObjectId()) }, 'customer')).status, 200);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: new ObjectId(more) }), 1);
  });

  it('writes before the last line of a streamed read and never lets the candidates reach the client', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const customer = hex(new ObjectId());
    await known(customer);
    main.fake.reply((request) => {
      const sent = JSON.parse(request.rawBody) as { tagging: { tags: Array<{ id: string; revision: number }> } };
      return { stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'result', data: { rows: [], earned: { candidates: [{ tagId: sent.tagging.tags[0]!.id, revision: sent.tagging.tags[0]!.revision, customerIds: [customer] }], truncated: true } } }] } };
    });
    const token = await main.world.as.tokenOf(await crmUser(main));
    const response = await fetch(`${main.world.office.app.baseUrl}/v1${base('customers/stream')}`, { method: 'POST', headers: { ...main.world.office.userHeaders('POST', base('customers/stream'), token), 'content-type': 'application/json' }, body: JSON.stringify(BODY) });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const last = JSON.parse(text.trim().split('\n').at(-1)!);
    assert.deepEqual(last, { type: 'result', data: { rows: [], earnedTruncated: true } });
    assert.ok(!text.includes(customer));
    assert.equal(await db('crm_customer_tags').countDocuments({ tagId: new ObjectId(idOf(earned)) }), 1);
  });

  it('writes nothing for a candidate that was not sent, has another revision, belongs to a tag that is not earned or has an id that is not one, and says so', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const dynamic = await autoTag('Abituale', 'dynamic');
    const friend = await manualTag('Amico');
    const customer = hex(new ObjectId());
    const candidates = [
      { tagId: idOf(dynamic), revision: 1, customerIds: [customer] },
      { tagId: idOf(friend), revision: 1, customerIds: [customer] },
      { tagId: hex(new ObjectId()), revision: 1, customerIds: [customer] },
      { tagId: idOf(earned), revision: 7, customerIds: [customer] },
      { tagId: idOf(earned), revision: 1, customerIds: [customer, 'not-an-id'] },
      { tagId: idOf(earned), revision: 1, customerIds: 'nope' },
      'garbage',
    ];
    main.fake.reply({ json: { data: { rows: [], earned: { candidates, truncated: false } } } });
    const answer = await read();
    assert.deepEqual(answer.body.data, { rows: [], earnedTruncated: false });
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
    main.fake.reply({ json: { data: { rows: [], earned: 'nonsense' } } });
    assert.deepEqual((await read()).body.data, { rows: [], earnedTruncated: false });
    main.fake.reply({ json: { data: { rows: [], earned: { candidates: 'nonsense', truncated: true } } } });
    assert.deepEqual((await read()).body.data, { rows: [], earnedTruncated: true });
    // A read that carried no earned member is answered as it came.
    main.fake.reply({ json: { data: { rows: [1] } } });
    assert.deepEqual((await read()).body.data, { rows: [1] });
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
  });

  it('writes nothing for a tag that was deleted or changed while the read was in flight, and says so', async () => {
    await reset();
    const gone = await autoTag('Sparito', 'earned');
    const changed = await autoTag('Cambiato', 'earned', { filter: visitsFilter(8) });
    const kept = await autoTag('Rimasto', 'earned', { filter: visitsFilter(9) });
    const renamed = await autoTag('Da rinominare', 'earned', { filter: visitsFilter(10) });
    const customer = hex(new ObjectId());
    await known(customer);
    main.fake.reply((request) => {
      const sent = JSON.parse(request.rawBody) as { tagging: { tags: Array<{ id: string; revision: number }> } };
      // The reply is computed on the body the backend sent; the tags change after that, before the backend writes.
      queueMicrotask(() => undefined);
      return { json: { data: { rows: [], earned: { candidates: sent.tagging.tags.map((tag) => ({ tagId: tag.id, revision: tag.revision, customerIds: [customer] })), truncated: false } } }, delayMs: 150 };
    });
    const pending = read();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await db('crm_tags').deleteOne({ _id: new ObjectId(idOf(gone)) });
    await db('crm_tags').updateOne({ _id: new ObjectId(idOf(changed)) }, { $inc: { revision: 1, ruleRevision: 1 } });
    // A change of the name, the color or the description is not a change of the rule: the rows are kept.
    await db('crm_tags').updateOne({ _id: new ObjectId(idOf(renamed)) }, { $set: { name: 'Rinominato', nameLower: 'rinominato', color: 'red' }, $inc: { revision: 1 } });
    const answer = await pending;
    assert.deepEqual(answer.body.data, { rows: [], earnedTruncated: true });
    assert.deepEqual((await rows()).map((row) => hex(row['tagId'])).sort(), [idOf(kept), idOf(renamed)].sort());
  });

  it('writes a tag once when two reads find the same customers at the same time', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const customers = Array.from({ length: 40 }, () => hex(new ObjectId()));
    await known(...customers);
    main.fake.reply(earnedReply(() => customers));
    const answers = await Promise.all(Array.from({ length: 2 }, () => read(BODY, 'customers', rotating(main))));
    assert.ok(answers.every((answer) => answer.status === 200 && answer.body.data.earnedTruncated === false), JSON.stringify(answers.map((answer) => answer.text)));
    assert.equal(await db('crm_customer_tags').countDocuments({ tagId: new ObjectId(idOf(earned)) }), 40);
  });

  it('does not write for an export: its candidates do not exist', async () => {
    await reset();
    await autoTag('Traguardo', 'earned');
    main.fake.reply({ binary: Buffer.from('a\n'), contentType: 'text/csv; charset=utf-8' });
    assert.equal((await download('customers/export', { format: 'csv', query: BODY })).status, 200);
    assert.equal(await db('crm_customer_tags').countDocuments(), 0);
    main.fake.reply({});
  });
});

describe('the races with the opposition to profiling and the deletion of a contact', () => {
  const optOutLater = (...ids: ObjectId[]): void => {
    setTimeout(() => {
      void db('contacts').updateMany({ _id: { $in: ids } }, { $set: { profilingOptOut: true } });
    }, 40);
  };

  it('takes back the manual rows of a customer who opts out while a bulk tagging is in flight, and keeps the others', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const [stays, leaves] = [new ObjectId(), new ObjectId()];
    await known(stays, leaves);
    main.fake.reply((request) => ({ json: { data: { eligible: (JSON.parse(request.rawBody) as { customerIds: string[] }).customerIds } }, delayMs: 120 }));
    optOutLater(leaves);
    const done = await sa.call('POST', base('customers/tags'), { customerIds: [hex(stays), hex(leaves)], add: [idOf(friend)] }, key());
    assert.deepEqual(done.body.data, { applied: 2, notFound: 0, skipped: 0 });
    assert.deepEqual((await rows()).map((row) => hex(row['customerId'])), [hex(stays)]);
    main.fake.reply({});
  });

  it('takes back the manual rows of a single customer who opts out while the tagging is in flight', async () => {
    await reset();
    const friend = await manualTag('Amico');
    const leaves = new ObjectId();
    await known(leaves);
    await db('crm_customer_tags').insertOne({ customerId: leaves, tagId: new ObjectId(), origin: 'earned', assignedAt: new Date() });
    main.fake.reply((request) => ({ json: { data: { eligible: (JSON.parse(request.rawBody) as { customerIds: string[] }).customerIds } }, delayMs: 120 }));
    optOutLater(leaves);
    const done = await sa.call('POST', base('customer/tags'), { customerId: hex(leaves), add: [idOf(friend)] });
    assert.equal(done.status, 200, done.text);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: leaves }), 0, 'every row of the customer, the earned ones too');
    main.fake.reply({});
  });

  it('takes back the earned rows of a customer who opts out while the read that found him is in flight', async () => {
    await reset();
    const earned = await autoTag('Traguardo', 'earned');
    const [stays, leaves, gone] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await known(stays, leaves);
    main.fake.reply((request) => {
      const sent = JSON.parse(request.rawBody) as { tagging: { tags: Array<{ id: string; revision: number }> } };
      return { json: { data: { rows: [], earned: { candidates: sent.tagging.tags.map((tag) => ({ tagId: tag.id, revision: tag.revision, customerIds: [hex(stays), hex(leaves), hex(gone)] })), truncated: false } } }, delayMs: 120 };
    });
    optOutLater(leaves);
    assert.equal((await read()).status, 200);
    assert.deepEqual((await rows({ tagId: new ObjectId(idOf(earned)) })).map((row) => hex(row['customerId'])), [hex(stays)]);
    main.fake.reply({});
  });
});

describe('the cap of manual tags: what a single request leaves behind', () => {
  it('undoes the removals of the request that goes over 50 manual tags, and does not count the rows of a tag that is gone', async () => {
    await reset();
    const many = await Promise.all(Array.from({ length: 52 }, (_, n) => manualTag(`Manuale ${String(n)}`)));
    const ids = many.map(idOf);
    const holder = new ObjectId();
    await known(holder);
    main.fake.reply(everyoneEligible);
    for (let n = 0; n < 50; n += 20) {
      assert.equal((await sa.call('POST', base('customer/tags'), { customerId: hex(holder), add: ids.slice(n, Math.min(n + 20, 50)) })).status, 200);
    }
    refused(await sa.call('POST', base('customer/tags'), { customerId: hex(holder), add: ids.slice(50), remove: [ids[0]!] }), ['add', 'tooMany']);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: holder }), 50, 'the removal was rolled back');
    // A tag deleted for good leaves rows that neither count nor show.
    await db('crm_tags').deleteOne({ _id: new ObjectId(ids[1]!) });
    const added = await sa.call('POST', base('customer/tags'), { customerId: hex(holder), add: [ids[50]!] });
    assert.equal(added.status, 200, added.text);
    assert.equal(added.body.data.tags.length, 50);
    assert.ok(!added.body.data.tags.includes(ids[1]!));
    main.fake.reply({});
  });

  it('keeps the cap against two requests that arrive at the same time for the same customer', async () => {
    await reset();
    const many = await Promise.all(Array.from({ length: 6 }, (_, n) => manualTag(`Manuale ${String(n)}`)));
    const ids = many.map(idOf);
    const holder = new ObjectId();
    await known(holder);
    await db('crm_customer_tags').insertMany(Array.from({ length: 48 }, () => ({ customerId: holder, tagId: new ObjectId(), origin: 'manual', assignedAt: new Date() })));
    // Those 48 rows belong to tags that do not exist: they do not count, so nothing is refused.
    main.fake.reply(everyoneEligible);
    const open = await Promise.all(ids.map((id) => rotating(main).call('POST', base('customer/tags'), { customerId: hex(holder), add: [id] })));
    assert.deepEqual(open.map((answer) => answer.status), Array(6).fill(200));
    await db('crm_customer_tags').deleteMany({});
    const live = await Promise.all(Array.from({ length: 48 }, (_, n) => manualTag(`Vivo ${String(n)}`)));
    await db('crm_customer_tags').insertMany(live.map((tag) => ({ customerId: holder, tagId: new ObjectId(idOf(tag)), origin: 'manual', assignedAt: new Date() })));
    const racing = await Promise.all(ids.map((id) => rotating(main).call('POST', base('customer/tags'), { customerId: hex(holder), add: [id] })));
    assert.deepEqual(racing.map((answer) => answer.status).sort(), [200, 200, 422, 422, 422, 422]);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: holder }), 50);
    main.fake.reply({});
  });
});

describe('the cascades on the assignments', () => {
  const contactsBase = (id?: string): string => `/groups/${hex(group.groupId)}/contacts${id === undefined ? '' : `/${id}`}`;
  let admin: ObjectId;
  const contactCall = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => main.world.as.call(admin, method, path, body, headers);
  const withTags = async (customer: ObjectId, tags: ObjectId[]): Promise<void> => {
    await db('crm_customer_tags').insertMany(tags.map((tagId, n) => ({ customerId: customer, tagId, origin: n === 0 ? 'manual' : 'earned', assignedAt: new Date() })));
  };

  before(async () => {
    admin = (await addUser(main.ctx, main.world.office, { role: 'SA', permissions: legacyPermissions({ status: false, modules: { contacts: { r: true, w: true }, crm: { r: true, w: true }, stats: { r: true, w: false } } }) })).id;
  });

  it('removes every assignment of a customer, manual and earned, when he opts out of profiling, and only his', async () => {
    await reset();
    const a = legacyContact();
    const b = legacyContact();
    await db('contacts').insertMany([a, b]);
    const [one, two] = [a['_id'] as ObjectId, b['_id'] as ObjectId];
    const tags = [new ObjectId(), new ObjectId()];
    await withTags(one, tags);
    await withTags(two, tags);
    const current = await contactCall('GET', contactsBase(hex(one)));
    // A change that does not opt out leaves the assignments alone.
    const renamed = await contactCall('PATCH', contactsBase(hex(one)), { person: { firstName: 'Luigi' } }, { 'if-match': etagOf(current) });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: one }), 2);
    const optedOut = await contactCall('PATCH', contactsBase(hex(one)), { profilingOptOut: true }, { 'if-match': etagOf(renamed) });
    assert.equal(optedOut.status, 200, JSON.stringify(optedOut.body));
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: one }), 0);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: two }), 2);
    // Opting back in brings nothing back, and a customer who opts out again has nothing left to lose.
    const back = await contactCall('PATCH', contactsBase(hex(one)), { profilingOptOut: false }, { 'if-match': etagOf(optedOut) });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: one }), 0);
  });

  it('removes every assignment of a customer when the contact is deleted for good, and keeps them while he is in the trash', async () => {
    await reset();
    const document = legacyContact();
    await db('contacts').insertOne(document);
    const id = document['_id'] as ObjectId;
    await withTags(id, [new ObjectId(), new ObjectId()]);
    const current = await contactCall('GET', contactsBase(hex(id)));
    const trashed = await contactCall('POST', `${contactsBase(hex(id))}/trash`, undefined, { 'if-match': etagOf(current) });
    assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: id }), 2);
    const removed = await contactCall('DELETE', contactsBase(hex(id)), undefined, { 'if-match': etagOf(await contactCall('GET', contactsBase(hex(id)))) });
    assert.equal(removed.status, 204);
    assert.equal(await db('crm_customer_tags').countDocuments({ customerId: id }), 0);
  });

  it('leaves the assignments of the other group alone', async () => {
    await reset();
    const other = new ObjectId();
    await db('crm_customer_tags', 1).insertOne({ customerId: other, tagId: new ObjectId(), origin: 'manual', assignedAt: new Date() });
    const document = legacyContact({ _id: other });
    await db('contacts').insertOne(document);
    const current = await contactCall('GET', contactsBase(hex(other)));
    assert.equal((await contactCall('PATCH', contactsBase(hex(other)), { profilingOptOut: true }, { 'if-match': etagOf(current) })).status, 200);
    assert.equal(await db('crm_customer_tags', 1).countDocuments({ customerId: other }), 1);
    await db('crm_customer_tags', 1).deleteMany({});
  });
});

void [crmBase];
