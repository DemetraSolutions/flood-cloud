/** Shapes and rules of the read-only pages of the closures, shifts, work shifts and meal vouchers (`doc/API.md`, step DOC10). */

/** The three lists that share one page: the closures, the cash shifts and the work shifts. */
export type PosKind = 'closures' | 'shifts' | 'workshifts';

/** The cash desk (the device of the store) a record was made on. */
export interface CashDesk {
  readonly id: string | null;
  readonly name: string | null;
  readonly serialNumber: string | null;
  readonly driver: string | null;
}

/** The user who made a record, with his name when he is still in the group. */
export interface RecordOperator {
  readonly id: string;
  readonly name: string | null;
}

/** A closure (the fiscal day of a cash desk) as listed; amounts in the currency of the group. */
export interface ClosureRow {
  readonly id: string;
  readonly date: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly cashDesk: CashDesk | null;
  readonly operator: RecordOperator | null;
  /** The amount of the day as the fiscal printer reported it. */
  readonly amount: number;
  readonly receiptsNumber: number;
  readonly receiptsTotal: number;
  readonly refundedReceiptsTotal: number;
  readonly canceledReceiptsNumber: number;
  readonly canceledReceiptsTotal: number;
}

/** The tax details of a closure for one rate. */
export interface TaxDetail {
  readonly rate: number | null;
  readonly nature: string | null;
  readonly taxable: number;
  readonly tax: number;
}

/** A closure with its tax details. */
export interface ClosureDetail extends ClosureRow {
  readonly taxDetails: readonly TaxDetail[];
  readonly refundedTaxDetails: readonly TaxDetail[];
  readonly canceledTaxDetails: readonly TaxDetail[];
  /** What the tax details of the sales add up to. */
  readonly totals: { readonly taxable: number; readonly tax: number };
}

/** A cash shift as listed. */
export interface ShiftRow {
  readonly id: string;
  readonly start: string | null;
  /** `null` while the shift is open. */
  readonly end: string | null;
  readonly closed: boolean;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly cashDesk: CashDesk | null;
  readonly operator: RecordOperator | null;
  readonly startCashFound: number;
  readonly cashFound: number;
  readonly endCashFound: number;
  readonly entries: number;
  readonly exits: number;
}

/** A movement of the cash drawer. */
export interface ShiftMovement {
  readonly date: string | null;
  readonly description: string | null;
  readonly type: 'entry' | 'exit' | 'other' | null;
  readonly value: number;
  readonly printed: boolean;
}

/** The count of one denomination of the cash drawer. */
export interface CashCount {
  readonly denomination: number;
  readonly count: number;
  readonly amount: number;
}

/** A cash shift with its movements and the cash counted. */
export interface ShiftDetail extends ShiftRow {
  readonly others: number;
  readonly movements: readonly ShiftMovement[];
  readonly movementsCount: number;
  readonly cashCounts: readonly CashCount[];
  readonly cashCounted: number;
}

/** A work shift as listed. */
export interface WorkshiftRow {
  readonly id: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly open: boolean;
  readonly name: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  /** `null` while the shift is open. */
  readonly durationMinutes: number | null;
}

/** What a list of the three kinds can hold. */
export type PosRow = ClosureRow | ShiftRow | WorkshiftRow;

/** The vouchers of one denomination of one supplier. */
export interface TicketCut {
  readonly denomination: number;
  readonly quantity: number;
  readonly faceValue: number;
  readonly salesCount: number;
}

/** The vouchers of one supplier. */
export interface TicketSupplier {
  readonly supplierId: string | null;
  readonly name: string | null;
  readonly quantity: number;
  readonly faceValue: number;
  readonly cuts: readonly TicketCut[];
}

/** The meal vouchers of a period. */
export interface TicketsSummary {
  readonly suppliers: readonly TicketSupplier[];
  readonly total: {
    readonly salesCount: number;
    readonly paid: number;
    readonly quantity: number;
    readonly faceValue: number;
  };
  /** The sales paid with vouchers that carry no list of them. */
  readonly undetailed: { readonly salesCount: number; readonly paid: number };
}

/** One entry of the vouchers of a sale. */
export interface TicketEntry {
  readonly supplierId: string | null;
  readonly name: string | null;
  readonly denomination: number;
  readonly quantity: number;
}

/** A sale paid with meal vouchers. */
export interface TicketSaleRow {
  readonly id: string;
  readonly date: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly operator: RecordOperator | null;
  readonly total: number;
  readonly paid: number;
  readonly quantity: number;
  readonly faceValue: number;
  /** Refunded sales are counted all the same (decision of 2026-12-04). */
  readonly fiscalState: 'refunded' | null;
  readonly detailed: boolean;
  readonly tickets: readonly TicketEntry[];
}

/** How a kind of list is shown and read. */
export interface PosKindRules {
  /** Route segment under `documents/` (also the key of the kind). */
  readonly slug: PosKind;
  readonly menuId: string;
  readonly titleKey: string;
  readonly hintKey: string;
  /** Whether a row opens a detail page. */
  readonly detail: boolean;
  /** The filters of the list besides the period, the company and the store. */
  readonly extraFilters: readonly ('userId' | 'closed' | 'open')[];
}

/** The rules of each kind of list. */
export const POS_KINDS: Readonly<Record<PosKind, PosKindRules>> = {
  closures: { slug: 'closures', menuId: 'documents-closures', titleKey: 'POS.CLOSURES.TITLE', hintKey: 'POS.CLOSURES.HINT', detail: true, extraFilters: ['userId'] },
  shifts: { slug: 'shifts', menuId: 'documents-shifts', titleKey: 'POS.SHIFTS.TITLE', hintKey: 'POS.SHIFTS.HINT', detail: true, extraFilters: ['userId', 'closed'] },
  workshifts: { slug: 'workshifts', menuId: 'documents-workshifts', titleKey: 'POS.WORKSHIFTS.TITLE', hintKey: 'POS.WORKSHIFTS.HINT', detail: false, extraFilters: ['open'] },
};

/**
 * The route of the detail of a closure or a shift.
 *
 * @param groupId The group.
 * @param kind The kind of record.
 * @param id The record.
 */
export function posRoute(groupId: string, kind: 'closures' | 'shifts', id: string): string[] {
  return ['/groups', groupId, 'documents', kind, id];
}
