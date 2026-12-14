import type { Document, ObjectId } from 'mongodb';
import { TABLES_EXPRESSION, TABLE_RESERVATION_MAX_PREFERENCES, TABLE_RESERVATION_MAX_TABLES } from '../table-reservations/table-reservations.projection.ts';
import { isoOf } from '../table-reservations/table-reservations.mapper.ts';
import { idOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { isPublicOrder, isReceived } from '../public-orders/public-orders.origin.ts';
import { tableReservationKey } from './store-table-reservations.filters.ts';
import { CANCELED_STORED_STATUS } from '../public-reservations/public-reservations.states.ts';
import type { PutTableReservationBody } from './store-table-reservations.schemas.ts';

/** The version written in `floodCloud.v` of every reservation this backend saves. */
export const TABLE_RESERVATION_VERSION = 1;

/** The provider written when a reservation is created by a point of sale (the one of the legacy): never changed afterwards, and never sent by the client. */
export const MANUAL_PROVIDER = 'manually';

/** The leaves of `contact` this backend owns. */
export const CONTACT_LEAVES = Object.freeze(['name', 'surname', 'aggregatedName', 'telephone', 'email'] as const);

/** Longest state, provider or `timestampId` shown. */
const MAX_LABEL_LENGTH = 40;

/** Longest text shown. */
const MAX_TEXT_LENGTH = 200;

/** Longest note shown. */
const MAX_NOTE_LENGTH = 2000;

/** Most keys of a preference shown. */
const MAX_PREFERENCE_KEYS = 20;

/** The name of a key of a preference shown. */
const PREFERENCE_KEY = /^[A-Za-z0-9_-]{1,40}$/;

/** The changes of a write, in the three operators of an update: what is set, what is removed and what is set only when the document is created. */
export interface ReservationChanges {
  readonly set: Document;
  readonly unset: Document;
  readonly setOnInsert: Document;
  /** Counters to increase (the revision of a reservation of the public API). Absent for the other reservations. */
  readonly inc?: Readonly<Record<string, number>>;
  /** Fields set to the earlier of the stored value and this one: `floodCloud.receivedAt`, which is set only the first time. Absent for the other reservations. */
  readonly min?: Document;
  /** Fields set to the later of the stored value and this one: `updateDate`, which never goes back in time. Absent for the other reservations. */
  readonly max?: Document;
}

/** The input of {@link reservationChanges}. */
export interface ReservationInput {
  readonly body: PutTableReservationBody;
  /** The point of sale of the store key. */
  readonly placeId: ObjectId;
  readonly timestampId: string;
  readonly storeKeyId: ObjectId;
  readonly now: Date;
  /**
   * Present when the reservation written is one of the public API (step OP4): it is never marked `received` (the legacy deletes by that flag), the first write sets `floodCloud.receivedAt`, its revision moves and its version does not, and its date of update never goes back.
   * `canceledBy` is who canceled it, `null` when nobody did.
   */
  readonly publicTarget?: { readonly canceledBy: string | null };
}

/**
 * What a write changes of a reservation, field by field (never the whole document, so what this backend does not own survives): the owned fields the body has are set, the owned optional ones it does not have (and the texts it leaves empty) are removed, and the
 * creation adds its date and the provider `manually`. The point of sale is the one of the store key and the identity the one of the path. For a reservation of the public API (`publicTarget`) the legacy flag `received` is never set, who canceled it is recorded, the
 * revision moves (`$inc`), the first write sets `floodCloud.receivedAt` (`$min`) and the date of update never goes back (`$max`).
 *
 * @param input The body and who wrote it.
 */
export function reservationChanges(input: ReservationInput): ReservationChanges {
  const { body, placeId, timestampId, publicTarget } = input;
  const set: Document = {
    placeId,
    timestampId,
    dateFrom: body.dateFrom,
    seats: body.seats,
    status: body.status,
    tables: (body.tableIds ?? []).map((tableId) => ({ tableId })),
    'floodCloud.v': TABLE_RESERVATION_VERSION,
    'floodCloud.key': tableReservationKey(placeId, timestampId),
    'floodCloud.storeKeyId': input.storeKeyId,
    ...(publicTarget === undefined ? { received: true, updateDate: input.now } : {}),
  };
  const unset: Document = {};
  /** Sets an optional field, or removes it when it is absent (or an empty text). */
  const optionalField = (path: string, value: unknown): void => {
    if (value === undefined || value === '') {
      unset[path] = '';
    } else {
      set[path] = value;
    }
  };
  optionalField('duration', body.duration);
  optionalField('customerId', body.customerId);
  optionalField('notes', body.notes);
  optionalField('preferences', body.preferences);
  for (const leaf of CONTACT_LEAVES) {
    optionalField(`contact.${leaf}`, body.contact?.[leaf]);
  }
  const setOnInsert = { insertDate: input.now, provider: MANUAL_PROVIDER };
  if (publicTarget === undefined) {
    return { set, unset, setOnInsert };
  }
  // A reservation of the public API: who canceled it is recorded (the integrator's cancellation stays the integrator's), and leaving `deleted` removes it.
  if (body.status !== CANCELED_STORED_STATUS) {
    unset['floodCloud.canceledBy'] = '';
  } else if (publicTarget.canceledBy !== 'integrator') {
    set['floodCloud.canceledBy'] = 'store';
  }
  return { set, unset, setOnInsert, inc: { 'floodCloud.revision': 1 }, min: { 'floodCloud.receivedAt': input.now }, max: { updateDate: input.now } };
}

/** The fields of a stored reservation a read asks the database for, and nothing else: the identity, what the point of sale sends, the five leaves of the contact it owns, the tables reduced to their three fields, the preferences reduced to the flat objects, and the fields only the providers write, read only (`provider`, `reference`). */
export const RESERVATION_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  timestampId: 1,
  reference: 1,
  provider: 1,
  status: 1,
  dateFrom: 1,
  duration: 1,
  seats: 1,
  tables: TABLES_EXPRESSION,
  'contact.name': 1,
  'contact.surname': 1,
  'contact.aggregatedName': 1,
  'contact.telephone': 1,
  'contact.email': 1,
  customerId: 1,
  notes: 1,
  preferences: { $slice: [{ $filter: { input: { $cond: [{ $isArray: '$preferences' }, '$preferences', []] }, as: 'preference', cond: { $eq: [{ $type: '$$preference' }, 'object'] } } }, TABLE_RESERVATION_MAX_PREFERENCES] },
  received: 1,
  insertDate: 1,
  updateDate: 1,
  'floodCloud.origin': 1,
  'floodCloud.version': 1,
  'floodCloud.canceledBy': 1,
  'floodCloud.receivedAt': 1,
});

/** A table of a reservation as the reading returns it. */
export interface ReservationTable {
  readonly tableId: string;
  readonly roomName?: string;
  readonly tableName?: string;
}

/** One reservation as the reading and the write return it. */
export interface ReservationItem {
  readonly id: string;
  readonly timestampId: string | null;
  readonly reference: string | null;
  readonly provider: string | null;
  /** The state as written (a text of at most 40 characters), not normalized. */
  readonly status: string | null;
  readonly dateFrom: string | null;
  readonly duration: number | null;
  readonly seats: number | null;
  readonly tables: readonly ReservationTable[];
  readonly contact: { readonly name: string | null; readonly surname: string | null; readonly aggregatedName: string | null; readonly telephone: string | null; readonly email: string | null };
  readonly customerId: string | null;
  readonly notes: string | null;
  /** The preferences that are flat objects of texts and booleans. */
  readonly preferences: ReadonlyArray<Readonly<Record<string, string | boolean>>>;
  /** The store took the reservation in charge: the legacy flag `received`, and for a reservation of the public API (which never has the flag) the first write of the store (`floodCloud.receivedAt`). */
  readonly received: boolean;
  /** `public` for a reservation that came from the public API of Flood, `null` for the others. */
  readonly origin: 'public' | null;
  /** The number of changes the integrator made (from 1), `null` for the reservations that did not come from the public API. The store sends it back to write one of them. */
  readonly version: number | null;
  /** Who canceled a reservation of the public API (`integrator` or `store`), `null` otherwise. */
  readonly canceledBy: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** The tables of a reservation: the ones with an id, with the names that are texts. */
function tablesOf(raw: unknown): ReservationTable[] {
  return listOf(raw)
    .slice(0, TABLE_RESERVATION_MAX_TABLES)
    .flatMap((entry): ReservationTable[] => {
      const table = objectOf(entry);
      const tableId = textOf(table?.['tableId']);
      if (tableId === null) {
        return [];
      }
      const roomName = textOf(table?.['roomName']);
      const tableName = textOf(table?.['tableName']);
      return [{ tableId, ...(roomName === null ? {} : { roomName }), ...(tableName === null ? {} : { tableName }) }];
    });
}

/** The preferences that are objects, each reduced to its keys of a safe name whose value is a text or a boolean. */
function preferencesOf(raw: unknown): Array<Record<string, string | boolean>> {
  return listOf(raw)
    .slice(0, TABLE_RESERVATION_MAX_PREFERENCES)
    .flatMap((entry): Array<Record<string, string | boolean>> => {
      const preference = objectOf(entry);
      if (preference === null) {
        return [];
      }
      const leaves = Object.entries(preference)
        .filter(([key]) => PREFERENCE_KEY.test(key))
        .flatMap(([key, value]): Array<[string, string | boolean]> => {
          const text = textOf(value, MAX_TEXT_LENGTH);
          return typeof value === 'boolean' ? [[key, value]] : text === null ? [] : [[key, text]];
        });
      return [Object.fromEntries(leaves.slice(0, MAX_PREFERENCE_KEYS))];
    });
}

/**
 * The reservation of a stored document, read tolerantly (the documents are the legacy's): a field that is missing or has the wrong type is `null` (the lists empty) and never an error.
 *
 * @param stored The document, read with {@link RESERVATION_PROJECTION}.
 */
export function reservationItemOf(stored: Document): ReservationItem {
  const contact = objectOf(stored['contact']);
  const cloud = objectOf(stored['floodCloud']);
  const isPublic = isPublicOrder(stored);
  const status = stored['status'];
  const duration = numberOf(stored['duration']);
  return {
    id: (stored['_id'] as ObjectId).toHexString(),
    timestampId: textOf(stored['timestampId'], MAX_LABEL_LENGTH * 2),
    reference: textOf(stored['reference']),
    provider: textOf(stored['provider'], MAX_LABEL_LENGTH),
    status: typeof status === 'string' && status.trim() !== '' && status.length <= MAX_LABEL_LENGTH ? status : null,
    dateFrom: isoOf(stored['dateFrom']),
    duration: duration !== null && duration >= 0 ? duration : null,
    seats: numberOf(stored['seats']),
    tables: tablesOf(stored['tables']),
    contact: {
      name: textOf(contact?.['name']),
      surname: textOf(contact?.['surname']),
      aggregatedName: textOf(contact?.['aggregatedName']),
      telephone: textOf(contact?.['telephone']),
      email: textOf(contact?.['email']),
    },
    customerId: idOf(stored['customerId']),
    notes: textOf(stored['notes'], MAX_NOTE_LENGTH),
    preferences: preferencesOf(stored['preferences']),
    received: isReceived(stored),
    origin: isPublic ? 'public' : null,
    version: isPublic ? numberOf(cloud?.['version']) : null,
    canceledBy: isPublic ? textOf(cloud?.['canceledBy'], MAX_LABEL_LENGTH) : null,
    createdAt: isoOf(stored['insertDate']),
    updatedAt: isoOf(stored['updateDate']),
  };
}
