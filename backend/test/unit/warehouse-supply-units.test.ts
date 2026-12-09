import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Request, Response } from 'express';
import { stockActorOf } from '../../src/modules/warehouse/warehouse.caller.ts';
import { stockItem, storeMovementDetail, storeMovementRow } from '../../src/modules/store-warehouse/store-warehouse.mapper.ts';
import { reorderQuantity, reorderRow } from '../../src/modules/warehouse/warehouse-supply.reorder.ts';
import { combinedDiscount } from '../../src/modules/warehouse/warehouse-supply.service.ts';
import { createWarehouseSupplyService } from '../../src/modules/warehouse/warehouse-supply.service.ts';
import { createWarehouseSupplyController } from '../../src/modules/warehouse/warehouse-supply.controller.ts';
import type { WarehouseSupplyService } from '../../src/modules/warehouse/warehouse-supply.service.ts';

const hex = (id: ObjectId) => id.toHexString();

describe('the author of a movement', () => {
  it('is the user for a backoffice caller and the operator with the key for a store, whose read has no operator', () => {
    const userId = new ObjectId();
    assert.deepEqual(stockActorOf({ userId } as never), { userId });
    const keyId = new ObjectId();
    assert.deepEqual(stockActorOf({ keyId, operator: { id: userId } } as never), { userId, storeKeyId: keyId });
    assert.deepEqual(stockActorOf({ keyId, operator: null } as never), { userId: null, storeKeyId: keyId });
  });
});

describe('the stock of a product for a store', () => {
  const place = new ObjectId();
  const storage = new ObjectId();
  it('gives nothing for a product with no quantity, no entry of the place, or entries that are not objects', () => {
    const product = (quantity: unknown) => ({ _id: new ObjectId(), quantity });
    assert.equal(stockItem(product(undefined), place, [storage]), null);
    assert.equal(stockItem(product({}), place, [storage]), null);
    for (const entry of [null, 'x', 4, [1]]) {
      assert.equal(stockItem(product({ [`__${hex(place)}`]: { [`__${hex(storage)}`]: entry } }), place, [storage]), null);
    }
    assert.deepEqual(stockItem(product({ [`__${hex(place)}`]: { [`__${hex(storage)}`]: { value: 1, min: Infinity } } }), place, [storage])?.storages, [{ storageId: hex(storage), quantity: 1, min: null, max: null }]);
  });
});

describe('a movement for a store', () => {
  it('drops the customer, and the siblings lose it too; a detail with no siblings has none', () => {
    const row = { id: 'a', customerId: 'c', supplierId: 's' } as never;
    assert.deepEqual(storeMovementRow(row), { id: 'a', supplierId: 's' });
    const detail = { id: 'a', customerId: 'c', author: { userId: 'u', storeKeyId: null, name: 'Ada Rossi' }, lines: [{ product: { id: 'p' }, barcode: null, quantity: 1, value: 1, price: 3, tax: 22 }] } as never;
    assert.deepEqual(storeMovementDetail(detail), { id: 'a', author: { userId: 'u', storeKeyId: null }, lines: [{ product: { id: 'p' }, barcode: null, quantity: 1, value: 1 }] });
    assert.deepEqual(storeMovementDetail({ ...(detail as object), siblings: [row] } as never).siblings, [{ id: 'a', supplierId: 's' }]);
  });
});

describe('the quantity to reorder', () => {
  it('goes up to the maximum above the minimum, else to the minimum, never below zero', () => {
    assert.equal(reorderQuantity(2, 10, 30), 28);
    assert.equal(reorderQuantity(2, 10, null), 8);
    assert.equal(reorderQuantity(2, 10, 10), 8);
    assert.equal(reorderQuantity(20, 10, null), 0);
    assert.equal(reorderQuantity(0.1, 0.3, null), 0.2);
  });

  it('reads a product tolerantly: no entry or no numbers is no row, fields that are not text are null, a supplier without an id is none', () => {
    const place = new ObjectId();
    const storage = new ObjectId();
    const quantity = (entry: unknown) => ({ [`__${hex(place)}`]: { [`__${hex(storage)}`]: entry } });
    const row = (product: Document) => reorderRow({ _id: new ObjectId(), ...product }, place, storage, new Map());
    assert.equal(row({}), null);
    assert.equal(row({ quantity: quantity({ value: 'x', min: 1 }) }), null);
    assert.equal(row({ quantity: quantity({ value: 1, min: 'x' }) }), null);
    const bare = row({ quantity: quantity({ value: 1, min: 3 }), code: '', title: 4, barcode: [{ value: 5 }], measureLoad: '', suppliers: [{ code: 'x' }] })!;
    assert.deepEqual([bare.code, bare.name, bare.barcode, bare.measureLoad, bare.max, bare.quantity, bare.supplier], [null, null, null, null, null, 2, null]);
    const full = row({ quantity: quantity({ value: 1, min: 3, max: 9 }), code: 'C', title: 'T', barcode: [{ value: '800' }], measureLoad: 'cs', suppliers: [{ id: new ObjectId(), code: 'K', companyLists: [] }] })!;
    assert.deepEqual([full.code, full.name, full.barcode, full.measureLoad, full.max, full.quantity, full.supplier?.name, full.supplier?.price], ['C', 'T', '800', 'cs', 9, 8, null, null]);
    const noBarcode = row({ quantity: quantity({ value: 1, min: 3 }), barcode: 'junk' })!;
    assert.equal(noBarcode.barcode, null);
  });
});

describe('the discount a price list makes', () => {
  it('combines the three discounts, ignores what is missing or out of range, and rounds', () => {
    assert.equal(combinedDiscount([10, 10, null]), 19);
    assert.equal(combinedDiscount([null, null, null]), 0);
    assert.equal(combinedDiscount([-5, 150, 0]), 100);
    assert.equal(combinedDiscount([33.33333, 0, 0]), 33.3333);
  });
});

describe('the answer of an order', () => {
  it('is 200 when it is the order that was made before', async () => {
    const sent: unknown[] = [];
    const headers: Record<string, string> = {};
    const detail = { id: 'd1' };
    const service = { createOrder: async () => ({ detail, etag: '"x"', created: false }) } as unknown as WarehouseSupplyService;
    const controller = createWarehouseSupplyController(service);
    const groupId = new ObjectId();
    const res = {
      locals: { auth: {}, groupAccess: { groupId }, input: { body: {} }, requestId: 'r' },
      setHeader: (name: string, value: string) => (headers[name] = value),
      status: (code: number) => ({ json: (body: unknown) => sent.push([code, body]) }),
    } as unknown as Response;
    const req = { baseUrl: '/v1', headers: { 'idempotency-key': 'k' }, get: () => '0b6b3bd6-6f8c-4a54-9a1e-2f1f6f0b9c11', ip: '1.1.1.1' } as unknown as Request;
    await controller.createOrder(req, res, () => undefined);
    assert.deepEqual(sent, [[200, { data: detail }]]);
    assert.equal(headers['Location'], `/v1/groups/${hex(groupId)}/documents/d1`);
  });
});

describe('the proposals with a user and rows the stock of which cannot be read', () => {
  it('uses the default language for a user that is not found and leaves a row with no stock out', async () => {
    const place = new ObjectId();
    const storage = new ObjectId();
    let language = '';
    const service = createWarehouseSupplyService({
      passive: { preview: async () => { throw new Error('unused'); } },
      documents: { create: async () => { throw new Error('unused'); } },
      stock: { setup: async () => { throw new Error('unused'); } },
      repository: {
        reorderPage: async (_p: unknown, _a: unknown, request: { language: string }) => {
          language = request.language;
          return [{ _id: new ObjectId(), title: 'x' }];
        },
        supplierNames: async () => new Map(),
        productSuppliers: async () => [],
      },
      directory: { findPlaces: async () => [{ id: place, companyId: new ObjectId() }] },
      source: { findCompany: async () => ({}), findContact: async () => null, findStorages: async () => ({ all: [storage] }) },
      users: { findById: async () => null },
      now: () => 0,
    } as never);
    const result = await service.reorderProposals({ userId: new ObjectId() } as never, {} as never, { placeId: place, storageId: storage } as never);
    assert.deepEqual([language, result.items], ['it', []]);
  });
});
