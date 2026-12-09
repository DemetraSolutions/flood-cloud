import { classifyClosure, markDuplicates, netLines } from './receipts-invoices.closures.ts';
import type { ClassifiedClosure, ClosureCorrection, ParsedClosure } from './receipts-invoices.closures.ts';
import { dayOf, daysOfMonth, timeZoneOf, DEFAULT_TIME_ZONE } from './receipts-invoices.days.ts';
import { INVOICE_KEYS, addToBucket, emptyBucket, numberRanges } from './receipts-invoices.documents.ts';
import type { InvoiceBucket, InvoiceKey, NumberRange, ParsedDocument, ReceiptReference } from './receipts-invoices.documents.ts';
import { assignZ, closureLocator } from './receipts-invoices.sales.ts';
import type { ZData, ZStore } from './receipts-invoices.sales.ts';
import { addGross, netVat, sumVat } from './receipts-invoices.vat.ts';
import type { VatLine, VatMap } from './receipts-invoices.vat.ts';

/**
 * The calculation of the report "receipts and invoices" (step DOC11a), pure: closures, receipts and documents in, a report by place and day out. Every amount is an integer number of cents.
 *
 * For a place and a day (the day of the Z in the time zone of the place):
 *
 * - **Net receipts of the printers** = `amount - canceled - refunded` of every closure that counts; the taxable and the tax of each rate or nature are the details minus the cancelled and the refunded details; the receipts are the ones of the closures; the receipts that an invoice gathered later are
 *   the column `invoicedReceiptsCents`.
 * - **Invoices** = the documents of the day, by type; **credit notes** apart.
 * - **Combined total** = net receipts + invoices - credit notes - receipts gathered later by an invoice (so a gathered receipt counts once, in the invoice).
 *
 * @module
 */

/** Most anomalies the report lists (the count is always complete). */
export const MAX_ANOMALIES = 200;

/** A place the report may show. */
export interface PlaceInfo {
  readonly id: string;
  readonly name: string | null;
  readonly timeZone: string;
}

/** What the printers' closures of a day add up to. */
export interface RtFigures {
  /** The gross of the closures, in cents. */
  readonly grossCents: number;
  readonly canceledCents: number;
  readonly refundedCents: number;
  /** `gross - canceled - refunded`: the net receipts. */
  readonly netCents: number;
  readonly receipts: number;
  readonly canceledReceipts: number;
  /** Net taxable and tax by rate or nature. */
  readonly vat: VatLine[];
  /** What the net receipts are more than the rates add up to (a closure that has no breakdown, or a rebuilt one whose receipts do not add up to its amount), in cents. */
  readonly unallocatedCents: number;
  /** Receipts of the day an invoice gathered later, in cents. */
  readonly invoicedReceiptsCents: number;
  /** Some closure was rebuilt from the receipts (it carried only the amount). */
  readonly rebuilt: boolean;
  /** Closures that count. */
  readonly closures: number;
}

/** What the invoices and the credit notes add up to. */
export interface InvoiceFigures {
  readonly byType: Readonly<Record<InvoiceKey, InvoiceBucket>>;
  /** All the invoices, whatever the type, in cents. */
  readonly totalCents: number;
  readonly creditNotes: InvoiceBucket;
}

/** The two blocks and the combined total. */
export interface Block {
  readonly rt: RtFigures;
  readonly invoices: InvoiceFigures;
  readonly combinedCents: number;
}

/** A day of a place. */
export interface DayRow extends Block {
  /** `YYYY-MM-DD`. */
  readonly date: string;
}

/** A place of the report: its days, its totals and the numbers its invoices used. */
export interface PlaceReport {
  /** `null` for the invoices that have no place. */
  readonly placeId: string | null;
  readonly name: string | null;
  readonly timeZone: string;
  /** The days that have something, in order. */
  readonly days: DayRow[];
  readonly totals: Block;
  readonly numbering: NumberRange[];
}

/** Why a closure is listed. */
export type AnomalyKind = 'duplicate' | 'unreliable' | ClosureCorrection | 'noReceipts';

/** A closure the page must warn about. */
export interface Anomaly {
  readonly kind: AnomalyKind;
  readonly closureId: string;
  readonly placeId: string;
  /** The day of the closure, `YYYY-MM-DD`. */
  readonly day: string;
  readonly date: string;
  /** What the closure stored as its amount, in cents, `null` when it is not a number. */
  readonly storedAmountCents: number | null;
  /** What the closure counts for in the totals, in cents (0 when it is left out). */
  readonly countedCents: number;
  /** Whether the closure is left out of the totals. */
  readonly excluded: boolean;
  /** For a duplicate, the closure it repeats. */
  readonly duplicateOf: string | null;
}

/** The report of a month. */
export interface Report {
  readonly month: string;
  readonly places: PlaceReport[];
  readonly totals: Block;
  readonly anomalies: Anomaly[];
  /** How many anomalies there are in all (the list is cut to {@link MAX_ANOMALIES}). */
  readonly anomalyCount: number;
}

/** What the calculation reads. */
export interface ReportInput {
  readonly month: string;
  readonly places: ReadonlyMap<string, PlaceInfo>;
  readonly closures: readonly ParsedClosure[];
  /** The groups of receipts and refunds of the printers (see `receipts-invoices.sales.ts`). */
  readonly zStore: ZStore;
  /** The receipts of the period that invoices gather, from the lines of the invoices. */
  readonly gathered: readonly ReceiptReference[];
  readonly documents: readonly ParsedDocument[];
}

/** The figures of one closure that counts, with the gross of its receipts by rate to subtract from. */
function closureFigures(closure: ClassifiedClosure, z: ZData | undefined): { readonly rt: RtFigures; readonly anomaly: AnomalyKind | null } {
  if (closure.state === 'amountOnly' && z !== undefined) {
    const sold: VatMap = new Map();
    const canceled: VatMap = new Map();
    const refunded: VatMap = new Map();
    for (const [target, source] of [[sold, z.sold], [canceled, z.canceled], [refunded, z.refunded]] as const) {
      for (const line of source.values()) {
        addGross(target, line.rate, line.nature, line.taxableCents + line.taxCents);
      }
    }
    const canceledCents = z.voidCents;
    const refundedCents = z.refundCents;
    const vat = netVat(sold, canceled, refunded);
    const netCents = closure.grossCents - canceledCents - refundedCents;
    return {
      rt: {
        grossCents: closure.grossCents,
        canceledCents,
        refundedCents,
        netCents,
        receipts: z.receipts,
        canceledReceipts: z.voidCount,
        vat,
        unallocatedCents: netCents - vat.reduce((sum, line) => sum + line.taxableCents + line.taxCents, 0),
        invoicedReceiptsCents: 0,
        rebuilt: true,
        closures: 1,
      },
      anomaly: null,
    };
  }
  const vat = closure.state === 'full' ? netLines(closure) : [];
  const netCents = closure.grossCents - closure.canceledCents - closure.refundedCents;
  return {
    rt: {
      grossCents: closure.grossCents,
      canceledCents: closure.canceledCents,
      refundedCents: closure.refundedCents,
      netCents,
      receipts: closure.receipts,
      canceledReceipts: closure.canceledReceipts,
      vat,
      unallocatedCents: netCents - vat.reduce((sum, line) => sum + line.taxableCents + line.taxCents, 0),
      invoicedReceiptsCents: 0,
      rebuilt: false,
      closures: closure.state === 'empty' ? 0 : 1,
    },
    anomaly: closure.state === 'amountOnly' ? 'noReceipts' : closure.correction,
  };
}

/** No closure: the figures of a day that has only receipts gathered by invoices. */
const EMPTY_RT: RtFigures = { grossCents: 0, canceledCents: 0, refundedCents: 0, netCents: 0, receipts: 0, canceledReceipts: 0, vat: [], unallocatedCents: 0, invoicedReceiptsCents: 0, rebuilt: false, closures: 0 };

/** Adds up the figures of closures. */
function sumRt(list: readonly RtFigures[]): RtFigures {
  const sum = (pick: (rt: RtFigures) => number): number => list.reduce((total, rt) => total + pick(rt), 0);
  return {
    grossCents: sum((rt) => rt.grossCents),
    canceledCents: sum((rt) => rt.canceledCents),
    refundedCents: sum((rt) => rt.refundedCents),
    netCents: sum((rt) => rt.netCents),
    receipts: sum((rt) => rt.receipts),
    canceledReceipts: sum((rt) => rt.canceledReceipts),
    vat: sumVat(list.map((rt) => rt.vat)),
    unallocatedCents: sum((rt) => rt.unallocatedCents),
    invoicedReceiptsCents: sum((rt) => rt.invoicedReceiptsCents),
    rebuilt: list.some((rt) => rt.rebuilt),
    closures: sum((rt) => rt.closures),
  };
}

/** Adds up documents into the invoice figures. */
function sumInvoices(list: readonly ParsedDocument[]): InvoiceFigures {
  const byType = Object.fromEntries(INVOICE_KEYS.map((key) => [key, emptyBucket()])) as Record<InvoiceKey, InvoiceBucket>;
  const creditNotes = emptyBucket();
  let totalCents = 0;
  for (const document of list) {
    if (document.credit) {
      addToBucket(creditNotes, document);
    } else {
      addToBucket(byType[document.key], document);
      totalCents += document.totalCents;
    }
  }
  return { byType, totalCents, creditNotes };
}

/** The two blocks of a set of closures and documents, with the combined total. */
function blockOf(rts: readonly RtFigures[], documents: readonly ParsedDocument[]): Block {
  const rt = sumRt(rts);
  const invoices = sumInvoices(documents);
  return { rt, invoices, combinedCents: rt.netCents + invoices.totalCents - invoices.creditNotes.totalCents - rt.invoicedReceiptsCents };
}

/**
 * Calculates the report of a month.
 *
 * Closures are read, classified (see {@link classifyClosure}), the duplicates marked, and each is given the groups of receipts of its report (`assignZ`); the ones that count (not left out) are summed by place and by day in the zone of the place. The anomalies list every closure left out and every
 * closure that was corrected or has no breakdown.
 *
 * @param input Closures, groups of receipts, documents and places.
 */
export function computeReport(input: ReportInput): Report {
  const zoneOf = (placeId: string | null): string => (placeId === null ? DEFAULT_TIME_ZONE : timeZoneOf(input.places.get(placeId)?.timeZone));
  const classified = markDuplicates(input.closures.map(classifyClosure));
  const assigned = assignZ(closureLocator(classified), input.zStore);
  const wanted = new Set(daysOfMonth(input.month));
  const rtByPlaceDay = new Map<string | null, Map<string, RtFigures[]>>();
  const documentsByPlaceDay = new Map<string | null, Map<string, ParsedDocument[]>>();
  const anomalies: Anomaly[] = [];
  const push = <K, V>(map: Map<K, Map<string, V[]>>, place: K, day: string, value: V): void => {
    const days = map.get(place) ?? new Map<string, V[]>();
    map.set(place, days);
    days.set(day, [...(days.get(day) ?? []), value]);
  };
  for (const closure of classified) {
    const day = dayOf(closure.date, zoneOf(closure.placeId));
    if (!wanted.has(day)) {
      continue;
    }
    let kind: AnomalyKind | null = closure.excluded;
    if (closure.excluded === null) {
      const figures = closureFigures(closure, assigned.get(closure.id));
      push(rtByPlaceDay, closure.placeId, day, figures.rt);
      kind = figures.anomaly;
    }
    if (kind !== null) {
      anomalies.push({ kind, closureId: closure.id, placeId: closure.placeId, day, date: closure.date.toISOString(), storedAmountCents: closure.amountCents, countedCents: closure.excluded === null ? closure.grossCents : 0, excluded: closure.excluded !== null, duplicateOf: closure.duplicateOf });
    }
  }
  for (const document of input.documents) {
    const day = dayOf(document.date, zoneOf(document.placeId));
    if (wanted.has(day)) {
      push(documentsByPlaceDay, document.placeId, day, document);
    }
  }
  // The receipts an invoice gathers are counted on the day of the receipt, in the zone of the place of the invoice: they are taken from the receipts of that day in the combined total.
  for (const reference of input.gathered) {
    if (wanted.has(reference.day)) {
      push(rtByPlaceDay, reference.placeId, reference.day, { ...EMPTY_RT, invoicedReceiptsCents: reference.cents });
    }
  }
  const placeIds = new Set<string | null>([...rtByPlaceDay.keys(), ...documentsByPlaceDay.keys()]);
  const places: PlaceReport[] = [...placeIds].map((placeId) => {
    const rtDays = rtByPlaceDay.get(placeId) ?? new Map<string, RtFigures[]>();
    const documentDays = documentsByPlaceDay.get(placeId) ?? new Map<string, ParsedDocument[]>();
    const days: DayRow[] = [...new Set([...rtDays.keys(), ...documentDays.keys()])].sort().map((date) => ({ date, ...blockOf(rtDays.get(date) ?? [], documentDays.get(date) ?? []) }));
    const documents = [...documentDays.values()].flat();
    const info = placeId === null ? undefined : input.places.get(placeId);
    return { placeId, name: info?.name ?? null, timeZone: zoneOf(placeId), days, totals: blockOf([...rtDays.values()].flat(), documents), numbering: numberRanges(documents) };
  });
  places.sort((a, b) => (a.placeId === null ? 1 : 0) - (b.placeId === null ? 1 : 0) || (a.name ?? '￿').localeCompare(b.name ?? '￿') || String(a.placeId).localeCompare(String(b.placeId)));
  anomalies.sort((a, b) => a.date.localeCompare(b.date) || a.closureId.localeCompare(b.closureId));
  return {
    month: input.month,
    places,
    totals: blockOf(
      [...rtByPlaceDay.values()].flatMap((days) => [...days.values()].flat()),
      [...documentsByPlaceDay.values()].flatMap((days) => [...days.values()].flat()),
    ),
    anomalies: anomalies.slice(0, MAX_ANOMALIES),
    anomalyCount: anomalies.length,
  };
}
