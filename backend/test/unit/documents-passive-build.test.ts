import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { parseXmlBytes } from '../../src/shared/safe-xml/safe-xml.ts';
import type { CalcProduct } from '../../src/modules/documents/documents.calc.ts';
import { duplicateKeyOf, passiveContainerOf, passiveDateOf, passiveRecordsOf, passiveStockTargetOf, passiveTotalsOf, passiveXmlOf, supplierKeyOf } from '../../src/modules/documents/documents.passive.build.ts';
import type { LineChoice } from '../../src/modules/documents/documents.passive.build.ts';
import { BARCODE_TYPES, proposeMatches, wantedCodes } from '../../src/modules/documents/documents.passive.match.ts';
import type { ProductCandidate } from '../../src/modules/documents/documents.passive.repository.ts';
import { parsePassiveInvoice } from '../../src/modules/documents/documents.passive.parse.ts';
import type { ParsedPassiveInvoice } from '../../src/modules/documents/documents.passive.parse.ts';
import { chooseSupplier, supplierBodyOf } from '../../src/modules/documents/documents.passive.supplier.ts';
import { SUPPLIER, invoiceFile } from '../helpers/passive-invoice.ts';
import type { InvoiceOptions } from '../helpers/passive-invoice.ts';

/** The pure pieces of a passive invoice: the matching of its lines, the supplier, and what is built for the database. */
const read = (options: InvoiceOptions = {}): ParsedPassiveInvoice => parsePassiveInvoice(parseXmlBytes(invoiceFile(options)));
const product = (overrides: Partial<CalcProduct> = {}): CalcProduct => ({ id: new ObjectId(), code: 'P-1', name: { it: 'Birra' }, type: 'product', categories: ['c1'], departmentId: 3, generic: false, warehouse: true, bundleProducts: [], conversionRatio: 1, loadUnit: null, prices: [], ...overrides });
const candidate = (overrides: Partial<ProductCandidate> = {}): ProductCandidate => ({ id: new ObjectId(), code: 'P-1', name: 'Birra', supplierCodes: [], barcodes: [], ...overrides });

describe('the proposal of the products of the lines', () => {
  it('looks for the codes of the lines and the barcodes among them, without repeats', () => {
    const invoice = read({ lines: [{ total: '1.00', codes: [{ type: 'INTERNO', value: 'A' }, { type: 'ean', value: '8000000000017' }, { value: 'B' }] }, { total: '1.00', codes: [{ type: 'INTERNO', value: 'A' }] }] });
    assert.deepEqual(wantedCodes(invoice.lines), { supplierCodes: ['A', '8000000000017', 'B'], barcodes: ['8000000000017'] });
    assert.deepEqual(BARCODE_TYPES.includes('EAN13'), true);
    assert.deepEqual(wantedCodes([]), { supplierCodes: [], barcodes: [] });
  });

  it('proposes the product that has the code of the supplier, else the one that has the barcode, and only when it is unique', () => {
    const invoice = read({
      lines: [
        { total: '1.00', codes: [{ type: 'INTERNO', value: 'BIR33' }] },
        { total: '1.00', codes: [{ type: 'EAN', value: '8000000000017' }] },
        { total: '1.00', codes: [{ type: 'INTERNO', value: 'DUP' }] },
        { total: '1.00', codes: [{ type: 'EAN', value: '8000000000024' }] },
        { total: '1.00', codes: [{ type: 'INTERNO', value: 'NONE' }, { type: 'EAN', value: '8000000000031' }] },
        { total: '1.00' },
        { total: '1.00', codes: [{ type: 'INTERNO', value: 'BIR33' }, { type: 'EAN', value: '8000000000017' }] },
      ],
    });
    const bySupplier = candidate({ supplierCodes: ['BIR33'], name: null, code: null });
    const byBarcode = candidate({ barcodes: ['8000000000017'] });
    const twinA = candidate({ supplierCodes: ['DUP'] });
    const twinB = candidate({ supplierCodes: ['DUP'] });
    const barcodeTwinA = candidate({ barcodes: ['8000000000024'] });
    const barcodeTwinB = candidate({ barcodes: ['8000000000024'] });
    const proposals = proposeMatches(invoice.lines, [bySupplier, byBarcode, twinA, twinB, barcodeTwinA, barcodeTwinB, barcodeTwinA]);
    assert.deepEqual(proposals[0], { match: { productId: bySupplier.id, code: null, name: null, by: 'supplierCode' }, ambiguous: false });
    assert.deepEqual(proposals[1], { match: { productId: byBarcode.id, code: 'P-1', name: 'Birra', by: 'barcode' }, ambiguous: false });
    assert.deepEqual(proposals[2], { match: null, ambiguous: true });
    assert.deepEqual(proposals[3], { match: null, ambiguous: true });
    assert.deepEqual(proposals[4], { match: null, ambiguous: false });
    assert.deepEqual(proposals[5], { match: null, ambiguous: false });
    assert.equal(proposals[6]!.match!.by, 'supplierCode', 'the code of the supplier comes before the barcode');
    // The same product found twice (by its code and by its barcode) is one candidate, not an ambiguity.
    const both = candidate({ supplierCodes: ['BIR33'], barcodes: ['8000000000017'] });
    assert.equal(proposeMatches(invoice.lines.slice(6), [both, both])[0]!.match!.productId, both.id);
  });
});

describe('the supplier of a file', () => {
  const contact = (overrides: Document = {}): Document => ({ _id: new ObjectId(), companyName: 'Fornitore', supplier: false, ...overrides });

  it('chooses a supplier before a contact that is not one, the oldest first, and says when it could have been more than one', () => {
    const [plain, first, second] = [contact(), contact({ supplier: true }), contact({ supplier: true })];
    assert.deepEqual(chooseSupplier([plain, first, second]), { contact: first, isSupplier: true, ambiguous: true });
    assert.deepEqual(chooseSupplier([plain, first]), { contact: first, isSupplier: true, ambiguous: false });
    assert.deepEqual(chooseSupplier([plain]), { contact: plain, isSupplier: false, ambiguous: false });
    assert.deepEqual(chooseSupplier([plain, contact()]), { contact: plain, isSupplier: false, ambiguous: true });
    assert.equal(chooseSupplier([]), null);
  });

  const areas = new Set(['BO', 'MI']);
  const findCountry = async (code: string) => (code === 'IT' ? { code: 'IT', name: 'Italia', areas } : null);

  it('builds the contact to create: a supplier company with its codes, address and contact details', async () => {
    assert.deepEqual(await supplierBodyOf(read().supplier, findCountry as never), {
      customer: false,
      supplier: true,
      company: { name: 'Fornitore Uno S.p.A.', vatNumber: 'IT04567890123', taxCode: '04567890123', address: { street: 'Via Dante 7', postcode: '40100', city: 'Bologna', countryCode: 'IT', areaCode: 'BO' }, phones: ['0510000000'], emails: ['info@fornitore.example'] },
    });
  });

  it('builds a person when the file names no company, and leaves out what the platform does not know', async () => {
    const person = await supplierBodyOf(read({ supplier: { ...SUPPLIER, vat: null, taxCode: 'RSSMRA80A01H501U', name: null, firstName: 'Mario', lastName: 'Rossi', province: 'ZZ' } }).supplier, findCountry as never);
    assert.deepEqual(person, { customer: false, supplier: true, person: { firstName: 'Mario', lastName: 'Rossi', taxCode: 'RSSMRA80A01H501U', address: { street: 'Via Dante 7', postcode: '40100', city: 'Bologna', countryCode: 'IT' }, phones: ['0510000000'], emails: ['info@fornitore.example'] } });
    const foreign = await supplierBodyOf(read({ supplier: { ...SUPPLIER, nation: 'XX' } }).supplier, findCountry as never);
    assert.deepEqual((foreign as { company: { address: unknown } }).company.address, { street: 'Via Dante 7', postcode: '40100', city: 'Bologna' });
    const nameless = await supplierBodyOf(read({ supplier: { ...SUPPLIER, vat: null, taxCode: 'RSSMRA80A01H501U', name: null, firstName: undefined, lastName: 'Rossi', province: undefined } }).supplier, findCountry as never);
    assert.deepEqual((nameless as { person: Document }).person['firstName'], '');
    assert.deepEqual((nameless as { person: { address: unknown } }).person.address, { street: 'Via Dante 7', postcode: '40100', city: 'Bologna', countryCode: 'IT' });
    const surnameless = await supplierBodyOf(read({ supplier: { ...SUPPLIER, vat: null, taxCode: 'RSSMRA80A01H501U', name: null, firstName: 'Mario', lastName: undefined } }).supplier, findCountry as never);
    assert.deepEqual((surnameless as { person: Document }).person['lastName'], '');
    const personWithVat = await supplierBodyOf(read({ supplier: { ...SUPPLIER, taxCode: null, name: null, firstName: 'Mario', lastName: 'Rossi' } }).supplier, findCountry as never);
    assert.equal('taxCode' in (personWithVat as { person: object }).person, false);
    const companyWithVat = await supplierBodyOf(read({ supplier: { ...SUPPLIER, taxCode: null } }).supplier, findCountry as never);
    assert.equal('taxCode' in (companyWithVat as { company: object }).company, false);
    const bare = await supplierBodyOf(read({ supplier: { ...SUPPLIER, vat: null, nation: null, address: '', postcode: '', city: '', province: undefined, email: undefined, phone: undefined } }).supplier, findCountry as never);
    assert.deepEqual(bare, { customer: false, supplier: true, company: { name: 'Fornitore Uno S.p.A.', taxCode: '04567890123' } });
  });

  it('drops the address and the contact details when the contacts do not accept them, never refusing the supplier for them', async () => {
    const body = await supplierBodyOf(read({ supplier: { ...SUPPLIER, email: 'not-an-email' } }).supplier, findCountry as never);
    assert.deepEqual(body, { customer: false, supplier: true, company: { name: 'Fornitore Uno S.p.A.', vatNumber: 'IT04567890123', taxCode: '04567890123' } });
  });
});

describe('what is built for the database', () => {
  const invoice = read({ causes: ['Nota'], adjustment: { type: 'SC', percentage: '10', amount: '1.70' }, summary: [{ rate: '22.00', taxable: '15.30', tax: '3.37', exigibility: 'I', reference: 'Art. 1' }], total: '18.67' });
  const bir = product();

  it('keys the duplicates by company, supplier, number and year, the supplier by its VAT number with the country, else its tax code', () => {
    const company = new ObjectId();
    assert.equal(duplicateKeyOf(company, invoice), `${company.toHexString()}|IT04567890123|FT/2026/001|2026`);
    assert.equal(duplicateKeyOf(company, read({ number: 'ft/2026/001' })), duplicateKeyOf(company, invoice));
    assert.equal(supplierKeyOf({ country: null, vatNumber: null, taxCode: 'rssmra80a01h501u' }), 'RSSMRA80A01H501U');
    assert.equal(supplierKeyOf({ country: null, vatNumber: null, taxCode: null }), '');
    assert.equal(supplierKeyOf({ country: 'IT', vatNumber: '0123', taxCode: null }), 'IT0123');
    assert.equal(supplierKeyOf({ country: null, vatNumber: '0123', taxCode: null }), '0123');
    assert.equal(passiveDateOf(invoice).toISOString(), '2026-11-20T00:00:00.000Z');
  });

  it('keeps the figures of the supplier in the records: matched lines carry the product, the others are free, the discount is derived', () => {
    const lines = read({ lines: [{ description: 'Birra', quantity: '10.00', unit: 'PZ', unitPrice: '1.20', total: '10.80', rate: '22.00', codes: [{ type: 'INTERNO', value: 'B' }, { value: 'UNTYPED' }] }, { description: 'Servizio', quantity: '0.00', unitPrice: '5.00', total: '5.00', rate: '0.00', nature: 'N2.2', number: null }, { description: 'Gratis', quantity: '2.00', unitPrice: '0.00', total: '0.00' }, { description: 'Sconto', quantity: '1.00', unitPrice: '1.00', total: '2.00' }] }).lines;
    const records = passiveRecordsOf(lines, new Map<number, LineChoice>([[0, { product: bir, by: 'manual' }]]));
    assert.equal(records.length, 4);
    assert.deepEqual([records[0]!['_id'], records[0]!['freeProduct'], records[0]!['code'], records[0]!['type'], records[0]!['categories'], records[0]!['departmentId'], records[0]!['availability']], [bir.id, false, 'P-1', 'product', ['c1'], 3, { warehouse: true }]);
    assert.deepEqual(records[0]!['name'], { it: 'Birra' });
    assert.deepEqual(records[0]!['XML'], { NumeroLinea: 1, UnitaMisura: 'PZ', CodiceArticolo: [{ CodiceTipo: 'INTERNO', CodiceValore: 'B' }, { CodiceTipo: '', CodiceValore: 'UNTYPED' }] });
    assert.deepEqual(records[0]!['price'], { price: 1.2, taxed: 1.464, tax: 22, discount: 10, taxData: { value: 22 } });
    assert.deepEqual(records[0]!['calculated'], { et: { discounted: 10.8, perQt: 1.2, discountedPerQt: 1.08 }, it: { price: 1.464, discounted: 13.176, perQt: 1.464, discountedPerQt: 1.3176 }, taxValue: 2.376 });
    assert.deepEqual([records[1]!['freeProduct'], records[1]!['_id'], records[1]!['qt']], [true, undefined, 0]);
    assert.deepEqual(records[1]!['XML'], { NumeroLinea: 2 });
    assert.deepEqual((records[1]!['price'] as Document)['taxData'], { value: 0, natura: 'N2.2' });
    assert.deepEqual((records[1]!['calculated'] as Document)['et'], { discounted: 5, perQt: 5, discountedPerQt: 0 });
    assert.equal((records[1]!['calculated'] as Document)['it']['discountedPerQt'], 0);
    assert.deepEqual([(records[2]!['price'] as Document)['discount'], (records[3]!['price'] as Document)['discount']], [0, 0], 'a free line and a total above the price have no discount');
    const bare = passiveRecordsOf(lines.slice(0, 1), new Map([[0, { product: product({ code: null, type: undefined, categories: undefined, departmentId: null }), by: 'barcode' }]]));
    assert.deepEqual(Object.keys(bare[0]!).sort(), ['XML', '_id', 'availability', 'calculated', 'freeProduct', 'name', 'price', 'qt'].sort());
  });

  it('writes the totals as the supplier stated them, with the discount on the document', () => {
    assert.deepEqual(passiveTotalsOf(invoice), { totalTaxableWithoutDiscount: 15.3, totalTaxable: 15.3, totalTax: 3.37, totalWithoutDiscount: 18.67, total: 18.67, adjustmentType: 'discount', discountPercentage: 10, discountValue: 1.7 });
    assert.deepEqual([passiveTotalsOf(read()).adjustmentType, passiveTotalsOf(read()).discountValue], [null, 0]);
  });

  it('writes the blocks of the XML the detail reads', () => {
    const block = (passiveXmlOf(invoice) as { FatturaElettronicaBody: Document }).FatturaElettronicaBody;
    assert.deepEqual(block['DatiGenerali'], { DatiGeneraliDocumento: { TipoDocumento: 'TD01', Divisa: 'EUR', Data: '2026-11-20', Numero: 'FT/2026/001', Causale: ['Nota'] } });
    assert.deepEqual(block['DatiBeniServizi'], { DatiRiepilogo: [{ AliquotaIVA: 22, ImponibileImporto: 15.3, Imposta: 3.37, EsigibilitaIVA: 'I', RiferimentoNormativo: 'Art. 1' }] });
    assert.equal((block['DatiPagamento'] as Document)['CondizioniPagamento'], 'TP02');
    assert.deepEqual(((block['DatiPagamento'] as Document)['DettaglioPagamento'] as Document[])[0], { ModalitaPagamento: 'MP05', DataScadenzaPagamento: '2020-01-01'.replace('2020-01-01', '2026-12-20'), ImportoPagamento: 18.67, IBAN: 'IT60X0542811101000000123456' });
    const sparse = (passiveXmlOf(read({ payments: null, summary: [{ rate: '0.00', nature: 'N2.2', taxable: '1.00', tax: '0.00' }] })) as { FatturaElettronicaBody: Document }).FatturaElettronicaBody;
    assert.deepEqual(sparse['DatiPagamento'], {});
    assert.deepEqual(sparse['DatiBeniServizi'], { DatiRiepilogo: [{ AliquotaIVA: 0, Natura: 'N2.2', ImponibileImporto: 1, Imposta: 0 }] });
    assert.equal((sparse['DatiGenerali'] as { DatiGeneraliDocumento: Document }).DatiGeneraliDocumento['Causale'], undefined);
    const partial = (passiveXmlOf(read({ payments: [{ method: 'MP05', amount: '1.00', beneficiary: 'Fornitore' }, { due: '2026-12-20', iban: 'IT60X0542811101000000123456' }] })) as { FatturaElettronicaBody: Document }).FatturaElettronicaBody;
    assert.deepEqual((partial['DatiPagamento'] as Document)['DettaglioPagamento'], [{ Beneficiario: 'Fornitore', ModalitaPagamento: 'MP05', ImportoPagamento: 1 }, { DataScadenzaPagamento: '2026-12-20', IBAN: 'IT60X0542811101000000123456' }]);
  });

  it('writes the container of the file: its key, how it was matched and what it loaded, with the issues but not their texts', () => {
    const fileId = new ObjectId();
    const made = new ObjectId();
    const choices = new Map<number, LineChoice>([[1, { product: bir, by: 'supplierCode' }], [0, { product: bir, by: 'manual' }]]);
    const container = passiveContainerOf({ invoice: read({ number: 'X', total: '1.00' }), key: 'k', kind: 'p7m', signature: 'notVerified', fileId, sha256: 'a'.repeat(64), size: 10, choices, stockLoaded: true, supplierCreatedId: made });
    assert.deepEqual(
      [container['key'], container['supplierKey'], container['number'], container['year'], container['kind'], container['signature'], container['documentType'], container['fileId'], container['stockLoaded'], container['supplierCreated']],
      ['k', 'IT04567890123', 'X', 2026, 'p7m', 'notVerified', 'TD01', fileId, true, made],
    );
    assert.deepEqual(container['matches'], [{ line: 0, productId: bir.id, by: 'manual' }, { line: 1, productId: bir.id, by: 'supplierCode' }]);
    assert.deepEqual(container['issues'], [{ field: 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento', code: 'total', severity: 'warning' }, { field: 'FatturaElettronicaBody.DatiPagamento', code: 'payments', severity: 'warning' }]);
  });

  it('targets the warehouse: the matched lines with a quantity are loaded, a credit note of the supplier unloads them, and nothing moves without a line', () => {
    const where = { companyId: new ObjectId(), placeId: new ObjectId(), storageId: new ObjectId(), ruleId: 'l1' };
    const lines = read({ lines: [{ total: '1.00', quantity: '3.00' }, { total: '1.00', quantity: '0.00' }, { total: '1.00', quantity: '-1.00' }, { total: '1.00', quantity: '2.00' }] });
    const choices = new Map<number, LineChoice>([[0, { product: bir, by: 'manual' }], [1, { product: bir, by: 'manual' }], [2, { product: bir, by: 'manual' }]]);
    const loaded = passiveStockTargetOf(lines, choices, where)!;
    assert.deepEqual([loaded.unload, loaded.load, loaded.storageId, loaded.ruleId, loaded.reference!.type, loaded.reference!.number], [[], [{ productId: bir.id.toHexString(), quantity: 3, unit: 'sale' }], where.storageId, 'l1', 'passive-invoice', 'FT/2026/001']);
    const credit = passiveStockTargetOf({ ...lines, documentType: 'TD04' }, choices, { ...where, storageId: null, ruleId: null })!;
    assert.deepEqual([credit.load, credit.unload.length, 'storageId' in credit, 'ruleId' in credit], [[], 1, false, false]);
    assert.equal(passiveStockTargetOf(lines, new Map(), where), null);
  });
});
