import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { amountOf, idOf, integerOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { SEATS_CODE, SERVICE_CODE } from './table-states.projection.ts';
import { TABLE_STATUSES } from './table-states.schemas.ts';
import type { TableStatus } from './table-states.schemas.ts';

/** Most lines the detail of a bill shows (the totals are always computed on every line). */
export const TABLE_STATE_MAX_LINES = 500;

/** Most modifiers of each kind (`plus`, `minus`, `info`) a line shows. */
export const TABLE_STATE_MAX_VARIANTS = 50;

/** Most languages of a name shown. */
const MAX_LANGUAGES = 20;

/** Longest note shown. */
const MAX_NOTE_LENGTH = 2000;

/** Longest text of a name shown. */
const MAX_TEXT_LENGTH = 200;

/** The name of a language: a short code such as `it` or `pt-BR`. */
const LANGUAGE = /^[A-Za-z0-9_-]{1,16}$/;

/** The largest epoch a `Date` can hold, in milliseconds. */
const MAX_EPOCH = 8.64e15;

/** The place and room names of one place, from the copies of the group. */
export interface PlaceNames {
  readonly name: string | null;
  /** Room name by room id. */
  readonly rooms: ReadonlyMap<string, string>;
}

/** The places a page of bills refers to, by hexadecimal id. */
export type PlacesIndex = ReadonlyMap<string, PlaceNames>;

/** The row of the state of the tables: one open bill, with the names of its place and room and the values computed by the database. */
export interface TableStateRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly placeName: string | null;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly tableId: string | null;
  readonly tableName: string | null;
  /** The seats the table is configured with. */
  readonly configuredSeats: number | null;
  /** The covers of the bill: the sum of the quantities of the line `000-seats`. */
  readonly covers: number;
  readonly status: TableStatus | null;
  /** What the customer owes (`finalTotalCheckout`), `0` when the bill has none. */
  readonly total: number;
  /** When the table was opened, in ISO 8601; `null` when the stored value cannot be read as a date. */
  readonly openedAt: string | null;
  /** When the point of sale last saved the bill (`savedTimestamp`), in ISO 8601; `null` when missing. */
  readonly updatedAt: string | null;
  readonly subtablesCount: number;
}

/** The state of sending of a line to the kitchen: `locked` is a line the point of sale blocked (`sent: null`). */
export type SendState = 'sent' | 'notSent' | 'locked';

/** A modifier of a line (an extra, a removal or a note). */
export interface TableStateVariant {
  /** The name by language, texts only. */
  readonly name: Readonly<Record<string, string>>;
  readonly qt: number;
  readonly price: number;
}

/** A line of a bill. */
export interface TableStateLine {
  readonly code: string | null;
  /** The name by language, texts only. */
  readonly name: Readonly<Record<string, string>>;
  readonly qt: number;
  /** The unit price with tax. */
  readonly price: number;
  readonly exit: number | null;
  readonly sendState: SendState;
  readonly variants: { readonly plus: readonly TableStateVariant[]; readonly minus: readonly TableStateVariant[]; readonly info: readonly TableStateVariant[] };
}

/** One open bill as the detail shows it. */
export interface TableStateDetail extends TableStateRow {
  readonly note: string | null;
  /** Who opened the table: the user of the group the bill names, with his name (`null` when he is not found). */
  readonly operator: { readonly id: string; readonly name: string | null } | null;
  /** The name of the customer, in clear; `null` when the bill has none or it is in the encrypted format of the legacy. */
  readonly customerName: string | null;
  /** What was ordered, with tax, without the covers and the service. */
  readonly consumed: number;
  /** The service charge. */
  readonly service: number;
  /** The lines to show: the covers, the service and the lines of a variant of a product are left out; at most {@link TABLE_STATE_MAX_LINES}. */
  readonly lines: readonly TableStateLine[];
  /** How many lines the bill has to show, the shown ones included. */
  readonly linesCount: number;
}

/** An amount rounded to two decimals, with no negative zero. */
export const rounded = (value: number): number => Math.round(value * 100) / 100 + 0;

/** A date from an epoch in milliseconds, in ISO 8601; `null` when it is not a finite number a `Date` can hold. */
function fromEpoch(milliseconds: unknown): string | null {
  const value = numberOf(milliseconds);
  return value !== null && Math.abs(value) <= MAX_EPOCH ? new Date(value).toISOString() : null;
}

/** The date of a stored value that is a date, an epoch or a text a date can be read from (the legacy stores the opening of a table as text); `null` otherwise. */
function isoOf(raw: unknown): string | null {
  if (raw instanceof Date) {
    return fromEpoch(raw.getTime());
  }
  if (typeof raw === 'string' && raw.length <= 64) {
    return fromEpoch(Date.parse(raw));
  }
  return fromEpoch(raw);
}

/**
 * The names of the places a page refers to, from the places read for it: the name of the place and of each room (the ones that are not texts are left out).
 *
 * @param places The places read with `readPlaceRooms`.
 */
export function placesIndex(places: readonly Document[]): PlacesIndex {
  return new Map(
    places.flatMap((place): Array<[string, PlaceNames]> => {
      const id = idOf(place['_id']);
      const rooms = listOf(place['rooms']).flatMap((entry): Array<[string, string]> => {
        const room = objectOf(entry);
        const roomId = textOf(room?.['id']);
        const roomName = textOf(room?.['name']);
        return roomId === null || roomName === null ? [] : [[roomId, roomName]];
      });
      return id === null ? [] : [[id, { name: textOf(place['name']), rooms: new Map(rooms) }]];
    }),
  );
}

/** The ids of the places of some bills, without repeats. */
export function placeIdsOf(documents: readonly Document[]): ObjectId[] {
  const ids = documents.flatMap((document) => idOf(document['placeId']) ?? []);
  return [...new Set(ids)].map((id) => ObjectId.createFromHexString(id));
}

/**
 * A bill of the list. Every field is read tolerantly (the documents are the legacy's, written by the point of sale): a field that is missing or has the wrong type is `null` (a total and the covers `0`) and never an error.
 *
 * @param document The bill, read with the projection of the rows (`ROW_PROJECTION`).
 * @param places The names of the places of the page.
 */
export function tableStateRow(document: Document, places: PlacesIndex): TableStateRow {
  const table = objectOf(document['table']);
  const original = objectOf(table?.['originalTable']);
  const placeId = idOf(document['placeId']);
  const place = placeId === null ? undefined : places.get(placeId);
  const roomId = textOf(original?.['roomId']);
  const status = TABLE_STATUSES.find((candidate) => candidate === table?.['status']);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    placeId,
    placeName: place?.name ?? null,
    roomId,
    roomName: roomId === null ? null : (place?.rooms.get(roomId) ?? null),
    tableId: textOf(original?.['id']),
    tableName: textOf(original?.['name']),
    configuredSeats: numberOf(original?.['seats']),
    covers: amountOf(document['covers']),
    status: status ?? null,
    total: amountOf(document['finalTotalCheckout']),
    openedAt: isoOf(table?.['startDate']),
    updatedAt: fromEpoch(document['savedTimestamp']),
    subtablesCount: integerOf(document['subtablesCount']) ?? 0,
  };
}

/** The ids of the operators of some bills (the users who opened the tables), as `ObjectId`s and without repeats. */
export function operatorIdsOf(documents: readonly Document[]): ObjectId[] {
  const ids = documents.flatMap((document) => idOf(objectOf(document['table'])?.['userId']) ?? []);
  return [...new Set(ids)].map((id) => ObjectId.createFromHexString(id));
}

/** A name kept by language: the entries whose value is a text (cut to a safe length), at most {@link MAX_LANGUAGES}; empty for anything else. */
function namesOf(raw: unknown): Record<string, string> {
  const names = objectOf(raw);
  const entries = Object.entries(names ?? {}).flatMap(([language, value]): Array<[string, string]> => {
    const text = textOf(value);
    return LANGUAGE.test(language) && text !== null ? [[language, text]] : [];
  });
  return Object.fromEntries(entries.slice(0, MAX_LANGUAGES));
}

/** The modifiers of one kind of a line. */
function variantsOf(raw: unknown): TableStateVariant[] {
  return listOf(raw)
    .slice(0, TABLE_STATE_MAX_VARIANTS)
    .map((entry) => {
      const variant = objectOf(entry);
      return { name: namesOf(variant?.['name']), qt: amountOf(variant?.['qt']), price: amountOf(objectOf(variant?.['price'])?.['taxed']) };
    });
}

/** The state of sending of a line: `sent` is `true`, `false` or missing give sent or not sent, and a `sent` that is there and `null` is a line the point of sale locked. */
function sendStateOf(line: Document): SendState {
  if (line['sent'] === true) {
    return 'sent';
  }
  return line['sent'] === null && Object.hasOwn(line, 'sent') ? 'locked' : 'notSent';
}

/** A line of a bill. */
function lineOf(line: Document): TableStateLine {
  const selected = objectOf(line['selectedVariants']);
  return {
    code: textOf(line['code']),
    name: namesOf(line['name']),
    qt: amountOf(line['qt']),
    price: amountOf(objectOf(line['price'])?.['taxed']),
    exit: integerOf(line['exit']),
    sendState: sendStateOf(line),
    variants: { plus: variantsOf(selected?.['plus']), minus: variantsOf(selected?.['minus']), info: variantsOf(selected?.['info']) },
  };
}

/** The name of the customer: the first name and the surname for a customer of type `1` (a person), else the company name; texts in the encrypted format of the legacy are never shown. */
export function customerNameOf(document: Document): string | null {
  const customer = objectOf(document['customer']);
  const name = document['customerType'] === 1 ? displayNameOf('', clearText(customer?.['name']), clearText(customer?.['surname'])) : displayNameOf(clearText(customer?.['companyName']), '', '');
  return name === null ? null : name.slice(0, MAX_TEXT_LENGTH);
}

/**
 * The detail of a bill, from an allowlist of fields. The customer is only his name, and no payment, loyalty card, delivery, hotel, reservation, appointment, device or `floodCloud` is ever read.
 *
 * @param document The bill, read with the projection of the detail (`DETAIL_PROJECTION`).
 * @param places The names of the place of the bill.
 * @param operators The names of the operators, by hexadecimal id of the user.
 */
export function tableStateDetail(document: Document, places: PlacesIndex, operators: ReadonlyMap<string, string>): TableStateDetail {
  const table = objectOf(document['table']);
  const operatorId = idOf(table?.['userId']);
  const lines = listOf(document['products']).flatMap((entry) => objectOf(entry) ?? []);
  const priceOf = (line: Document): number => amountOf(objectOf(line['price'])?.['taxed']);
  const shown = lines.filter((line) => line['code'] !== SEATS_CODE && line['code'] !== SERVICE_CODE && !objectOf(line['variant'])?.['status']);
  return {
    ...tableStateRow(document, places),
    note: textOf(table?.['note'], MAX_NOTE_LENGTH),
    operator: operatorId === null ? null : { id: operatorId, name: operators.get(operatorId) ?? null },
    customerName: customerNameOf(document),
    consumed: rounded(lines.reduce((sum, line) => (line['code'] === SEATS_CODE || line['code'] === SERVICE_CODE ? sum : sum + priceOf(line) * amountOf(line['qt'])), 0)),
    service: rounded(priceOf(lines.find((line) => line['code'] === SERVICE_CODE) ?? {})),
    lines: shown.slice(0, TABLE_STATE_MAX_LINES).map(lineOf),
    linesCount: shown.length,
  };
}
