import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { copiedLinesOfDeliveries, copiedLinesOfSales, deliveryNotesOf } from '../../src/modules/documents/documents.sources.ts';

const T22 = { id: 't22', value: 22, natura: null, description: null, department: 1 };
const T0 = { id: 't0', value: 0, natura: 'N1', description: 'Escluso', department: 4 };
const record = (values: Document = {}): Document => ({ _id: new ObjectId(), qt: 2, name: { it: 'Birra' }, price: { price: 10, discount: 0, taxData: T22, listId: 'pl1', currency: 'EUR' }, timestampId: 'line-1', ...values });
const delivery = (records: Document[], values: Document = {}): Document => ({ _id: new ObjectId(), type: 'delivery', records, ...values });

describe('the lines copied from delivery notes', () => {
  it('keeps the name, the quantity, the price, the discount and the tax rate the note was saved with', () => {
    const id = new ObjectId();
    const result = copiedLinesOfDeliveries([delivery([record({ _id: id, price: { price: 10, discount: 5, taxData: T0, listId: 'pl1', currency: 'EUR' } }), record({ freeProduct: true, _id: null, name: 'Trasporto', timestampId: 'x'.repeat(65), price: { price: 5, tax: 10 } })])], 'en');
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.lines.map((line) => [line.productId, line.name, line.quantity, line.net, line.discount, line.taxData.value, line.taxData.natura, line.timestampId, line.listId, line.currency]), [
      [id, { it: 'Birra' }, 2, 10, 5, 0, 'N1', 'line-1', 'pl1', 'EUR'],
      [null, { en: 'Trasporto' }, 2, 5, 0, 10, null, null, null, null],
    ]);
    assert.ok(result.lines.every((line) => line.copied === true && line.xml === null));
    assert.equal(result.adjustment, null);
  });

  it('refuses a record the invoice cannot carry, a note with no records and a name with no text', () => {
    const bad = [
      record({ name: ' ' }),
      record({ name: { 'not a language': 'x', it: '  ' } }),
      record({ name: null }),
      record({ qt: 'two' }),
      record({ price: { price: 'ten', taxData: T22 } }),
      record({ price: { price: 10, taxData: T22, discount: 101 } }),
      record({ price: { price: 10, taxData: T22, discount: 'a lot' } }),
      record({ price: { price: 10, taxData: { value: 200 } } }),
      record({ price: { price: 10 } }),
      record({ price: { price: 10, taxData: T22, discount: -1 } }),
    ];
    const result = copiedLinesOfDeliveries([...bad.map((one) => delivery([record(), one])), delivery([])], 'it');
    assert.deepEqual(result.problems, [...bad.map((_, index) => ({ index, issue: 'records' })), { index: bad.length, issue: 'records' }]);
    assert.deepEqual(result.lines, []);
  });

  it('keeps at most twenty languages of a name, cut short, and a discount of null as none', () => {
    const name = Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`l${String.fromCharCode(97 + index)}`, 'y'.repeat(300)]));
    const result = copiedLinesOfDeliveries([delivery([record({ name, price: { price: 1, discount: null, taxData: T22 } })])], 'it');
    assert.deepEqual([Object.keys(result.lines[0]!.name).length, Object.values(result.lines[0]!.name)[0]!.length, result.lines[0]!.discount], [20, 200, 0]);
  });

  it('takes the tax rate of the price when it has no tax data, and a product id that is the text of one', () => {
    const id = new ObjectId();
    const result = copiedLinesOfDeliveries([delivery([record({ _id: id.toHexString(), price: { price: 3, tax: 4 } }), record({ _id: undefined })])], 'it');
    assert.deepEqual([result.lines[0]!.taxData.value, result.lines[0]!.productId, result.lines[1]!.productId], [4, id, null]);
  });

  it('shares the discount or surcharge on the whole of the notes, or refuses the ones that differ or cannot be a percentage', () => {
    const own = (values: Document) => delivery([record()], values);
    const same = copiedLinesOfDeliveries([own({ adjustmentType: 'discount', discountPercentage: 10 }), own({ adjustmentType: 'discount', discountPercentage: 10 })], 'it');
    assert.deepEqual([same.adjustment, same.problems], [{ type: 'discount', percentage: 10 }, []]);
    const surcharge = copiedLinesOfDeliveries([own({ adjustmentType: 'surcharge', discountPercentage: 3.5 })], 'it');
    assert.deepEqual(surcharge.adjustment, { type: 'surcharge', percentage: 3.5 });
    const mixed = copiedLinesOfDeliveries([own({}), own({ adjustmentType: 'discount', discountPercentage: 10 }), own({ adjustmentType: 'surcharge', discountPercentage: 10 }), own({ adjustmentType: 'discount', discountPercentage: 20 })], 'it');
    assert.deepEqual(mixed.problems, [1, 2, 3].map((index) => ({ index, issue: 'adjustmentMismatch' })));
    const none = copiedLinesOfDeliveries([own({ adjustmentType: 'discount', discountPercentage: 0 }), own({ adjustmentType: 'other', discountValue: 0 })], 'it');
    assert.deepEqual([none.adjustment, none.problems], [null, []]);
    for (const values of [{ discountValue: 5 }, { adjustmentType: 'discount', discountValue: 5 }, { adjustmentType: 'discount', discountPercentage: 101 }, { adjustmentType: 'surcharge', discountPercentage: -5 }]) {
      assert.deepEqual(copiedLinesOfDeliveries([own(values)], 'it').problems, [{ index: 0, issue: 'adjustment' }], JSON.stringify(values));
    }
  });
});

describe('the lines written for sales', () => {
  const sale = (values: Document = {}): Document => ({
    _id: new ObjectId(),
    receiptType: 'receipt',
    date: new Date('2026-11-27T10:00:00.000Z'),
    finalTotalTaxable: 20,
    fiscalReceiptInfo: { date: new Date('2026-11-27T10:00:04.000Z'), reportNumber: 101, number: 12 },
    products: [{ qt: 2, price: { price: 10, discount: 0, taxData: T22, listId: 'pl1', currency: 'EUR' } }],
    ...values,
  });
  const one = (values: Document = {}) => copiedLinesOfSales([sale(values)], 'Europe/Rome', 'it');

  it('writes a line for each sale and tax rate, with the reference to the receipt, scaled to the taxable amount the sale saved', () => {
    const result = copiedLinesOfSales(
      [
        sale(),
        sale({ receiptType: 'charge', fiscalReceiptInfo: null, finalTotalTaxable: 45, products: [{ qt: 1, price: { price: 30, taxData: T22 } }, { qt: 1, price: { price: 20, taxData: T22 } }, { qt: 1, price: { price: 5, discount: 100, taxData: T0 } }] }),
      ],
      'Europe/Rome',
      'it',
    );
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.lines.map((line) => [line.name, line.quantity, line.net, line.taxData.value, line.xml]), [
      [{ it: 'Riferimento scontrino 0101/0012 del 27/11/2026' }, 1, 20, 22, { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', RiferimentoTesto: '0101-0012', RiferimentoData: '2026-11-27' }] }],
      [{ it: 'Riferimento addebito del 27/11/2026' }, 1, 45, 22, { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', RiferimentoData: '2026-11-27' }] }],
    ]);
  });

  it('keeps the amounts as they are sold when the sale saved no taxable amount, one line for each rate', () => {
    const result = one({ finalTotalTaxable: null, products: [{ qt: 1, price: { price: 10, discount: 10, taxData: T22 } }, { qt: 2, price: { price: 4, taxData: T0 } }, { qt: 1, price: { price: 1, taxData: T22 } }] });
    assert.deepEqual(result.lines.map((line) => [line.net, line.taxData.value, line.taxData.natura]), [[10, 22, null], [8, 0, 'N1']]);
    assert.deepEqual(one({ finalTotalTaxable: -1 }).lines.map((line) => line.net), [20]);
  });

  it('skips a rate that comes to nothing and refuses the sale that sells nothing, has a line it cannot carry or has no date', () => {
    const free = one({ finalTotalTaxable: 10, products: [{ qt: 1, price: { price: 10, taxData: T22 } }, { qt: 1, price: { price: 0, taxData: T0 } }] });
    assert.deepEqual(free.lines.map((line) => line.taxData.value), [22]);
    const nothing = one({ finalTotalTaxable: 0 });
    assert.deepEqual([nothing.lines, nothing.problems], [[], []]);
    for (const values of [{ products: [] }, { products: [{ qt: 1, price: { price: 0, taxData: T22 } }] }, { products: [{ qt: 'a', price: { price: 1, taxData: T22 } }] }, { products: [{ qt: 1, price: { price: 'a', taxData: T22 } }] }, { products: [{ qt: 1, price: { price: 1, taxData: { value: -1 } } }, { qt: 1, price: { price: 1, taxData: T22 } }] }, { date: 'yesterday', fiscalReceiptInfo: null }, { date: new Date('x'), fiscalReceiptInfo: { date: 'x' } }]) {
      assert.deepEqual(one(values).problems, [{ index: 0, issue: 'records' }], JSON.stringify(values));
    }
  });

  it('prints the day of the receipt in the time zone of the place, from the receipt or from the sale, and the number only when it has both parts', () => {
    const late = one({ fiscalReceiptInfo: { date: new Date('2026-11-27T23:30:00.000Z'), reportNumber: '7', number: '' } });
    assert.deepEqual([late.lines[0]!.name, late.lines[0]!.xml], [{ it: 'Riferimento scontrino del 28/11/2026' }, { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', RiferimentoData: '2026-11-28' }] }]);
    const own = one({ fiscalReceiptInfo: { date: 'x', reportNumber: '7', number: 8 } });
    assert.deepEqual(own.lines[0]!.name, { it: 'Riferimento scontrino 0007/0008 del 27/11/2026' });
    const odd = one({ fiscalReceiptInfo: { reportNumber: Number.NaN, number: null } });
    assert.deepEqual(odd.lines[0]!.name, { it: 'Riferimento scontrino del 27/11/2026' });
  });
});

describe('the delivery notes an invoice cites (DatiDDT)', () => {
  it('gives each note its printed number, its day in the time zone of the point of sale and the numbers of the invoice lines that come from it', () => {
    const first = delivery([record(), record({ qt: 0 }), record({ qt: 1.5 })], { number: 12, prefixSuffix: 'B', company: { invoicesPS: 'prefix' }, date: new Date('2026-12-31T23:30:00.000Z') });
    const second = delivery([record(), record({ qt: 'x' }), record({ qt: -1 })], { number: '3', prefixSuffix: '/X', company: { invoicesPS: 'suffix' }, date: new Date('2026-06-10T10:00:00.000Z') });
    const third = delivery([record()], { number: 4, prefixSuffix: 'Z', company: {}, date: new Date('2026-06-10T10:00:00.000Z') });
    assert.deepEqual(deliveryNotesOf([first, second, third], 'Europe/Rome'), [
      { NumeroDDT: 'B12', DataDDT: '2027-01-01', RiferimentoNumeroLinea: [1, 2] },
      { NumeroDDT: '3/X', DataDDT: '2026-06-10', RiferimentoNumeroLinea: [3] },
      { NumeroDDT: '4', DataDDT: '2026-06-10', RiferimentoNumeroLinea: [4] },
    ]);
  });

  it('leaves out what a note does not have, and does not cut a number that is too long', () => {
    assert.deepEqual(deliveryNotesOf([delivery([]), delivery([record()], { number: 1, date: new Date(Number.NaN) }), delivery([record()], { number: 123456789012, prefixSuffix: 'ABCDEFGHIJKL', company: { invoicesPS: 'suffix' }, date: 'yesterday' })], 'Europe/Rome'), [
      {},
      { NumeroDDT: '1', RiferimentoNumeroLinea: [1] },
      { NumeroDDT: '123456789012ABCDEFGHIJKL', RiferimentoNumeroLinea: [2] },
    ]);
  });
});
