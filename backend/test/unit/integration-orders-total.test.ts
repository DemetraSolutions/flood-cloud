import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { declaredTotal, paidOf, roundMoney } from '../../src/modules/integration-orders/integration-orders.total.ts';
import { isTableOrder, isoValue, momentValue, numberValue, statusValue, textValue, variantTypeValue } from '../../src/modules/integration-orders/integration-orders.values.ts';

describe('the exact commercial rounding of an amount', () => {
  const table: Array<[unknown, number | null]> = [
    [1.005, 1.01],
    [1.004, 1],
    [2.675, 2.68],
    [-2.675, -2.68],
    [-0.004, 0],
    [0, 0],
    [-0, 0],
    [10, 10],
    [0.1 + 0.2, 0.3],
    [1e-7, 0],
    [1.5e-7, 0],
    [123456789.125, 123456789.13],
    [1e15, 1e15],
    [1e308, null],
    ['1', null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [null, null],
  ];
  for (const [input, expected] of table) {
    it(`rounds ${String(input)} to ${String(expected)}`, () => {
      const result = roundMoney(input);
      assert.equal(result, expected);
      assert.equal(Object.is(result, -0), false);
    });
  }
});

describe('the total an order declares', () => {
  const product = (price: unknown, qt: unknown, variants?: unknown, extra: Record<string, unknown> = {}) => ({ price, qt, ...(variants === undefined ? {} : { variants }), ...extra });
  const cases: Array<[string, unknown, unknown, { itemsCount: number; gross: number | null; total: number | null }]> = [
    ['no list', undefined, 0, { itemsCount: 0, gross: null, total: null }],
    ['a text instead of a list', 'x', 0, { itemsCount: 0, gross: null, total: null }],
    ['an empty list', [], 0, { itemsCount: 0, gross: 0, total: 0 }],
    ['one line', [product(10, 2)], 0, { itemsCount: 1, gross: 20, total: 20 }],
    ['rounds the price, then the line', [product(1.005, 3)], 0, { itemsCount: 1, gross: 3.03, total: 3.03 }],
    ['a fractional quantity rounds half up', [product(0.5, 0.01)], undefined, { itemsCount: 1, gross: 0.01, total: 0.01 }],
    ['ten lines of 0.1 are exactly 1', Array.from({ length: 10 }, () => product(0.1, 1)), 0, { itemsCount: 10, gross: 1, total: 1 }],
    ['an extra with its own quantity', [product(10, 2, [{ type: 'p', price: 1.5, qt: 3 }])], 0, { itemsCount: 1, gross: 24.5, total: 24.5 }],
    ['an extra without a quantity takes the quantity of the product, not multiplied by it', [product(10, 2, [{ type: 'p', price: 1.5 }])], 0, { itemsCount: 1, gross: 23, total: 23 }],
    ['an extra with a zero or mistyped quantity takes the quantity of the product', [product(10, 2, [{ type: 'p', price: 1, qt: 0 }, { type: 'i', price: 1, qt: 'x' }])], 0, { itemsCount: 1, gross: 24, total: 24 }],
    ['an info counts too', [product(1, 1, [{ type: 'i', price: 0.5, qt: 2 }])], 0, { itemsCount: 1, gross: 2, total: 2 }],
    ['a removal with a positive or zero price is left out', [product(10, 1, [{ type: 'm', price: 1, qt: 1 }, { type: 'm', price: 0, qt: 1 }])], 0, { itemsCount: 1, gross: 10, total: 10 }],
    ['a removal with a negative price subtracts', [product(10, 1, [{ type: 'm', price: -2, qt: 2 }])], 0, { itemsCount: 1, gross: 6, total: 6 }],
    ['a variant of another type, or not an object, is never counted', [product(10, 1, [{ type: 'x', price: 'bad' }, { price: 1 }, 'junk', null, { type: 'p', price: 1, qt: 1 }])], 0, { itemsCount: 1, gross: 11, total: 11 }],
    ['variants that are not a list are none', [product(10, 1, 'junk')], 0, { itemsCount: 1, gross: 10, total: 10 }],
    ['a product with a negative price is left out but its variants count', [product(-5, 1, [{ type: 'p', price: 2, qt: 1 }])], 0, { itemsCount: 1, gross: 2, total: 2 }],
    ['a product with a negative price and a mistyped quantity is not read', [product(-5, 'x', [{ type: 'p', price: 2, qt: 1 }])], 0, { itemsCount: 1, gross: 2, total: 2 }],
    ['the rows that are not objects are not rows', [product(1, 1), 'junk', null, [1], 7], 0, { itemsCount: 1, gross: 1, total: 1 }],
    ['a discount below the gross', [product(10, 2)], 5.5, { itemsCount: 1, gross: 20, total: 14.5 }],
    ['a discount equal to the gross', [product(10, 2)], 20, { itemsCount: 1, gross: 20, total: 0 }],
    ['a discount above the gross is no discount', [product(10, 2)], 20.01, { itemsCount: 1, gross: 20, total: 20 }],
    ['a discount of zero, negative, mistyped or infinite is no discount', [product(10, 1)], 0, { itemsCount: 1, gross: 10, total: 10 }],
    ['a negative discount', [product(10, 1)], -1, { itemsCount: 1, gross: 10, total: 10 }],
    ['a discount that is a text', [product(10, 1)], '1', { itemsCount: 1, gross: 10, total: 10 }],
    ['the discount is rounded to cents', [product(10, 1)], 1.005, { itemsCount: 1, gross: 10, total: 8.99 }],
    ['a price that is not a number', [product('10', 1)], 0, { itemsCount: 1, gross: null, total: null }],
    ['a price that is not finite', [product(Number.NaN, 1)], 0, { itemsCount: 1, gross: null, total: null }],
    ['a quantity that is not a number', [product(10, '1')], 0, { itemsCount: 1, gross: null, total: null }],
    ['a missing quantity', [product(10, undefined)], 0, { itemsCount: 1, gross: null, total: null }],
    ['an unreadable row makes it unreadable and the next rows are still counted', [product(10, 1), product('x', 1), product(1, 1)], 0, { itemsCount: 3, gross: null, total: null }],
    ['an extra with a price that is not a number', [product(10, 1, [{ type: 'p', price: 'x', qt: 1 }])], 0, { itemsCount: 1, gross: null, total: null }],
    ['a removal with a price that is not a number', [product(10, 1, [{ type: 'm', price: 'x', qt: 1 }])], 0, { itemsCount: 1, gross: null, total: null }],
    ['an extra that needs the quantity of a product that has none', [product(-1, undefined, [{ type: 'p', price: 2 }])], 0, { itemsCount: 1, gross: null, total: null }],
    ['a sum that does not fit in a number', [product(1e308, 1e308)], 0, { itemsCount: 1, gross: null, total: null }],
  ];
  for (const [name, products, discount, expected] of cases) {
    it(name, () => {
      assert.deepEqual(declaredTotal(products, discount), expected);
    });
  }
});

describe('what the payments add up to', () => {
  it('adds the amounts that are finite numbers, in cents', () => {
    assert.equal(paidOf([{ amount: 0.1 }, { amount: 0.2 }, { amount: 1.005 }, { amount: 'x' }, { amount: Number.NaN }, {}, 'junk', null]), 1.31);
    assert.equal(paidOf([{ amount: -2.5 }, { amount: 1 }]), -1.5);
    assert.equal(paidOf('junk'), 0);
    assert.equal(paidOf(undefined), 0);
    assert.equal(paidOf([{ amount: 1e308 }, { amount: 1e308 }, { amount: 1e308 }]), null);
  });
});

describe('the tolerant readers of the orders', () => {
  it('reads a text, a number, a date, a moment, a variant type, the kind and the state', () => {
    assert.deepEqual([textValue('abcdef', 3), textValue('', 3), textValue(5, 3), textValue(null, 3)], ['abc', null, null, null]);
    assert.deepEqual([numberValue(1.5), numberValue(Number.NaN), numberValue('1')], [1.5, null, null]);
    assert.deepEqual([isoValue(new Date(0)), isoValue(new Date(Number.NaN)), isoValue('2026-01-01'), isoValue(null)], ['1970-01-01T00:00:00.000Z', null, null, null]);
    assert.deepEqual([momentValue('2026-12-01T10:00:00Z'), momentValue(5), momentValue(new Date(0)), momentValue({})], ['2026-12-01T10:00:00Z', 5, '1970-01-01T00:00:00.000Z', null]);
    assert.deepEqual([variantTypeValue('p'), variantTypeValue('m'), variantTypeValue('i'), variantTypeValue('x'), variantTypeValue(undefined)], ['p', 'm', 'i', null, null]);
    assert.deepEqual([isTableOrder({ tableId: 'T1' }), isTableOrder({ tableId: '' }), isTableOrder({ tableId: 5 }), isTableOrder({})], [true, false, false, false]);
    assert.deepEqual([statusValue({ canceled: true, received: true }), statusValue({ received: true }), statusValue({ canceled: 'true', received: 1 }), statusValue({})], ['canceled', 'received', 'new', 'new']);
  });
});

describe('the sum of the payments that does not fit', () => {
  it('is null, never an invented zero, and is zero only when there is nothing to add', () => {
    assert.equal(paidOf([{ amount: 1e308 }, { amount: 1e308 }]), null);
    assert.equal(paidOf([]), 0);
    assert.equal(paidOf([{ amount: 'x' }, null]), 0);
    assert.equal(paidOf('junk'), 0);
    assert.equal(paidOf([{ amount: 1.005 }, { amount: 2 }]), 3.01);
  });
});
