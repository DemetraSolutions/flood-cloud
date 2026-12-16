import { isDeepStrictEqual } from 'node:util';
import type { Document } from 'mongodb';
import { objectOf } from '../sales/sales.mapper.ts';
import { MINUTE_MS, contactLeavesOf, preferencesDocumentOf } from './public-reservations.document.ts';
import type { PublicReservationContact } from './public-reservations.document.ts';
import type { PatchReservationBody } from './public-reservations.schemas.ts';

/** What a change of a reservation really changes of the stored document. */
export interface ReservationDiff {
  /** The date, the duration or the seats change: the reservation is judged again by the place and goes back to `unconfirmed`. */
  readonly schedule: boolean;
  /** The date changes: it is judged by the slots of the place. */
  readonly dateChanged: boolean;
  /** The fields to set, with the paths of the document. */
  readonly set: Document;
  /** The fields to remove. */
  readonly unset: readonly string[];
  /** Nothing differs from what is stored: no write, no event. */
  readonly empty: boolean;
}

/** The contact of a body as the document holds it (the absent surname and e-mail are `null`). */
const contactOf = (contact: NonNullable<PatchReservationBody['contact']>): PublicReservationContact => ({ name: contact.name, surname: contact.surname ?? null, telephone: contact.telephone, email: contact.email ?? null });

/** Whether the stored contact already is the one of the body, leaf by leaf (a leaf that is not there is as an absent one). */
function sameContact(stored: Document | null, contact: PublicReservationContact): boolean {
  return (['name', 'surname', 'telephone', 'email'] as const).every((leaf) => (typeof stored?.[leaf] === 'string' ? (stored[leaf] as string) : null) === contact[leaf]);
}

/**
 * Compares the change an integrator asks for with the reservation as it is stored, and says what really changes: a field the body sends with the value it has already is not a change (a change that changes nothing is no write and no event). The contact replaces the
 * whole contact (the aggregated name follows), `null` notes are removed and `null` preferences are the empty list. Client texts are plain values of a `$set`: nothing is ever read as an expression.
 *
 * @param current The stored reservation, read with the projection of the public reservations.
 * @param body The validated change.
 */
export function diffOf(current: Document, body: PatchReservationBody): ReservationDiff {
  const set: Document = {};
  const unset: string[] = [];
  const storedDate = current['dateFrom'];
  const dateChanged = body.dateFrom !== undefined && !(storedDate instanceof Date && storedDate.getTime() === body.dateFrom.getTime());
  if (dateChanged) {
    set['dateFrom'] = body.dateFrom;
  }
  const durationChanged = body.durationMinutes !== undefined && current['duration'] !== body.durationMinutes * MINUTE_MS;
  if (durationChanged) {
    set['duration'] = body.durationMinutes! * MINUTE_MS;
  }
  const seatsChanged = body.seats !== undefined && current['seats'] !== body.seats;
  if (seatsChanged) {
    set['seats'] = body.seats;
  }
  if (body.contact !== undefined) {
    const contact = contactOf(body.contact);
    if (!sameContact(objectOf(current['contact']), contact)) {
      const leaves = contactLeavesOf(contact);
      Object.assign(set, leaves.set);
      unset.push(...leaves.unset);
    }
  }
  if (body.notes !== undefined && (body.notes ?? null) !== (typeof current['notes'] === 'string' ? current['notes'] : null)) {
    if (body.notes === null) {
      unset.push('notes');
    } else {
      set['notes'] = body.notes;
    }
  }
  if (body.preferences !== undefined) {
    const wanted = preferencesDocumentOf(body.preferences ?? []);
    if (!isDeepStrictEqual(Array.isArray(current['preferences']) ? current['preferences'] : [], wanted)) {
      set['preferences'] = wanted;
    }
  }
  return { schedule: dateChanged || durationChanged || seatsChanged, dateChanged, set, unset, empty: Object.keys(set).length === 0 && unset.length === 0 };
}
