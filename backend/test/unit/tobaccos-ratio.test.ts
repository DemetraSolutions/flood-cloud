import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { conversionRatioOf } from '../../src/modules/tobaccos/tobaccos.ratio.ts';

describe('conversionRatioOf', () => {
  it('uses the lot first: packs per lot over the minimum lot in kilograms', () => {
    assert.equal(conversionRatioOf({ minLotKg: 5, packsPerLot: 40, unitWeight: 0.05, priceKg: 10, price: 5 }), 8);
    assert.equal(conversionRatioOf({ minLotKg: 3, packsPerLot: 1 }), 0.333333);
  });

  it('falls back to the weight of the piece when the lot is not usable', () => {
    assert.equal(conversionRatioOf({ minLotKg: 0, packsPerLot: 40, unitWeight: 0.05 }), 20);
    assert.equal(conversionRatioOf({ minLotKg: 5, packsPerLot: 0, unitWeight: 0.04 }), 25);
    assert.equal(conversionRatioOf({ minLotKg: 5, packsPerLot: 2.5, unitWeight: 0.04 }), 25);
    assert.equal(conversionRatioOf({ minLotKg: null, packsPerLot: 40, unitWeight: 3 }), 0.333333);
    assert.equal(conversionRatioOf({ minLotKg: 5, packsPerLot: null, unitWeight: 0.5 }), 2);
  });

  it('falls back to the price per kilogram over the price of the pack', () => {
    assert.equal(conversionRatioOf({ unitWeight: 0, priceKg: 100, price: 4 }), 25);
    assert.equal(conversionRatioOf({ priceKg: 100, price: 0 }), 1);
    assert.equal(conversionRatioOf({ priceKg: 0, price: 4 }), 1);
    assert.equal(conversionRatioOf({ priceKg: null, price: 4 }), 1);
    assert.equal(conversionRatioOf({ priceKg: 4, price: null }), 1);
  });

  it('is 1 when nothing is given, when an input is not a finite number, and when the result is not usable', () => {
    assert.equal(conversionRatioOf({}), 1);
    assert.equal(conversionRatioOf({ minLotKg: '5', packsPerLot: '40', unitWeight: '0.05', priceKg: '1', price: '1' }), 1);
    assert.equal(conversionRatioOf({ minLotKg: NaN, packsPerLot: 4, unitWeight: Infinity, priceKg: NaN, price: 1 }), 1);
    assert.equal(conversionRatioOf({ unitWeight: Number.MIN_VALUE }), 1);
    assert.equal(conversionRatioOf({ unitWeight: 1e300 }), 1);
    assert.equal(conversionRatioOf({ priceKg: 1e-300, price: 1e300 }), 1);
  });

  it('rounds to six decimals', () => {
    assert.equal(conversionRatioOf({ unitWeight: 0.003 }), 333.333333);
    assert.equal(conversionRatioOf({ priceKg: 2, price: 3 }), 0.666667);
  });
});
