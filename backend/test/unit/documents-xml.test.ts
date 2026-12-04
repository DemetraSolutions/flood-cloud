import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildInvoice, MAX_ISSUES, PREVIEW_TRANSMITTER, romeDay } from '../../src/modules/documents/documents.xml.ts';
import { invoiceDocument } from '../helpers/documents.ts';

const TODAY = '2026-12-02';
const creditNote = (values: Record<string, unknown> = {}) => invoiceDocument({ type: 'credit-note', 'fattura_elettronica.tipo': 'TD04', fromDocumentId: 'a'.repeat(24), ...values });
const LINKED = 'FatturaElettronicaBody[0].DatiGenerali.DatiFattureCollegate';

describe('buildInvoice', () => {
  it('builds the XML of a valid invoice, named after the seller and the progressive, with no anomaly', () => {
    const built = buildInvoice(invoiceDocument(), null, TODAY);
    assert.ok(built.ok);
    assert.equal(built.fileName, 'IT01879020517_7.xml');
    assert.deepEqual(built.issues, []);
    assert.match(built.xml, /^<\?xml/);
    assert.ok(built.xml.includes(PREVIEW_TRANSMITTER.IdCodice));
  });

  it('writes the delivery notes of a deferred invoice, and reports a reference to a line the invoice does not have', () => {
    const DDT = 'XML.FatturaElettronicaBody.DatiGenerali.DatiDDT';
    const built = buildInvoice(invoiceDocument({ [DDT]: [{ NumeroDDT: '12/B', DataDDT: '2026-06-10', RiferimentoNumeroLinea: [1] }] }), null, TODAY);
    assert.ok(built.ok);
    assert.deepEqual(built.issues, []);
    assert.match(built.xml, /<DatiDDT>\s*<NumeroDDT>12\/B<\/NumeroDDT>\s*<DataDDT>2026-06-10<\/DataDDT>\s*<RiferimentoNumeroLinea>1<\/RiferimentoNumeroLinea>/);
    const wrong = buildInvoice(invoiceDocument({ [DDT]: [{ NumeroDDT: '1', DataDDT: '2026-06-10', RiferimentoNumeroLinea: [99] }] }), null, TODAY);
    assert.ok(wrong.ok);
    assert.deepEqual(wrong.issues.map((issue) => [issue.severity, issue.code, issue.field]), [['error', 'DDT', 'FatturaElettronicaBody[0].DatiGenerali.DatiDDT[0].RiferimentoNumeroLinea[0]']]);
    const long = buildInvoice(invoiceDocument({ [DDT]: [{ NumeroDDT: '1'.repeat(21), DataDDT: '2026-06-10' }] }), null, TODAY);
    assert.ok(!long.ok);
    assert.deepEqual(long.problems, [{ field: 'FatturaElettronicaBody.DatiGenerali.DatiDDT[0].NumeroDDT', issue: 'format' }]);
  });

  it('names the file with the id of the document when its progressive has no letter or digit, and keeps only safe characters', () => {
    const id = 'f'.repeat(24);
    const built = buildInvoice(invoiceDocument({ _id: id, 'fattura_elettronica.progressivo_invio': '---' }), null, TODAY);
    assert.ok(built.ok);
    assert.equal(built.fileName, `IT01879020517_${id}.xml`);
    const odd = buildInvoice(invoiceDocument({ 'fattura_elettronica.progressivo_invio': 'a-b/c 9' }), null, TODAY);
    assert.ok(odd.ok);
    assert.equal(odd.fileName, 'IT01879020517_abc9.xml');
  });

  it('still gives the XML of a document with format errors, the errors first and the warnings after', () => {
    const built = buildInvoice(creditNote({ 'counterpart.code': 'XXXXXXXXXXXXXXXX' }), null, TODAY);
    assert.ok(built.ok);
    assert.deepEqual(built.issues.map((issue) => [issue.severity, issue.code]), [['error', 'FISCAL_ID'], ['warning', 'LINKED']]);
    assert.equal(built.issues[1]!.field, LINKED);
    assert.ok(built.xml.length > 0);
  });

  it('cites the invoice a credit note corrects, with its number as a number or as text, and warns when the original cannot be used', () => {
    for (const original of [invoiceDocument(), invoiceDocument({ number: '12', prefixSuffix: 5, date: 'zz' })]) {
      const built = buildInvoice(creditNote(), original, TODAY);
      assert.ok(built.ok);
      assert.deepEqual(built.issues, []);
      assert.ok(built.xml.includes('DatiFattureCollegate'));
    }
    for (const original of [null, invoiceDocument({ number: ' ' }), invoiceDocument({ number: {} }), invoiceDocument({ number: NaN })]) {
      const built = buildInvoice(creditNote(), original, TODAY);
      assert.ok(built.ok);
      assert.deepEqual(built.issues.map((issue) => issue.code), ['LINKED']);
    }
    // A credit note that names no original is not asked for one.
    const alone = buildInvoice(creditNote({ fromDocumentId: undefined }), null, TODAY);
    assert.ok(alone.ok);
    assert.deepEqual(alone.issues, []);
    const nulled = buildInvoice(creditNote({ fromDocumentId: null }), null, TODAY);
    assert.ok(nulled.ok);
    assert.deepEqual(nulled.issues, []);
  });

  it('builds a simplified document, named after its seller, and does not ask it for the invoice it corrects', () => {
    const simplified = invoiceDocument({ type: 'credit-note', 'fattura_elettronica.tipo': 'TD08', fromDocumentId: 'a'.repeat(24) });
    const built = buildInvoice(simplified, null, TODAY);
    assert.ok(built.ok);
    assert.equal(built.fileName, 'IT01879020517_7.xml');
    assert.ok(!built.issues.some((issue) => issue.code === 'LINKED'));
    const invalidDate = buildInvoice(creditNote(), invoiceDocument({ date: new Date('x') }), TODAY);
    assert.ok(invalidDate.ok);
    assert.deepEqual(invalidDate.issues.map((issue) => issue.code), []);
  });

  it('does not report the missing progressive of a document that is not queued, and keeps every other anomaly', () => {
    const none = invoiceDocument({ 'fattura_elettronica.progressivo_invio': null });
    const missing = buildInvoice(none, null, TODAY);
    assert.ok(!missing.ok);
    assert.deepEqual(missing.problems.map((problem) => problem.field), ['FatturaElettronicaHeader.DatiTrasmissione.ProgressivoInvio']);
    for (const empty of [none, invoiceDocument({ 'fattura_elettronica.progressivo_invio': '' }), { ...invoiceDocument(), fattura_elettronica: undefined }, { ...invoiceDocument(), fattura_elettronica: ['x'] }]) {
      const provisional = buildInvoice(empty, null, TODAY, { provisionalProgressive: true });
      assert.ok(provisional.ok || provisional.problems.every((problem) => !problem.field.endsWith('ProgressivoInvio')));
    }
    const built = buildInvoice(none, null, TODAY, { provisionalProgressive: true });
    assert.ok(built.ok);
    assert.deepEqual(built.issues, []);
    // Another missing datum is still reported, and a real progressive is never replaced.
    const other = buildInvoice(invoiceDocument({ 'fattura_elettronica.progressivo_invio': null, 'company.code': undefined }), null, TODAY, { provisionalProgressive: true });
    assert.ok(!other.ok);
    assert.deepEqual(other.problems.map((problem) => problem.field), ['FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice']);
    const real = buildInvoice(invoiceDocument(), null, TODAY, { provisionalProgressive: true });
    assert.ok(real.ok);
    assert.equal(real.fileName, 'IT01879020517_7.xml');
  });

  it('reports the data the XML cannot be built without, as required, invalid and not allowed, and builds nothing', () => {
    const missing = buildInvoice(invoiceDocument({ 'company.code': undefined }), null, TODAY);
    assert.ok(!missing.ok);
    assert.deepEqual(missing.problems, [{ field: 'FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice', issue: 'required' }]);
    assert.deepEqual(missing.issues.map((issue) => [issue.code, issue.severity, issue.message]), [['MAPPING', 'error', 'Dato obbligatorio mancante']]);
    const invalid = buildInvoice(invoiceDocument({ date: 'xx' }), null, TODAY);
    assert.ok(!invalid.ok);
    assert.deepEqual([invalid.problems, invalid.issues[0]!.message], [[{ field: 'date', issue: 'format' }], 'Dato non valido']);
    const unsupported = buildInvoice(invoiceDocument({ 'counterpart.fattura_elettronica.formato_trasmissione': 'XYZ' }), null, TODAY);
    assert.ok(!unsupported.ok);
    assert.deepEqual([unsupported.problems, unsupported.issues[0]!.message], [[{ field: 'counterpart.fattura_elettronica.formato_trasmissione', issue: 'notAllowed' }], 'Valore non gestito']);
  });

  it('caps the anomalies it reports', () => {
    const lines = Array.from({ length: MAX_ISSUES + 50 }, () => ({ _id: 'x', name: { it: 'Riga' }, qt: 'x', price: { price: 'x', tax: 'x' } }));
    const built = buildInvoice(invoiceDocument({ records: lines }), null, TODAY);
    assert.ok(!built.ok);
    assert.equal(built.issues.length, MAX_ISSUES);
    assert.equal(built.problems.length, MAX_ISSUES);
  });

  it('adds the error of the size when the file is larger than the SdI takes', () => {
    const lines = Array.from({ length: 16000 }, (_, index) => ({ name: { it: `Prodotto numero ${String(index)} con una descrizione abbastanza lunga` }, qt: 1, price: { price: 1, tax: 22, taxData: { id: 'tax-22', value: 22, description: '', natura: '' }, discount: 0 } }));
    const built = buildInvoice(invoiceDocument({ records: lines }), null, TODAY);
    assert.ok(built.ok);
    assert.deepEqual([built.issues[0]!.code, built.issues[0]!.severity, built.issues.length], ['SIZE', 'error', MAX_ISSUES]);
  });
});

describe('romeDay', () => {
  it('is the day it is in Italy, not in UTC', () => {
    assert.equal(romeDay(Date.parse('2026-12-02T23:30:00.000Z')), '2026-12-03');
    assert.equal(romeDay(Date.parse('2026-07-01T21:59:00.000Z')), '2026-07-01');
    assert.equal(romeDay(Date.parse('2026-07-01T22:00:00.000Z')), '2026-07-02');
  });
});
