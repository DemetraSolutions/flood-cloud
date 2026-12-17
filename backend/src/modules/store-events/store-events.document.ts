import type { ObjectId } from 'mongodb';

/** The kinds of event the store receives, in the order of the contract (`doc/Tasks.md` §9-duovicies.5). */
export const STORE_EVENT_TYPES = Object.freeze(['order.created', 'order.canceled', 'tableReservation.created', 'tableReservation.updated', 'tableReservation.canceled', 'tableQrKey.rotated', 'tableQr.tableRegenerated', 'tablePayment.held', 'tablePayment.released', 'tablePayment.confirmed'] as const);

/** A kind of event. */
export type StoreEventType = (typeof STORE_EVENT_TYPES)[number];

/** What an event is about: an order of the integrations, a table reservation, a payment of a table (`tablePayment`, the id of a document of `table_payments`) or the QR codes of the tables of the point of sale (the resource is the point of sale itself and the store reads it again with `GET /store-context/table-qr`: the event holds no secret and no table). */
export type StoreEventResourceKind = 'order' | 'tableReservation' | 'tableQr' | 'tablePayment';

/** Largest page of the events and the default one. */
export const STORE_EVENTS_MAX_LIMIT = 50;

/** How long an event is kept before the TTL index removes it: 14 days. */
export const STORE_EVENTS_TTL_SECONDS = 14 * 24 * 60 * 60;

/** The step of the presence of a store: `seenAt` moves at most once every 30 seconds. */
export const STORE_PRESENCE_STEP_MS = 30_000;

/** What a writer records: the kind of the event and the resource it is about (the identifier of the document). */
export interface StoreEventInput {
  readonly type: StoreEventType;
  readonly resourceId: ObjectId;
}

/** An event of the registry as it is stored: it holds no personal data, only what the store needs to read the resource afterwards. */
export interface StoredStoreEvent {
  readonly seq: number;
  readonly type: StoreEventType;
  readonly resourceKind: StoreEventResourceKind;
  readonly resourceId: ObjectId;
  readonly occurredAt: Date;
}

/**
 * The kind of resource an event is about, derived from its type (the prefix before the dot).
 *
 * @param type The kind of event.
 */
export function resourceKindOf(type: StoreEventType): StoreEventResourceKind {
  if (type.startsWith('tableQr')) {
    return 'tableQr';
  }
  if (type.startsWith('tablePayment.')) {
    return 'tablePayment';
  }
  return type.startsWith('order.') ? 'order' : 'tableReservation';
}
