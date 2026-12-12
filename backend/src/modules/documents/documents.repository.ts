import type { Collection, Db, Document, Filter, ObjectId, Sort } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';
import { CREDIT_NOTE_PROJECTION, CREDIT_OVERVIEW_LIMIT } from './documents.credit.ts';
import { LINK_PROJECTION } from './documents.mapper.ts';

/** The fields of a sale a summary invoice reads (step DOC4b): what it sold at each tax rate, how it was discounted, the numbers of its receipt, and what decides whether it can be gathered. */
const SALE_SOURCE_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  products: 1,
  finalTotalTaxable: 1,
  finalTotalCheckout: 1,
  fiscalReceiptInfo: 1,
  date: 1,
  receiptType: 1,
  'customer._id': 1,
  companyId: 1,
  placeId: 1,
  status: 1,
  fiscalState: 1,
  unpaid: 1,
  sType: 1,
});

/** Most credit notes of an invoice the detail reads. */
export const CREDIT_NOTES_LIMIT = 20;

/** The reads of the documents of a group (the legacy owns them: nothing is ever written here) and the names a CSV needs. */
export interface DocumentsRepository {
  /**
   * A page of documents, the newest first (by date, then by id).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the filters and the position of the page, from `documentsFilter`.
   * @param limit How many documents to read.
   * @param projection The fields to read (`ROW_PROJECTION`, `CSV_PROJECTION`).
   * @param sort The order, in the keys of the index of the table; the newest first when omitted.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  page(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number, projection: Readonly<Record<string, 1>>, sort?: Sort): Promise<Document[]>;
  /**
   * Runs the aggregation of a page of the table in the order of a field the index does not serve (`number`, `total`), with the time limit of the lists and never spilling to disk.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param pipeline The pipeline of `listPipeline`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  aggregate(principal: ScopeHolder, access: GroupAccess, pipeline: Document[]): Promise<Document[]>;
  /**
   * How many documents a query has, counted up to `cap + 1`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters.
   * @param cap The largest count that matters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  count(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, cap: number): Promise<number>;
  /**
   * One document, whole.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the type and the id.
   * @returns The stored document, or `null` when no document matches.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findOne(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /**
   * Some documents, whole (the XML of a download is built from the whole document).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the types and the ids.
   * @param limit How many documents to read at most.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findMany(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * The few fields that identify the documents others are linked to (the invoices some credit notes correct).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the ids.
   * @param limit How many documents to read at most.
   * @returns The documents with the fields of `LINK_PROJECTION`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  links(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * The credit notes that correct an invoice, the newest first, at most {@link CREDIT_NOTES_LIMIT}.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the type `credit-note` and `fromDocumentId`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  creditNotes(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>): Promise<Document[]>;
  /**
   * The credit notes of an invoice with the fields the overview of what is credited reads (`CREDIT_NOTE_PROJECTION`), the newest first, at most {@link CREDIT_OVERVIEW_LIMIT}. The caller read the invoice inside its perimeter; its credit notes are of the same point of sale.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param invoiceId The invoice.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  creditsOf(principal: ScopeHolder, access: GroupAccess, invoiceId: ObjectId): Promise<Document[]>;
  /**
   * The `sType` flag of one sale of the group, read by id with nothing else of it.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id The sale.
   * @returns The sale with only `sType` and `fullMeal` (the send queue reads it), or `null` when there is no such sale.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  saleFlag(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  /**
   * The sale of an invoice with the lines and the discount it keeps, for the invoice that is changed without its lines (step DOC4c).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id The sale.
   * @returns The sale with `sType`, `fullMeal`, `products`, `adjustmentType`, `discountPercentage`, `discountValue` and `floodCloud.warehouse` (the warehouse and the rule the sale moves with), or `null` when there is no such sale.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  saleOfInvoice(principal: ScopeHolder, access: GroupAccess, id: ObjectId): Promise<Document | null>;
  /**
   * Which of some sales of the group are not fiscal (`sType` anything but `false`, `null` or missing, the rule of `isNonFiscalSale`), read by id with nothing else of them: the sales a summary invoice of the legacy gathered may be such sales, and the detail of the invoice
   * does not name them without the UM mode.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The sales, at most 100.
   * @returns The hexadecimal ids of the ones that are not fiscal (a sale that does not exist is not among them).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  nonFiscalSales(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Set<string>>;
  /**
   * Some sales of the group with the fields a summary invoice reads (`SALE_SOURCE_PROJECTION`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the ids.
   * @param limit How many sales to read at most.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  salesOf(principal: ScopeHolder, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * The names of some places of the group (the points of sale of a page of documents).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The places, at most a batch of documents.
   * @returns The name by hexadecimal id; a place without a name is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  placeNames(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The names of some product categories of the group.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The categories the lines of a batch of documents name.
   * @returns The `name` (a text by language) by hexadecimal id.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  categoryNames(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, Document>>;
  /**
   * Which of some products of the group are generic ones (their description is the user's: the write of a document accepts it on a line).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The products the lines of a document name, at most the lines of a document.
   * @returns The hexadecimal ids of the ones that are generic; a product that does not exist is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  genericProducts(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[]): Promise<Set<string>>;
}

/**
 * Builds the repository of the documents. The `documents` collection of a group database is read through the verified group access; every read has a time limit and a bound, and the projections are fixed lists of fields. Nothing is written, and no index is created
 * here (`createDocumentsIndexGuard` does, once per group).
 *
 * @param databases Database accessor.
 */
export function createDocumentsRepository(databases: Databases): DocumentsRepository {
  const group = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases);
  const documents = (principal: ScopeHolder, access: GroupAccess) => group(principal, access).collection('documents');
  /** The `name` fields of some documents of a collection, by hexadecimal id. */
  const named = async (principal: ScopeHolder, access: GroupAccess, open: (db: Db) => Collection<Document>, ids: readonly ObjectId[]): Promise<Map<string, Document>> => {
    if (ids.length === 0) {
      return new Map();
    }
    const found = await bounded(() => open(group(principal, access)).find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
    return new Map(found.map((entry): [string, Document] => [(entry['_id'] as ObjectId).toHexString(), entry]));
  };
  return {
    page: (principal, access, filter, limit, projection, sort = { date: -1, _id: -1 }) => bounded(() => documents(principal, access).find(filter, { projection: { ...projection }, sort, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    aggregate: (principal, access, pipeline) => bounded(() => documents(principal, access).aggregate(pipeline, { maxTimeMS: LIST_MAX_TIME_MS, allowDiskUse: false }).toArray()),

    count: (principal, access, filter, cap) => bounded(() => documents(principal, access).countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS })),

    findOne: (principal, access, filter) => bounded(() => documents(principal, access).findOne(filter, { maxTimeMS: LIST_MAX_TIME_MS })),

    findMany: (principal, access, filter, limit) => bounded(() => documents(principal, access).find(filter, { limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    links: (principal, access, filter, limit) => bounded(() => documents(principal, access).find(filter, { projection: { ...LINK_PROJECTION }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    creditNotes: (principal, access, filter) => bounded(() => documents(principal, access).find(filter, { projection: { ...LINK_PROJECTION }, sort: { date: -1, _id: -1 }, limit: CREDIT_NOTES_LIMIT, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    creditsOf: (principal, access, invoiceId) =>
      bounded(() => documents(principal, access).find({ type: 'credit-note', fromDocumentId: either(invoiceId) }, { projection: { ...CREDIT_NOTE_PROJECTION }, sort: { date: -1, _id: -1 }, limit: CREDIT_OVERVIEW_LIMIT, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    saleFlag: (principal, access, id) => bounded(() => group(principal, access).collection('sales').findOne({ _id: id }, { projection: { sType: 1, fullMeal: 1 }, maxTimeMS: LIST_MAX_TIME_MS })),

    saleOfInvoice: (principal, access, id) => bounded(() => group(principal, access).collection('sales').findOne({ _id: id }, { projection: { sType: 1, fullMeal: 1, products: 1, adjustmentType: 1, discountPercentage: 1, discountValue: 1, 'floodCloud.warehouse': 1 }, maxTimeMS: LIST_MAX_TIME_MS })),

    nonFiscalSales: async (principal, access, ids) => {
      const found = await bounded(() =>
        group(principal, access)
          .collection('sales')
          .find({ _id: { $in: [...ids] }, sType: { $nin: [false, null] } }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return new Set(found.map((sale) => (sale['_id'] as ObjectId).toHexString()));
    },

    salesOf: (principal, access, filter, limit) => bounded(() => group(principal, access).collection('sales').find(filter, { projection: { ...SALE_SOURCE_PROJECTION }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    placeNames: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await bounded(() => groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }));
      return new Map(found.flatMap((place) => (typeof place['name'] === 'string' && place['name'] !== '' ? [[(place['_id'] as ObjectId).toHexString(), place['name']] as [string, string]] : [])));
    },

    categoryNames: (principal, access, ids) => named(principal, access, (db) => db.collection('products_categories'), ids),

    genericProducts: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Set();
      }
      const found = await bounded(() => group(principal, access).collection('products').find({ _id: { $in: [...ids] }, generic: true }, { projection: { _id: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Set(found.map((product) => (product['_id'] as ObjectId).toHexString()));
    },
  };
}
