import type { Document } from 'mongodb';
import { dateOf } from '../groups/catalogs/kit.ts';
import type { OperatorView } from '../pos-records/pos-records.mapper.ts';
import { operatorOf } from '../pos-records/pos-records.mapper.ts';
import { amountOf, idOf, listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import type { TicketsBucket, TicketsTotals } from './tickets.repository.ts';

/** Most voucher entries of a sale that are shown (the till writes a handful; more is cut, the totals of the sale still count what it read). */
const MAX_ENTRIES = 50;

/** Whole cents as an amount of currency, with no negative zero. */
const unitsOf = (cents: number): number => cents / 100 + 0;

/** The vouchers of one denomination of one supplier. */
export interface TicketCutView {
  /** The face value of one voucher. */
  readonly denomination: number;
  readonly quantity: number;
  /** What the vouchers are worth: `denomination * quantity`, computed in whole cents. */
  readonly faceValue: number;
  /** In how many sales vouchers of this denomination were taken. */
  readonly salesCount: number;
}

/** The vouchers of one supplier (the issuer of the meal vouchers). */
export interface TicketSupplierView {
  /** The id of the issuer as the till wrote it in the sale; `null` for the entries that carry only a name. */
  readonly supplierId: string | null;
  readonly name: string | null;
  readonly quantity: number;
  readonly faceValue: number;
  readonly cuts: readonly TicketCutView[];
}

/** The report of the meal vouchers of a period. */
export interface TicketsSummary {
  readonly suppliers: readonly TicketSupplierView[];
  readonly total: {
    /** How many sales were paid, in part at least, with vouchers. */
    readonly salesCount: number;
    /** The sum of what the sales say the vouchers paid (`ticketsAmount`): a voucher worth more than what was due is paid in full, so this can be less than the face value. */
    readonly paid: number;
    /** How many vouchers, and what they are worth, in the breakdown by supplier. */
    readonly quantity: number;
    readonly faceValue: number;
  };
  /** The sales that were paid with vouchers but have no list of them (so they are not in the breakdown), and what they paid. */
  readonly undetailed: { readonly salesCount: number; readonly paid: number };
  /** `true` when the breakdown hit its cap of groups: `suppliers` and the quantities and face value of `total` are then partial. */
  readonly truncated: boolean;
}

/**
 * Builds the report from the groups the database computed: the suppliers by name, each with its denominations from the smallest, every sum made in whole cents.
 *
 * @param buckets The breakdown by supplier and denomination.
 * @param totals What the sales add up to.
 * @param truncated Whether the breakdown was cut by its cap of groups.
 */
export function ticketsSummary(buckets: readonly TicketsBucket[], totals: TicketsTotals, truncated: boolean): TicketsSummary {
  const suppliers = new Map<string, { supplierId: string | null; name: string | null; cuts: TicketsBucket[] }>();
  for (const bucket of buckets) {
    const known = suppliers.get(bucket.key);
    if (known === undefined) {
      suppliers.set(bucket.key, { supplierId: bucket.supplierId, name: bucket.name, cuts: [bucket] });
    } else {
      known.cuts.push(bucket);
    }
  }
  const faceCents = (bucket: TicketsBucket): number => Math.round(bucket.cents * bucket.quantity);
  const views = [...suppliers.values()]
    .map((supplier): TicketSupplierView => {
      const cuts = [...supplier.cuts].sort((a, b) => a.cents - b.cents);
      return {
        supplierId: supplier.supplierId,
        name: supplier.name,
        quantity: cuts.reduce((sum, cut) => sum + cut.quantity, 0),
        faceValue: unitsOf(cuts.reduce((sum, cut) => sum + faceCents(cut), 0)),
        cuts: cuts.map((cut): TicketCutView => ({ denomination: unitsOf(cut.cents), quantity: cut.quantity, faceValue: unitsOf(faceCents(cut)), salesCount: cut.sales })),
      };
    })
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || (a.supplierId ?? '').localeCompare(b.supplierId ?? ''));
  return {
    suppliers: views,
    total: { salesCount: totals.sales, paid: unitsOf(totals.paidCents), quantity: views.reduce((sum, supplier) => sum + supplier.quantity, 0), faceValue: unitsOf(buckets.reduce((sum, bucket) => sum + faceCents(bucket), 0)) },
    undetailed: { salesCount: totals.undetailedSales, paid: unitsOf(totals.undetailedCents) },
    truncated,
  };
}

/** One entry of the vouchers of a sale. */
export interface TicketEntryView {
  readonly supplierId: string | null;
  readonly name: string | null;
  readonly denomination: number;
  readonly quantity: number;
}

/** A sale paid with meal vouchers, as the page lists it. */
export interface TicketSaleRow {
  readonly id: string;
  readonly date: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly operator: OperatorView | null;
  /** What the customer paid in the end (`finalTotalCheckout`). */
  readonly total: number;
  /** What the vouchers paid (`ticketsAmount`). */
  readonly paid: number;
  /** How many vouchers and what they are worth: of the supplier asked for when the page is filtered by one, of all of them otherwise. */
  readonly quantity: number;
  readonly faceValue: number;
  readonly fiscalState: 'refunded' | null;
  /** Whether the sale lists its vouchers (the entries below) or only says what they paid. */
  readonly detailed: boolean;
  readonly tickets: readonly TicketEntryView[];
}

/**
 * The row of a sale paid with vouchers.
 *
 * @param document The stored sale, read with the projection of the page.
 * @param operators The names of the users of the group.
 * @param supplierId The supplier the page is filtered by, if any: only its entries are listed and counted.
 */
export function ticketSaleRow(document: Document, operators: ReadonlyMap<string, string>, supplierId: string | undefined): TicketSaleRow {
  const listed = listOf(document['tickets']);
  const entries = listed.flatMap((entry): TicketEntryView[] => {
    const ticket = objectOf(entry);
    const id = textOf(ticket?.['id'], 64);
    const quantity = numberOf(ticket?.['quantity']) ?? 0;
    const cents = Math.round((numberOf(ticket?.['amount']) ?? 0) * 100);
    return (supplierId !== undefined && id !== supplierId) || quantity <= 0 || cents <= 0 ? [] : [{ supplierId: id, name: textOf(ticket?.['name']), denomination: unitsOf(cents), quantity }];
  });
  return {
    id: idOf(document['_id'])!,
    date: dateOf(document['date']),
    companyId: idOf(document['companyId']),
    placeId: idOf(document['placeId']),
    operator: operatorOf(document['userId'], operators),
    total: Math.round(amountOf(document['finalTotalCheckout']) * 100) / 100 + 0,
    paid: Math.round(amountOf(document['ticketsAmount']) * 100) / 100 + 0,
    quantity: entries.reduce((sum, entry) => sum + entry.quantity, 0),
    faceValue: unitsOf(entries.reduce((sum, entry) => sum + Math.round(entry.denomination * 100 * entry.quantity), 0)),
    fiscalState: document['fiscalState'] === 'refunded' ? 'refunded' : null,
    detailed: listed.length > 0,
    tickets: entries.slice(0, MAX_ENTRIES),
  };
}
