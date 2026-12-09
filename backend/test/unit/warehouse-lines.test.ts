import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { discountedPriceOf, recordDetailsOf, stockLinesOf } from '../../src/modules/warehouse/warehouse.lines.ts';

/** What the lines of a manual movement become for the stock service (step MG1). */
const a = new ObjectId();
const b = new ObjectId();

describe('the discounted price', () => {
  it('applies the three discounts in cascade, not added up, and rounds to eight decimals', () => {
    assert.equal(discountedPriceOf(100, [10, 20, 0]), 72);
    assert.equal(discountedPriceOf(100, [0, 0, 0]), 100);
    assert.equal(discountedPriceOf(100, [100, 50, 50]), 0);
    assert.equal(discountedPriceOf(10, [33.3333, 0, 0]), 6.66667);
    assert.equal(discountedPriceOf(0.123456789, [0, 0, 0]), 0.12345679);
  });
});

describe('the lines of the stock', () => {
  it('moves every line in the unit of load, with the barcode that was read and no more than that', () => {
    assert.deepEqual(stockLinesOf([{ productId: a, quantity: 3, barcode: '800', price: 9 }, { productId: b, quantity: 1.5 }]), [
      { productId: a.toHexString(), quantity: 3, unit: 'load', barcode: '800' },
      { productId: b.toHexString(), quantity: 1.5, unit: 'load' },
    ]);
  });
});

describe('the details of the records', () => {
  it('has one for each product, with the figures of the line and the price after the discounts', () => {
    const details = recordDetailsOf([
      { productId: a, quantity: 1, barcode: '800', price: 20, tax: 22, discount1: 10, discount2: 10, supplierListId: 'sl', supplierCode: 'S-1', supplierName: 'Beer' },
      { productId: b, quantity: 1 },
    ]);
    assert.deepEqual(details.get(a.toHexString()), { barcode: '800', listId: 'sl', supplierCode: 'S-1', supplierName: 'Beer', price: 20, tax: 22, discount1: 10, discount2: 10, discount3: 0, discountedPrice: 16.2 });
    assert.deepEqual(details.get(b.toHexString()), { barcode: null, listId: null, supplierCode: null, supplierName: null, price: 0, tax: 0, discount1: 0, discount2: 0, discount3: 0, discountedPrice: 0 });
  });
});
