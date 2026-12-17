import type { Document } from 'mongodb';
import { bankOf, normalIban } from '../sales/sales.invoice.xml.ts';
import type { CalcLine, CalcProblem, CalcTotals } from './documents.calc.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/**
 * The shape the documents written by hand have in the database: the one of the legacy `doc3` (`records[]`, the totals, the `XML` block the electronic invoice reads), so that the legacy clients, the XML mapper of the shared FatturaPA package and the readers of this
 * backend all understand a document whoever wrote it. Nothing here calculates: the amounts come from the engine (`documents.calc.ts`); this module only gives them the legacy names, and the optional blocks of the body the names of the FatturaPA (`DatiTrasporto`,
 * `DatiPagamento`, `DatiOrdineAcquisto`).
 *
 * @module
 */

/** A list of the keys of an object that are not `undefined`, kept in the order given (an absent optional value is never written, not even as `null`). */
function defined(entries: Readonly<Record<string, unknown>>): Document {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
}

/** An object with no keys left is `undefined`, so it is not written. */
const nonEmpty = (value: Document): Document | undefined => (Object.keys(value).length === 0 ? undefined : value);

/**
 * The `records[]` of the document in the names of the legacy: the quantity as `qt`, the unit prices as `price` (with `taxData`) and the amounts as `calculated`. A product line also carries what the stock movements and the prints read (the code, the categories, the
 * department, `availability.warehouse`, the kit components, the unit of load); a free line is marked `freeProduct`. `qtLoad` is the quantity in the unit of load of an order that uses it.
 *
 * @param lines The lines the engine calculated.
 * @returns One record per line, in the order of the request.
 */
export function legacyRecords(lines: readonly CalcLine[]): Document[] {
  return lines.map((line) => {
    const { product } = line;
    const price = defined({
      price: line.price.price,
      taxed: line.price.taxed,
      tax: line.price.tax,
      discount: line.price.discount,
      listId: line.price.listId ?? undefined,
      currency: line.price.currency ?? undefined,
      taxData: defined({ id: line.price.taxData.id ?? undefined, value: line.price.taxData.value, natura: line.price.taxData.natura ?? undefined, description: line.price.taxData.description ?? undefined, department: line.price.taxData.department ?? undefined }),
    });
    const common = {
      ...(line.xml === undefined ? {} : { XML: line.xml }),
      timestampId: line.timestampId ?? undefined,
      name: line.name,
      qt: line.quantity,
      price,
      calculated: line.calculated,
    };
    if (product === null) {
      return defined({ ...common, freeProduct: true });
    }
    return defined({
      _id: product.id,
      code: product.code ?? undefined,
      type: product.type ?? undefined,
      categories: product.categories ?? undefined,
      departmentId: product.departmentId ?? undefined,
      ...common,
      freeProduct: false,
      availability: { warehouse: product.warehouse },
      bundleProducts: product.bundleProducts.length === 0 ? undefined : product.bundleProducts.map((component) => ({ _id: component._id, quantity: component.quantity, waste: component.waste })),
      qtLoad: line.loadQuantity ?? undefined,
      measureConversionRatio: line.conversionRatio ?? undefined,
      measureLoad: line.loadQuantity === null ? undefined : (product.loadUnit ?? undefined),
      // The lot and the serial numbers of the goods (step LT3), as a snapshot: what a credit note takes back and the electronic invoice may cite.
      lot: line.lot,
      serials: line.serials === undefined ? undefined : [...line.serials],
    });
  });
}

/**
 * The totals of the document in the names of the legacy (`totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total`, `adjustmentType`, `discountPercentage`, `discountValue`), as numbers. The legacy field `totalLastPrices` is not
 * one of them: it is a number the legacy always writes (`0` unless a client sends one, and nothing of the legacy computes it) and the print of a supplier order shows `NaN` without it, so the creation of every document writes `0` (the replacement keeps the stored one).
 *
 * @param totals The totals the engine calculated.
 */
export function legacyTotals(totals: CalcTotals): Document {
  return {
    totalTaxableWithoutDiscount: totals.totalTaxableWithoutDiscount,
    totalTaxable: totals.totalTaxable,
    totalTax: totals.totalTax,
    totalWithoutDiscount: totals.totalWithoutDiscount,
    total: totals.total,
    adjustmentType: totals.adjustmentType,
    discountPercentage: totals.discountPercentage,
    discountValue: totals.discountValue,
  };
}

/** The carrier of a transport as the FatturaPA writes it (`DatiAnagraficiVettore`). */
function carrierOf(carrier: NonNullable<NonNullable<DocumentBody['transport']>['carrier']>): Document | undefined {
  return nonEmpty(
    defined({
      IdFiscaleIVA: carrier.countryCode === undefined || carrier.vatNumber === undefined ? undefined : { IdPaese: carrier.countryCode, IdCodice: carrier.vatNumber },
      CodiceFiscale: carrier.taxCode,
      Anagrafica: nonEmpty(defined({ Denominazione: carrier.companyName, Nome: carrier.firstName, Cognome: carrier.lastName, Titolo: carrier.title, CodEORI: carrier.eori })),
      NumeroLicenzaGuida: carrier.licenseNumber,
    }),
  );
}

/** The transport of a delivery note as the FatturaPA writes it (`DatiTrasporto`); `undefined` when nothing was filled in. */
function transportOf(transport: NonNullable<DocumentBody['transport']>): Document | undefined {
  const address = transport.deliveryAddress;
  return nonEmpty(
    defined({
      DatiAnagraficiVettore: transport.carrier === undefined ? undefined : carrierOf(transport.carrier),
      MezzoTrasporto: transport.means,
      CausaleTrasporto: transport.reason,
      NumeroColli: transport.packages,
      Descrizione: transport.description,
      UnitaMisuraPeso: transport.weightUnit,
      PesoLordo: transport.grossWeight,
      PesoNetto: transport.netWeight,
      DataOraRitiro: transport.pickupAt,
      DataInizioTrasporto: transport.startDate,
      TipoResa: transport.deliveryTerms,
      IndirizzoResa:
        address === undefined ? undefined : nonEmpty(defined({ Indirizzo: address.street, NumeroCivico: address.streetNumber, CAP: address.postcode, Comune: address.city, Provincia: address.province, Nazione: address.country })),
      DataOraConsegna: transport.deliveredAt,
    }),
  );
}

/** The result of building the `XML` block: the block (`null` when the body has nothing for it), or the problems of the request. */
export type LegacyXmlResult = { readonly ok: true; readonly xml: Document | null } | { readonly ok: false; readonly problems: readonly CalcProblem[] };

/**
 * The `XML` block of the document (`XML.FatturaElettronicaBody`) from the optional blocks of the body: `DatiGenerali.DatiTrasporto` of a delivery note, `DatiGenerali.DatiOrdineAcquisto` of a pro forma invoice, `DatiPagamento` of an estimate, a pro forma invoice or a customer order,
 * and the type of the discount or surcharge on the document (`SC` or `MG`). The bank data of a payment are **never** the client's: the IBAN must be one of the banks of the company, and the institute, the ABI, the CAB and the BIC are the ones of that bank, the beneficiary
 * the name of the company. The block is `null` when the body has nothing for it: the writers of the documents add the payment block the legacy reads with no guard (`withPaymentBlock`).
 *
 * @param body The validated body.
 * @param company The copy of the company, as read from the database (its `name` and `banks`).
 * @returns The block, or `payments.details.N.iban` `incorrect` for an IBAN the company does not have.
 */
export function legacyXml(body: DocumentBody, company: Document): LegacyXmlResult {
  const problems: CalcProblem[] = [];
  const details: Document[] = [];
  (body.payments?.details ?? []).forEach((detail, index) => {
    const bank = detail.iban === undefined ? undefined : bankOf(company, normalIban(detail.iban));
    if (detail.iban !== undefined && bank === undefined) {
      problems.push({ field: `payments.details.${String(index)}.iban`, issue: 'incorrect' });
      return;
    }
    details.push({
      Beneficiario: String(company['name'] ?? '').slice(0, 200),
      ...defined({ ModalitaPagamento: detail.method, DataScadenzaPagamento: detail.dueDate, ImportoPagamento: detail.amount }),
      ...bank,
    });
  });
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const order = body.purchaseOrder;
  const adjustment = body.discountPercentage !== undefined && body.discountPercentage > 0 ? 'SC' : body.surchargePercentage !== undefined && body.surchargePercentage > 0 ? 'MG' : undefined;
  const general = nonEmpty(
    defined({
      DatiGeneraliDocumento: adjustment === undefined ? undefined : { ScontoMaggiorazione: { Tipo: adjustment } },
      DatiOrdineAcquisto: order === undefined ? undefined : defined({ IdDocumento: order.reference, Data: order.date, CodiceCUP: order.cup, CodiceCIG: order.cig }),
      DatiTrasporto: body.transport === undefined ? undefined : transportOf(body.transport),
    }),
  );
  const payment = body.payments === undefined ? undefined : defined({ CondizioniPagamento: body.payments.conditions, DettaglioPagamento: details.length === 0 ? undefined : details });
  const kept = nonEmpty(defined({ DatiGenerali: general, DatiPagamento: payment }));
  return { ok: true, xml: kept === undefined ? null : { FatturaElettronicaBody: kept } };
}

/**
 * The copy of the contact a document keeps as its `counterpart`: the contact as read with the fixed projection of the invoices, without the `listId` (the price list of the contact, which the calculation used and the document does not keep) and without the `customer` and `supplier` flags (which the check of the type of document used).
 *
 * @param contact The contact as read.
 */
export function counterpartCopy(contact: Document): Document {
  return Object.fromEntries(Object.entries(contact).filter(([key]) => key !== 'listId' && key !== 'customer' && key !== 'supplier'));
}
