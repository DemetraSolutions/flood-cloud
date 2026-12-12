import type { Document } from 'mongodb';
import { dateOf } from '../groups/catalogs/kit.ts';
import { idOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { CASH_DENOMINATIONS } from './pos-records.kinds.ts';

/**
 * The views of the closures, shifts and work shifts of a point of sale, read from the documents the legacy (and, with the store key, this backend) wrote. Every figure is computed from the stored ones in whole cents, so a sum is exact; a stored value of the wrong type is
 * read as missing (`null`, `0` or an empty list), never as an error. What the legacy copied into the closure (`companyData`, `placeData`: whole documents of the company and of the place) is never read.
 *
 * @module
 */

/** Most entries of a list of a stored record that are shown (tax details, cash movements): more is cut, the totals still count every entry that was read. */
const MAX_ENTRIES = 200;

/** Longest text of a name or a description shown. */
const MAX_TEXT = 200;

/** An amount in whole cents (`0` for anything that is not a finite number). */
const centsOf = (raw: unknown): number => Math.round((numberOf(raw) ?? 0) * 100);

/** Whole cents as an amount of currency, with no negative zero. */
const unitsOf = (cents: number): number => cents / 100 + 0;

/** An amount rounded to two decimals, `0` for anything that is not a finite number. */
export const moneyOf = (raw: unknown): number => unitsOf(centsOf(raw));

/** A count: a finite number rounded to a whole one, `0` for anything else. */
const countOf = (raw: unknown): number => Math.round(numberOf(raw) ?? 0);

/** The cash desk (the device of the point of sale) a record was made on. */
export interface CashDeskView {
  readonly id: string | null;
  readonly name: string | null;
  readonly serialNumber: string | null;
  readonly driver: string | null;
}

/** The user who made a record, with his name when he is still in the group. */
export interface OperatorView {
  readonly id: string;
  readonly name: string | null;
}

/**
 * The cash desk of a stored `settings`, `null` when there is none.
 *
 * @param raw The stored `settings`.
 */
export function cashDeskOf(raw: unknown): CashDeskView | null {
  const settings = objectOf(raw);
  if (settings === null) {
    return null;
  }
  return { id: textOf(settings['id'], 64), name: textOf(settings['name']), serialNumber: textOf(settings['serialNumber'], 64), driver: textOf(settings['driver'], 64) };
}

/**
 * The operator of a stored `userId`, with his name from the users of the group; `null` when the record names none.
 *
 * @param raw The stored `userId`.
 * @param operators The names of the users of the group, by hexadecimal id.
 */
export function operatorOf(raw: unknown, operators: ReadonlyMap<string, string>): OperatorView | null {
  const id = idOf(raw);
  return id === null ? null : { id, name: operators.get(id) ?? null };
}

/** The tax details a closure keeps per rate: the rate (`null` when it is not a number), the nature of an exempt operation and the taxable amount and the tax of the day. */
export interface TaxDetailView {
  readonly rate: number | null;
  readonly nature: string | null;
  readonly taxable: number;
  readonly tax: number;
}

/** The tax details of a stored list, and what they add up to. */
function taxDetailsOf(raw: unknown): { readonly items: TaxDetailView[]; readonly taxable: number; readonly tax: number } {
  const entries = listOf(raw).slice(0, MAX_ENTRIES);
  const items = entries.map((entry): TaxDetailView => {
    const detail = objectOf(entry);
    return { rate: numberOf(detail?.['value']), nature: textOf(detail?.['natura'], 8), taxable: moneyOf(detail?.['taxable']), tax: moneyOf(detail?.['tax']) };
  });
  return { items, taxable: unitsOf(entries.reduce<number>((sum, entry) => sum + centsOf(objectOf(entry)?.['taxable']), 0)), tax: unitsOf(entries.reduce<number>((sum, entry) => sum + centsOf(objectOf(entry)?.['tax']), 0)) };
}

/** The fields a closure row reads. */
export const CLOSURE_ROW_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  date: 1,
  companyId: 1,
  placeId: 1,
  userId: 1,
  'settings.id': 1,
  'settings.name': 1,
  'settings.serialNumber': 1,
  'settings.driver': 1,
  amount: 1,
  receiptsNumber: 1,
  receiptsTotal: 1,
  refoundedReceiptsTotal: 1,
  canceledReceiptsNumber: 1,
  canceledReceiptsTotal: 1,
});

/** The fields the detail of a closure reads: the row and the tax details. */
export const CLOSURE_DETAIL_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ ...CLOSURE_ROW_PROJECTION, taxDetails: 1, refoundedTaxDetails: 1, canceledTaxDetails: 1 });

/** A closure as the table shows it: the figures of the fiscal day of a cash desk. */
export interface ClosureRow {
  readonly id: string;
  readonly date: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly cashDesk: CashDeskView | null;
  readonly operator: OperatorView | null;
  /** The amount of the day as the fiscal printer reported it (`dailyAmount`). */
  readonly amount: number;
  readonly receiptsNumber: number;
  readonly receiptsTotal: number;
  readonly refundedReceiptsTotal: number;
  readonly canceledReceiptsNumber: number;
  readonly canceledReceiptsTotal: number;
}

/** The detail of a closure: the row and the tax details of sales, refunds and cancellations, with what each list adds up to. */
export interface ClosureDetail extends ClosureRow {
  readonly taxDetails: readonly TaxDetailView[];
  readonly refundedTaxDetails: readonly TaxDetailView[];
  readonly canceledTaxDetails: readonly TaxDetailView[];
  /** What the tax details of the sales add up to. */
  readonly totals: { readonly taxable: number; readonly tax: number };
}

/**
 * The row of a closure.
 *
 * @param document The stored closure, read with {@link CLOSURE_ROW_PROJECTION}.
 * @param operators The names of the users of the group.
 */
export function closureRow(document: Document, operators: ReadonlyMap<string, string>): ClosureRow {
  return {
    id: idOf(document['_id'])!,
    date: dateOf(document['date']),
    companyId: idOf(document['companyId']),
    placeId: idOf(document['placeId']),
    cashDesk: cashDeskOf(document['settings']),
    operator: operatorOf(document['userId'], operators),
    amount: moneyOf(document['amount']),
    receiptsNumber: countOf(document['receiptsNumber']),
    receiptsTotal: moneyOf(document['receiptsTotal']),
    refundedReceiptsTotal: moneyOf(document['refoundedReceiptsTotal']),
    canceledReceiptsNumber: countOf(document['canceledReceiptsNumber']),
    canceledReceiptsTotal: moneyOf(document['canceledReceiptsTotal']),
  };
}

/**
 * The detail of a closure.
 *
 * @param document The stored closure, read with {@link CLOSURE_DETAIL_PROJECTION}.
 * @param operators The names of the users of the group.
 */
export function closureDetail(document: Document, operators: ReadonlyMap<string, string>): ClosureDetail {
  const sales = taxDetailsOf(document['taxDetails']);
  return {
    ...closureRow(document, operators),
    taxDetails: sales.items,
    refundedTaxDetails: taxDetailsOf(document['refoundedTaxDetails']).items,
    canceledTaxDetails: taxDetailsOf(document['canceledTaxDetails']).items,
    totals: { taxable: sales.taxable, tax: sales.tax },
  };
}

/** The fields a shift row reads: the movements only by their type and value, which the totals need. */
export const SHIFT_ROW_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  start: 1,
  end: 1,
  closed: 1,
  companyId: 1,
  placeId: 1,
  userId: 1,
  'settings.id': 1,
  'settings.name': 1,
  startCashFound: 1,
  cashFound: 1,
  endCashFound: 1,
  'details.type': 1,
  'details.value': 1,
});

/** The fields the detail of a shift reads: the row, the cash counted by denomination and the whole movements. */
export const SHIFT_DETAIL_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ ...SHIFT_ROW_PROJECTION, cashDetails: 1, 'details.date': 1, 'details.description': 1, 'details.print': 1 });

/** A shift as the table shows it: the cash found at the start, during and at the end, and the movements of the cash drawer. */
export interface ShiftRow {
  readonly id: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly closed: boolean;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly cashDesk: CashDeskView | null;
  readonly operator: OperatorView | null;
  readonly startCashFound: number;
  readonly cashFound: number;
  readonly endCashFound: number;
  /** What the cash movements of type `entry` add up to (what was put in the drawer). */
  readonly entries: number;
  /** What the cash movements of type `exit` add up to (what was taken out of the drawer). */
  readonly exits: number;
}

/** A cash movement of a shift. */
export interface ShiftMovementView {
  readonly date: string | null;
  readonly description: string | null;
  readonly type: 'entry' | 'exit' | 'other' | null;
  readonly value: number;
  readonly printed: boolean;
}

/** The count of one denomination of the cash drawer and what it is worth. */
export interface CashCountView {
  readonly denomination: number;
  readonly count: number;
  readonly amount: number;
}

/** The detail of a shift: the row, the movements and the cash counted by denomination. */
export interface ShiftDetail extends ShiftRow {
  /** What the movements of type `other` add up to (neither an entry nor an exit). */
  readonly others: number;
  readonly movements: readonly ShiftMovementView[];
  /** How many movements the shift has (the list shows at most {@link MAX_ENTRIES}). */
  readonly movementsCount: number;
  /** The cash counted at the end, by denomination (only the denominations with something counted), largest first. */
  readonly cashCounts: readonly CashCountView[];
  /** What the cash counted adds up to. */
  readonly cashCounted: number;
}

/** The type of a movement, `null` for anything but the three the till writes. */
export const movementTypeOf = (raw: unknown): 'entry' | 'exit' | 'other' | null => (raw === 'entry' || raw === 'exit' || raw === 'other' ? raw : null);

/** What the movements of a stored list of one type add up to, in whole cents. */
const movementsTotal = (details: readonly unknown[], type: 'entry' | 'exit' | 'other'): number => details.reduce<number>((sum, entry) => {
  const movement = objectOf(entry);
  return movementTypeOf(movement?.['type']) === type ? sum + centsOf(movement?.['value']) : sum;
}, 0);

/**
 * The row of a shift.
 *
 * @param document The stored shift, read with {@link SHIFT_ROW_PROJECTION}.
 * @param operators The names of the users of the group.
 */
export function shiftRow(document: Document, operators: ReadonlyMap<string, string>): ShiftRow {
  const details = listOf(document['details']);
  return {
    id: idOf(document['_id'])!,
    start: dateOf(document['start']),
    end: dateOf(document['end']),
    closed: document['closed'] === true,
    companyId: idOf(document['companyId']),
    placeId: idOf(document['placeId']),
    cashDesk: cashDeskOf(document['settings']),
    operator: operatorOf(document['userId'], operators),
    startCashFound: moneyOf(document['startCashFound']),
    cashFound: moneyOf(document['cashFound']),
    endCashFound: moneyOf(document['endCashFound']),
    entries: unitsOf(movementsTotal(details, 'entry')),
    exits: unitsOf(movementsTotal(details, 'exit')),
  };
}

/**
 * The detail of a shift.
 *
 * @param document The stored shift, read with {@link SHIFT_DETAIL_PROJECTION}.
 * @param operators The names of the users of the group.
 */
export function shiftDetail(document: Document, operators: ReadonlyMap<string, string>): ShiftDetail {
  const details = listOf(document['details']);
  const counted = objectOf(document['cashDetails']);
  const cashCounts = CASH_DENOMINATIONS.flatMap((key): CashCountView[] => {
    const count = counted === null ? null : numberOf(counted[key]);
    const denomination = Number(key);
    return count === null || count <= 0 ? [] : [{ denomination, count, amount: unitsOf(Math.round(denomination * 100 * count)) }];
  });
  return {
    ...shiftRow(document, operators),
    others: unitsOf(movementsTotal(details, 'other')),
    movements: details.slice(0, MAX_ENTRIES).map((entry): ShiftMovementView => {
      const movement = objectOf(entry);
      return { date: dateOf(movement?.['date']), description: textOf(movement?.['description'], MAX_TEXT), type: movementTypeOf(movement?.['type']), value: moneyOf(movement?.['value']), printed: movement?.['print'] === true };
    }),
    movementsCount: details.length,
    cashCounts,
    cashCounted: unitsOf(cashCounts.reduce((sum, entry) => sum + Math.round(entry.denomination * 100 * entry.count), 0)),
  };
}

/** The fields a work shift reads. */
export const WORKSHIFT_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ start: 1, end: 1, name: 1, companyId: 1, placeId: 1 });

/** A work shift of a point of sale: the period the statistics of the shift are read for. */
export interface WorkshiftView {
  readonly id: string;
  readonly start: string | null;
  /** `null` while the work shift is open. */
  readonly end: string | null;
  readonly open: boolean;
  readonly name: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  /** How long the work shift lasted, in whole minutes; `null` while it is open or when its dates are not a period. */
  readonly durationMinutes: number | null;
}

/**
 * The view of a work shift (the same for the table and the detail).
 *
 * @param document The stored work shift, read with {@link WORKSHIFT_PROJECTION}.
 */
export function workshiftView(document: Document): WorkshiftView {
  const start = document['start'];
  const end = document['end'];
  const closedWithPeriod = start instanceof Date && end instanceof Date && end.getTime() >= start.getTime();
  return {
    id: idOf(document['_id'])!,
    start: dateOf(start),
    end: dateOf(end),
    open: !(end instanceof Date),
    name: textOf(document['name']),
    companyId: idOf(document['companyId']),
    placeId: idOf(document['placeId']),
    durationMinutes: closedWithPeriod ? Math.round((end.getTime() - start.getTime()) / 60_000) : null,
  };
}
