import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { integerOf, idOf, localizedOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { customerNameOf, rounded } from '../table-states/table-states.mapper.ts';
import type { PlaceNames, PlacesIndex } from '../table-states/table-states.mapper.ts';
import { TABLE_STATUSES } from '../table-states/table-states.schemas.ts';
import type { TableStatus } from '../table-states/table-states.schemas.ts';
import { MOVED_PRODUCTS_COUNT_FIELD, MOVED_PRODUCTS_FIELD } from './rooms-log.projection.ts';

/** Longest `message` (the reason of the operator) a row shows. */
export const ROOMS_LOG_MAX_MESSAGE_LENGTH = 500;

/** Longest name (of a table, a room, a product) a row shows. */
export const ROOMS_LOG_MAX_NAME_LENGTH = 200;

/** An operation name this server accepts to show without knowing it: a short text of lower case letters and underscores. */
const OPERATION = /^[a-z_]{1,64}$/;

/** The largest epoch a `Date` can hold, in milliseconds. */
const MAX_EPOCH = 8.64e15;

/** The table a log refers to. */
export interface RoomsLogTable {
  readonly id: string | null;
  readonly name: string | null;
  readonly roomId: string | null;
  readonly roomName: string | null;
  /** The state of the table when the operation was made; `null` when missing or not one the point of sale writes. */
  readonly status: TableStatus | null;
}

/** One side of a move of products: the table the products leave or join. */
export interface RoomsLogMoveTable {
  readonly id: string | null;
  readonly name: string | null;
  readonly roomId: string | null;
  readonly roomName: string | null;
}

/** The line a product event is about. */
export interface RoomsLogProduct {
  readonly name: string | null;
  readonly quantity: number | null;
  /** The unit price with tax. */
  readonly price: number | null;
  /** Whether the line had been sent to the kitchen (a line with no such flag, or a locked one, is not sent). */
  readonly sent: boolean;
}

/** A line of a move of products. */
export interface RoomsLogMovedProduct {
  readonly name: string | null;
  readonly quantity: number | null;
}

/** A move of products from a table to another. */
export interface RoomsLogMove {
  readonly from: RoomsLogMoveTable | null;
  readonly to: RoomsLogMoveTable | null;
  /** The first lines moved, at most `ROOMS_LOG_MAX_MOVED_PRODUCTS`. */
  readonly products: readonly RoomsLogMovedProduct[];
  /** How many lines were moved, the shown ones included. */
  readonly productsCount: number;
}

/** The reservation a `table_reservation_delete` deleted. */
export interface RoomsLogReservation {
  /** When the reservation started, in ISO 8601; `null` when the stored value cannot be read as a date. */
  readonly dateFrom: string | null;
  readonly seats: number | null;
}

/** The delivery or takeaway of the bill. */
export interface RoomsLogDelivery {
  /** The date of the delivery, in ISO 8601; `null` when missing or unreadable. */
  readonly date: string | null;
  /** The sequential number of the order. */
  readonly orderNumber: number | null;
}

/** The row of the rooms log: one event of the point of sale, with the names of its place, room and operator. */
export interface RoomsLogRow {
  readonly id: string;
  /** When the event happened, in ISO 8601 UTC. */
  readonly date: string | null;
  /** The operation: one the point of sale writes, `null` when the stored value is not a short lower case name. */
  readonly operation: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly placeName: string | null;
  /** The user of the group who made the operation, with his name (`null` when he is not found). */
  readonly operator: { readonly id: string; readonly name: string | null } | null;
  readonly table: RoomsLogTable | null;
  /** What the customer owed when the operation was made. */
  readonly total: number | null;
  readonly totalWithoutDiscount: number | null;
  readonly discountPercentage: number | null;
  readonly discountValue: number | null;
  /** The display name of the customer of the bill, in clear; `null` when the bill has none or it is in the encrypted format of the legacy. */
  readonly customerName: string | null;
  readonly product: RoomsLogProduct | null;
  /** The new quantity or the new price of a change. */
  readonly modification: number | null;
  /** The reason the operator gave. */
  readonly message: string | null;
  readonly move: RoomsLogMove | null;
  readonly reservation: RoomsLogReservation | null;
  readonly delivery: RoomsLogDelivery | null;
}

/** A quantity rounded to three decimals (weights), with no negative zero; `null` for anything that is not a finite number. */
function quantityOf(raw: unknown): number | null {
  const value = numberOf(raw);
  return value === null ? null : Math.round(value * 1000) / 1000 + 0;
}

/** An amount rounded to two decimals; `null` for anything that is not a finite number. */
function amountOrNull(raw: unknown): number | null {
  const value = numberOf(raw);
  return value === null ? null : rounded(value);
}

/** A date in ISO 8601 from a stored date, epoch or text a date can be read from; `null` for anything else (and for a date out of range). */
function isoOf(raw: unknown): string | null {
  const milliseconds = raw instanceof Date ? raw.getTime() : typeof raw === 'string' && raw.length <= 64 ? Date.parse(raw) : numberOf(raw);
  return milliseconds !== null && Math.abs(milliseconds) <= MAX_EPOCH ? new Date(milliseconds).toISOString() : null;
}

/** The name of a product: a text, or a name by language (the first text of it); `null` for anything else. */
function productNameOf(raw: unknown): string | null {
  return typeof raw === 'string' ? textOf(raw, ROOMS_LOG_MAX_NAME_LENGTH) : localizedOf(raw, null)?.slice(0, ROOMS_LOG_MAX_NAME_LENGTH) ?? null;
}

/** The ids of the operators of some logs (the users who made the operations), as `ObjectId`s and without repeats. */
export function operatorIdsOf(documents: readonly Document[]): ObjectId[] {
  const ids = documents.flatMap((document) => idOf(document['userId']) ?? []);
  return [...new Set(ids)].map((id) => ObjectId.createFromHexString(id));
}

/** The ids of the companies of some logs, as `ObjectId`s and without repeats. */
export function companyIdsOf(documents: readonly Document[]): ObjectId[] {
  const ids = documents.flatMap((document) => idOf(document['companyId']) ?? []);
  return [...new Set(ids)].map((id) => ObjectId.createFromHexString(id));
}

/** The table of a bill (`table.originalTable`), with the name of its room, or `null` when the bill names none. */
function moveTableOf(raw: unknown, place: PlaceNames | undefined): RoomsLogMoveTable | null {
  const original = objectOf(objectOf(objectOf(raw)?.['table'])?.['originalTable']);
  const id = textOf(original?.['id']);
  const name = textOf(original?.['name'], ROOMS_LOG_MAX_NAME_LENGTH);
  const roomId = textOf(original?.['roomId']);
  return id === null && name === null && roomId === null ? null : { id, name, roomId, roomName: roomId === null ? null : (place?.rooms.get(roomId) ?? null) };
}

/** The table of the bill of the operation, with its state. */
function tableOf(checkout: unknown, place: PlaceNames | undefined): RoomsLogTable | null {
  const status = TABLE_STATUSES.find((candidate) => candidate === objectOf(objectOf(checkout)?.['table'])?.['status']) ?? null;
  const table = moveTableOf(checkout, place);
  return table === null && status === null ? null : { id: table?.id ?? null, name: table?.name ?? null, roomId: table?.roomId ?? null, roomName: table?.roomName ?? null, status };
}

/** The line a product event is about. */
function productOf(raw: unknown): RoomsLogProduct | null {
  const product = objectOf(raw);
  return product === null ? null : { name: productNameOf(product['name']), quantity: quantityOf(product['qt']), price: amountOrNull(objectOf(product['price'])?.['taxed']), sent: product['sent'] === true };
}

/** A move of products, from the two bills and the lines the database reduced. */
function moveOf(log: Document, document: Document, place: PlaceNames | undefined): RoomsLogMove {
  const lines = Array.isArray(document[MOVED_PRODUCTS_FIELD]) ? (document[MOVED_PRODUCTS_FIELD] as unknown[]) : [];
  return {
    from: moveTableOf(log['fromCheckout'], place),
    to: moveTableOf(log['toCheckout'], place),
    products: lines.map((entry) => ({ name: productNameOf(objectOf(entry)?.['name']), quantity: quantityOf(objectOf(entry)?.['qt']) })),
    productsCount: integerOf(document[MOVED_PRODUCTS_COUNT_FIELD]) ?? 0,
  };
}

/** The delivery of a bill, `null` when it has neither a date nor an order number. */
function deliveryOf(checkout: Document | null): RoomsLogDelivery | null {
  const date = isoOf(objectOf(checkout?.['delivery'])?.['date']);
  const orderNumber = integerOf(checkout?.['orderingSequentialNumber']);
  return date === null && orderNumber === null ? null : { date, orderNumber };
}

/** The reservation a log deleted, `null` when the log has none. */
function reservationOf(raw: unknown): RoomsLogReservation | null {
  const reservation = objectOf(raw);
  return reservation === null ? null : { dateFrom: isoOf(reservation['dateFrom']), seats: integerOf(reservation['seats']) };
}

/**
 * A log of the rooms. Every field is read tolerantly (the documents are the legacy's, written by the point of sale): a field that is missing or has the wrong type is `null` (a list of lines, `0`) and never an error; a text is cut to a
 * safe length; the customer is only his display name.
 *
 * @param document The log, read with the allowlist projection of the rooms log.
 * @param places The names of the places of the page.
 * @param operators The names of the operators, by hexadecimal id of the user.
 */
export function roomsLogRow(document: Document, places: PlacesIndex, operators: ReadonlyMap<string, string>): RoomsLogRow {
  const log = objectOf(document['log']) ?? {};
  const checkout = objectOf(log['checkout']);
  const operation = typeof log['operation'] === 'string' && OPERATION.test(log['operation']) ? log['operation'] : null;
  const placeId = idOf(document['placeId']);
  const place = placeId === null ? undefined : places.get(placeId);
  const operatorId = idOf(document['userId']);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    date: isoOf(document['date']),
    operation,
    companyId: idOf(document['companyId']),
    placeId,
    placeName: place?.name ?? null,
    operator: operatorId === null ? null : { id: operatorId, name: operators.get(operatorId) ?? null },
    table: tableOf(checkout, place),
    total: amountOrNull(checkout?.['finalTotalCheckout']),
    totalWithoutDiscount: amountOrNull(checkout?.['finalTotalCheckoutWithoutDiscount']),
    discountPercentage: amountOrNull(checkout?.['discountPercentage']),
    discountValue: amountOrNull(checkout?.['discountValue']),
    customerName: checkout === null ? null : customerNameOf(checkout),
    product: productOf(log['product']),
    modification: quantityOf(log['modification']),
    message: textOf(log['message'], ROOMS_LOG_MAX_MESSAGE_LENGTH),
    move: operation === 'move_products' ? moveOf(log, document, place) : null,
    reservation: reservationOf(log['reservation']),
    delivery: deliveryOf(checkout),
  };
}
