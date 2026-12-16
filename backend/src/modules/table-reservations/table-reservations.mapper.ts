import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { clearText } from '../contacts/contacts.document.ts';
import { isPublicOrder, isReceived } from '../public-orders/public-orders.origin.ts';
import { idOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { TABLE_RESERVATION_MAX_PREFERENCES, TABLE_RESERVATION_MAX_TABLES } from './table-reservations.projection.ts';

/** Longest note shown. */
const MAX_NOTE_LENGTH = 2000;

/** Longest text of a name, a phone, an e-mail or a preference shown. */
const MAX_TEXT_LENGTH = 200;

/** Longest state or provider shown (a longer text is not one the providers write). */
const MAX_LABEL_LENGTH = 40;

/** Milliseconds in a minute. */
const MINUTE_MS = 60_000;

/** The names of one place and of its tables, from the copies of the group. */
export interface PlaceTables {
  readonly name: string | null;
  /** Table and room name by table id (`places.rooms[].tables[].id`). */
  readonly tables: ReadonlyMap<string, { readonly name: string | null; readonly roomName: string | null }>;
}

/** What a reservation of the public API needs besides its own document to be shown: the position of the events each point of sale confirmed. */
export interface ReservationPublicContext {
  /** The position of the events the server of each point of sale confirmed (`null` when it never did), by hexadecimal id of the place. */
  readonly ackedSeqs: ReadonlyMap<string, number | null>;
}

/** The places a page of reservations refers to, by hexadecimal id. */
export type PlaceTablesIndex = ReadonlyMap<string, PlaceTables>;

/** A table of a reservation. */
export interface TableReservationTable {
  /** The id of the table in the rooms of the place (`places.rooms[].tables[].id`; one a provider wrote may not match any). */
  readonly id: string;
  /** The name of the table: the one of the place, else the one the reservation holds. */
  readonly name: string | null;
  /** The name of the room: the one of the place, else the one the reservation holds. */
  readonly roomName: string | null;
}

/** The row of the table reservations: one reservation, with the names of its place and tables resolved. */
export interface TableReservationRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly placeName: string | null;
  /** The start of the reservation, in ISO 8601; `null` when it is missing or not a date. */
  readonly date: string | null;
  readonly durationMinutes: number | null;
  readonly seats: number | null;
  /** The state, `rejected` for what a provider wrote as `refused`; a state this API does not know is returned as written (up to 40 characters). */
  readonly status: string | null;
  readonly provider: string | null;
  /** At most {@link TABLE_RESERVATION_MAX_TABLES} tables. */
  readonly tables: readonly TableReservationTable[];
  /** The aggregated name of the contact, else his first name and surname; texts in the encrypted format of the legacy are never shown. */
  readonly customerName: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  /** `public` for a reservation that came from the public API, `null` for the others. */
  readonly origin: 'public' | null;
  /** Whether the server of the point of sale confirmed the event of a reservation of the public API; `null` for the others. */
  readonly delivered: boolean | null;
}

/** One reservation as the detail shows it. */
export interface TableReservationDetail extends TableReservationRow {
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly email: string | null;
  /** The customer of the registry the reservation is linked to (hexadecimal id), if any. */
  readonly customerId: string | null;
  /** Who canceled a reservation of the public API; `null` for the others and for one not canceled. */
  readonly canceledBy: 'integrator' | 'store' | null;
  /** The preferences that are texts or `{ name, active }` objects not switched off (as their name), at most {@link TABLE_RESERVATION_MAX_PREFERENCES}. */
  readonly preferences: readonly string[];
  readonly reference: string | null;
  /** Whether the point of sale took the reservation in charge: the legacy flag, and for a reservation of the public API (which never has it) the first write of the store. */
  readonly received: boolean;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** A date in ISO 8601 from a stored `Date`; `null` for anything else (an invalid date included). */
export function isoOf(raw: unknown): string | null {
  return raw instanceof Date && !Number.isNaN(raw.getTime()) ? raw.toISOString() : null;
}

/** A personal text in clear: `null` when it is missing, empty, not a text or in the encrypted format of the legacy. */
const clearOrNull = (raw: unknown): string | null => {
  const text = clearText(raw).slice(0, MAX_TEXT_LENGTH);
  return text === '' ? null : text;
};

/** The state: `refused` is `rejected`; a text of at most 40 characters is kept as written; anything else is `null`. */
function statusOf(raw: unknown): string | null {
  if (raw === 'refused') {
    return 'rejected';
  }
  return typeof raw === 'string' && raw.trim() !== '' && raw.length <= MAX_LABEL_LENGTH ? raw : null;
}

/** The ids of the places of some reservations, as `ObjectId`s and without repeats. */
export function reservationPlaceIdsOf(documents: readonly Document[]): ObjectId[] {
  const ids = documents.flatMap((document) => idOf(document['placeId']) ?? []);
  return [...new Set(ids)].map((id) => ObjectId.createFromHexString(id));
}

/**
 * The names of the places a page refers to, from the places read for it: the name of the place and, for each table of each room, the name of the table and of its room (what is not a text is left out).
 *
 * @param places The places read with `readPlaceRoomTables`.
 */
export function placeTablesIndex(places: readonly Document[]): PlaceTablesIndex {
  return new Map(
    places.flatMap((place): Array<[string, PlaceTables]> => {
      const id = idOf(place['_id']);
      const tables = listOf(place['rooms']).flatMap((entry) => {
        const room = objectOf(entry);
        return listOf(room?.['tables']).flatMap((item): Array<[string, { name: string | null; roomName: string | null }]> => {
          const table = objectOf(item);
          const tableId = textOf(table?.['id']);
          return tableId === null ? [] : [[tableId, { name: textOf(table?.['name']), roomName: textOf(room?.['name']) }]];
        });
      });
      return id === null ? [] : [[id, { name: textOf(place['name']), tables: new Map(tables) }]];
    }),
  );
}

/** The tables of a reservation, at most {@link TABLE_RESERVATION_MAX_TABLES}: the ones with an id, named by the place and, where it does not know them, by the reservation. */
function tablesOf(raw: unknown, place: PlaceTables | undefined): TableReservationTable[] {
  return listOf(raw)
    .slice(0, TABLE_RESERVATION_MAX_TABLES)
    .flatMap((entry): TableReservationTable[] => {
      const table = objectOf(entry);
      const id = textOf(table?.['tableId']);
      if (id === null) {
        return [];
      }
      const found = place?.tables.get(id);
      return [{ id, name: found?.name ?? textOf(table?.['tableName']), roomName: found?.roomName ?? textOf(table?.['roomName']) }];
    });
}

/**
 * A reservation of the list. Every field is read tolerantly (the documents are the legacy's, written by the point of sale and by the providers): a field that is missing or has the wrong type is `null` (the tables an empty list) and never an error.
 *
 * @param document The reservation, read with the projection of the rows (`ROW_PROJECTION`).
 * @param places The names of the places and tables of the page.
 * @param context The confirmed positions of the points of sale, for the reservations of the public API.
 */
export function tableReservationRow(document: Document, places: PlaceTablesIndex, context: ReservationPublicContext): TableReservationRow {
  const contact = objectOf(document['contact']);
  const placeId = idOf(document['placeId']);
  const place = placeId === null ? undefined : places.get(placeId);
  const duration = numberOf(document['duration']);
  const isPublic = isPublicOrder(document);
  const eventSeq = numberOf(objectOf(document['floodCloud'])?.['eventSeq']);
  const ackedSeq = placeId === null ? null : (context.ackedSeqs.get(placeId) ?? null);
  const name = [clearOrNull(contact?.['name']), clearOrNull(contact?.['surname'])].filter((part) => part !== null).join(' ');
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    placeId,
    placeName: place?.name ?? null,
    date: isoOf(document['dateFrom']),
    durationMinutes: duration !== null && duration >= 0 ? Math.round(duration / MINUTE_MS) : null,
    seats: numberOf(document['seats']),
    status: statusOf(document['status']),
    provider: textOf(document['provider'], MAX_LABEL_LENGTH),
    tables: tablesOf(document['tables'], place),
    customerName: clearOrNull(contact?.['aggregatedName']) ?? (name === '' ? null : name),
    phone: clearOrNull(contact?.['telephone']),
    notes: textOf(document['notes'], MAX_NOTE_LENGTH),
    origin: isPublic ? 'public' : null,
    delivered: isPublic ? eventSeq !== null && ackedSeq !== null && eventSeq <= ackedSeq : null,
  };
}

/**
 * The detail of a reservation, from an allowlist of fields: the row, the contact (first name, surname, e-mail), the customer of the registry, the preferences that are texts, the reference and the technical dates. Nothing else of the contact is ever read.
 *
 * @param document The reservation, read with the projection of the detail (`DETAIL_PROJECTION`).
 * @param places The names of the place and tables of the reservation.
 * @param context The confirmed positions of the points of sale, for the reservations of the public API.
 */
export function tableReservationDetail(document: Document, places: PlaceTablesIndex, context: ReservationPublicContext): TableReservationDetail {
  const contact = objectOf(document['contact']);
  const canceledBy = textOf(objectOf(document['floodCloud'])?.['canceledBy'], MAX_LABEL_LENGTH);
  return {
    ...tableReservationRow(document, places, context),
    canceledBy: isPublicOrder(document) && (canceledBy === 'integrator' || canceledBy === 'store') ? canceledBy : null,
    firstName: clearOrNull(contact?.['name']),
    lastName: clearOrNull(contact?.['surname']),
    email: clearOrNull(contact?.['email']),
    customerId: idOf(document['customerId']),
    preferences: listOf(document['preferences'])
      .flatMap((preference) => textOf(preference, MAX_TEXT_LENGTH) ?? [])
      .slice(0, TABLE_RESERVATION_MAX_PREFERENCES),
    reference: textOf(document['reference']),
    received: isReceived(document),
    createdAt: isoOf(document['insertDate']),
    updatedAt: isoOf(document['updateDate']),
  };
}
