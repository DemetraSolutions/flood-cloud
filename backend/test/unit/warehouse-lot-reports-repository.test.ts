import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { productProjection, trackedProductsFilter } from '../../src/modules/warehouse/warehouse-lot-reports.repository.ts';
import type { TrackedProductsRequest } from '../../src/modules/warehouse/warehouse-lot-reports.repository.ts';

const place = ObjectId.createFromHexString('0123456789abcdef01234567');
const storage = ObjectId.createFromHexString('0123456789abcdef01234568');
const lots: TrackedProductsRequest = { trackings: ['lot', 'lotExpiry'], fields: 'lots', from: null, limit: 10, language: 'it' };
const serials: TrackedProductsRequest = { trackings: ['serial'], fields: 'serials', from: null, limit: 10, language: 'it' };
const keys = (projection: Record<string, unknown>): string[] => Object.keys(projection).sort();

describe('what the reports by lot read of a product', () => {
  it('reads the lots and the whole stock, and never the serial numbers, of a product tracked by lot', () => {
    assert.deepEqual(keys(productProjection(lots)), ['code', 'lots', 'quantity', 'title', 'tracking']);
    assert.equal(productProjection(lots)['lots'], 1);
  });

  it('reads the stock of the point of sale and of the storage asked for, and nothing of the others', () => {
    assert.deepEqual(keys(productProjection({ ...lots, placeId: place })), ['code', 'lots', 'quantity.__0123456789abcdef01234567', 'title', 'tracking']);
    assert.deepEqual(keys(productProjection({ ...lots, placeId: place, storageId: storage })), ['code', 'lots', 'quantity.__0123456789abcdef01234567.__0123456789abcdef01234568', 'title', 'tracking']);
  });

  it('keeps only the lots that expire on or before the date, a lot with no expiry out', () => {
    const date = new Date('2026-12-31');
    assert.deepEqual(productProjection({ ...lots, expiryUpTo: date })['lots'], { $filter: { input: '$lots', as: 'lot', cond: { $and: [{ $ne: ['$$lot.expiry', null] }, { $lte: ['$$lot.expiry', date] }] } } });
  });

  it('reads the serial numbers, only the one asked for, and neither the lots nor the stock', () => {
    assert.deepEqual(keys(productProjection(serials)), ['code', 'serials', 'title', 'tracking']);
    assert.equal(productProjection(serials)['serials'], 1);
    assert.deepEqual(productProjection({ ...serials, serial: 'S1' })['serials'], { $filter: { input: '$serials', as: 'serial', cond: { $eq: ['$$serial.number', 'S1'] } } });
  });
});

describe('the products a report of the stock reads', () => {
  const conditions = (request: TrackedProductsRequest): unknown[] => (trackedProductsFilter(request) as { $and: unknown[] }).$and;

  it('asks for a stock entry of the point of sale in a report of lots, and not in one of serial numbers', () => {
    assert.ok(conditions({ ...lots, placeId: place }).some((condition) => JSON.stringify(condition) === JSON.stringify({ 'quantity.__0123456789abcdef01234567': { $exists: true } })));
    assert.ok(!conditions({ ...lots }).some((condition) => JSON.stringify(condition).includes('quantity.__')));
    assert.ok(!conditions({ ...serials, placeId: place }).some((condition) => JSON.stringify(condition).includes('quantity.__')));
  });
});
