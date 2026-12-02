import { ObjectId } from 'mongodb';
import type { ReadOnlyDb } from '../db/clusters.ts';
import { OBJECT_ID_PATTERN } from '../db/names.ts';
import type { ReadOptions } from '../semantic/scope.ts';
import { CONTACT_CHUNK } from './contacts.ts';

/** How a tag came to a customer: set by hand, or stored the first time an `earned` rule found it true. */
export type StoredOrigin = 'manual' | 'earned';

/** The tags stored for customers: customer id, then tag id, then origin. */
export type StoredTags = Map<string, Map<string, StoredOrigin>>;

/** Text id of a stored reference: an ObjectId or the 24-hex text of one (the query only matches those two forms). */
const hexOf = (value: unknown): string => (value instanceof ObjectId ? value.toHexString() : String(value));

/** Both forms (ObjectId and text) an id may be stored in. */
const bothForms = (ids: readonly string[]): Array<ObjectId | string> => ids.flatMap((id) => [ObjectId.createFromHexString(id), id]);

/**
 * Reads the tags stored for some customers. This is the only read of `crm_customer_tags`: always with `tagId: { $in: <the tag ids sent by the backend> }` (the index `tagId_1`) and the customers of the
 * pass, in passes of {@link CONTACT_CHUNK}, with a projection of three fields and a limit; nothing else of the collection is ever read. A row with an origin other than `manual` or `earned` is ignored. The service never writes this collection.
 *
 * @param db The database of the group.
 * @param tagIds The tags to read (hex ids); nothing is read when there is none.
 * @param customerIds The customers (hex ids): the only ones kept.
 * @param options Time limit and cancellation of every read.
 * @param onRows Called with the number of rows of each pass, before they are kept (the caller charges the memory and may refuse).
 * @returns The stored tags of the customers.
 */
export async function loadStoredTags(db: ReadOnlyDb, tagIds: readonly string[], customerIds: readonly string[], options: ReadOptions, onRows: (rows: number) => Promise<void> | void): Promise<StoredTags> {
  const stored: StoredTags = new Map();
  if (tagIds.length === 0) {
    return stored;
  }
  for (let start = 0; start < customerIds.length; start += CONTACT_CHUNK) {
    const chunk = customerIds.slice(start, start + CONTACT_CHUNK);
    const rows = await db
      .collection('crm_customer_tags')
      .find({ tagId: { $in: bothForms(tagIds) }, customerId: { $in: bothForms(chunk) } }, { projection: { _id: 0, customerId: 1, tagId: 1, origin: 1 }, limit: chunk.length * tagIds.length * 2, maxTimeMS: options.maxTimeMs, signal: options.signal })
      .toArray();
    await onRows(rows.length);
    for (const row of rows) {
      if (row['origin'] === 'manual' || row['origin'] === 'earned') {
        const customerId = hexOf(row['customerId']);
        const held = stored.get(customerId) ?? new Map<string, StoredOrigin>();
        held.set(hexOf(row['tagId']), row['origin']);
        stored.set(customerId, held);
      }
    }
  }
  return stored;
}
