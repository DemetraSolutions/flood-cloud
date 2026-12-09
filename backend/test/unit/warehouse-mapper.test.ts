import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { idOf, movementDetail, movementRow } from '../../src/modules/warehouse/warehouse.mapper.ts';

/** What the list and the detail show of a stored movement (step MG1): the documents are the legacy's, so every field is read tolerantly and the whole product a legacy record carries never gets out. */
const id = new ObjectId();
const other = new ObjectId();
const date = new Date('2026-06-15T10:00:00Z');

describe('the id of a movement and of what it refers to', () => {
  it('is an object id or the text an older client wrote, as lower case text, and nothing else', () => {
    assert.equal(idOf(id), id.toHexString());
    assert.equal(idOf(id.toHexString().toUpperCase()), id.toHexString());
    for (const value of ['x', 5, null, undefined, {}]) {
      assert.equal(idOf(value), null);
    }
  });
});

describe('a movement of the list', () => {
  it('shows what the list projection read of a movement of this backend', () => {
    const row = movementRow({
      _id: id,
      type: 'D',
      date,
      rule: { id: 'd1', name: 'Sale', type: 'D', quantity: '-' },
      companyId: other,
      placeId: other,
      storageId: other,
      supplierId: null,
      documentType: 'DDT',
      documentNumber: '12',
      documentDate: date,
      note: 'Note',
      origin: { kind: 'manual' },
      userId: other,
      saleId: null,
      floodCloud: { customerId: other, canceled: { at: date, userId: other, reversalId: other }, cancels: other },
      lineCount: 3,
    });
    assert.deepEqual(row, {
      id: id.toHexString(),
      type: 'D',
      date: date.toISOString(),
      rule: { id: 'd1', name: 'Sale', type: 'D', quantity: '-' },
      companyId: other.toHexString(),
      placeId: other.toHexString(),
      storageId: other.toHexString(),
      supplierId: null,
      customerId: other.toHexString(),
      documentType: 'DDT',
      documentNumber: '12',
      documentDate: date.toISOString(),
      note: 'Note',
      origin: { kind: 'manual', saleId: null, documentId: null },
      canceled: true,
      reversalOf: other.toHexString(),
      userId: other.toHexString(),
      operation: null,
      lineCount: 3,
    });
  });

  it('says legacy for a movement with no origin or with one it does not know, and keeps the sale and the document it was made for', () => {
    assert.equal(movementRow({ _id: id, saleId: other }).origin.kind, 'legacy');
    assert.deepEqual(movementRow({ _id: id, saleId: other, documentId: other.toHexString() }).origin, { kind: 'legacy', saleId: other.toHexString(), documentId: other.toHexString() });
    assert.equal(movementRow({ _id: id, origin: { kind: 'robot' } }).origin.kind, 'legacy');
    assert.equal(movementRow({ _id: id, origin: 'sale' }).origin.kind, 'legacy');
    assert.equal(movementRow({ _id: id, origin: { kind: 'sale' } }).origin.kind, 'sale');
    assert.equal(movementRow({ _id: id, origin: { kind: 'document' } }).origin.kind, 'document');
  });

  it('shows the operation a movement belongs to, tolerantly', () => {
    assert.deepEqual(movementRow({ _id: id, floodCloud: { operation: { id: other, kind: 'transfer' } } }).operation, { id: other.toHexString(), kind: 'transfer' });
    assert.deepEqual(movementRow({ _id: id, floodCloud: { operation: { id: 5, kind: 7 } } }).operation, { id: null, kind: null });
    assert.equal(movementRow({ _id: id, floodCloud: { operation: 'x' } }).operation, null);
    assert.equal(movementDetail({ _id: id, floodCloud: { operation: { id: other, kind: 'production' } } }).operation!.kind, 'production');
  });

  it('turns what is missing or of the wrong type into null, false or zero, and cuts a text that is too long', () => {
    const row = movementRow({ _id: id, type: 5, date: 'yesterday', rule: 'x', companyId: 3, note: 'n'.repeat(900), documentType: '', floodCloud: 'x', lineCount: -1 });
    assert.deepEqual([row.type, row.date, row.rule, row.companyId, row.documentType, row.customerId, row.canceled, row.reversalOf, row.lineCount, row.note!.length], [null, null, null, null, null, null, false, null, 0, 500]);
    assert.equal(movementRow({ _id: id, date: new Date('x') }).date, null);
    assert.equal(movementRow({ _id: id, lineCount: 1.5 }).lineCount, 0);
    assert.equal(movementRow({ _id: id, lineCount: 4 }).lineCount, 4);
    assert.equal(movementRow({ _id: id, rule: {} }).rule!.id, null);
    assert.equal(movementRow({ _id: id, floodCloud: { canceled: [] } }).canceled, false);
    assert.equal(movementRow({ _id: id, floodCloud: { canceled: new Date() } }).canceled, false);
  });
});

describe('the detail of a movement', () => {
  it('shows the lines with the reduced product, the author and how it was cancelled', () => {
    const detail = movementDetail({
      _id: id,
      type: 'L',
      date,
      insertDate: date,
      updateDate: date,
      userId: other,
      storeKeyId: id,
      floodCloud: { canceled: { at: date, userId: other, reversalId: id } },
      records: [
        { product: { _id: other, code: 'P-1', name: { it: 'Birra', en: 'Beer', fr: 5 }, type: 'product', measureLoad: 'cs', hugeCopy: 'x' }, barcode: '800', listId: 'sl', code: 'S-1', name: 'Birra fornitore', quantity: 24, price: 10, tax: 22, discount1: 1, discount2: 2, discount3: 3, discountedPrice: 9.4, value: 24 },
        { product: { _id: other, name: 'Plain name' }, quantity: 'x', value: Number.NaN },
        { product: { _id: other, name: { x: 5 } } },
        { product: { _id: other, name: 7 } },
        {},
        'not a record',
        null,
      ],
    });
    assert.deepEqual(detail.lines[0], {
      product: { id: other.toHexString(), code: 'P-1', name: { it: 'Birra', en: 'Beer' }, type: 'product', measureLoad: 'cs' },
      barcode: '800',
      listId: 'sl',
      code: 'S-1',
      name: 'Birra fornitore',
      quantity: 24,
      price: 10,
      tax: 22,
      discount1: 1,
      discount2: 2,
      discount3: 3,
      discountedPrice: 9.4,
      value: 24,
      amount: 225.6,
    });
    assert.deepEqual([detail.lines[1]!.product.name, detail.lines[1]!.quantity, detail.lines[1]!.value, detail.lines[2]!.product.name, detail.lines[3]!.product.name, detail.lines[4]!.product.id, detail.lines.length], ['Plain name', null, null, null, null, null, 5]);
    assert.deepEqual([detail.author, detail.insertDate, detail.updateDate, detail.cancellation], [{ userId: other.toHexString(), storeKeyId: id.toHexString() }, date.toISOString(), date.toISOString(), { at: date.toISOString(), userId: other.toHexString(), reversalId: id.toHexString() }]);
    assert.equal('lineCount' in detail, false);
  });

  it('calculates the amount of a line as the costs read it: the quantity entered times the discounted price, rounded to two decimals', () => {
    const product = { _id: other };
    const detail = movementDetail({
      _id: id,
      records: [
        // This backend: 2 packs of 24 at 20 less 10% and 10% (16.2 each); the stored quantity has the 24 in already.
        { product, quantity: 48, qtLoad: 24, price: 20, discount1: 10, discount2: 10, discount3: 0, discountedPrice: 16.2, value: 48 },
        // A barcode of one: 5 at 16.65.
        { product, quantity: 5, qtLoad: 1, discountedPrice: 16.65, value: 5 },
        // An unload keeps the amount of the goods positive.
        { product, quantity: 3, qtLoad: 1, discountedPrice: 0.34, value: -3 },
        // The legacy: no qtLoad in the record (the barcode object has it, and the quantity is the one entered), or one that is not usable.
        { product, quantity: 4, barcode: { value: '800', qtLoad: 6 }, discountedPrice: 2.5, value: 4 },
        { product, quantity: 4, qtLoad: 0, discountedPrice: 2.5, value: 4 },
        { product, quantity: 4, qtLoad: 'x', discountedPrice: 2.5, value: 4 },
        // No price, no quantity, or a number that is not finite: no amount.
        { product, quantity: 4, value: 4 },
        { product, discountedPrice: 2, value: 4 },
        { product, quantity: Number.NaN, discountedPrice: 2 },
        { product, quantity: 1e308, qtLoad: 1e-10, discountedPrice: 1e10 },
      ],
    });
    assert.deepEqual(
      detail.lines.map((line) => line.amount),
      [32.4, 83.25, 1.02, 10, 10, 10, null, null, null, null],
    );
    assert.equal(detail.totalAmount, 146.67);
  });

  it('has a total of zero for a movement with no amount', () => {
    assert.equal(movementDetail({ _id: id, records: [{ product: { _id: other } }] }).totalAmount, 0);
    assert.equal(movementDetail({ _id: id }).totalAmount, 0);
  });

  it('has no lines for a movement whose records are not a list, and no cancellation without one', () => {
    const detail = movementDetail({ _id: id, records: 'x' });
    assert.deepEqual([detail.lines, detail.cancellation, detail.author, detail.insertDate], [[], null, { userId: null, storeKeyId: null }, null]);
    assert.equal(movementDetail({ _id: id, floodCloud: { canceled: {} } }).cancellation!.reversalId, null);
  });
});
