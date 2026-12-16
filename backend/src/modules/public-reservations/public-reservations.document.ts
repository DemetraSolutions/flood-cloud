import { createHash } from 'node:crypto';
import type { Document, ObjectId } from 'mongodb';
import { entityTag } from '../../shared/http/if-match.ts';
import { CREATED_STATUS } from './public-reservations.states.ts';

/** The provider written on a reservation of the public API: the legacy's name for Flood's own reservations. */
export const PUBLIC_RESERVATION_PROVIDER = 'flood';

/** Milliseconds in a minute: the duration of the legacy document is in milliseconds, the one of the contract in minutes. */
export const MINUTE_MS = 60_000;

/** The contact of a reservation as the integrator sent it. */
export interface PublicReservationContact {
  readonly name: string;
  readonly surname: string | null;
  readonly telephone: string;
  readonly email: string | null;
}

/**
 * A reservation the public API creates, as the service validated and completed it: everything the document needs. The group, the key and the point of sale come from the authentication and the perimeter of the key, never from the body.
 */
export interface PublicReservationDraft {
  readonly placeId: ObjectId;
  readonly apiKeyId: ObjectId;
  readonly reference: string;
  readonly dateFrom: Date;
  /** The duration in milliseconds, as the legacy keeps it. */
  readonly durationMs: number;
  readonly seats: number;
  readonly contact: PublicReservationContact;
  readonly notes: string | null;
  readonly preferences: readonly string[];
}

/**
 * The leaves of the contact of the legacy document: the first name, the surname when there is one, the name and the surname together (`aggregatedName`, what the point of sale shows), the telephone and the e-mail when there is one. The same function builds the contact of a
 * creation and of a change, so a change replaces the whole contact.
 *
 * @param contact The contact.
 */
export function contactLeavesOf(contact: PublicReservationContact): { readonly set: Readonly<Record<string, string>>; readonly unset: readonly string[] } {
  const set: Record<string, string> = { 'contact.name': contact.name, 'contact.aggregatedName': contact.surname === null ? contact.name : `${contact.name} ${contact.surname}`, 'contact.telephone': contact.telephone };
  const unset: string[] = [];
  for (const [leaf, value] of [['surname', contact.surname], ['email', contact.email]] as const) {
    if (value === null) {
      unset.push(`contact.${leaf}`);
    } else {
      set[`contact.${leaf}`] = value;
    }
  }
  return { set, unset };
}

/** The contact as the document of a creation holds it: an object with only the leaves there are. */
function contactDocumentOf(contact: PublicReservationContact): Document {
  const { set } = contactLeavesOf(contact);
  return Object.fromEntries(Object.entries(set).map(([path, value]) => [path.slice('contact.'.length), value]));
}

/** The preferences as the legacy keeps them: a list of `{ name, active }`. */
export const preferencesDocumentOf = (preferences: readonly string[]): Document[] => preferences.map((name) => ({ name, active: true }));

/**
 * The document of a new reservation in `table_reservation`: the shape the legacy and the point of sale read (`placeId`, `provider: 'flood'`, `reference`, no tables, `dateFrom`, `duration`, `seats`, `status: 'unconfirmed'`, the contact with the aggregated name, no customer,
 * the notes, the preferences, the two dates) and `floodCloud`, where the rest of the contract lives (`origin: 'public'`, the key, the unique `publicKey`, the `version` the integrator moves and the `revision` every write moves, and the number of the event).
 * **`received` is never written** on such a reservation (the legacy deletes the documents with that flag after some days, the future reservations included) and neither is a `timestampId`: the point of sale links its own with the `cloudId` of its first write.
 *
 * @param draft The validated reservation.
 * @param id The `_id` of the new document (generated before the event is recorded, which is about it).
 * @param publicKey The unique key of the reservation.
 * @param eventSeq The number of the event `tableReservation.created` of the point of sale, recorded in the same transaction.
 * @param now The instant of the creation.
 * @returns The document to insert.
 */
export function buildPublicReservationDocument(draft: PublicReservationDraft, id: ObjectId, publicKey: string, eventSeq: number, now: Date): Document {
  return {
    _id: id,
    placeId: draft.placeId,
    provider: PUBLIC_RESERVATION_PROVIDER,
    reference: draft.reference,
    tables: [],
    dateFrom: draft.dateFrom,
    duration: draft.durationMs,
    seats: draft.seats,
    status: CREATED_STATUS,
    contact: contactDocumentOf(draft.contact),
    customerId: null,
    ...(draft.notes === null ? {} : { notes: draft.notes }),
    preferences: preferencesDocumentOf(draft.preferences),
    insertDate: now,
    updateDate: now,
    floodCloud: { origin: 'public', apiKeyId: draft.apiKeyId, publicKey, version: 1, revision: 1, eventSeq },
  };
}

/**
 * The version a strong `ETag` carries: a SHA-256 of the id of the reservation and its revision, in base64url (43 characters). Every write of the reservation, the integrator's and the store's, moves the revision, so the tag changes with each one; whether the point of sale
 * has the reservation (`delivered`) is not part of it.
 *
 * @param id The reservation.
 * @param revision The number of writes of the reservation, from 1.
 */
export const reservationVersionOf = (id: ObjectId, revision: number): string => createHash('sha256').update(`${id.toHexString()}:${String(revision)}`).digest('base64url');

/** The strong `ETag` header value of a reservation at a revision. */
export const reservationTagOf = (id: ObjectId, revision: number): string => entityTag(reservationVersionOf(id, revision));
