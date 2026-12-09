import { integerOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { deviceKey } from './receipts-invoices.closures.ts';
import type { ClassifiedClosure } from './receipts-invoices.closures.ts';
import { addGross, vatKey } from './receipts-invoices.vat.ts';
import type { VatMap } from './receipts-invoices.vat.ts';

/**
 * What the fiscal receipts of a place say about its closures (step DOC11a): the receipts and refunds printed between two closures of the same printer are the ones of the closure that follows, which the printer numbers as the report (`fiscalReceiptInfo.reportNumber`) on every
 * receipt. A closure that carries only its amount is rebuilt from them. A group of receipts is placed in time by the **average** of its dates, not by the last one: a few receipts of a report are
 * dated after its closure (the tills that synchronise late), and the last date would push the whole group to the next closure.
 *
 * @module
 */

/** A closure is the one of a group of receipts only when it was printed after the group and no later than this. */
export const MAX_Z_DELAY_MS = 48 * 3_600_000;

/** Most lines of a sale or of a refund that are read. */
const MAX_LINES = 500;

/** The figures of the receipts and refunds of one report of one printer. */
export interface ZData {
  readonly place: string;
  readonly serial: string;
  readonly report: string;
  /** The sum of the dates (epoch milliseconds) of the receipts and refunds of the report and how many they are: their average is where the group is in time. */
  timeSumMs: number;
  timeCount: number;
  /** Receipts counted (cancelled ones included, as the printer counts them). */
  receipts: number;
  /** What the receipts add up to, gross, in cents (cancelled ones included). */
  grossCents: number;
  /** Cancellations printed in the report: how many and what they add up to, in cents. */
  voidCount: number;
  voidCents: number;
  /** Refunds printed in the report. */
  refundCount: number;
  refundCents: number;
  /** The gross of the receipts, of the cancellations and of the refunds by rate, taxable and tax split (only for the printers that have to be rebuilt). */
  readonly sold: VatMap;
  readonly canceled: VatMap;
  readonly refunded: VatMap;
}

/** The groups of receipts and refunds of a period, by printer and report. */
export type ZStore = Map<string, ZData>;

/** The key of a report of a printer. */
export const reportKey = (place: string, serial: string, report: string): string => `${deviceKey(place, serial)}|${report}`;

/** The report that a stored `reportNumber` stands for: a whole number, or its text. */
export function reportOf(raw: unknown): string | null {
  const value = integerOf(raw);
  return value === null ? null : String(value);
}

/** Where a group of receipts is in time: the average of the dates of its receipts and refunds. */
export const zTime = (z: Pick<ZData, 'timeSumMs' | 'timeCount'>): number => z.timeSumMs / z.timeCount;

function zOf(store: ZStore, place: string, serial: string, report: string): ZData {
  const key = reportKey(place, serial, report);
  let found = store.get(key);
  if (found === undefined) {
    found = { place, serial, report, timeSumMs: 0, timeCount: 0, receipts: 0, grossCents: 0, voidCount: 0, voidCents: 0, refundCount: 0, refundCents: 0, sold: new Map(), canceled: new Map(), refunded: new Map() };
    store.set(key, found);
  }
  return found;
}

/** A line of a sale or of a refund as the database projects it. */
export interface LeanLine {
  readonly q?: unknown;
  readonly t?: unknown;
  readonly v?: unknown;
  readonly n?: unknown;
}

/** A refund of a sale as the database projects it. */
export interface LeanRefund {
  /** `canceled`. */
  readonly c?: unknown;
  /** The number of the fiscal receipt of the refund. */
  readonly num?: unknown;
  /** The report of the refund. */
  readonly r?: unknown;
  /** The date the refund was printed. */
  readonly d?: unknown;
  /** The amount of the fiscal receipt of the refund. */
  readonly a?: unknown;
  /** The value returned (gross). */
  readonly pv?: unknown;
  readonly lines?: unknown;
}

/** A sale as the database projects it for the rebuild: one document for the receipt and its refunds. */
export interface LeanSale {
  readonly p: string;
  readonly s: string;
  readonly d: Date;
  /** `fiscalState`. */
  readonly fs?: unknown;
  readonly num?: unknown;
  /** The report of the receipt. */
  readonly r?: unknown;
  /** The amount of the fiscal receipt. */
  readonly a?: unknown;
  readonly lines?: unknown;
  readonly refunds?: unknown;
}

/** The weight of a line for the allocation of the gross: what the line sells, 0 when it cannot be told. */
function weightOf(line: LeanLine): number {
  const quantity = numberOf(line.q);
  const price = numberOf(line.t);
  return quantity !== null && price !== null && quantity * price > 0 ? quantity * price : 0;
}

/**
 * Spreads the gross of a receipt or a refund over its lines by rate, in whole cents that add up to it exactly (largest remainder): the share of a rate is the sum of its lines' `quantity × taxed price` over the sum of all of them, which also spreads a discount on the whole receipt in proportion. A receipt whose lines say nothing is entirely of the unknown rate.
 *
 * @param map Where the gross by rate is added.
 * @param grossCents What to spread, in cents (negative amounts are spread by their absolute value).
 * @param lines The lines.
 */
export function allocateGross(map: VatMap, grossCents: number, lines: unknown): void {
  const weights = new Map<string, { rate: number | null; nature: string | null; weight: number }>();
  for (const entry of (Array.isArray(lines) ? (lines as unknown[]) : []).slice(0, MAX_LINES)) {
    const line = objectOf(entry) as LeanLine | null;
    const weight = line === null ? 0 : weightOf(line);
    if (line !== null && weight > 0) {
      const rate = numberOf(line.v);
      const nature = textOf(line.n, 8);
      const key = vatKey(rate, nature);
      const known = weights.get(key);
      weights.set(key, { rate, nature, weight: known === undefined ? weight : known.weight + weight });
    }
  }
  const total = [...weights.values()].reduce((sum, entry) => sum + entry.weight, 0);
  if (total === 0) {
    addGross(map, null, null, grossCents);
    return;
  }
  const sign = grossCents < 0 ? -1 : 1;
  const absolute = Math.abs(grossCents);
  const shares = [...weights.entries()].map(([key, entry]) => {
    const exact = (absolute * entry.weight) / total;
    return { key, rate: entry.rate, nature: entry.nature, cents: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let rest = absolute - shares.reduce((sum, share) => sum + share.cents, 0);
  for (const share of [...shares].sort((a, b) => b.fraction - a.fraction || (a.key < b.key ? -1 : 1))) {
    if (rest > 0) {
      share.cents += 1;
      rest -= 1;
    }
  }
  for (const share of shares) {
    addGross(map, share.rate, share.nature, sign * share.cents);
  }
}

/** The date a refund was printed: its own when it has a valid one, else the date of the sale. */
function refundDate(raw: unknown, fallback: Date): Date {
  const date = raw instanceof Date ? raw : typeof raw === 'string' ? new Date(raw) : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
}

/**
 * Adds the refunds and cancellations of a sale: the ones that were printed on a fiscal receipt of a report (number and report present) within the period. A refund is a cancellation when the sale says so (`canceled` on the refund, or the sale is `canceled` and it is the last refund). Its gross is the amount of
 * its receipt, else the value returned, and it is spread over its lines by rate.
 *
 * @param store The groups so far.
 * @param sale The sale.
 * @param period Refunds printed outside it are not of this report.
 */
export function addSaleRefunds(store: ZStore, sale: LeanSale, period: { readonly from: Date; readonly to: Date }): void {
  const refunds = Array.isArray(sale.refunds) ? (sale.refunds as unknown[]) : [];
  refunds.forEach((raw, index) => {
    const refund = objectOf(raw) as LeanRefund | null;
    const report = reportOf(refund?.r);
    if (refund === null || report === null || integerOf(refund.num) === null) {
      return;
    }
    const when = refundDate(refund.d, sale.d);
    if (when.getTime() < period.from.getTime() || when.getTime() >= period.to.getTime()) {
      return;
    }
    const cents = Math.round((numberOf(refund.a) ?? numberOf(refund.pv) ?? 0) * 100);
    const z = zOf(store, sale.p, sale.s, report);
    z.timeSumMs += when.getTime();
    z.timeCount += 1;
    if (refund.c === true || (sale.fs === 'canceled' && index === refunds.length - 1)) {
      z.voidCount += 1;
      z.voidCents += cents;
      allocateGross(z.canceled, cents, refund.lines);
    } else {
      z.refundCount += 1;
      z.refundCents += cents;
      allocateGross(z.refunded, cents, refund.lines);
    }
  });
}

/**
 * Adds the receipt of a sale to the group of its report: it counts, its date places the group in time, its gross is added and spread by rate over its lines. Used only for the printers whose closures have to be rebuilt. A sale that has no fiscal receipt of a report, or is older than `from`, is not a receipt of the period.
 *
 * @param store The groups so far.
 * @param sale The sale.
 * @param from Receipts printed before are not of this report.
 */
export function addSaleReceipt(store: ZStore, sale: LeanSale, from: Date): void {
  const report = reportOf(sale.r);
  if (report === null || integerOf(sale.num) === null || sale.d.getTime() < from.getTime()) {
    return;
  }
  const z = zOf(store, sale.p, sale.s, report);
  const cents = Math.round((numberOf(sale.a) ?? 0) * 100);
  z.timeSumMs += sale.d.getTime();
  z.timeCount += 1;
  z.receipts += 1;
  z.grossCents += cents;
  allocateGross(z.sold, cents, sale.lines);
}

/** Finds the closure a receipt or a group of receipts belongs to. */
export type ClosureLocator = (place: string, serial: string, at: number) => ClassifiedClosure | undefined;

/**
 * Builds the search of the closure of a moment: the first closure of the same printer printed at or after it and within {@link MAX_Z_DELAY_MS} of it. When the printer is not known (the receipt has no serial number, or the place has closures with none) the place is the printer.
 *
 * @param closures Every closure read, classified (also the ones left out: the closure of a receipt is the same).
 */
export function closureLocator(closures: readonly ClassifiedClosure[]): ClosureLocator {
  const byDevice = new Map<string, ClassifiedClosure[]>();
  const byPlace = new Map<string, ClassifiedClosure[]>();
  for (const closure of [...closures].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    for (const [map, key] of [[byDevice, deviceKey(closure.placeId, closure.serial)], [byPlace, closure.placeId]] as const) {
      const list = map.get(key);
      if (list === undefined) {
        map.set(key, [closure]);
      } else {
        list.push(closure);
      }
    }
  }
  return (place, serial, at) => {
    const whole = serial === '' && new Set((byPlace.get(place) ?? []).map((closure) => closure.serial)).size === 1 ? byPlace.get(place) : undefined;
    for (const list of [byDevice.get(deviceKey(place, serial)), byDevice.get(deviceKey(place, '')), whole]) {
      const closure = list?.find((candidate) => candidate.date.getTime() >= at);
      if (closure !== undefined) {
        return closure.date.getTime() - at <= MAX_Z_DELAY_MS ? closure : undefined;
      }
    }
    return undefined;
  };
}

/**
 * Finds the closure of every group of receipts (see {@link closureLocator}, the group is placed by {@link zTime}). A closure closes **one** report, the highest of the groups that point at it: the groups of lower reports belong to closures that were never stored (a printer that lost its closure),
 * and are not given to the next one.
 *
 * @param locate The search of the closure of a moment.
 * @param store The groups.
 * @returns The group of each closure, by its id.
 */
export function assignZ(locate: ClosureLocator, store: ZStore): Map<string, ZData> {
  const assigned = new Map<string, ZData>();
  for (const z of store.values()) {
    const closure = locate(z.place, z.serial, zTime(z));
    const known = closure === undefined ? undefined : assigned.get(closure.id);
    if (closure !== undefined && (known === undefined || Number(z.report) > Number(known.report))) {
      assigned.set(closure.id, z);
    }
  }
  return assigned;
}
