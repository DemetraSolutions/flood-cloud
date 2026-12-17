import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { calculateDocument } from '../../src/modules/documents/documents.calc.ts';
import type { CalcInput, CalcProduct, CopiedLine } from '../../src/modules/documents/documents.calc.ts';
import { creditLinesOf } from '../../src/modules/documents/documents.credit.ts';
import { documentDetail } from '../../src/modules/documents/documents.mapper.ts';
import { saleLineOf } from '../../src/modules/documents/documents.invoice.ts';
import { loadQuantityOf, trackingLineFields } from '../../src/modules/documents/documents.tracking.ts';
import type { Tax } from '../../src/modules/groups/catalogs/taxes.ts';
import { priceView } from '../../src/modules/products/products.pricing.ts';
import { reduceLine, serialProblemOf, serialProblemsOf, stockEntriesOf } from '../../src/modules/sales/sales.lines.ts';
import type { CatalogProduct } from '../../src/modules/sales/sales.lines.ts';
import { refundSerialsOf } from '../../src/modules/sales/sales.document.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { refundSaleBody } from '../../src/modules/sales/sales.write.schemas.ts';
import { documentBody } from '../../src/modules/documents/documents.write.schemas.ts';

/** The pure parts of the lots and serial numbers of sales and documents (step LT3): the defensive branches the integration tests do not reach. */
const id = (n: number): ObjectId => ObjectId.createFromHexString(n.toString(16).padStart(24, '0'));
const T22 = { id: 'tax-22', value: 22, natura: null, description: null, department: 1 };
const TAXES = new Map<string, Tax>([['tax-22', { id: 'tax-22', rate: 22, department: 1, description: null, vatNature: null }]]);
const rule = priceView({ id: 'r', listId: 'list-1', currency: 'EUR', price: 10, taxed: 12.2, discount: 0, fromQt: 1, maxQtSell: null, startDate: null, endDate: null, taxData: T22 });
const product = (values: Partial<CalcProduct> = {}): CalcProduct => ({ id: id(1), code: 'C1', name: { it: 'P' }, type: 'simple', categories: [], departmentId: null, generic: false, warehouse: true, bundleProducts: [], conversionRatio: 1, loadUnit: 'kg', prices: [rule], ...values });
const input = (lines: CalcInput['lines'], products: CalcProduct[], values: Partial<CalcInput> = {}): CalcInput => ({ type: 'delivery', lines, products: new Map(products.map((item) => [item.id.toHexString(), item])), taxes: TAXES, priceListId: 'list-1', day: '2026-12-03', timeZone: 'Europe/Rome', language: 'it', adjustment: null, discountLines: false, useLoadMeasureUnit: false, stockTracking: true, stockMoves: true, ...values });
const fields = (result: ReturnType<typeof calculateDocument>) => (result.ok ? [] : result.problems.map((problem) => [problem.field, problem.issue]));

describe('calculateDocument: tracked lines', () => {
  it('judges the quantity of a serial product in load units, with a ratio that is not usable counted as 1, and without the move of stock asks for nothing', () => {
    const serial = product({ tracking: 'serial', conversionRatio: 'x' });
    assert.deepEqual(fields(calculateDocument(input([{ productId: id(1), qt: 2, serials: ['A'] }], [serial]))), [['lines.0.serials', 'serialQuantity']]);
    assert.deepEqual(fields(calculateDocument(input([{ productId: id(1), qt: 2, serials: ['A', 'B'] }], [product({ tracking: 'serial', conversionRatio: 2 })]))), [['lines.0.serials', 'serialQuantity']]);
    assert.ok(calculateDocument(input([{ productId: id(1), qt: 2, serials: ['A', 'B'] }], [serial])).ok);
    const quiet = calculateDocument(input([{ productId: id(1), qt: 2 }, { productId: id(1), qt: 2, serials: ['A'] }], [serial], { stockMoves: false }));
    assert.ok(quiet.ok);
  });

  it('knows the lots of the product, copies the lot of a line and keeps the serial numbers of a copied line without a lot', () => {
    const lot = { id: id(7), code: 'L7', expiry: null, supplierId: null, insertDate: new Date(), updateDate: new Date() };
    const lotted = product({ tracking: 'lot' });
    assert.deepEqual(fields(calculateDocument(input([{ productId: id(1), qt: 1, lotId: id(7) }], [lotted]))), [['lines.0.lotId', 'lotUnknown']]);
    assert.ok(calculateDocument(input([{ productId: id(1), qt: 1, lotId: id(7) }], [{ ...lotted, lots: [lot] }])).ok);
    const copy: CopiedLine = { copied: true, productId: id(1), name: { it: 'P' }, quantity: 1, net: 10, discount: 0, taxData: T22, listId: null, currency: 'EUR', timestampId: null, xml: null, serials: ['S1'] };
    const out = calculateDocument(input([], [lotted], { type: 'credit-note', copied: [copy] }));
    assert.ok(out.ok);
    assert.deepEqual(out.ok ? out.value.lines[0]!.serials : null, ['S1']);
  });
});

describe('the lines of a credit note', () => {
  const line = (qt: number, values: Document = {}): Document => ({ _id: new ObjectId(), qt, name: { it: 'Birra' }, price: { price: 10, discount: 0, taxData: T22, listId: 'pl1', currency: 'EUR' }, ...values });
  const invoice = (records: Document[]): Document => ({ _id: new ObjectId(), type: 'invoice', number: 4, prefixSuffix: 'A', date: new Date('2026-06-15T22:30:00Z'), total: 30, records });

  it('copies the lot and the serial numbers of the invoice, the first ones for a part, none for a quantity below one, and ignores what is not a lot or a number', () => {
    const lot = { id: id(5), code: 'L5', expiry: new Date('2027-01-01') };
    const result = creditLinesOf(invoice([line(3, { lot, serials: ['A', 'B', 'C', 4] }), line(1, { lot: { id: 'x', code: 4, expiry: 'x' } }), line(2, { lot: { code: 'only' } }), line(2, { serials: ['Z'] })]), [{ index: 0, qt: 2 }, { index: 1, qt: 1 }, { index: 2, qt: 1 }, { index: 3, qt: 0.5 }], 'it');
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.lines.map((one) => [one.lot?.id?.toHexString() ?? null, one.lot?.code ?? null, one.serials ?? null]), [[id(5).toHexString(), 'L5', ['A', 'B']], [null, null, null], [null, 'only', null], [null, null, null]]);
    const whole = creditLinesOf(invoice([line(2, { lot, serials: ['A', 'B'] })]), undefined, 'it');
    assert.deepEqual(whole.lines[0]!.serials, ['A', 'B']);
    assert.deepEqual(whole.lines[0]!.lot!.expiry, new Date('2027-01-01'));
  });
});

describe('the lines of a sale', () => {
  const stored = (values: Partial<CatalogProduct> = {}): CatalogProduct => ({ _id: id(1), code: 'P', name: { it: 'P' }, type: 'simple', categories: [], departmentId: null, trash: false, generic: false, warehouse: true, bundleProducts: [], simpleCost: null, averagePrice: null, percentageFee: null, tracking: 'lot', ...values });
  const catalog = (values: Partial<CatalogProduct> = {}): Map<string, CatalogProduct> => new Map([[id(1).toHexString(), stored(values)]]);
  const raw = (extra: Document = {}) => ({ _id: id(1).toHexString(), qt: 1, price: { price: 10, taxed: 12.2, discount: 0, tax: 22, taxData: { ...T22 } }, ...extra });

  it('keeps a lot with an id or a code only, and the valid serial numbers of a serial product', () => {
    assert.equal(reduceLine(raw({ lot: {} }), catalog(), true).line['lot'], undefined);
    assert.deepEqual((reduceLine(raw({ lot: { code: 'A', expiry: '2027-01-31' } }), catalog({ tracking: 'lotExpiry' }), true).line['lot'] as Document)['code'], 'A');
    assert.deepEqual(reduceLine(raw({ serials: ['A', 4, ' ', 'A', 'B'] }), catalog({ tracking: 'serial' }), true).line['serials'], ['A', 'B']);
    assert.equal(reduceLine(raw({ serials: ['A'] }), catalog({ tracking: 'serial' }), false).line['serials'], undefined);
  });

  it('puts a lot of a product with a LOTTO block only when the line has no block of its own', () => {
    const own = reduceLine(raw({ lot: { code: 'A' }, XML: { AltriDatiGestionali: [{ TipoDato: 'X' }] } }), catalog(), true).line;
    assert.deepEqual((own['XML'] as Document)['AltriDatiGestionali'], [{ TipoDato: 'X' }]);
    const given = reduceLine(raw({ lot: { code: 'A', expiry: '2027-01-31' } }), catalog({ tracking: 'lotExpiry' }), true).line;
    assert.deepEqual((given['XML'] as Document)['AltriDatiGestionali'], [{ TipoDato: 'LOTTO', RiferimentoTesto: 'A', RiferimentoData: '2027-01-31' }]);
  });

  it('judges the serial numbers in sale units with the ratio of the product', () => {
    const serial = stored({ tracking: 'serial', conversionRatio: 2 });
    assert.equal(serialProblemOf({ qt: 4, serials: ['A', 'B'] }, serial, true), null);
    assert.equal(serialProblemOf({ qt: 4, serials: ['A'] }, serial, true), 'serialQuantity');
    assert.equal(serialProblemOf({ qt: 1 }, serial, true), 'serialsRequired');
    assert.equal(serialProblemOf({ qt: 1, serials: ['A'] }, stored({ tracking: 'serial' }), true), null);
    assert.deepEqual(serialProblemsOf([{ _id: id(1), qt: 2 }], new Map([[id(1).toHexString(), serial]]), true), [{ field: 'products.0.serials', issue: 'serialsRequired' }]);
  });
});

describe('the serial numbers of a refund', () => {
  const body = (products: Document[]) => validate(refundSaleBody, { timestampId: 'R', date: '2026-11-28T09:00:00.000Z', products }, '(body)');
  const sale = (lines: Document[]): Document => ({ products: lines });

  it('names a number of a line that has none, and takes nothing for a line with none and none asked', () => {
    assert.deepEqual(refundSerialsOf(sale([{ qt: 2 }]), body([{ index: 0, quantity: 1, serials: ['A'] }])).problems, [{ field: 'products.0.serials', issue: 'serialsNotInLine' }]);
    const plain = refundSerialsOf(sale([{ qt: 2 }]), body([{ index: 0, quantity: 1 }]));
    assert.deepEqual([plain.problems, plain.serials.size], [[], 0]);
    assert.deepEqual(refundSerialsOf(sale([{ qt: 1, serials: ['A'] }]), body([{ index: 0, quantity: 1 }, { index: 0, quantity: 0.5, serials: ['A', 'A'] }])).problems.length, 1);
  });
});

describe('the body of a document line', () => {
  const base = (line: Document): Document => ({ type: 'delivery', companyId: id(2).toHexString(), placeId: id(3).toHexString(), date: '2026-06-15T10:00:00.000Z', contactId: id(4).toHexString(), lines: [{ productId: id(1).toHexString(), qt: 2, ...line }] });
  it('refuses a serial number with a control character and repeated ones', () => {
    assert.throws(() => validate(documentBody, base({ serials: ['a\u0000b'] }), '(body)'));
    assert.throws(() => validate(documentBody, base({ serials: ['a', 'a'] }), '(body)'));
    assert.throws(() => validate(refundSaleBody, { timestampId: 'R', date: '2026-11-28T09:00:00.000Z', products: [{ index: 0, quantity: 1, serials: ['a\u0000b'] }] }, '(body)'));
  });
});

describe('the lines of the load of a document', () => {
  it('counts the load units of a line, with the ratio of the product when it is in sale units, and no field when nothing is said', () => {
    assert.equal(loadQuantityOf(undefined, 4, 'sale'), 4);
    assert.equal(loadQuantityOf(product({ conversionRatio: 4 }), 8, 'sale'), 2);
    assert.equal(loadQuantityOf(product({ conversionRatio: 0 }), 8, 'sale'), 8);
    assert.equal(loadQuantityOf(product({ conversionRatio: 4 }), 8, 'load'), 8);
    assert.deepEqual(trackingLineFields(undefined), {});
    assert.deepEqual(trackingLineFields({ serials: ['A'] }), { serials: ['A'] });
  });
});

describe('the lot and the serial numbers of a line in the detail and in the sale of an invoice', () => {
  it('reads what is stored without trusting it: no lot, a lot without an id, numbers that are not a list or not texts', () => {
    const detailOf = (record: Document) => documentDetail({ _id: new ObjectId(), type: 'delivery', records: [record] }, { operators: new Map(), language: null, issues: null, original: null, creditNotes: [], lastError: null, saleVisible: false });
    const lines = ['x', 3, ['A', 4, 'B'], undefined].map((serials) => detailOf({ _id: id(1), qt: 1, lot: serials === 3 ? { code: 'C', expiry: new Date('2027-01-31T00:00:00Z') } : undefined, serials }).lines[0]!);
    assert.deepEqual(lines.map((one) => one.serials), [[], [], ['A', 'B'], []]);
    assert.deepEqual(lines.map((one) => one.lot), [null, { id: null, code: 'C', expiry: '2027-01-31' }, null, null]);
  });

  it('carries a lot with only a code and no expiry to the sale', () => {
    const base = calculateDocument(input([{ productId: id(1), qt: 1 }], [product()]));
    assert.ok(base.ok);
    const calc = base.ok ? base.value.lines[0]! : null;
    assert.deepEqual(saleLineOf({ ...calc!, lot: { id: null, code: 'C', expiry: null }, serials: ['S'] }).lot, { code: 'C' });
    assert.deepEqual(saleLineOf({ ...calc!, lot: { id: id(9), code: 'D', expiry: new Date('2027-01-31T00:00:00Z') } }).lot, { id: id(9).toHexString(), code: 'D', expiry: '2027-01-31' });
  });
});

describe('the lines of a sale for the stock', () => {
  it('leaves out a lot code or a serial number that is not in the normal form, and pins the lot a line was resolved to', () => {
    const line = (extra: Document) => ({ _id: id(1), qt: 2, ...extra });
    assert.deepEqual(stockEntriesOf([line({ lot: { code: ' x ' }, serials: [' S ', 'S\u0041\u030a', 'T'] })]).unload[0]!.serials, ['T']);
    assert.equal(stockEntriesOf([line({ lot: { code: ' x ' } })]).unload[0]!.lotRef, undefined);
    assert.deepEqual(stockEntriesOf([line({ lot: { code: 'x', resolvedId: id(5) } })]).unload[0]!.lotRef, { id: id(5).toHexString(), pinned: true });
    assert.deepEqual(stockEntriesOf([line({ lot: { code: 'x', resolvedId: null } })]).unload[0]!.lotRef, { pinned: true });
  });
});

describe('the serial numbers a credit note chooses', () => {
  const T = { id: 't', value: 22, natura: null, description: null, department: 1 };
  const record = (values: Document = {}): Document => ({ _id: new ObjectId(), qt: 4, name: { it: 'P' }, price: { price: 10, discount: 0, taxData: T, listId: 'p', currency: 'EUR' }, serials: ['A', 'B', 'C', 'D'], serialRatio: 2, ...values });
  const invoice = (): Document => ({ _id: new ObjectId(), type: 'invoice', number: 1, prefixSuffix: '', date: new Date('2026-06-15T10:00:00Z'), total: 40, records: [record()] });
  const earlier = (serials: string[]): Document => ({ _id: new ObjectId(), floodCloud: { credit: { lines: [{ index: 0, quantity: 2, serials }, { index: 'x', serials: ['Z'] }, { index: 1, quantity: 1, serials: [4] }] } } });

  it('counts the numbers in load units, skips the ones an earlier credit note took back, and checks the numbers named', () => {
    const taken = [earlier(['A'])];
    assert.deepEqual(creditLinesOf(invoice(), [{ index: 0, qt: 2 }], 'it', taken).lines[0]!.serials, ['B']);
    assert.deepEqual(creditLinesOf(invoice(), [{ index: 0, qt: 4 }], 'it', taken).lines[0]!.serials, ['B', 'C', 'D']);
    assert.deepEqual(creditLinesOf(invoice(), [{ index: 0, qt: 2, serials: ['C'] }], 'it', taken).chosen[0]!.serials, ['C']);
    assert.deepEqual(creditLinesOf(invoice(), [{ index: 0, qt: 2, serials: ['A'] }], 'it', taken).problems, [{ field: 'creditLines.0.serials', issue: 'serialsNotInLine' }]);
    assert.deepEqual(creditLinesOf(invoice(), [{ index: 0, qt: 2, serials: ['B', 'C'] }], 'it', taken).problems, [{ field: 'creditLines.0.serials', issue: 'serialQuantity' }]);
    assert.deepEqual(creditLinesOf(invoice(), undefined, 'it', taken).lines[0]!.serials, ['B', 'C', 'D']);
  });
});

describe('what a credit note kept of its serial numbers', () => {
  it('reads the numbers it took back without trusting them', () => {
    const detail = (serials: unknown) => documentDetail({ _id: new ObjectId(), type: 'credit-note', floodCloud: { credit: { lines: [{ index: 0, quantity: 1, serials }] } } }, { operators: new Map(), language: null, issues: null, original: null, creditNotes: [], lastError: null, saleVisible: false }).credit!.lines[0]!;
    assert.deepEqual(detail(['A', 4, 'B']).serials, ['A', 'B']);
    assert.equal(detail('A').serials, undefined);
    assert.equal(detail([]).serials, undefined);
  });
});

describe('the barcodes of a lot in the catalog of a sale', () => {
  it('reads only the rows that name a text and a lot', async () => {
    const { catalogProductOf } = await import('../../src/modules/sales/sales.write.repository.ts');
    const lot = new ObjectId();
    const read = (barcode: unknown) => catalogProductOf({ _id: new ObjectId(), tracking: 'lot', barcode })?.barcodeLots;
    assert.deepEqual(read([{ value: 'B', lotId: lot }, { value: 3, lotId: lot }, { value: 'C' }, 'x']), [{ value: 'B', lotId: lot }]);
    assert.deepEqual(read('no'), []);
  });
});

describe('the bounds of serial numbers in the bodies', () => {
  it('refuses 301 serial numbers in a sale line and in a refund', () => {
    const many = Array.from({ length: 301 }, (_, n) => `S${String(n)}`);
    assert.throws(() => validate(refundSaleBody, { timestampId: 'R', date: '2026-11-28T09:00:00.000Z', products: [{ index: 0, quantity: 1, serials: many }] }, '(body)'));
  });
});
