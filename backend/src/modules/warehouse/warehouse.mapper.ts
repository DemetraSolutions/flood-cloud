import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';

/** The kind of origin a movement shows: what asked for it, `legacy` for a movement of the old system (it has none). */
export type MovementOriginKind = 'sale' | 'document' | 'manual' | 'legacy';

/** Longest text a movement shows: the legacy documents are not trusted to be short. */
const MAX_TEXT = 500;

/** Most languages of a name a record shows. */
const MAX_LANGUAGES = 20;

/** A movement of the list. */
export interface MovementRow {
  readonly id: string;
  /** `L`, `D`, `LC`, `DC`, `LT`, `DT`, `LP` or `DP`. */
  readonly type: string | null;
  /** ISO 8601, `null` when the stored date is not one. */
  readonly date: string | null;
  /** The rule of the movement, as it was copied from the group when the movement was written. */
  readonly rule: { readonly id: string | null; readonly name: string | null; readonly type: string | null; readonly quantity: string | null } | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly storageId: string | null;
  /** The supplier of a load. */
  readonly supplierId: string | null;
  /** The customer of an unload or of a return (only the movements of this backend have it). */
  readonly customerId: string | null;
  readonly documentType: string | null;
  readonly documentNumber: string | null;
  /** ISO 8601 of the date of the document the movement is for. */
  readonly documentDate: string | null;
  readonly note: string | null;
  /** How many records the movement has (the list never carries them). */
  readonly lineCount: number;
  readonly origin: { readonly kind: MovementOriginKind; readonly saleId: string | null; readonly documentId: string | null };
  /** Whether the movement was cancelled by a reversal (a manual movement of this backend only). */
  readonly canceled: boolean;
  /** The movement this one reverses, when it is the reversal of a cancellation. */
  readonly reversalOf: string | null;
  /** The user (or operator) that asked for the movement; `null` for the legacy ones that do not say. */
  readonly userId: string | null;
  /** The operation (a correction, a transfer or a production) the movement belongs to: all its movements, and their reversals, carry the same id; `null` for any other movement. */
  readonly operation: { readonly id: string | null; readonly kind: string | null } | null;
}

/** A record of a movement: the product (the reduced snapshot, never the whole copy of the legacy) and the quantity, the price and the discounts the line was written with. */
export interface MovementLine {
  readonly product: { readonly id: string | null; readonly code: string | null; readonly name: string | Readonly<Record<string, string>> | null; readonly type: string | null; readonly measureLoad: string | null };
  /** The barcode that was read. */
  readonly barcode: string | null;
  /** The supplier price list of the line. */
  readonly listId: string | null;
  /** The code of the product for the supplier, or the product's own. */
  readonly code: string | null;
  /** The name of the product for the supplier. */
  readonly name: string | null;
  /** Absolute quantity, in the unit of load, with the quantity of the barcode already in it. */
  readonly quantity: number | null;
  readonly price: number | null;
  readonly tax: number | null;
  readonly discount1: number | null;
  readonly discount2: number | null;
  readonly discount3: number | null;
  readonly discountedPrice: number | null;
  /** The signed change of the stock, in the unit of load. It is a quantity, never an amount of money: the amount is {@link MovementLine.amount}. */
  readonly value: number | null;
  /**
   * The amount of the line in cents-free decimal currency units (two decimals), calculated by the server as the cost module reads the same line: the quantity entered (the stored quantity divided by the `qtLoad` the line was written with, or the
   * stored quantity as it is for a record of the legacy, whose quantity is the one entered) times `discountedPrice`. Never negative: an unload has the amount of the goods it moves. `null` when the quantity or the discounted price is not a finite number.
   */
  readonly amount: number | null;
  /** The lot the record moved, as it was when the record was written (only for a record of a product tracked by lot that moved a lot). */
  readonly lot?: { readonly id: string | null; readonly code: string | null; readonly expiry: string | null };
  /** The serial numbers the record moved (only for a record of a product tracked by serial number). */
  readonly serials?: readonly string[];
}

/** One movement with its lines. */
export interface MovementDetail extends Omit<MovementRow, 'lineCount'> {
  readonly lines: MovementLine[];
  /** The sum of the `amount` of the lines that have one, rounded to two decimals (`0` when no line has one). */
  readonly totalAmount: number;
  /** The author: the user (the operator for a movement of a store), the store key and, in the detail of one movement, the name the user is shown with (`null` when he does not exist any more; absent where the name is not read). */
  readonly author: { readonly userId: string | null; readonly storeKeyId: string | null; readonly name?: string | null };
  readonly insertDate: string | null;
  readonly updateDate: string | null;
  /** How a manual movement was cancelled; `null` for a movement that was not. */
  readonly cancellation: { readonly at: string | null; readonly userId: string | null; readonly reversalId: string | null } | null;
  /** The other movements of the operation (and their reversals), as the list shows them, in the perimeter of the caller. Only the detail of one movement has it; absent for a movement of no operation. */
  readonly siblings?: MovementRow[];
}

/** A stored value as an object, `null` for anything that is not a plain object. */
function objectOf(raw: unknown): Document | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) && !(raw instanceof ObjectId) && !(raw instanceof Date) ? (raw as Document) : null;
}

/** A stored text, cut at {@link MAX_TEXT}; `null` for anything else and for an empty one. */
const textOf = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw.slice(0, MAX_TEXT) : null);

/** A stored finite number, `null` for anything else. */
const numberOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null);

/** A stored date as ISO 8601, `null` for anything else. */
const dateOf = (raw: unknown): string | null => (raw instanceof Date && !Number.isNaN(raw.getTime()) ? raw.toISOString() : null);

/** An id kept as an `ObjectId`, or as the hexadecimal text an older client wrote, as lower case text; `null` for anything else. */
export function idOf(raw: unknown): string | null {
  if (raw instanceof ObjectId) {
    return raw.toHexString();
  }
  return typeof raw === 'string' && /^[0-9a-fA-F]{24}$/.test(raw) ? raw.toLowerCase() : null;
}

/** A name of a product: a text, or the names by language (only the texts of them). */
function nameOf(raw: unknown): string | Readonly<Record<string, string>> | null {
  if (typeof raw === 'string') {
    return textOf(raw);
  }
  const names = objectOf(raw);
  if (names === null) {
    return null;
  }
  const kept = Object.entries(names)
    .flatMap(([language, name]) => (typeof name === 'string' && name !== '' ? [[language, name.slice(0, MAX_TEXT)] as const] : []))
    .slice(0, MAX_LANGUAGES);
  return kept.length === 0 ? null : Object.fromEntries(kept);
}

/** The kind of origin of a stored movement. */
function originKindOf(movement: Document): MovementOriginKind {
  const kind = objectOf(movement['origin'])?.['kind'];
  return kind === 'sale' || kind === 'document' || kind === 'manual' ? kind : 'legacy';
}

/** The operation of a movement (`floodCloud.operation`), `null` when it has none. */
function operationOf(raw: unknown): MovementRow['operation'] {
  const operation = objectOf(raw);
  return operation === null ? null : { id: idOf(operation['id']), kind: textOf(operation['kind']) };
}

/** The fields the list and the detail share. */
function baseOf(movement: Document): Omit<MovementRow, 'lineCount'> {
  const rule = objectOf(movement['rule']);
  const container = objectOf(movement['floodCloud']);
  return {
    id: idOf(movement['_id'])!,
    type: textOf(movement['type']),
    date: dateOf(movement['date']),
    rule: rule === null ? null : { id: textOf(rule['id']), name: textOf(rule['name']), type: textOf(rule['type']), quantity: textOf(rule['quantity']) },
    companyId: idOf(movement['companyId']),
    placeId: idOf(movement['placeId']),
    storageId: idOf(movement['storageId']),
    supplierId: idOf(movement['supplierId']),
    customerId: idOf(container?.['customerId']),
    documentType: textOf(movement['documentType']),
    documentNumber: textOf(movement['documentNumber']),
    documentDate: dateOf(movement['documentDate']),
    note: textOf(movement['note']),
    origin: { kind: originKindOf(movement), saleId: idOf(movement['saleId']), documentId: idOf(movement['documentId']) },
    canceled: objectOf(container?.['canceled']) !== null,
    reversalOf: idOf(container?.['cancels']),
    userId: idOf(movement['userId']),
    operation: operationOf(container?.['operation']),
  };
}

/**
 * A movement of the list, read tolerantly (the documents are the legacy's): a field that is missing or has the wrong type is `null`. The records are never read, only counted by the query (`lineCount`).
 *
 * @param movement A stored movement as the list projection reads it.
 */
export function movementRow(movement: Document): MovementRow {
  const count = movement['lineCount'];
  return { ...baseOf(movement), lineCount: typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : 0 };
}

/** Decimals an amount is rounded to. */
const AMOUNT_DECIMALS = 2;

/** A number rounded to the decimals of an amount. */
const roundAmount = (value: number): number => Math.round(value * 10 ** AMOUNT_DECIMALS) / 10 ** AMOUNT_DECIMALS;

/**
 * The amount of a record: the quantity entered times the discounted price, as `warehouse.costs.ts` costs the same record (`effective / load x discountedPrice`). A record this backend wrote has its own `qtLoad` and its quantity has it in already, so the
 * quantity entered is `quantity / qtLoad`; a record of the legacy has no `qtLoad` and its quantity is the one entered.
 *
 * @param record The stored record.
 * @returns The amount rounded to two decimals, `null` when the quantity or the discounted price is not a finite number.
 */
function amountOf(record: Document): number | null {
  const quantity = numberOf(record['quantity']);
  const price = numberOf(record['discountedPrice']);
  if (quantity === null || price === null) {
    return null;
  }
  const load = numberOf(record['qtLoad']);
  const amount = roundAmount(Math.abs(load !== null && load > 0 ? quantity / load : quantity) * price);
  return Number.isFinite(amount) ? amount : null;
}

/**
 * The sum of the amounts of some lines, the ones with no amount left out.
 *
 * @param lines The lines of a movement.
 * @returns The total rounded to two decimals, `0` when no line has an amount.
 */
export function totalAmountOf(lines: readonly MovementLine[]): number {
  return roundAmount(lines.reduce((sum, line) => sum + (line.amount ?? 0), 0));
}

/** A record of a movement, with the product reduced to the snapshot a movement keeps (never the whole product a movement of the legacy carries). */
function lineOf(record: Document): MovementLine {
  const product = objectOf(record['product']);
  const lot = objectOf(record['lot']);
  const serials = Array.isArray(record['serials']) ? (record['serials'] as unknown[]).filter((serial): serial is string => typeof serial === 'string') : [];
  return {
    product: { id: idOf(product?.['_id']), code: textOf(product?.['code']), name: nameOf(product?.['name']), type: textOf(product?.['type']), measureLoad: textOf(product?.['measureLoad']) },
    barcode: textOf(record['barcode']),
    listId: textOf(record['listId']),
    code: textOf(record['code']),
    name: textOf(record['name']),
    quantity: numberOf(record['quantity']),
    price: numberOf(record['price']),
    tax: numberOf(record['tax']),
    discount1: numberOf(record['discount1']),
    discount2: numberOf(record['discount2']),
    discount3: numberOf(record['discount3']),
    discountedPrice: numberOf(record['discountedPrice']),
    value: numberOf(record['value']),
    amount: amountOf(record),
    ...(lot === null ? {} : { lot: { id: idOf(lot['id']), code: textOf(lot['code']), expiry: dateOf(lot['expiry']) } }),
    ...(serials.length === 0 ? {} : { serials }),
  };
}

/**
 * One movement with its lines, read tolerantly. The price and the discounts are the ones of the line, the quantity and the value are in the unit of load, the amount is the one the server calculates.
 *
 * @param movement A stored movement as the detail projection reads it.
 */
export function movementDetail(movement: Document): MovementDetail {
  const records = Array.isArray(movement['records'])
    ? (movement['records'] as unknown[]).flatMap((record) => {
        const stored = objectOf(record);
        return stored === null ? [] : [lineOf(stored)];
      })
    : [];
  const canceled = objectOf(objectOf(movement['floodCloud'])?.['canceled']);
  return {
    ...baseOf(movement),
    lines: records,
    totalAmount: totalAmountOf(records),
    author: { userId: idOf(movement['userId']), storeKeyId: idOf(movement['storeKeyId']) },
    insertDate: dateOf(movement['insertDate']),
    updateDate: dateOf(movement['updateDate']),
    cancellation: canceled === null ? null : { at: dateOf(canceled['at']), userId: idOf(canceled['userId']), reversalId: idOf(canceled['reversalId']) },
  };
}
