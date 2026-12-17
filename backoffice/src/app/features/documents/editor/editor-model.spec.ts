import { fakeDocument } from '../../../../testing/documents';
import { DocumentDetail, kindOfType } from '../documents.types';
import {
  BodyContext,
  buildBody,
  creditLinesOf,
  dayOfInstant,
  EditorModel,
  emptyModel,
  formPath,
  isDay,
  isLocalInstant,
  lineReady,
  loadQuantityOf,
  localInstant,
  quantityOfLoad,
  textIssue,
  modelFromDetail,
  newLine,
  newPayment,
  numberIssue,
  parseDecimal,
  previewReady,
} from './editor-model';
import { EDITOR_RULES, EditorRules, MAX_LINES } from './editor-rules';
import { GroupTaxRate } from './editor.types';

const rulesOf = (type: string): EditorRules => EDITOR_RULES[type as keyof typeof EDITOR_RULES] as EditorRules;
const ctxOf = (type: string, overrides: Partial<BodyContext> = {}): BodyContext => ({
  kind: kindOfType(type)!,
  rules: rulesOf(type),
  warehouse: false,
  source: null,
  creditFrom: null,
  gathers: false,
  original: null,
  ...overrides,
});
const ready = (overrides: Partial<EditorModel> = {}): EditorModel => ({
  ...emptyModel(rulesOf('invoice'), '2026-12-04', 1),
  companyId: 'c1',
  placeId: 'p1',
  contactId: 'k1',
  lines: [{ ...newLine(1), name: 'Caffe', taxId: 't1', price: '2' }],
  ...overrides,
});

describe('parseDecimal', () => {
  it('reads dot or comma as the decimal mark and trims', () => {
    expect(parseDecimal(' 12,5 ')).toBe(12.5);
    expect(parseDecimal('3')).toBe(3);
    expect(parseDecimal('0.25')).toBe(0.25);
  });

  it('refuses a sign, a thousands separator or text', () => {
    for (const text of ['-1', '1.000,5', 'abc', '', '1.', '.5']) {
      expect(parseDecimal(text), text).toBeNull();
    }
  });
});

describe('numberIssue', () => {
  const limits = { min: 0, max: 10, required: false };

  it('accepts an empty text unless it is required', () => {
    expect(numberIssue('  ', limits)).toBeUndefined();
    expect(numberIssue('', { ...limits, required: true })).toBe('required');
  });

  it('names the problem of a value', () => {
    expect(numberIssue('x', limits)).toBe('format');
    expect(numberIssue('11', limits)).toBe('maximum');
    expect(numberIssue('5', limits)).toBeUndefined();
    expect(numberIssue('0', limits)).toBeUndefined();
    expect(numberIssue('1', { ...limits, min: 2 })).toBe('minimum');
  });

  it('refuses the lower limit itself when it is exclusive', () => {
    expect(numberIssue('0', { ...limits, exclusiveMin: true })).toBe('minimum');
    expect(numberIssue('0.1', { ...limits, exclusiveMin: true })).toBeUndefined();
    expect(numberIssue('0', { ...limits, exclusiveMin: false })).toBeUndefined();
  });
});

describe('isDay', () => {
  it('accepts a calendar day only', () => {
    expect(isDay('2026-12-04')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('04/12/2026')).toBe(false);
    expect(isDay('')).toBe(false);
  });
});

describe('dayOfInstant', () => {
  it('gives the day the user sees, and nothing for a missing or invalid value', () => {
    expect(dayOfInstant(new Date(2026, 11, 4, 12).toISOString())).toBe('2026-12-04');
    expect(dayOfInstant(null)).toBe('');
    expect(dayOfInstant('not a date')).toBe('');
  });
});

describe('new items', () => {
  it('starts a line and a payment with their defaults', () => {
    expect(newLine(3)).toMatchObject({ key: 3, qt: '1', priceKind: 'net', productId: '' });
    expect(newPayment(4)).toMatchObject({ key: 4, method: 'MP05' });
  });

  it('starts a form with payment conditions only for the types that have payments', () => {
    expect(emptyModel(rulesOf('invoice'), '2026-12-04', 1)).toMatchObject({ paymentConditions: 'TP02', date: '2026-12-04', lines: [{ key: 1 }] });
    expect(emptyModel(rulesOf('delivery'), '2026-12-04', 1).paymentConditions).toBe('');
  });
});

describe('modelFromDetail', () => {
  const taxes: GroupTaxRate[] = [
    { id: 't22', rate: 22, vatNature: null, description: null },
    { id: 't0', rate: 0, vatNature: 'N2.2', description: null },
  ];
  let key = 0;
  const nextKey = () => ++key;
  const rich = (): DocumentDetail =>
    fakeDocument({
      number: 12,
      prefixSuffix: 'A',
      note: 'Hello',
      documentType: 'TD02',
      flags: { ...fakeDocument().flags, orderStatus: 3 },
      totals: { ...fakeDocument().totals, adjustmentType: 'discount', discountPercentage: 10 },
      lines: [
        { ...fakeDocument().lines[0], productId: 'p1', name: 'Caffe', discount: 5, quantity: 2, netPrice: 3 },
        { ...fakeDocument().lines[0], index: 1, productId: null, name: 'Libero', taxRate: 0, taxNature: 'N2.2' },
        { ...fakeDocument().lines[0], index: 2, productId: null, name: null, code: null, taxRate: 22, taxNature: null },
        { ...fakeDocument().lines[0], index: 3, productId: null, name: 'Sconosciuta', taxRate: 4, taxNature: null },
      ],
      xml: {
        ...fakeDocument().xml,
        paymentConditions: 'TP01',
        splitPayment: true,
        payments: [
          { beneficiary: null, method: 'MP01', dueDate: '2026-12-31T00:00:00.000Z', amount: 50, iban: 'IT00' },
          { beneficiary: null, method: null, dueDate: null, amount: null, iban: null },
        ],
        transport: { carrier: 'Corriere', means: 'Van', reason: 'Vendita', packages: 3, description: 'Colli', grossWeight: 10.5, netWeight: 9, startedAt: '2026-12-02T08:00:00.000Z', deliveredAt: null, deliveryTerms: 'DAP', body: { carrier: { companyName: 'Corriere', vatNumber: '123', countryCode: 'IT' }, means: 'Van', reason: 'Vendita', packages: 3, description: 'Colli', weightUnit: 'KG', grossWeight: 10.5, netWeight: 9, startDate: '2026-12-02', deliveryTerms: 'DAP', deliveryAddress: { street: 'Via Roma' }, pickupAt: '2026-12-02T07:00:00.000Z', deliveredAt: '2026-12-03T07:00:00.000Z' } },
        purchaseOrders: [{ reference: 'PO1', date: '2026-11-30T00:00:00.000Z', cup: 'CUP', cig: 'CIG' }],
      },
    });

  beforeEach(() => (key = 0));

  it('restores a document to change it, keeping what it holds', () => {
    const model = modelFromDetail(rich(), 'edit', '2026-12-04', taxes, rulesOf('invoice'), nextKey);
    expect(model).toMatchObject({
      companyId: '665f1c2e9b1d4a0012ab34c1',
      placeId: '665f1c2e9b1d4a0012ab34b3',
      contactId: '665f1c2e9b1d4a0012ab34f1',
      prefixSuffix: 'A',
      number: '12',
      documentType: 'TD02',
      orderStatus: '3',
      adjustment: 'discount',
      adjustmentValue: '10',
      paymentConditions: 'TP01',
      splitPayment: 'yes',
      notes: 'Hello',
      carrier: 'Corriere',
      means: 'Van',
      reason: 'Vendita',
      packages: '3',
      transportDescription: 'Colli',
      grossWeight: '10.5',
      netWeight: '9',
      startDate: '2026-12-02',
      deliveryTerms: 'DAP',
      poReference: 'PO1',
      poDate: '2026-11-30',
      poCup: 'CUP',
      poCig: 'CIG',
    });
    expect(model.date).toBe(dayOfInstant('2026-11-20T10:00:00.000Z'));
    expect(model.lines.map((line) => line.key)).toEqual([1, 2, 3, 4]);
    expect(model.lines[0]).toMatchObject({ productId: 'p1', label: 'Caffe', name: '', qt: '2', price: '3', priceKind: 'net', discount: '5', taxId: '' });
    expect(model.lines[1]).toMatchObject({ productId: '', name: 'Libero', discount: '', taxId: 't0' });
    expect(model.lines[2]).toMatchObject({ label: '', name: '', taxId: 't22' });
    expect(model.lines[3].taxId).toBe('');
    expect(model.payments).toEqual([
      { key: 5, method: 'MP01', dueDate: '2026-12-31', amount: '50', iban: 'IT00' },
      { key: 6, method: 'MP05', dueDate: '', amount: '', iban: '' },
    ]);
  });

  it('starts a converted document from today, with the numbering of the new type', () => {
    const model = modelFromDetail(rich(), 'convert', '2026-12-04', taxes, rulesOf('invoice'), nextKey);
    expect(model).toMatchObject({ date: '2026-12-04', prefixSuffix: '', number: '', documentType: 'TD01', notes: 'Hello' });
  });

  it('copes with a document that has nothing optional', () => {
    const bare = fakeDocument({
      company: { ...fakeDocument().company, id: null },
      placeId: null,
      counterpart: null,
      prefixSuffix: null,
      number: null,
      documentType: null,
      note: null,
      lines: [{ ...fakeDocument().lines[0], code: 'ABC', name: null, productId: 'p9' }],
    });
    const model = modelFromDetail(bare, 'edit', '2026-12-04', taxes, rulesOf('estimate'), nextKey);
    expect(model).toMatchObject({ companyId: '', placeId: '', contactId: '', prefixSuffix: '', number: '', documentType: 'TD01', orderStatus: '1', adjustment: '', adjustmentValue: '', splitPayment: '', notes: '', paymentConditions: 'TP02' });
    expect(model.lines[0]).toMatchObject({ label: 'ABC', name: '' });
    expect(model).toMatchObject({ carrier: '', packages: '', grossWeight: '', netWeight: '', startDate: '', poReference: '', poDate: '' });
  });

  it('restores a transport and a purchase order whose fields are empty', () => {
    const detail = fakeDocument({
      xml: {
        ...fakeDocument().xml,
        paymentConditions: null,
        transport: { carrier: null, means: null, reason: null, packages: null, description: null, grossWeight: null, netWeight: null, startedAt: null, deliveredAt: null, deliveryTerms: null, body: null },
        purchaseOrders: [{ reference: null, date: null, cup: null, cig: null }],
      },
    });
    const model = modelFromDetail(detail, 'edit', '2026-12-04', taxes, rulesOf('delivery'), nextKey);
    expect(model).toMatchObject({ carrier: '', packages: '', grossWeight: '', netWeight: '', startDate: '', poReference: '', poDate: '', poCup: '', poCig: '', paymentConditions: '' });
  });

  it('does not adjust a document whose adjustment has no percentage', () => {
    const detail = fakeDocument({ totals: { ...fakeDocument().totals, adjustmentType: 'surcharge', discountPercentage: 0 } });
    expect(modelFromDetail(detail, 'edit', '2026-12-04', taxes, rulesOf('invoice'), nextKey).adjustment).toBe('');
    const surcharge = fakeDocument({ totals: { ...fakeDocument().totals, adjustmentType: 'surcharge', discountPercentage: 3 } });
    expect(modelFromDetail(surcharge, 'edit', '2026-12-04', taxes, rulesOf('invoice'), nextKey).adjustment).toBe('surcharge');
  });
});

describe('lineReady', () => {
  it('needs a quantity above zero and a valid price and discount', () => {
    const base = { ...newLine(1), name: 'x', taxId: 't' };
    expect(lineReady({ ...base, price: '1' })).toBe(true);
    expect(lineReady({ ...base, price: '1', qt: '0' })).toBe(false);
    expect(lineReady({ ...base, price: '' })).toBe(false);
    expect(lineReady({ ...base, price: 'x' })).toBe(false);
    expect(lineReady({ ...base, price: '1', discount: '101' })).toBe(false);
    expect(lineReady({ ...base, price: '1', discount: '10' })).toBe(true);
  });

  it('needs a description and a tax rate for a free line, and neither for a product', () => {
    expect(lineReady({ ...newLine(1), price: '1', taxId: 't' })).toBe(false);
    expect(lineReady({ ...newLine(1), price: '1', name: '  ', taxId: 't' })).toBe(false);
    expect(lineReady({ ...newLine(1), price: '1', name: 'x' })).toBe(false);
    expect(lineReady({ ...newLine(1), productId: 'p1' })).toBe(true);
  });
});

describe('creditLinesOf', () => {
  it('lists the selected rows with their quantity', () => {
    const model = { ...ready(), credit: [{ index: 0, selected: true, qt: '2', serials: [] }, { index: 1, selected: false, qt: '1', serials: [] }, { index: 2, selected: true, qt: 'x', serials: [] }] };
    expect(creditLinesOf(model)).toEqual([{ index: 0, qt: 2 }, { index: 2, qt: 0 }]);
  });
});

describe('previewReady', () => {
  const ctx = ctxOf('invoice');

  it('needs the company, the store and a day', () => {
    expect(previewReady(ready(), ctx)).toBe(true);
    expect(previewReady(ready({ companyId: '' }), ctx)).toBe(false);
    expect(previewReady(ready({ placeId: '' }), ctx)).toBe(false);
    expect(previewReady(ready({ date: '' }), ctx)).toBe(false);
  });

  it('needs the customer where the type requires it, and complete lines', () => {
    expect(previewReady(ready({ contactId: '' }), ctx)).toBe(false);
    expect(previewReady(ready({ contactId: '' }), ctxOf('estimate', { rules: rulesOf('estimate') }))).toBe(true);
    expect(previewReady(ready({ lines: [] }), ctx)).toBe(false);
    expect(previewReady(ready({ lines: [newLine(1)] }), ctx)).toBe(false);
    expect(previewReady(ready({ lines: Array.from({ length: MAX_LINES + 1 }, (_, i) => ({ ...newLine(i), productId: 'p' })) }), ctx)).toBe(false);
    expect(previewReady(ready({ lines: [newLine(1)] }), { ...ctx, gathers: true })).toBe(true);
  });

  it('asks for a credit note of an invoice as a whole, or for rows chosen with a quantity', () => {
    const credit = ctxOf('credit-note', { creditFrom: 'i1' });
    expect(previewReady(ready({ contactId: '', lines: [] }), credit)).toBe(true);
    expect(previewReady(ready({ creditMode: 'partial', credit: [] }), credit)).toBe(false);
    expect(previewReady(ready({ creditMode: 'partial', credit: [{ index: 0, selected: false, qt: '1', serials: [] }] }), credit)).toBe(false);
    expect(previewReady(ready({ creditMode: 'partial', credit: [{ index: 0, selected: true, qt: '', serials: [] }] }), credit)).toBe(false);
    expect(previewReady(ready({ creditMode: 'partial', credit: [{ index: 0, selected: true, qt: '1', serials: [] }, { index: 1, selected: false, qt: '', serials: [] }] }), credit)).toBe(true);
  });
});

describe('buildBody', () => {
  it('writes the required fields of an invoice at noon of the day, with the lines as typed', () => {
    const body = buildBody(ready({ lines: [{ ...newLine(1), name: ' Caffe ', taxId: 't1', price: '2,5', discount: '10' }, { ...newLine(2), productId: 'p1', qt: '3', priceKind: 'gross' }] }), ctxOf('invoice'), false);
    expect(body).toEqual({
      type: 'invoice',
      companyId: 'c1',
      placeId: 'p1',
      date: '2026-12-04T12:00:00.000Z',
      contactId: 'k1',
      lines: [
        { name: 'Caffe', taxId: 't1', qt: 1, net: 2.5, discount: 10 },
        { productId: 'p1', qt: 3 },
      ],
      documentType: 'TD01',
    });
  });

  it('leaves out the customer a type that does not require it when none is chosen', () => {
    expect(buildBody(ready({ contactId: '' }), ctxOf('estimate', { rules: rulesOf('estimate') }), false)['contactId']).toBeUndefined();
  });

  it('writes the sectional, the notes and the split payment when they are set', () => {
    const body = buildBody(ready({ prefixSuffix: 'A', notes: ' hi ', splitPayment: 'no' }), ctxOf('invoice'), false);
    expect(body).toMatchObject({ prefixSuffix: 'A', notes: 'hi', splitPayment: false });
    expect(buildBody(ready({ splitPayment: 'yes' }), ctxOf('invoice'), false)['splitPayment']).toBe(true);
    expect(buildBody(ready({ splitPayment: 'yes' }), ctxOf('estimate', { rules: rulesOf('estimate') }), false)['splitPayment']).toBeUndefined();
  });

  it('writes the adjustment of the whole document only when it has a positive value', () => {
    const discount = buildBody(ready({ adjustment: 'discount', adjustmentValue: '10' }), ctxOf('invoice'), false);
    expect(discount['discountPercentage']).toBe(10);
    expect(buildBody(ready({ adjustment: 'surcharge', adjustmentValue: '5' }), ctxOf('invoice'), false)['surchargePercentage']).toBe(5);
    for (const [adjustment, adjustmentValue] of [['', '10'], ['discount', ''], ['discount', '0']] as const) {
      const body = buildBody(ready({ adjustment, adjustmentValue }), ctxOf('invoice'), false);
      expect(body['discountPercentage']).toBeUndefined();
      expect(body['surchargePercentage']).toBeUndefined();
    }
    const noAdjustment = { ...rulesOf('invoice'), adjustment: false };
    expect(buildBody(ready({ adjustment: 'discount', adjustmentValue: '10' }), ctxOf('invoice', { rules: noAdjustment }), false)['discountPercentage']).toBeUndefined();
  });

  it('writes the payments with the fields that are valid', () => {
    const payments = [
      { key: 1, method: 'MP01', dueDate: '2026-12-31', amount: '10,5', iban: ' IT00 ' },
      { key: 2, method: 'MP05', dueDate: 'bad', amount: 'x', iban: ' ' },
    ];
    expect(buildBody(ready({ payments }), ctxOf('invoice'), false)['payments']).toEqual({
      conditions: 'TP02',
      details: [{ method: 'MP01', dueDate: '2026-12-31', amount: 10.5, iban: 'IT00' }, { method: 'MP05' }],
    });
    expect(buildBody(ready(), ctxOf('invoice'), false)['payments']).toBeUndefined();
    expect(buildBody(ready({ payments }), ctxOf('delivery', { rules: rulesOf('delivery') }), false)['payments']).toBeUndefined();
  });

  it('writes the transport block only with what is filled in, and only for the types that have it', () => {
    const transport = ready({ carrier: ' Corriere ', means: 'Van', reason: 'r', packages: '2', transportDescription: 'd', grossWeight: '1,5', netWeight: 'x', startDate: '2026-12-01', deliveryTerms: 't' });
    expect(buildBody(transport, ctxOf('invoice'), false)['transport']).toEqual({
      carrier: { companyName: 'Corriere' },
      means: 'Van',
      reason: 'r',
      packages: 2,
      description: 'd',
      grossWeight: 1.5,
      startDate: '2026-12-01',
      deliveryTerms: 't',
    });
    expect(buildBody(ready(), ctxOf('invoice'), false)['transport']).toBeUndefined();
    expect(buildBody(transport, ctxOf('estimate', { rules: rulesOf('estimate') }), false)['transport']).toBeUndefined();
  });

  it('writes the purchase order when it has a reference', () => {
    const order = ready({ poReference: ' PO ', poDate: '2026-11-30', poCup: ' C ', poCig: ' G ' });
    expect(buildBody(order, ctxOf('invoice'), false)['purchaseOrder']).toEqual({ reference: 'PO', date: '2026-11-30', cup: 'C', cig: 'G' });
    expect(buildBody(ready({ poReference: 'PO', poDate: 'bad' }), ctxOf('invoice'), false)['purchaseOrder']).toEqual({ reference: 'PO' });
    expect(buildBody(ready({ poReference: ' ' }), ctxOf('invoice'), false)['purchaseOrder']).toBeUndefined();
    expect(buildBody(order, ctxOf('delivery', { rules: rulesOf('delivery') }), false)['purchaseOrder']).toBeUndefined();
  });

  it('writes the state of a customer order and the unit of a supplier order', () => {
    expect(buildBody(ready({ orderStatus: '4' }), ctxOf('customer-order'), false)['orderStatus']).toBe(4);
    expect(buildBody(ready({ useLoadMeasureUnit: true }), ctxOf('order'), false)['useLoadMeasureUnit']).toBe(true);
    expect(buildBody(ready(), ctxOf('invoice'), false)['orderStatus']).toBeUndefined();
  });

  it('writes the warehouse only when the group has it', () => {
    const model = ready({ storageId: 's1', warehouseRuleId: 'r1', loadStock: false });
    expect(buildBody(model, ctxOf('invoice', { warehouse: true }), false)).toMatchObject({ storageId: 's1', warehouseRuleId: 'r1' });
    expect(buildBody(model, ctxOf('invoice', { warehouse: true }), false)['loadStock']).toBeUndefined();
    expect(buildBody(model, ctxOf('credit-note', { warehouse: true }), false)['loadStock']).toBe(false);
    expect(buildBody(model, ctxOf('invoice'), false)['storageId']).toBeUndefined();
    expect(buildBody(model, ctxOf('estimate', { warehouse: true, rules: rulesOf('estimate') }), false)['storageId']).toBeUndefined();
    const empty = buildBody(ready(), ctxOf('invoice', { warehouse: true }), false);
    expect(empty['storageId']).toBeUndefined();
    expect(empty['warehouseRuleId']).toBeUndefined();
  });

  describe('a document that is changed', () => {
    const original = { date: '2026-11-20T10:00:00.000Z', number: '12' };

    it('keeps the instant of the day it had and writes a number only when it differs', () => {
      const day = dayOfInstant(original.date);
      expect(buildBody(ready({ date: day }), ctxOf('invoice', { original }), true)['date']).toBe(original.date);
      expect(buildBody(ready({ date: '2026-12-04' }), ctxOf('invoice', { original }), true)['date']).toBe('2026-12-04T12:00:00.000Z');
      expect(buildBody(ready({ date: day, number: '13' }), ctxOf('invoice', { original }), true)['number']).toBe(13);
      expect(buildBody(ready({ number: ' 12 ' }), ctxOf('invoice', { original }), true)['number']).toBeUndefined();
      expect(buildBody(ready({ number: '' }), ctxOf('invoice', { original }), true)['number']).toBeUndefined();
      expect(buildBody(ready({ number: '13' }), ctxOf('invoice', { original }), false)['number']).toBeUndefined();
      expect(buildBody(ready({ number: '13' }), ctxOf('invoice'), true)['number']).toBeUndefined();
    });

    it('writes the day typed when the document had no date', () => {
      expect(buildBody(ready(), ctxOf('invoice', { original: { date: null, number: '' } }), true)['date']).toBe('2026-12-04T12:00:00.000Z');
    });
  });

  describe('what a document is made from', () => {
    it('names the estimate an invoice is made from', () => {
      const body = buildBody(ready(), ctxOf('invoice', { source: { field: 'fromDocumentId', ids: ['e1'] } }), false);
      expect(body['fromDocumentId']).toBe('e1');
    });

    it('names the delivery notes and leaves the lines and the type to the server', () => {
      const body = buildBody(ready({ documentType: 'TD02', adjustment: 'discount', adjustmentValue: '5' }), ctxOf('invoice', { source: { field: 'deliveryIds', ids: ['d1', 'd2'] }, gathers: true }), false);
      expect(body['deliveryIds']).toEqual(['d1', 'd2']);
      expect(body['documentType']).toBe('TD24');
      expect(body['lines']).toBeUndefined();
      expect(body['discountPercentage']).toBeUndefined();
    });

    it('keeps the lines of the server for an invoice of delivery notes that is changed', () => {
      expect(buildBody(ready({ documentType: 'TD24' }), ctxOf('invoice', { gathers: true }), false)['lines']).toBeUndefined();
    });

    it('asks a credit note of an invoice as a whole, or by lines', () => {
      const total = buildBody(ready(), ctxOf('credit-note', { creditFrom: 'i1' }), false);
      expect(total).toEqual({ type: 'credit-note', companyId: 'c1', placeId: 'p1', date: '2026-12-04T12:00:00.000Z', fromDocumentId: 'i1' });
      const partial = buildBody(ready({ creditMode: 'partial', credit: [{ index: 1, selected: true, qt: '2', serials: [] }] }), ctxOf('credit-note', { creditFrom: 'i1', warehouse: true }), false);
      expect(partial).toMatchObject({ creditLines: [{ index: 1, qt: 2 }], loadStock: true });
    });
  });
});

describe('formPath', () => {
  it('maps a line field onto the control of the line', () => {
    expect(formPath('lines.1.qt', [])).toBe('lines.1.qt');
    expect(formPath('lines.1.net', [])).toBe('lines.1.price');
    expect(formPath('lines.1.gross', [])).toBe('lines.1.price');
    expect(formPath('lines.1.price', [])).toBe('lines.1.price');
    expect(formPath('lines.1.discount', [])).toBe('lines.1.discount');
    expect(formPath('lines.1.taxId', [])).toBe('lines.1.taxId');
    expect(formPath('lines.1.name', [])).toBe('lines.1.name');
    expect(formPath('lines.1.productId', [])).toBe('lines.1.label');
    expect(formPath('lines.1.other', [])).toBe('lines.1');
    expect(formPath('lines.1', [])).toBe('lines.1');
  });

  it('maps a payment detail onto the payment', () => {
    expect(formPath('payments.details.2.iban', [])).toBe('payments.2.iban');
    expect(formPath('payments.details.2', [])).toBe('payments.2');
    expect(formPath('payments.conditions', [])).toBeNull();
    expect(formPath('payments', [])).toBeNull();
  });

  it('maps a line of a credit note onto the row that was chosen', () => {
    expect(formPath('creditLines.1.qt', [0, 3])).toBe('credit.3.qt');
    expect(formPath('creditLines.5.qt', [0, 3])).toBeNull();
  });

  it('maps the fields of the header one to one, the percentages onto the adjustment', () => {
    expect(formPath('companyId', [])).toBe('companyId');
    expect(formPath('number', [])).toBe('number');
    expect(formPath('discountPercentage', [])).toBe('adjustmentValue');
    expect(formPath('surchargePercentage', [])).toBe('adjustmentValue');
  });

  it('maps the fields of the blocks', () => {
    expect(formPath('transport.carrier.companyName', [])).toBe('carrier');
    expect(formPath('transport.description', [])).toBe('transportDescription');
    expect(formPath('purchaseOrder.cig', [])).toBe('poCig');
    expect(formPath('transport.unknown', [])).toBeNull();
    expect(formPath('xml.header', [])).toBeNull();
  });
});

describe('textIssue', () => {
  it('accepts an empty text and a right one, and says what is wrong with the other', () => {
    expect(textIssue(' ', { max: 3, min: 2 })).toBeUndefined();
    expect(textIssue('ab', { max: 3, min: 2, pattern: /^[a-z]+$/ })).toBeUndefined();
    expect(textIssue('a', { max: 3, min: 2 })).toBe('minLength');
    expect(textIssue('abcd', { max: 3 })).toBe('maxLength');
    expect(textIssue('a1', { max: 3, pattern: /^[a-z]+$/ })).toBe('pattern');
    expect(textIssue('abc', { max: 3 })).toBeUndefined();
  });
});

describe('instants of the transport', () => {
  it('knows a local date and time', () => {
    expect(isLocalInstant('2026-12-02T08:30')).toBe(true);
    for (const text of ['', '2026-12-02', '2026-02-30T08:30', '2026-12-02T24:00', '2026-12-02T08:30:00']) {
      expect(isLocalInstant(text), text).toBe(false);
    }
  });

  it('shows an instant in the time zone of the user, empty for an invalid one', () => {
    const text = localInstant('2026-12-02T07:05:00.000Z');
    expect(isLocalInstant(text)).toBe(true);
    expect(new Date(text).toISOString()).toBe('2026-12-02T07:05:00.000Z');
    expect(localInstant('')).toBe('');
    expect(localInstant('nope')).toBe('');
  });
});

describe('the quantity of load', () => {
  it('goes from quantity to load and back with six decimals', () => {
    expect(loadQuantityOf('10', 4)).toBe('2.5');
    expect(loadQuantityOf('1', 3)).toBe('0.333333');
    expect(loadQuantityOf('x', 3)).toBe('');
    expect(quantityOfLoad('2,5', 4)).toBe('10');
    expect(quantityOfLoad('0.333333', 3)).toBe('0.999999');
    expect(quantityOfLoad('', 3)).toBeNull();
  });
});

describe('the whole transport of the form', () => {
  const full = {
    carrier: ' Corriere ',
    carrierCountry: 'it',
    carrierVat: '0123',
    carrierTaxCode: 'abcdefghijk',
    carrierFirstName: 'Mario',
    carrierLastName: 'Rossi',
    carrierTitle: 'Sig.',
    carrierEori: 'IT12345678901',
    carrierLicense: 'AB1',
    weightUnit: 'KG',
    deliveryStreet: 'Via Roma',
    deliveryStreetNumber: '1',
    deliveryPostcode: '20100',
    deliveryCity: 'Milano',
    deliveryProvince: 'mi',
    deliveryCountry: 'it',
  };

  it('writes the carrier, the unit, the instants and the delivery address', () => {
    const body = buildBody(ready({ ...full, pickupAt: '2026-12-02T08:30', deliveredAt: '2026-12-03T09:00' }), ctxOf('invoice'), false)['transport'] as Record<string, unknown>;
    expect(body).toEqual({
      carrier: { countryCode: 'IT', vatNumber: '0123', taxCode: 'ABCDEFGHIJK', companyName: 'Corriere', firstName: 'Mario', lastName: 'Rossi', title: 'Sig.', eori: 'IT12345678901', licenseNumber: 'AB1' },
      weightUnit: 'KG',
      pickupAt: new Date('2026-12-02T08:30').toISOString(),
      deliveryAddress: { street: 'Via Roma', streetNumber: '1', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT' },
      deliveredAt: new Date('2026-12-03T09:00').toISOString(),
    });
  });

  it('sends back the stored instant when the user did not change it, and leaves out one that is not valid', () => {
    const stored = '2026-12-02T07:05:00.000Z';
    const same = buildBody(ready({ pickupAt: localInstant(stored), transportKept: { pickupAt: stored } }), ctxOf('invoice'), false)['transport'] as Record<string, unknown>;
    expect(same['pickupAt']).toBe(stored);
    const changed = buildBody(ready({ pickupAt: '2026-12-09T10:00', transportKept: { pickupAt: stored } }), ctxOf('invoice'), false)['transport'] as Record<string, unknown>;
    expect(changed['pickupAt']).toBe(new Date('2026-12-09T10:00').toISOString());
    expect(buildBody(ready({ pickupAt: 'bad' }), ctxOf('invoice'), false)['transport']).toBeUndefined();
  });

  it('is restored from a document and finds the fields of the server in the form', () => {
    const detail = fakeDocument({
      xml: {
        ...fakeDocument().xml,
        transport: {
          carrier: 'C', means: null, reason: null, packages: null, description: null, grossWeight: null, netWeight: null, startedAt: null, deliveredAt: null, deliveryTerms: null,
          body: { carrier: { countryCode: 'IT', vatNumber: '1', taxCode: 'T', companyName: 'C', firstName: 'F', lastName: 'L', title: 'Sig', eori: 'E', licenseNumber: 'N' }, weightUnit: 'KG', pickupAt: '2026-12-02T07:05:00.000Z', deliveryAddress: { street: 'S', streetNumber: '2', postcode: '20100', city: 'M', province: 'MI', country: 'IT' }, deliveredAt: '2026-12-03T07:05:00.000Z' },
        },
      },
    });
    const model = modelFromDetail(detail, 'edit', '2026-12-04', [], rulesOf('invoice'), () => 1);
    expect(model).toMatchObject({ carrier: 'C', carrierCountry: 'IT', carrierVat: '1', carrierTaxCode: 'T', carrierFirstName: 'F', carrierLastName: 'L', carrierTitle: 'Sig', carrierEori: 'E', carrierLicense: 'N', weightUnit: 'KG', deliveryStreet: 'S', deliveryStreetNumber: '2', deliveryPostcode: '20100', deliveryCity: 'M', deliveryProvince: 'MI', deliveryCountry: 'IT' });
    expect(model.transportKept).toEqual({ pickupAt: '2026-12-02T07:05:00.000Z', deliveredAt: '2026-12-03T07:05:00.000Z' });
    const paths: Record<string, string> = {
      'transport.carrier.countryCode': 'carrierCountry', 'transport.carrier.vatNumber': 'carrierVat', 'transport.carrier.taxCode': 'carrierTaxCode', 'transport.carrier.firstName': 'carrierFirstName', 'transport.carrier.lastName': 'carrierLastName', 'transport.carrier.title': 'carrierTitle', 'transport.carrier.eori': 'carrierEori', 'transport.carrier.licenseNumber': 'carrierLicense', 'transport.weightUnit': 'weightUnit', 'transport.pickupAt': 'pickupAt', 'transport.deliveredAt': 'deliveredAt', 'transport.deliveryAddress.street': 'deliveryStreet', 'transport.deliveryAddress.streetNumber': 'deliveryStreetNumber', 'transport.deliveryAddress.postcode': 'deliveryPostcode', 'transport.deliveryAddress.city': 'deliveryCity', 'transport.deliveryAddress.province': 'deliveryProvince', 'transport.deliveryAddress.country': 'deliveryCountry',
    };
    for (const [field, path] of Object.entries(paths)) {
      expect(formPath(field, []), field).toBe(path);
    }
  });
});

describe('lots and serial numbers in the form', () => {
  const lines = (...changes: object[]) => changes.map((change, at) => ({ ...newLine(at + 1), productId: `p${at + 1}`, ...change }));
  const tracking = (...entries: [string, 'lot' | 'lotExpiry' | 'serial' | 'none'][]) => new Map(entries);
  const sent = (model: EditorModel, kinds: BodyContext['tracking']) => (buildBody(model, ctxOf('delivery', { tracking: kinds }), false)['lines'] as Record<string, unknown>[]);

  it('sends the lot of a product tracked by lot and the serial numbers of a product tracked by serial number', () => {
    const model = ready({ lines: lines({ lotId: 'l1' }, { serials: [' A ', '', 'B '] }) });
    expect(sent(model, tracking(['p1', 'lotExpiry'], ['p2', 'serial']))).toEqual([
      expect.objectContaining({ productId: 'p1', lotId: 'l1' }),
      expect.objectContaining({ productId: 'p2', serials: ['A', 'B'] }),
    ]);
    const first = sent(model, tracking(['p1', 'lotExpiry'], ['p2', 'serial']))[0];
    expect(first).not.toHaveProperty('serials');
  });

  it('sends what the line holds while the tracking of its product is not known, and nothing for an untracked one', () => {
    const model = ready({ lines: lines({ lotId: 'l1', serials: ['A'] }) });
    expect(sent(model, tracking())[0]).toMatchObject({ lotId: 'l1', serials: ['A'] });
    expect(sent(model, tracking(['p1', 'none']))[0]).not.toHaveProperty('lotId');
    expect(sent(model, tracking(['p1', 'none']))[0]).not.toHaveProperty('serials');
    expect(sent(model, tracking(['p1', 'serial']))[0]).not.toHaveProperty('lotId');
    expect(sent(model, tracking(['p1', 'lot']))[0]).not.toHaveProperty('serials');
  });

  it('sends none of them when the group does not track the stock, or for a free line', () => {
    const model = ready({ lines: [...lines({ lotId: 'l1', serials: ['A'] }), { ...newLine(9), name: 'x', taxId: 't', lotId: 'l1', serials: ['A'] }] });
    for (const line of sent(model, null)) {
      expect(line).not.toHaveProperty('lotId');
      expect(line).not.toHaveProperty('serials');
    }
    expect(sent(model, undefined)[0]).not.toHaveProperty('lotId');
    const free = sent(model, tracking())[1];
    expect(free).not.toHaveProperty('lotId');
    expect(free).not.toHaveProperty('serials');
  });

  it('keeps the lot and the serial numbers of the document being changed, and starts a converted one without them', () => {
    const detail = fakeDocument({ lines: [{ ...fakeDocument().lines[0], productId: 'p1', lot: { id: 'l1', code: 'A', expiry: null }, serials: ['S1', 'S2'] }] });
    const taxes: GroupTaxRate[] = [];
    const edit = modelFromDetail(detail, 'edit', '2026-12-04', taxes, rulesOf('invoice'), () => 1);
    expect(edit.lines[0]).toMatchObject({ lotId: 'l1', serials: ['S1', 'S2'] });
    const convert = modelFromDetail(detail, 'convert', '2026-12-04', taxes, rulesOf('invoice'), () => 1);
    expect(convert.lines[0]).toMatchObject({ lotId: '', serials: [] });
    const lost = modelFromDetail({ ...detail, lines: [{ ...detail.lines[0], lot: { id: null, code: 'X', expiry: null } }] }, 'edit', '2026-12-04', taxes, rulesOf('invoice'), () => 1);
    expect(lost.lines[0].lotId).toBe('');
  });

  it('is not ready while the serial numbers of a line are repeated', () => {
    expect(lineReady({ ...newLine(1), productId: 'p1', serials: ['A', 'B'] })).toBe(true);
    expect(lineReady({ ...newLine(1), productId: 'p1', serials: ['A', 'A'] })).toBe(false);
  });

  it('names the serial numbers a credit note takes back, and finds their field', () => {
    const model = { ...ready(), credit: [{ index: 0, selected: true, qt: '2', serials: ['A', 'B'] }, { index: 1, selected: true, qt: '1', serials: [] }] };
    expect(creditLinesOf(model)).toEqual([{ index: 0, qt: 2, serials: ['A', 'B'] }, { index: 1, qt: 1 }]);
    expect(formPath('creditLines.1.serials', [0, 1])).toBe('credit.1.serials');
    expect(formPath('creditLines.0.qt', [0, 1])).toBe('credit.0.qt');
    const ctx = ctxOf('credit-note', { creditFrom: 'i1' });
    expect(previewReady({ ...model, creditMode: 'partial' }, ctx)).toBe(true);
    expect(previewReady({ ...model, creditMode: 'partial', credit: [{ index: 0, selected: true, qt: '2', serials: ['A', 'A'] }] }, ctx)).toBe(false);
  });

  it('finds the field of the lot and the serial numbers of a line', () => {
    expect(formPath('lines.2.lotId', [])).toBe('lines.2.lotId');
    expect(formPath('lines.2.lots', [])).toBe('lines.2.lotId');
    expect(formPath('lines.2.serials', [])).toBe('lines.2.serials');
  });
});
