import { Block, DayRow, InvoiceBucket, INVOICE_KEYS, InvoiceKey, PlaceReport, ReceiptsInvoicesReport } from '../app/features/receipts-invoices/receipts-invoices.types';

/** An empty column of invoices. */
export const emptyBucket = (over: Partial<InvoiceBucket> = {}): InvoiceBucket => ({ count: 0, taxableCents: 0, taxCents: 0, totalCents: 0, ...over });

/** A block (a day, the totals of a place) with the figures given. */
export function block(over: { rt?: Partial<Block['rt']>; byType?: Partial<Record<InvoiceKey, Partial<InvoiceBucket>>>; creditNotes?: Partial<InvoiceBucket>; invoicesTotal?: number; combined?: number } = {}): Block {
  return {
    rt: {
      grossCents: 0,
      canceledCents: 0,
      refundedCents: 0,
      netCents: 0,
      receipts: 0,
      canceledReceipts: 0,
      vat: [],
      unallocatedCents: 0,
      invoicedReceiptsCents: 0,
      rebuilt: false,
      closures: 0,
      ...over.rt,
    },
    invoices: {
      byType: Object.fromEntries(INVOICE_KEYS.map((key) => [key, emptyBucket(over.byType?.[key])])) as Record<InvoiceKey, InvoiceBucket>,
      totalCents: over.invoicesTotal ?? 0,
      creditNotes: emptyBucket(over.creditNotes),
    },
    combinedCents: over.combined ?? 0,
  };
}

/** A day of a place. */
export const day = (date: string, over: Parameters<typeof block>[0] = {}): DayRow => ({ date, ...block(over) });

/** The day of the API example: 22% VAT, an annulled closure and an invoice. */
export const sampleDay = (date = '2026-11-10'): DayRow =>
  day(date, {
    rt: {
      grossCents: 12200,
      canceledCents: 1220,
      netCents: 10980,
      receipts: 5,
      canceledReceipts: 1,
      vat: [{ rate: 22, nature: null, taxableCents: 9000, taxCents: 1980 }],
      invoicedReceiptsCents: 2000,
      closures: 1,
    },
    byType: { TD01: { count: 1, taxableCents: 4000, taxCents: 1000, totalCents: 5000 }, 'TD24-receipts': { count: 1, totalCents: 2000 } },
    creditNotes: { count: 1, totalCents: 1000 },
    invoicesTotal: 7000,
    combined: 14980,
  });

/** A place of the report. */
export function place(over: Partial<PlaceReport> = {}): PlaceReport {
  const days = over.days ?? [sampleDay()];
  return { placeId: '665f1c2e9b1d4a0012ab34b3', name: 'Bar Centro', timeZone: 'Europe/Rome', days, totals: days[0] ?? block(), numbering: [], ...over };
}

/** A report with the places given. */
export function report(over: Partial<ReceiptsInvoicesReport> = {}): ReceiptsInvoicesReport {
  const places = over.places ?? [place()];
  return { month: '2026-11', places, totals: places[0]?.totals ?? block(), anomalies: [], anomalyCount: 0, ...over };
}
