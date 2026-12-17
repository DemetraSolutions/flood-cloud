import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { catalogCollections } from '../helpers/product-catalog.ts';
import type { CatalogCollections } from '../helpers/product-catalog.ts';
import { legacyFullProduct, placeEntry } from '../helpers/products.ts';
import { SALES_WAREHOUSE_RULES, saleBody, saleLine } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The lots, the serial numbers and the scan for the server of a point of sale (step LT6): every behaviour goes through `/v1/store-context/catalog/…` with a store key, over a real MongoDB. */
let ctx: TestDatabases;
let world: StoreWorld;
let db: CatalogCollections;
let store: ActivatedKey;
let otherStore: ActivatedKey;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const own = () => world.group(0).ownPlaceId;
const elsewhere = () => world.group(0).otherPlaceId;
const gid = (index = 0) => world.group(index).groupId;
const groups = () => ctx.databases.common().collection('groups');
const get = (path: string, key = store.key) => world.asStore(key, 'GET', path);
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const CATALOG = '/store-context/catalog';
const lotsPath = (id: ObjectId, query = '') => `${CATALOG}/products/${hex(id)}/lots${query}`;
const serialsPath = (id: ObjectId, query = '') => `${CATALOG}/products/${hex(id)}/serials${query}`;
const scanPath = (code: string) => `${CATALOG}/scan?code=${encodeURIComponent(code)}`;
const GS = '\x1d';
const EAN13 = '9501101530003';

let cash: ObjectId;
let back: ObjectId;
let foreign: ObjectId;
const lot = (code: string, expiry: string | null, day: number) => ({ _id: new ObjectId(), code, expiry: expiry === null ? null : new Date(`${expiry}T00:00:00.000Z`), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });
const leaf = (value: number, lots: Record<string, number> = {}) => ({ value, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([id, amount]) => [`__${id}`, amount])) }) });
const seed = async (overrides: Document = {}): Promise<ObjectId> => {
  const document = legacyFullProduct({ placesAvailability: [], ...overrides });
  await db.products.insertOne(document);
  return document['_id'] as ObjectId;
};

const features = async (settings: Document): Promise<void> => {
  await groups().updateMany({ _id: { $in: [gid(), gid(1)] } }, { $set: { 'settings.warehouse': true, 'settings.stockTracking': true, warehouseRules: SALES_WAREHOUSE_RULES, ...settings } });
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter });
  db = catalogCollections(ctx, world);
  cash = new ObjectId();
  back = new ObjectId();
  foreign = new ObjectId();
  const places = ctx.databases.common().collection('places');
  await places.updateOne({ _id: own() }, { $set: { storages: [{ id: cash, name: 'Shop', cash: true }, { id: back, name: 'Back', cash: false }] } });
  await places.updateOne({ _id: elsewhere() }, { $set: { storages: [{ id: foreign, name: 'Other', cash: true }] } });
  store = await world.activate(own());
  otherStore = await world.activate(world.group(1).ownPlaceId, 1);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  limiter.reset();
  await db.products.deleteMany({});
  await features({});
});

/** A product tracked by lot and expiry, with stock in two storages of the point of sale and in another point of sale, and one lot with no stock. */
async function fefoProduct(overrides: Document = {}) {
  const [expired, soon, later, empty] = [lot('OLD', '2020-01-01', 1), lot('B-2', '2098-01-01', 2), lot('A-1', '2099-01-01', 3), lot('NONE', '2097-01-01', 4)];
  const id = await seed({
    tracking: 'lotExpiry',
    lots: [later, expired, empty, soon],
    barcode: [{ value: EAN13, qtLoad: null, qtSale: 1 }, { value: 'LTLATER', qtLoad: 1, qtSale: 1, lotId: later['_id'] }],
    quantity: {
      [`__${hex(own())}`]: { [`__${hex(cash)}`]: leaf(10, { [hex(expired['_id'])]: 3, [hex(later['_id'])]: 5 }), [`__${hex(back)}`]: leaf(1, { [hex(later['_id'])]: 1 }) },
      [`__${hex(elsewhere())}`]: { [`__${hex(foreign)}`]: leaf(99, { [hex(later['_id'])]: 9 }) },
    },
    ...overrides,
  });
  return { id, expired, soon, later, empty };
}

describe('the lots of a product for a store', () => {
  it('lists them FEFO, with the expired flag, the lot barcode and the stock of the storages of its own point of sale only, and what belongs to no lot', async () => {
    const { id, expired, later, soon } = await fefoProduct();
    const reply = await get(lotsPath(id));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body, {
      data: [
        { id: hex(expired['_id']), code: 'OLD', expiry: '2020-01-01', expired: true, barcode: null, stock: [{ storageId: hex(cash), quantity: 3 }] },
        { id: hex(later['_id']), code: 'A-1', expiry: '2099-01-01', expired: false, barcode: 'LTLATER', stock: [{ storageId: hex(cash), quantity: 5 }, { storageId: hex(back), quantity: 1 }] },
      ],
      unassigned: [{ storageId: hex(cash), quantity: 2 }],
    });
    const everything = await get(lotsPath(id, '?includeEmpty=true'));
    assert.deepEqual(everything.body.data.map((item: Document) => [item['code'], (item['stock'] as unknown[]).length]), [['OLD', 1], ['NONE', 0], ['B-2', 0], ['A-1', 2]]);
    assert.equal(everything.body.data[2].id, hex(soon['_id']));
    assert.deepEqual((await get(lotsPath(id, '?includeEmpty=false'))).body, reply.body);
    // Nothing of the other point of sale, not even its storage or its quantities.
    for (const body of [reply.body, everything.body]) {
      assert.ok(!JSON.stringify(body).includes(hex(foreign)));
      assert.ok(!JSON.stringify(body).includes('"quantity":99') && !JSON.stringify(body).includes('"quantity":9}'));
    }
  });

  it('lists the lots without an expiry oldest first, with no expired flag, for a product tracked by lot only', async () => {
    const [newer, older] = [lot('N', null, 5), lot('O', '2030-01-01', 1)];
    const id = await seed({ tracking: 'lot', lots: [newer, older], quantity: { [`__${hex(own())}`]: { [`__${hex(cash)}`]: leaf(3, { [hex(newer['_id'])]: 1, [hex(older['_id'])]: 2 }) } } });
    const reply = await get(lotsPath(id));
    assert.deepEqual(reply.body.data.map((item: Document) => [item['code'], item['expiry'], item['expired'], item['barcode']]), [['O', '2030-01-01', false, null], ['N', null, false, null]]);
    assert.deepEqual(reply.body.unassigned, []);
  });

  it('refuses the products that are not tracked by lot (422 notLotTracked), the ones it does not reach and the ones of another group (404), and a bad request', async () => {
    const plain = await seed();
    const serial = await seed({ tracking: 'serial' });
    const mine = await fefoProduct({ placesAvailability: [placeEntry(own())] });
    const foreignOnly = await seed({ tracking: 'lot', placesAvailability: [placeEntry(elsewhere())] });
    const notLot = [422, 'VALIDATION_ERROR', [{ field: 'productId', issue: 'notLotTracked' }]];
    assert.deepEqual(failure(await get(lotsPath(plain))), notLot);
    assert.deepEqual(failure(await get(lotsPath(serial))), notLot);
    assert.equal((await get(lotsPath(mine.id))).status, 200);
    assert.equal((await get(lotsPath(foreignOnly))).status, 404);
    assert.equal((await get(lotsPath(new ObjectId()))).status, 404);
    assert.equal((await get(lotsPath(mine.id), otherStore.key)).status, 404);
    assert.equal((await get(`${CATALOG}/products/not-an-id/lots`)).status, 422);
    for (const query of ['?includeEmpty=1', '?includeEmpty=true&includeEmpty=false', '?placeId=x', '?limit=5']) {
      assert.deepEqual(failure(await get(lotsPath(mine.id, query))).slice(0, 2), [422, 'VALIDATION_ERROR'], query);
    }
  });
});

describe('the serial numbers of a product for a store', () => {
  const serialRow = (number: string, place: ObjectId, storage: ObjectId, day = 1) => ({ number, placeId: place, storageId: storage, insertDate: new Date(Date.UTC(2026, 0, day)) });

  it('lists the ones in the storages of its own point of sale by number, and filters by an exact number in normal form C', async () => {
    const id = await seed({ tracking: 'serial', serials: [serialRow('S-2', own(), cash, 2), serialRow('S-1', own(), back), serialRow('S-9', elsewhere(), foreign), serialRow('café', own(), cash), { number: 'no-place' }, { number: 5 }] });
    const reply = await get(serialsPath(id));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body, {
      data: [
        { number: 'S-1', storageId: hex(back), insertDate: '2026-01-01T00:00:00.000Z' },
        { number: 'S-2', storageId: hex(cash), insertDate: '2026-01-02T00:00:00.000Z' },
        { number: 'café', storageId: hex(cash), insertDate: '2026-01-01T00:00:00.000Z' },
      ],
    });
    assert.deepEqual((await get(serialsPath(id, '?number=S-2'))).body.data.map((item: Document) => item['number']), ['S-2']);
    assert.deepEqual((await get(serialsPath(id, `?number=${encodeURIComponent('café')}`))).body.data.map((item: Document) => item['number']), ['café']);
    assert.deepEqual((await get(serialsPath(id, '?number=s-2'))).body.data, []);
    assert.deepEqual((await get(serialsPath(id, '?number=S-9'))).body.data, [], 'the number of another point of sale is never told');
  });

  it('gives a serial number with no date a null date, and at most 300 numbers', async () => {
    const many = Array.from({ length: 305 }, (_, n) => serialRow(`N${String(n).padStart(3, '0')}`, own(), cash));
    const id = await seed({ tracking: 'serial', serials: [{ number: 'NODATE', placeId: own(), storageId: cash }, ...many] });
    const reply = await get(serialsPath(id));
    assert.equal(reply.body.data.length, 300);
    const only = await get(serialsPath(id, '?number=NODATE'));
    assert.deepEqual(only.body.data, [{ number: 'NODATE', storageId: hex(cash), insertDate: null }]);
  });

  it('refuses a product that is not tracked by serial number (422 notSerialTracked), one it does not reach (404), and a bad query', async () => {
    const lots = await fefoProduct();
    const plain = await seed();
    const serial = await seed({ tracking: 'serial', placesAvailability: [placeEntry(elsewhere())] });
    const notSerial = [422, 'VALIDATION_ERROR', [{ field: 'productId', issue: 'notSerialTracked' }]];
    assert.deepEqual(failure(await get(serialsPath(lots.id))), notSerial);
    assert.deepEqual(failure(await get(serialsPath(plain))), notSerial);
    assert.equal((await get(serialsPath(serial))).status, 404);
    const mine = await seed({ tracking: 'serial' });
    for (const query of ['?number=', `?number=${'x'.repeat(65)}`, '?number=a%00b', '?number=a%E2%80%8Bb', '?number=a%C2%85b', '?numbers=1', '?number[$ne]=x']) {
      assert.deepEqual(failure(await get(serialsPath(mine, query))).slice(0, 2), [422, 'VALIDATION_ERROR'], query);
    }
  });
});

describe('the scan for a store', () => {
  it('resolves a barcode, a lot barcode and a GS1 string with the lot, as the scan of the backoffice does, for the products of its catalog only', async () => {
    const { id, later } = await fefoProduct();
    const gone = await seed({ code: 'FOREIGN', barcode: [{ value: '4006381333931', qtLoad: null, qtSale: 1 }], placesAvailability: [placeEntry(elsewhere())] });
    assert.ok(gone);
    const product = { id: hex(id), code: 'C-1', name: 'Prodotto legacy', tracking: 'lotExpiry' };
    assert.deepEqual((await get(scanPath(EAN13))).body.data, { kind: 'barcode', product, ambiguous: false });
    assert.deepEqual((await get(scanPath('LTLATER'))).body.data, { kind: 'barcode', product, ambiguous: false, lot: { id: hex(later['_id']), code: 'A-1', expiry: '2099-01-01' } });
    const gs1 = (await get(scanPath(`(01)09501101530003(10)a-1(17)990101`))).body.data;
    // Year 99 reads as 1999 in the window of GS1: the expiry is not the one of the lot.
    assert.deepEqual([gs1.kind, gs1.lot, gs1.expiryMismatch, gs1.gs1.lot], ['gs1', { id: hex(later['_id']), code: 'A-1', expiry: '2099-01-01' }, true, 'a-1']);
    assert.equal((await get(scanPath(`010950110153000310A-1${GS}17990101`))).body.data.lot.code, 'A-1');
    assert.deepEqual((await get(scanPath('4006381333931'))).body.data, { kind: 'barcode', product: null, ambiguous: false });
    assert.deepEqual((await get(scanPath('0000000000000'))).body.data, { kind: 'barcode', product: null, ambiguous: false });
  });

  it('tells where a serial number is in stock only when it is in its own point of sale', async () => {
    const id = await seed({
      tracking: 'serial',
      barcode: [{ value: EAN13, qtLoad: null, qtSale: 1 }],
      serials: [{ number: 'S-1', placeId: own(), storageId: back, insertDate: new Date() }, { number: 'S-9', placeId: elsewhere(), storageId: foreign, insertDate: new Date() }],
    });
    const scan = async (serial: string) => (await get(scanPath(`(01)09501101530003(21)${serial}`))).body.data;
    assert.deepEqual([(await scan('S-1')).serialInStock, (await scan('S-1')).serial], [{ placeId: hex(own()), storageId: hex(back) }, 'S-1']);
    assert.equal((await scan('S-9')).serialInStock, null);
    assert.equal((await scan('S-3')).serialInStock, null);
    assert.equal((await scan('S-9')).product.id, hex(id));
    assert.equal((await get(scanPath(EAN13))).body.data.serialInStock, undefined);
  });

  it('refuses a GS1 string that cannot be read with 422 and its code, and a request with no code', async () => {
    const reply = await get(scanPath('(01)09501101530004'));
    assert.deepEqual(failure(reply), [422, 'VALIDATION_ERROR', [{ field: 'code', issue: 'gs1CheckDigit', meta: { ai: '01' } }]]);
    for (const path of [`${CATALOG}/scan`, `${CATALOG}/scan?code=`, `${CATALOG}/scan?code=a&code=b`, `${CATALOG}/scan?code=a&x=1`, `${CATALOG}/scan?code[$ne]=x`, `${CATALOG}/scan?code=a%00b`]) {
      assert.deepEqual(failure(await get(path)).slice(0, 2), [422, 'VALIDATION_ERROR'], path);
    }
  });
});

describe('the guards of the three reads', () => {
  it('answer 403 FEATURE_DISABLED without the warehouse or the stock tracking of the group, before the query is read', async () => {
    const { id } = await fefoProduct();
    const paths = [lotsPath(id, '?includeEmpty=maybe'), serialsPath(id, '?x=1'), `${CATALOG}/scan`];
    for (const settings of [{ 'settings.stockTracking': false }, { 'settings.warehouse': false }]) {
      await features(settings);
      for (const path of paths) {
        assert.deepEqual(failure(await get(path)), [403, 'FEATURE_DISABLED', undefined], `${path} ${JSON.stringify(settings)}`);
      }
    }
  });

  it('refuse a request with no key (401) and a user of the backoffice (403): the store reads are for a store key alone', async () => {
    const { id } = await fefoProduct();
    const sa = world.group(0).sa;
    for (const path of [lotsPath(id), serialsPath(id), scanPath(EAN13)]) {
      assert.equal((await world.asStore(undefined, 'GET', path)).status, 401, path);
      assert.equal((await world.as.call(sa, 'GET', path)).status, 403, path);
    }
  });

  it('count in the general limit of the key and answer 429 over it', async () => {
    const small = await openTestDatabases();
    const office = await startStoreWorld(small, { env: { RATE_LIMIT_API_PER_STORE: '2' }, rateLimiter: memoryRateLimiter() });
    try {
      const key = await office.activate(office.group(0).ownPlaceId);
      const statuses: number[] = [];
      for (const path of [lotsPath(new ObjectId()), serialsPath(new ObjectId()), scanPath(EAN13)]) {
        statuses.push((await office.asStore(key.key, 'GET', path)).status);
      }
      assert.equal(statuses[2], 429);
      assert.ok(statuses[0] !== 429 && statuses[1] !== 429);
    } finally {
      await office.office.close();
      await small.cleanup();
    }
  });
});

describe('the sales with lots and serial numbers, as the store reads them', () => {
  it('sells a lot and some serial numbers, reads them back in the sale and in its refund, and the stock the lots list gives follows', async () => {
    await ctx.databases.common().collection('places').updateOne({ _id: own() }, { $set: { storages: [{ id: back, name: 'Back', cash: false }, { id: cash, name: 'Shop', cash: true }] } });
    const { id, later } = await fefoProduct({ availability: { pos: true, warehouse: true }, measureConversionRatio: 1 });
    const unit = await seed({ tracking: 'serial', availability: { pos: true, warehouse: true }, measureConversionRatio: 1, serials: [{ number: 'S-1', placeId: own(), storageId: cash, insertDate: new Date() }, { number: 'S-2', placeId: own(), storageId: cash, insertDate: new Date() }], quantity: { [`__${hex(own())}`]: { [`__${hex(cash)}`]: leaf(2) } } });
    const created = await world.asStore(store.key, 'POST', '/store-context/sales', saleBody([saleLine(id, { qt: 2, lot: { id: hex(later['_id']), code: 'A-1', expiry: '2099-01-01' } }), saleLine(unit, { qt: 2, timestampId: 'line-2', serials: ['S-1', 'S-2'] })], { totals: { taxable: 40, tax: 8.8, total: 48.8 }, payments: { cash: 48.8 } }));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const sale = (await get(`/store-context/sales/${created.body.data.id as string}`)).body.data;
    assert.deepEqual([sale.products[0].lot, sale.products[0].serials, sale.products[1].lot, sale.products[1].serials], [{ id: hex(later['_id']), code: 'A-1', expiry: '2099-01-01' }, [], null, ['S-1', 'S-2']]);
    assert.deepEqual((await get(serialsPath(unit))).body.data, [], 'the serial numbers sold are no longer in stock');
    const lots = (await get(lotsPath(id))).body.data.find((item: Document) => item['code'] === 'A-1');
    assert.deepEqual(lots.stock, [{ storageId: hex(cash), quantity: 3 }, { storageId: hex(back), quantity: 1 }]);
    const refund = await world.asStore(store.key, 'POST', `/store-context/sales/${created.body.data.id as string}/refunds`, { timestampId: 'R-1', date: '2026-11-28T09:00:00.000Z', products: [{ index: 1, quantity: 1, serials: ['S-2'] }] });
    assert.equal(refund.status, 201, JSON.stringify(refund.body));
    assert.deepEqual(refund.body.data.refund.products, [{ index: 1, productId: hex(unit), quantity: 1, serials: ['S-2'] }]);
    const again = (await get(`/store-context/sales/${created.body.data.id as string}`)).body.data;
    assert.deepEqual(again.refunds[0].products[0].serials, ['S-2']);
    assert.deepEqual((await get(serialsPath(unit))).body.data.map((item: Document) => item['number']), ['S-2']);
  });
});

describe('the catalog view of a tracked product', () => {
  it('shows the tracking of the product and never the barcode of a lot among its barcodes', async () => {
    const { id } = await fefoProduct({ placesAvailability: [placeEntry(own())] });
    const detail = (await get(`${CATALOG}/products/${hex(id)}`)).body.data;
    assert.equal(detail.tracking, 'lotExpiry');
    assert.deepEqual(detail.barcodes.map((barcode: Document) => barcode['value']), [EAN13]);
    const plain = await seed({ placesAvailability: [placeEntry(own())] });
    assert.equal((await get(`${CATALOG}/products/${hex(plain)}`)).body.data.tracking, 'none');
  });
});
