import type { Document } from 'mongodb';
import { isoValue, listValue, numberValue, textValue } from '../integration-orders/integration-orders.values.ts';
import { idOf, objectOf } from '../sales/sales.mapper.ts';
import { MINUTE_MS } from './public-reservations.document.ts';
import { publicStatusOf } from './public-reservations.states.ts';
import type { PublicReservationStatus } from './public-reservations.states.ts';

/** The most preferences a reservation shows (the store may write more than an integrator may: what a document holds past this is not shown). */
export const PUBLIC_RESERVATION_MAX_PREFERENCES = 50;

/** A reservation as the public API shows it: what the integrator sent, the state, and what the server of the place did with it. Never the key that made it, the tables, the versions or the customer of the registry. */
export interface PublicReservation {
  readonly id: string | null;
  readonly placeId: string | null;
  readonly reference: string | null;
  readonly status: PublicReservationStatus | null;
  /** Who canceled the reservation: `integrator` or `store`; `null` when it is not canceled. */
  readonly canceledBy: string | null;
  /** The server of the place saved the last change (the number of its last event is at or below the position the server confirmed). It is not the state of the reservation. */
  readonly delivered: boolean;
  readonly dateFrom: string | null;
  readonly durationMinutes: number | null;
  readonly seats: number | null;
  readonly contact: { readonly name: string | null; readonly surname: string | null; readonly telephone: string | null; readonly email: string | null };
  readonly notes: string | null;
  readonly preferences: readonly string[];
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** The number of writes of a stored reservation (`floodCloud.revision`), `null` when there is none. */
export function revisionOf(document: Document): number | null {
  const revision = numberValue(objectOf(document['floodCloud'])?.['revision']);
  return revision !== null && Number.isInteger(revision) && revision >= 1 ? revision : null;
}

/**
 * The public representation of a reservation read with the projection of the public reservations, tolerantly: a field that is missing or has the wrong type is `null` (the preferences an empty list) and never an error.
 *
 * @param document The stored reservation.
 * @param ackedSeq The position of the events the server of the place confirmed, `null` when it never did.
 */
export function toPublicReservation(document: Document, ackedSeq: number | null): PublicReservation {
  const cloud = objectOf(document['floodCloud']);
  const contact = objectOf(document['contact']);
  const eventSeq = numberValue(cloud?.['eventSeq']);
  const duration = numberValue(document['duration']);
  const canceledBy = textValue(cloud?.['canceledBy'], 20);
  return {
    id: idOf(document['_id']),
    placeId: idOf(document['placeId']),
    reference: textValue(document['reference'], 100),
    status: publicStatusOf(document['status']),
    canceledBy: canceledBy === 'integrator' || canceledBy === 'store' ? canceledBy : null,
    delivered: eventSeq !== null && ackedSeq !== null && eventSeq <= ackedSeq,
    dateFrom: isoValue(document['dateFrom']),
    durationMinutes: duration !== null && duration >= 0 ? Math.round(duration / MINUTE_MS) : null,
    seats: numberValue(document['seats']),
    contact: { name: textValue(contact?.['name'], 100), surname: textValue(contact?.['surname'], 100), telephone: textValue(contact?.['telephone'], 32), email: textValue(contact?.['email'], 254) },
    notes: textValue(document['notes'], 2000),
    preferences: listValue(document['preferences'], PUBLIC_RESERVATION_MAX_PREFERENCES).flatMap((entry) => textValue(objectOf(entry)?.['name'], 200) ?? []),
    createdAt: isoValue(document['insertDate']),
    updatedAt: isoValue(document['updateDate']),
  };
}
