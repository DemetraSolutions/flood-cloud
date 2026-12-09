import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { logistaLinesOf, productsNeedingRatio, stockLinesOf } from '../../src/modules/documents/documents.order.lines.ts';

/** What the two actions of a supplier order read of its stored lines (step DOC8a): codes, quantities in the unit of load, the lines that are left out and the lines that load the warehouse. */
const a = new ObjectId();
const b = new ObjectId();
const none = new Map<string, unknown>();

describe('the lines of the export for the supplier', () => {
  it('writes the code and the quantity over the ratio to six decimals, as the legacy did, and keeps the quantity when there is no usable ratio or the line is free', () => {
    const document = {
      records: [
        { _id: a, code: ' 1234 ', qt: 10, measureConversionRatio: 4 },
        { _id: b, code: 'B', qt: 1, measureConversionRatio: 3 },
        { _id: b, code: 'C', qt: 5 },
        { _id: a, code: 'D', qt: 7, measureConversionRatio: 0 },
        { _id: a, code: 'E', qt: 8, freeProduct: true, measureConversionRatio: 2 },
        { code: 9, qt: 2 },
      ],
    };
    const ratios = new Map<string, unknown>([[b.toHexString(), 'x'], [a.toHexString(), 5]]);
    assert.deepEqual(logistaLinesOf(document, ratios), {
      rows: [
        { code: '1234', quantity: 2.5 },
        { code: 'B', quantity: 0.333333 },
        { code: 'C', quantity: 5 },
        { code: 'D', quantity: 1.4 },
        { code: 'E', quantity: 8 },
        { code: '9', quantity: 2 },
      ],
      skipped: [],
    });
    assert.deepEqual(logistaLinesOf({ records: [{ _id: a, code: 'D', qt: 7 }] }, new Map([[a.toHexString(), 1]])).rows, [{ code: 'D', quantity: 7 }]);
  });

  it('leaves out, and lists by position, a line with no code, a line that is not a record and a code that is not text or a number', () => {
    const document = { records: [{ _id: a, qt: 1 }, 'x', null, [1], { _id: a, code: '  ', qt: 1 }, { _id: a, code: { x: 1 }, qt: 1 }, { _id: a, code: Number.NaN, qt: 1 }, { code: 'ok', qt: 'x' }, { code: 'zero', qt: -2 }] };
    assert.deepEqual(logistaLinesOf(document, none), { rows: [{ code: 'ok', quantity: 0 }, { code: 'zero', quantity: 0 }], skipped: [1, 2, 3, 4, 5, 6, 7] });
    assert.deepEqual(logistaLinesOf({}, none), { rows: [], skipped: [] });
    assert.deepEqual(logistaLinesOf({ records: 'x' }, none), { rows: [], skipped: [] });
  });

  it('asks for the ratio of a product only when the line has a code and no ratio of its own, once for each product', () => {
    const document = {
      records: [
        { _id: a, code: 'A', qt: 1 },
        { _id: a, code: 'A2', qt: 1, measureConversionRatio: 0 },
        { _id: b, code: 'B', qt: 1, measureConversionRatio: 2 },
        { _id: b.toHexString(), code: 'free', qt: 1, freeProduct: true },
        { _id: new ObjectId(), qt: 1 },
        { code: 'no id', qt: 1 },
        { _id: 'not an id', code: 'bad', qt: 1 },
        'x',
      ],
    };
    assert.deepEqual(productsNeedingRatio(document).map((id) => id.toHexString()), [a.toHexString()]);
    assert.deepEqual(productsNeedingRatio({ records: [{ _id: b.toHexString(), code: 'text id', qt: 1 }] }).map((id) => id.toHexString()), [b.toHexString()]);
  });
});

describe('the lines that load the warehouse', () => {
  it('takes the unit of load a line carries, else the sale quantity, and leaves out free lines, lines without a product or a quantity, and what is not a line', () => {
    const document = { records: [{ _id: a, qt: 25, qtLoad: 2.5 }, { _id: b, qt: 3 }, { _id: b.toHexString(), qt: 1 }, { _id: a, freeProduct: true, qt: 4 }, { qt: 4 }, { _id: a, qt: 0 }, { _id: a }, 'x', null, { _id: 'zz', qt: 1 }] };
    assert.deepEqual(stockLinesOf(document), [
      { productId: a.toHexString(), quantity: 2.5, unit: 'load' },
      { productId: b.toHexString(), quantity: 3, unit: 'sale' },
      { productId: b.toHexString(), quantity: 1, unit: 'sale' },
    ]);
    assert.deepEqual(stockLinesOf({}), []);
  });
});
