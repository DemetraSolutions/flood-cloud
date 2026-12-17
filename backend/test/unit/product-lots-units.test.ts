import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { generateLotBarcode, lotBarcodeOf, lotView, lotViews } from '../../src/modules/product-lots/product-lots.mapper.ts';
import { createProductLotsService } from '../../src/modules/product-lots/product-lots.service.ts';
import { clashingLotBarcodes, isLotBarcodeRow, lotBarcodeRows, plainBarcodeRows, withLotBarcodes } from '../../src/modules/products/products.barcodes.ts';
import { listLength, lotHasStock, lotsOf, trackingChangeRefusal, trackingOf } from '../../src/modules/products/products.tracking.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { productVersion } from '../../src/modules/products/products.service.ts';

const lotId = new ObjectId();
const KEY = Buffer.alloc(32, 7);

describe('lot barcodes of a product', () => {
  it('tells a lot row from a plain one and keeps both lists apart', () => {
    const lotRow = { value: 'L', lotId };
    const plain = { value: 'P' };
    assert.deepEqual([isLotBarcodeRow(lotRow), isLotBarcodeRow(plain), isLotBarcodeRow(null), isLotBarcodeRow('x'), isLotBarcodeRow({ lotId: 'text' })], [true, false, false, false, false]);
    assert.deepEqual(plainBarcodeRows([lotRow, plain, 3]), [plain, 3]);
    assert.deepEqual(lotBarcodeRows([lotRow, plain]), [lotRow]);
    assert.deepEqual(plainBarcodeRows('no'), []);
    assert.deepEqual(lotBarcodeRows(undefined), []);
    assert.deepEqual(withLotBarcodes([{ value: 'N' }], [lotRow, plain]), [{ value: 'N' }, lotRow]);
  });
});

describe('the tracking of a product', () => {
  it('reads it tolerantly and decides the changes of D-42', () => {
    assert.deepEqual(['lot', 'lotExpiry', 'serial', 'none', 'none'], [trackingOf({ tracking: 'lot' }), trackingOf({ tracking: 'lotExpiry' }), trackingOf({ tracking: 'serial' }), trackingOf({ tracking: 'other' }), trackingOf({})]);
    const withExpiry = { tracking: 'lot', lots: [{ _id: lotId, code: 'A', expiry: new Date() }] };
    const without = { tracking: 'lot', lots: [{ _id: lotId, code: 'A', expiry: null }] };
    assert.equal(trackingChangeRefusal({}, 'serial'), null);
    assert.equal(trackingChangeRefusal({ tracking: 'lotExpiry', lots: [{}] }, 'lot'), null);
    assert.equal(trackingChangeRefusal(withExpiry, 'lotExpiry'), null);
    assert.equal(trackingChangeRefusal(without, 'lotExpiry'), 'lotsWithoutExpiry');
    assert.equal(trackingChangeRefusal(withExpiry, 'none'), 'trackingInUse');
    assert.equal(trackingChangeRefusal({ tracking: 'serial', serials: [1] }, 'lot'), 'trackingInUse');
    assert.equal(trackingChangeRefusal({ tracking: 'serial', serials: 'x' }, 'none'), null);
    assert.equal(trackingChangeRefusal({ tracking: 'lot' }, 'serial'), null);
    assert.equal(listLength('x'), 0);
    assert.deepEqual(lotsOf([{ _id: lotId, code: 'A', expiry: 'no', supplierId: 3 }, { code: 'B' }, 7]).map((lot) => [lot.code, lot.expiry, lot.supplierId]), [['A', null, null]]);
  });

  it('finds the stock of a lot in any storage', () => {
    const key = `__${lotId.toHexString()}`;
    assert.equal(lotHasStock({ p: { s: { lots: { [key]: 2 } } } }, lotId), true);
    assert.equal(lotHasStock({ p: { s: { lots: { [key]: 0 } } } }, lotId), false);
    assert.equal(lotHasStock({ p: { s: { lots: { [key]: 'x' } } } }, lotId), false);
    assert.equal(lotHasStock({ p: { s: { lots: 3 } } }, lotId), false);
    assert.equal(lotHasStock({ p: { s: 1 }, q: 4 }, lotId), false);
    assert.equal(lotHasStock('no', lotId), false);
  });
});

describe('the views of the lots', () => {
  it('shows a lot with its barcode, and sorts them', () => {
    const date = new Date('2024-01-01T00:00:00.000Z');
    const rows = [
      { _id: lotId, code: 'B', expiry: null, supplierId: null, insertDate: date, updateDate: date },
      { _id: new ObjectId(), code: 'A', expiry: null, supplierId: null, insertDate: 'x', updateDate: date },
      { _id: new ObjectId(), code: 'C', expiry: new Date('2030-01-01T00:00:00.000Z'), supplierId: new ObjectId(), insertDate: date, updateDate: date },
    ];
    assert.deepEqual(lotViews({ lots: rows, barcode: [{ value: 'X', lotId }] }).map((lot) => [lot.code, lot.barcode]), [['C', null], ['A', null], ['B', 'X']]);
    assert.deepEqual(lotViews({}), []);
    assert.equal(lotView(lotsOf(rows)[1]!, []).createdAt, null);
    assert.equal(lotBarcodeOf('no', lotId), null);
    assert.equal(lotBarcodeOf([{ value: '', lotId }], lotId), null);
    assert.equal(lotBarcodeOf([{ value: 3, lotId }], lotId), null);
  });

  it('generates LT and ten characters of the Crockford alphabet', () => {
    assert.match(generateLotBarcode(), /^LT[0-9A-HJKMNP-TV-Z]{10}$/);
    assert.equal(generateLotBarcode(() => 0), 'LT0000000000');
  });
});

describe('the service of the lots', () => {
  it('gives up with barcodeGenerationFailed when every generated barcode is in use', async () => {
    const principal = principalOf('SA', { groupId: fixtureId('group', 1) });
    const access = (await accessFor(principal, fixtureId('group', 1)))!;
    const productId = new ObjectId();
    const stored = { _id: productId, tracking: 'lot', updateDate: new Date('2024-01-01T00:00:00.000Z'), lots: [], barcode: [] };
    const service = createProductLotsService({
      repository: { findById: async () => stored, update: async () => 'updated', usingValues: async () => [{ barcode: [{ value: 'LTFIXED' }] }] } as never,
      links: { invalid: async () => [] } as never,
      activityLog: { record: async () => undefined } as never,
      versionKey: KEY,
      now: () => Date.now(),
      newBarcode: () => 'LTFIXED',
    });
    const expected = productVersion(stored, KEY);
    await assert.rejects(
      service.create({ ...principal, features: undefined } as never, { ...access, features: { ...access.features, warehouse: true } } as never, productId, expected, { code: 'x', generateBarcode: true } as never, { requestId: 'r', ip: null } as never),
      (error: Error & { details?: Array<{ issue: string }> }) => error.details?.[0]?.issue === 'barcodeGenerationFailed',
    );
  });

  it('creates a lot for a caller without an address, and keeps the request id', async () => {
    const principal = principalOf('SA', { groupId: fixtureId('group', 1) });
    const access = (await accessFor(principal, fixtureId('group', 1)))!;
    const productId = new ObjectId();
    const stored = { _id: productId, tracking: 'lot', updateDate: new Date('2024-01-01T00:00:00.000Z'), lots: [], barcode: [] };
    const written: unknown[] = [];
    const logged: unknown[] = [];
    const service = createProductLotsService({
      repository: { findById: async () => stored, update: async (...args: unknown[]) => (written.push(args), 'updated'), usingValues: async () => [] } as never,
      links: { invalid: async () => [] } as never,
      activityLog: { record: async (entry: unknown) => void logged.push(entry) } as never,
      versionKey: KEY,
      now: () => new Date('2024-01-01T00:00:00.000Z').getTime(),
    });
    const result = await service.create(principal, { ...access, features: { ...access.features, warehouse: true } } as never, productId, productVersion(stored, KEY), { code: 'x' } as never, { requestId: 'r', ip: null } as never);
    assert.equal(result.lot.code, 'x');
    assert.equal(written.length, 1);
    assert.equal(logged.length, 1);
    assert.equal('ip' in (logged[0] as object), false);
  });

  it('undoes its own write and answers 409 when another product took the barcode in the same instant', async () => {
    const principal = principalOf('SA', { groupId: fixtureId('group', 1) });
    const access = { ...(await accessFor(principal, fixtureId('group', 1)))!, features: { warehouse: true } } as never;
    const productId = new ObjectId();
    const existing = { _id: new ObjectId(), code: 'A', expiry: null, supplierId: null, insertDate: new Date(), updateDate: new Date() };
    const run = async (stored: Record<string, unknown>, act: (service: ReturnType<typeof createProductLotsService>) => Promise<unknown>) => {
      const calls: Array<{ set: Record<string, unknown>; readValues: Record<string, unknown> }> = [];
      let reads = 0;
      const service = createProductLotsService({
        repository: { findById: async () => stored, update: async (_p: unknown, _a: unknown, _i: unknown, change: never) => (calls.push(change), 'updated'), usingValues: async () => (reads += 1) === 1 ? [] : [{ barcode: [{ value: 'RACE' }] }] } as never,
        links: { invalid: async () => [] } as never,
        activityLog: { record: async () => undefined } as never,
        versionKey: KEY,
        now: () => new Date('2024-01-01T00:00:00.000Z').getTime(),
      });
      await assert.rejects(act(service), (error: Error & { details?: Array<{ issue: string }> }) => error.details?.[0]?.issue === 'barcodeTaken');
      return calls;
    };
    const client = { requestId: 'r', ip: null } as never;
    // Creation on a product with no lots or barcode list at all: the undo writes empty lists.
    const bare = { _id: productId, tracking: 'lot', updateDate: new Date('2024-01-01T00:00:00.000Z') };
    const created = await run(bare, (service) => service.create(principal, access, productId, productVersion(bare, KEY), { code: 'x', barcode: 'RACE' } as never, client));
    assert.deepEqual(created.map((call) => Object.keys(call.set).sort()), [['barcode', 'lots'], ['barcode', 'lots']]);
    assert.deepEqual([created[1]!.set['lots'], created[1]!.set['barcode']], [[], []]);
    assert.equal((created[1]!.readValues['lots'] as unknown[]).length, 1);
    // A change of the barcode of an existing lot: the undo puts back the list as it was.
    const full = { _id: productId, tracking: 'lot', updateDate: new Date('2024-01-01T00:00:00.000Z'), lots: [existing], barcode: [{ value: 'OLD' }] };
    const changed = await run(full, (service) => service.update(principal, access, productId, existing._id, productVersion(full, KEY), { barcode: 'RACE' } as never, client));
    assert.deepEqual(changed[1]!.set, { lots: full.lots, barcode: full.barcode });
  });
});

describe('the removal of a lot', () => {
  it('guards the whole stock as it was read and removes the leaves of the lot in the same update, and answers 412 when the stock moved meanwhile', async () => {
    const principal = principalOf('SA', { groupId: fixtureId('group', 1) });
    const access = { ...(await accessFor(principal, fixtureId('group', 1)))!, features: { warehouse: true } } as never;
    const productId = new ObjectId();
    const [place, storage, other] = [new ObjectId().toHexString(), new ObjectId().toHexString(), new ObjectId().toHexString()];
    const quantity = { [`__${place}`]: { [`__${storage}`]: { value: 0, lots: { [`__${lotId.toHexString()}`]: 0, [`__${other}`]: 0 } } } };
    const stored = { _id: productId, tracking: 'lot', updateDate: new Date('2024-01-01T00:00:00.000Z'), lots: [{ _id: lotId, code: 'A', expiry: null, supplierId: null, insertDate: new Date(), updateDate: new Date() }], barcode: [], quantity };
    const calls: Array<{ unset: Record<string, unknown>; readValues: Record<string, unknown> }> = [];
    let answer: 'updated' | 'conflict' = 'updated';
    const service = createProductLotsService({
      repository: { findById: async () => stored, update: async (_p: unknown, _a: unknown, _i: unknown, change: never) => (calls.push(change), answer), usingValues: async () => [] } as never,
      links: { invalid: async () => [] } as never,
      activityLog: { record: async () => undefined } as never,
      versionKey: KEY,
      now: () => new Date('2024-01-01T00:00:00.000Z').getTime(),
    });
    const client = { requestId: 'r', ip: null } as never;
    await service.remove(principal, access, productId, lotId, productVersion(stored, KEY), client);
    assert.deepEqual(Object.keys(calls[0]!.unset), [`quantity.__${place}.__${storage}.lots.__${lotId.toHexString()}`]);
    assert.equal(calls[0]!.readValues['quantity'], quantity);
    answer = 'conflict';
    await assert.rejects(service.remove(principal, access, productId, lotId, productVersion(stored, KEY), client), { code: 'PRECONDITION_FAILED' });
  });
});

describe('the lot barcodes that clash with plain ones', () => {
  it('asks nothing for no value and keeps only the wanted string values of the lot rows', async () => {
    let asked = 0;
    const products = { find: () => ({ toArray: async () => ((asked += 1), [{ barcode: [{ value: 'A', lotId }, { value: 'B', lotId }, { value: 5, lotId }, { value: 'A' }] }]) }) } as never;
    assert.equal((await clashingLotBarcodes(products, [], 1)).size, 0);
    assert.equal(asked, 0);
    assert.deepEqual([...(await clashingLotBarcodes(products, ['A', 'C'], 1))], ['A']);
  });
});
