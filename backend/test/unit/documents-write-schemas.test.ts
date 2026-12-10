import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { BLOCK_TYPES, PAYMENT_CONDITIONS, PAYMENT_METHODS, documentBody, updateDocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';

const ID = new ObjectId().toHexString();
const base = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'estimate', companyId: ID, placeId: ID, date: '2026-06-15', lines: [{ productId: ID, qt: 1 }], ...extra });

/** The problems the body is refused with, `[]` when it is valid. */
function problems(value: unknown): Array<[string, string]> {
  try {
    validate(documentBody, value, '(body)');
    return [];
  } catch (error) {
    assert.ok(error instanceof AppError);
    return (error.details as Array<{ field: string; issue: string }>).map(({ field, issue }) => [field, issue]);
  }
}

describe('the body of a document written by hand', () => {
  it('accepts a minimal body of each type and converts the ids and the date', () => {
    for (const type of ['delivery', 'estimate', 'proforma', 'customer-order', 'order']) {
      assert.deepEqual(problems(base({ type, contactId: ID })), [], type);
    }
    const parsed = validate(documentBody, base({ date: '2026-06-15T10:00:00Z' }), '(body)');
    assert.ok(parsed.companyId instanceof ObjectId);
    assert.ok(parsed.date instanceof Date);
  });

  it('refuses the blocks of another type, listing every one', () => {
    assert.deepEqual(problems(base({ type: 'order', transport: {}, payments: { conditions: 'TP01' } })), [['transport', 'notAllowed'], ['payments', 'notAllowed']]);
    for (const [block, types] of Object.entries(BLOCK_TYPES)) {
      const value: Record<string, unknown> = { transport: {}, payments: { conditions: 'TP01' }, purchaseOrder: { reference: 'R' }, orderStatus: 1, useLoadMeasureUnit: true, storageId: ID, warehouseRuleId: 'w1', documentType: 'TD01', splitPayment: true, fromDocumentId: ID, deliveryIds: [ID], saleIds: [ID], creditLines: [{ index: 0, qt: 1 }], loadStock: true };
      for (const type of ['delivery', 'estimate', 'proforma', 'customer-order', 'order', 'invoice']) {
        const refused = problems(base({ type, contactId: ID, [block]: value[block] })).some(([field, issue]) => field === block && issue === 'notAllowed');
        assert.equal(refused, !(types as readonly string[]).includes(type), `${block} on ${type}`);
      }
    }
  });

  it('requires a contact for a delivery note and refuses a discount together with a surcharge', () => {
    assert.deepEqual(problems(base({ type: 'delivery' })), [['contactId', 'required']]);
    assert.deepEqual(problems(base({ type: 'invoice' })), [['contactId', 'required']]);
    assert.deepEqual(problems(base({ discountPercentage: 1, surchargePercentage: 1 })), [['surchargePercentage', 'notAllowed']]);
    assert.deepEqual(problems(base({ discountPercentage: 0, surchargePercentage: 5 })), []);
    assert.deepEqual(problems(base({ discountPercentage: 100.5 })).map(([field]) => field), ['discountPercentage']);
    assert.deepEqual(problems(base({ discountPercentage: 1.005 })).map(([field]) => field), ['discountPercentage']);
  });

  it('checks the lines: product or free, one price at most, the quantity and the discount', () => {
    assert.deepEqual(problems(base({ lines: [{ name: 'Free', net: 1, taxId: 't1', qt: 1 }] })), []);
    assert.deepEqual(problems(base({ lines: [{ qt: 1 }] })), [['lines.0.name', 'required'], ['lines.0.net', 'required'], ['lines.0.taxId', 'required']]);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 1, taxId: 't1' }] })), [['lines.0.taxId', 'notAllowed']]);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 1, net: 1, gross: 1 }] })), [['lines.0.gross', 'notAllowed']]);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 0 }] })).map(([field]) => field), ['lines.0.qt']);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 1.0000001 }] })).map(([field]) => field), ['lines.0.qt']);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 1, discount: 101 }] })).map(([field]) => field), ['lines.0.discount']);
    assert.deepEqual(problems(base({ lines: [{ productId: ID, qt: 1, gross: 0.123456789 }] })).map(([field]) => field), ['lines.0.gross']);
    assert.deepEqual(problems(base({ lines: [{ name: 'Free\u0000', net: 1, taxId: 't1', qt: 1 }] })).map(([field]) => field), ['lines.0.name']);
    assert.deepEqual(problems(base({ lines: [] })).map(([field]) => field), ['lines']);
    assert.deepEqual(problems(base({ lines: Array.from({ length: 501 }, () => ({ productId: ID, qt: 1 })) })).map(([field]) => field), ['lines']);
  });

  it('checks the date, the sectional, the notes and the unknown fields', () => {
    assert.deepEqual(problems(base({ date: '1999-12-31' })).map(([field]) => field), ['date']);
    assert.deepEqual(problems(base({ date: '2101-01-01' })).map(([field]) => field), ['date']);
    assert.deepEqual(problems(base({ prefixSuffix: '' })).map(([field]) => field), ['prefixSuffix']);
    assert.deepEqual(problems(base({ notes: 'a'.repeat(201) })).map(([field]) => field), ['notes']);
    assert.deepEqual(problems(base({ notes: 'line\nbreak', customerType: 'company' })), []);
    assert.deepEqual(problems(base({ notes: 'bad\u0007' })).map(([field]) => field), ['notes']);
    assert.deepEqual(problems(base({ totals: {} })), [['totals', 'unknown']]);
    assert.deepEqual(problems(base({ customerType: 'other' })).map(([field]) => field), ['customerType']);
  });

  it('checks the blocks of the type: transport, payments, purchase order', () => {
    const transport = (value: Record<string, unknown>) => problems(base({ type: 'delivery', contactId: ID, transport: value }));
    assert.deepEqual(transport({ means: 'Van', packages: 3, grossWeight: 12.5, weightUnit: 'KG', pickupAt: '2026-06-15T10:00:00', startDate: '2026-06-16', deliveredAt: '2026-06-16T08:00:00+02:00', deliveryTerms: 'EXW', deliveryAddress: { street: 'Via Roma', postcode: '00100', province: 'RM', country: 'IT' } }), []);
    assert.deepEqual(transport({ carrier: { countryCode: 'IT' } }), [['transport.carrier.vatNumber', 'required']]);
    assert.deepEqual(transport({ carrier: { vatNumber: '123' } }), [['transport.carrier.countryCode', 'required']]);
    assert.deepEqual(transport({ carrier: { countryCode: 'IT', vatNumber: '123', taxCode: 'RSSMRA80A01H501U', companyName: 'C', firstName: 'N', lastName: 'L', title: 'Sig', eori: 'IT1234567890123', licenseNumber: 'L1' } }), []);
    assert.deepEqual(transport({ packages: 0 }).map(([field]) => field), ['transport.packages']);
    assert.deepEqual(transport({ startDate: '2026-02-30' }).map(([field]) => field), ['transport.startDate']);
    assert.deepEqual(transport({ pickupAt: '2026-06-15' }).map(([field]) => field), ['transport.pickupAt']);
    assert.deepEqual(transport({ pickupAt: '2026-06-15T25:00:00' }).map(([field]) => field), ['transport.pickupAt']);
    assert.deepEqual(transport({ deliveryTerms: 'exw' }).map(([field]) => field), ['transport.deliveryTerms']);
    const payments = (value: unknown) => problems(base({ payments: value }));
    assert.deepEqual(payments({ conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-07-01', amount: 10.5, iban: 'it60 x054 2811 1010 0000 0123 456' }] }), []);
    assert.deepEqual(payments({ conditions: 'TP09' }).map(([field]) => field), ['payments.conditions']);
    assert.deepEqual(payments({ conditions: 'TP01', details: [{ method: 'MP99' }] }).map(([field]) => field), ['payments.details.0.method']);
    assert.deepEqual(payments({ conditions: 'TP01', details: [{ method: 'MP05', iban: 'not an iban at all' }] }).map(([field]) => field), ['payments.details.0.iban']);
    const order = (value: unknown) => problems(base({ type: 'proforma', purchaseOrder: value }));
    assert.deepEqual(order({ reference: 'ORD-1', date: '2026-06-01', cup: 'CUP1', cig: 'CIG1' }), []);
    assert.deepEqual(order({}).map(([field]) => field), ['purchaseOrder.reference']);
    assert.deepEqual(order({ reference: 'x'.repeat(21) }).map(([field]) => field), ['purchaseOrder.reference']);
  });
});

describe('the sources of an invoice', () => {
  const invoice = (extra: Record<string, unknown>) => base({ type: 'invoice', contactId: ID, ...extra });
  const without = (extra: Record<string, unknown>) => {
    const { lines: _lines, ...rest } = invoice(extra);
    return rest;
  };
  it('takes the estimate to convert with the lines of the request, and the delivery notes and sales with no lines', () => {
    assert.deepEqual(problems(invoice({ fromDocumentId: ID })), []);
    assert.deepEqual(problems(without({ deliveryIds: [ID, new ObjectId().toHexString()] })), []);
    assert.deepEqual(problems(without({ saleIds: [ID] })), []);
    const parsed = validate(documentBody, without({ saleIds: [ID] }), '(body)');
    assert.ok(parsed.saleIds?.[0] instanceof ObjectId && parsed.lines === undefined);
  });
  it('asks for the lines unless the server copies them, and refuses lines, a discount or a surcharge when it does', () => {
    assert.deepEqual(problems(without({})), [['lines', 'required']]);
    assert.deepEqual(problems(without({ fromDocumentId: ID })), [['lines', 'required']]);
    assert.deepEqual(problems(invoice({ deliveryIds: [ID] })), [['lines', 'notAllowed']]);
    assert.deepEqual(problems(invoice({ saleIds: [ID], discountPercentage: 5 })), [['lines', 'notAllowed'], ['discountPercentage', 'notAllowed']]);
    assert.deepEqual(problems(without({ deliveryIds: [ID], surchargePercentage: 5 })), [['surchargePercentage', 'notAllowed']]);
    assert.deepEqual(problems(without({ deliveryIds: [ID], discountPercentage: 0, surchargePercentage: 0 })), []);
  });
  it('allows one source at a time, from 1 to 100 ids, none of them twice, and only for an invoice', () => {
    assert.deepEqual(problems(invoice({ fromDocumentId: ID, deliveryIds: [ID] })), [['deliveryIds', 'notAllowed']]);
    assert.deepEqual(problems(without({ deliveryIds: [ID], saleIds: [ID] })), [['saleIds', 'notAllowed']]);
    assert.deepEqual(problems(without({ deliveryIds: [] })).map(([field]) => field), ['deliveryIds']);
    assert.deepEqual(problems(without({ saleIds: Array.from({ length: 101 }, () => ID) })).map(([field]) => field), ['saleIds']);
    assert.equal(problems(without({ saleIds: Array.from({ length: 100 }, () => new ObjectId().toHexString()) })).length, 0);
    assert.deepEqual(problems(without({ deliveryIds: [ID, ID] })), [['deliveryIds.1', 'incorrect']]);
    assert.deepEqual(problems(without({ saleIds: [ID, 'x', ID] })).map(([field]) => field), ['saleIds.1']);
    assert.deepEqual(problems(base({ type: 'delivery', contactId: ID, fromDocumentId: ID })), [['fromDocumentId', 'notAllowed']]);
  });
});

describe('the code domains the body takes from the FatturaPA package', () => {
  it('are the ones of the electronic invoice', () => {
    assert.deepEqual(PAYMENT_CONDITIONS, ['TP01', 'TP02', 'TP03']);
    assert.deepEqual(PAYMENT_METHODS, Array.from({ length: 23 }, (_, index) => `MP${String(index + 1).padStart(2, '0')}`));
  });
});

describe('the body of the replacement of a document', () => {
  it('needs lines, as the creation does for every source but the three of an invoice, and takes no source', () => {
    const body = (extra: Record<string, unknown> = {}) => ({ ...base(), ...extra });
    const refused = (value: unknown): Array<[string, string]> => {
      try {
        validate(updateDocumentBody, value, '(body)');
        return [];
      } catch (error) {
        assert.ok(error instanceof AppError);
        return (error.details as Array<{ field: string; issue: string }>).map(({ field, issue }) => [field, issue]);
      }
    };
    assert.deepEqual(refused(body()), []);
    const { lines: _lines, ...without } = body();
    assert.deepEqual(refused(without), [['lines', 'required']]);
  });
});

describe('the body of a credit note', () => {
  const credit = (extra: Record<string, unknown> = {}) => base({ type: 'credit-note', lines: undefined, ...extra });
  it('takes the invoice and the lines to take back, or a customer and lines of its own, and nothing the server copies', () => {
    assert.deepEqual(problems(credit({ fromDocumentId: ID })), []);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, creditLines: [{ index: 0, qt: 1.5 }], loadStock: false, notes: 'Reso' })), []);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, creditLines: [{ index: 0, qt: -1.5 }] })), [], 'a negative quantity is for a line invoiced with one');
    assert.deepEqual(problems(credit({ fromDocumentId: ID, creditLines: [{ index: 0, qt: 0 }] })).map(([field]) => field), ['creditLines.0.qt']);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, creditLines: [{ index: 1, qt: -0.0000001 }] })).map(([field]) => field), ['creditLines.0.qt']);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, creditLines: [{ index: 0, qt: 1 }, { index: 0, qt: 2 }] })), [['creditLines.1.index', 'incorrect']]);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, lines: [{ productId: ID, qt: 1 }], contactId: ID, discountPercentage: 5 })).map(([field]) => field), ['contactId', 'lines', 'discountPercentage']);
    assert.deepEqual(problems(credit({ fromDocumentId: ID, surchargePercentage: 5 })), [['surchargePercentage', 'notAllowed']], 'the surcharge is the one of the invoice, as the discount is');
    assert.deepEqual(problems(credit({ fromDocumentId: ID, discountPercentage: 0, surchargePercentage: 0 })), []);
    assert.deepEqual(problems(credit({ contactId: ID, lines: [{ productId: ID, qt: 1 }], creditLines: [{ index: 0, qt: 1 }] })), [['creditLines', 'notAllowed']]);
    assert.deepEqual(problems(credit({ lines: [{ productId: ID, qt: 1 }] })), [['contactId', 'required']]);
    assert.deepEqual(problems(credit({ contactId: ID, lines: [{ productId: ID, qt: 1 }], payments: { conditions: 'TP01' } })), []);
  });
});

