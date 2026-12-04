import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { formatDecimal, mapQueueRecord } from '../../../fatturapa/src/index.ts';
import { baseRecord, withValues } from '../../../fatturapa/test/fixtures/records.ts';
import { calculateDocument } from '../../src/modules/documents/documents.calc.ts';
import type { CalcInput, CalcProduct } from '../../src/modules/documents/documents.calc.ts';
import { counterpartCopy, legacyRecords, legacyTotals, legacyXml } from '../../src/modules/documents/documents.legacy.ts';
import type { BodyLine, DocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';
import { priceView } from '../../src/modules/products/products.pricing.ts';

const ID = new ObjectId();
const TAXES = new Map([
  ['t22', { id: 't22', rate: 22, department: 1, description: null, vatNature: null }],
  ['t10', { id: 't10', rate: 10, department: 3, description: null, vatNature: null }],
  ['t0', { id: 't0', rate: 0, department: 2, description: 'Art. 15', vatNature: 'N1' }],
]);
const product = (overrides: Partial<CalcProduct> = {}): CalcProduct => ({
  id: ID,
  code: 'A-1',
  name: { it: 'Birra' },
  type: 'product',
  categories: ['c1'],
  departmentId: 'd1',
  generic: false,
  warehouse: true,
  bundleProducts: [{ _id: new ObjectId(), quantity: 2, waste: 0 }],
  conversionRatio: 6,
  loadUnit: 'cartone',
  prices: [priceView({ id: 'r1', listId: 'pl1', currency: 'EUR', price: 10, taxed: 12.2, discount: 0, fromQt: 1, taxData: { id: 't22', value: 22, department: 1, description: null, natura: null } })],
  ...overrides,
});
const lines = (): BodyLine[] => [{ productId: ID, qt: 3, timestampId: 'l-1' }, { name: 'Trasporto', net: 5.55, taxId: 't0', qt: 1 }, { name: 'Assistenza', net: 7.77, taxId: 't10', qt: 3, discount: 5 }];
const input = (extra: Partial<CalcInput> = {}): CalcInput => ({ type: 'order', lines: lines(), products: new Map([[ID.toHexString(), product()]]), taxes: TAXES, priceListId: 'pl1', day: '2026-06-15', timeZone: 'Europe/Rome', language: 'it', adjustment: null, discountLines: false, useLoadMeasureUnit: true, ...extra });
const calculated = (extra: Partial<CalcInput> = {}) => {
  const result = calculateDocument(input(extra));
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
};
const body = (extra: Record<string, unknown> = {}): DocumentBody => ({ type: 'estimate', companyId: ID, placeId: ID, date: new Date(), lines: [], ...extra }) as unknown as DocumentBody;
const company = { name: 'Bar Esempio', banks: [{ iban: 'IT60X0542811101000000123456', name: 'Banca', abi: '05428', cab: '11101', bic: 'BLOPIT22' }] };

describe('legacyRecords', () => {
  it('gives a product line the legacy names, the facts the stock and the prints read, and the unit of load of an order', () => {
    const [first, second, third] = legacyRecords(calculated().lines);
    assert.equal(first!['_id'], ID);
    assert.deepEqual([first!['code'], first!['type'], first!['qt'], first!['timestampId'], first!['freeProduct'], first!['qtLoad'], first!['measureConversionRatio'], first!['measureLoad'], first!['availability']], ['A-1', 'product', 3, 'l-1', false, 0.5, 6, 'cartone', { warehouse: true }]);
    assert.equal((first!['bundleProducts'] as Document[]).length, 1);
    assert.deepEqual(Object.keys(first!['price'] as Document).sort(), ['currency', 'discount', 'listId', 'price', 'tax', 'taxData', 'taxed']);
    assert.ok('et' in (first!['calculated'] as Document));
    // A free line has no product fields, an explicit price (no list, no currency), and the nature of the tax rate it names.
    assert.equal('_id' in second!, false);
    assert.equal(second!['freeProduct'], true);
    assert.deepEqual(second!['price'], { price: 5.55, taxed: 5.55, tax: 0, discount: 0, taxData: { id: 't0', value: 0, natura: 'N1', description: 'Art. 15', department: 2 } });
    assert.equal(third!['qtLoad'], undefined);
  });

  it('leaves out what a product does not have', () => {
    const bare = calculateDocument(input({ lines: [{ productId: ID, qt: 1 }], useLoadMeasureUnit: false, products: new Map([[ID.toHexString(), product({ code: undefined, bundleProducts: [], loadUnit: undefined })]]) }));
    assert.ok(bare.ok);
    const [record] = legacyRecords(bare.value.lines);
    assert.deepEqual(['code', 'bundleProducts', 'qtLoad', 'measureLoad', 'measureConversionRatio'].filter((key) => key in record!), []);
    // A product with no identity fields, in an order that uses the unit of load, which the product does not name.
    const loose = calculateDocument(input({ lines: [{ productId: ID, qt: 1 }], products: new Map([[ID.toHexString(), product({ type: undefined, categories: undefined, departmentId: undefined, loadUnit: undefined })]]) }));
    assert.ok(loose.ok);
    const [other] = legacyRecords(loose.value.lines);
    assert.deepEqual(['type', 'categories', 'departmentId', 'measureLoad'].filter((key) => key in other!), []);
    assert.equal(other!['qtLoad'], 0.166667);
  });

  it('keeps the tax rate of a price that has no id', () => {
    const anonymous = product({ prices: [priceView({ id: 'r1', listId: 'pl1', currency: 'EUR', price: 10, taxed: 12.2, discount: 0, fromQt: 1, taxData: { value: 22, department: 1, description: null, natura: null } })] });
    const result = calculateDocument(input({ lines: [{ productId: ID, qt: 1 }], products: new Map([[ID.toHexString(), anonymous]]), useLoadMeasureUnit: false }));
    assert.ok(result.ok);
    assert.deepEqual((legacyRecords(result.value.lines)[0]!['price'] as Document)['taxData'], { value: 22, department: 1 });
  });

  it('keeps the tax rate of a free line without a department or a description', () => {
    const taxes = new Map([['t4', { id: 't4', rate: 4, department: null, description: null, vatNature: null }]]);
    const free = calculateDocument(input({ lines: [{ name: 'Libro', net: 10, taxId: 't4', qt: 1 }], taxes, useLoadMeasureUnit: false }));
    assert.ok(free.ok);
    assert.deepEqual((legacyRecords(free.value.lines)[0]!['price'] as Document)['taxData'], { id: 't4', value: 4 });
  });
});

describe('legacyTotals', () => {
  it('names the totals as the legacy does', () => {
    const totals = calculated({ adjustment: { type: 'surcharge', percentage: 10 } }).totals;
    assert.deepEqual(legacyTotals(totals), { ...totals });
    assert.equal(legacyTotals(totals)['adjustmentType'], 'surcharge');
  });
});

describe('legacyXml', () => {
  it('is empty when the body has nothing for it', () => {
    assert.deepEqual(legacyXml(body(), company), { ok: true, xml: null });
  });

  it('writes the transport of a delivery note with the names of the electronic invoice, leaving out what is not filled in', () => {
    const transport = {
      carrier: { countryCode: 'IT', vatNumber: '01111111111', taxCode: 'RSSMRA80A01H501U', companyName: 'Corriere', firstName: 'N', lastName: 'L', title: 'Sig', eori: 'IT1234567890123', licenseNumber: 'L1' },
      means: 'Furgone',
      reason: 'Vendita',
      packages: 2,
      description: 'Scatole',
      weightUnit: 'KG',
      grossWeight: 12.5,
      netWeight: 11,
      pickupAt: '2026-06-15T10:00:00',
      startDate: '2026-06-16',
      deliveryTerms: 'EXW',
      deliveryAddress: { street: 'Via Roma', streetNumber: '1', postcode: '00100', city: 'Roma', province: 'RM', country: 'IT' },
      deliveredAt: '2026-06-16T08:00:00',
    };
    const result = legacyXml(body({ type: 'delivery', transport }), company);
    assert.ok(result.ok);
    assert.deepEqual(result.xml, {
      FatturaElettronicaBody: {
        DatiGenerali: {
          DatiTrasporto: {
            DatiAnagraficiVettore: {
              IdFiscaleIVA: { IdPaese: 'IT', IdCodice: '01111111111' },
              CodiceFiscale: 'RSSMRA80A01H501U',
              Anagrafica: { Denominazione: 'Corriere', Nome: 'N', Cognome: 'L', Titolo: 'Sig', CodEORI: 'IT1234567890123' },
              NumeroLicenzaGuida: 'L1',
            },
            MezzoTrasporto: 'Furgone',
            CausaleTrasporto: 'Vendita',
            NumeroColli: 2,
            Descrizione: 'Scatole',
            UnitaMisuraPeso: 'KG',
            PesoLordo: 12.5,
            PesoNetto: 11,
            DataOraRitiro: '2026-06-15T10:00:00',
            DataInizioTrasporto: '2026-06-16',
            TipoResa: 'EXW',
            IndirizzoResa: { Indirizzo: 'Via Roma', NumeroCivico: '1', CAP: '00100', Comune: 'Roma', Provincia: 'RM', Nazione: 'IT' },
            DataOraConsegna: '2026-06-16T08:00:00',
          },
        },
      },
    });
    // Empty blocks are not written; a carrier with a name only has no VAT identification.
    assert.deepEqual(legacyXml(body({ type: 'delivery', transport: {} }), company), { ok: true, xml: null });
    assert.deepEqual(legacyXml(body({ type: 'delivery', transport: { carrier: {}, deliveryAddress: {} } }), company), { ok: true, xml: null });
    const named = legacyXml(body({ type: 'delivery', transport: { carrier: { companyName: 'Solo' } } }), company);
    assert.ok(named.ok);
    assert.deepEqual(named.xml, { FatturaElettronicaBody: { DatiGenerali: { DatiTrasporto: { DatiAnagraficiVettore: { Anagrafica: { Denominazione: 'Solo' } } } } } });
  });

  it('writes the purchase order, the type of the adjustment and the payments with the bank data of the company only', () => {
    const result = legacyXml(
      body({
        type: 'proforma',
        discountPercentage: 5,
        purchaseOrder: { reference: 'ORD-1', date: '2026-06-01', cup: 'CUP', cig: 'CIG' },
        payments: { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-07-01', amount: 10, iban: 'IT60X0542811101000000123456' }, { method: 'MP01' }] },
      }),
      company,
    );
    assert.ok(result.ok);
    assert.deepEqual(result.xml, {
      FatturaElettronicaBody: {
        DatiGenerali: {
          DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: 'SC' } },
          DatiOrdineAcquisto: { IdDocumento: 'ORD-1', Data: '2026-06-01', CodiceCUP: 'CUP', CodiceCIG: 'CIG' },
        },
        DatiPagamento: {
          CondizioniPagamento: 'TP02',
          DettaglioPagamento: [
            { Beneficiario: 'Bar Esempio', ModalitaPagamento: 'MP05', DataScadenzaPagamento: '2026-07-01', ImportoPagamento: 10, IBAN: 'IT60X0542811101000000123456', IstitutoFinanziario: 'Banca', ABI: '05428', CAB: '11101', BIC: 'BLOPIT22' },
            { Beneficiario: 'Bar Esempio', ModalitaPagamento: 'MP01' },
          ],
        },
      },
    });
    const surcharge = legacyXml(body({ surchargePercentage: 3 }), { name: undefined, banks: undefined });
    assert.ok(surcharge.ok);
    assert.deepEqual(surcharge.xml, { FatturaElettronicaBody: { DatiGenerali: { DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: 'MG' } } } } });
    // The beneficiary of a company with no name is empty, and a payment with no bank data keeps only what the user said.
    const nameless = legacyXml(body({ payments: { conditions: 'TP01', details: [{ method: 'MP01' }] } }), {});
    assert.ok(nameless.ok);
    assert.deepEqual(nameless.xml, { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: 'TP01', DettaglioPagamento: [{ Beneficiario: '', ModalitaPagamento: 'MP01' }] } } });
    assert.deepEqual(legacyXml(body({ discountPercentage: 0 }), company), { ok: true, xml: null });
    const conditionsOnly = legacyXml(body({ payments: { conditions: 'TP01' } }), company);
    assert.ok(conditionsOnly.ok);
    assert.deepEqual(conditionsOnly.xml, { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: 'TP01' } } });
  });

  it('refuses an IBAN the company does not have, whatever the case or the spaces, and names every payment at fault', () => {
    const refused = legacyXml(body({ payments: { conditions: 'TP02', details: [{ method: 'MP05', iban: 'IT28W8000000292100645211208' }, { method: 'MP05', iban: 'IT60X0542811101000000123456' }, { method: 'MP05', iban: 'DE89370400440532013000' }] } }), company);
    assert.deepEqual(refused, { ok: false, problems: [{ field: 'payments.details.0.iban', issue: 'incorrect' }, { field: 'payments.details.2.iban', issue: 'incorrect' }] });
  });
});

describe('counterpartCopy', () => {
  it('drops the price list of the contact and keeps the rest', () => {
    assert.deepEqual(counterpartCopy({ _id: ID, name: 'Mario', listId: 'pl1' }), { _id: ID, name: 'Mario' });
  });
});

describe('the documents the engine writes, read by the electronic invoice mapper', () => {
  /** The summary of the invoice the record would give: `[rate, nature, taxable, tax]`. */
  function invoiceSummary(output: ReturnType<typeof calculated>, discountLines: boolean, adjustment: CalcInput['adjustment']): string[][] {
    const record = withValues(baseRecord(), {
      records: legacyRecords(output.lines).map((line) => ({ ...line, name: line['name'] })),
      'company.settings.global.discountLines': discountLines,
      ...legacyTotals(output.totals),
      'counterpart.fattura_elettronica.formato_trasmissione': 'FPR12',
      ...(adjustment === null ? {} : { XML: { FatturaElettronicaBody: { DatiGenerali: { DatiGeneraliDocumento: { ScontoMaggiorazione: { Tipo: adjustment.type === 'discount' ? 'SC' : 'MG' } } } } } }),
    });
    const result = mapQueueRecord(JSON.parse(JSON.stringify(record)), { transmitter: { IdPaese: 'IT', IdCodice: '01234567890' } });
    assert.ok(result.ok, JSON.stringify(result, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value)));
    const goods = result.model.FatturaElettronicaBody.DatiBeniServizi;
    assert.ok('DatiRiepilogo' in goods);
    return goods.DatiRiepilogo.map((row) => [formatDecimal(row.AliquotaIVA, 2, 2), row.Natura ?? '', formatDecimal(row.ImponibileImporto, 2, 2), formatDecimal(row.Imposta, 2, 2)]);
  }
  const expected = (output: ReturnType<typeof calculated>): string[][] =>
    output.summary.map((row) => [row.taxRate.toFixed(2), row.taxNature ?? '', row.taxable.toFixed(2), row.tax.toFixed(2)]);

  for (const discountLines of [false, true]) {
    for (const adjustment of [null, { type: 'discount' as const, percentage: 10 }, { type: 'surcharge' as const, percentage: 3.5 }]) {
      it(`has the summary of the engine (${adjustment === null ? 'no adjustment' : `${adjustment.type} ${String(adjustment.percentage)}%`}, discount on the lines ${discountLines ? 'on' : 'off'})`, () => {
        const output = calculated({ adjustment, discountLines });
        assert.deepEqual(
          invoiceSummary(output, discountLines, adjustment).sort(),
          expected(output).sort(),
        );
      });
    }
  }

  it('has the summary of the engine for a discount of one hundred percent whose percentage of the lines is one cent above the summaries', () => {
    const adjustment = { type: 'discount' as const, percentage: 100 };
    const output = calculated({ adjustment, lines: [{ name: 'Uno', net: 1.004, taxId: 't22', qt: 1 }, { name: 'Due', net: 1.004, taxId: 't10', qt: 1 }] });
    assert.deepEqual(invoiceSummary(output, false, adjustment).sort(), expected(output).sort());
    assert.deepEqual(expected(output).map((row) => row[2]), ['0.00', '0.00']);
  });
});
