import type { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { round2 } from '../loyalty/loyalty.compute.ts';
import { FLOOD_CLOUD_VERSION } from '../sales/sales.document.ts';
import type { StockLine } from '../stock/stock.resolve.ts';
import type { StockTarget } from '../stock/stock.service.ts';
import type { CalcProduct } from './documents.calc.ts';
import type { MatchBy } from './documents.passive.match.ts';
import type { ParsedPassiveInvoice, PassiveId, PassiveLine } from './documents.passive.parse.ts';
import { PASSIVE_DOCUMENT_TYPE } from './documents.passive.schemas.ts';

import { trackingLineFields } from './documents.tracking.ts';
import type { LineTracking } from './documents.tracking.ts';
/**
 * What a passive invoice is made of in the database (`doc/Tasks.md` step DOC6): the fields of the legacy `doc3` the other documents have (so the detail, the list and the legacy readers understand it), the `floodCloud.passive` container, the key that detects a
 * duplicate and the stock target of the goods. The figures are **the supplier's**: nothing is recalculated; a line keeps its unit price, its quantity and its total, and the discount of the line is derived from them. Nothing here reads or writes the database.
 *
 * @module
 */

/** How the user or the server matched a line: `manual` is the choice of the user that is not the proposal. */
export type MatchSource = MatchBy | 'manual';

/** The product a line was matched to, with how. */
export interface LineChoice {
  readonly product: CalcProduct;
  readonly by: MatchSource;
}

/** Eight decimals, as the calculation of the other documents rounds. */
const round8 = (value: number): number => Math.round(value * 1e8) / 1e8 + 0;

/** The identity of a supplier as a text: the VAT number with its country, else the tax code. */
export const supplierKeyOf = (id: PassiveId): string => (id.vatNumber === null ? (id.taxCode ?? '') : `${id.country ?? ''}${id.vatNumber}`).toUpperCase();

/**
 * The key two passive invoices share when they are the same: the company that received it, the supplier, the number the supplier gave it (as written, upper case) and the year of its date. It is stored with a unique index, so two uploads at the same moment cannot both win.
 *
 * @param companyId The company of the group the invoice is addressed to.
 * @param invoice The invoice read from the file.
 */
export const duplicateKeyOf = (companyId: ObjectId, invoice: ParsedPassiveInvoice): string => `${companyId.toHexString()}|${supplierKeyOf(invoice.supplier.id)}|${invoice.number.toUpperCase()}|${invoice.date.slice(0, 4)}`;

/** The discount of a line as a percentage, derived from the supplier's figures: what the total is below the quantity times the unit price (never negative, four decimals). */
function discountOf(line: PassiveLine): number {
  const gross = line.quantity * line.unitPrice;
  return gross <= 0 ? 0 : Math.max(0, Math.round((1 - line.netTotal / gross) * 1e6) / 1e4) + 0;
}

/** The codes of the line as the `XML` of a record keeps them (`CodiceArticolo`). */
const codesOf = (line: PassiveLine): Document[] => line.codes.map((code) => ({ CodiceTipo: code.type ?? '', CodiceValore: code.value }));

/**
 * The `records[]` of the document, in the names of the legacy: a matched line carries the product (id, code, type, categories, department, `availability.warehouse`), a free line is marked `freeProduct`; both keep the description of the supplier as the name, its quantity,
 * its price and the amounts as the supplier gave them.
 *
 * @param lines The lines of the invoice.
 * @param choices The product of each line, by position, `undefined` or absent for a free line.
 */
export function passiveRecordsOf(lines: readonly PassiveLine[], choices: ReadonlyMap<number, LineChoice>): Document[] {
  return lines.map((line): Document => {
    const product = choices.get(line.index)?.product ?? null;
    const factor = 1 + line.taxRate / 100;
    const discount = discountOf(line);
    const perQuantity = line.quantity > 0 ? round8(line.netTotal / line.quantity) : 0;
    const gross = round8(line.netTotal * factor);
    const price = {
      price: line.unitPrice,
      taxed: round8(line.unitPrice * factor),
      tax: line.taxRate,
      discount,
      taxData: { value: line.taxRate, ...(line.taxNature === null ? {} : { natura: line.taxNature }) },
    };
    const calculated = {
      et: { discounted: round8(line.netTotal), perQt: line.unitPrice, discountedPerQt: perQuantity },
      it: { price: price.taxed, discounted: gross, perQt: price.taxed, discountedPerQt: line.quantity > 0 ? round8(gross / line.quantity) : 0 },
      taxValue: round8(gross - line.netTotal),
    };
    const common = {
      XML: { NumeroLinea: line.number ?? line.index + 1, ...(line.unit === null ? {} : { UnitaMisura: line.unit }), ...(line.codes.length === 0 ? {} : { CodiceArticolo: codesOf(line) }) },
      name: { it: line.description },
      qt: line.quantity,
      price,
      calculated,
    };
    return product === null
      ? { ...common, freeProduct: true }
      : {
          _id: product.id,
          ...(product.code === undefined || product.code === null ? {} : { code: product.code }),
          ...(product.type === undefined || product.type === null ? {} : { type: product.type }),
          ...(product.categories === undefined || product.categories === null ? {} : { categories: product.categories }),
          ...(product.departmentId === undefined || product.departmentId === null ? {} : { departmentId: product.departmentId }),
          ...common,
          freeProduct: false,
          availability: { warehouse: product.warehouse },
        };
  });
}

/** The totals of the document in the names of the legacy, as the supplier stated them. */
export function passiveTotalsOf(invoice: ParsedPassiveInvoice): Document {
  const { adjustment, totals } = invoice;
  return {
    totalTaxableWithoutDiscount: totals.taxable,
    totalTaxable: totals.taxable,
    totalTax: totals.tax,
    totalWithoutDiscount: round2(totals.taxable + totals.tax),
    total: totals.total,
    adjustmentType: adjustment?.type ?? null,
    discountPercentage: adjustment?.percentage ?? 0,
    discountValue: adjustment?.amount ?? 0,
  };
}

/** The `XML` block of the document (`XML.FatturaElettronicaBody`) the detail reads: the document, the summary of the tax and the payments, in the names of the FatturaPA. */
export function passiveXmlOf(invoice: ParsedPassiveInvoice): Document {
  const details = invoice.payments.details.map(
    (payment): Document => ({
      ...(payment.beneficiary === null ? {} : { Beneficiario: payment.beneficiary }),
      ...(payment.method === null ? {} : { ModalitaPagamento: payment.method }),
      ...(payment.dueDate === null ? {} : { DataScadenzaPagamento: payment.dueDate }),
      ...(payment.amount === null ? {} : { ImportoPagamento: payment.amount }),
      ...(payment.iban === null ? {} : { IBAN: payment.iban }),
    }),
  );
  return {
    FatturaElettronicaBody: {
      DatiGenerali: { DatiGeneraliDocumento: { TipoDocumento: invoice.documentType, Divisa: invoice.currency, Data: invoice.date, Numero: invoice.number, ...(invoice.causes.length === 0 ? {} : { Causale: [...invoice.causes] }) } },
      DatiBeniServizi: {
        DatiRiepilogo: invoice.summary.map(
          (row): Document => ({
            AliquotaIVA: row.taxRate,
            ...(row.taxNature === null ? {} : { Natura: row.taxNature }),
            ImponibileImporto: row.taxable,
            Imposta: row.tax,
            ...(row.exigibility === null ? {} : { EsigibilitaIVA: row.exigibility }),
            ...(row.reference === null ? {} : { RiferimentoNormativo: row.reference }),
          }),
        ),
      },
      DatiPagamento: { ...(invoice.payments.conditions === null ? {} : { CondizioniPagamento: invoice.payments.conditions }), ...(details.length === 0 ? {} : { DettaglioPagamento: details }) },
    },
  };
}

/** What `floodCloud.passive` keeps of a document: how it was read, which file it came from, what was matched and what was loaded. */
export interface PassiveContainerInput {
  readonly invoice: ParsedPassiveInvoice;
  readonly key: string;
  readonly kind: 'xml' | 'p7m';
  readonly signature: 'none' | 'notVerified';
  readonly fileId: ObjectId;
  readonly sha256: string;
  readonly size: number;
  readonly choices: ReadonlyMap<number, LineChoice>;
  readonly stockLoaded: boolean;
  /** The contact created from the file, `null` when the supplier already existed. */
  readonly supplierCreatedId: ObjectId | null;
}

/** The `floodCloud.passive` container of a document. */
export function passiveContainerOf(input: PassiveContainerInput): Document {
  const { invoice } = input;
  return {
    v: FLOOD_CLOUD_VERSION,
    key: input.key,
    supplierKey: supplierKeyOf(invoice.supplier.id),
    number: invoice.number,
    year: Number(invoice.date.slice(0, 4)),
    kind: input.kind,
    signature: input.signature,
    documentType: invoice.documentType,
    fileId: input.fileId,
    sha256: input.sha256,
    size: input.size,
    stockLoaded: input.stockLoaded,
    matches: [...input.choices.entries()].sort(([a], [b]) => a - b).map(([line, choice]) => ({ line, productId: choice.product.id, by: choice.by })),
    supplierCreated: input.supplierCreatedId,
    issues: invoice.issues.map((issue) => ({ field: issue.field, code: issue.code, severity: issue.severity })),
  };
}

/** The date of the document as it is stored: midnight UTC of the date of the file. */
export const passiveDateOf = (invoice: ParsedPassiveInvoice): Date => new Date(`${invoice.date}T00:00:00.000Z`);

/**
 * The state the warehouse must be in for a passive invoice: one line for each matched line with a quantity, the goods come in (`load`) or, for a credit note of the supplier (`TD04`), go out (`unload`), with the document as the reference of the movements.
 * `null` when no line moves anything.
 *
 * @param invoice The invoice read from the file.
 * @param choices The matched lines.
 * @param place Where and with which rule the goods move.
 * @param tracking The lots and serial numbers the user named for the lines, by position in the file (step LT3); the load is judged as a manual one.
 */
export function passiveStockTargetOf(invoice: ParsedPassiveInvoice, choices: ReadonlyMap<number, LineChoice>, place: { readonly companyId: ObjectId; readonly placeId: ObjectId; readonly storageId: ObjectId | null; readonly ruleId: string | null }, tracking: ReadonlyMap<number, LineTracking> = new Map()): StockTarget | null {
  const moved: StockLine[] = invoice.lines.flatMap((line) => {
    const choice = choices.get(line.index);
    return choice === undefined || line.quantity <= 0 ? [] : [{ productId: choice.product.id.toHexString(), quantity: line.quantity, unit: 'sale' as const, ...trackingLineFields(tracking.get(line.index)) }];
  });
  if (moved.length === 0) {
    return null;
  }
  const returned = invoice.documentType === 'TD04';
  return {
    companyId: place.companyId,
    placeId: place.placeId,
    date: passiveDateOf(invoice),
    unload: returned ? moved : [],
    load: returned ? [] : moved,
    ...(place.storageId === null ? {} : { storageId: place.storageId }),
    ...(place.ruleId === null ? {} : { ruleId: place.ruleId }),
    strict: true,
    reference: { type: PASSIVE_DOCUMENT_TYPE, date: passiveDateOf(invoice), number: invoice.number },
  };
}
