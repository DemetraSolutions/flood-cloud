import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import { bounded, MAX_TIME_EXPIRED } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { LeanSale } from './receipts-invoices.sales.ts';

/**
 * The reads of the report "receipts and invoices" (step DOC11a): closures, the receipts of the printers added up by the database, the refunds and the lines of the receipts of the printers that have to be rebuilt (streamed, never held), the invoices and the names and time zones of the places. Every read has
 * a time limit and a bound, a fixed projection and the perimeter of the caller; nothing is written.
 *
 * @module
 */

/** Longest a read of the report may run on the server, in milliseconds (the report adds up a month of a whole group). */
export const REPORT_MAX_TIME_MS = 30_000;

/** The receipts of a place on a printer: a fiscal receipt is of a place and a printer, with a number and the report it belongs to. */
export const FISCAL_RECEIPT: Filter<Document> = {
  receiptType: { $in: ['receipt', 'charge'] },
  sType: { $in: [false, null] },
  'fiscalReceiptInfo.number': { $ne: null },
  'fiscalReceiptInfo.reportNumber': { $ne: null },
};

/** Places in the two forms the legacy stores them in (an `ObjectId`, and text in the old documents). */
export const placeVariants = (ids: readonly string[]): (ObjectId | string)[] => ids.flatMap((id) => [ObjectId.createFromHexString(id), id]);

/** The reads of the report. */
export interface ReceiptsInvoicesRepository {
  /** The closures that match a filter, oldest first, at most `limit`. */
  closures(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, projection: Readonly<Record<string, 1>>, limit: number): Promise<Document[]>;
  /** The invoices and credit notes that match a filter, at most `limit`. */
  documents(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /** The names and time zones of the places, by hexadecimal id (a place that is not there is absent). */
  places(principal: AuthPrincipal, access: GroupAccess, ids: readonly string[]): Promise<Map<string, { readonly name: string | null; readonly timezone: unknown }>>;
  /** The sales of the printers whose closures are rebuilt, lean, with their lines and refunds, one at a time. */
  sales(principal: AuthPrincipal, access: GroupAccess, condition: Filter<Document>, limit: number): AsyncGenerator<LeanSale>;
  /** The invoices that match a filter and refer to receipts of the printers, lean: their place and their lines with the references, at most `limit`. */
  receiptReferences(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
}

/** Runs a read that streams, turning the time limit into `503` like {@link bounded}. */
async function* boundedStream<T>(open: () => AsyncIterable<T>): AsyncGenerator<T> {
  try {
    yield* open();
  } catch (error) {
    throw error instanceof MongoServerError && error.code === MAX_TIME_EXPIRED ? new AppError('SERVICE_UNAVAILABLE') : error;
  }
}

const leanRefunds: Document = {
  $map: {
    input: { $cond: [{ $isArray: '$refund' }, '$refund', []] },
    as: 'x',
    in: {
      c: '$$x.canceled',
      num: '$$x.fiscalReceiptInfo.number',
      r: '$$x.fiscalReceiptInfo.reportNumber',
      d: '$$x.fiscalReceiptInfo.date',
      a: '$$x.fiscalReceiptInfo.amount',
      pv: '$$x.returnedGoodsValue.priceTaxed',
      lines: { $map: { input: { $cond: [{ $isArray: '$$x.returnedGoods' }, '$$x.returnedGoods', []] }, as: 'g', in: { q: '$$g.returnedQt', t: '$$g.price.taxed', v: '$$g.price.taxData.value', n: '$$g.price.taxData.natura' } } },
    },
  },
};

const leanLines: Document = { $map: { input: { $cond: [{ $isArray: '$products' }, '$products', []] }, as: 'x', in: { q: '$$x.qt', t: '$$x.price.taxed', v: '$$x.price.taxData.value', n: '$$x.price.taxData.natura' } } };

/** The lean projection of a sale: where it was printed, when, and the figures of its receipt and of its refunds. */
const leanProjection: Document = {
  _id: 0,
  p: { $toLower: { $toString: '$placeId' } },
  s: { $ifNull: ['$device.settings.serialNumber', ''] },
  d: '$date',
  fs: '$fiscalState',
  num: '$fiscalReceiptInfo.number',
  r: '$fiscalReceiptInfo.reportNumber',
  a: { $ifNull: ['$fiscalReceiptInfo.amount', '$finalTotalCheckout'] },
  lines: leanLines,
  refunds: leanRefunds,
};

/**
 * The pipeline of the fiscal receipts and of the sales that have refunds, lean: the receipt (its report, amount and lines) and its refunds (with their lines), nothing else.
 *
 * @param condition The perimeter, the places, the printers and the period.
 * @param limit Most sales; one more is read to know whether there are more.
 */
export function salesPipeline(condition: Filter<Document>, limit: number): Document[] {
  return [
    { $match: { $and: [condition, { receiptType: { $in: ['receipt', 'charge'] }, sType: { $in: [false, null] } }, { $or: [{ 'fiscalReceiptInfo.number': { $ne: null }, 'fiscalReceiptInfo.reportNumber': { $ne: null } }, { 'refund.0': { $exists: true } }] }] } },
    { $project: leanProjection },
    { $limit: limit + 1 },
  ];
}

/** The pipeline of the invoices and credit notes: lean documents, with whether a line refers to a receipt of the printer (`SCONTRINO`). */
export function documentsPipeline(filter: Filter<Document>, limit: number): Document[] {
  return [
    { $match: filter },
    {
      $project: {
        type: 1,
        number: 1,
        ps: '$prefixSuffix',
        date: 1,
        placeId: 1,
        tipo: '$fattura_elettronica.tipo',
        total: 1,
        taxable: '$totalTaxable',
        tax: '$totalTax',
        receipts: {
          $gt: [
            {
              $size: {
                $filter: {
                  input: { $cond: [{ $isArray: '$records' }, '$records', []] },
                  as: 'line',
                  cond: { $in: ['SCONTRINO', { $cond: [{ $isArray: '$$line.XML.AltriDatiGestionali' }, '$$line.XML.AltriDatiGestionali.TipoDato', []] }] },
                },
              },
            },
            0,
          ],
        },
      },
    },
    { $limit: limit + 1 },
  ];
}

/**
 * The pipeline of the invoices that refer to receipts: the place and, for each line, what it sells and the references of the line (`SCONTRINO` with the day of the receipt).
 *
 * @param filter The perimeter, the period and the filters.
 * @param limit Most invoices; one more is read to know whether there are more.
 */
export function receiptReferencesPipeline(filter: Filter<Document>, limit: number): Document[] {
  return [
    { $match: { $and: [filter, { 'records.XML.AltriDatiGestionali.TipoDato': 'SCONTRINO' }] } },
    { $project: { _id: 0, placeId: 1, lines: { $map: { input: { $cond: [{ $isArray: '$records' }, '$records', []] }, as: 'line', in: { q: '$$line.qt', t: '$$line.price.taxed', refs: '$$line.XML.AltriDatiGestionali' } } } } },
    { $limit: limit + 1 },
  ];
}

/**
 * Builds the repository over the way the database of the group is opened and the way the places are read: the reads themselves are the same wherever they run (they are also run against a replica of production, read only, to verify the report).
 *
 * @param open Opens the database of the group for a verified caller.
 * @param places Reads the names and time zones of the places.
 */
export function repositoryOver(open: (principal: AuthPrincipal, access: GroupAccess) => Db, places: ReceiptsInvoicesRepository['places']): ReceiptsInvoicesRepository {
  const sales = (principal: AuthPrincipal, access: GroupAccess) => open(principal, access).collection('sales');
  return {
    closures: (principal, access, filter, projection, limit) =>
      bounded(() => open(principal, access).collection('pos_clousures').find(filter, { projection: { ...projection }, sort: { date: 1, _id: 1 }, limit: limit + 1, maxTimeMS: REPORT_MAX_TIME_MS }).toArray()),

    documents: (principal, access, filter, limit) => bounded(() => open(principal, access).collection('documents').aggregate(documentsPipeline(filter, limit), { maxTimeMS: REPORT_MAX_TIME_MS }).toArray()),

    places,

    sales: (principal, access, condition, limit) => boundedStream(() => sales(principal, access).aggregate<LeanSale>(salesPipeline(condition, limit), { maxTimeMS: REPORT_MAX_TIME_MS })),

    receiptReferences: (principal, access, filter, limit) => bounded(() => open(principal, access).collection('documents').aggregate(receiptReferencesPipeline(filter, limit), { maxTimeMS: REPORT_MAX_TIME_MS }).toArray()),
  };
}

/**
 * Builds the repository.
 *
 * @param databases Database accessor.
 */
export function createReceiptsInvoicesRepository(databases: Databases): ReceiptsInvoicesRepository {
  return repositoryOver((principal, access) => groupDatabaseFor(principal, access, databases), async (principal, access, ids) => {
    const found = new Map<string, { readonly name: string | null; readonly timezone: unknown }>();
    for (let start = 0; start < ids.length; start += 200) {
      const batch = ids.slice(start, start + 200).map((id) => ObjectId.createFromHexString(id));
      const places = await bounded(() => groupMirror(principal, access, databases, 'places').find({ _id: { $in: batch } }, { projection: { name: 1, timezone: 1 }, limit: batch.length, maxTimeMS: REPORT_MAX_TIME_MS }));
      for (const place of places) {
        found.set((place['_id'] as ObjectId).toHexString(), { name: typeof place['name'] === 'string' && place['name'] !== '' ? place['name'] : null, timezone: place['timezone'] });
      }
    }
    return found;
  });
}
