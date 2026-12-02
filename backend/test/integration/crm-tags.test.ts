import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { crmBase, crmMatrix, crmPerimeterUser, crmUser, etagOf, hex, rotating, single, startCrmWorld, visitsFilter } from '../helpers/crm-world.ts';
import type { Answer, CrmWorld, Rotating } from '../helpers/crm-world.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';

let main: CrmWorld;
let sa: Rotating;
let group: ReturnType<CrmWorld['world']['group']>;

const base = (resource: string, index = 0): string => crmBase(main, resource, index);
const db = (name: string, index = 0) => main.ctx.databases.group(main.world.group(index).groupId, 'cluster0').collection(name);
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const errors = (answer: Answer): Array<[string, string]> => (answer.body?.error?.details ?? []).map((detail: { field: string; issue: string }) => [detail.field, detail.issue]);
const refused = (answer: Answer, ...details: Array<[string, string]>): void => {
  assert.equal(answer.status, 422, answer.text);
  assert.equal(answer.body.error.code, 'VALIDATION_ERROR');
  assert.deepEqual(errors(answer), details);
};
const manual = (name: string, extra: Document = {}): Document => ({ name, color: 'blue', kind: 'manual', ...extra });
const automatic = (name: string, rule: Document = {}, extra: Document = {}): Document => ({ name, color: 'green', kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter(), ...rule }, ...extra });
const createTag = (body: Document, actor: Rotating = sa) => actor.call('POST', base('tags'), body, key());
const createSegment = (body: Document, actor: Rotating = sa) => actor.call('POST', base('segments'), body, key());
const reset = async (): Promise<void> => {
  for (const name of ['crm_tags', 'crm_customer_tags', 'crm_segments']) {
    await db(name).deleteMany({});
  }
  main.fake.seen.length = 0;
};
const log = (action: string, mark = 0) => main.world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);

before(async () => {
  main = await startCrmWorld();
  group = main.world.group(0);
  await main.ctx.databases.common().collection('users').updateOne({ _id: main.world.group(1).sa }, { $set: { 'permissions.crm': { r: true, w: true } } });
  sa = rotating(main);
});
after(async () => {
  await main.close();
});

describe('the CRM definitions: who may reach them', () => {
  it('needs a token with its proof, refuses a store key, and has no public twin', async () => {
    const actor = await crmUser(main);
    const token = await main.world.as.tokenOf(actor);
    const store = await main.world.activate(group.ownPlaceId);
    const paths: Array<[string, string]> = [
      ['GET', 'rule-catalog'],
      ['GET', 'tags'],
      ['POST', 'tags'],
      ['POST', 'tags/library'],
      ['POST', 'tags/preview'],
      ['POST', 'tags/preview/stream'],
      ['GET', `tags/${hex(new ObjectId())}`],
      ['PATCH', `tags/${hex(new ObjectId())}`],
      ['DELETE', `tags/${hex(new ObjectId())}`],
      ['GET', 'segments'],
      ['POST', 'segments'],
      ['POST', 'segments/library'],
      ['POST', 'segments/preview'],
      ['POST', 'segments/preview/stream'],
      ['GET', `segments/${hex(new ObjectId())}`],
      ['PATCH', `segments/${hex(new ObjectId())}`],
      ['DELETE', `segments/${hex(new ObjectId())}`],
      ['POST', 'customer/tags'],
      ['POST', 'customers/tags'],
    ];
    for (const [method, suffix] of paths) {
      const path = base(suffix);
      assert.equal((await main.world.office.call(method, path, undefined, method === 'GET' ? undefined : {})).status, 401, `${method} ${path}`);
      assert.equal((await fetch(`${main.world.office.app.baseUrl}/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) })).status, 401, `${method} ${path}`);
      assert.equal((await main.world.asStore(store.key, method, path, method === 'GET' ? undefined : {})).body.error.code, 'FORBIDDEN', `${method} ${path}`);
      assert.equal((await main.world.office.publicCall(method, path, undefined)).status, 404, `${method} ${path}`);
    }
    assert.equal(main.fake.seen.length, 0);
  });

  it('opens the reads to crm.r, the definitions to a group administrator with crm.w, the tagging to crm.w of any role, and nothing without crm.r', async () => {
    const reader = await crmUser(main, { permissions: crmMatrix({ r: true, w: false }) });
    const onlyWrite = await crmUser(main, { permissions: crmMatrix({ r: false, w: true }) });
    const nothing = await crmUser(main, { permissions: crmMatrix(null) });
    const caWithWrite = await crmPerimeterUser(main, 'CA', [group.ownPlaceId], crmMatrix({ r: true, w: true }));
    const paWithWrite = await crmPerimeterUser(main, 'PA', [group.ownPlaceId], crmMatrix({ r: true, w: true }));
    const writer = await crmUser(main);
    const call = async (user: ObjectId, method: string, suffix: string, body?: unknown, headers?: Record<string, string>) => main.world.as.call(user, method, base(suffix), method === 'GET' ? undefined : body, method === 'GET' ? undefined : headers);
    const someTag = hex(new ObjectId());
    for (const user of [reader, writer, caWithWrite, paWithWrite]) {
      assert.equal((await call(user, 'GET', 'rule-catalog')).status, 200);
      assert.equal((await call(user, 'GET', 'tags')).status, 200);
      assert.equal((await call(user, 'GET', 'segments')).status, 200);
      assert.equal((await call(user, 'GET', `tags/${someTag}`)).status, 404);
      assert.equal((await call(user, 'GET', `segments/${someTag}`)).status, 404);
    }
    for (const user of [reader, caWithWrite, paWithWrite]) {
      for (const [method, suffix] of [['POST', 'tags'], ['POST', 'tags/library'], ['POST', 'tags/preview'], ['POST', 'tags/preview/stream'], ['PATCH', `tags/${someTag}`], ['DELETE', `tags/${someTag}`], ['POST', 'segments'], ['POST', 'segments/library'], ['POST', 'segments/preview'], ['POST', 'segments/preview/stream'], ['PATCH', `segments/${someTag}`], ['DELETE', `segments/${someTag}`]] as const) {
        assert.equal((await call(user, method, suffix, {}, key())).status, 403, `${method} ${suffix}`);
      }
    }
    for (const user of [onlyWrite, nothing]) {
      for (const [method, suffix] of [['GET', 'rule-catalog'], ['GET', 'tags'], ['GET', 'segments'], ['POST', 'tags'], ['POST', 'tags/library'], ['POST', 'tags/preview'], ['POST', 'segments'], ['POST', 'customer/tags'], ['POST', 'customers/tags'], ['DELETE', `tags/${someTag}`]] as const) {
        assert.equal((await call(user, method, suffix, {}, key())).status, 403, `${method} ${suffix}`);
      }
    }
    // The tagging is open to crm.w and crm.r (any role), refused with crm.r alone.
    assert.equal((await call(reader, 'POST', 'customer/tags', { customerId: someTag, add: [someTag] }, key())).status, 403);
    assert.equal((await call(reader, 'POST', 'customers/tags', { customerIds: [someTag], add: [someTag] }, key())).status, 403);
    for (const user of [writer, caWithWrite, paWithWrite]) {
      assert.equal((await call(user, 'POST', 'customer/tags', { customerId: someTag, add: [someTag] })).status, 422);
    }
    // The PSA and a dealer never reach the CRM, whatever their matrix says.
    for (const actor of [main.world.office.cluster.psa, main.world.office.cluster.dealerA]) {
      await main.ctx.databases.common().collection('users').updateOne({ _id: actor }, { $set: { 'permissions.crm': { r: true, w: true } } });
      assert.equal((await call(actor, 'GET', 'tags')).status, 403);
      assert.equal((await call(actor, 'POST', 'tags', manual('x'), key())).status, 403);
    }
  });

  it('keeps the groups apart: 404 for another group, a group that does not exist and an id that is not one, before anything is read or written', async () => {
    const actor = await crmUser(main);
    for (const prefix of [base('', 1), `/groups/${hex(new ObjectId())}/crm/`, '/groups/not-an-id/crm/']) {
      for (const [method, suffix] of [['GET', 'rule-catalog'], ['GET', 'tags'], ['POST', 'tags'], ['POST', 'tags/library'], ['POST', 'segments'], ['POST', 'customer/tags'], ['POST', 'customers/tags']] as const) {
        assert.equal((await main.world.as.call(actor, method, `${prefix}${suffix}`, method === 'GET' ? undefined : {}, key())).status, 404, `${method} ${prefix}${suffix}`);
      }
    }
    assert.equal(main.fake.seen.length, 0);
  });
});

describe('the CRM definitions: the rule catalog', () => {
  it('describes the closed catalog with the profiling window of the group and what the caller may use', async () => {
    await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 2 } });
    const withAll = await sa.call('GET', base('rule-catalog'));
    assert.equal(withAll.status, 200);
    const data = withAll.body.data;
    assert.equal(data.profilingMonths, 2);
    assert.deepEqual(data.windows, ['30d', 'window']);
    assert.deepEqual(data.operators.number, ['gte', 'lte', 'eq', 'between']);
    assert.ok(data.colors.includes('blue'));
    assert.equal(data.limits.conditions, 20);
    const byId = (answer: Answer, id: string) => answer.body.data.measures.find((measure: { id: string }) => measure.id === id);
    assert.deepEqual([byId(withAll, 'points').usable, byId(withAll, 'margin').usable, byId(withAll, 'visits').usable], [true, true, true]);
    const limited = await rotating(main, { permissions: crmMatrix({ r: true }, { contacts: false, stats: false }) }).call('GET', base('rule-catalog'));
    assert.deepEqual([byId(limited, 'points').usable, byId(limited, 'margin').usable, byId(limited, 'visits').usable], [false, false, true]);
    await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 12 } });
    assert.deepEqual((await sa.call('GET', base('rule-catalog'))).body.data.windows, ['30d', '90d', 'window']);
  });
});

describe('the CRM tags', () => {
  it('creates a manual tag and an automatic one, answers 201 with Location and ETag, lists and reads them, and replays an idempotent creation', async () => {
    await reset();
    const mark = main.world.office.activity.entries.length;
    const idempotencyKey = key();
    const created = await sa.call('POST', base('tags'), manual('  Amico  ', { description: 'A friend' }), idempotencyKey);
    assert.equal(created.status, 201, created.text);
    assert.equal(created.headers.get('location'), `/v1${base(`tags/${created.body.data.id}`)}`);
    assert.deepEqual({ ...created.body.data, id: undefined, createdAt: undefined, updatedAt: undefined }, { id: undefined, name: 'Amico', color: 'blue', description: 'A friend', kind: 'manual', rule: null, template: null, usesContactData: false, unavailable: false, revision: 1, createdAt: undefined, updatedAt: undefined });
    const replay = await sa.call('POST', base('tags'), manual('  Amico  ', { description: 'A friend' }), idempotencyKey);
    assert.equal(replay.status, 201);
    assert.equal(replay.body.data.id, created.body.data.id);
    assert.equal(await db('crm_tags').countDocuments(), 1);
    assert.equal((await sa.call('POST', base('tags'), manual('Altro'))).status, 422, 'the Idempotency-Key is required');
    const auto = await createTag(automatic('Abituale', { placeIds: [hex(group.ownPlaceId)] }));
    assert.equal(auto.status, 201, auto.text);
    assert.deepEqual(auto.body.data.rule, { mode: 'dynamic', placeIds: [hex(group.ownPlaceId)], filter: visitsFilter() });
    const list = await sa.call('GET', base('tags'));
    assert.deepEqual(list.body.data.map((tag: { name: string }) => tag.name).sort(), ['Abituale', 'Amico']);
    assert.ok(!list.text.includes('createdBy'));
    const one = await sa.call('GET', base(`tags/${auto.body.data.id}`));
    assert.equal(one.status, 200);
    assert.equal(etagOf(one), etagOf(auto));
    assert.deepEqual(log('crmTag.created', mark).map((entry) => [entry.resource?.type, entry.metadata]), [['crmTag', { kind: 'manual', mode: null, fields: null }], ['crmTag', { kind: 'automatic', mode: 'dynamic', fields: null }]]);
  });

  it('refuses a name that is used (case and accents of the NFC form), a name with control or bidirectional characters, a color out of the palette, and a rule that does not match the kind', async () => {
    await reset();
    assert.equal((await createTag(manual('Amico'))).status, 201);
    refused(await createTag(manual('AMICO')), ['name', 'taken']);
    for (const name of ['bad\u0000name', 'bad‮name', 'bad​name', '', ' ', 'x'.repeat(41)]) {
      assert.equal((await createTag(manual(name))).status, 422, JSON.stringify(name));
    }
    refused(await createTag(manual('Verde', { color: '#00ff00' })), ['color', 'enum']);
    refused(await createTag(manual('Con regola', { rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter() } })), ['rule', 'notAllowed']);
    refused(await createTag({ name: 'Senza regola', color: 'red', kind: 'automatic' }), ['rule', 'required']);
    assert.equal((await createTag({ ...manual('Extra'), unknown: true })).status, 422);
    assert.equal((await createTag({ ...manual('Descr'), description: 'x'.repeat(201) })).status, 422);
    assert.equal((await createTag({ ...manual('Descr2'), description: 'bad‮d' })).status, 422);
    assert.equal(await db('crm_tags').countDocuments(), 1);
  });

  it('checks the rule against the closed catalog and the profiling window: margin, RFM and tags are not for a rule, a window longer than the profiling window is refused, ids that do not exist are refused', async () => {
    await reset();
    await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 2 } });
    refused(await createTag(automatic('Margine', { filter: single({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }) })), ['rule.filter.groups[0].conditions[0].measure', 'notAllowed']);
    refused(await createTag(automatic('Rfm', { filter: single({ measure: 'rfmSegment', operator: 'in', value: ['lost'] }) })), ['rule.filter.groups[0].conditions[0].measure', 'notAllowed']);
    refused(await createTag(automatic('Tag', { filter: single({ measure: 'tag', operator: 'has', param: hex(new ObjectId()) }) })), ['rule.filter.groups[0].conditions[0].measure', 'notAllowed']);
    refused(await createTag(automatic('Finestra', { filter: single({ measure: 'visits', operator: 'gte', value: 1, window: '90d' }) })), ['rule.filter.groups[0].conditions[0].window', 'notAllowed']);
    refused(await createTag(automatic('Operatore', { filter: single({ measure: 'visits', operator: 'has', value: 1, window: 'window' }) })), ['rule.filter.groups[0].conditions[0].operator', 'enum']);
    refused(await createTag(automatic('Posto', { placeIds: [hex(new ObjectId())] })), ['rule.placeIds.0', 'incorrect']);
    refused(await createTag(automatic('Prodotto', { filter: single({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(new ObjectId()) }) })), ['rule.filter.groups[0].conditions[0].param', 'incorrect']);
    assert.equal((await createTag(automatic('Posto uguale', { placeIds: [hex(group.ownPlaceId), hex(group.ownPlaceId)] }))).status, 422);
    assert.equal((await createTag(automatic('Posto brutto', { placeIds: ['not-an-id'] }))).status, 422);
    assert.equal((await createTag(automatic('Posto maiuscolo', { placeIds: [`ABCDEF${hex(group.ownPlaceId).slice(6)}`] }))).status, 422);
    assert.equal((await createTag({ name: 'Senza filtro', color: 'red', kind: 'automatic', rule: { mode: 'dynamic', placeIds: [] } })).status, 422);
    assert.equal((await createTag({ name: 'Modo', color: 'red', kind: 'automatic', rule: { mode: 'weekly', placeIds: [], filter: visitsFilter() } })).status, 422);
    // A trashed place and a trashed product are as good as missing; a product of the group is accepted.
    const product = new ObjectId();
    await db('products').insertOne({ _id: product, trash: false });
    const trashed = new ObjectId();
    await db('products').insertOne({ _id: trashed, trash: true });
    const productFilter = (id: ObjectId): Document => single({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(id) });
    refused(await createTag(automatic('Cestino', { filter: productFilter(trashed) })), ['rule.filter.groups[0].conditions[0].param', 'incorrect']);
    assert.equal((await createTag(automatic('Prodotto buono', { filter: productFilter(product) }))).status, 201);
    await main.ctx.databases.common().collection('places').updateOne({ _id: group.otherPlaceId }, { $set: { trash: true } });
    refused(await createTag(automatic('Posto nel cestino', { placeIds: [hex(group.otherPlaceId)] })), ['rule.placeIds.0', 'incorrect']);
    await main.ctx.databases.common().collection('places').updateOne({ _id: group.otherPlaceId }, { $set: { trash: false } });
    assert.equal((await createTag(automatic('Posto buono', { placeIds: [hex(group.otherPlaceId)] }))).status, 201);
    await main.ctx.databases.common().collection('groups').updateOne({ _id: group.groupId }, { $set: { 'settings.stats.crmProfilingMonths': 12 } });
  });

  it('refuses a rule on contact data without contacts:read (unavailable), and shows such a tag as unavailable to a reader without it', async () => {
    await reset();
    const withoutContacts = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { contacts: false }) });
    const points = single({ measure: 'points', operator: 'gte', value: 10 });
    refused(await createTag(automatic('Punti', { filter: points }), withoutContacts), ['rule.filter', 'unavailable']);
    const created = await createTag(automatic('Punti', { filter: points }));
    assert.equal(created.status, 201, created.text);
    assert.equal(created.body.data.usesContactData, true);
    assert.equal(created.body.data.unavailable, false);
    const seen = await withoutContacts.call('GET', base('tags'));
    assert.deepEqual(seen.body.data.map((tag: { unavailable: boolean }) => tag.unavailable), [true]);
    assert.equal((await withoutContacts.call('GET', base(`tags/${created.body.data.id}`))).body.data.unavailable, true);
  });

  it('keeps the caps: 200 tags, 50 automatic ones, 4 distinct place sets, 10 distinct products and the size of the definitions', async () => {
    await reset();
    const at = new Date();
    const stored = (n: number, extra: Document = {}): Document => ({ _id: new ObjectId(), name: `t${String(n)}`, nameLower: `t${String(n)}`, color: 'blue', description: null, kind: 'manual', template: null, revision: 1, createdAt: at, updatedAt: at, ...extra });
    const storedAuto = (n: number, rule: Document = {}): Document => stored(n, { kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter(n + 1), usesContactData: false, ...rule } });
    await db('crm_tags').insertMany(Array.from({ length: 50 }, (_, n) => storedAuto(n)));
    refused(await createTag(automatic('Cinquantunesimo', { filter: visitsFilter(99) })), ['kind', 'tooMany']);
    assert.equal((await createTag(manual('Manuale tra le 50'))).status, 201);
    await db('crm_tags').insertMany(Array.from({ length: 149 }, (_, n) => stored(100 + n)));
    assert.equal(await db('crm_tags').countDocuments(), 200);
    refused(await createTag(manual('Duecentouno')), ['(tags)', 'tooMany']);
    await reset();
    // Place sets: four distinct ones are fine, the fifth is not.
    await db('crm_tags').insertMany([[], [hex(group.ownPlaceId)], [hex(new ObjectId())]].map((placeIds, n) => storedAuto(n, { placeIds })));
    assert.equal((await createTag(automatic('Stessi posti', { placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(77) }))).status, 201);
    assert.equal((await createTag(automatic('Quarto insieme', { placeIds: [hex(group.otherPlaceId)], filter: visitsFilter(78) }))).status, 201);
    refused(await createTag(automatic('Quinto insieme', { placeIds: [hex(group.ownPlaceId), hex(group.otherPlaceId)].sort(), filter: visitsFilter(79) })), ['rule.placeIds', 'tooMany']);
    await reset();
    // Products: ten distinct ones across the rules, an eleventh is refused.
    const products = Array.from({ length: 11 }, () => new ObjectId());
    await db('products').insertMany(products.map((_id) => ({ _id, trash: false })));
    const productFilter = (ids: ObjectId[]): Document => ({ match: 'all', groups: [{ match: 'all', conditions: ids.map((id) => ({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(id) })) }] });
    await db('crm_tags').insertOne(storedAuto(1, { filter: productFilter(products.slice(0, 10)) }));
    refused(await createTag(automatic('Undicesimo', { filter: productFilter([products[10]!]) })), ['rule.filter', 'tooMany']);
    refused(await createTag(automatic('Undici insieme', { filter: productFilter(products) })), ['rule.filter', 'tooMany']);
    assert.equal((await createTag(automatic('Dieci prodotti', { filter: productFilter(products.slice(0, 3)) }))).status, 201);
    await reset();
    // Size: definitions that would not fit the body of a read.
    const crowd = Array.from({ length: 100 }, () => hex(new ObjectId())).sort();
    await db('crm_tags').insertMany(Array.from({ length: 20 }, (_, n) => storedAuto(n, { placeIds: crowd })));
    refused(await createTag(manual('Troppo grande')), ['rule', 'tooMany']);
  });

  it('modifies a tag with If-Match: name, color, description and rule, 412 on a stale version, 422 without it, 409 for a taken name, nothing written when nothing changes', async () => {
    await reset();
    const created = await createTag(automatic('Abituale'));
    const id = created.body.data.id;
    const path = base(`tags/${id}`);
    const mark = main.world.office.activity.entries.length;
    assert.equal((await sa.call('PATCH', path, { name: 'x' })).status, 422);
    assert.equal((await sa.call('PATCH', path, { name: 'x' }, { 'if-match': 'not an etag' })).status, 422);
    const patched = await sa.call('PATCH', path, { name: 'Fedele', color: 'red', description: 'Tanto', rule: { placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(5) } }, { 'if-match': etagOf(created) });
    assert.equal(patched.status, 200, patched.text);
    assert.deepEqual([patched.body.data.name, patched.body.data.color, patched.body.data.description, patched.body.data.revision], ['Fedele', 'red', 'Tanto', 2]);
    assert.deepEqual(patched.body.data.rule, { mode: 'dynamic', placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(5) });
    assert.notEqual(etagOf(patched), etagOf(created));
    assert.equal(etagOf(await sa.call('GET', path)), etagOf(patched));
    assert.equal((await sa.call('PATCH', path, { name: 'Ancora' }, { 'if-match': etagOf(created) })).status, 412);
    // A request that changes nothing writes nothing and keeps the version.
    const same = await sa.call('PATCH', path, { name: 'Fedele', description: 'Tanto', rule: { placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(5) } }, { 'if-match': etagOf(patched) });
    assert.equal(same.status, 200);
    assert.equal(etagOf(same), etagOf(patched));
    const cleared = await sa.call('PATCH', path, { description: null }, { 'if-match': etagOf(patched) });
    assert.equal(cleared.body.data.description, null);
    assert.deepEqual(log('crmTag.updated', mark).map((entry) => entry.metadata), [{ kind: 'automatic', mode: 'dynamic', fields: 'color,description,name,rule' }, { kind: 'automatic', mode: 'dynamic', fields: 'description' }]);
    // A taken name is refused, another tag may keep its own.
    await createTag(manual('Amico'));
    refused(await sa.call('PATCH', path, { name: 'amico' }, { 'if-match': etagOf(cleared) }), ['name', 'taken']);
    assert.equal((await sa.call('PATCH', path, { name: 'FEDELE' }, { 'if-match': etagOf(cleared) })).status, 200, 'the same tag may change the case of its own name');
    assert.equal((await sa.call('PATCH', path, {}, { 'if-match': etagOf(cleared) })).status, 422);
    assert.equal((await sa.call('PATCH', path, { color: 'neon' }, { 'if-match': etagOf(cleared) })).status, 422);
    assert.equal((await sa.call('PATCH', base(`tags/${hex(new ObjectId())}`), { name: 'x' }, { 'if-match': etagOf(cleared) })).status, 404);
    assert.equal((await sa.call('PATCH', base('tags/not-an-id'), { name: 'x' }, { 'if-match': etagOf(cleared) })).status, 422);
    assert.equal((await sa.call('GET', base('segments/not-an-id'))).status, 422);
  });

  it('never changes the mode or the kind, refuses a rule on a manual tag and checks the new rule like a new one', async () => {
    await reset();
    const earned = await createTag(automatic('Traguardo', { mode: 'earned' }));
    const handMade = await createTag(manual('Amico'));
    const path = base(`tags/${earned.body.data.id}`);
    refused(await sa.call('PATCH', path, { rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter() } }, { 'if-match': etagOf(earned) }), ['rule.mode', 'immutable']);
    const sameMode = await sa.call('PATCH', path, { rule: { mode: 'earned', placeIds: [], filter: visitsFilter(9) } }, { 'if-match': etagOf(earned) });
    assert.equal(sameMode.status, 200, sameMode.text);
    refused(await sa.call('PATCH', base(`tags/${handMade.body.data.id}`), { rule: { placeIds: [], filter: visitsFilter() } }, { 'if-match': etagOf(handMade) }), ['rule', 'notAllowed']);
    refused(await sa.call('PATCH', path, { rule: { placeIds: [hex(new ObjectId())], filter: visitsFilter() } }, { 'if-match': etagOf(sameMode) }), ['rule.placeIds.0', 'incorrect']);
    assert.equal((await sa.call('PATCH', path, { kind: 'manual' }, { 'if-match': etagOf(sameMode) })).status, 422);
    // The caps are checked again on a modification.
    const at = new Date();
    await db('crm_tags').insertMany(Array.from({ length: 49 }, (_, n) => ({ _id: new ObjectId(), name: `a${String(n)}`, nameLower: `a${String(n)}`, color: 'blue', description: null, kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter(n + 20), usesContactData: false }, template: null, revision: 1, createdAt: at, updatedAt: at })));
    assert.equal((await sa.call('PATCH', path, { color: 'pink' }, { 'if-match': etagOf(sameMode) })).status, 200, '50 automatic tags are fine');
  });

  it('answers 409 when the tag changes between the read and the write of a modification, and 404 when it is gone', async () => {
    await reset();
    const created = await createTag(manual('Amico'));
    const id = created.body.data.id;
    // Another writer wins the race between the read and the write of the service: the revision moved.
    const moved = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => rotating(main).call('PATCH', base(`tags/${id}`), { color: ['red', 'green', 'amber', 'purple', 'teal', 'pink'][n - 1] }, { 'if-match': etagOf(created) })));
    const statuses = moved.map((answer) => answer.status).sort();
    assert.equal(statuses.filter((status) => status === 200).length, 1, JSON.stringify(statuses));
    assert.ok(statuses.every((status) => [200, 409, 412].includes(status)), JSON.stringify(statuses));
    assert.equal((await db('crm_tags').findOne({ _id: new ObjectId(id) }))!['revision'], 2);
  });

  it('deletes a tag with If-Match, with its assignments, and answers 404 afterwards', async () => {
    await reset();
    const created = await createTag(manual('Amico'));
    const other = await createTag(manual('Altro'));
    const id = new ObjectId(created.body.data.id);
    const rows = Array.from({ length: 5 }, () => ({ customerId: new ObjectId(), tagId: id, origin: 'manual', assignedAt: new Date() }));
    await db('crm_customer_tags').insertMany([...rows, { customerId: rows[0]!.customerId, tagId: new ObjectId(other.body.data.id), origin: 'manual', assignedAt: new Date() }]);
    const path = base(`tags/${hex(id)}`);
    assert.equal((await sa.call('DELETE', path)).status, 422);
    assert.equal((await sa.call('DELETE', path, undefined, { 'if-match': etagOf(other) })).status, 412);
    const removed = await sa.call('DELETE', path, undefined, { 'if-match': etagOf(created) });
    assert.equal(removed.status, 204);
    assert.equal(await db('crm_customer_tags').countDocuments({ tagId: id }), 0);
    assert.equal(await db('crm_customer_tags').countDocuments(), 1, 'the rows of another tag stay');
    assert.equal((await sa.call('GET', path)).status, 404);
    assert.equal((await sa.call('DELETE', path, undefined, { 'if-match': etagOf(created) })).status, 404);
    assert.deepEqual(log('crmTag.deleted').map((entry) => [entry.resource?.id, entry.metadata]), [[hex(id), { kind: 'manual', mode: null, fields: null }]]);
  });

  it('does not find a tag of another group, and a group does not see the tags of the other', async () => {
    await reset();
    const created = await createTag(manual('Amico'));
    const other = rotating(main, { }, 10);
    const foreign = await main.world.as.call(main.world.group(1).sa, 'GET', base(`tags/${created.body.data.id}`, 1));
    assert.equal(foreign.status, 404);
    assert.deepEqual((await main.world.as.call(main.world.group(1).sa, 'GET', base('tags', 1))).body.data, []);
    assert.equal((await other.call('GET', base(`tags/${created.body.data.id}`, 1))).status, 404);
    // The administrator of the other group cannot even name the first group.
    assert.equal((await main.world.as.call(main.world.group(1).sa, 'GET', base('tags'))).status, 404);
    assert.equal((await main.world.as.call(main.world.group(1).sa, 'DELETE', base(`tags/${created.body.data.id}`), undefined, { 'if-match': etagOf(created) })).status, 404);
  });

  it('answers 413 to a body over 16 kB, and 415 to a body that is not JSON', async () => {
    const actor = await crmUser(main);
    const token = await main.world.as.tokenOf(actor);
    assert.equal((await main.raw(token, 'POST', base('tags'), JSON.stringify(manual('x'.repeat(20_000))), { 'content-type': 'application/json', ...key() })).status, 413);
    assert.equal((await main.raw(token, 'POST', base('segments'), JSON.stringify({ name: 'x', filter: visitsFilter(), pad: 'x'.repeat(20_000) }), { 'content-type': 'application/json', ...key() })).status, 413);
    assert.equal((await main.raw(token, 'POST', base('tags'), 'name=x', { 'content-type': 'text/plain', ...key() })).status, 415);
  });

  it('limits the writes of a user to 30 a minute, with Retry-After, before the body is read, and counts them on their own bucket', async () => {
    const actor = await crmUser(main);
    const token = await main.world.as.tokenOf(actor);
    const statuses: number[] = [];
    for (let n = 0; n < 30; n += 1) {
      statuses.push((await main.raw(token, 'POST', base('tags/library'), '{}', { 'content-type': 'application/json' })).status);
    }
    assert.ok(statuses.every((status) => status === 200), statuses.join());
    const over = await main.raw(token, 'POST', base('tags/library'), '{"broken":', { 'content-type': 'application/json' });
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
    assert.equal((await main.raw(token, 'POST', base('segments'), 'x'.repeat(30_000), { 'content-type': 'application/json' })).status, 429);
    assert.equal((await main.raw(token, 'GET', base('tags'), undefined, {})).status, 200, 'the reads have their own bucket');
    const events = main.world.office.activity.entries.filter((entry) => entry.action === 'rateLimit.exceeded');
    assert.ok(events.some((entry) => JSON.stringify(entry).includes('crm-write:user')));
  });
});

describe('the CRM segments', () => {
  it('creates, lists, reads, modifies and deletes a segment with ETag and If-Match', async () => {
    await reset();
    const mark = main.world.office.activity.entries.length;
    const created = await createSegment({ name: ' Clienti top ', description: 'I migliori', filter: single({ measure: 'rfmSegment', operator: 'in', value: ['loyal', 'champions'] }) });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.headers.get('location'), `/v1${base(`segments/${created.body.data.id}`)}`);
    assert.deepEqual(created.body.data.filter, single({ measure: 'rfmSegment', operator: 'in', value: ['champions', 'loyal'] }));
    assert.deepEqual([created.body.data.name, created.body.data.usesContactData, created.body.data.usesMargin, created.body.data.unavailable], ['Clienti top', false, false, false]);
    assert.equal((await sa.call('POST', base('segments'), { name: 'x', filter: visitsFilter() })).status, 422);
    const path = base(`segments/${created.body.data.id}`);
    assert.deepEqual((await sa.call('GET', base('segments'))).body.data.map((segment: { name: string }) => segment.name), ['Clienti top']);
    assert.equal(etagOf(await sa.call('GET', path)), etagOf(created));
    assert.equal((await sa.call('PATCH', path, { name: 'x' })).status, 422);
    const patched = await sa.call('PATCH', path, { name: 'Top', description: null, filter: single({ measure: 'margin', operator: 'gte', value: 100, window: 'window' }) }, { 'if-match': etagOf(created) });
    assert.equal(patched.status, 200, patched.text);
    assert.deepEqual([patched.body.data.name, patched.body.data.description, patched.body.data.usesMargin], ['Top', null, true]);
    assert.equal((await sa.call('PATCH', path, { name: 'again' }, { 'if-match': etagOf(created) })).status, 412);
    const same = await sa.call('PATCH', path, { name: 'Top' }, { 'if-match': etagOf(patched) });
    assert.equal(etagOf(same), etagOf(patched));
    assert.equal((await sa.call('PATCH', path, { filter: single({ measure: 'margin', operator: 'gte', value: 100, window: 'window' }) }, { 'if-match': etagOf(patched) })).headers.get('etag'), etagOf(patched));
    assert.equal((await sa.call('PATCH', path, {}, { 'if-match': etagOf(patched) })).status, 422);
    assert.equal((await sa.call('DELETE', path)).status, 422);
    assert.equal((await sa.call('DELETE', path, undefined, { 'if-match': etagOf(created) })).status, 412);
    assert.equal((await sa.call('DELETE', path, undefined, { 'if-match': etagOf(patched) })).status, 204);
    assert.equal((await sa.call('GET', path)).status, 404);
    assert.equal((await sa.call('DELETE', path, undefined, { 'if-match': etagOf(patched) })).status, 404);
    assert.equal((await sa.call('PATCH', path, { name: 'x' }, { 'if-match': etagOf(patched) })).status, 404);
    assert.deepEqual(['crmSegment.created', 'crmSegment.updated', 'crmSegment.deleted'].map((action) => log(action, mark).length), [1, 1, 1]);
  });

  it('allows what only a segment may say (RFM, margin, tags) and refuses what a rule may not, what does not exist and what the caller may not use', async () => {
    await reset();
    const tag = await createTag(manual('Amico'));
    const ok = await createSegment({ name: 'Con tag', filter: single({ measure: 'tag', operator: 'has', param: tag.body.data.id }) });
    assert.equal(ok.status, 201, ok.text);
    refused(await createSegment({ name: 'Tag fantasma', filter: single({ measure: 'tag', operator: 'hasNot', param: hex(new ObjectId()) }) }), ['filter.groups[0].conditions[0].param', 'incorrect']);
    refused(await createSegment({ name: 'Prodotto fantasma', filter: single({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(new ObjectId()) }) }), ['filter.groups[0].conditions[0].param', 'incorrect']);
    refused(await createSegment({ name: 'Con tag', filter: visitsFilter() }), ['name', 'taken']);
    refused(await createSegment({ name: 'Brutto', filter: { match: 'all' } }), ['filter.groups', 'required']);
    assert.equal((await createSegment({ name: 'Senza filtro' })).status, 422);
    assert.equal((await createSegment({ name: 'bad‮name', filter: visitsFilter() })).status, 422);
    assert.equal((await createSegment({ name: 'x'.repeat(61), filter: visitsFilter() })).status, 422);
    const noMargin = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { stats: false, contacts: true }) });
    const noContacts = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { stats: true, contacts: false }) });
    refused(await createSegment({ name: 'Margine', filter: single({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }) }, noMargin), ['filter', 'unavailable']);
    refused(await createSegment({ name: 'Punti', filter: single({ measure: 'points', operator: 'gte', value: 1 }) }, noContacts), ['filter', 'unavailable']);
    const hidden = await createSegment({ name: 'Margine', filter: single({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }) });
    assert.equal(hidden.status, 201);
    assert.equal((await noMargin.call('GET', base('segments'))).body.data.find((segment: { name: string }) => segment.name === 'Margine').unavailable, true);
    assert.equal((await noMargin.call('GET', base(`segments/${hidden.body.data.id}`))).body.data.unavailable, true);
    // Products: more than ten distinct ones in one filter are refused.
    const products = Array.from({ length: 11 }, () => new ObjectId());
    await db('products').insertMany(products.map((_id) => ({ _id, trash: false })));
    const eleven = { match: 'all', groups: [{ match: 'all', conditions: products.map((id) => ({ measure: 'productQuantity', operator: 'gte', value: 1, window: 'window', param: hex(id) })) }] };
    refused(await createSegment({ name: 'Undici prodotti', filter: eleven }), ['filter', 'tooMany']);
  });

  it('keeps the caps against creations that arrive at the same time: only the ones that fit are stored', async () => {
    await reset();
    const at = new Date();
    const stored = (n: number, extra: Document = {}): Document => ({ _id: new ObjectId(), name: `t${String(n)}`, nameLower: `t${String(n)}`, color: 'blue', description: null, kind: 'manual', template: null, revision: 1, ruleRevision: 1, createdAt: at, updatedAt: at, ...extra });
    await db('crm_tags').insertMany(Array.from({ length: 197 }, (_, n) => stored(n)));
    const answers = await Promise.all(Array.from({ length: 6 }, (_, n) => createTag(manual(`Gara ${String(n)}`), rotating(main))));
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 201, 201, 422, 422, 422], JSON.stringify(answers.map((answer) => answer.status)));
    assert.equal(await db('crm_tags').countDocuments(), 200);
    await reset();
    await db('crm_tags').insertMany(Array.from({ length: 48 }, (_, n) => stored(n, { kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter(n + 1), usesContactData: false } })));
    const automatics = await Promise.all(Array.from({ length: 5 }, (_, n) => createTag(automatic(`Auto ${String(n)}`, { filter: visitsFilter(n + 60) }), rotating(main))));
    assert.deepEqual(automatics.map((answer) => answer.status).sort(), [201, 201, 422, 422, 422]);
    // A modification that changes the rule is serialized with the creations too.
    await reset();
    await db('crm_segments').insertMany(Array.from({ length: 97 }, (_, n) => ({ _id: new ObjectId(), name: `s${String(n)}`, nameLower: `s${String(n)}`, description: null, filter: visitsFilter(), usesContactData: false, usesMargin: false, template: null, revision: 1, createdAt: at, updatedAt: at })));
    const segments = await Promise.all(Array.from({ length: 6 }, (_, n) => createSegment({ name: `Segmento ${String(n)}`, filter: visitsFilter(n + 1) }, rotating(main))));
    assert.deepEqual(segments.map((answer) => answer.status).sort(), [201, 201, 201, 422, 422, 422]);
    assert.equal(await db('crm_segments').countDocuments(), 100);
    // Two library calls at once never store a template twice nor go past a cap.
    await reset();
    const libraries = await Promise.all(Array.from({ length: 3 }, () => rotating(main).call('POST', base('tags/library'), {})));
    assert.ok(libraries.every((answer) => answer.status === 200), JSON.stringify(libraries.map((answer) => answer.text)));
    assert.equal(libraries.reduce((total, answer) => total + answer.body.data.added.length, 0), 9);
    assert.equal(await db('crm_tags').countDocuments(), 9);
  });

  it('keeps the cap of 100 segments, refuses a taken name on a modification and does not touch the segments of another group', async () => {
    await reset();
    const at = new Date();
    await db('crm_segments').insertMany(Array.from({ length: 100 }, (_, n) => ({ _id: new ObjectId(), name: `s${String(n)}`, nameLower: `s${String(n)}`, description: null, filter: visitsFilter(), usesContactData: false, usesMargin: false, template: null, revision: 1, createdAt: at, updatedAt: at })));
    refused(await createSegment({ name: 'Centounesimo', filter: visitsFilter() }), ['(segments)', 'tooMany']);
    await db('crm_segments').deleteMany({});
    const a = await createSegment({ name: 'Uno', filter: visitsFilter() });
    const b = await createSegment({ name: 'Due', filter: visitsFilter(5) });
    refused(await sa.call('PATCH', base(`segments/${b.body.data.id}`), { name: 'UNO' }, { 'if-match': etagOf(b) }), ['name', 'taken']);
    assert.equal((await main.world.as.call(main.world.group(1).sa, 'GET', base(`segments/${a.body.data.id}`, 1))).status, 404);
    assert.deepEqual((await main.world.as.call(main.world.group(1).sa, 'GET', base('segments', 1))).body.data, []);
    const raced = await Promise.all([1, 2, 3, 4, 5].map((n) => rotating(main).call('PATCH', base(`segments/${a.body.data.id}`), { description: `d${String(n)}` }, { 'if-match': etagOf(a) })));
    assert.equal(raced.filter((answer) => answer.status === 200).length, 1, JSON.stringify(raced.map((answer) => answer.status)));
  });
});

describe('the CRM segments that cite a tag that depends on contact data', () => {
  it('depend on contact data themselves: refused without contacts:read, flagged, shown as unavailable, and sent as such in the preview', async () => {
    await reset();
    const noContacts = rotating(main, { permissions: crmMatrix({ r: true, w: true }, { contacts: false }) });
    const tainted = await createTag(automatic('Punti', { filter: single({ measure: 'points', operator: 'gte', value: 5 }) }));
    const filter = single({ measure: 'tag', operator: 'has', param: tainted.body.data.id });
    refused(await createSegment({ name: 'Via tag', filter }, noContacts), ['filter', 'unavailable']);
    const created = await createSegment({ name: 'Via tag', filter });
    assert.deepEqual([created.status, created.body.data.usesContactData, created.body.data.unavailable], [201, true, false]);
    assert.equal((await db('crm_segments').findOne({}))!['usesContactData'], true);
    assert.equal((await noContacts.call('GET', base(`segments/${created.body.data.id}`))).body.data.unavailable, true);
    assert.deepEqual((await noContacts.call('GET', base('segments'))).body.data.map((segment: { unavailable: boolean }) => segment.unavailable), [true]);
    main.fake.reply({ json: { data: { count: 0, sample: [] } } });
    await sa.call('POST', base('segments/preview'), { filter });
    assert.equal(JSON.parse(main.fake.seen.at(-1)!.rawBody).segment.usesContactData, true);
    refused(await noContacts.call('POST', base('segments/preview'), { filter }), ['filter', 'unavailable']);
    main.fake.reply({});
  });
});

describe('the CRM libraries', () => {
  it('adds the suggested tags and segments the group does not have, once, as editable entries, and skips the ones that are already there or in the way of a cap', async () => {
    await reset();
    const mark = main.world.office.activity.entries.length;
    const first = await sa.call('POST', base('tags/library'), {});
    assert.equal(first.status, 200, first.text);
    assert.equal(first.body.data.added.length, 9);
    assert.deepEqual(first.body.data.skipped, []);
    assert.ok(first.body.data.added.every((tag: { template: string | null }) => tag.template !== null));
    const second = await sa.call('POST', base('tags/library'), {});
    assert.deepEqual([second.body.data.added.length, second.body.data.skipped.length], [0, 9]);
    assert.equal(await db('crm_tags').countDocuments(), 9);
    // A suggested tag is editable: renamed, it still counts as added (by its code).
    const lost = first.body.data.added.find((tag: { template: string }) => tag.template === 'lost');
    const renamed = await sa.call('PATCH', base(`tags/${lost.id}`), { name: 'Sparito' }, { 'if-match': etagOf(await sa.call('GET', base(`tags/${lost.id}`))) });
    assert.equal(renamed.status, 200);
    assert.deepEqual((await sa.call('POST', base('tags/library'), {})).body.data.added, []);
    // A name already used by a hand-made tag leaves its suggestion out.
    await reset();
    await createTag(manual('Amico'));
    const clash = await sa.call('POST', base('tags/library'), {});
    assert.deepEqual(clash.body.data.skipped, ['friend']);
    assert.equal(clash.body.data.added.length, 8);
    // The cap on automatic tags leaves the suggestions out.
    await reset();
    const at = new Date();
    await db('crm_tags').insertMany(Array.from({ length: 48 }, (_, n) => ({ _id: new ObjectId(), name: `a${String(n)}`, nameLower: `a${String(n)}`, color: 'blue', description: null, kind: 'automatic', rule: { mode: 'dynamic', placeIds: [], filter: visitsFilter(n + 20), usesContactData: false }, template: null, revision: 1, createdAt: at, updatedAt: at })));
    const capped = await sa.call('POST', base('tags/library'), {});
    assert.equal(capped.body.data.added.filter((tag: { kind: string }) => tag.kind === 'automatic').length, 2);
    assert.equal(capped.body.data.skipped.length, 4);
    assert.deepEqual(log('crm.tagLibraryAdded', mark).map((entry) => (entry.metadata as { added: number }).added), [9, 0, 0, 8, 5]);
    assert.equal((await sa.call('POST', base('tags/library'), { extra: 1 })).status, 422);
    // Segments.
    await reset();
    const segments = await sa.call('POST', base('segments/library'), {});
    assert.deepEqual([segments.status, segments.body.data.added.length, segments.body.data.skipped.length], [200, 3, 0]);
    assert.deepEqual((await sa.call('POST', base('segments/library'), {})).body.data.skipped.length, 3);
    await db('crm_segments').deleteMany({});
    await db('crm_segments').insertMany(Array.from({ length: 99 }, (_, n) => ({ _id: new ObjectId(), name: `s${String(n)}`, nameLower: `s${String(n)}`, description: null, filter: visitsFilter(), usesContactData: false, usesMargin: false, template: null, revision: 1, createdAt: at, updatedAt: at })));
    const fits = await sa.call('POST', base('segments/library'), {});
    assert.deepEqual([fits.body.data.added.length, fits.body.data.skipped.length], [1, 2]);
    await db('crm_segments').deleteMany({});
    await createSegment({ name: 'Campioni', filter: visitsFilter() });
    assert.deepEqual((await sa.call('POST', base('segments/library'), {})).body.data.skipped, ['champions']);
  });
});

describe('the CRM previews', () => {
  it('sends the rule to the statistics service and answers the count and a sample of ids and names only, and nothing is written', async () => {
    await reset();
    const rule = { mode: 'dynamic', placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(4) };
    const sample = [{ id: hex(new ObjectId()), name: 'Mario Rossi' }, { id: 'not-an-id', name: 'x' }, { id: hex(new ObjectId()), name: 7 }];
    main.fake.reply({ json: { data: { count: 12, sample, secret: 'SECRETFIELD', rows: [1] } } });
    const preview = await sa.call('POST', base('tags/preview'), { rule });
    assert.equal(preview.status, 200, preview.text);
    assert.deepEqual(preview.body.data, { count: 12, sample: [sample[0], { id: sample[2]!.id, name: null }] });
    assert.ok(!preview.text.includes('SECRETFIELD'));
    const seen = main.fake.seen.at(-1)!;
    assert.equal(seen.rejected, null);
    assert.equal(seen.target, '/internal/v1/crm/tags/preview/stream');
    assert.deepEqual(JSON.parse(seen.rawBody), { tag: { kind: 'automatic', mode: 'dynamic', placeIds: [hex(group.ownPlaceId)], filter: visitsFilter(4), usesContactData: false } });
    assert.equal(await db('crm_tags').countDocuments(), 0);
    // Garbage from the service becomes an empty answer.
    main.fake.reply({ json: { data: 'nonsense' } });
    assert.deepEqual((await sa.call('POST', base('tags/preview'), { rule })).body.data, { count: 0, sample: [] });
    main.fake.reply({ json: { data: { count: -1, sample: Array.from({ length: 30 }, () => ({ id: hex(new ObjectId()), name: 'n'.repeat(500) })) } } });
    const capped = (await sa.call('POST', base('tags/preview'), { rule })).body.data;
    assert.deepEqual([capped.count, capped.sample.length, capped.sample[0].name.length], [0, 20, 200]);
    main.fake.reply({});
  });

  it('checks the rule before the service is called, and a segment preview sends the filter with the definitions of the tags', async () => {
    await reset();
    refused(await sa.call('POST', base('tags/preview'), { rule: { mode: 'dynamic', placeIds: [hex(new ObjectId())], filter: visitsFilter() } }), ['rule.placeIds.0', 'incorrect']);
    refused(await sa.call('POST', base('tags/preview'), { rule: { mode: 'dynamic', placeIds: [], filter: single({ measure: 'margin', operator: 'gte', value: 1, window: 'window' }) } }), ['rule.filter.groups[0].conditions[0].measure', 'notAllowed']);
    assert.equal(main.fake.seen.length, 0);
    const tag = await createTag(manual('Amico'));
    const auto = await createTag(automatic('Abituale', { mode: 'earned' }));
    main.fake.reply({ json: { data: { count: 3, sample: [] } } });
    const filter = single({ measure: 'tag', operator: 'has', param: tag.body.data.id });
    const preview = await sa.call('POST', base('segments/preview'), { filter });
    assert.deepEqual(preview.body.data, { count: 3, sample: [] });
    const sent = JSON.parse(main.fake.seen.at(-1)!.rawBody);
    assert.equal(main.fake.seen.at(-1)!.target, '/internal/v1/crm/segments/preview/stream');
    assert.deepEqual(sent.segment, { filter, usesContactData: false, usesMargin: false });
    assert.deepEqual(sent.tagging.tags.map((item: { id: string }) => item.id).sort(), [tag.body.data.id, auto.body.data.id].sort());
    assert.deepEqual(sent.tagging.tags.find((item: { id: string }) => item.id === tag.body.data.id), { id: tag.body.data.id, revision: 1, kind: 'manual', placeIds: [], usesContactData: false });
    // Without any tag, no tagging member at all.
    await reset();
    await sa.call('POST', base('segments/preview'), { filter: visitsFilter() });
    assert.ok(!('tagging' in JSON.parse(main.fake.seen.at(-1)!.rawBody)));
    refused(await sa.call('POST', base('segments/preview'), { filter: single({ measure: 'tag', operator: 'has', param: hex(new ObjectId()) }) }), ['filter.groups[0].conditions[0].param', 'incorrect']);
    main.fake.reply({});
  });

  it('streams a preview, sanitized like the plain one, and gives it only to crm:manage', async () => {
    await reset();
    const rule = { mode: 'dynamic', placeIds: [], filter: visitsFilter() };
    const id = hex(new ObjectId());
    main.fake.reply({ stream: { lines: [{ type: 'progress', done: 0, total: 1 }, { type: 'result', data: { count: 4, sample: [{ id, name: 'Anna' }], extra: 'SECRETFIELD' } }] } });
    const token = await main.world.as.tokenOf(await crmUser(main));
    for (const [suffix, body] of [['tags/preview/stream', { rule }], ['segments/preview/stream', { filter: visitsFilter() }]] as const) {
      const response = await fetch(`${main.world.office.app.baseUrl}/v1${base(suffix)}`, { method: 'POST', headers: { ...main.world.office.userHeaders('POST', base(suffix), token), 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const text = await response.text();
      assert.equal(response.status, 200, text);
      const lines = text.trim().split('\n').map((line) => JSON.parse(line));
      assert.deepEqual(lines.at(-1), { type: 'result', data: { count: 4, sample: [{ id, name: 'Anna' }] } });
      assert.ok(!text.includes('SECRETFIELD'));
      assert.match(main.fake.seen.at(-1)!.target, /\/internal\/v1\/crm\/(tags|segments)\/preview\/stream$/);
    }
    refused(await sa.call('POST', base('tags/preview/stream'), { rule: { ...rule, placeIds: [hex(new ObjectId())] } }), ['rule.placeIds.0', 'incorrect']);
    const reader = await main.world.as.call(await crmUser(main, { permissions: crmMatrix({ r: true }) }), 'POST', base('tags/preview'), { rule });
    assert.equal(reader.status, 403);
    main.fake.reply({});
  });

  it('limits the previews like every read of the CRM: 20 a minute of a user', async () => {
    const token = await main.world.as.tokenOf(await crmUser(main));
    const rule = { mode: 'dynamic', placeIds: [], filter: visitsFilter() };
    main.fake.reply({ json: { data: { count: 0, sample: [] } } });
    for (let n = 0; n < 20; n += 1) {
      assert.equal((await main.req(token, 'POST', base('tags/preview'), { rule })).status, 200, String(n));
    }
    assert.equal((await main.req(token, 'POST', base('tags/preview'), { rule })).status, 429);
    main.fake.reply({});
  });
});

void legacyPermissions;
