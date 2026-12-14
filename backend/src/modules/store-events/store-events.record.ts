import type { ClientSession, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { resourceKindOf } from './store-events.document.ts';
import type { StoreEventInput } from './store-events.document.ts';

/**
 * Records an event of a point of sale and returns its number. It runs **only inside an open transaction of the group** (it refuses to run without one: a failure between its two writes would leave a hole for good): the counter of the store is incremented and the event inserted with the new number in
 * the same transaction as the resource it is about, so a number that is visible implies that every previous one is, and an aborted transaction leaves neither an event nor a hole. Two writers of the same store touch the same counter document, so MongoDB makes one
 * of them repeat (the driver retries the transaction).
 *
 * The caller makes sure the unique index of the events is there before it opens the transaction (the guard of `store-events.indexes.ts`), and announces the number with `StoreEventsService.announce` after the commit.
 *
 * @param databases Database accessor (the plain one: the session is passed to each write here).
 * @param session The session of the open transaction that writes the resource.
 * @param caller The authenticated caller.
 * @param access The verified group access.
 * @param placeId The point of sale the event belongs to, already checked by the caller against its own perimeter.
 * @param event The kind of the event and the resource.
 * @param now The instant of the event.
 * @returns The number of the event in the registry of the point of sale, starting from 1.
 * @throws {Error} When the session has no open transaction.
 */
export async function recordStoreEvent(databases: Databases, session: ClientSession, caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, event: StoreEventInput, now: Date): Promise<number> {
  if (!session.inTransaction()) {
    throw new Error('An event of a store is recorded only inside a transaction');
  }
  const db = groupDatabaseFor(caller, access, databases);
  const counter = await db.collection('store_event_counters').findOneAndUpdate({ _id: placeId }, { $inc: { lastSeq: 1 } }, { upsert: true, returnDocument: 'after', session, projection: { lastSeq: 1 } });
  const seq = counter!['lastSeq'] as number;
  await db.collection('store_events').insertOne({ placeId, seq, type: event.type, resourceKind: resourceKindOf(event.type), resourceId: event.resourceId, occurredAt: now }, { session });
  return seq;
}
