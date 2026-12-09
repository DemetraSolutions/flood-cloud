import type { Document } from 'mongodb';
import { idOf, integerOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { addVat, netVat, vatTotal } from './receipts-invoices.vat.ts';
import type { VatLine, VatMap } from './receipts-invoices.vat.ts';

/**
 * The closures (Z reports) of the fiscal printers as the report "receipts and invoices" reads them (step DOC11a). A closure stores the figures **gross** of the commercial documents of the day, the cancelled and the non-collected receipts included:
 * `amount` (the `dailyAmount` of the printer) and `taxDetails` are gross, `canceledReceiptsTotal`/`canceledTaxDetails` and `refoundedReceiptsTotal`/`refoundedTaxDetails` (the legacy spelling) hold what to take away. The printers also write bad data, which is
 * classified here: closures with the amount only (no details), duplicates, amounts that are garbage and details that are not reliable.
 *
 * @module
 */

/** How much `amount` and the sum of the tax details may differ and still agree, in cents (the printers round each line: the data of production differs by at most 2 cents when it is right, and by more than 1 euro when it is not, nothing in between). */
export const AMOUNT_TOLERANCE_CENTS = 2;

/** The largest amount of a closure that is believed, in cents (1 000 000.00): the garbage of the Custom printers is above it. */
export const MAX_PLAUSIBLE_CENTS = 100_000_000;

/** Two closures of the same device with the same amount this close are the same closure sent twice. */
export const DUPLICATE_WINDOW_MS = 10 * 60_000;

/** Most lines of a list of tax details that are read. */
const MAX_DETAILS = 50;

/** What a closure is, once classified. */
export type ClosureState =
  /** The amount and the details agree (or were made to agree): the figures are the printer's. */
  | 'full'
  /** The printer wrote only the amount (`receiptsTotal` and the details are zero): the breakdown comes from the receipts. */
  | 'amountOnly'
  /** Nothing was sold (or the printer wrote nothing). */
  | 'empty'
  /** Bad data that no rule can correct: left out of the totals. */
  | 'unreliable';

/** What was corrected in a closure that counts in the totals. */
export type ClosureCorrection =
  /** The amount was not the sum of the details (garbage, zero or truncated) and the details are reliable: the amount is the sum of the details, and what was cancelled and refunded is the sum of their details. */
  | 'amountFromDetails'
  /** The amount is right, but the cancelled or refunded totals are not the sum of their details: the details are used so that the breakdown by rate and the net total agree. */
  | 'totalsFromDetails';

/** A closure read from the database. */
export interface ParsedClosure {
  readonly id: string;
  readonly placeId: string;
  readonly companyId: string | null;
  /** The serial number of the printer (`''` when the closure has none: the place is then the device). */
  readonly serial: string;
  readonly driver: string | null;
  readonly date: Date;
  /** `amount` in cents, `null` when it is not a number. */
  readonly amountCents: number | null;
  readonly receipts: number;
  readonly canceledReceipts: number;
  readonly storedCanceledCents: number;
  readonly storedRefundedCents: number;
  readonly sold: VatMap;
  readonly canceled: VatMap;
  readonly refunded: VatMap;
  /** Whether every line of the three lists is a coherent one: finite, not negative, the tax not far from the taxable times the rate. */
  readonly reliable: boolean;
}

/** A closure classified: the figures it counts with, and why it does not count when it does not. */
export interface ClassifiedClosure extends ParsedClosure {
  readonly state: ClosureState;
  /** The gross amount that counts, in cents. */
  readonly grossCents: number;
  /** What was cancelled, in cents. */
  readonly canceledCents: number;
  /** What was refunded, in cents. */
  readonly refundedCents: number;
  readonly correction: ClosureCorrection | null;
  /** `duplicate` of another closure (see {@link DUPLICATE_WINDOW_MS}) or `unreliable`; such a closure is left out of the totals. */
  readonly excluded: 'duplicate' | 'unreliable' | null;
  /** The closure a duplicate repeats. */
  readonly duplicateOf: string | null;
}

/** Cents of an amount of currency, `null` when it is not a finite number. */
const centsOrNull = (raw: unknown): number | null => {
  const value = numberOf(raw);
  return value === null ? null : Math.round(value * 100);
};

/** The key of the printer of a closure: the place and the serial number. */
export const deviceKey = (placeId: string, serial: string): string => `${placeId}|${serial}`;

/** Reads a list of tax details; `reliable` is cleared by a line that cannot be believed. */
function detailsOf(raw: unknown, flag: { reliable: boolean }): VatMap {
  const map: VatMap = new Map();
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) {
    flag.reliable = false;
    return map;
  }
  for (const entry of listOf(raw).slice(0, MAX_DETAILS)) {
    const detail = objectOf(entry);
    const taxable = centsOrNull(detail?.['taxable']);
    const tax = centsOrNull(detail?.['tax']);
    if (taxable === null || tax === null || taxable < 0 || tax < 0 || taxable > MAX_PLAUSIBLE_CENTS || tax > MAX_PLAUSIBLE_CENTS) {
      flag.reliable = false;
      continue;
    }
    const rate = numberOf(detail?.['value']);
    const nature = textOf(detail?.['natura'], 8);
    // The tax of a taxed line is the taxable times the rate (to the cent, with the rounding of the printer); an exempt line has none.
    const expected = rate !== null && rate > 0 && nature === null ? (taxable * rate) / 100 : 0;
    if ((rate !== null || nature !== null) && Math.abs(tax - expected) > 2) {
      flag.reliable = false;
    }
    addVat(map, { rate, nature, taxableCents: taxable, taxCents: tax });
  }
  return map;
}

/**
 * Reads a stored closure. A closure with no date or no place is not read (`null`).
 *
 * @param document The stored closure, read with {@link CLOSURE_REPORT_PROJECTION}.
 */
export function parseClosure(document: Document): ParsedClosure | null {
  const date: unknown = document['date'];
  const placeId = idOf(document['placeId']);
  const id = idOf(document['_id']);
  if (!(date instanceof Date) || Number.isNaN(date.getTime()) || placeId === null || id === null) {
    return null;
  }
  const settings = objectOf(document['settings']);
  const flag = { reliable: true };
  return {
    id,
    placeId,
    companyId: idOf(document['companyId']),
    serial: textOf(settings?.['serialNumber'], 64) ?? '',
    driver: textOf(settings?.['driver'], 64),
    date,
    amountCents: centsOrNull(document['amount']),
    receipts: Math.max(0, integerOf(document['receiptsNumber']) ?? 0),
    canceledReceipts: Math.max(0, integerOf(document['canceledReceiptsNumber']) ?? 0),
    storedCanceledCents: centsOrNull(document['canceledReceiptsTotal']) ?? 0,
    storedRefundedCents: centsOrNull(document['refoundedReceiptsTotal']) ?? 0,
    sold: detailsOf(document['taxDetails'], flag),
    canceled: detailsOf(document['canceledTaxDetails'], flag),
    refunded: detailsOf(document['refoundedTaxDetails'], flag),
    reliable: flag.reliable,
  };
}

/** The fields of a closure the report reads. */
export const CLOSURE_REPORT_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  date: 1,
  companyId: 1,
  placeId: 1,
  'settings.serialNumber': 1,
  'settings.driver': 1,
  amount: 1,
  receiptsNumber: 1,
  canceledReceiptsNumber: 1,
  canceledReceiptsTotal: 1,
  refoundedReceiptsTotal: 1,
  taxDetails: 1,
  canceledTaxDetails: 1,
  refoundedTaxDetails: 1,
});

/**
 * Decides what a closure counts for, with the rules of the report (documented in `doc/Technical-Guide.md`). Let `S` be the sum of the tax details (taxable and tax) and `A` the amount:
 *
 * - `S = 0` and `0 < A ≤ 1 000 000`: **amount only** (the Epson printers that write only the total). The breakdown is rebuilt from the receipts.
 * - `S = 0` and `A` missing or zero: **empty**. `S = 0` and `A` negative or above 1 000 000: **unreliable**.
 * - `S > 0` and `|A - S| ≤ 2 cents`: **full**. What was cancelled and refunded is the stored total when it agrees with the sum of its details (within 2 cents), else the sum of the details.
 * - `S > 0` and `|A - S| > 2 cents` (garbage such as a Custom amount above a million, zero, or truncated): when the details are **reliable** (every line finite and not negative, every tax within 2 cents of the taxable times the rate, an exempt line with no tax) the amount is `S`, and what was cancelled and refunded is the sum of their details; otherwise the closure is **unreliable**.
 *
 * @param closure The closure read.
 */
export function classifyClosure(closure: ParsedClosure): ClassifiedClosure {
  const sold = vatTotal(closure.sold);
  const amount = closure.amountCents;
  const unreliable = { ...closure, state: 'unreliable' as const, grossCents: 0, canceledCents: 0, refundedCents: 0, correction: null, excluded: 'unreliable' as const, duplicateOf: null };
  const base = { ...closure, excluded: null, duplicateOf: null };
  if (sold === 0) {
    if (amount === null || amount === 0) {
      return { ...base, state: 'empty', grossCents: 0, canceledCents: 0, refundedCents: 0, correction: null };
    }
    if (amount < 0 || amount > MAX_PLAUSIBLE_CENTS) {
      return unreliable;
    }
    return { ...base, state: 'amountOnly', grossCents: amount, canceledCents: closure.storedCanceledCents, refundedCents: closure.storedRefundedCents, correction: null };
  }
  const canceledDetails = vatTotal(closure.canceled);
  const refundedDetails = vatTotal(closure.refunded);
  if (amount !== null && Math.abs(amount - sold) <= AMOUNT_TOLERANCE_CENTS) {
    const canceledAgrees = Math.abs(closure.storedCanceledCents - canceledDetails) <= AMOUNT_TOLERANCE_CENTS;
    const refundedAgrees = Math.abs(closure.storedRefundedCents - refundedDetails) <= AMOUNT_TOLERANCE_CENTS;
    return {
      ...base,
      state: 'full',
      grossCents: amount,
      canceledCents: canceledAgrees ? closure.storedCanceledCents : canceledDetails,
      refundedCents: refundedAgrees ? closure.storedRefundedCents : refundedDetails,
      correction: canceledAgrees && refundedAgrees ? null : 'totalsFromDetails',
    };
  }
  if (!closure.reliable) {
    return unreliable;
  }
  return { ...base, state: 'full', grossCents: sold, canceledCents: canceledDetails, refundedCents: refundedDetails, correction: 'amountFromDetails' };
}

/**
 * Marks the duplicates: of the closures of the same printer (same place and serial number) in date order, one that has the same amount, to the cent, as an earlier one that counts, less than {@link DUPLICATE_WINDOW_MS} before it, is a duplicate of the first and is left out. Empty and unreliable closures are never duplicates.
 *
 * @param closures The classified closures, in any order.
 * @returns The closures in order of printer and date, the duplicates marked.
 */
export function markDuplicates(closures: readonly ClassifiedClosure[]): ClassifiedClosure[] {
  const sorted = [...closures].sort((a, b) => {
    const left = deviceKey(a.placeId, a.serial);
    const right = deviceKey(b.placeId, b.serial);
    return left === right ? a.date.getTime() - b.date.getTime() : left < right ? -1 : 1;
  });
  const kept = new Map<string, ClassifiedClosure[]>();
  return sorted.map((closure) => {
    if (closure.state === 'empty' || closure.state === 'unreliable') {
      return closure;
    }
    const key = deviceKey(closure.placeId, closure.serial);
    const earlier = kept.get(key) ?? [];
    const original = earlier.find((other) => other.grossCents === closure.grossCents && closure.date.getTime() - other.date.getTime() <= DUPLICATE_WINDOW_MS);
    if (original === undefined) {
      kept.set(key, [...earlier, closure]);
      return closure;
    }
    return { ...closure, excluded: 'duplicate' as const, duplicateOf: original.id };
  });
}

/**
 * The lines of VAT a closure counts with: the sales minus the cancelled and the refunded, key by key.
 *
 * @param closure A closure that is full.
 */
export function netLines(closure: ClassifiedClosure): VatLine[] {
  return netVat(closure.sold, closure.canceled, closure.refunded);
}
