import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { expiringExportRow, lotStockExportRow, serialExportRow, traceabilityExportRow } from '../../src/modules/warehouse/warehouse-lot-reports.csv.ts';
import { expiryDayOf, isExpired, lotEntriesOf, placesOf, productOf, serialEntriesOf, storagesOf } from '../../src/modules/warehouse/warehouse-lot-reports.rows.ts';
import type { ExpiringRow, LotStockRow, SerialRow, TraceabilityRow } from '../../src/modules/warehouse/warehouse-lot-reports.service.ts';

const place = new ObjectId();
const storage = new ObjectId();
const lotA = new ObjectId();
const lotB = new ObjectId();
const lotC = new ObjectId();
const lot = (_id: ObjectId, code: string, expiry: string | null): Document => ({ _id, code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: null, updateDate: null });
const leaf = (value: number, lots: Record<string, number>): Document => ({ [`__${place.toHexString()}`]: { [`__${storage.toHexString()}`]: { value, lots: Object.fromEntries(Object.entries(lots).map(([id, amount]) => [`__${id}`, amount])) } } });
const filters = { allowed: () => true, today: '2026-06-15' };

describe('the products of the reports', () => {
  it('read a product tolerantly: a code or a name that is not a text is none', () => {
    const id = new ObjectId();
    assert.deepEqual(productOf({ _id: id, code: '', title: 3 }), { id, code: null, name: null });
    assert.deepEqual(productOf({ _id: id, code: 'C', title: 'N' }), { id, code: 'C', name: 'N' });
  });

  it('find the storages and the places of a product, leaving out keys that are not ids', () => {
    const quantity = { ...leaf(1, {}), nope: { x: 1 }, [`__${'z'.repeat(24)}`]: {}, [`__${new ObjectId().toHexString()}`]: 'text' };
    const document = { _id: new ObjectId(), quantity, serials: [{ number: 'S', placeId: new ObjectId(), storageId: new ObjectId(), insertDate: null }, 'junk'] };
    assert.equal(storagesOf(document).length, 1);
    assert.equal(placesOf(document).length, 2);
    assert.deepEqual(storagesOf({ _id: new ObjectId(), quantity: 5 }), []);
    assert.deepEqual(placesOf({ _id: new ObjectId() }), []);
  });

  it('say whether a lot expired by its day', () => {
    assert.equal(expiryDayOf(null), null);
    assert.equal(isExpired(null, '2026-06-15'), false);
    assert.equal(isExpired(new Date('2026-06-14'), '2026-06-15'), true);
    assert.equal(isExpired(new Date('2026-06-15'), '2026-06-15'), false);
  });
});

describe('lotEntriesOf', () => {
  const milk = (extra: Document = {}): Document => ({ _id: new ObjectId(), code: 'M', title: 'Milk', tracking: 'lotExpiry', lots: [lot(lotC, 'C', null), lot(lotB, 'B', '2026-09-01'), lot(lotA, 'A', '2026-09-01'), lot(new ObjectId(), 'Z', null)], quantity: leaf(10, { [lotA.toHexString()]: 3, [lotB.toHexString()]: 3, [lotC.toHexString()]: 0 }), ...extra });

  it('lists a product that is not tracked by lot as nothing', () => {
    assert.deepEqual(lotEntriesOf(milk({ tracking: 'serial' }), filters), []);
    assert.deepEqual(lotEntriesOf(milk({ tracking: 'none' }), filters), []);
  });

  it('orders the lots by expiry, a lot with no expiry last, then by code, and adds the part with no lot', () => {
    assert.deepEqual(lotEntriesOf(milk(), filters).map((entry) => [entry.lot?.code ?? null, entry.quantity]), [['A', 3], ['B', 3], [null, 4]]);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, includeZero: true }).map((entry) => entry.lot?.code ?? null), ['A', 'B', 'C', 'Z', null]);
    assert.deepEqual(lotEntriesOf(milk({ quantity: leaf(6, { [lotA.toHexString()]: 3, [lotB.toHexString()]: 3 }) }), filters).map((entry) => entry.lot?.code), ['A', 'B']);
  });

  it('narrows by storage, place, expiry and expired, and leaves out the places the caller does not see', () => {
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, allowed: () => false }), []);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, placeId: new ObjectId() }), []);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, placeId: place, storageId: new ObjectId() }), []);
    assert.equal(lotEntriesOf(milk(), { ...filters, placeId: place, storageId: storage }).length, 3);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, expiringBefore: '2026-08-31' }), []);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, expiringBefore: '2026-09-01' }).map((entry) => entry.lot?.code), ['A', 'B']);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, expired: true, today: '2026-09-02' }).map((entry) => entry.lot?.code), ['A', 'B']);
    assert.deepEqual(lotEntriesOf(milk(), { ...filters, expired: false, today: '2026-09-02' }).map((entry) => [entry.lot?.code ?? null]), [[null]].slice(1));
  });

  it('orders the storages by point of sale and storage', () => {
    const other = new ObjectId();
    const quantity = { ...leaf(2, { [lotA.toHexString()]: 2 }), [`__${other.toHexString()}`]: { [`__${storage.toHexString()}`]: { value: 1, lots: { [`__${lotA.toHexString()}`]: 1 } }, [`__${new ObjectId('0'.repeat(24)).toHexString()}`]: { value: 1, lots: { [`__${lotA.toHexString()}`]: 1 } } } };
    const places = lotEntriesOf(milk({ quantity }), filters).filter((entry) => entry.lot?.code === 'A').map((entry) => entry.placeId.toHexString() + entry.storageId.toHexString());
    assert.deepEqual(places, [...places].sort());
  });
});

describe('serialEntriesOf', () => {
  it('orders the serial numbers by number and narrows by the number, the storage and the places seen', () => {
    const other = new ObjectId();
    const document = {
      _id: new ObjectId(),
      code: 'S',
      title: 'Phone',
      serials: [
        { number: 'B', placeId: place, storageId: storage, insertDate: new Date('2026-01-01') },
        { number: 'A', placeId: place, storageId: storage, insertDate: null },
        { number: 'A', placeId: other, storageId: storage, insertDate: null },
        { number: 'C', placeId: place, storageId: other, insertDate: null },
      ],
    };
    assert.deepEqual(serialEntriesOf(document, { allowed: () => true }).map((entry) => entry.number), ['A', 'A', 'B', 'C']);
    assert.deepEqual(serialEntriesOf(document, { allowed: () => true, number: 'B' }).map((entry) => entry.insertDate), [new Date('2026-01-01')]);
    assert.deepEqual(serialEntriesOf(document, { allowed: (id) => id === place.toHexString(), placeId: place, storageId: storage }).map((entry) => entry.number), ['A', 'B']);
    assert.deepEqual(serialEntriesOf(document, { allowed: () => false }), []);
  });
});

describe('the rows of the exports', () => {
  const product = { id: 'p', code: null, name: null };
  const named = { id: 'x', name: null };

  it('write what is missing as an empty cell', () => {
    const stock: LotStockRow = { product, place: named, storage: named, lot: null, quantity: 2, expired: false };
    assert.deepEqual(lotStockExportRow(stock), ['', '', '', '', '', '', 2, 'NO']);
    const lotted: LotStockRow = { ...stock, product: { id: 'p', code: 'C', name: 'N' }, place: { id: 'x', name: 'P' }, storage: { id: 'x', name: 'S' }, lot: { id: 'l', code: 'L', expiry: null }, expired: true };
    assert.deepEqual(lotStockExportRow(lotted), ['C', 'N', 'P', 'S', 'L', '', 2, 'SI']);
    assert.deepEqual(lotStockExportRow({ ...lotted, lot: { id: 'l', code: 'L', expiry: '2026-01-01' } })[5], '2026-01-01');
    const expiring: ExpiringRow = { product, lot: { id: 'l', code: 'L', expiry: null }, expired: false, total: 3, storages: [{ place: named, storage: named, quantity: 3 }, { place: { id: 'x', name: 'P' }, storage: { id: 'x', name: 'S' }, quantity: 0 }] };
    assert.deepEqual(expiringExportRow(expiring), [['', '', '', 'L', '', '', 3, 3, 'NO'], ['', '', '', 'L', 'P', 'S', 0, 3, 'NO']]);
    const serial: SerialRow = { product, place: named, storage: named, number: 'N', insertDate: null };
    assert.deepEqual(serialExportRow(serial), ['', '', '', '', 'N', '']);
    assert.deepEqual(serialExportRow({ ...serial, insertDate: '2026-01-01T00:00:00.000Z' })[5], '2026-01-01T00:00:00.000Z');
    const trace: TraceabilityRow = { movementId: 'm', date: '2026-01-01T10:00:00.000Z', type: null, origin: { kind: 'legacy', id: null, number: null }, place: null, storage: null, product, lot: null, quantity: null, serials: [] };
    const blank = traceabilityExportRow({ ...trace, date: '' });
    assert.deepEqual(blank.length, 12);
    assert.deepEqual(traceabilityExportRow(trace), ['2026-01-01T10:00:00.000Z', '', 'legacy', '', '', '', '', '', '', '', '', '']);
    const full: TraceabilityRow = { ...trace, date: 'D', type: 'L', origin: { kind: 'document', id: 'i', number: '1/2' }, place: { id: 'x', name: 'P' }, storage: { id: 'x', name: 'S' }, product: { id: 'p', code: 'C', name: 'N' }, lot: { id: 'l', code: 'L', expiry: '2026-01-01' }, quantity: 2, serials: ['A', 'B'] };
    assert.deepEqual(traceabilityExportRow(full), ['D', 'L', 'document', '1/2', 'P', 'S', 'C', 'N', 'L', '2026-01-01', 2, 'A B']);
    assert.equal(traceabilityExportRow({ ...full, lot: { id: 'l', code: 'L', expiry: null } })[9], '');
    assert.equal(traceabilityExportRow({ ...full, place: { id: 'x', name: null }, storage: { id: 'x', name: null } })[4], '');
  });
});
