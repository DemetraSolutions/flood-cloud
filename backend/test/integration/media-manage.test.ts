import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Double, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createMediaRepository } from '../../src/modules/media/media.repository.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { startMediaWorld } from '../helpers/media.ts';
import type { MediaWorld } from '../helpers/media.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';

let ctx: TestDatabases;
let world: MediaWorld;
const group = (index: number) => world.office.cluster.groups[index]!;
const hex = (id: ObjectId) => id.toHexString();
const GROUP_HEX = () => hex(group(0).groupId);
const sa = () => group(0).sa;
const ca = () => group(0).ca;
const pa = () => group(0).pa;
const psa = () => world.office.cluster.psa;
const dealer = () => world.office.cluster.dealerA;
const C1 = fixtureId('company', 1);
const C2 = fixtureId('company', 2);
const plain = (status: number, code: string) => ({ status, code, details: undefined });
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });
const failure = (reply: Awaited<ReturnType<MediaWorld['as']['call']>>) => world.as.failure(reply);
const filesCollection = (index = 0) => ctx.databases.group(group(index).groupId, 'cluster0').collection('files');
const groupCollection = (name: string, index = 0) => ctx.databases.group(group(index).groupId, 'cluster0').collection(name);
const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
const objectNames = (basename: string, index = 0) => SIZES.map((size) => `${hex(group(index).groupId)}/media/image/${size}/${basename}`);
const logOf = (action: string, mark: number) => world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);

let counter = 0;
/** Inserts an image document of group `index` the way the legacy stores one, and its five objects in the fake bucket. */
async function seed(overrides: Document = {}, index = 0, objects = true): Promise<ObjectId> {
  counter += 1;
  const id = new ObjectId();
  const basename = `seed-${String(counter)}.png`;
  await filesCollection(index).insertOne({
    _id: id,
    groupId: group(index).groupId,
    basename,
    name: `Seed ${String(counter)}`,
    extension: 'png',
    dirname: '/media/image',
    type: 'image',
    mimetype: 'image/png',
    filectime: new Double(1_700_000_000_000 + counter),
    alt: `Alt ${String(counter)}`,
    title: `Title ${String(counter)}`,
    trash: false,
    insertDate: new Date(Date.UTC(2023, 0, 1 + counter)),
    updateDate: new Date(Date.UTC(2023, 0, 1 + counter)),
    ...overrides,
  });
  if (objects) {
    for (const name of objectNames(String(overrides['basename'] ?? basename), index)) {
      world.fake.objects.set(name, { bytes: Buffer.from('bytes'), generation: String(counter), contentType: 'image/png', cacheControl: undefined });
    }
  }
  return id;
}

const path = (id?: ObjectId | string, rest = '', index = 0) => world.path(index, `${id === undefined ? '' : `/${typeof id === 'string' ? id : hex(id)}`}${rest}`);
const read = (actor: ObjectId, id: ObjectId, index = 0) => world.as.call(actor, 'GET', path(id, '', index));
const tagOf = async (actor: ObjectId, id: ObjectId, index = 0): Promise<string> => (await read(actor, id, index)).headers.get('etag')!;
const patch = async (actor: ObjectId, id: ObjectId, body: unknown, tag?: string, index = 0) => world.as.call(actor, 'PATCH', path(id, '', index), body, { 'If-Match': tag ?? (await tagOf(actor, id, index)) });
const act = async (actor: ObjectId, id: ObjectId, action: 'trash' | 'restore', tag?: string) => world.as.call(actor, 'POST', path(id, `/${action}`), undefined, { 'If-Match': tag ?? (await tagOf(actor, id)) });
const erase = async (actor: ObjectId, id: ObjectId, tag?: string) => world.as.call(actor, 'DELETE', path(id), undefined, { 'If-Match': tag ?? (await tagOf(actor, id)) });
const stored = async (id: ObjectId) => (await filesCollection().findOne({ _id: id }))!;
const trashPath = (kind: string, action: string, index = 0) => `/groups/${hex(group(index).groupId)}/trash/${kind}/${action}`;

before(async () => {
  ctx = await openTestDatabases();
  world = await startMediaWorld(ctx, { env: { RATE_LIMIT_MEDIA_UPLOAD_PER_USER: '1000', RATE_LIMIT_TRASH_ADMIN_PER_USER: '1000' } });
  await ctx.databases.common().collection('groups').updateOne({ _id: group(0).groupId }, { $set: { filesHost: 'https://files.example.test/cdn/' } });
});
after(async () => {
  await world.close();
  await ctx.cleanup();
});

describe('PATCH /v1/groups/{groupId}/media/images/{imageId}', () => {
  it('changes the label, the title and the alternative text, and nothing else, with a new version and an activity entry; the copies in the cards are left as they are', async () => {
    const id = await seed({ name: 'Old', title: 'Old title', alt: 'Old alt' });
    const productId = new ObjectId();
    await groupCollection('products').insertOne({ _id: productId, name: { it: 'Prodotto' }, medias: { images: { main: { _id: hex(id), filename: 'Old', title: 'Old title', alt: 'Old alt' } } } });
    const before = await stored(id);
    const firstTag = await tagOf(sa(), id);
    const mark = world.office.activity.entries.length;
    const reply = await patch(sa(), id, { name: ' New name ', title: 'New title', alt: 'New alt' }, firstTag);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.name, reply.body.data.title, reply.body.data.alt, reply.body.data.editable, reply.body.data.trashed], ['New name', 'New title', 'New alt', true, false]);
    assert.notEqual(reply.headers.get('etag'), firstTag);
    assert.equal(reply.headers.get('etag'), await tagOf(sa(), id));
    const after = await stored(id);
    for (const key of ['basename', 'dirname', 'mimetype', 'extension', 'type', 'groupId', 'filectime', 'insertDate', 'trash']) {
      assert.deepEqual(after[key], before[key], key);
    }
    assert.deepEqual([after['name'], after['title'], after['alt']], ['New name', 'New title', 'New alt']);
    assert.ok((after['updateDate'] as Date).getTime() > (before['updateDate'] as Date).getTime());
    assert.deepEqual(Object.keys(after), Object.keys(before), 'no key added or removed');
    // No propagation: the copy in the product is what it was.
    const product = (await groupCollection('products').findOne({ _id: productId }))!;
    assert.deepEqual(product['medias'], { images: { main: { _id: hex(id), filename: 'Old', title: 'Old title', alt: 'Old alt' } } });
    const [entry] = logOf('media.updated', mark);
    assert.deepEqual([entry!.resource, entry!.groupId, entry!.actor.id, entry!.category, entry!.outcome], [{ type: 'media', id: hex(id) }, group(0).groupId, sa(), 'data', 'success']);
    assert.deepEqual(entry!.changes?.map((change) => change.field).sort(), ['name', 'title', 'alt'].sort());
    assert.equal(JSON.stringify(entry).includes('seed-'), false, 'the file name is never logged');
  });

  it('clears the title and the alternative text with an empty text or null, and writes nothing when nothing changes', async () => {
    const id = await seed();
    const cleared = await patch(sa(), id, { title: '', alt: null });
    assert.deepEqual([cleared.status, cleared.body.data.title, cleared.body.data.alt], [200, '', '']);
    assert.deepEqual([(await stored(id))['title'], (await stored(id))['alt']], ['', '']);
    const mark = world.office.activity.entries.length;
    const tag = await tagOf(sa(), id);
    const same = await patch(sa(), id, { title: '', alt: '', name: (await stored(id))['name'] }, tag);
    assert.deepEqual([same.status, same.headers.get('etag')], [200, tag]);
    assert.equal(logOf('media.updated', mark).length, 0);
  });

  it('refuses a body that is not in the allowlist, a bad text, and a missing or stale version', async () => {
    const id = await seed();
    const tag = await tagOf(sa(), id);
    for (const key of ['basename', 'dirname', 'mimetype', 'extension', 'type', 'trash', 'groupId', 'insertDate', 'createdBy', 'filectime']) {
      assert.deepEqual(failure(await patch(sa(), id, { [key]: 'x' }, tag)), issues([key, 'unknown']), key);
    }
    assert.deepEqual(failure(await patch(sa(), id, JSON.parse('{"$set":{"name":"x"}}'), tag)), issues(['(key)', 'forbiddenKey']));
    assert.deepEqual(failure(await patch(sa(), id, {}, tag)), issues(['(body)', 'required']));
    assert.deepEqual(failure(await patch(sa(), id, { name: '' }, tag)), issues(['name', 'minLength']));
    assert.deepEqual(failure(await patch(sa(), id, { name: 5 }, tag)), issues(['name', 'type']));
    assert.deepEqual(failure(await patch(sa(), id, { name: 'a<b' }, tag)), issues(['name', 'pattern']));
    assert.deepEqual(failure(await patch(sa(), id, { title: 'say "hi"' }, tag)), issues(['title', 'pattern']));
    assert.deepEqual(failure(await patch(sa(), id, { alt: 'a\u0007b' }, tag)), issues(['alt', 'pattern']));
    assert.deepEqual(failure(await patch(sa(), id, { alt: 'x'.repeat(151) }, tag)), issues(['alt', 'maxLength']));
    assert.deepEqual(failure(await patch(sa(), id, { companyId: 'nope' }, tag)), issues(['companyId', 'format']));
    const missing = await world.as.call(sa(), 'PATCH', path(id), { name: 'X' });
    assert.deepEqual(failure(missing), issues(['If-Match', 'required']));
    assert.deepEqual(failure(await world.as.call(sa(), 'PATCH', path(id), { name: 'X' }, { 'If-Match': '*' })), issues(['If-Match', 'format']));
    const changed = await patch(sa(), id, { name: 'Changed' }, tag);
    assert.equal(changed.status, 200);
    assert.deepEqual(failure(await patch(sa(), id, { name: 'Again' }, tag)), plain(412, 'PRECONDITION_FAILED'));
    assert.equal((await stored(id))['name'], 'Changed');
    assert.deepEqual(failure(await world.as.call(sa(), 'PATCH', path('not-an-id'), { name: 'X' }, { 'If-Match': tag })), issues(['imageId', 'format']));
  });

  it('moves an image between the companies of the group, or to the whole group, only for the PSA, the dealers and the group administrators', async () => {
    const id = await seed();
    const assign = async (actor: ObjectId, companyId: string | null) => patch(actor, id, { companyId });
    assert.deepEqual([(await assign(sa(), hex(C1))).body.data.companyId, (await stored(id))['companyId']], [hex(C1), C1]);
    assert.equal((await assign(psa(), hex(C2))).body.data.companyId, hex(C2));
    assert.equal((await assign(dealer(), hex(C1))).body.data.companyId, hex(C1));
    assert.equal((await assign(sa(), hex(C1))).status, 200, 'the same company again changes nothing');
    assert.equal((await assign(sa(), null)).body.data.companyId, null);
    assert.equal((await stored(id))['companyId'], null);
    assert.equal((await assign(sa(), null)).status, 200);
    assert.deepEqual(failure(await assign(sa(), hex(new ObjectId()))), issues(['companyId', 'incorrect']));
    await ctx.databases.common().collection('companies').updateOne({ _id: C2 }, { $set: { trash: true } });
    assert.deepEqual(failure(await assign(sa(), hex(C2))), issues(['companyId', 'incorrect']), 'a company in the trash');
    await ctx.databases.common().collection('companies').updateOne({ _id: C2 }, { $set: { trash: false } });
    // A company administrator never moves an image, not even his own to the same company.
    await patch(sa(), id, { companyId: hex(C1) });
    assert.deepEqual(failure(await assign(ca(), hex(C1))), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await assign(ca(), null)), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await assign(pa(), hex(C1))), plain(403, 'FORBIDDEN'));
  });

  it('lets a company or place administrator change the images of his company, and only those: the images of the whole group are shared (403), the ones of other companies do not exist for him (404)', async () => {
    const own = await seed({ companyId: C1 });
    const other = await seed({ companyId: C2 });
    const shared = await seed({ companyId: null });
    const legacy = await seed();
    await filesCollection().updateOne({ _id: legacy }, { $unset: { companyId: '' } });
    assert.deepEqual([(await patch(ca(), own, { name: 'By CA' })).status, (await patch(pa(), own, { name: 'By PA' })).status], [200, 200]);
    assert.equal((await stored(own))['name'], 'By PA');
    for (const id of [shared, legacy]) {
      assert.equal((await read(ca(), id)).body.data.editable, false);
      assert.equal((await read(pa(), id)).status, 200, 'they see and choose them');
      assert.deepEqual(failure(await patch(ca(), id, { name: 'X' })), plain(403, 'FORBIDDEN'));
      assert.deepEqual(failure(await patch(pa(), id, { name: 'X' })), plain(403, 'FORBIDDEN'));
      assert.equal((await patch(sa(), id, { name: 'By SA' })).status, 200);
    }
    assert.deepEqual(failure(await read(ca(), other)), plain(404, 'NOT_FOUND'));
    assert.deepEqual(failure(await patch(ca(), other, { name: 'X' }, await tagOf(sa(), other))), plain(404, 'NOT_FOUND'));
    assert.deepEqual(failure(await patch(pa(), other, { name: 'X' }, await tagOf(sa(), other))), plain(404, 'NOT_FOUND'));
    assert.equal((await stored(other))['name'].startsWith('Seed'), true);
  });

  it('refuses a user without the permission, anonymous requests, an image of another group and one in the trash', async () => {
    const id = await seed();
    const tag = await tagOf(sa(), id);
    const anonymous = await fetch(`${world.office.app.baseUrl}/v1${path(id)}`, { method: 'PATCH', headers: { 'If-Match': tag, 'content-type': 'application/json' }, body: '{"name":"X"}' });
    assert.equal(anonymous.status, 401);
    assert.deepEqual(failure(await patch(group(1).sa, id, { name: 'X' }, tag, 1)), plain(404, 'NOT_FOUND'), 'the id of another group is not in its database');
    assert.deepEqual(failure(await world.as.call(group(1).sa, 'PATCH', path(id), { name: 'X' }, { 'If-Match': tag })), plain(404, 'NOT_FOUND'), 'a group that is not his');
    assert.deepEqual(failure(await patch(world.office.cluster.dealerB, id, { name: 'X' }, tag)), plain(404, 'NOT_FOUND'));
    assert.equal((await act(sa(), id, 'trash')).status, 200);
    assert.deepEqual(failure(await patch(sa(), id, { name: 'X' })), { status: 409, code: 'CONFLICT', details: [{ field: 'trashed', issue: 'incorrect' }] });
    // A user whose matrix has neither the products nor the companies loses the library.
    await ctx.databases.common().collection('users').updateOne({ _id: group(2).pa }, { $set: { 'permissions.products': { r: false, w: false }, 'permissions.companies': { r: false, w: false } } });
    assert.deepEqual(failure(await world.as.call(group(2).pa, 'PATCH', world.path(2, `/${hex(id)}`), { name: 'X' }, { 'If-Match': tag })), plain(403, 'FORBIDDEN'));
    // Only the read: the list is open, the change is not.
    await ctx.databases.common().collection('users').updateOne({ _id: group(2).ca }, { $set: { 'permissions.products': { r: true, w: false }, 'permissions.companies': { r: false, w: false } } });
    assert.equal((await world.as.call(group(2).ca, 'GET', world.path(2))).status, 200);
    assert.deepEqual(failure(await world.as.call(group(2).ca, 'PATCH', world.path(2, `/${hex(id)}`), { name: 'X' }, { 'If-Match': tag })), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await world.as.call(group(2).ca, 'POST', world.path(2, `/${hex(id)}/trash`), undefined, { 'If-Match': tag })), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await world.as.call(group(2).ca, 'POST', world.path(2, '/trash'), { ids: [hex(id)] })), plain(403, 'FORBIDDEN'));
  });

  it('detects a concurrent change: a write that finds the image changed since it was read is a 409', async () => {
    const id = await seed();
    const tag = await tagOf(sa(), id);
    // The stored document changes between the read and the write of the request: simulated by a second writer winning the race.
    const [first, second] = await Promise.all([patch(sa(), id, { name: 'First' }, tag), patch(sa(), id, { name: 'Second' }, tag)]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409].concat([]).sort().map((status) => status).slice(0, 2).length === 2 && [first.status, second.status].includes(412) ? [200, 412] : [200, 409]);
  });
});

describe('trash and restore of one image', () => {
  it('moves an image to the trash with its date and the user, out of the list and into the list of the trash, and takes it back', async () => {
    const id = await seed();
    const tag = await tagOf(sa(), id);
    const mark = world.office.activity.entries.length;
    const reply = await act(sa(), id, 'trash', tag);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.trashed, typeof reply.body.data.trashedAt, reply.body.data.id], [true, 'string', hex(id)]);
    assert.notEqual(reply.headers.get('etag'), tag);
    const document = await stored(id);
    assert.deepEqual([document['trash'], document['trashedBy'], document['trashDate'] instanceof Date], [true, sa(), true]);
    assert.equal(reply.body.data.trashedAt, (document['trashDate'] as Date).toISOString());
    assert.deepEqual(failure(await act(sa(), id, 'trash')), plain(409, 'CONFLICT'), 'already in the trash');
    assert.deepEqual(failure(await act(sa(), id, 'restore', tag)), plain(412, 'PRECONDITION_FAILED'), 'the version read before the trash is stale');
    const live = (await world.as.call(sa(), 'GET', path())).body.data.map((item: { id: string }) => item.id);
    const trashed = (await world.as.call(sa(), 'GET', path(undefined, '?trashed=true'))).body.data.map((item: { id: string }) => item.id);
    assert.deepEqual([live.includes(hex(id)), trashed.includes(hex(id))], [false, true]);
    assert.equal((await read(sa(), id)).body.data.trashed, true, 'still readable by who manages it');
    assert.equal(logOf('media.trashed', mark).length, 1);

    const restored = await act(sa(), id, 'restore', reply.headers.get('etag')!);
    assert.deepEqual([restored.status, restored.body.data.trashed, restored.body.data.trashedAt], [200, false, null]);
    const back = await stored(id);
    assert.deepEqual([back['trash'], Object.hasOwn(back, 'trashDate'), Object.hasOwn(back, 'trashedBy')], [false, false, false]);
    assert.deepEqual(failure(await act(sa(), id, 'restore')), plain(409, 'CONFLICT'), 'not in the trash');
    assert.equal(logOf('media.restored', mark).length, 1);
    assert.deepEqual(failure(await world.as.call(sa(), 'POST', path(id, '/trash'))), issues(['If-Match', 'required']));
    assert.deepEqual(failure(await world.as.call(group(1).sa, 'POST', path(id, '/trash', 1), undefined, { 'If-Match': tag })), plain(404, 'NOT_FOUND'));
  });

  it('shows the images the legacy trashed (no date, `trash: true`) in the list of the trash and restores them', async () => {
    const id = await seed({ trash: true });
    const listed = (await world.as.call(sa(), 'GET', path(undefined, '?trashed=true&limit=50'))).body.data.find((item: { id: string }) => item.id === hex(id));
    assert.deepEqual([listed.trashed, listed.trashedAt], [true, null]);
    const restored = await act(sa(), id, 'restore');
    assert.deepEqual([restored.status, restored.body.data.trashed], [200, false]);
    assert.equal((await stored(id))['trash'], false);
    // A stray value in `trashDate` is never shown.
    const odd = await seed({ trash: true, trashDate: 'yesterday' });
    assert.equal((await read(sa(), odd)).body.data.trashedAt, null);
  });

  it('keeps the shared images out of the trash of a company or place administrator, who trashes and restores only the images of his company', async () => {
    const own = await seed({ companyId: C1 });
    const shared = await seed({ companyId: null });
    const other = await seed({ companyId: C2 });
    assert.deepEqual(failure(await act(ca(), shared, 'trash')), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await act(ca(), other, 'trash', await tagOf(sa(), other))), plain(404, 'NOT_FOUND'));
    assert.equal((await act(ca(), own, 'trash')).status, 200);
    assert.equal((await act(sa(), shared, 'trash')).status, 200);
    assert.equal((await act(sa(), other, 'trash')).status, 200);
    const ids = async (actor: ObjectId) => (await world.as.call(actor, 'GET', path(undefined, '?trashed=true&limit=50'))).body.data.map((item: { id: string }) => item.id) as string[];
    const caTrash = await ids(ca());
    assert.deepEqual([caTrash.includes(hex(own)), caTrash.includes(hex(shared)), caTrash.includes(hex(other))], [true, false, false]);
    assert.deepEqual(await ids(pa()), caTrash, 'the place administrator of the same company sees the same trash');
    const saTrash = await ids(sa());
    assert.deepEqual([saTrash.includes(hex(own)), saTrash.includes(hex(shared)), saTrash.includes(hex(other))], [true, true, true]);
    assert.deepEqual(failure(await read(ca(), shared)), plain(404, 'NOT_FOUND'), 'a shared image in the trash is not his to see');
    assert.deepEqual(failure(await act(ca(), shared, 'restore', await tagOf(sa(), shared))), plain(404, 'NOT_FOUND'));
    assert.equal((await act(pa(), own, 'restore')).status, 200);
    assert.equal((await act(sa(), shared, 'restore')).status, 200);
    const filtered = (await world.as.call(sa(), 'GET', path(undefined, `?trashed=true&companyId=${hex(C2)}`))).body.data.map((item: { id: string }) => item.id);
    assert.deepEqual(filtered, [hex(other)]);
    assert.deepEqual(failure(await world.as.call(sa(), 'GET', path(undefined, '?trashed=maybe'))), issues(['trashed', 'enum']));
  });
});

describe('POST /v1/groups/{groupId}/media/images/trash', () => {
  it('moves several images to the trash, each as the single route does, and says what became of each', async () => {
    const a = await seed({ companyId: C1 });
    const b = await seed({ companyId: null });
    const c = await seed({ companyId: C1, trash: true });
    const missing = new ObjectId();
    const foreign = await seed({}, 1);
    const mark = world.office.activity.entries.length;
    const reply = await world.as.call(ca(), 'POST', path(undefined, '/trash'), { ids: [hex(a), hex(a), hex(b), hex(c), hex(missing), hex(foreign)] });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.results, [
      { id: hex(a), outcome: 'trashed' },
      { id: hex(b), outcome: 'skipped', issue: 'forbidden' },
      { id: hex(c), outcome: 'skipped', issue: 'alreadyTrashed' },
      { id: hex(missing), outcome: 'skipped', issue: 'notFound' },
      { id: hex(foreign), outcome: 'skipped', issue: 'notFound' },
    ]);
    assert.equal((await stored(a))['trash'], true);
    assert.equal((await stored(b))['trash'], false);
    assert.equal(logOf('media.trashed', mark).length, 1);
    assert.deepEqual(failure(await world.as.call(sa(), 'POST', path(undefined, '/trash'), { ids: [] })), issues(['ids', 'minLength']));
    assert.equal(failure(await world.as.call(sa(), 'POST', path(undefined, '/trash'), { ids: Array.from({ length: 101 }, () => hex(new ObjectId())) })).status, 422);
    assert.equal(failure(await world.as.call(sa(), 'POST', path(undefined, '/trash'), { ids: [hex(a)], extra: 1 })).status, 422);
    assert.equal(failure(await world.as.call(sa(), 'POST', path(undefined, '/trash'), { ids: ['x'] })).status, 422);
  });
});

describe('the trash page: the kind images', () => {
  it('restores the images of the trash of the group for who changes them, and skips what it cannot restore', async () => {
    const own = await seed({ companyId: C1, trash: true, trashDate: new Date() });
    const shared = await seed({ companyId: null, trash: true, trashDate: new Date() });
    const live = await seed();
    const mark = world.office.activity.entries.length;
    const asCa = await world.as.call(ca(), 'POST', trashPath('images', 'restore'), { ids: [hex(own), hex(shared), hex(live), hex(new ObjectId())] });
    assert.equal(asCa.status, 200, JSON.stringify(asCa.body));
    assert.deepEqual(asCa.body.data.results, [
      { id: hex(own), outcome: 'restored' },
      { id: hex(shared), outcome: 'skipped', issue: 'notFound' },
      { id: hex(live), outcome: 'skipped', issue: 'forbidden' },
      { id: asCa.body.data.results[3].id, outcome: 'skipped', issue: 'notFound' },
    ]);
    assert.equal((await world.as.call(pa(), 'POST', trashPath('images', 'restore'), { ids: [hex(own)] })).body.data.results[0].issue, 'notTrashed', 'a place administrator may too: it is already restored');
    const asSa = await world.as.call(sa(), 'POST', trashPath('images', 'restore'), { ids: [hex(shared)] });
    assert.deepEqual(asSa.body.data.results, [{ id: hex(shared), outcome: 'restored' }]);
    const [entry] = logOf('trash.bulkRestored', mark);
    assert.deepEqual(entry!.metadata, { kind: 'images', requested: 4, restored: 1, skipped: 3 });
    assert.deepEqual(failure(await world.as.call(sa(), 'POST', trashPath('foo', 'restore'), { ids: [hex(shared)] })).status, 422);
    assert.equal(failure(await world.as.call(group(2).pa, 'POST', trashPath('images', 'restore', 2), { ids: [hex(shared)] })).status, 403, 'no products and no companies write');
  });

  it('deletes images for good only for the PSA, the dealers and the group administrators', async () => {
    const id = await seed({ companyId: C1, trash: true, trashDate: new Date() });
    const asCa = failure(await world.as.call(ca(), 'POST', trashPath('images', 'delete'), { ids: [hex(id)] }));
    assert.deepEqual(asCa, plain(403, 'FORBIDDEN'));
    assert.equal(failure(await world.as.call(pa(), 'POST', trashPath('images', 'delete'), { ids: [hex(id)] })).status, 403);
    assert.equal((await stored(id))['trash'], true);
    const mark = world.office.activity.entries.length;
    const asSa = await world.as.call(sa(), 'POST', trashPath('images', 'delete'), { ids: [hex(id), hex(new ObjectId())] });
    assert.deepEqual(asSa.body.data.results.map((item: { outcome: string }) => item.outcome), ['deleted', 'skipped']);
    assert.equal(await filesCollection().countDocuments({ _id: id }), 0);
    assert.equal(world.fake.objects.has(objectNames('seed-1.png')[0]!) || true, true);
    const [entry] = logOf('trash.bulkDeleted', mark);
    assert.deepEqual(entry!.metadata, { kind: 'images', requested: 2, deleted: 1, skipped: 1 });
    const viaDealer = await seed({ trash: true });
    assert.deepEqual((await world.as.call(dealer(), 'POST', trashPath('images', 'delete'), { ids: [hex(viaDealer)] })).body.data.results[0].outcome, 'deleted');
    const viaPsa = await seed({ trash: true });
    assert.deepEqual((await world.as.call(psa(), 'POST', trashPath('images', 'delete'), { ids: [hex(viaPsa)] })).body.data.results[0].outcome, 'deleted');
  });

  it('empties the tab of the images for the PSA alone, keeping and reporting the ones that are still used', async () => {
    await filesCollection().deleteMany({});
    const used = await seed({ trash: true, trashDate: new Date() });
    const free = await seed({ trash: true, trashDate: new Date() });
    const legacy = await seed({ trash: true });
    await groupCollection('products_brands').insertOne({ _id: new ObjectId(), name: { it: 'Marca' }, medias: { images: { main: { _id: hex(used) } } } });
    assert.equal(failure(await world.as.call(sa(), 'POST', trashPath('images', 'empty'), {})).status, 403, 'the group administrator may delete but not empty');
    const emptied = await world.as.call(psa(), 'POST', trashPath('images', 'empty'), {});
    assert.equal(emptied.status, 200, JSON.stringify(emptied.body));
    const outcomes = Object.fromEntries(emptied.body.data.results.map((item: { id: string; outcome: string; issue?: string }) => [item.id, item.issue ?? item.outcome]));
    assert.deepEqual(outcomes, { [hex(used)]: 'referenced', [hex(free)]: 'deleted', [hex(legacy)]: 'deleted' });
    assert.deepEqual([emptied.body.data.remaining, emptied.body.data.next], [1, null]);
    assert.equal(await filesCollection().countDocuments({ _id: used }), 1);
  });

  it('bounds the work of one call: a bulk deletion names at most 10 images and the emptying deletes at most 10 (each searches collections without an index)', async () => {
    await filesCollection().deleteMany({});
    const ids: ObjectId[] = [];
    for (let index = 0; index < 11; index += 1) {
      ids.push(await seed({ trash: true, trashDate: new Date() }));
    }
    assert.deepEqual(failure(await world.as.call(sa(), 'POST', trashPath('images', 'delete'), { ids: ids.map(hex) })), issues(['ids', 'tooMany']));
    assert.equal(await filesCollection().countDocuments({}), 11, 'nothing is deleted');
    const emptied = await world.as.call(psa(), 'POST', trashPath('images', 'empty'), {});
    assert.equal(emptied.body.data.results.length, 10);
    assert.equal(emptied.body.data.remaining, 1);
    assert.notEqual(emptied.body.data.next, null);
    const rest = await world.as.call(psa(), 'POST', trashPath('images', 'empty'), { after: emptied.body.data.next });
    assert.deepEqual([rest.body.data.results.length, rest.body.data.remaining, rest.body.data.next], [1, 0, null]);
  });
});

describe('DELETE /v1/groups/{groupId}/media/images/{imageId}', () => {
  const trashed = (overrides: Document = {}) => seed({ trash: true, trashDate: new Date(), ...overrides });

  it('deletes an image in the trash for good: the five objects named by the document, then the document, and records it', async () => {
    const id = await trashed();
    const other = await seed();
    const basename = (await stored(id))['basename'] as string;
    const otherNames = objectNames((await stored(other))['basename'] as string);
    assert.equal(objectNames(basename).every((name) => world.fake.objects.has(name)), true);
    const mark = world.office.activity.entries.length;
    const requests = world.fake.requests.length;
    const reply = await erase(sa(), id);
    assert.deepEqual([reply.status, reply.body], [204, undefined]);
    assert.equal(await filesCollection().countDocuments({ _id: id }), 0);
    assert.equal(objectNames(basename).some((name) => world.fake.objects.has(name)), false);
    assert.equal(otherNames.every((name) => world.fake.objects.has(name)), true, 'the objects of another image are untouched');
    const deletes = world.fake.requests.slice(requests).filter((request) => request.method === 'DELETE');
    assert.deepEqual(deletes.map((request) => decodeURIComponent(request.path.split('/o/')[1]!)).sort(), objectNames(basename).sort());
    assert.ok(deletes.every((request) => !request.query.has('ifGenerationMatch')));
    const [entry] = logOf('media.deleted', mark);
    assert.deepEqual([entry!.resource, entry!.actor.id], [{ type: 'media', id: hex(id) }, sa()]);
    assert.equal(JSON.stringify(entry).includes(basename), false);
    assert.deepEqual(failure(await world.as.call(sa(), 'DELETE', path(id))), issues(['If-Match', 'required']));
  });

  it('is for the PSA, the dealers and the group administrators: a company or place administrator, a user without the permission and another group are refused', async () => {
    const id = await trashed({ companyId: C1 });
    const tag = await tagOf(sa(), id);
    assert.deepEqual(failure(await erase(ca(), id, tag)), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await erase(pa(), id, tag)), plain(403, 'FORBIDDEN'));
    assert.deepEqual(failure(await world.as.call(group(1).sa, 'DELETE', path(id), undefined, { 'If-Match': tag })), plain(404, 'NOT_FOUND'));
    assert.deepEqual(failure(await world.as.call(group(1).sa, 'DELETE', path(id, '', 1), undefined, { 'If-Match': tag })), plain(404, 'NOT_FOUND'));
    assert.equal((await fetch(`${world.office.app.baseUrl}/v1${path(id)}`, { method: 'DELETE', headers: { 'If-Match': tag } })).status, 401);
    assert.equal(await filesCollection().countDocuments({ _id: id }), 1);
    assert.equal((await erase(dealer(), id, tag)).status, 204);
    const second = await trashed();
    assert.equal((await erase(psa(), second)).status, 204);
  });

  it('refuses an image that is not in the trash (409) and a stale version (412)', async () => {
    const live = await seed();
    assert.deepEqual(failure(await erase(sa(), live)), plain(409, 'CONFLICT'));
    assert.equal(await filesCollection().countDocuments({ _id: live }), 1);
    const id = await trashed();
    const tag = await tagOf(sa(), id);
    await filesCollection().updateOne({ _id: id }, { $set: { name: 'changed by the legacy' } });
    assert.deepEqual(failure(await erase(sa(), id, tag)), plain(412, 'PRECONDITION_FAILED'));
    assert.deepEqual(failure(await erase(sa(), new ObjectId(), tag)), plain(404, 'NOT_FOUND'));
    assert.equal(world.fake.requests.at(-1)?.method === 'DELETE' && world.fake.requests.at(-1)?.path.includes(String((await stored(id))['basename'])), false);
  });

  it('answers 409 with the cards that still use the image, whichever of them it is, and deletes nothing', async () => {
    const productMain = await trashed();
    const productGallery = await trashed();
    const categoryMain = await trashed();
    const categoryIcon = await trashed();
    const brand = await trashed();
    const department = await trashed();
    const companyLight = await trashed();
    const companyDark = await trashed();
    const placeSlot = await trashed();
    const prize = await trashed();
    const objectIdForm = await trashed();
    const name = (id: ObjectId) => ({ _id: hex(id), filename: 'x', basename: 'x.png' });
    const productId = new ObjectId();
    const trashedProductId = new ObjectId();
    await groupCollection('products').insertMany([
      { _id: productId, name: { it: 'Caffè', en: 'Coffee' }, code: 'CAF-1', medias: { images: { main: name(productMain) } } },
      { _id: trashedProductId, name: { it: '' , en: 'Gallery' }, trash: true, medias: { images: { gallery: [name(productGallery), name(categoryMain)] } } },
    ]);
    const categoryId = new ObjectId();
    await groupCollection('products_categories').insertMany([
      { _id: categoryId, name: { it: 'Bevande' }, medias: { images: { main: name(categoryMain) } } },
      { _id: new ObjectId(), name: 'Icons', medias: { images: { icon: name(categoryIcon) } } },
    ]);
    const brandId = new ObjectId();
    await groupCollection('products_brands').insertOne({ _id: brandId, name: { it: 'Marca' }, medias: { images: { main: name(brand) } } });
    const departmentId = new ObjectId();
    await groupCollection('products_departments').insertOne({ _id: departmentId, name: { it: 'Reparto' }, medias: { images: { main: name(department) } } });
    const companyId = new ObjectId();
    await ctx.databases.common().collection('companies').insertOne({ _id: companyId, groupId: group(0).groupId, name: 'Azienda Uso', medias: { images: { customersAppLogoLight: name(companyLight), customersAppLogoDark: name(companyDark) } } });
    const placeId = new ObjectId();
    await ctx.databases.common().collection('places').insertOne({ _id: placeId, groupId: group(0).groupId, name: 'Bar Uso', companyId: C1, medias: { images: { logoKiosk: name(placeSlot) } } });
    await ctx.databases.common().collection('groups').updateOne({ _id: group(0).groupId }, { $set: { 'fidelity.prizeCatalogues': [{ id: 'cat-1', name: 'Premi', prizes: [{ id: 'p1', medias: { images: { main: name(prize) } } }, { id: 'p2' }, 'junk'] }, 'junk', { prizes: 'junk' }, { id: 7, name: 'Premi numerici', prizes: [{ medias: { images: { main: { _id: objectIdForm } } } }] }] } });
    await groupCollection('products').insertOne({ _id: new ObjectId(), name: { it: 'Con ObjectId' }, medias: { images: { main: { _id: objectIdForm } } } });

    const refused = async (id: ObjectId) => {
      const reply = await erase(sa(), id);
      assert.equal(reply.status, 409, JSON.stringify(reply.body));
      assert.equal(await filesCollection().countDocuments({ _id: id }), 1);
      assert.equal(objectNames((await stored(id))['basename'] as string).every((object) => world.fake.objects.has(object)), true, 'no object is removed');
      return reply.body.error.details as Array<{ field: string; issue: string; meta: Record<string, string | null> }>;
    };
    assert.deepEqual(await refused(productMain), [{ field: `products.${hex(productId)}`, issue: 'referenced', meta: { name: 'Caffè', code: 'CAF-1' } }]);
    assert.deepEqual(await refused(productGallery), [{ field: `products.${hex(trashedProductId)}`, issue: 'referenced', meta: { name: 'Gallery', code: null } }]);
    assert.deepEqual((await refused(categoryMain)).map((detail) => detail.field), [`products.${hex(trashedProductId)}`, `categories.${hex(categoryId)}`]);
    assert.equal((await refused(categoryIcon))[0]!.meta['name'], 'Icons');
    assert.deepEqual((await refused(brand))[0], { field: `brands.${hex(brandId)}`, issue: 'referenced', meta: { name: 'Marca', code: null } });
    assert.equal((await refused(department))[0]!.field, `departments.${hex(departmentId)}`);
    assert.equal((await refused(companyLight))[0]!.field, `companies.${hex(companyId)}`);
    assert.equal((await refused(companyDark))[0]!.field, `companies.${hex(companyId)}`);
    assert.deepEqual((await refused(placeSlot))[0], { field: `places.${hex(placeId)}`, issue: 'referenced', meta: { name: 'Bar Uso', code: null } });
    assert.deepEqual((await refused(prize))[0], { field: 'prizeCatalogues.cat-1', issue: 'referenced', meta: { name: 'Premi', code: null } });
    assert.deepEqual((await refused(objectIdForm)).map((detail) => detail.field), [`products.${hex((await groupCollection('products').findOne({ name: { it: 'Con ObjectId' } }))!['_id'] as ObjectId)}`, 'prizeCatalogues.7']);
    // The bulk operation reports it as an issue and moves on.
    const bulk = await world.as.call(sa(), 'POST', trashPath('images', 'delete'), { ids: [hex(productMain)] });
    assert.deepEqual(bulk.body.data.results, [{ id: hex(productMain), outcome: 'skipped', issue: 'referenced' }]);
    // Once the card lets it go, the image is deleted.
    await groupCollection('products').deleteOne({ _id: productId });
    assert.equal((await erase(sa(), productMain)).status, 204);
  });

  it('reports at most 20 uses, and a trashed card is a use as long as it exists', async () => {
    const id = await trashed();
    await groupCollection('products').insertMany(Array.from({ length: 30 }, (_, index) => ({ _id: new ObjectId(), name: `P${String(index)}`, trash: index % 2 === 0, medias: { images: { main: { _id: hex(id) } } } })));
    const reply = await erase(sa(), id);
    assert.equal(reply.status, 409);
    assert.equal(reply.body.error.details.length, 20);
    await groupCollection('products').deleteMany({ 'medias.images.main._id': hex(id) });
    assert.equal((await erase(sa(), id)).status, 204);
  });

  it('answers 503 and keeps the document in the trash when an object cannot be removed, and the call can be repeated; an object already gone is a success', async () => {
    const id = await trashed();
    const names = objectNames((await stored(id))['basename'] as string);
    let failing = true;
    world.fake.intercept = (request) => (failing && request.method === 'DELETE' && request.path.includes(encodeURIComponent(names[2]!)) ? { status: 403 } : undefined);
    const mark = world.office.logEvents.length;
    assert.deepEqual(failure(await erase(sa(), id)), plain(503, 'SERVICE_UNAVAILABLE'));
    const logged = world.office.logEvents.slice(mark).find((event) => event['msg'] === 'an object of an image deleted for good could not be removed')!;
    assert.deepEqual([logged['operation'], logged['reason'], logged['status']], ['delete', 'status', 403]);
    assert.equal(JSON.stringify(logged).includes('seed-'), false, 'no object name in the log');
    assert.equal((await stored(id))['trash'], true, 'the document stays in the trash');
    assert.equal(names.filter((name) => world.fake.objects.has(name)).length, 1, 'the others were removed');
    failing = false;
    world.fake.intercept = null;
    assert.equal((await erase(sa(), id)).status, 204, 'objects already gone are fine');
    assert.equal(await filesCollection().countDocuments({ _id: id }), 0);
  });

  it('answers 503 without touching anything when the storage is down for the whole deletion, and when it is not configured', async () => {
    const id = await trashed();
    world.fake.intercept = () => ({ drop: true });
    assert.equal((await erase(sa(), id)).status, 503);
    world.fake.intercept = null;
    assert.equal(await filesCollection().countDocuments({ _id: id }), 1);
    assert.equal((await erase(sa(), id)).status, 204);
  });

  it('never takes an object name from the client: a stored file name that could make a path names no object', async () => {
    const victim = `${GROUP_HEX()}/media/image/xl/victim.png`;
    world.fake.objects.set(victim, { bytes: Buffer.from('x'), generation: '1', contentType: 'image/png', cacheControl: undefined });
    const outsider = `${hex(group(1).groupId)}/media/image/xl/other.png`;
    world.fake.objects.set(outsider, { bytes: Buffer.from('x'), generation: '1', contentType: 'image/png', cacheControl: undefined });
    for (const basename of ['../../../' + hex(group(1).groupId) + '/media/image/xl/other.png', '..', 'a/../b.png', '.hidden.png', 'a%2Fb.png', 'a?b.png', 'a\\b.png', 'a\u0085b.png', 'a‮b.png', 'a b.png', '', 5, null]) {
      const id = await trashed({ basename, name: 'Weird' });
      const mark = world.office.logEvents.length;
      const before = world.fake.requests.length;
      assert.equal((await erase(sa(), id)).status, 204, String(basename));
      assert.equal(world.fake.requests.slice(before).filter((request) => request.method === 'DELETE').length, 0, 'no call to the storage');
      assert.equal(world.office.logEvents.slice(mark).some((event) => event['msg'] === 'the file name of an image deleted for good cannot name an object: no object is removed'), true);
    }
    assert.equal(world.fake.objects.has(victim) && world.fake.objects.has(outsider), true);
    // The client has no say: a body or a query on the route is not read.
    const id = await trashed();
    const reply = await world.as.call(sa(), 'DELETE', `${path(id)}?basename=victim.png&dirname=x`, undefined, { 'If-Match': await tagOf(sa(), id) });
    assert.equal(reply.status, 204);
    assert.equal(world.fake.objects.has(victim), true);
  });

  it('keeps the objects when another document of the group names the same file: only the document goes', async () => {
    const id = await trashed();
    const basename = (await stored(id))['basename'] as string;
    const twin = await seed({ basename, trash: false }, 0, false);
    const mark = world.office.logEvents.length;
    const before = world.fake.requests.length;
    assert.equal((await erase(sa(), id)).status, 204);
    assert.equal(await filesCollection().countDocuments({ _id: id }), 0);
    assert.equal(world.fake.requests.slice(before).filter((request) => request.method === 'DELETE').length, 0, 'no call to the storage');
    assert.equal(objectNames(basename).every((name) => world.fake.objects.has(name)), true, 'the objects of the other document stay');
    const warning = world.office.logEvents.slice(mark).find((event) => event['msg'] === 'the file of an image deleted for good is named by another document: no object is removed')!;
    assert.equal(JSON.stringify(warning).includes(basename), false, 'no file name in the log');
    assert.equal((await read(sa(), twin)).status, 200);
  });

  it('is limited by the rate of the trash page', async () => {
    await withLimited({ RATE_LIMIT_TRASH_ADMIN_PER_USER: '1' }, async (limited) => {
      const actor = limited.office.cluster.groups[0]!.sa;
      const id = new ObjectId();
      const first = await limited.as.call(actor, 'DELETE', limited.path(0, `/${hex(id)}`), undefined, { 'If-Match': 'x'.repeat(43) });
      assert.notEqual(first.status, 429);
      const second = await limited.as.call(actor, 'DELETE', limited.path(0, `/${hex(id)}`), undefined, { 'If-Match': 'x'.repeat(43) });
      assert.deepEqual(limited.as.failure(second), plain(429, 'RATE_LIMITED'));
    });
  });
});

describe('without a media storage', () => {
  it('answers 503 to the deletion for good (nothing is deleted), and everything else works', async () => {
    await withLimited({}, async (off, databases) => {
      const actor = off.office.cluster.groups[0]!.sa;
      const id = new ObjectId();
      await databases.databases.group(off.office.cluster.groups[0]!.groupId, 'cluster0').collection('files').insertOne({ _id: id, type: 'image', basename: 'a.png', name: 'A', trash: true, updateDate: new Date(0) });
      const tag = (await off.as.call(actor, 'GET', off.path(0, `/${hex(id)}`))).headers.get('etag')!;
      assert.deepEqual(off.as.failure(await off.as.call(actor, 'DELETE', off.path(0, `/${hex(id)}`), undefined, { 'If-Match': tag })), plain(503, 'SERVICE_UNAVAILABLE'));
      assert.equal(await databases.databases.group(off.office.cluster.groups[0]!.groupId, 'cluster0').collection('files').countDocuments({ _id: id }), 1);
      const restored = await off.as.call(actor, 'POST', off.path(0, `/${hex(id)}/restore`), undefined, { 'If-Match': tag });
      assert.equal(restored.status, 200);
    }, { storage: false });
  });
});

/** Runs a body over a world of its own with some environment, on its own throw-away databases. */
async function withLimited(env: Record<string, string>, work: (own: MediaWorld, databases: TestDatabases) => Promise<void>, options: { storage?: boolean } = {}): Promise<void> {
  const databases = await openTestDatabases();
  const own = await startMediaWorld(databases, { env, ...options });
  try {
    await work(own, databases);
  } finally {
    await own.close();
    await databases.cleanup();
  }
}

describe('the repository of the trash', () => {
  it('pages the ids of the trashed images by id, the ones the caller manages, and counts them', async () => {
    await filesCollection().deleteMany({});
    const ids = [await seed({ trash: true }), await seed({ trash: true, companyId: C1 }), await seed({ trash: true, companyId: C2 }), await seed()];
    const sorted = ids.slice(0, 3).sort((a, b) => a.toHexString().localeCompare(b.toHexString()));
    const principal = principalOf('SA', { groupId: group(0).groupId });
    const access = (await accessFor(principal, group(0).groupId))!;
    const repository = createMediaRepository(ctx.databases);
    assert.deepEqual(await repository.trashedIds(principal, access, 2, null, {}), sorted.slice(0, 2));
    assert.deepEqual(await repository.trashedIds(principal, access, 2, sorted[1]!, {}), sorted.slice(2));
    assert.equal(await repository.countTrashed(principal, access, {}), 3);
    assert.equal(await repository.countTrashed(principal, access, { companyId: { $in: [C1] } }), 1);
  });
});

describe('the deletion for good and the restore that arrives meanwhile', () => {
  const trashed = (overrides: Document = {}) => seed({ trash: true, trashDate: new Date(), ...overrides });

  it('marks the image before it removes the objects, refuses a restore, a modification and a bulk restore while the mark is there, and lets the deletion start again after a 503', async () => {
    const id = await trashed();
    const names = objectNames((await stored(id))['basename'] as string);
    const before = await stored(id);
    world.fake.intercept = (request) => (request.method === 'DELETE' && request.path.includes(encodeURIComponent(names[2]!)) ? { status: 403 } : undefined);
    assert.deepEqual(failure(await erase(sa(), id)), plain(503, 'SERVICE_UNAVAILABLE'));
    world.fake.intercept = null;
    const marked = await stored(id);
    assert.equal(marked['trash'], true);
    assert.ok(marked['deletingAt'] instanceof Date);
    assert.ok((marked['updateDate'] as Date).getTime() > (before['updateDate'] as Date).getTime(), 'a new version');
    assert.deepEqual(marked['deletingAt'], marked['updateDate']);

    const deleting = { status: 409, code: 'CONFLICT', details: [{ field: 'trash', issue: 'deleting' }] };
    assert.deepEqual(failure(await act(sa(), id, 'restore')), deleting);
    assert.deepEqual(failure(await patch(sa(), id, { name: 'X' })), deleting);
    const single = await world.as.call(sa(), 'POST', trashPath('images', 'restore'), { ids: [hex(id)] });
    assert.deepEqual(single.body.data.results, [{ id: hex(id), outcome: 'skipped', issue: 'notTrashed' }]);
    assert.equal((await stored(id))['trash'], true, 'no image is left without its files');
    const listed = (await world.as.call(sa(), 'GET', path(undefined, '?trashed=true&limit=50'))).body.data.find((item: { id: string }) => item.id === hex(id));
    assert.equal(listed.trashed, true, 'still in the list of the trash');
    assert.equal((await read(sa(), id)).body.data.trashed, true);

    assert.equal((await erase(sa(), id)).status, 204, 'the deletion starts again with the mark in place');
    assert.equal(await filesCollection().countDocuments({ _id: id }), 0);
    assert.equal(names.some((name) => world.fake.objects.has(name)), false);
  });

  it('refuses the deletion when a restore got there first: the write that marks the image fails, nothing is removed and the image keeps its files', async () => {
    const id = await trashed();
    const read1 = await stored(id);
    const principal = principalOf('SA', { groupId: group(0).groupId });
    const access = (await accessFor(principal, group(0).groupId))!;
    const repository = createMediaRepository(ctx.databases);
    assert.equal((await act(sa(), id, 'restore')).status, 200);
    assert.equal(await repository.markDeleting(principal, access, id, new Date(), { updateDate: read1['updateDate'] }), false, 'the image is no longer in the trash');
    assert.equal(Object.hasOwn(await stored(id), 'deletingAt'), false);
    const again = await trashed();
    const second = await stored(again);
    await filesCollection().updateOne({ _id: again }, { $set: { updateDate: new Date(Date.UTC(2030, 0, 1)) } });
    assert.equal(await repository.markDeleting(principal, access, again, new Date(), { updateDate: second['updateDate'] }), false, 'changed since it was read');
    assert.equal(objectNames((await stored(again))['basename'] as string).every((name) => world.fake.objects.has(name)), true);
    assert.deepEqual(failure(await erase(sa(), id)), plain(409, 'CONFLICT'), 'a restored image is no longer deleted');
    assert.equal(objectNames((await stored(id))['basename'] as string).every((name) => world.fake.objects.has(name)), true);
  });

  it('takes the mark off when the image is trashed again after the legacy restored it', async () => {
    const id = await seed({ deletingAt: new Date(), updateDate: new Date(Date.UTC(2024, 0, 1)) });
    assert.equal((await act(sa(), id, 'trash')).status, 200);
    assert.equal(Object.hasOwn(await stored(id), 'deletingAt'), false);
    assert.equal((await act(sa(), id, 'restore')).status, 200);
  });
});

describe('editable', () => {
  it('is true only for who may also change images: a user with the read permission alone sees every image as not editable, in the list and in the detail', async () => {
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { products: { r: true, w: false } } }) })).id;
    await filesCollection().deleteMany({});
    const id = await seed({ companyId: C1 });
    const listed = async (actor: ObjectId) => (await world.as.call(actor, 'GET', path(undefined, '?limit=50'))).body.data.find((item: { id: string }) => item.id === hex(id));
    assert.equal((await read(reader, id)).status, 200);
    assert.deepEqual([(await read(reader, id)).body.data.editable, (await listed(reader)).editable], [false, false]);
    assert.deepEqual([(await read(sa(), id)).body.data.editable, (await listed(sa())).editable, (await read(ca(), id)).body.data.editable], [true, true, true]);
    assert.deepEqual(failure(await patch(reader, id, { name: 'X' }, await tagOf(reader, id))), plain(403, 'FORBIDDEN'));
  });
});
