import type { Collection, Db, Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { MAX_SOURCES } from '../documents/documents.write.schemas.ts';
import type { GroupCursor } from './deferred-invoices.cursor.ts';
import type { DeferredSource } from './deferred-invoices.schemas.ts';

/**
 * The reads of the tool of the deferred invoices (`doc/Tasks.md` step DOC12a): the sources grouped by company and customer in one aggregation, the kind and the point of sale of the sources a group names, and the payment terms of a customer. Nothing is written here: the invoices are made by
 * the service of the documents. Every read has a time limit and a bound, and names the fields it needs.
 *
 * @module
 */

/** One group of sources as the aggregation gives it: a company and a customer (`null` for the sources that have none). */
export interface CandidateRow {
  /** The company, as a hexadecimal id. */
  readonly company: string;
  /** The customer, as a hexadecimal id; `null` for the sources that have no valid one. */
  readonly customer: string | null;
  readonly count: number;
  /** What the sources add up to (the total of a delivery note, the total of the receipt of a sale). */
  readonly total: number;
  /** What the sales left unpaid (`0` for the delivery notes). */
  readonly unpaid: number;
  /** The points of sale of the sources, as hexadecimal ids. */
  readonly placeIds: readonly string[];
  /** The oldest and the newest date of the sources (the aggregation only reads sources with a valid date). */
  readonly firstDate: Date;
  readonly lastDate: Date;
  /** The oldest sources of the group, at most {@link MAX_SOURCES}. */
  readonly ids: readonly ObjectId[];
  /** What the copy of the customer in the first source says (as stored: the service reads what it can use). */
  readonly customerCopy: { readonly companyName: unknown; readonly name: unknown; readonly surname: unknown; readonly type: unknown };
}

/** A page of groups: the groups with a customer (one more than asked for tells that there are more) and the sources with none, one row per company. */
export interface CandidatesRead {
  readonly groups: readonly CandidateRow[];
  readonly withoutCustomer: readonly CandidateRow[];
}

/** What a source is read as: the sources of one kind and, for each, the point of sale and the kind. */
export interface SourceHead {
  readonly id: ObjectId;
  readonly placeId: unknown;
  /** The `receiptType` of a sale, the `type` of a document. */
  readonly kind: unknown;
}

/** A sale of a selection as the check of what an invoice can gather needs it: the state fields as stored (the service judges them) and the references as stored (company and customer). */
export interface SelectedSale {
  readonly id: ObjectId;
  readonly company: unknown;
  readonly customer: unknown;
  readonly receiptType: unknown;
  readonly fiscalState: unknown;
  readonly status: unknown;
  readonly unpaid: unknown;
}

/** What the customer says about how he pays (the e-invoicing section of the contact). */
export interface PaymentTerms {
  readonly conditions: unknown;
  readonly method: unknown;
}

/** The reads of the deferred invoices. */
export interface DeferredInvoicesRepository {
  /**
   * The sources that match the filter, grouped by company and customer, in the order of the groups (company, then customer), after a cursor.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param source The kind of source: it says the collection and the fields of the customer and of the total.
   * @param filter The perimeter of the caller and what an invoice can gather, already built.
   * @param after The group the page continues after; `null` for the first page.
   * @param limit How many groups to read, one more than the page has (to tell whether there are more).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  candidates(principal: AuthPrincipal, access: GroupAccess, source: DeferredSource, filter: Filter<Document>, after: GroupCursor | null, limit: number): Promise<CandidatesRead>;
  /**
   * How many groups with a customer the sources that match the filter make, counting no more than `max + 1` (enough to tell that an export is too large).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param source The kind of source.
   * @param filter The perimeter of the caller and what an invoice can gather, already built.
   * @param max The most groups an export holds.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  countGroups(principal: AuthPrincipal, access: GroupAccess, source: DeferredSource, filter: Filter<Document>, max: number): Promise<number>;
  /**
   * The groups with a customer of the sources that match the filter, in the order of the candidates (company, then customer), at most `limit`, in batches of `batchSize`: one aggregation whose cursor is read as the batches are consumed, so an export reads the sources once whatever its size.
   * The rows carry no ids of the sources (`ids` is empty): an export does not need them.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param source The kind of source.
   * @param filter The perimeter of the caller and what an invoice can gather, already built.
   * @param limit The most groups to read.
   * @param batchSize The groups of each batch.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit ({@link EXPORT_GROUPS_MAX_TIME_MS}).
   */
  streamGroups(principal: AuthPrincipal, access: GroupAccess, source: DeferredSource, filter: Filter<Document>, limit: number, batchSize: number): AsyncGenerator<CandidateRow[]>;
  /**
   * The point of sale and the kind of the sources a group names, inside the perimeter of the caller; a source that does not exist, is of another group or is outside the perimeter is simply missing.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param source The kind of source.
   * @param filter The perimeter of the caller and the ids.
   * @param limit How many sources the group names.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  heads(principal: AuthPrincipal, access: GroupAccess, source: DeferredSource, filter: Filter<Document>, limit: number): Promise<SourceHead[]>;
  /**
   * The sales of a selection that match the filter, with what the check of an invoice needs; a sale that does not exist, is of another group, is outside the perimeter or is not fiscal is simply missing.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param filter The perimeter of the caller, the ids and the fiscal sales, already built.
   * @param limit How many sales the selection names.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  selection(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<SelectedSale[]>;
  /**
   * How a customer pays, from his contact (never one in the trash).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param contactId The customer.
   * @returns The conditions and the way of payment as stored; `null` when the contact does not exist.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  paymentTerms(principal: AuthPrincipal, access: GroupAccess, contactId: ObjectId): Promise<PaymentTerms | null>;
}

/** Where each kind of source keeps its customer and its total. */
const LAYOUT: Readonly<Record<DeferredSource, { readonly customer: string; readonly total: string; readonly unpaid: boolean }>> = Object.freeze({
  receipts: { customer: 'customer', total: 'finalTotalCheckout', unpaid: true },
  charges: { customer: 'customer', total: 'finalTotalCheckout', unpaid: true },
  deliveries: { customer: 'counterpart', total: 'total', unpaid: false },
});

/** The collection of the group database a kind of source lives in: the sales for the receipts and the charges, the documents for the delivery notes. Only read. */
const collectionOf = (database: Db, source: DeferredSource): Collection<Document> => (source === 'deliveries' ? database.collection('documents') : database.collection('sales'));

/** `$cond` that keeps a number the aggregation can add (not a text, a `NaN` or an infinity) and gives `0` for any other value. */
function finite(expression: string): Document {
  return {
    $let: {
      vars: { value: expression },
      in: { $cond: [{ $and: [{ $in: [{ $type: '$$value' }, ['double', 'int', 'long']] }, { $gt: ['$$value', -Infinity] }, { $lt: ['$$value', Infinity] }] }, '$$value', 0] },
    },
  };
}

/** An id as it is stored (an `ObjectId`, or text in the old documents) as a hexadecimal text; `null` for anything that is not an id. */
function hexOf(expression: string): Document {
  return { $let: { vars: { text: { $toString: expression } }, in: { $cond: [{ $regexMatch: { input: '$$text', regex: '^[0-9a-f]{24}$' } }, '$$text', null] } } };
}

/** Time limit of the aggregation an export of the candidates reads: it groups a whole period once, so it has more time than a page of the list. */
export const EXPORT_GROUPS_MAX_TIME_MS = 30_000;

/**
 * The `$group` of the candidates: the sources by company and customer (both as hexadecimal ids, `null` when not valid), with their count, totals, points of sale, dates and the copy of the customer of the first one.
 *
 * @param source The kind of source.
 * @param withIds Whether each group keeps the ids of its oldest sources (the list does, an export does not).
 */
function groupStage(source: DeferredSource, withIds: boolean): Document {
  const layout = LAYOUT[source];
  const customer = `$${layout.customer}`;
  return {
    $group: {
      _id: { company: hexOf('$companyId'), customer: hexOf(`${customer}._id`) },
      count: { $sum: 1 },
      total: { $sum: finite(`$${layout.total}`) },
      unpaid: { $sum: layout.unpaid ? finite('$unpaid') : 0 },
      places: { $addToSet: hexOf('$placeId') },
      firstDate: { $min: '$date' },
      lastDate: { $max: '$date' },
      ...(withIds ? { ids: { $topN: { n: MAX_SOURCES, sortBy: { date: 1, _id: 1 }, output: '$_id' } } } : {}),
      companyName: { $first: `${customer}.companyName` },
      name: { $first: `${customer}.name` },
      surname: { $first: `${customer}.surname` },
      customerType: { $first: '$customerType' },
    },
  };
}

/** The most companies without a customer one page reports. */
const WITHOUT_CUSTOMER_MAX = 50;

/** A row of the aggregation as the service reads it. */
function rowOf(raw: Document): CandidateRow {
  const key = raw['_id'] as { readonly company: string; readonly customer: string | null };
  return {
    company: key.company,
    customer: key.customer,
    count: raw['count'] as number,
    total: raw['total'] as number,
    unpaid: raw['unpaid'] as number,
    placeIds: (raw['places'] as (string | null)[]).filter((id): id is string => id !== null),
    firstDate: raw['firstDate'] as Date,
    lastDate: raw['lastDate'] as Date,
    ids: (raw['ids'] as ObjectId[] | undefined) ?? [],
    customerCopy: { companyName: raw['companyName'], name: raw['name'], surname: raw['surname'], type: raw['customerType'] },
  };
}

/**
 * Builds the repository of the deferred invoices over a database accessor.
 *
 * @param databases Database accessor.
 */
export function createDeferredInvoicesRepository(databases: Databases): DeferredInvoicesRepository {
  return {
    candidates: async (principal, access, source, filter, after, limit) => {
      const [found] = await bounded(() =>
        collectionOf(groupDatabaseFor(principal, access, databases), source)
          .aggregate(
            [
              { $match: filter },
              groupStage(source, true),
              // A source with no valid company can never be invoiced: it is not listed.
              { $match: { '_id.company': { $ne: null } } },
              {
                $facet: {
                  groups: [
                    { $match: { '_id.customer': { $ne: null }, ...(after === null ? {} : { $or: [{ '_id.company': { $gt: after.company } }, { '_id.company': after.company, '_id.customer': { $gt: after.customer } }] }) } },
                    { $sort: { '_id.company': 1, '_id.customer': 1 } },
                    { $limit: limit },
                  ],
                  withoutCustomer: [{ $match: { '_id.customer': null } }, { $sort: { '_id.company': 1 } }, { $limit: WITHOUT_CUSTOMER_MAX }],
                },
              },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      const facets = found as { readonly groups: Document[]; readonly withoutCustomer: Document[] };
      return { groups: facets.groups.map(rowOf), withoutCustomer: facets.withoutCustomer.map(rowOf) };
    },

    countGroups: async (principal, access, source, filter, max) => {
      const layout = LAYOUT[source];
      const [found] = await bounded(() =>
        collectionOf(groupDatabaseFor(principal, access, databases), source)
          .aggregate(
            [
              { $match: filter },
              { $group: { _id: { company: hexOf('$companyId'), customer: hexOf(`$${layout.customer}._id`) } } },
              { $match: { '_id.company': { $ne: null }, '_id.customer': { $ne: null } } },
              { $limit: max + 1 },
              { $count: 'groups' },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      return (found?.['groups'] as number | undefined) ?? 0;
    },

    streamGroups: async function* (principal, access, source, filter, limit, batchSize) {
      const cursor = collectionOf(groupDatabaseFor(principal, access, databases), source).aggregate(
        [{ $match: filter }, groupStage(source, false), { $match: { '_id.company': { $ne: null }, '_id.customer': { $ne: null } } }, { $sort: { '_id.company': 1, '_id.customer': 1 } }, { $limit: limit }],
        { batchSize, allowDiskUse: true, maxTimeMS: EXPORT_GROUPS_MAX_TIME_MS },
      );
      const iterator = cursor[Symbol.asyncIterator]();
      try {
        let batch: CandidateRow[] = [];
        for (;;) {
          const step = await bounded(() => iterator.next());
          if (step.done === true) {
            break;
          }
          batch.push(rowOf(step.value as Document));
          if (batch.length >= batchSize) {
            yield batch;
            batch = [];
          }
        }
        if (batch.length > 0) {
          yield batch;
        }
      } finally {
        await cursor.close();
      }
    },

    heads: async (principal, access, source, filter, limit) => {
      const found = await bounded(() =>
        collectionOf(groupDatabaseFor(principal, access, databases), source)
          .find(filter, { projection: { placeId: 1, receiptType: 1, type: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((document) => ({ id: document['_id'] as ObjectId, placeId: document['placeId'], kind: source === 'deliveries' ? document['type'] : document['receiptType'] }));
    },

    selection: async (principal, access, filter, limit) => {
      const found = await bounded(() =>
        collectionOf(groupDatabaseFor(principal, access, databases), 'receipts')
          .find(filter, { projection: { companyId: 1, 'customer._id': 1, receiptType: 1, fiscalState: 1, status: 1, unpaid: 1 }, limit, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((document) => ({
        id: document['_id'] as ObjectId,
        company: document['companyId'],
        customer: (document['customer'] as Document | undefined)?.['_id'],
        receiptType: document['receiptType'],
        fiscalState: document['fiscalState'],
        status: document['status'],
        unpaid: document['unpaid'],
      }));
    },

    paymentTerms: async (principal, access, contactId) => {
      const contact = await bounded(() =>
        groupDatabaseFor(principal, access, databases)
          .collection('contacts')
          .findOne({ _id: contactId, trash: { $ne: true } }, { projection: { 'fattura_elettronica.condizioni_pagamento': 1, 'fattura_elettronica.modalita_pagamento': 1 }, maxTimeMS: LIST_MAX_TIME_MS }),
      );
      if (contact === null) {
        return null;
      }
      const section = contact['fattura_elettronica'] as Document | undefined;
      return { conditions: section?.['condizioni_pagamento'], method: section?.['modalita_pagamento'] };
    },
  };
}
