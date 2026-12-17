import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld as PlacesWorld } from '../helpers/store-keys.ts';
import { catalogCollections } from '../helpers/product-catalog.ts';
import type { CatalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct } from '../helpers/products.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
let db: CatalogCollections;
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const gid = () => world.group(0).groupId;
const sa = () => world.group(0).sa;
const GS = '\x1d';
const GTIN = '09501101530003';
const EAN13 = '9501101530003';
const scanPath = (code: string, index = 0) => `/groups/${hex(world.group(index).groupId)}/products/scan?code=${encodeURIComponent(code)}`;
const scan = async (code: string, actor = sa()) => {
  const reply = await call(actor, 'GET', scanPath(code));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body.data as Document;
};
const lotRow = (id: ObjectId, code: string, expiry: string | null) => ({ _id: id, code, expiry: expiry === null ? null : new Date(`${expiry}T00:00:00.000Z`), supplierId: null, insertDate: new Date(), updateDate: new Date() });
const seed = async (overrides: Document = {}): Promise<ObjectId> => {
  const document = legacyFullProduct({ code: 'P-1', name: { it: 'Prodotto scan', en: 'Scan product' }, barcode: [{ value: EAN13, qtLoad: null, qtSale: 1 }], ...overrides });
  await db.products.insertOne(document);
  return document['_id'] as ObjectId;
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx);
  db = catalogCollections(ctx, world);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.warehouse': true, 'settings.stockTracking': true } });
  await db.products.deleteMany({});
});

describe('product scan: plain barcodes', () => {
  it('resolves an exact barcode, a missing one without a 404, and ignores the trash', async () => {
    const id = await seed();
    const found = await scan('9501101530003');
    assert.deepEqual(found, { kind: 'barcode', product: { id: hex(id), code: 'P-1', name: 'Prodotto scan', tracking: 'none' }, ambiguous: false });
    assert.deepEqual(await scan('1234567890128'), { kind: 'barcode', product: null, ambiguous: false });
    await db.products.updateOne({ _id: id }, { $set: { trash: true } });
    assert.deepEqual(await scan(EAN13), { kind: 'barcode', product: null, ambiguous: false });
  });

  it('names the product with the first language it has when the caller language is missing, and with null when it has no text', async () => {
    await seed({ name: { zz: 'Only' }, code: undefined });
    assert.equal((await scan(EAN13))['product'].name, 'Only');
    await db.products.updateMany({}, { $set: { name: 5 } });
    assert.equal((await scan(EAN13))['product'].name, null);
  });

  it('flags two products with the same barcode as ambiguous and picks none', async () => {
    await seed();
    await seed({ code: 'P-2' });
    assert.deepEqual(await scan(EAN13), { kind: 'barcode', product: null, ambiguous: true });
  });

  it('returns the lot of a lot barcode, and lotMissing when the lot is gone', async () => {
    const lotId = new ObjectId();
    const id = await seed({
      tracking: 'lotExpiry',
      lots: [lotRow(lotId, 'L-1', '2027-05-01')],
      barcode: [{ value: EAN13, qtLoad: null, qtSale: 1 }, { value: 'LTABC', qtLoad: 1, qtSale: 1, lotId }, { value: 'LTGONE', qtLoad: 1, qtSale: 1, lotId: new ObjectId() }],
    });
    assert.deepEqual(await scan('LTABC'), {
      kind: 'barcode',
      product: { id: hex(id), code: 'P-1', name: 'Prodotto scan', tracking: 'lotExpiry' },
      ambiguous: false,
      lot: { id: hex(lotId), code: 'L-1', expiry: '2027-05-01' },
    });
    const gone = await scan('LTGONE');
    assert.equal(gone['lotMissing'], true);
    assert.equal(gone['lot'], undefined);
    // A lot without an expiry has a null one.
    await db.products.updateOne({ _id: id }, { $set: { lots: [lotRow(lotId, 'L-1', null)] } });
    assert.equal((await scan('LTABC'))['lot'].expiry, null);
  });

  it('keeps a code that is not GS1 on the barcode path, also when it looks like an element string', async () => {
    await seed({ barcode: [{ value: '3760123456789', qtLoad: null, qtSale: 1 }] });
    assert.equal((await scan('3760123456789'))['kind'], 'barcode');
    assert.notEqual((await scan('3760123456789'))['product'], null);
    assert.equal((await scan(']z01'))['kind'], 'barcode');
    // A barcode stored as one object (not a list) is still found, and is no lot barcode.
    await seed({ code: 'P-9', barcode: { value: 'OBJ-1' } });
    assert.equal((await scan('OBJ-1'))['product'].code, 'P-9');
  });
});

describe('product scan: GS1', () => {
  it('finds the product by the GTIN-14 and by its shorter forms, in the three GS1 forms', async () => {
    const id = await seed();
    for (const code of [`(01)${GTIN}`, `01${GTIN}`, `]C101${GTIN}`]) {
      const data = await scan(code);
      assert.equal(data['kind'], 'gs1');
      assert.equal(data['product'].id, hex(id));
      assert.deepEqual(data['gs1'], { gtin: GTIN });
    }
    await db.products.updateOne({ _id: id }, { $set: { barcode: [{ value: GTIN, qtLoad: null, qtSale: 1 }] } });
    assert.equal((await scan(`(01)${GTIN}`))['product'].id, hex(id));
    await db.products.updateOne({ _id: id }, { $set: { barcode: [{ value: '9501101530000', qtLoad: null, qtSale: 1 }] } });
    assert.deepEqual(await scan(`(01)${GTIN}`), { kind: 'gs1', gs1: { gtin: GTIN }, product: null, ambiguous: false });
  });

  it('says ambiguous for two products of the GTIN, and returns the data of a string without GTIN', async () => {
    await seed();
    await seed({ code: 'P-2', barcode: [{ value: GTIN, qtLoad: null, qtSale: 1 }] });
    assert.deepEqual(await scan(`(01)${GTIN}(10)A`), { kind: 'gs1', gs1: { gtin: GTIN, lot: 'A' }, product: null, ambiguous: true });
    assert.deepEqual(await scan('(00)106141411234567897'), { kind: 'gs1', gs1: { sscc: '106141411234567897' }, product: null, ambiguous: false });
    assert.deepEqual(await scan(`${GS}10LOT`), { kind: 'gs1', gs1: { lot: 'LOT' }, product: null, ambiguous: false });
  });

  it('resolves the lot by code (case-insensitive), reports an unknown lot and an expiry that does not match', async () => {
    const lotId = new ObjectId();
    await seed({ tracking: 'lotExpiry', lots: [lotRow(lotId, 'Ab-1', '2027-12-31'), lotRow(new ObjectId(), 'OTHER', null)] });
    const same = await scan(`(01)${GTIN}(17)271200(10)aB-1`);
    assert.deepEqual(same['lot'], { id: hex(lotId), code: 'Ab-1', expiry: '2027-12-31' });
    assert.equal(same['expiryMismatch'], undefined);
    assert.equal(same['lotUnknown'], undefined);
    const mismatch = await scan(`(01)${GTIN}(17)280101(10)AB-1`);
    assert.equal(mismatch['expiryMismatch'], true);
    assert.deepEqual(mismatch['gs1'], { gtin: GTIN, expiry: '2028-01-01', lot: 'AB-1' });
    const unknown = await scan(`(01)${GTIN}(10)NOPE`);
    assert.equal(unknown['lotUnknown'], true);
    assert.equal(unknown['lot'], undefined);
    // A lot without expiry never mismatches; a string without expiry neither.
    assert.equal((await scan(`(01)${GTIN}(17)271231(10)other`))['expiryMismatch'], undefined);
    assert.equal((await scan(`(01)${GTIN}(10)ab-1`))['expiryMismatch'], undefined);
    // The lot of the lot-tracked product without expiry.
    await db.products.updateOne({ tracking: 'lotExpiry' }, { $set: { tracking: 'lot' } });
    assert.equal((await scan(`(01)${GTIN}(10)other`))['lot'].code, 'OTHER');
  });

  it('ignores the lot of a product that does not track lots', async () => {
    await seed();
    const none = await scan(`(01)${GTIN}(10)ANY`);
    assert.equal(none['lotIgnored'], true);
    assert.equal(none['lot'], undefined);
    await db.products.updateMany({}, { $set: { tracking: 'serial' } });
    assert.equal((await scan(`(01)${GTIN}(10)ANY`))['lotIgnored'], true);
  });

  it('returns the serial as read and where it is in stock inside the perimeter of the caller only', async () => {
    const own = world.group(0).ownPlaceId;
    const other = world.group(0).otherPlaceId;
    const storage = new ObjectId();
    const id = await seed({
      tracking: 'serial',
      serials: [
        { number: 'S-1', placeId: own, storageId: storage, insertDate: new Date() },
        { number: 'S-2', placeId: other, storageId: storage, insertDate: new Date() },
        'junk',
      ],
    });
    const inStock = await scan(`(01)${GTIN}(21)S-1`);
    assert.equal(inStock['serial'], 'S-1');
    assert.deepEqual(inStock['serialInStock'], { placeId: hex(own), storageId: hex(storage) });
    assert.equal(inStock['product'].tracking, 'serial');
    assert.equal((await scan(`(01)${GTIN}(21)S-2`))['serialInStock'].placeId, hex(other));
    // A place administrator of the first place reaches only that one.
    assert.deepEqual((await scan(`(01)${GTIN}(21)S-1`, world.group(0).pa))['serialInStock'], { placeId: hex(own), storageId: hex(storage) });
    assert.equal((await scan(`(01)${GTIN}(21)S-2`, world.group(0).pa))['serialInStock'], null);
    assert.equal((await scan(`(01)${GTIN}(21)S-3`))['serialInStock'], null);
    // Another product's serial rows are never read: the projection is the row of the number asked.
    await db.products.updateOne({ _id: id }, { $unset: { serials: '' } });
    assert.equal((await scan(`(01)${GTIN}(21)S-1`))['serialInStock'], null);
    // A product that is not tracked by serial has no serialInStock.
    await db.products.updateOne({ _id: id }, { $unset: { tracking: '' } });
    const plain = await scan(`(01)${GTIN}(21)S-1`);
    assert.equal(plain['serial'], 'S-1');
    assert.equal('serialInStock' in plain, false);
  });

  it('answers 422 with the code of the problem for a GS1 string that cannot be read', async () => {
    const cases: Array<[string, string, string | undefined]> = [
      [`(01)09501101530004`, 'gs1CheckDigit', '01'],
      ['(91)X', 'gs1Unsupported', '91'],
      [`(01)${GTIN}(01)${GTIN}`, 'gs1Duplicate', '01'],
      ['(17)271301', 'gs1Date', '17'],
      ['(10)AB C', 'gs1Charset', '10'],
      ['(21)', 'gs1Length', '21'],
      [']C1', 'gs1Malformed', undefined],
    ];
    for (const [code, issue, ai] of cases) {
      const reply = failure(await call(sa(), 'GET', scanPath(code)));
      assert.equal(reply.status, 422);
      const detail = (reply.details as Array<{ field: string; issue: string; meta?: { ai: string } }>)[0]!;
      assert.deepEqual([detail.field, detail.issue, detail.meta?.ai], ['code', issue, ai], code);
    }
  });
});

describe('product scan: group feature and permissions', () => {
  it('shows no lot and no stock place without the feature stockTracking, and says the lot is ignored', async () => {
    const lotId = new ObjectId();
    await seed({ tracking: 'lotExpiry', lots: [lotRow(lotId, 'L-1', '2027-05-01')], barcode: [{ value: EAN13, qtLoad: null, qtSale: 1 }, { value: 'LTABC', qtLoad: 1, qtSale: 1, lotId }, { value: 'LTGONE', qtLoad: 1, qtSale: 1, lotId: new ObjectId() }] });
    await ctx.databases.common().collection('groups').updateOne({ _id: gid() }, { $set: { 'settings.stockTracking': false } });
    for (const code of [`(01)${GTIN}(10)L-1`, `(01)${GTIN}(10)NOPE`, 'LTABC', 'LTGONE']) {
      const data = await scan(code);
      assert.equal(data['lotIgnored'], true, code);
      for (const key of ['lot', 'lotUnknown', 'lotMissing', 'serialInStock']) {
        assert.equal(key in data, false, `${code} ${key}`);
      }
      assert.notEqual(data['product'], null);
    }
    await db.products.updateMany({}, { $set: { tracking: 'serial', serials: [{ number: 'S-1', placeId: world.group(0).ownPlaceId, storageId: new ObjectId(), insertDate: new Date() }] } });
    const serial = await scan(`(01)${GTIN}(21)S-1`);
    assert.equal(serial['serial'], 'S-1');
    assert.equal('serialInStock' in serial, false);
    assert.equal('lotIgnored' in serial, false);
    // A plain barcode has no lot flag.
    assert.equal('lotIgnored' in (await scan(EAN13)), false);
  });

  it('omits serialInStock for a caller without warehouse:read, keeping the serial as read', async () => {
    await seed({ tracking: 'serial', serials: [{ number: 'S-1', placeId: world.group(0).ownPlaceId, storageId: new ObjectId(), insertDate: new Date() }] });
    const reader = await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { products: { r: true, w: false }, warehouse: { r: false, w: false } } }) });
    const data = await scan(`(01)${GTIN}(21)S-1`, reader.id);
    assert.equal(data['serial'], 'S-1');
    assert.equal('serialInStock' in data, false);
    assert.notEqual((await scan(`(01)${GTIN}(21)S-1`))['serialInStock'], undefined);
  });
});

describe('product scan: access', () => {
  it('validates the code', async () => {
    const root = `/groups/${hex(gid())}/products/scan`;
    const hidden = ['%00', '%0A', '%7F', '%C2%85', '%C2%9F', '%E2%80%A8', '%E2%80%A9', '%E2%80%8B', '%E2%80%AE', '%EF%BB%BF'];
    const paths = [root, `${root}?code=`, `${root}?code=${'1'.repeat(257)}`, `${root}?code=a&code=b`, `${root}?code=a&x=1`, `${root}?code[$ne]=x`, `${root}?code[a]=b`, ...hidden.map((character) => `${root}?code=a${character}b`)];
    for (const path of paths) {
      const reply = failure(await call(sa(), 'GET', path));
      assert.equal(reply.status, 422, path);
    }
    assert.equal((await call(sa(), 'GET', `${root}?code=${'1'.repeat(256)}`)).status, 200);
    // GS in the query is accepted (the other control characters are not).
    assert.equal((await call(sa(), 'GET', `${root}?code=${encodeURIComponent(`01${GTIN}10A${GS}21B`)}`)).status, 200);
  });

  it('is not open to a store key', async () => {
    const store = await world.activate(world.group(0).ownPlaceId);
    const reply = await world.asStore(store.key, 'GET', scanPath(EAN13), undefined, {});
    assert.deepEqual([reply.status, reply.body?.error?.code], [403, 'FORBIDDEN']);
  });

  it('is not a product id: a 24-hex code still reaches the scan, and the route of a product is unchanged', async () => {
    const id = await seed();
    const reply = await call(sa(), 'GET', `/groups/${hex(gid())}/products/${hex(id)}`);
    assert.equal(reply.status, 200);
    assert.deepEqual(await scan(hex(id)), { kind: 'barcode', product: null, ambiguous: false });
  });

  it('refuses without a session, without products:read and for another group, and hides a product outside the perimeter', async () => {
    const id = await seed();
    assert.equal((await world.office.call('GET', scanPath(EAN13), undefined)).status, 401);
    const blind = await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { products: { r: false, w: false } } }) });
    assert.equal(failure(await call(blind.id, 'GET', scanPath(EAN13))).status, 403);
    const reader = await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { products: { r: true, w: false } } }) });
    assert.equal((await call(reader.id, 'GET', scanPath(EAN13))).status, 200);
    // Another group's administrator gets 404 for this group, and finds nothing of it in its own.
    assert.equal(failure(await call(world.group(1).sa, 'GET', scanPath(EAN13, 0))).status, 404);
    const foreign = await call(world.group(1).sa, 'GET', scanPath(EAN13, 1));
    assert.deepEqual(foreign.body.data, { kind: 'barcode', product: null, ambiguous: false });
    // A place administrator does not reach a product of the other place only.
    await db.products.updateOne({ _id: id }, { $set: { placesAvailability: [{ id: world.group(0).otherPlaceId }] } });
    assert.equal((await scan(EAN13, world.group(0).pa))['product'], null);
    assert.notEqual((await scan(EAN13))['product'], null);
  });
});
