import type { Document } from 'mongodb';

/** Most tables a reservation shows. */
export const TABLE_RESERVATION_MAX_TABLES = 50;

/** Most preferences the detail of a reservation shows. */
export const TABLE_RESERVATION_MAX_PREFERENCES = 50;

/** `$cond` that keeps a stored list and gives an empty one for any other value. */
const listOf = (field: string): Document => ({ $cond: [{ $isArray: field }, field, []] });

/**
 * The seats of a reservation as a number the aggregation can add: a finite number (not a text, a `NaN` or an infinity), `0` for any other value. Used by the totals only: a reservation without readable seats counts as one with none.
 */
export const SEATS_EXPRESSION: Document = {
  $let: {
    vars: { n: '$seats' },
    in: { $cond: [{ $and: [{ $in: [{ $type: '$$n' }, ['double', 'int', 'long']] }, { $gt: ['$$n', -Infinity] }, { $lt: ['$$n', Infinity] }] }, '$$n', 0] },
  },
};

/** The tables of a reservation (shared with the store key reads) reduced by the database to the three fields shown and to {@link TABLE_RESERVATION_MAX_TABLES} entries (a value that is not a list gives none), so the rest of an entry never leaves it. */
export const TABLES_EXPRESSION: Document = {
  $map: {
    input: { $slice: [listOf('$tables'), TABLE_RESERVATION_MAX_TABLES] },
    as: 'table',
    in: { tableId: '$$table.tableId', roomName: '$$table.roomName', tableName: '$$table.tableName' },
  },
};

/** Whether a preference is a text, or an object `{ name, active }` (the shape the public API and the store write) with a text name that is not switched off. */
const PREFERENCE_SHOWN: Document = {
  $or: [
    { $eq: [{ $type: '$$preference' }, 'string'] },
    { $and: [{ $eq: [{ $type: '$$preference' }, 'object'] }, { $eq: [{ $type: '$$preference.name' }, 'string'] }, { $ne: ['$$preference.active', false] }] },
  ],
};

/** The preferences of a reservation (a free form list) reduced by the database to their texts (the name of an object, never its other fields; one switched off is left out), at most {@link TABLE_RESERVATION_MAX_PREFERENCES}. */
const PREFERENCES_EXPRESSION: Document = {
  $slice: [
    {
      $map: {
        input: { $filter: { input: listOf('$preferences'), as: 'preference', cond: PREFERENCE_SHOWN } },
        as: 'preference',
        in: { $cond: [{ $eq: [{ $type: '$$preference' }, 'string'] }, '$$preference', '$$preference.name'] },
      },
    },
    TABLE_RESERVATION_MAX_PREFERENCES,
  ],
};

/** What the rows of the list read of a reservation, and nothing else: the place, the date, the duration, the seats, the state, the provider, the tables, the name and phone of the contact, the notes, and the origin and the number of the last event (never the whole contact, the preferences or the technical fields). */
export const ROW_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  placeId: 1,
  dateFrom: 1,
  duration: 1,
  seats: 1,
  status: 1,
  provider: 1,
  notes: 1,
  'contact.name': 1,
  'contact.surname': 1,
  'contact.aggregatedName': 1,
  'contact.telephone': 1,
  tables: TABLES_EXPRESSION,
  'floodCloud.origin': 1,
  'floodCloud.eventSeq': 1,
});

/** What the detail of a reservation reads besides the rows: the e-mail of the contact, the customer, the preferences, the reference, the delivery flag (`received`, and for a reservation of the public API, which never has it, `floodCloud.receivedAt`), who canceled it (`floodCloud.canceledBy`) and the two technical dates. Never the other (free form) fields of the contact. */
export const DETAIL_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  ...ROW_PROJECTION,
  'contact.email': 1,
  customerId: 1,
  preferences: PREFERENCES_EXPRESSION,
  reference: 1,
  received: 1,
  'floodCloud.receivedAt': 1,
  'floodCloud.canceledBy': 1,
  insertDate: 1,
  updateDate: 1,
});
