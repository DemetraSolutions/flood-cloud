import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { dateOf } from '../groups/catalogs/kit.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { amountOf, idOf, integerOf, listOf, localizedOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { isFiscalType } from './documents.filters.ts';
import type { QueueError } from './documents.queue.ts';
import type { DocumentActions } from './documents.send.rules.ts';
import type { DocumentIssue } from './documents.xml.ts';

/** The type of the passive invoices (`documents.passive.schemas.ts` names it too; the mapper does not import that module, which imports the parsers). */
const PASSIVE_TYPE = 'passive-invoice';

/** Most product lines the detail of a document shows. */
export const DOCUMENT_MAX_LINES = 500;

/** Longest note of a document shown. */
const MAX_NOTE_LENGTH = 2000;

/** Most purchase orders, payment details and credit notes the detail shows of each. */
const MAX_LISTED = 20;

/** An amount rounded to two decimals, with no negative zero. */
const rounded = (value: number): number => Math.round(value * 100) / 100 + 0;

/** The fields the table reads of a document: nothing of the lines, the XML or the personal data of the customer beyond his name. */
export const ROW_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  type: 1,
  number: 1,
  prefixSuffix: 1,
  date: 1,
  'fattura_elettronica.tipo': 1,
  companyId: 1,
  'company.name': 1,
  'company.invoicesPS': 1,
  placeId: 1,
  userId: 1,
  'counterpart._id': 1,
  'counterpart.name': 1,
  'counterpart.surname': 1,
  'counterpart.companyName': 1,
  totalTaxable: 1,
  totalTax: 1,
  total: 1,
  sendStatus: 1,
  toDocumentId: 1,
  status: 1,
  downloaded: 1,
  movementCreated: 1,
});

/** What an indicator of a document says; `null` when the indicator does not exist for the type of the document. */
export interface DocumentFlags {
  /** An invoice that a credit note corrects. */
  readonly hasCreditNote: boolean | null;
  /** A delivery note, an estimate or a pro forma invoice that an invoice gathered or converted. */
  readonly invoiced: boolean | null;
  /** The state (1 to 12) of a customer order. */
  readonly orderStatus: number | null;
  /** The supplier order was exported for the supplier (the Logista file). */
  readonly downloaded: boolean | null;
  /** The warehouse movement of a supplier order was made. */
  readonly movementCreated: boolean | null;
  /** The send queue holds an error for the document (a fiscal document only). */
  readonly queueError: boolean | null;
}

/** One row of the documents table. */
export interface DocumentRow {
  readonly id: string;
  readonly type: string;
  readonly number: number | null;
  /** The sectional, `null` when the document has none. */
  readonly prefixSuffix: string | null;
  /** The number as the legacy showed it: the sectional before or after the number, as the company says. */
  readonly displayNumber: string | null;
  readonly date: string | null;
  /** The type of electronic document (`TD01`…) of an invoice. */
  readonly documentType: string | null;
  readonly company: { readonly id: string | null; readonly name: string | null };
  readonly placeId: string | null;
  readonly operator: { readonly id: string; readonly name: string } | null;
  readonly customer: { readonly id: string | null; readonly displayName: string | null } | null;
  readonly taxable: number;
  readonly tax: number;
  readonly total: number;
  readonly sendStatus: string | null;
  readonly flags: DocumentFlags;
}

/** A stored boolean flag: `true` only for `true`. */
const flagOf = (raw: unknown): boolean => raw === true;

/** The name of the customer a document keeps in its copy of him: the company name, else the first name and the surname, in clear (the legacy encrypted texts are never shown). */
function customerNameOf(counterpart: Document | null): string | null {
  return displayNameOf(clearText(counterpart?.['companyName']), clearText(counterpart?.['name']), clearText(counterpart?.['surname']));
}

/** The indicators of a document of a type. */
function flagsOf(type: string, document: Document, queueError: boolean): DocumentFlags {
  const toDocumentId: unknown = document['toDocumentId'];
  return {
    hasCreditNote: type === 'invoice' ? toDocumentId !== undefined && toDocumentId !== null && toDocumentId !== '' : null,
    invoiced: type === 'delivery' || type === 'estimate' || type === 'proforma' ? document['status'] === 'invoiced' : null,
    orderStatus: type === 'customer-order' ? integerOf(document['status']) : null,
    downloaded: type === 'order' ? flagOf(document['downloaded']) : null,
    movementCreated: type === 'order' ? flagOf(document['movementCreated']) : null,
    queueError: isFiscalType(type) ? queueError : null,
  };
}

/** The ids a list of the `metadata` of a document holds, as the hexadecimal texts they are (anything else is left out), at most 100. */
const idsOf = (raw: unknown): string[] => (Array.isArray(raw) ? (raw as unknown[]).flatMap((value) => idOf(value) ?? []).slice(0, 100) : []);

/**
 * The sales an invoice gathered, from its `metadata` (`unpaidIds` is the legacy name): the hexadecimal ids, at most 100. Only an invoice has them. The service reads which of them are not fiscal ({@link DetailExtras.hiddenSaleIds}).
 *
 * @param document The stored document.
 * @returns The ids, in the order the invoice kept them.
 */
export function gatheredSaleIdsOf(document: Document): string[] {
  return document['type'] === 'invoice' ? idsOf((objectOf(document['metadata']) ?? {})['unpaidIds']) : [];
}

/**
 * What an invoice gathers or converts, from the `metadata` the invoice of a sale keeps. Only an invoice has it. The sales that are not fiscal (`hidden`) are left out: a summary invoice of the legacy could gather them, and without the UM mode the detail does not
 * reveal that they exist.
 */
function gatheredOf(type: string, document: Document, hidden: ReadonlySet<string>): DocumentGathered {
  const metadata = type === 'invoice' ? (objectOf(document['metadata']) ?? {}) : {};
  return { fromDocumentId: idOf(metadata['fromDocumentId']), deliveryIds: idsOf(metadata['deliveryIds']), saleIds: gatheredSaleIdsOf(document).filter((id) => !hidden.has(id)) };
}

/** The sectional of a document (`''` is none). */
const sectionalOf = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw.slice(0, 50) : null);

/** The number of a document, `null` when it has none. */
const numberOfDocument = (raw: unknown): number | null => integerOf(raw);

/**
 * Maps a document read with {@link ROW_PROJECTION} to its row, field by field: nothing of the stored data goes out that is not named here, and every value is checked for its type (a value of the wrong type is `null`, `0` for an amount).
 *
 * @param document The stored document.
 * @param operators The names of the operators of the page, by hexadecimal id.
 * @param queueErrors The documents of the page the send queue holds an error for, by hexadecimal id.
 */
export function documentRow(document: Document, operators: ReadonlyMap<string, string>, queueErrors: ReadonlySet<string>): DocumentRow {
  const type = document['type'] as string;
  const passive = type === PASSIVE_TYPE;
  const id = (document['_id'] as ObjectId).toHexString();
  const operatorId = idOf(document['userId']);
  const operatorName = operatorId === null ? undefined : operators.get(operatorId);
  const company = objectOf(document['company']);
  const counterpart = objectOf(document['counterpart']);
  const customerId = idOf(counterpart?.['_id']);
  const customerName = customerNameOf(counterpart);
  return {
    id,
    type,
    // The number of a passive invoice is the text the supplier gave it: it is shown as it is and is never a number of a series.
    number: passive ? null : numberOfDocument(document['number']),
    prefixSuffix: sectionalOf(document['prefixSuffix']),
    displayNumber: passive ? textOf(document['number'], 64) : displayNumber(document['number'], document['prefixSuffix'], company?.['invoicesPS']),
    date: dateOf(document['date']),
    documentType: type === 'invoice' || passive ? textOf(objectOf(document['fattura_elettronica'])?.['tipo'], 10) : null,
    company: { id: idOf(document['companyId']), name: textOf(company?.['name']) },
    placeId: idOf(document['placeId']),
    operator: operatorId === null || operatorName === undefined ? null : { id: operatorId, name: operatorName },
    customer: customerId === null && customerName === null ? null : { id: customerId, displayName: customerName },
    taxable: amountOf(document['totalTaxable']),
    tax: amountOf(document['totalTax']),
    total: amountOf(document['total']),
    sendStatus: isFiscalType(type) ? textOf(document['sendStatus'], 30) : null,
    flags: flagsOf(type, document, queueErrors.has(id)),
  };
}

/** The ids of the operators of some documents (the users who made them), without repeats. */
export function operatorIdsOf(documents: readonly Document[]): ObjectId[] {
  return [...new Map(documents.flatMap((document) => (document['userId'] instanceof ObjectId ? [[document['userId'].toHexString(), document['userId']] as const] : []))).values()];
}

/** A product line of a document as the detail shows it. */
export interface DocumentLine {
  readonly index: number;
  readonly productId: string | null;
  readonly code: string | null;
  /** The name in the language of the user, else the first one the line has. */
  readonly name: string | null;
  readonly quantity: number;
  /** The unit price without tax, before the discount of the line. */
  readonly netPrice: number;
  /** The unit price with tax, before the discount of the line. */
  readonly grossPrice: number;
  /** The rate of the tax, in percent. */
  readonly taxRate: number;
  /** The nature of a zero-rate operation (`N2.2`…), `null` when the line is taxed. */
  readonly taxNature: string | null;
  /** The discount of the line, a percentage. */
  readonly discount: number;
  /** The total of the line without tax, discount applied. */
  readonly netTotal: number;
  /** The total of the line with tax, discount applied. */
  readonly grossTotal: number;
  /** A line that is not a product of the catalog (a free line). */
  readonly free: boolean;
  /** The product of the line is a generic one in the catalog now (the write refuses the description of any other): its description is the user's and goes back in `name` of the line when the document is replaced (any other product has the one of the catalog). */
  readonly generic: boolean;
  /** The id of the tax rate of a free line (what `taxId` of the line takes when the document is replaced); `null` for a product line and for a line that kept none. */
  readonly taxId: string | null;
  /** The identifier the client gave the line (`timestampId` of the line when the document is replaced), `null` when it has none. */
  readonly timestampId: string | null;
  /** The lot the goods of the line are of (step LT3, what `lotId` of the line takes when the document is replaced); `null` for none. */
  readonly lot: { readonly id: string | null; readonly code: string | null; readonly expiry: string | null } | null;
  /** The serial numbers of the goods of the line (step LT3); empty for none. */
  readonly serials: readonly string[];
}

/** A product line of a document. */
function lineOf(raw: unknown, index: number, language: string | null, generics: ReadonlySet<string>): DocumentLine {
  const line = objectOf(raw);
  const price = objectOf(line?.['price']);
  const quantity = amountOf(line?.['qt']);
  const net = amountOf(price?.['price']);
  const gross = amountOf(price?.['taxed']);
  const discount = amountOf(price?.['discount']);
  const factor = quantity * (1 - discount / 100);
  const rawName: unknown = line?.['name'];
  const productId = idOf(line?.['_id']);
  return {
    index,
    productId,
    code: textOf(line?.['code'], 64),
    name: typeof rawName === 'string' ? textOf(rawName) : localizedOf(rawName, language),
    quantity,
    netPrice: net,
    grossPrice: gross,
    taxRate: amountOf(price?.['tax']),
    taxNature: textOf(objectOf(price?.['taxData'])?.['natura'], 10),
    discount,
    netTotal: rounded(net * factor),
    grossTotal: rounded(gross * factor),
    free: line?.['freeProduct'] === true || productId === null,
    generic: productId !== null && generics.has(productId),
    taxId: productId === null ? textOf(objectOf(price?.['taxData'])?.['id'], 64) : null,
    timestampId: textOf(line?.['timestampId'], 64),
    lot: lotOf(line?.['lot']),
    serials: (Array.isArray(line?.['serials']) ? (line['serials'] as unknown[]) : []).flatMap((serial) => (typeof serial === 'string' ? [serial.slice(0, 64)] : [])).slice(0, 300),
  };
}

/** The lot of a stored line as the detail shows it; `null` for none. */
function lotOf(raw: unknown): DocumentLine['lot'] {
  const lot = objectOf(raw);
  const view = { id: idOf(lot?.['id']), code: textOf(lot?.['code'], 64), expiry: dateOf(lot?.['expiry'])?.slice(0, 10) ?? null };
  return Object.values(view).every((value) => value === null) ? null : view;
}

/** The totals of a document, in the currency of the group. */
export interface DocumentTotals {
  readonly taxableWithoutDiscount: number;
  readonly taxable: number;
  readonly tax: number;
  readonly totalWithoutDiscount: number;
  readonly total: number;
  /** The discount (`discount`) or surcharge (`surcharge`) on the whole document, `null` when there is none. */
  readonly adjustmentType: string | null;
  readonly discountPercentage: number;
  readonly discountValue: number;
}

/** The customer of a document as its copy of him says it: the name and the data the invoice carries, never an e-mail, a telephone or a note. */
export interface DocumentCounterpart {
  readonly id: string | null;
  readonly displayName: string | null;
  readonly companyName: string | null;
  readonly name: string | null;
  readonly surname: string | null;
  /** The VAT number of a company. */
  readonly vatNumber: string | null;
  /** The tax code of a company. */
  readonly companyTaxCode: string | null;
  /** The tax code of a person. */
  readonly taxCode: string | null;
  readonly address: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  readonly countryCode: string | null;
  /** The code of the recipient (`codice destinatario`) and the certified e-mail of the customer, where his invoices go. */
  readonly recipientCode: string | null;
  readonly pec: string | null;
  /** The format of the electronic invoice (`FPR12` private, `FPA12` public administration). */
  readonly format: string | null;
}

/** The company that issued a document, as its copy says it. */
export interface DocumentCompany {
  readonly id: string | null;
  readonly name: string | null;
  readonly vatNumber: string | null;
  readonly taxCode: string | null;
  readonly address: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  /** Where the sectional goes in the number: before (`prefix`) or after (`suffix`) it. */
  readonly sectionalPosition: 'prefix' | 'suffix' | null;
}

/** One payment detail of the electronic invoice. */
export interface DocumentPayment {
  readonly beneficiary: string | null;
  /** The mode of payment (`MP01`…). */
  readonly method: string | null;
  readonly dueDate: string | null;
  readonly amount: number | null;
  readonly iban: string | null;
}

/** The data of the transport of a delivery note or of an invoice. */
export interface DocumentTransport {
  /** The name of the carrier, as a text to show. */
  readonly carrier: string | null;
  readonly means: string | null;
  readonly reason: string | null;
  readonly packages: number | null;
  readonly description: string | null;
  readonly grossWeight: number | null;
  readonly netWeight: number | null;
  readonly startedAt: string | null;
  readonly deliveredAt: string | null;
  readonly deliveryTerms: string | null;
  /** The transport in the shape the body of a replacement takes as `transport` (`carrier { countryCode, vatNumber, taxCode, companyName, firstName, lastName, title, eori, licenseNumber }`, `weightUnit`, `pickupAt`, `startDate`, `deliveryAddress`…): a field that is not filled in is absent; `null` when nothing is. */
  readonly body: Readonly<Record<string, unknown>> | null;
}

/** A purchase order the invoice refers to. */
export interface DocumentPurchaseOrder {
  readonly reference: string | null;
  readonly date: string | null;
  /** The code of the project (CUP) and of the tender (CIG). */
  readonly cup: string | null;
  readonly cig: string | null;
}

/** The blocks of the electronic invoice the user fills in the form, and the anomalies of its format. */
export interface DocumentXml {
  readonly paymentConditions: string | null;
  readonly payments: readonly DocumentPayment[];
  readonly transport: DocumentTransport | null;
  readonly purchaseOrders: readonly DocumentPurchaseOrder[];
  /** The invoice is subject to the split payment of the VAT. */
  readonly splitPayment: boolean;
  /** Whether the file can be built from the data of the document. A fiscal document only; `null` for the others. */
  readonly buildable: boolean | null;
  /** The anomalies of the format, errors first. `null` for a document that is not fiscal. */
  readonly issues: readonly DocumentIssue[] | null;
}

/** Another document a document is linked to. */
export interface DocumentLink {
  readonly id: string;
  readonly type: string;
  readonly number: number | null;
  readonly displayNumber: string | null;
  readonly date: string | null;
}

/** The links of a document with the others and with the sale it was made from. */
export interface DocumentLinks {
  /** The document it was made from (the invoice a credit note corrects), `null` when it has none or it is not visible. */
  readonly fromDocument: DocumentLink | null;
  /** The credit notes that correct it, at most {@link MAX_LISTED}. */
  readonly creditNotes: readonly DocumentLink[];
  /** The sale an invoice was made from. */
  readonly saleId: string | null;
  /** The invoice an estimate or a pro forma invoice was converted into (`toDocumentId`), `null` when it has none or the document is of another type. */
  readonly invoiceId: string | null;
  /** What an invoice gathers or converts (step DOC4b): the estimate or pro forma invoice, the delivery notes and the sales it was made from, by id (at most 100 of each, the ones the invoice kept). Empty for any other document. */
  readonly gathered: DocumentGathered;
}

/** What an invoice was made from, by id. */
export interface DocumentGathered {
  readonly fromDocumentId: string | null;
  readonly deliveryIds: readonly string[];
  readonly saleIds: readonly string[];
}

/** The state of sending of a fiscal document. */
export interface DocumentSend {
  readonly status: string | null;
  /** The progressive of the sending (`progressivo_invio`). */
  readonly progressive: string | null;
  /** The last error of the send queue: the code and the message of the provider, never its raw answer. */
  readonly lastError: QueueError | null;
}

/** What the detail of a passive invoice adds (step DOC6): how its file was read, what was matched and whether the goods were loaded. */
export interface DocumentPassive {
  /** The number the supplier gave the invoice, as written. */
  readonly supplierNumber: string | null;
  /** The kind of the original file: `xml`, or `p7m` for a signed one. */
  readonly kind: 'xml' | 'p7m' | null;
  /** `notVerified`: the signature of a `p7m` file is read and never verified; `none` for a plain file. */
  readonly signature: 'none' | 'notVerified' | null;
  /** The electronic type of the supplier's document (`TD01`…). */
  readonly documentType: string | null;
  /** The goods of the matched lines are in the warehouse. */
  readonly stockLoaded: boolean;
  /** The contact the registration created for the supplier, `null` when it existed. */
  readonly supplierCreatedId: string | null;
  readonly matches: readonly { readonly line: number; readonly productId: string | null; readonly by: string | null }[];
  /** What was wrong with the file without making it unusable. */
  readonly issues: readonly { readonly field: string; readonly code: string; readonly severity: 'error' | 'warning' }[];
  /** Whether the original file is kept (it can be downloaded). */
  readonly hasFile: boolean;
}

/** The passive section of a passive invoice, read tolerantly from `floodCloud.passive`. */
function passiveOf(document: Document): DocumentPassive {
  const kept = objectOf(objectOf(document['floodCloud'])?.['passive']);
  const kind = kept?.['kind'];
  const signature = kept?.['signature'];
  return {
    supplierNumber: textOf(document['number'], 64),
    kind: kind === 'xml' || kind === 'p7m' ? kind : null,
    signature: signature === 'none' || signature === 'notVerified' ? signature : null,
    documentType: textOf(kept?.['documentType'], 4),
    stockLoaded: kept?.['stockLoaded'] === true,
    supplierCreatedId: idOf(kept?.['supplierCreated']),
    matches: listOf(kept?.['matches'])
      .slice(0, DOCUMENT_MAX_LINES)
      .map((match) => {
        const item = objectOf(match);
        return { line: integerOf(item?.['line']) ?? 0, productId: idOf(item?.['productId']), by: textOf(item?.['by'], 20) };
      }),
    issues: listOf(kept?.['issues'])
      .slice(0, 50)
      .map((issue) => {
        const item = objectOf(issue);
        return { field: textOf(item?.['field'], 200) ?? '', code: textOf(item?.['code'], 40) ?? '', severity: item?.['severity'] === 'error' ? ('error' as const) : ('warning' as const) };
      }),
    hasFile: idOf(kept?.['fileId']) !== null,
  };
}

/** What a credit note of an invoice took back, in the shape the body of a replacement takes (`creditLines`, `loadStock`). */
export interface DocumentCredit {
  /** The lines of the invoice it takes back: the position of the line in the invoice (the `index` its detail shows) and the quantity credited. */
  readonly lines: readonly { readonly index: number; readonly qt: number; readonly serials?: readonly string[] }[];
  /** Whether the credited goods go back into the warehouse. */
  readonly loadStock: boolean;
}

/** The choices of a document the body of a replacement takes and the other fields of the detail do not show (`null` where the type of the document does not have them). */
export interface DocumentEdit {
  /** How the customer is treated (`customerType`). */
  readonly customerType: 'private' | 'company' | null;
  /** The price list the prices of the lines were taken from (`priceListId`). */
  readonly priceListId: string | null;
  /** The warehouse the goods were taken from or put in (`storageId`) and the rule of the movement (`warehouseRuleId`). */
  readonly storageId: string | null;
  readonly warehouseRuleId: string | null;
  /** A supplier order that counts in the unit of load (`useLoadMeasureUnit`); `null` for any other type. */
  readonly useLoadMeasureUnit: boolean | null;
}

/** A document as the detail shows it. */
export interface DocumentDetail extends Omit<DocumentRow, 'customer' | 'company' | 'flags' | 'sendStatus' | 'taxable' | 'tax' | 'total'> {
  readonly company: DocumentCompany;
  readonly counterpart: DocumentCounterpart | null;
  readonly lines: readonly DocumentLine[];
  /** More lines than {@link DOCUMENT_MAX_LINES}: the list is cut. */
  readonly linesTruncated: boolean;
  readonly totals: DocumentTotals;
  readonly xml: DocumentXml;
  readonly note: string | null;
  readonly links: DocumentLinks;
  /** The state of sending, `null` for a document that is not fiscal. */
  readonly send: DocumentSend | null;
  /** What the user may do with the document as it is now (step DOC4c), so the screen does not have to know the state machine of the sending; `null` for a document that is not fiscal. */
  readonly actions: DocumentActions | null;
  readonly flags: DocumentFlags;
  /** What only a passive invoice has; `null` for any other type. */
  readonly passive: DocumentPassive | null;
  /** What a credit note made here took back, to send again as `creditLines` and `loadStock`; `null` for any other document and for a credit note of the legacy, which kept no record of it. */
  readonly credit: DocumentCredit | null;
  /** The other choices a replacement takes (the detail of a document that can be edited gives back everything its body takes). */
  readonly edit: DocumentEdit;
}

/** The text of a stored value that may be personal: in clear, trimmed, `null` when empty. */
const personal = (raw: unknown): string | null => {
  const text = clearText(raw);
  return text === '' ? null : text;
};

/** A date of the stored blocks of the XML as the text it is shown as: a `Date` as ISO text, the text the XML holds (`2026-12-27`, `2026-11-27T15:30:00.000Z`) as it is, `null` for anything else. */
const isoOf = (raw: unknown): string | null => dateOf(raw) ?? (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(raw) ? raw : null);

function counterpartOf(raw: unknown): DocumentCounterpart | null {
  const counterpart = objectOf(raw);
  // `null` (a document written before) and `{}` (what the legacy and this backend write) both mean no customer.
  if (counterpart === null || Object.keys(counterpart).length === 0) {
    return null;
  }
  const electronic = objectOf(counterpart['fattura_elettronica']);
  return {
    id: idOf(counterpart['_id']),
    displayName: customerNameOf(counterpart),
    companyName: personal(counterpart['companyName']),
    name: personal(counterpart['name']),
    surname: personal(counterpart['surname']),
    vatNumber: personal(counterpart['companyCode']),
    companyTaxCode: personal(counterpart['companyCode2']),
    taxCode: personal(counterpart['code']),
    address: personal(counterpart['address']) ?? personal(counterpart['companyAddress']),
    postcode: personal(counterpart['postcode']) ?? personal(counterpart['companyPostcode']),
    city: personal(counterpart['city']) ?? personal(counterpart['companyCity']),
    countryCode: textOf(counterpart['countryCode'] ?? counterpart['companyCountryCode'], 3),
    recipientCode: textOf(electronic?.['codice_destinatario'], 10),
    pec: textOf(electronic?.['pec'], 254),
    format: textOf(electronic?.['formato_trasmissione'], 10),
  };
}

function companyOf(document: Document): DocumentCompany {
  const company = objectOf(document['company']);
  const position = company?.['invoicesPS'];
  return {
    id: idOf(document['companyId']),
    name: textOf(company?.['name']),
    vatNumber: textOf(company?.['code'], 30),
    taxCode: textOf(company?.['code2'], 30),
    address: textOf(company?.['address']),
    postcode: textOf(company?.['postcode'], 20),
    city: textOf(company?.['city']),
    sectionalPosition: position === 'prefix' || position === 'suffix' ? position : null,
  };
}

/** A block the form stores as one object or as a list: always a list of objects. */
function blocksOf(raw: unknown): Document[] {
  return (Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]).map(objectOf).filter((block): block is Document => block !== null);
}

/** An object without its absent values (`null`, `undefined`), `undefined` when nothing is left: what a body leaves out is not sent. */
function compact(entries: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined {
  const kept = Object.entries(entries).filter(([, value]) => value !== null && value !== undefined);
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

/** The transport as the body of a replacement writes it (the names of the write schema), from the stored `DatiTrasporto`; `null` when nothing is filled in. */
function transportBodyOf(transport: Document): Record<string, unknown> | null {
  const carrier = objectOf(transport['DatiAnagraficiVettore']);
  const vat = objectOf(carrier?.['IdFiscaleIVA']);
  const name = objectOf(carrier?.['Anagrafica']);
  const address = objectOf(transport['IndirizzoResa']);
  const startedAt = isoOf(transport['DataInizioTrasporto']);
  return (
    compact({
      carrier: compact({
        countryCode: textOf(vat?.['IdPaese'], 2),
        vatNumber: textOf(vat?.['IdCodice'], 28),
        taxCode: textOf(carrier?.['CodiceFiscale'], 16),
        companyName: textOf(name?.['Denominazione'], 80),
        firstName: textOf(name?.['Nome'], 60),
        lastName: textOf(name?.['Cognome'], 60),
        title: textOf(name?.['Titolo'], 10),
        eori: textOf(name?.['CodEORI'], 17),
        licenseNumber: textOf(carrier?.['NumeroLicenzaGuida'], 20),
      }),
      means: textOf(transport['MezzoTrasporto'], 80),
      reason: textOf(transport['CausaleTrasporto'], 100),
      packages: integerOf(transport['NumeroColli']),
      description: textOf(transport['Descrizione'], 100),
      weightUnit: textOf(transport['UnitaMisuraPeso'], 10),
      grossWeight: numberOf(transport['PesoLordo']),
      netWeight: numberOf(transport['PesoNetto']),
      pickupAt: isoOf(transport['DataOraRitiro']),
      startDate: startedAt === null ? null : startedAt.slice(0, 10),
      deliveryTerms: textOf(transport['TipoResa'], 3),
      deliveryAddress: compact({ street: textOf(address?.['Indirizzo'], 60), streetNumber: textOf(address?.['NumeroCivico'], 8), postcode: textOf(address?.['CAP'], 5), city: textOf(address?.['Comune'], 60), province: textOf(address?.['Provincia'], 2), country: textOf(address?.['Nazione'], 2) }),
      deliveredAt: isoOf(transport['DataOraConsegna']),
    }) ?? null
  );
}

function transportOf(raw: unknown): DocumentTransport | null {
  const transport = objectOf(raw);
  if (transport === null) {
    return null;
  }
  const name = objectOf(objectOf(transport['DatiAnagraficiVettore'])?.['Anagrafica']);
  const carrier = textOf(name?.['Denominazione']) ?? (`${textOf(name?.['Nome']) ?? ''} ${textOf(name?.['Cognome']) ?? ''}`.trim() || null);
  return {
    carrier,
    means: textOf(transport['MezzoTrasporto'], 80),
    reason: textOf(transport['CausaleTrasporto'], 100),
    packages: numberOf(transport['NumeroColli']),
    description: textOf(transport['Descrizione'], 100),
    grossWeight: numberOf(transport['PesoLordo']),
    netWeight: numberOf(transport['PesoNetto']),
    startedAt: isoOf(transport['DataInizioTrasporto']),
    deliveredAt: isoOf(transport['DataOraConsegna']),
    deliveryTerms: textOf(transport['TipoResa'], 3),
    body: transportBodyOf(transport),
  };
}

/** The blocks of the `XML` of a document the form fills in, with the anomalies the caller computed. */
function xmlOf(document: Document, issues: { readonly buildable: boolean; readonly list: readonly DocumentIssue[] } | null): DocumentXml {
  const body = objectOf(objectOf(document['XML'])?.['FatturaElettronicaBody']);
  const general = objectOf(body?.['DatiGenerali']);
  const payment = objectOf(body?.['DatiPagamento']);
  const summaries = blocksOf(objectOf(body?.['DatiBeniServizi'])?.['DatiRiepilogo']);
  return {
    paymentConditions: textOf(payment?.['CondizioniPagamento'], 4),
    payments: blocksOf(payment?.['DettaglioPagamento'])
      .slice(0, MAX_LISTED)
      .map((detail) => ({
        beneficiary: textOf(detail['Beneficiario']),
        method: textOf(detail['ModalitaPagamento'], 4),
        dueDate: isoOf(detail['DataScadenzaPagamento']),
        amount: numberOf(detail['ImportoPagamento']),
        iban: textOf(detail['IBAN'], 34),
      })),
    transport: transportOf(general?.['DatiTrasporto']),
    purchaseOrders: blocksOf(general?.['DatiOrdineAcquisto'])
      .slice(0, MAX_LISTED)
      .map((order) => ({ reference: textOf(order['IdDocumento'], 20), date: isoOf(order['Data']), cup: textOf(order['CodiceCUP'], 15), cig: textOf(order['CodiceCIG'], 15) })),
    splitPayment: summaries.some((summary) => summary['EsigibilitaIVA'] === 'S'),
    buildable: issues === null ? null : issues.buildable,
    issues: issues === null ? null : issues.list,
  };
}

/** The link to another document (the caller passes only what it found with the perimeter of the caller). */
export function linkOf(document: Document): DocumentLink {
  const company = objectOf(document['company']);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    type: String(document['type']),
    number: numberOfDocument(document['number']),
    displayNumber: displayNumber(document['number'], document['prefixSuffix'], company?.['invoicesPS']),
    date: dateOf(document['date']),
  };
}

/** The fields the link to another document reads. */
export const LINK_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ type: 1, number: 1, prefixSuffix: 1, date: 1, 'company.invoicesPS': 1 });

/** What the detail of a document takes besides the document itself. */
export interface DetailExtras {
  readonly operators: ReadonlyMap<string, string>;
  /** The language of the user: the names of the products are shown in it. */
  readonly language: string | null;
  /** The anomalies of a fiscal document, `null` for another type. */
  readonly issues: { readonly buildable: boolean; readonly list: readonly DocumentIssue[] } | null;
  /** The original of a credit note, as a link. */
  readonly original: Document | null;
  /** The credit notes of an invoice. */
  readonly creditNotes: readonly Document[];
  /** The last error of the send queue; `null` when there is none. */
  readonly lastError: QueueError | null;
  /** Whether `links.saleId` may be shown: the linked sale is fiscal, or the UM mode is active. When `false` the link is `null`, so the detail does not reveal that a sale that is not fiscal exists. */
  readonly saleVisible: boolean;
  /** The sales an invoice gathered that may not be named (`links.gathered.saleIds`): the ones that are not fiscal, when the UM mode is not active; absent: none. */
  readonly hiddenSaleIds?: ReadonlySet<string>;
  /** What the user may do with the document ({@link DocumentActions}); absent (as `null`) when the caller did not work it out. */
  readonly actions?: DocumentActions | null;
  /** The ids of the products of the lines that are generic ones in the catalog now (the write refuses the description of any other); absent: none. */
  readonly genericProductIds?: ReadonlySet<string>;
  /** The warehouse rule the sale of an invoice moved with (an invoice keeps it in the sale); absent: the one the document keeps. */
  readonly warehouseRuleId?: string | null;
}

/** The types of document that move a warehouse: the ones with a warehouse and a rule. */
const WAREHOUSE_TYPES: readonly string[] = ['delivery', 'order', 'invoice', 'credit-note'];

/** The products the lines of a document name, without repeats (at most {@link DOCUMENT_MAX_LINES} lines are read): what the service asks the catalog which are generic. */
export function productIdsOf(document: Document): ObjectId[] {
  return [...new Map(listOf(document['records']).slice(0, DOCUMENT_MAX_LINES).flatMap((line) => { const id = objectOf(line)?.['_id']; return id instanceof ObjectId ? [[id.toHexString(), id] as const] : []; })).values()];
}

/** What a credit note kept of the lines it took back (`floodCloud.credit`), `null` when it kept none. */
function creditOf(document: Document): DocumentCredit | null {
  if (document['type'] !== 'credit-note') {
    return null;
  }
  const kept = objectOf(objectOf(document['floodCloud'])?.['credit']);
  const lines = kept?.['lines'];
  if (kept === null || !Array.isArray(lines)) {
    return null;
  }
  return {
    lines: (lines as unknown[]).slice(0, DOCUMENT_MAX_LINES).flatMap((raw) => {
      const line = objectOf(raw);
      const index = integerOf(line?.['index']);
      const qt = numberOf(line?.['quantity']);
      const serials = (Array.isArray(line?.['serials']) ? (line['serials'] as unknown[]) : []).flatMap((serial) => (typeof serial === 'string' ? [serial.slice(0, 64)] : [])).slice(0, 300);
      return index === null || qt === null ? [] : [{ index, qt, ...(serials.length === 0 ? {} : { serials }) }];
    }),
    loadStock: kept['loadStock'] !== false,
  };
}

/** The choices of a replacement the document kept. */
function editOf(type: string, document: Document, records: readonly unknown[], extras: DetailExtras): DocumentEdit {
  const customerType: unknown = document['customerType'];
  const priceListId = records.map((record) => textOf(objectOf(objectOf(record)?.['price'])?.['listId'], 64)).find((listId) => listId !== null) ?? null;
  const moves = WAREHOUSE_TYPES.includes(type);
  const cloud = objectOf(document['floodCloud']);
  return {
    customerType: customerType === 1 ? 'private' : customerType === 2 ? 'company' : null,
    priceListId,
    storageId: moves ? idOf(document['storageId']) : null,
    warehouseRuleId: moves ? (extras.warehouseRuleId ?? textOf(cloud?.['warehouseRuleId'], 64)) : null,
    useLoadMeasureUnit: type === 'order' ? document['useLoadMeasureUnit'] === true : null,
  };
}

/**
 * Maps a whole document to its detail, field by field: the lines and the blocks of the `XML` are read for the allowlist of what the screen shows, the copies of the company and of the customer for the data an invoice carries, and nothing else (no
 * `XML` object, no account of the customer, no bank but the IBAN of a payment detail).
 *
 * @param document The stored document, whole.
 * @param extras What the service read besides it.
 */
export function documentDetail(document: Document, extras: DetailExtras): DocumentDetail {
  const type = document['type'] as string;
  const fiscal = isFiscalType(type);
  const operatorId = idOf(document['userId']);
  const operatorName = operatorId === null ? undefined : extras.operators.get(operatorId);
  const lines = listOf(document['records']);
  const electronic = objectOf(document['fattura_elettronica']);
  const base = documentRow(document, extras.operators, new Set());
  const progressive: unknown = electronic?.['progressivo_invio'];
  return {
    id: base.id,
    type,
    number: base.number,
    prefixSuffix: base.prefixSuffix,
    displayNumber: base.displayNumber,
    date: base.date,
    documentType: base.documentType,
    company: companyOf(document),
    placeId: base.placeId,
    operator: operatorId === null || operatorName === undefined ? null : { id: operatorId, name: operatorName },
    counterpart: counterpartOf(document['counterpart']),
    lines: lines.slice(0, DOCUMENT_MAX_LINES).map((line, index) => lineOf(line, index, extras.language, extras.genericProductIds ?? new Set<string>())),
    linesTruncated: lines.length > DOCUMENT_MAX_LINES,
    totals: {
      taxableWithoutDiscount: amountOf(document['totalTaxableWithoutDiscount']),
      taxable: amountOf(document['totalTaxable']),
      tax: amountOf(document['totalTax']),
      totalWithoutDiscount: amountOf(document['totalWithoutDiscount']),
      total: amountOf(document['total']),
      adjustmentType: textOf(document['adjustmentType'], 20),
      discountPercentage: amountOf(document['discountPercentage']),
      discountValue: amountOf(document['discountValue']),
    },
    xml: xmlOf(document, extras.issues),
    note: textOf(document['note'], MAX_NOTE_LENGTH),
    links: {
      fromDocument: extras.original === null ? null : linkOf(extras.original),
      creditNotes: extras.creditNotes.slice(0, MAX_LISTED).map(linkOf),
      saleId: extras.saleVisible ? idOf(document['saleId']) : null,
      invoiceId: type === 'estimate' || type === 'proforma' ? idOf(document['toDocumentId']) : null,
      gathered: gatheredOf(type, document, extras.hiddenSaleIds ?? new Set<string>()),
    },
    send: fiscal ? { status: textOf(document['sendStatus'], 30), progressive: typeof progressive === 'number' && Number.isFinite(progressive) ? String(progressive) : textOf(progressive, 20), lastError: extras.lastError } : null,
    actions: extras.actions ?? null,
    flags: flagsOf(type, document, extras.lastError !== null),
    passive: type === PASSIVE_TYPE ? passiveOf(document) : null,
    credit: creditOf(document),
    edit: editOf(type, document, lines, extras),
  };
}
