import type { Document, ObjectId } from 'mongodb';
import { tableStateKey } from '../store-table-states/store-table-states.document.ts';
import { CANONICAL_BILL_ID } from '../table-qr/table-qr.places.ts';

/** What the documents read for a table say: there is no bill, there is one the cloud cannot handle, or there is one written by the new store. */
export type StoredBill =
  | { readonly kind: 'none' }
  /** A bill that is not one of the new store: a document of the legacy, two documents for the table, or a bill without a canonical id. */
  | { readonly kind: 'unsynced'; readonly stored: Document }
  | { readonly kind: 'synced'; readonly stored: Document; readonly billId: string; readonly rev: number };

/** The revision of a stored bill, `0` for one written before the revisions existed. */
export const revOf = (cloud: Document | undefined): number => (typeof cloud?.['rev'] === 'number' && Number.isSafeInteger(cloud['rev']) && cloud['rev'] >= 0 ? cloud['rev'] : 0);

/**
 * Tells what the documents read for one table are. A bill is the one of the new store only when it is the single document of the table, was written by the key of the store (`floodCloud.key` is `<placeId>|<tableId>`) and has a canonical `billId`: anything else is shown as `notSynced` and nothing of it is exposed.
 *
 * @param documents The documents read for the table (`TableBillReader`).
 * @param placeId The place.
 * @param tableId The id of the table.
 */
export function readStoredBill(documents: readonly Document[], placeId: ObjectId, tableId: string): StoredBill {
  const stored = documents[0];
  if (stored === undefined) {
    return { kind: 'none' };
  }
  const cloud = stored['floodCloud'] as Document | undefined;
  const billId: unknown = cloud?.['billId'];
  if (documents.length === 1 && cloud?.['key'] === tableStateKey(placeId, tableId) && typeof billId === 'string' && CANONICAL_BILL_ID.test(billId)) {
    return { kind: 'synced', stored, billId, rev: revOf(cloud) };
  }
  return { kind: 'unsynced', stored };
}
