import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/http/errors.ts';
import { parseXmlBytes } from '../../src/shared/safe-xml/safe-xml.ts';
import { parsePassiveInvoice } from '../../src/modules/documents/documents.passive.parse.ts';
import type { ParsedPassiveInvoice } from '../../src/modules/documents/documents.passive.parse.ts';
import { CUSTOMER, LINES, SUPPLIER, invoiceFile } from '../helpers/passive-invoice.ts';
import type { InvoiceOptions } from '../helpers/passive-invoice.ts';

/** The reading of the invoice from the tree of its XML: what is read, what is refused and what is only a warning. */
const read = (options: InvoiceOptions = {}): ParsedPassiveInvoice => parsePassiveInvoice(parseXmlBytes(invoiceFile(options)));
const refused = (options: InvoiceOptions): unknown => {
  try {
    read(options);
  } catch (error) {
    assert.ok(error instanceof AppError);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return (error as AppError & { details?: unknown }).details;
  }
  return assert.fail('the file was accepted');
};
const codes = (invoice: ParsedPassiveInvoice): string[] => invoice.issues.map((issue) => issue.code);

describe('the reading of a passive invoice', () => {
  it('reads the parties, the document, the lines, the summary, the payments and the totals', () => {
    const invoice = read({ causes: ['Fattura di novembre'], adjustment: { type: 'SC', percentage: '5.00', amount: '0.85' } });
    assert.deepEqual([invoice.format, invoice.documentType, invoice.currency, invoice.date, invoice.number, invoice.causes], ['FPR12', 'TD01', 'EUR', '2026-11-20', 'FT/2026/001', ['Fattura di novembre']]);
    assert.deepEqual(invoice.supplier.id, { country: 'IT', vatNumber: '04567890123', taxCode: '04567890123' });
    assert.deepEqual([invoice.supplier.name, invoice.supplier.address, invoice.supplier.email, invoice.supplier.phone], ['Fornitore Uno S.p.A.', { street: 'Via Dante 7', postcode: '40100', city: 'Bologna', province: 'BO', country: 'IT' }, 'info@fornitore.example', '0510000000']);
    assert.equal(invoice.customer.id.vatNumber, '00743110157');
    assert.equal(invoice.lines.length, 2);
    assert.deepEqual(invoice.lines[0], { index: 0, number: 1, description: 'Birra chiara 33cl', quantity: 10, unit: 'PZ', unitPrice: 1.2, netTotal: 12, taxRate: 22, taxNature: null, codes: [{ type: 'INTERNO', value: 'BIR33' }, { type: 'EAN', value: '8000000000017' }] });
    assert.deepEqual(invoice.summary, [{ taxRate: 22, taxNature: null, taxable: 17, tax: 3.74, exigibility: 'I', reference: null }]);
    assert.deepEqual(invoice.totals, { taxable: 17, tax: 3.74, total: 20.74 });
    assert.deepEqual(invoice.adjustment, { type: 'discount', percentage: 5, amount: 0.85 });
    assert.deepEqual(invoice.payments, { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-12-20', amount: 20.74, iban: 'IT60X0542811101000000123456', beneficiary: null }] });
    assert.deepEqual(invoice.issues, []);
  });

  it('reads a person as the supplier, a surcharge, a zero-rate line, a tax code without a VAT number and the defaults of a sparse file', () => {
    const invoice = read({
      supplier: { vat: null, taxCode: 'RSSMRA80A01H501U', name: null, firstName: 'Mario', lastName: 'Rossi' },
      customer: { ...CUSTOMER, vat: null, taxCode: '00743110157' },
      adjustment: { type: 'MG', amount: '1.00' },
      lines: [{ description: 'Servizio', total: '10.00', rate: '0.00', nature: 'n2.2', quantity: null, number: null }],
      summary: [{ rate: '0.00', nature: 'N2.2', taxable: '10.00', tax: '0.00' }],
      payments: null,
      currency: 'eur',
      type: 'td24',
    });
    assert.deepEqual([invoice.supplier.name, invoice.supplier.companyName, invoice.supplier.firstName, invoice.supplier.id], ['Mario Rossi', null, 'Mario', { country: null, vatNumber: null, taxCode: 'RSSMRA80A01H501U' }]);
    assert.deepEqual(invoice.lines[0], { index: 0, number: null, description: 'Servizio', quantity: 1, unit: null, unitPrice: 10, netTotal: 10, taxRate: 0, taxNature: 'N2.2', codes: [] });
    assert.deepEqual(invoice.adjustment, { type: 'surcharge', percentage: 0, amount: 1 });
    assert.deepEqual([invoice.documentType, invoice.currency, invoice.payments], ['TD24', 'EUR', { conditions: null, details: [] }]);
  });

  it('derives the summary and the total from the lines when the file has none, with a warning', () => {
    const invoice = read({ summary: null, total: null, payments: null });
    assert.deepEqual(invoice.totals, { taxable: 17, tax: 3.74, total: 20.74 });
    assert.deepEqual(codes(invoice), ['summaryMissing']);
  });

  it('warns, without refusing, of a format, a type, a currency, a number, a summary, a total and payments that do not add up', () => {
    const invoice = read({
      format: 'XYZ',
      type: 'TD99',
      currency: 'USD',
      number: 'N'.repeat(25),
      summary: [{ rate: '22.00', taxable: '30.00', tax: '1.00', exigibility: 'I' }],
      total: '99.00',
      payments: [{ method: 'MP05', amount: '5.00' }],
    });
    assert.deepEqual(codes(invoice).sort(), ['currency', 'documentType', 'formatVersion', 'numberLength', 'payments', 'summaryTax', 'summaryTaxable', 'total']);
    for (const issue of invoice.issues) {
      assert.equal(issue.severity, 'warning');
    }
    assert.deepEqual(codes(read({ format: null })), ['formatVersion']);
  });

  it('does not check the summary against the lines when a discount or a surcharge is applied, and does not check a split payment against the total', () => {
    assert.deepEqual(codes(read({ adjustment: { type: 'SC', percentage: '10' }, summary: [{ rate: '22.00', taxable: '15.30', tax: '3.37', exigibility: 'I' }], total: '18.67', payments: null })), []);
    assert.deepEqual(codes(read({ summary: [{ rate: '22.00', taxable: '17.00', tax: '3.74', exigibility: 'S' }], total: '17.00' })), []);
  });

  it('cleans the texts of control and hidden characters and clips them', () => {
    const invoice = read({ lines: [{ description: `  Birra​‮  ${'x'.repeat(2000)}`, total: '1.00' }], supplier: { ...SUPPLIER, name: 'Ditta\u200b Uno' } });
    assert.equal(invoice.supplier.name, 'Ditta Uno');
    assert.equal(invoice.lines[0]!.description.length, 1000);
    assert.ok(invoice.lines[0]!.description.startsWith('Birra '));
  });

  it('reads a party without an address, a payment without a method or an amount and a file without a currency', () => {
    const invoice = read({ supplier: { ...SUPPLIER, address: '', postcode: '', city: '', province: undefined, nation: null, email: undefined, phone: undefined }, payments: [{ due: '2026-12-20' }], currency: null });
    assert.deepEqual(invoice.supplier.address, { street: null, postcode: null, city: null, province: null, country: null });
    assert.deepEqual([invoice.supplier.email, invoice.supplier.phone, invoice.currency], [null, null, 'EUR']);
    assert.deepEqual(invoice.payments.details, [{ method: null, dueDate: '2026-12-20', amount: null, iban: null, beneficiary: null }]);
  });

  it('refuses a file whose parts are missing', () => {
    const xml = invoiceFile().toString('utf8');
    const without = (name: string): string => xml.replace(new RegExp(`<${name}[ >].*?</${name}>`, 's'), '');
    for (const [name, field, issue] of [['DatiBeniServizi', 'file.lines', 'required'], ['CedentePrestatore', 'file.supplier.name', 'required'], ['DatiGenerali', 'file.documentType', 'required']] as const) {
      assert.throws(
        () => parsePassiveInvoice(parseXmlBytes(Buffer.from(without(name)))),
        (error: unknown) => error instanceof AppError && JSON.stringify((error as AppError & { details?: unknown }).details) === JSON.stringify([{ field, issue }]),
      );
    }
  });

  it('keeps at most five codes of a line and ignores a code without a value', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ type: 'INTERNO', value: `C${String(index)}` }));
    assert.equal(read({ lines: [{ total: '1.00', codes: many }] }).lines[0]!.codes.length, 5);
    assert.deepEqual(read({ lines: [{ total: '1.00', codes: [{ type: 'EAN' }, { value: 'X1' }] }] }).lines[0]!.codes, [{ type: null, value: 'X1' }]);
  });

  it('keeps the causes to six and the payments with their beneficiary, ignoring a due date that does not exist', () => {
    const invoice = read({ causes: ['  ', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], payments: [{ method: 'MP05', due: '2026-02-30', amount: '20.74' }] });
    assert.equal(invoice.causes.length, 5);
    assert.equal(invoice.payments.details[0]!.dueDate, null);
  });

  it('refuses what is not an invoice, a batch and a file without a body', () => {
    assert.deepEqual(refused({ root: 'Other' }), [{ field: 'file.root', issue: 'notInvoice' }]);
    assert.deepEqual(refused({ bodies: 0 }), [{ field: 'file.body', issue: 'notInvoice' }]);
    assert.deepEqual(refused({ bodies: 2 }), [{ field: 'file.body', issue: 'multipleInvoices' }]);
  });

  it('refuses a type, a date, a number, a party and lines that are missing or not valid', () => {
    assert.deepEqual(refused({ type: 'XX01' }), [{ field: 'file.documentType', issue: 'format' }]);
    assert.deepEqual(refused({ date: null }), [{ field: 'file.date', issue: 'required' }]);
    assert.deepEqual(refused({ date: '2026-1-5' }), [{ field: 'file.date', issue: 'format' }]);
    assert.deepEqual(refused({ type: null }), [{ field: 'file.documentType', issue: 'required' }]);
    assert.deepEqual(refused({ date: '2026-13-01' }), [{ field: 'file.date', issue: 'format' }]);
    assert.deepEqual(refused({ date: '1999-01-01' }), [{ field: 'file.date', issue: 'format' }]);
    assert.deepEqual(refused({ date: '2999-01-01' }), [{ field: 'file.date', issue: 'format' }]);
    assert.deepEqual(refused({ number: null }), [{ field: 'file.number', issue: 'required' }]);
    assert.deepEqual(refused({ supplier: { ...SUPPLIER, vat: null, taxCode: null } }), [{ field: 'file.supplier', issue: 'required' }]);
    assert.deepEqual(refused({ supplier: { ...SUPPLIER, vat: 'bad vat!' } }), [{ field: 'file.supplier.vatNumber', issue: 'format' }]);
    assert.deepEqual(refused({ supplier: { ...SUPPLIER, country: '1T' } }), [{ field: 'file.supplier.vatNumber', issue: 'format' }]);
    assert.deepEqual(refused({ supplier: { ...SUPPLIER, taxCode: 'x' } }), [{ field: 'file.supplier.taxCode', issue: 'format' }]);
    assert.deepEqual(refused({ customer: { ...CUSTOMER, name: null } }), [{ field: 'file.customer.name', issue: 'required' }]);
    assert.deepEqual(refused({ lines: [] }), [{ field: 'file.lines', issue: 'required' }]);
    assert.deepEqual(refused({ lines: Array.from({ length: 501 }, () => ({ total: '1.00' })) }), [{ field: 'file.lines', issue: 'tooMany' }]);
    // The rows of the summary are bounded as the lines: a file of thousands of rows never reaches the document.
    assert.deepEqual(refused({ summary: Array.from({ length: 501 }, () => ({ rate: '22.00', taxable: '1.00', tax: '0.22' })) }), [{ field: 'file.summary', issue: 'tooMany' }]);
    assert.deepEqual(refused({ lines: [{ description: '', total: '1.00' }] }), [{ field: 'file.lines.0.description', issue: 'required' }]);
  });

  it('refuses a figure that is not a number or is missing', () => {
    assert.deepEqual(refused({ lines: [{ total: '1,00', unitPrice: '1.00' }] }), [{ field: 'file.lines.0.netTotal', issue: 'format' }]);
    assert.deepEqual(refused({ lines: [{ total: '1.00', unitPrice: '1e3' }] }), [{ field: 'file.lines.0.unitPrice', issue: 'format' }]);
    assert.deepEqual(refused({ lines: [{ total: '1.00', unitPrice: '1.123456789' }] }), [{ field: 'file.lines.0.unitPrice', issue: 'format' }]);
    assert.deepEqual(refused({ lines: [{ total: '1.00', rate: 'abc' }] }), [{ field: 'file.lines.0.taxRate', issue: 'format' }]);
    assert.deepEqual(refused({ summary: [{ rate: '22', taxable: 'x', tax: '1' }] }), [{ field: 'file.summary.0.taxable', issue: 'format' }]);
    assert.deepEqual(refused({ total: 'abc' }), [{ field: 'file.FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento', issue: 'format' }]);
  });

  it('refuses a missing price, total or rate with its own field', () => {
    const xml = invoiceFile().toString('utf8');
    for (const [name, field] of [['PrezzoUnitario', 'unitPrice'], ['PrezzoTotale', 'netTotal'], ['AliquotaIVA', 'taxRate']] as const) {
      const cut = xml.replace(new RegExp(`<${name}>[^<]*</${name}>`), '');
      assert.throws(
        () => parsePassiveInvoice(parseXmlBytes(Buffer.from(cut))),
        (error: unknown) => error instanceof AppError && JSON.stringify((error as AppError & { details?: unknown }).details) === JSON.stringify([{ field: `file.lines.0.${field}`, issue: 'required' }]),
      );
    }
  });

  it('limits what it reports', () => {
    const lines = Array.from({ length: 120 }, () => ({ total: '1.00', unitPrice: '1.00', quantity: '1.00' }));
    const invoice = read({ lines, summary: Array.from({ length: 60 }, () => ({ rate: '22', taxable: '99.00', tax: '1.00' })) });
    assert.ok(invoice.issues.length <= 50);
    assert.equal(LINES.length, 2);
  });
});
