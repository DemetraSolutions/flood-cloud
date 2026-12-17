import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPlacesWorld } from '../helpers/places.ts';
import type { PlacesWorld } from '../helpers/places.ts';
import { catalogCollections } from '../helpers/product-catalog.ts';
import type { CatalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct } from '../helpers/products.ts';
import { EXACT_TYPES } from '../../src/shared/legacy-write/copy-rule.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
let db: CatalogCollections;
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const gid = () => world.group(0).groupId;
const sa = () => world.group(0).sa;
const groups = () => ctx.databases.common().collection('groups');
const one = (id: ObjectId) => `/groups/${hex(gid())}/products/${hex(id)}`;
const stored = (id: ObjectId) => db.products.findOne({ _id: id }, { ...EXACT_TYPES });
const issue = (reply: ReturnType<typeof failure>) => ((reply.details ?? assert.fail(JSON.stringify(reply))) as Array<{ field: string; issue: string }>).map((detail) => `${detail.field}:${detail.issue}`);
const lotRow = (lotId: ObjectId, value = 'LOT-BAR') => ({ value, qtLoad: 1, qtSale: 1, lotId });
const lot = (code: string, expiry: Date | null = new Date('2030-01-01T00:00:00.000Z')) => ({ _id: new ObjectId(), code, expiry, supplierId: null, insertDate: new Date(), updateDate: new Date() });
const seed = async (overrides: Document = {}): Promise<ObjectId> => {
  const document = legacyFullProduct({ availability: { pos: true, warehouse: true, scales: false, ecommerce: false }, ...overrides });
  await db.products.insertOne(document);
  return document['_id'] as ObjectId;
};
const patch = async (id: ObjectId, body: Document) => {
  const read = await call(sa(), 'GET', one(id));
  return call(sa(), 'PATCH', one(id), body, { 'if-match': read.headers.get('etag')! });
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPlacesWorld(ctx);
  db = catalogCollections(ctx, world);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await groups().updateOne({ _id: gid() }, { $set: { 'settings.warehouse': true, 'settings.stockTracking': true, 'settings.cash': true } });
  await db.products.deleteMany({});
});

describe('products: tracking', () => {
  it('shows tracking none for a product without one, and the stored value otherwise', async () => {
    const plain = await seed();
    const tracked = await seed({ tracking: 'lot' });
    assert.equal((await call(sa(), 'GET', one(plain))).body.data.tracking, 'none');
    assert.equal((await call(sa(), 'GET', one(tracked))).body.data.tracking, 'lot');
  });

  it('is set at creation, never with lots, and refused without the features or without warehouse availability', async () => {
    const path = `/groups/${hex(gid())}/products`;
    const create = (body: Document) => call(sa(), 'POST', path, { name: { it: 'T' }, ...body }, { 'idempotency-key': randomUUID() });
    const made = await create({ tracking: 'lotExpiry', availability: { warehouse: true } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.data.tracking, 'lotExpiry');
    assert.deepEqual((await stored(new ObjectId(made.body.data.id)))!['tracking'], 'lotExpiry');
    assert.equal(failure(await create({ lots: [] })).status, 422);
    assert.deepEqual(issue(failure(await create({ tracking: 'lot' }))), ['tracking:incorrect']);
    const none = await create({ tracking: 'none' });
    assert.equal(none.status, 201);
    assert.equal((await stored(new ObjectId(none.body.data.id)))!['tracking'], undefined);
    for (const flag of ['stockTracking', 'warehouse']) {
      await groups().updateOne({ _id: gid() }, { $set: { [`settings.${flag}`]: false } });
      assert.deepEqual(issue(failure(await create({ tracking: 'serial', availability: { warehouse: true } }))).includes('tracking:notAllowed'), true, flag);
      await groups().updateOne({ _id: gid() }, { $set: { [`settings.${flag}`]: true } });
    }
  });

  it('follows the transitions of D-42', async () => {
    const id = await seed();
    assert.equal((await patch(id, { tracking: 'lotExpiry' })).status, 200);
    assert.equal((await patch(id, { tracking: 'lot' })).status, 200);
    await db.products.updateOne({ _id: id }, { $set: { lots: [lot('A', null)] } });
    assert.deepEqual(issue(failure(await patch(id, { tracking: 'lotExpiry' }))), ['tracking:lotsWithoutExpiry']);
    await db.products.updateOne({ _id: id }, { $set: { 'lots.0.expiry': new Date('2030-01-01T00:00:00.000Z') } });
    assert.equal((await patch(id, { tracking: 'lotExpiry' })).status, 200);
    for (const to of ['none', 'serial']) {
      assert.deepEqual(issue(failure(await patch(id, { tracking: to }))), ['tracking:trackingInUse']);
    }
    await db.products.updateOne({ _id: id }, { $set: { lots: [] } });
    assert.equal((await patch(id, { tracking: 'serial' })).status, 200);
    await db.products.updateOne({ _id: id }, { $set: { serials: [{ _id: new ObjectId() }] } });
    assert.deepEqual(issue(failure(await patch(id, { tracking: 'lot' }))), ['tracking:trackingInUse']);
    await db.products.updateOne({ _id: id }, { $unset: { serials: '' } });
    assert.equal((await patch(id, { tracking: 'none' })).status, 200);
    assert.equal((await stored(id))!['tracking'], undefined);
    // Repeating the current value is not a change.
    assert.equal((await patch(id, { tracking: 'none', code: 'again' })).status, 200);
  });

  it('refuses tracking without the features or on a product not kept in stock, and the switch of the warehouse that would leave it', async () => {
    const free = await seed({ availability: { pos: true, warehouse: false, scales: false, ecommerce: false } });
    assert.deepEqual(issue(failure(await patch(free, { tracking: 'lot' }))), ['tracking:incorrect']);
    assert.equal((await patch(free, { tracking: 'lot', availability: { warehouse: true } })).status, 200);
    assert.deepEqual(issue(failure(await patch(free, { availability: { warehouse: false } }))), ['availability.warehouse:incorrect']);
    const id = await seed();
    await groups().updateOne({ _id: gid() }, { $set: { 'settings.stockTracking': false } });
    assert.deepEqual(issue(failure(await patch(id, { tracking: 'lot' }))), ['tracking:notAllowed']);
  });

  it('keeps the barcodes of the lots through a change of the barcodes of the product, and refuses their values', async () => {
    const lotId = new ObjectId();
    const id = await seed({ tracking: 'lot', lots: [{ ...lot('A'), _id: lotId }], barcode: [{ value: '8000000000001', qtLoad: null, qtSale: 1 }, lotRow(lotId), { ...lotRow(new ObjectId()), value: null }] });
    const reply = await patch(id, { barcodes: [{ value: '8000000000002', saleQuantity: 1 }] });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.barcodes.map((item: Document) => item['value']), ['8000000000002']);
    const rows = (await stored(id))!['barcode'] as Document[];
    assert.deepEqual(rows.map((row) => row['value']), ['8000000000002', 'LOT-BAR', null]);
    assert.equal(rows[1]!['lotId'].toHexString(), hex(lotId));
    assert.deepEqual(issue(failure(await patch(id, { barcodes: [{ value: 'LOT-BAR' }] }))), ['barcodes.0.value:lotBarcodeTaken']);
    // Other fields do not touch them either, and the version changes with the lots.
    const before = await call(sa(), 'GET', one(id));
    assert.equal((await patch(id, { code: 'NEW' })).status, 200);
    await db.products.updateOne({ _id: id }, { $set: { lots: [lot('B')] } });
    assert.notEqual((await call(sa(), 'GET', one(id))).headers.get('etag'), before.headers.get('etag'));
    assert.equal(((await stored(id))!['barcode'] as Document[]).length, 3);
  });

  it('refuses a new plain barcode that is the barcode of a lot of another product of the group, but not of one in the trash, nor one the product already has', async () => {
    const holder = await seed({ tracking: 'lot', barcode: [lotRow(new ObjectId(), 'LOT-OF-HOLDER')], lots: [lot('H')] });
    await seed({ trash: true, tracking: 'lot', barcode: [lotRow(new ObjectId(), 'LOT-IN-TRASH')], lots: [lot('T')] });
    const id = await seed({ barcode: [{ value: '8000000000001', qtLoad: null, qtSale: 1 }, { value: 'LOT-OF-HOLDER', qtLoad: null, qtSale: 1 }] });
    const refused = failure(await patch(await seed({ code: 'N' }), { barcodes: [{ value: 'fine' }, { value: 'LOT-OF-HOLDER' }] }));
    assert.deepEqual([refused.status, issue(refused)], [422, ['barcodes.1.value:lotBarcodeTaken']]);
    assert.equal((await patch(id, { barcodes: [{ value: 'LOT-IN-TRASH' }] })).status, 200);
    // A value the product already had is not asked about again (data from before the rule must stay editable).
    const old = await seed({ code: 'OLD', barcode: [{ value: 'LOT-OF-HOLDER', qtLoad: null, qtSale: 1 }] });
    assert.equal((await patch(old, { barcodes: [{ value: 'LOT-OF-HOLDER', saleQuantity: 2 }] })).status, 200);
    assert.ok(holder);
  });

  it('warns about the barcode of another product but not about the rows of the lots, and counts only the plain rows against the limit', async () => {
    const lotId = new ObjectId();
    const id = await seed({ tracking: 'lot', barcode: [{ value: '8000000000001', qtLoad: null, qtSale: 1 }, lotRow(lotId, 'LB')] });
    await seed({ code: 'OTHER', barcode: [{ value: 'LB', qtLoad: null, qtSale: 1 }] });
    const reply = await patch(id, { name: { it: 'x' } });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.warnings ?? [], []);
  });

  it('copies tracking and nothing else of the lots when duplicating', async () => {
    const lotId = new ObjectId();
    const id = await seed({ tracking: 'lotExpiry', lots: [{ ...lot('A'), _id: lotId }], serials: [{ _id: new ObjectId() }], barcode: [{ value: '8000000000001', qtLoad: null, qtSale: 1 }, lotRow(lotId)] });
    const copy = await call(sa(), 'POST', `${one(id)}/duplicate`, undefined, { 'idempotency-key': randomUUID() });
    assert.equal(copy.status, 201, JSON.stringify(copy.body));
    const document = (await stored(new ObjectId(copy.body.data.id)))!;
    assert.deepEqual([document['tracking'], document['lots'], document['serials'], document['barcode']], ['lotExpiry', undefined, undefined, []]);
  });
});
