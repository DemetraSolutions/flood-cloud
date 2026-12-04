import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { createdCreditNoteOf, creditInvoiceViewOf, creditLinesOf, creditFingerprintOf, creditIdempotencyIdOf, creditNoteOf, creditNoteSummaryOf, creditOverviewOf, creditSaleOf, creditXmlOf, withSplitPayment } from '../../src/modules/documents/documents.credit.ts';

const T22 = { id: 't22', value: 22, natura: null, description: null, department: 1 };
const line = (qt: number, values: Document = {}): Document => ({ _id: new ObjectId(), qt, name: { it: 'Birra' }, price: { price: 10, discount: 0, taxData: T22, listId: 'pl1', currency: 'EUR' }, ...values });
const invoice = (records: Document[], values: Document = {}): Document => ({ _id: new ObjectId(), type: 'invoice', number: 4, prefixSuffix: 'A', date: new Date('2026-06-15T22:30:00Z'), total: 30, company: { invoicesPS: 'suffix' }, records, ...values });
const credit = (lines: Array<[number, number]> | null, values: Document = {}): Document => ({
  _id: new ObjectId(),
  number: 1,
  prefixSuffix: '',
  date: new Date('2026-06-20T10:00:00Z'),
  total: 12.2,
  ...(lines === null ? {} : { floodCloud: { credit: { lines: lines.map(([index, quantity]) => ({ index, quantity })) } } }),
  ...values,
});

describe('the lines a credit note takes back', () => {
  it('takes every line the invoice sold when there is no selection, and leaves out the ones with no quantity', () => {
    const result = creditLinesOf(invoice([line(2), line(0), line(1.5)]), undefined, 'it');
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.chosen, [{ index: 0, quantity: 2 }, { index: 2, quantity: 1.5 }]);
    assert.deepEqual(result.lines.map((one) => one.quantity), [2, 1.5]);
    assert.equal(result.adjustment, null);
  });

  it('takes the quantity chosen of the lines chosen and keeps the line of a summary invoice with what the file reads of it', () => {
    const result = creditLinesOf(invoice([line(2, { XML: { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO' }] } }), line(3)], { adjustmentType: 'discount', discountPercentage: 10 }), [{ index: 1, qt: 2 }, { index: 0, qt: 0.5 }], 'it');
    assert.deepEqual(result.chosen, [{ index: 1, quantity: 2 }, { index: 0, quantity: 0.5 }]);
    assert.deepEqual(result.lines.map((one) => [one.quantity, one.xml === null]), [[2, true], [0.5, false]]);
    assert.deepEqual(result.adjustment, { type: 'discount', percentage: 10 });
  });

  it('refuses a position that is not a line the invoice sold, a quantity above it, an invoice with nothing to take and one that cannot be copied', () => {
    const one = invoice([line(2), line(0)]);
    assert.deepEqual(creditLinesOf(one, [{ index: 9, qt: 1 }, { index: 1, qt: 1 }, { index: 0, qt: 3 }], 'it').problems, [
      { field: 'creditLines.0.index', issue: 'incorrect' },
      { field: 'creditLines.1.index', issue: 'incorrect' },
      { field: 'creditLines.2.qt', issue: 'exceedsInvoiced' },
    ]);
    assert.deepEqual(creditLinesOf(invoice([line(0)]), undefined, 'it').problems, [{ field: 'fromDocumentId', issue: 'records' }]);
    assert.deepEqual(creditLinesOf(invoice([]), undefined, 'it').problems, [{ field: 'fromDocumentId', issue: 'records' }]);
    assert.deepEqual(creditLinesOf(invoice([line(1)], { discountValue: 5 }), undefined, 'it').problems, [{ field: 'fromDocumentId', issue: 'adjustment' }]);
  });
});

describe('the lines of a credit note: in whole copied verbatim, negative quantities and an amount as discount', () => {
  const totals = { totalTaxableWithoutDiscount: 25, totalTaxable: 20, totalTax: 4.4, totalWithoutDiscount: 30.5, total: 24.4 };

  it('copies the records and the totals of the invoice for a total credit note, and nothing for a partial one', () => {
    const one = invoice([line(2), line(0), line(3)], { ...totals, adjustmentType: 'surcharge', discountPercentage: 2, discountValue: 0.5 });
    const whole = creditLinesOf(one, undefined, 'it');
    assert.deepEqual(whole.mirror, { records: [one['records'][0], one['records'][2]], totals: { ...totals, adjustmentType: 'surcharge', discountPercentage: 2, discountValue: 0.5 } });
    assert.equal(whole.adjustment, null);
    assert.deepEqual(creditLinesOf(one, [{ index: 0, qt: 1 }], 'it').mirror, null);
    assert.deepEqual(creditLinesOf(one, [{ index: 0, qt: 1 }], 'it').adjustment, { type: 'surcharge', percentage: 2 });
    // An invoice without one of the totals, or with a type that is not one, gets the engine's amounts.
    assert.equal(creditLinesOf(invoice([line(1)], { ...totals, total: undefined }), undefined, 'it').mirror, null);
    assert.equal(creditLinesOf(invoice([line(1)], { ...totals, adjustmentType: 'x' }), undefined, 'it').mirror!.totals.adjustmentType, null);
  });

  it('takes a discount saved as an amount: copied in whole, in proportion in part, refused when it has no type or no taxable amount to share', () => {
    const amount = { ...totals, adjustmentType: 'discount', discountPercentage: 0, discountValue: 5 };
    const one = invoice([line(2)], amount);
    assert.deepEqual(creditLinesOf(one, undefined, 'it').problems, []);
    assert.deepEqual(creditLinesOf(one, [{ index: 0, qt: 1 }], 'it').adjustment, { type: 'discount', percentage: 0, amount: { value: 5, of: 25 } });
    for (const odd of [{ adjustmentType: null }, { totalTaxableWithoutDiscount: undefined }, { totalTaxableWithoutDiscount: 0 }, { discountPercentage: 150 }]) {
      assert.deepEqual(creditLinesOf(invoice([line(2)], { ...amount, ...odd }), [{ index: 0, qt: 1 }], 'it').problems, [{ field: 'fromDocumentId', issue: 'adjustment' }], JSON.stringify(odd));
    }
    // In whole it copies whatever the invoice says, if it has the totals; without them it refuses.
    assert.deepEqual(creditLinesOf(invoice([line(2)], { ...amount, adjustmentType: null }), undefined, 'it').problems, []);
    assert.deepEqual(creditLinesOf(invoice([line(2)], { ...amount, adjustmentType: null, total: undefined }), undefined, 'it').problems, [{ field: 'fromDocumentId', issue: 'adjustment' }]);
    // With the type and the taxable amount but no totals the engine does it from the amount.
    assert.deepEqual(creditLinesOf(invoice([line(2)], { ...amount, total: undefined }), undefined, 'it').adjustment, { type: 'discount', percentage: 0, amount: { value: 5, of: 25 } });
  });

  it('takes a line sold with a negative quantity: in a total credit note, and in a partial one with its sign and at most its quantity', () => {
    const one = invoice([line(2), line(-3), line(0)]);
    assert.deepEqual(creditLinesOf(one, undefined, 'it').chosen, [{ index: 0, quantity: 2 }, { index: 1, quantity: -3 }]);
    assert.deepEqual(creditLinesOf(one, [{ index: 1, qt: -1.5 }], 'it').chosen, [{ index: 1, quantity: -1.5 }]);
    assert.deepEqual(creditLinesOf(one, [{ index: 1, qt: 1 }, { index: 1, qt: -4 }, { index: 0, qt: -1 }, { index: 2, qt: 1 }], 'it').problems, [
      { field: 'creditLines.0.qt', issue: 'exceedsInvoiced' },
      { field: 'creditLines.1.qt', issue: 'exceedsInvoiced' },
      { field: 'creditLines.2.qt', issue: 'exceedsInvoiced' },
      { field: 'creditLines.3.index', issue: 'incorrect' },
    ]);
    const overview = creditOverviewOf(one, [credit([[1, -1]]), credit([[1, -3]]), credit(null)]);
    assert.deepEqual(overview.lines, [{ index: 0, invoiced: 2, credited: 2, remaining: 0 }, { index: 1, invoiced: -3, credited: -7, remaining: 0 }]);
    assert.deepEqual(creditOverviewOf(one, [credit([[1, -1]])]).lines[1], { index: 1, invoiced: -3, credited: -1, remaining: -2 });
  });
});

describe('what an invoice has credited', () => {
  it('adds up the lines of the credit notes made here and counts one of the legacy as total', () => {
    const one = invoice([line(2), line(0), line(3)]);
    const mine = credit([[0, 1]]);
    const more = credit([[0, 0.5], [2, 1]]);
    const legacy = credit(null, { number: 3, prefixSuffix: 'B', company: { invoicesPS: 'suffix' } });
    const overview = creditOverviewOf(one, [mine, more, legacy]);
    assert.deepEqual(overview.lines, [{ index: 0, invoiced: 2, credited: 3.5, remaining: 0 }, { index: 2, invoiced: 3, credited: 4, remaining: 0 }]);
    assert.deepEqual(overview.creditNotes.map((note) => [note.displayNumber, note.date, note.total]), [['1', '2026-06-20T10:00:00.000Z', 12.2], ['1', '2026-06-20T10:00:00.000Z', 12.2], ['3B', '2026-06-20T10:00:00.000Z', 12.2]]);
    const skipped = creditOverviewOf(one, [mine, more], mine['_id'] as ObjectId);
    assert.deepEqual([skipped.creditNotes.length, skipped.lines.map((row) => row.remaining)], [1, [1.5, 2]]);
  });

  it('ignores a line of a credit note that has no position or quantity', () => {
    const odd: Document = credit([[0, 1]]);
    (odd['floodCloud'] as Document)['credit'] = { lines: [{ index: 'x', quantity: 1 }, { index: 1 }, { index: 0, quantity: 1 }] };
    assert.deepEqual(creditOverviewOf(invoice([line(2)]), [odd]).lines, [{ index: 0, invoiced: 2, credited: 1, remaining: 1 }]);
  });

  it('shows the invoice to the server of a point of sale with its lines, and none when the lines cannot be copied', () => {
    const one = invoice([line(2, { price: { price: 10, discount: 5, taxData: T22 } })]);
    const view = creditInvoiceViewOf(one, [credit([[0, 1]])], 'it');
    assert.deepEqual([view.id, view.displayNumber, view.date, view.total], [(one['_id'] as ObjectId).toHexString(), '4A', '2026-06-15T22:30:00.000Z', 30]);
    assert.deepEqual(view.lines, [{ index: 0, invoiced: 2, credited: 1, remaining: 1, name: { it: 'Birra' }, net: 10, discount: 5, taxRate: 22 }]);
    assert.equal(view.creditNotes.length, 1);
    assert.deepEqual(creditInvoiceViewOf(invoice([line(1, { qt: 'x' })]), [], 'it').lines, []);
  });
});

describe('the text, the XML block and the identity of a credit note', () => {
  it('writes the note of the reference with the number and the day in the time zone of the point of sale', () => {
    assert.equal(creditNoteOf(invoice([]), 'Europe/Rome'), 'Riferimento fattura 4A del 16-06-2026');
    assert.equal(creditNoteOf(invoice([]), 'UTC'), 'Riferimento fattura 4A del 15-06-2026');
    assert.equal(creditNoteOf(invoice([], { number: undefined, date: undefined }), 'UTC'), 'Riferimento fattura');
    assert.equal(creditNoteOf(invoice([], { date: new Date('x') }), 'UTC'), 'Riferimento fattura 4A');
  });

  it('keeps the type of the discount on the whole and the split payment of the invoice, and nothing else', () => {
    assert.deepEqual(creditXmlOf(null, null), { xml: null, splitPayment: false });
    assert.deepEqual(creditXmlOf(invoice([]), 'discount').xml, { FatturaElettronicaBody: { DatiGenerali: { DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: 'SC' } } } } });
    assert.deepEqual(creditXmlOf(invoice([]), 'surcharge').xml, { FatturaElettronicaBody: { DatiGenerali: { DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: 'MG' } } } } });
    const split = invoice([], { XML: { FatturaElettronicaBody: { DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } } } } });
    assert.deepEqual(creditXmlOf(split, null), { xml: { FatturaElettronicaBody: { DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } } } }, splitPayment: true });
    assert.deepEqual(withSplitPayment({ FatturaElettronicaBody: { DatiGenerali: { x: 1 } } }), { FatturaElettronicaBody: { DatiGenerali: { x: 1 }, DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } } } });
  });

  it('is not a sale: the record of the queue has the sale of the invoice and never a split table', () => {
    const sale = new ObjectId();
    assert.deepEqual(creditSaleOf({ saleId: sale }), { _id: sale, fullMeal: null });
    assert.deepEqual(creditSaleOf({}), { _id: null, fullMeal: null });
  });

  it('gives the same idempotency id to the same request and a different one to another group, owner or key, and a fingerprint that ignores the order of the keys and the fields left out', () => {
    const group = new ObjectId();
    const id = (owner: string, key: string, in_ = group) => creditIdempotencyIdOf(in_, owner, key);
    assert.match(id('user:1', 'k'), /^[0-9a-f]{64}$/);
    assert.equal(id('user:1', 'k'), id('user:1', 'k'));
    assert.notEqual(id('user:1', 'k'), id('user:1', 'k', new ObjectId()));
    assert.notEqual(id('user:1', 'k'), id('user:2', 'k'));
    assert.notEqual(id('user:1', 'k'), id('user:1', 'j'));
    const one = { a: 1, b: new ObjectId(), date: new Date('2026-06-20T10:00:00Z') };
    assert.equal(creditFingerprintOf(one), creditFingerprintOf({ date: one.date, b: one.b, a: 1 }));
    assert.notEqual(creditFingerprintOf(one), creditFingerprintOf({ ...one, a: 2 }));
    assert.equal(creditFingerprintOf(one, ['date']), creditFingerprintOf({ ...one, date: new Date('2030-01-01T00:00:00Z') }, ['date']));
  });

  it('shows a credit note just made, with the state of its sending when it has one', () => {
    assert.deepEqual(createdCreditNoteOf(credit(null, { sendStatus: 'queued' })).sendStatus, 'queued');
    assert.equal(createdCreditNoteOf(credit(null)).sendStatus, null);
    assert.equal(creditNoteSummaryOf(credit(null)).displayNumber, '1');
  });
});
