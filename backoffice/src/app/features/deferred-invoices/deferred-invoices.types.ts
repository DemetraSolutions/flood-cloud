/** The kinds of source the tool gathers, in the order of the tabs (the legacy order: receipts, delivery notes, charges). */
export const DEFERRED_SOURCES = ['receipts', 'deliveries', 'charges'] as const;

/** A kind of source of a deferred invoice (`source` of the backend). */
export type DeferredSource = (typeof DEFERRED_SOURCES)[number];

/** Most groups one request creates an invoice for. */
export const MAX_BATCH_GROUPS = 20;

/** Most sources one invoice gathers (the backend returns the oldest ones of a larger group). */
export const MAX_GROUP_SOURCES = 100;

/** Groups a page of candidates has when the URL does not say, and the sizes offered. */
export const DEFERRED_DEFAULT_LIMIT = 20;
export const DEFERRED_PAGE_SIZES = [10, 20, 50] as const;

/** The customer of a group, as the copy in the sources says it. */
export interface CandidateCustomer {
  readonly id: string;
  /** `null` when the copy has neither a company name nor a name in clear. */
  readonly name: string | null;
  readonly type: 'company' | 'private' | null;
}

/** A group of sources one invoice can gather (one company, one customer). */
export interface CandidateGroup {
  readonly company: { readonly id: string; readonly name: string | null };
  readonly customer: CandidateCustomer;
  readonly count: number;
  readonly total: number;
  /** What the sales left unpaid; `null` for the delivery notes. */
  readonly unpaid: number | null;
  readonly placeIds: readonly string[];
  readonly firstDate: string;
  readonly lastDate: string;
  /** The oldest sources, at most {@link MAX_GROUP_SOURCES}. */
  readonly ids: readonly string[];
  readonly truncated: boolean;
}

/** The sources of a company with no customer. */
export interface CandidateOrphans {
  readonly company: { readonly id: string; readonly name: string | null };
  readonly count: number;
  readonly total: number;
  readonly unpaid: number | null;
  readonly ids: readonly string[];
  readonly truncated: boolean;
  /** Whether a customer can be chosen for them (`false` for the delivery notes). */
  readonly assignable: boolean;
}

/** A page of candidates (`data` of the response). */
export interface CandidatesResult {
  readonly source: DeferredSource;
  readonly from: string;
  readonly to: string;
  readonly groups: readonly CandidateGroup[];
  readonly withoutCustomer: readonly CandidateOrphans[];
  readonly page: { readonly limit: number; readonly next: string | null };
}

/** One invoice of the request. */
export interface DeferredGroupBody {
  readonly companyId: string;
  readonly contactId: string;
  readonly ids: readonly string[];
  readonly placeId?: string;
  readonly prefixSuffix?: string;
  readonly date?: string;
}

/** The body of the creation. */
export interface DeferredInvoicesBody {
  readonly source: DeferredSource;
  readonly groups: readonly DeferredGroupBody[];
}

/** What a created invoice says of itself. */
export interface InvoiceOutcome {
  readonly id: string;
  readonly number: number | null;
  readonly displayNumber: string | null;
  readonly documentType: string | null;
  readonly date: string | null;
  readonly total: number;
}

/** What went wrong with a group. */
export interface GroupFailure {
  readonly code: string;
  readonly status: number;
  readonly details: readonly { readonly field: string; readonly issue: string }[];
}

/** The outcome of one group of the request. */
export interface GroupOutcome {
  readonly index: number;
  readonly companyId: string;
  readonly contactId: string;
  readonly status: 'created' | 'existing' | 'failed';
  readonly invoice: InvoiceOutcome | null;
  readonly error: GroupFailure | null;
}

/** The outcome of a request (`data` of the response, always `200`). */
export interface BatchResult {
  readonly source: DeferredSource;
  readonly results: readonly GroupOutcome[];
  readonly summary: { readonly requested: number; readonly created: number; readonly existing: number; readonly failed: number };
}

/**
 * The key of a group: the pair of company and customer is what an invoice is made for.
 *
 * @param group The group.
 */
export function groupKey(group: CandidateGroup): string {
  return `${group.company.id}:${group.customer.id}`;
}
