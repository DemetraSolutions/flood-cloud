/**
 * Types of the CRM contract (`POST /v1/groups/{groupId}/crm/…`, `doc/API.md` "CRM"): the answers
 * of the directory of the customers, of the card of one customer, of the overview and of the
 * upcoming birthdays. Money is a number of two decimals, shares are ratios (1 is 100%), days are
 * `YYYY-MM-DD` and months `YYYY-MM`.
 */

/** The eleven segments of the standard RFM map, as the server names them. */
export const RFM_SEGMENTS = [
  'champions',
  'loyal',
  'potentialLoyalist',
  'newCustomers',
  'promising',
  'needAttention',
  'aboutToSleep',
  'atRisk',
  'cantLoseThem',
  'hibernating',
  'lost',
] as const;

/** A segment of the RFM map. */
export type RfmSegment = (typeof RFM_SEGMENTS)[number];

/** Where a customer stands in the period: new, returning or dormant. */
export const CRM_STATUSES = ['new', 'returning', 'dormant'] as const;

/** A status of a customer. */
export type CrmStatus = (typeof CRM_STATUSES)[number];

/** The fields the directory can be sorted by. */
export const CRM_SORT_FIELDS = [
  'name',
  'lastSale',
  'visits',
  'revenue',
  'daysSinceLastVisit',
] as const;

/** A sort field of the directory. */
export type CrmSortField = (typeof CRM_SORT_FIELDS)[number];

/** What the answer declares about the data it was computed on. */
export interface CrmMeta {
  readonly timezone: string;
  readonly places: readonly { readonly id: string; readonly name: string | null }[];
  /** The days of the period. */
  readonly period: { readonly from: string; readonly to: string };
  /** The profiling window of the group, ending with the period. */
  readonly window: { readonly from: string; readonly to: string; readonly months: number };
  /** `window`: only the sales of the window were read; `history`: the whole history of the customers' sales. */
  readonly horizon: 'window' | 'history';
  /** First day of the history that was read (history only). */
  readonly historyFrom?: string;
  /** First day with a sale of a customer, `null` when there is none. */
  readonly dataSince: string | null;
}

/** The margin of a customer over the window, with how much of its revenue has a known cost. */
export interface CrmMargin {
  readonly amount: number;
  readonly coverage: number | null;
}

/** What is known of the contact of a customer (only for who holds the contacts permission). */
export interface CrmContactFacts {
  readonly hasEmail: boolean;
  readonly hasPhone: boolean;
  readonly points: number;
  readonly cards: number;
}

/** One customer of the directory. */
export interface CrmCustomerRow {
  readonly id: string;
  readonly name: string | null;
  readonly status: CrmStatus;
  readonly segment: RfmSegment;
  readonly visits: number;
  readonly visitsInPeriod: number;
  readonly sales: number;
  readonly revenue: number;
  readonly revenueInPeriod: number;
  readonly averageTicket: number;
  readonly averagePerVisit: number;
  readonly firstVisit: string;
  readonly lastVisit: string;
  readonly daysSinceLastVisit: number;
  readonly margin?: CrmMargin;
  readonly contact?: CrmContactFacts;
  /** The tags of the customer (ids and where they come from; names and colors come from the tag list). */
  readonly tags?: readonly CrmTagRef[];
}

/** Where a tag of a customer comes from: set by hand, earned for good, or worked out at this read. */
export type CrmTagOrigin = 'manual' | 'earned' | 'dynamic';

/** A tag of a customer. */
export interface CrmTagRef {
  readonly id: string;
  readonly origin: CrmTagOrigin;
}

/** Why a tag or a segment could not be evaluated: what it names is gone or no longer fits. */
export type CrmStaleReason = 'place' | 'product' | 'tag' | 'window';

/** A definition an answer could not evaluate. */
export interface CrmStale {
  readonly kind: 'tag' | 'segment';
  readonly id: string | null;
  readonly reason: CrmStaleReason;
}

/** How the segments were scored. */
export interface CrmRfmInfo {
  readonly method: 'quintiles' | 'terciles';
  readonly customers: number;
  readonly discriminating: {
    readonly recency: boolean;
    readonly frequency: boolean;
    readonly monetary: boolean;
  };
}

/** The answer of the directory. */
export interface CrmCustomersAnswer {
  readonly meta: CrmMeta;
  readonly items: readonly CrmCustomerRow[];
  readonly page: {
    readonly limit: number;
    readonly hasMore: boolean;
    readonly nextCursor: string | null;
  };
  readonly totals: {
    readonly customers: number;
    readonly visits: number;
    readonly sales: number;
    readonly revenue: number;
  };
  readonly rfm: CrmRfmInfo;
  /** Definitions the answer could not evaluate (a place, product, tag or window that is gone). */
  readonly stale?: readonly CrmStale[];
  /** `true` when some earned tags were not stored yet: a later read picks them up. */
  readonly earnedTruncated?: boolean;
}

/** A habit of a customer: the most frequent value, the visits it covers and their share. */
export interface CrmHabit<T extends string | number> {
  readonly value: T;
  readonly visits: number;
  readonly share: number;
}

/** A product the customer bought often. */
export interface CrmFavoriteProduct {
  readonly id: string | null;
  readonly code: string | null;
  readonly name: string | null;
  readonly quantity: number;
}

/** The card of one customer. */
export interface CrmCustomerCard extends Omit<CrmCustomerRow, 'segment' | 'contact'> {
  readonly habits: {
    readonly weekday: CrmHabit<number> | null;
    readonly timeSlot: CrmHabit<string> | null;
    readonly orderChannel: CrmHabit<string> | null;
    readonly paymentChannel: CrmHabit<string> | null;
  };
  readonly favoriteProducts: readonly CrmFavoriteProduct[];
  readonly visitsByMonth: readonly {
    readonly month: string;
    readonly visits: number;
    readonly revenue: number;
  }[];
  readonly tags?: readonly CrmTagRef[];
  readonly contact?: CrmContactFacts & {
    readonly birthday: { readonly month: number; readonly day: number } | null;
  };
}

/** The answer of the card. */
export interface CrmCardAnswer {
  readonly meta: CrmMeta;
  readonly customer: CrmCustomerCard;
  readonly stale?: readonly CrmStale[];
  readonly earnedTruncated?: boolean;
}

/** Frequency of the visits of the period: customers and revenue of a bucket. */
export interface CrmFrequencyBucket {
  readonly bucket: '1' | '2-3' | '4-9' | '10+';
  readonly customers: number;
  readonly revenue: number;
  readonly share: number | null;
}

/** The customers that make a part of the revenue. */
export interface CrmTop {
  readonly customers: number;
  readonly revenue: number;
  readonly share: number | null;
}

/** The return of a cohort after some months. */
export interface CrmCohortReturn {
  readonly months: number;
  readonly customers: number;
  /** Share of the cohort that came back, `null` for a cohort too small (under 20 customers). */
  readonly rate: number | null;
  /** `false` when the cohort is too recent for the months to have gone by. */
  readonly complete: boolean;
}

/** The customers whose first purchase is in a month. */
export interface CrmCohort {
  readonly month: string;
  readonly customers: number;
  readonly returns: readonly CrmCohortReturn[];
}

/** A month of the share of sales with an identified customer. */
export interface CrmIdentificationMonth {
  readonly month: string;
  readonly sales: number;
  readonly revenue: number;
  readonly identifiedSales: number;
  readonly identifiedRevenue: number;
  readonly copiesWithoutId: number;
  readonly salesShare: number | null;
  readonly revenueShare: number | null;
}

/** A segment of the overview. */
export interface CrmSegmentRow {
  readonly segment: RfmSegment;
  readonly customers: number;
  readonly revenue: number;
  readonly share: number | null;
}

/** The loyalty cards of the group (or of the perimeter). */
export interface CrmLoyalty {
  /** `group`: balances of the whole group; `perimeter`: only the movements of the sales of the caller's stores. */
  readonly scope: 'group' | 'perimeter';
  readonly months: readonly {
    readonly month: string;
    readonly pointsEarned: number;
    readonly pointsUsed: number;
    readonly creditLoaded: number;
    readonly creditUsed: number;
  }[];
  readonly totals: {
    readonly pointsEarned: number;
    readonly pointsUsed: number;
    readonly creditLoaded: number;
    readonly creditUsed: number;
  };
  readonly activeCards: number;
  readonly prepaidInCirculation: number | null;
  readonly pointsHeld: number | null;
  readonly cardHolders: number | null;
}

/** The answer of the overview. */
export interface CrmOverviewAnswer {
  readonly meta: CrmMeta;
  readonly customers: {
    readonly active: number;
    readonly new: { readonly customers: number; readonly revenue: number };
    readonly returning: { readonly customers: number; readonly revenue: number };
    readonly dormant: { readonly customers: number; readonly asOf: string };
  };
  readonly frequency: readonly CrmFrequencyBucket[];
  readonly concentration: {
    readonly customers: number;
    readonly revenue: number;
    readonly top10: CrmTop;
    readonly top10Percent: CrmTop;
  };
  readonly cohorts: readonly CrmCohort[];
  readonly rfm: CrmRfmInfo & { readonly segments: readonly CrmSegmentRow[] };
  readonly identification: {
    readonly months: readonly CrmIdentificationMonth[];
    readonly totals: Omit<CrmIdentificationMonth, 'month'>;
  };
  readonly loyalty: CrmLoyalty | null;
  readonly birthdays: { readonly days: number; readonly count: number } | null;
}

/** A customer with a birthday soon. */
export interface CrmBirthday {
  readonly id: string;
  readonly name: string | null;
  readonly month: number;
  readonly day: number;
  readonly inDays: number;
}

/** The answer of the birthdays. */
export interface CrmBirthdaysAnswer {
  readonly today: string;
  readonly days: number;
  readonly items: readonly CrmBirthday[];
}
