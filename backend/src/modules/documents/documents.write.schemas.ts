import { ORDINARY_RULES, fromNumber } from '../../../../fatturapa/src/index.ts';
import type { SimpleTypeRule } from '../../../../fatturapa/src/index.ts';
import { HIDDEN_CHARACTERS, array, boolean, enumOf, integer, isoDate, number, object, objectId, optional, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { isCalendarDate } from '../sales/sales.lines.ts';
import { INVOICE_TYPES } from '../sales/sales.write.schemas.ts';
import {
  ADJUSTMENT_DECIMALS,
  LINE_DISCOUNT_DECIMALS,
  MAX_DOCUMENT_LINES,
  MAX_DOCUMENT_YEAR,
  MAX_LINE_NAME_LENGTH,
  MAX_LINE_QUANTITY,
  MAX_NOTE_LENGTH,
  MAX_PAYMENT_DETAILS,
  MAX_UNIT_PRICE,
  MIN_DOCUMENT_YEAR,
  PRICE_DECIMALS,
  QUANTITY_DECIMALS,
} from './documents.limits.ts';

/** The types of document the backoffice writes by hand in this step: the ones that are not fiscal (the invoice and the credit note come in steps DOC4 and DOC5). The name is the `type` of the document in the `documents` collection. */
export const MANUAL_DOCUMENT_TYPES = ['delivery', 'estimate', 'proforma', 'customer-order', 'order'] as const;

/** The invoice made by hand (step DOC4a): it is both a sale and a document, and goes through the road of the invoice of a sale (`doc/Tasks.md` 9-terdecies decision 3). */
export const INVOICE_DOCUMENT_TYPE = 'invoice';

/** The credit note (step DOC5): a document only, never a sale. It corrects an invoice (`fromDocumentId`, in whole or in part) or is free (a customer and lines of its own). */
export const CREDIT_NOTE_DOCUMENT_TYPE = 'credit-note';

/** The types of document the body of a preview and of a creation accepts: the ones that are not fiscal, the invoice and the credit note. The deletion of a fiscal one is never possible. */
export const BODY_DOCUMENT_TYPES = [...MANUAL_DOCUMENT_TYPES, INVOICE_DOCUMENT_TYPE, CREDIT_NOTE_DOCUMENT_TYPE] as const;

/** The electronic document types of an invoice (`TipoDocumento`). */
export type InvoiceDocumentType = (typeof INVOICE_TYPES)[number];

/** A type of document a body may have. */
export type BodyDocumentType = (typeof BODY_DOCUMENT_TYPES)[number];

/** The domain of a simple type of the FatturaPA schema, so that a code is never listed twice (a test of the module checks the names it uses are in the package). */
const ruleOf = (name: string): SimpleTypeRule => ORDINARY_RULES[name] as SimpleTypeRule;

/** The values the schema allows for an enumerated simple type of the FatturaPA schema. */
const enumerationOf = (name: string): readonly string[] => ruleOf(name).enumeration as readonly string[];

/** The regular expression of a simple type of the FatturaPA schema that is written with a JavaScript compatible pattern, anchored. */
const patternOf = (name: string): RegExp => new RegExp(`^(?:${ruleOf(name).pattern as string})$`);

/** The conditions of payment of the electronic invoice (`TP01` to `TP03`), from the schema. */
export const PAYMENT_CONDITIONS = enumerationOf('CondizioniPagamentoType');

/** The modes of payment of the electronic invoice (`MP01` to `MP23`), from the schema. */
export const PAYMENT_METHODS = enumerationOf('ModalitaPagamentoType');

/** The states of a customer order (the legacy keeps a number from 1 to 12). */
export const ORDER_STATUS_RANGE = Object.freeze({ min: 1, max: 12 });

/** How many decimal digits a finite number has when written in its shortest form. */
const decimalsOf = (value: number): number => fromNumber(value)!.scale;

/** A finite number within bounds with at most `decimals` decimal digits (`format` otherwise). */
const decimalNumber = (min: number, max: number, decimals: number): Schema<number, false> => refine(number({ min, max }), (value) => (decimalsOf(value) > decimals ? [''] : []), 'format');

/** A text of one line: no control or invisible character, trimmed, of `1` to `max` characters (the texts go in an XML file whose strings are `normalizedString`). */
const lineText = (max: number): Schema<string, false> => refine(string({ min: 1, max, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'pattern');

/** A code of the FatturaPA schema (identifier, reference): uppercase letters, digits and a few separators, of `1` to `max` characters. */
const codeText = (max: number): Schema<string, false> => string({ min: 1, max, pattern: /^[A-Za-z0-9._/ -]+$/, normalize: false });

/** An identifier the client chooses (the `timestampId` of a line, the id of a tax rate): letters, digits, `_` and `-`. */
const identifier = (): Schema<string, false> => string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false });

/** A real calendar date written `YYYY-MM-DD`, kept as the text (the electronic invoice holds dates as text). */
const calendarDate = (): Schema<string, false> => transform(string({ min: 10, max: 10, normalize: false }), (value) => (isCalendarDate(value) ? value : undefined), 'format');

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/;

/** A date and time `YYYY-MM-DDThh:mm:ss` (with fractions and an offset if wanted) whose date is real, kept as the text. */
const calendarDateTime = (): Schema<string, false> =>
  transform(string({ min: 19, max: 35, pattern: DATE_TIME, normalize: false }), (value) => (isCalendarDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value)) ? value : undefined), 'format');

/** A text matching a pattern of the FatturaPA schema (`NazioneType`, `ProvinciaType`…), after trimming. */
const schemaPattern = (typeName: string, max: number): Schema<string, false> => string({ min: 1, max, pattern: patternOf(typeName), normalize: false });

/** A quantity: above zero, at most {@link MAX_LINE_QUANTITY}, with at most {@link QUANTITY_DECIMALS} decimals. */
const quantity = (): Schema<number, false> => decimalNumber(10 ** -QUANTITY_DECIMALS, MAX_LINE_QUANTITY, QUANTITY_DECIMALS);

/** A unit price: not negative, at most {@link MAX_UNIT_PRICE}, with at most {@link PRICE_DECIMALS} decimals. */
const unitPrice = (): Schema<number, false> => decimalNumber(0, MAX_UNIT_PRICE, PRICE_DECIMALS);

/** A percentage of 0 to 100 with at most `decimals` decimals. */
const percentage = (decimals: number): Schema<number, false> => decimalNumber(0, 100, decimals);

/** The serial numbers of a line (step LT3): 1 to 300 numbers of 1 to 64 characters, no control character, without repeats. */
const serialNumbers = (): Schema<string[], false> =>
  refine(array(refine(string({ min: 1, max: 64, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'pattern'), { min: 1, max: 300 }), (values) => (new Set(values).size === values.length ? [] : ['']), 'incorrect');

/** One line of the document as the client sends it. A line with `productId` is a product of the catalog; without it, a free line. */
const lineSchema = refine(
  refine(
    refine(
      object({
        productId: optional(objectId()),
        timestampId: optional(identifier()),
        qt: quantity(),
        /** The description of a free line; of a product, only when it is a generic one. */
        name: optional(lineText(MAX_LINE_NAME_LENGTH)),
        /** The unit price without tax: with `gross`, an explicit price in place of the one of the price list (one of them only). */
        net: optional(unitPrice()),
        gross: optional(unitPrice()),
        /** The discount of the line, in percent; the one of the price list when absent. */
        discount: optional(percentage(LINE_DISCOUNT_DECIMALS)),
        /** The id of a tax rate of the group: only on a free line, whose rate and nature it gives (a product has its own). */
        taxId: optional(identifier()),
        /** The lot the goods are of (step LT3): a delivery note, an invoice or a credit note of a product tracked by lot; the stock chooses by itself (the soonest expiry, or the oldest lot) when absent. */
        lotId: optional(objectId()),
        /** The serial numbers of the goods (step LT3): a product tracked by serial number needs as many as the quantity. */
        serials: optional(serialNumbers()),
      }),
      (line) => (line.net !== undefined && line.gross !== undefined ? ['gross'] : []),
      'notAllowed',
    ),
    (line) => (line.productId === undefined ? [...(line.name === undefined ? ['name'] : []), ...(line.net === undefined && line.gross === undefined ? ['net'] : []), ...(line.taxId === undefined ? ['taxId'] : [])] : []),
    'required',
  ),
  (line) => (line.productId !== undefined && line.taxId !== undefined ? ['taxId'] : []),
  'notAllowed',
);

/** A line of a document, validated. */
export type BodyLine = Infer<typeof lineSchema>;

/** A quantity a credit note takes back: not zero, within {@link MAX_LINE_QUANTITY} either way, with at most {@link QUANTITY_DECIMALS} decimals. A negative one is for a line the invoice sold with a negative quantity (a return, a deposit given back): the service checks it has the sign of the line. */
const creditQuantity = (): Schema<number, false> => refine(decimalNumber(-MAX_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS), (value) => (Math.abs(value) < 10 ** -QUANTITY_DECIMALS ? [''] : []), 'minimum');

/** One line of an invoice a credit note takes back (step DOC5): the position of the line in the invoice (the one the detail of the invoice shows) and the quantity credited, with the sign of the quantity invoiced and at most as much (above zero and at most the quantity invoiced; for a line invoiced with a negative quantity, below zero and at least the quantity invoiced). */
export const creditLineSchema = object({ index: integer({ min: 0, max: MAX_DOCUMENT_LINES - 1 }), qt: creditQuantity(), serials: optional(serialNumbers()) });

/** A line of the selection of a credit note, validated. */
export type CreditLine = Infer<typeof creditLineSchema>;

/** The carrier of a delivery note (`DatiAnagraficiVettore`). */
const carrierSchema = refine(
  object({
    countryCode: optional(schemaPattern('NazioneType', 2)),
    vatNumber: optional(string({ min: 1, max: 28, pattern: /^[A-Za-z0-9]+$/, normalize: false })),
    taxCode: optional(schemaPattern('CodiceFiscaleType', 16)),
    companyName: optional(lineText(80)),
    firstName: optional(lineText(60)),
    lastName: optional(lineText(60)),
    title: optional(string({ min: 2, max: 10, pattern: /^[ -~]+$/, normalize: false })),
    eori: optional(string({ min: 13, max: 17, pattern: /^[A-Za-z0-9]+$/, normalize: false })),
    licenseNumber: optional(string({ min: 1, max: 20, pattern: /^[ -~]+$/, normalize: false })),
  }),
  // The VAT identification of the carrier is the country and the number together (`IdFiscaleIVA`).
  (carrier) => (carrier.countryCode === undefined && carrier.vatNumber !== undefined ? ['countryCode'] : carrier.countryCode !== undefined && carrier.vatNumber === undefined ? ['vatNumber'] : []),
  'required',
);

/** The address the goods are delivered to (`IndirizzoResa`). */
const deliveryAddressSchema = object({
  street: optional(lineText(60)),
  streetNumber: optional(string({ min: 1, max: 8, pattern: /^[ -~]+$/, normalize: false })),
  postcode: optional(schemaPattern('CAPType', 5)),
  city: optional(lineText(60)),
  province: optional(schemaPattern('ProvinciaType', 2)),
  country: optional(schemaPattern('NazioneType', 2)),
});

/** The transport of a delivery note (`DatiTrasporto`). Every field is optional: what is not filled in is not written. */
const transportSchema = object({
  carrier: optional(carrierSchema),
  means: optional(lineText(80)),
  reason: optional(lineText(100)),
  packages: optional(integer({ min: 1, max: 9999 })),
  description: optional(lineText(100)),
  weightUnit: optional(string({ min: 1, max: 10, pattern: /^[ -~]+$/, normalize: false })),
  grossWeight: optional(decimalNumber(0, 9999.99, 2)),
  netWeight: optional(decimalNumber(0, 9999.99, 2)),
  /** The date and time the goods are picked up (`DataOraRitiro`). */
  pickupAt: optional(calendarDateTime()),
  /** The day the transport starts (`DataInizioTrasporto`). */
  startDate: optional(calendarDate()),
  /** The terms of delivery, three capital letters (`TipoResa`, an Incoterm such as `EXW`). */
  deliveryTerms: optional(schemaPattern('TipoResaType', 3)),
  deliveryAddress: optional(deliveryAddressSchema),
  deliveredAt: optional(calendarDateTime()),
});

/** One payment of a document: how, when and how much, and the bank of the company it goes to. */
const paymentDetailSchema = object({
  method: enumOfValues(PAYMENT_METHODS),
  dueDate: optional(calendarDate()),
  /** The amount of the instalment, in the currency of the document. */
  amount: optional(decimalNumber(0, 1_000_000_000, 2)),
  /** The IBAN of one of the banks of the company: the other bank data (ABI, CAB, BIC, institute) and the beneficiary are the ones of that bank and of the company, never the client's. */
  iban: optional(transform(string({ min: 15, max: 42, normalize: false }), (value) => normalIban(value), 'format')),
});

/** The payment of an estimate, a pro forma invoice or a customer order (`DatiPagamento`). */
export const paymentsSchema = object({
  conditions: enumOfValues(PAYMENT_CONDITIONS),
  details: optional(array(paymentDetailSchema, { max: MAX_PAYMENT_DETAILS })),
});

/** The purchase order a pro forma invoice refers to (`DatiOrdineAcquisto`): the reference is required, the day and the codes of the project and of the tender are not. */
const purchaseOrderSchema = object({
  reference: codeText(20),
  date: optional(calendarDate()),
  cup: optional(codeText(15)),
  cig: optional(codeText(15)),
});

/** An enumeration over a list of values the schema of the FatturaPA gave (a plain `enumOf` that accepts a `readonly string[]`). */
function enumOfValues(values: readonly string[]): Schema<string, false> {
  return enumOf(values as readonly [string, ...string[]]);
}

/** An IBAN without spaces, in capitals, when it has the form of the schema (`IBANType`); `undefined` otherwise. */
function normalIban(value: string): string | undefined {
  const iban = value.replace(/\s/g, '').toUpperCase();
  return patternOf('IBANType').test(iban) ? iban : undefined;
}

/** The blocks a body may have and the types of document each is allowed for (decision 14 of `doc/Tasks.md` 9-terdecies.2: the sections of the form follow the type). A block sent for another type is `notAllowed`. */
export const BLOCK_TYPES: Readonly<Record<string, readonly BodyDocumentType[]>> = Object.freeze({
  transport: ['delivery', 'invoice'],
  payments: ['estimate', 'proforma', 'customer-order', 'invoice', 'credit-note'],
  purchaseOrder: ['proforma', 'invoice'],
  orderStatus: ['customer-order'],
  useLoadMeasureUnit: ['order'],
  storageId: ['delivery', 'order', 'invoice', 'credit-note'],
  warehouseRuleId: ['delivery', 'order', 'invoice', 'credit-note'],
  documentType: ['invoice'],
  splitPayment: ['invoice', 'credit-note'],
  fromDocumentId: ['invoice', 'credit-note'],
  deliveryIds: ['invoice'],
  saleIds: ['invoice'],
  creditLines: ['credit-note'],
  loadStock: ['credit-note'],
});

/** Types of document that must name a contact (a credit note too, unless it corrects an invoice: it then has the customer of the invoice). */
const CONTACT_REQUIRED: readonly BodyDocumentType[] = ['delivery', 'invoice'];

/** Most delivery notes or sales one invoice gathers. */
export const MAX_SOURCES = 100;

/** The date of a document: a calendar date or an instant in UTC, between the years {@link MIN_DOCUMENT_YEAR} and {@link MAX_DOCUMENT_YEAR}. */
const documentDate = (): Schema<Date, false> =>
  refine(isoDate(), (value) => (value.getUTCFullYear() < MIN_DOCUMENT_YEAR || value.getUTCFullYear() > MAX_DOCUMENT_YEAR ? [''] : []), 'format');

/** The fields of the body of a document written by hand (a closed list: no unknown key, no operator). */
const bodyShape = {
  type: enumOf(BODY_DOCUMENT_TYPES),
  companyId: objectId(),
  placeId: objectId(),
  date: documentDate(),
  /** The customer (the supplier for a supplier order). Required for a delivery note. */
  contactId: optional(objectId()),
  /** `private` or `company`: how the customer is treated (the legacy keeps 1 and 2); inferred from the customer when absent. */
  customerType: optional(enumOf(['private', 'company'] as const)),
  /** The price list of the prices of the products: the one of the customer, else the default one of the group, when absent. */
  priceListId: optional(identifier()),
  /** One of the sectionals of the company; the one of the point of sale, else the one of the cash desks, when absent. */
  prefixSuffix: optional(string({ min: 1, max: 50, normalize: false })),
  /** The lines of the document: required, except for an invoice that gathers delivery notes or sales (`deliveryIds`, `saleIds`), whose lines the server copies from them (sending lines then is `notAllowed`). */
  lines: optional(array(lineSchema, { min: 1, max: MAX_DOCUMENT_LINES })),
  /** The discount on the whole document, in percent (0 for none). It excludes `surchargePercentage`. */
  discountPercentage: optional(percentage(ADJUSTMENT_DECIMALS)),
  /** The surcharge on the whole document, in percent (0 for none). It excludes `discountPercentage`. */
  surchargePercentage: optional(percentage(ADJUSTMENT_DECIMALS)),
  notes: optional(refine(string({ min: 1, max: MAX_NOTE_LENGTH, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value.replace(/[\r\n\t]/g, ' ')) ? [''] : []), 'pattern')),
  transport: optional(transportSchema),
  payments: optional(paymentsSchema),
  purchaseOrder: optional(purchaseOrderSchema),
  orderStatus: optional(integer({ min: ORDER_STATUS_RANGE.min, max: ORDER_STATUS_RANGE.max })),
  /** The electronic document type of an invoice (`TipoDocumento`, `TD01` when absent). */
  documentType: optional(enumOf(INVOICE_TYPES)),
  /** An estimate or a pro forma invoice the invoice is made from (step DOC4b): the lines are the ones of the request (prefilled by the client, editable), the source is marked as invoiced in the same transaction. */
  fromDocumentId: optional(objectId()),
  /** The delivery notes a deferred invoice (`TD24`) gathers (step DOC4b), from 1 to {@link MAX_SOURCES}: the server copies their lines as they were saved and marks them as invoiced; the warehouse is not moved again. */
  deliveryIds: optional(array(objectId(), { min: 1, max: MAX_SOURCES })),
  /** The sales (receipts and charges that have not been collected) a summary invoice gathers (step DOC4b), from 1 to {@link MAX_SOURCES}: the server writes a line for each sale and tax rate and marks the sales as invoiced; the warehouse is not moved again. */
  saleIds: optional(array(objectId(), { min: 1, max: MAX_SOURCES })),
  /** Split payment (`EsigibilitaIVA` `S`) of an invoice: on by default for a customer that has it (a company that is a public body), never for a private customer; `true` for a customer that does not have it is `422`. */
  splitPayment: optional(boolean()),
  /** The lines of the invoice a credit note takes back (step DOC5), with the quantity of each; absent: the credit note is total (every line of the invoice, in full). Only with `fromDocumentId`. */
  creditLines: optional(array(creditLineSchema, { min: 1, max: MAX_DOCUMENT_LINES })),
  /** Whether the credited goods go back into the warehouse (a credit note, `true` when absent); ignored when the group does not have the warehouse module. */
  loadStock: optional(boolean()),
  useLoadMeasureUnit: optional(boolean()),
  /** The warehouse the goods are taken from or put in: a warehouse of the point of sale. Ignored (and not required) when the group does not have the warehouse module. */
  storageId: optional(objectId()),
  /** The warehouse rule of the movement: a rule of the group of the kind the type of document moves (an unload for the delivery note). Ignored (and not required) when the group does not have the warehouse module. */
  warehouseRuleId: optional(identifier()),
};

/**
 * The fields of the body of the credit note of an invoice a point of sale makes (step DOC5, `POST /store-context/credit-notes`): the invoice, what of it is taken back, the date (the day of the till when absent), the note, the sectional and whether the goods go back to the warehouse. The
 * company and the point of sale come from the store key, the customer and the lines from the invoice.
 */
export const storeCreditNoteShape = {
  fromDocumentId: objectId(),
  creditLines: bodyShape.creditLines,
  date: optional(bodyShape.date),
  notes: bodyShape.notes,
  prefixSuffix: bodyShape.prefixSuffix,
  loadStock: bodyShape.loadStock,
};

/** Whether a body is a credit note of an invoice (step DOC5): the server copies the customer, the lines and the discount from the invoice, so the body has none of them. */
export const isCreditFromInvoice = (body: { readonly type: BodyDocumentType; readonly fromDocumentId?: unknown }): boolean => body.type === CREDIT_NOTE_DOCUMENT_TYPE && body.fromDocumentId !== undefined;

/** The fields a credit note of an invoice never sends: what the server copies from the invoice (the customer, the lines, the payments, the split payment, the warehouse); the discount and the surcharge on the whole document are the invoice's too. */
const COPIED_FROM_INVOICE = ['contactId', 'customerType', 'priceListId', 'lines', 'payments', 'splitPayment', 'storageId', 'warehouseRuleId'] as const;

/**
 * What every body of a document must satisfy, whatever it adds to the common fields: a block belongs to the types that have it, a delivery note and a free credit note have a customer, the selection of a credit note is only for one of an invoice (which sends none of
 * what the server copies), a line of the selection is named once, and a discount excludes a surcharge.
 */
function withRules<T extends Infer<ReturnType<typeof object<typeof bodyShape>>>>(shape: Schema<T, false>): Schema<T, false> {
  const record = (body: T): Record<string, unknown> => body as Record<string, unknown>;
  return refine(
    refine(
      refine(
        refine(
          refine(
            refine(shape, (body) => Object.entries(BLOCK_TYPES).flatMap(([block, types]) => (record(body)[block] !== undefined && !types.includes(body.type) ? [block] : [])), 'notAllowed'),
            (body) => (body.contactId === undefined && (CONTACT_REQUIRED.includes(body.type) || (body.type === CREDIT_NOTE_DOCUMENT_TYPE && body.fromDocumentId === undefined)) ? ['contactId'] : []),
            'required',
          ),
          (body) => (isCreditFromInvoice(body) ? [...COPIED_FROM_INVOICE.filter((field) => record(body)[field] !== undefined), ...((body.discountPercentage ?? 0) > 0 ? ['discountPercentage'] : []), ...((body.surchargePercentage ?? 0) > 0 ? ['surchargePercentage'] : [])] : []),
          'notAllowed',
        ),
        (body) => (body.type === CREDIT_NOTE_DOCUMENT_TYPE && body.fromDocumentId === undefined && body.creditLines !== undefined ? ['creditLines'] : []),
        'notAllowed',
      ),
      (body) => {
        const seen = new Set<number>();
        return (body.creditLines ?? []).flatMap((line, index) => (seen.size === seen.add(line.index).size ? [`creditLines.${String(index)}.index`] : []));
      },
      'incorrect',
    ),
    (body) => ((body.discountPercentage ?? 0) > 0 && (body.surchargePercentage ?? 0) > 0 ? ['surchargePercentage'] : []),
    'notAllowed',
  );
}

/** The fields that name where an invoice comes from, in the order the second of two is the one that is refused. */
const SOURCE_FIELDS = ['fromDocumentId', 'deliveryIds', 'saleIds'] as const;

/**
 * The rules of the sources of an invoice (step DOC4b), on top of {@link withRules}: at most one source (the second one named is `notAllowed`), the lines are required unless the server copies them (`deliveryIds`, `saleIds`: then the lines, the discount and the surcharge are the
 * server's, `notAllowed` in the request), and the same document or sale is not named twice (`incorrect`, with the index).
 */
function withSourceRules<T extends Infer<ReturnType<typeof object<typeof bodyShape>>>>(shape: Schema<T, false>): Schema<T, false> {
  const named = (body: T): readonly (typeof SOURCE_FIELDS)[number][] => SOURCE_FIELDS.filter((field) => body[field] !== undefined);
  const copies = (body: T): boolean => body.deliveryIds !== undefined || body.saleIds !== undefined;
  const repeated = (field: 'deliveryIds' | 'saleIds', body: T): string[] => {
    const seen = new Set<string>();
    return (body[field] ?? []).flatMap((id, index) => (seen.size === seen.add(id.toHexString()).size ? [`${field}.${String(index)}`] : []));
  };
  return refine(
    refine(
      refine(
        refine(shape, (body) => named(body).slice(1), 'notAllowed'),
        (body) => (copies(body) ? [...(body.lines === undefined ? [] : ['lines']), ...((body.discountPercentage ?? 0) > 0 ? ['discountPercentage'] : []), ...((body.surchargePercentage ?? 0) > 0 ? ['surchargePercentage'] : [])] : []),
        'notAllowed',
      ),
      (body) => (body.lines === undefined && !copies(body) && !isCreditFromInvoice(body) ? ['lines'] : []),
      'required',
    ),
    (body) => [...repeated('deliveryIds', body), ...repeated('saleIds', body)],
    'incorrect',
  );
}

/**
 * The body of a document written by hand, as the calculation preview takes it and the creation takes it (step DOC3b): a closed list of fields, no unknown key and no operator. The totals, the prices of the products, the tax rates of the products, the
 * company and the customer copies and the number are never the client's: the server reads or computes them. The blocks of a type (`transport`, `payments`...) are `422 notAllowed` for any other type.
 */
export const documentBody = withSourceRules(withRules(object(bodyShape)));

/** Largest number a document may be given by hand: the legacy keeps it in a number and prints it, so it stays far from the limit of a whole number. */
export const MAX_DOCUMENT_NUMBER = 999_999_999;

/**
 * The body of the replacement of a document (step DOC3b): the one of the creation (the type and the company are there too, and must be the ones of the document: they never change) and, as an option, the `number` the user wants the document to have. Without it the
 * document keeps its number, unless its sectional or its year changes (the number is then checked as a number that was chosen). The lines are required, except for an invoice (step DOC4c): one that gathers delivery notes or sales has none to send, and the service tells the two apart.
 */
export const updateDocumentBody = refine(withRules(object({ ...bodyShape, number: optional(integer({ min: 1, max: MAX_DOCUMENT_NUMBER })) })), (body) => (body.lines === undefined && body.type !== INVOICE_DOCUMENT_TYPE && !isCreditFromInvoice(body) ? ['lines'] : []), 'required');

/** The body of the replacement of a document, validated. */
export type UpdateDocumentBody = Infer<typeof updateDocumentBody>;

/** A document body, validated. */
export type DocumentBody = Infer<typeof documentBody>;

/** Largest body of a preview or of a creation of a document: 500 lines with their fields and the blocks fit well within it. */
export const DOCUMENT_BODY_LIMIT = '256kb';

/** Most documents one bulk deletion names: each deletion reverses the warehouse in its own transaction. */
export const MAX_DELETE_MANY = 50;

/** Body of `POST /v1/groups/{groupId}/documents/delete`: 1 to {@link MAX_DELETE_MANY} ids, nothing else; repeated ids are processed once. */
export const deleteManyBody = object({ ids: array(objectId(), { min: 1, max: MAX_DELETE_MANY }) });

/** Validated body of the bulk deletion. */
export type DeleteManyBody = Infer<typeof deleteManyBody>;

/** Largest body of the bulk deletion: 50 ids of 24 characters. */
export const DELETE_MANY_BODY_LIMIT = '4kb';
