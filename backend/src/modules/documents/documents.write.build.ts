import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { canonicalJson } from '../../shared/http/etag.ts';
import type { NumberReservation } from '../document-numbering/numbering.service.ts';
import type { StockAnomaly, StockLine } from '../stock/stock.resolve.ts';
import { CREDIT_NOTE_TYPE } from './documents.credit.ts';
import type { StockTarget } from '../stock/stock.service.ts';
import { normalizeSerial } from '../stock/stock.tracking.ts';
import type { CalcLine } from './documents.calc.ts';
import { FLOOD_CLOUD_VERSION, MAX_KEPT, listOf, recordOf } from '../sales/sales.document.ts';
import { withPaymentBlock } from '../sales/sales.invoice.xml.ts';
import { legacyRecords, legacyTotals } from './documents.legacy.ts';
import type { PreparedDocument } from './documents.prepare.ts';
import { WAREHOUSE_RULE_TYPES } from './documents.prepare.ts';
import type { DocumentBody } from './documents.write.schemas.ts';

/**
 * What the documents written by hand are made of in the database (step DOC3b), built from the body and from what was prepared for it: the fields of the legacy `doc3` the creation and the replacement both write, the `floodCloud` container, the stock target of a delivery
 * note and the names of the fields a replacement changed. Nothing here reads or writes the database.
 *
 * @module
 */

/** The state a new customer order starts in (the first of the 1 to 12 the legacy keeps). */
export const FIRST_ORDER_STATUS = 1;

/** The kind of customer the legacy keeps: `1` for a person, `2` for a company. */
const LEGACY_CUSTOMER_TYPE = Object.freeze({ private: 1, company: 2 } as const);

/** Who did an operation on a document, as `floodCloud` keeps it. */
export interface DocumentActor {
  readonly kind: 'user';
  readonly userId: ObjectId;
}

/** An operation on a document, as `floodCloud.operations` keeps it. */
export interface DocumentOperation {
  readonly kind: 'create' | 'update' | 'invoicingReset' | 'resend' | 'manual' | 'logistaExport' | 'stockLoad';
  readonly at: Date;
  readonly by: DocumentActor;
}

/** Something found wrong in the sources of a write and gone around, as `floodCloud.anomalies` keeps it. */
export interface DocumentAnomaly {
  readonly at: Date;
  readonly operation: DocumentOperation['kind'];
  readonly source: 'stock' | 'numbering';
  readonly code: string;
  readonly productId?: string;
  readonly type?: string;
}

/** The anomalies of the sources of a write, in the shape the document keeps. */
export function anomaliesOf(operation: DocumentAnomaly['operation'], at: Date, source: DocumentAnomaly['source'], found: readonly (StockAnomaly | { readonly code: string })[]): DocumentAnomaly[] {
  return found.map((anomaly): DocumentAnomaly => ({ at, operation, source, code: anomaly.code, ...('productId' in anomaly ? { productId: anomaly.productId } : {}), ...('type' in anomaly ? { type: anomaly.type } : {}) }));
}

/** Whether a document of this body moves the warehouse: a delivery note of a group that has the module, and a credit note of one unless the user chose not to load the goods back (`loadStock: false`); the supplier order loads it in step DOC8, the other types never. */
export const movesStock = (body: DocumentBody, prepared: PreparedDocument): boolean => prepared.warehouse !== null && (body.type === 'delivery' || (body.type === 'credit-note' && body.loadStock !== false));

/**
 * The fields of the document the body decides, in the legacy names: the date, the point of sale, the copies of the company and of the customer, the kind of customer, the note, the totals, the lines, the `XML` block and what is of the type (the `status` of a
 * customer order, the unit of load of a supplier order, the warehouse of a type that moves it). The `counterpart` of a document with no customer is `{}` (as the legacy writes it) and the `XML` always has the payment block ({@link withPaymentBlock}), because the legacy reads both with no guard. The creation and the replacement write exactly these, so a replaced document is the one the creation would have made. Never `number`, `prefixSuffix`, `userId`, `type`
 * or `companyId`: those are decided by the caller.
 *
 * @param body The validated body.
 * @param prepared What was prepared for it.
 * @param status What to write in `status` of a customer order: the first state for a creation, the body's or none (the document keeps its own) for a replacement.
 */
export function documentFields(body: DocumentBody, prepared: PreparedDocument, status: number | undefined): Document {
  return {
    date: body.date,
    placeId: body.placeId,
    company: prepared.company,
    // A document with no customer keeps an empty object, as the legacy writes it: its lists read `counterpart._id` with no guard.
    counterpart: prepared.counterpart ?? {},
    customerType: prepared.customerType === null ? null : LEGACY_CUSTOMER_TYPE[prepared.customerType],
    note: body.notes ?? null,
    ...legacyTotals(prepared.calculated.totals),
    records: prepared.mirror === undefined ? legacyRecords(prepared.calculated.lines) : [...prepared.mirror],
    XML: withPaymentBlock(prepared.xml),
    ...(body.type === 'customer-order' && status !== undefined ? { status } : {}),
    ...(body.type === 'order' ? { useLoadMeasureUnit: body.useLoadMeasureUnit === true } : {}),
    ...(WAREHOUSE_RULE_TYPES[body.type] === undefined ? {} : { storageId: prepared.warehouse?.storageId ?? null }),
  };
}

/** The names of the fields of a document a user sees, for the stored fields of {@link documentFields} that have another name for him (the lines, the customer, the blocks of the XML); the others keep theirs and the totals are one name. */
const FIELD_NAMES: Readonly<Record<string, string>> = Object.freeze({ records: 'lines', counterpart: 'contact', XML: 'blocks' });

/** The stored fields that are the totals: they change together, so they are one name. */
const TOTAL_FIELDS: readonly string[] = ['totalTaxableWithoutDiscount', 'totalTaxable', 'totalTax', 'totalWithoutDiscount', 'total', 'adjustmentType', 'discountPercentage', 'discountValue'];

/** A stored field as it is compared: the `counterpart` of no customer is `null` or `{}` (the same), and the `XML` of a document written before the payment block was always there is the same as one that has it empty. */
function comparable(key: string, value: unknown): unknown {
  const record = recordOf(value);
  const object = record === value;
  if (key === 'counterpart') {
    return object && Object.keys(record).length > 0 ? value : null;
  }
  return key === 'XML' ? withPaymentBlock(object ? record : null) : value;
}

/** Whether two stored values are the same, ignoring the order of the keys (dates and ids by their text). */
const same = (a: unknown, b: unknown): boolean => canonicalJson(JSON.parse(JSON.stringify(a ?? null))) === canonicalJson(JSON.parse(JSON.stringify(b ?? null)));

/**
 * The names of the fields a replacement changed: the stored document against what it will be, in the names the user knows (`lines`, `contact`, `totals`). Only names: never a value, so the activity log holds nothing personal.
 *
 * @param stored The document as stored.
 * @param next The fields the replacement writes.
 * @returns The names, in a stable order, without repeats.
 */
export function changedFieldsOf(stored: Document, next: Document): string[] {
  const names = new Set<string>();
  for (const key of Object.keys(next)) {
    if (!same(comparable(key, stored[key]), comparable(key, next[key]))) {
      names.add(TOTAL_FIELDS.includes(key) ? 'totals' : (FIELD_NAMES[key] ?? key));
    }
  }
  return [...names];
}

/**
 * The `floodCloud` container of a document after an operation: the one it had (a document of the legacy gets a new one, created by `legacy`) with the next revision, the operation and the anomalies added (at most {@link MAX_KEPT} of each, the oldest dropped).
 *
 * @param previous The stored container, `undefined` for a new document or a document of the legacy.
 * @param operation The operation.
 * @param anomalies What the sources found.
 * @param ruleId The warehouse rule of the movements; `undefined` leaves the one the container has.
 */
export function floodCloudOf(previous: unknown, operation: DocumentOperation, anomalies: readonly DocumentAnomaly[], ruleId: string | null | undefined): Document {
  const cloud = recordOf(previous);
  const revision = typeof cloud['revision'] === 'number' ? cloud['revision'] : 0;
  return {
    ...(previous === undefined && operation.kind !== 'create' ? { createdBy: { kind: 'legacy' } } : {}),
    ...cloud,
    v: FLOOD_CLOUD_VERSION,
    ...(operation.kind === 'create' ? { createdBy: operation.by } : {}),
    revision: revision + 1,
    operations: [...listOf(cloud['operations']), operation].slice(-MAX_KEPT),
    anomalies: [...listOf(cloud['anomalies']), ...anomalies].slice(-MAX_KEPT),
    ...(ruleId === undefined ? {} : { warehouseRuleId: ruleId }),
  };
}

/**
 * The state the warehouse must be in for a delivery note (one unload line for each product line) or for a credit note (one load line for each: the goods come back): the quantity in sale units, the free lines have no product and move nothing, in the warehouse and with the rule
 * the document chose, with the document as the reference of the movements. A product that is not kept in stock, a service or a kit is dealt with by the stock service.
 *
 * @param body The validated body.
 * @param prepared What was prepared for it (its warehouse is not `null`).
 * @param number The number as printed (with the sectional).
 */
export function stockTargetOf(body: DocumentBody, prepared: PreparedDocument, number: string): StockTarget {
  const moved: StockLine[] = prepared.calculated.lines.flatMap((line) => (line.product === null ? [] : [stockLineOf(line, line.product.id.toHexString())]));
  const { storageId, ruleId } = prepared.warehouse!;
  return {
    companyId: body.companyId,
    placeId: body.placeId,
    date: body.date,
    unload: body.type === 'credit-note' ? [] : moved,
    load: body.type === 'credit-note' ? moved : [],
    ...(storageId === null ? {} : { storageId }),
    ...(ruleId === null ? {} : { ruleId }),
    reference: { type: body.type, date: body.date, number },
    // The lots and the serial numbers a user named are checked as for a manual operation; the ones copied from an invoice (a credit note) are never refused.
    ...(prepared.calculated.lines.some((line) => line.copied !== true) ? { strict: true as const } : {}),
  };
}

/**
 * The line of the warehouse for a line of a document (step LT3): a lot a user named is an explicit lot (`lots`, refused when it has not enough stock or is unknown), a lot copied from an invoice is a soft one (`lotRef`, never refused), and the serial numbers go with the line.
 * Without a lot the stock allocates by itself.
 */
function stockLineOf(line: CalcLine, productId: string): StockLine {
  const base = { productId, quantity: line.quantity, unit: 'sale' as const, ...(line.serials === undefined ? {} : { serials: line.serials }) };
  if (line.copied !== true) {
    return line.lot === undefined ? base : { ...base, lots: [{ lotId: line.lot.id!.toHexString(), quantity: line.quantity }] };
  }
  const code = line.lot?.code != null && normalizeSerial(line.lot.code) === line.lot.code ? line.lot.code : undefined;
  const id = line.lot?.id?.toHexString();
  // The lot the invoice line was resolved to when it was sold is the one the goods come back to, whatever has happened to the lots since.
  const pinned = line.lot?.resolvedId;
  const lotRef = pinned instanceof ObjectId ? { id: pinned.toHexString(), pinned: true as const } : pinned === null ? { pinned: true as const } : id === undefined && code === undefined ? undefined : { ...(id === undefined ? {} : { id }), ...(code === undefined ? {} : { code }) };
  return { ...base, ...(lotRef === undefined ? {} : { lotRef }), ...(line.lot === undefined && line.serials === undefined ? {} : { soft: true as const }) };
}

/** What building the document of a credit note needs. */
export interface CreditInput {
  readonly id: ObjectId;
  /** The user who made it; `null` for the server of a point of sale. */
  readonly userId: ObjectId | null;
  /** The body, with the note the credit note has (the default one when the user wrote none). */
  readonly body: DocumentBody;
  readonly prepared: PreparedDocument;
  /** The invoice it corrects; `null` for a free credit note. */
  readonly invoice: Document | null;
  readonly reservation: NumberReservation;
  /** The `progressivo_invio` of the electronic invoice; `null` when it is not sent. */
  readonly progressive: number | null;
  /** The group, written in the document only when it goes to the send queue. */
  readonly groupId: ObjectId | null;
  readonly now: Date;
}

/**
 * The document of a credit note in the shape of the legacy `doc3`: the fields the body decides (the same ones every document written by hand has), the number, the link to the invoice it corrects (`fromDocumentId`, which the e-invoicing worker reads to cite it) and, copied from
 * that invoice, the sale (`saleId`, `saleTimestampId`: the credit note is a document only, never a sale, as in the legacy), and the state of sending (`notQueued` through a hub, until its record is in the send queue).
 *
 * @param input The body, what was prepared for it and what was reserved.
 * @returns The document to insert (without `floodCloud`: the caller adds it).
 */
export function buildCreditDocument(input: CreditInput): Document {
  const { body, prepared, invoice } = input;
  return {
    _id: input.id,
    userId: input.userId,
    type: 'credit-note',
    companyId: body.companyId,
    number: input.reservation.number,
    prefixSuffix: input.reservation.prefixSuffix,
    ...documentFields(body, prepared, undefined),
    totalLastPrices: 0,
    saleId: invoice?.['saleId'] ?? null,
    saleTimestampId: invoice?.['saleTimestampId'] ?? null,
    ...(invoice === null ? {} : { fromDocumentId: invoice['_id'] }),
    status: null,
    fattura_elettronica: { tipo: CREDIT_NOTE_TYPE, progressivo_invio: input.progressive },
    sendStatus: prepared.invoice!.hub === null ? null : 'notQueued',
    ...(input.groupId === null ? {} : { groupId: input.groupId }),
    insertDate: input.now,
    updateDate: input.now,
  };
}
