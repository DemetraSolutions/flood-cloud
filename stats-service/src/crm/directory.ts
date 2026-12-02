import { add, ZERO } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import type { ContactFacts } from './contacts.ts';
import { decodeCursor, encodeCursor, nameKey } from './cursor.ts';
import type { Position, SortField, SortValue } from './cursor.ts';
import { money } from './profile.ts';
import type { Profile, Status } from './profile.ts';
import type { RfmScore, RfmSegment } from './rfm.ts';
import { normalizeName } from './text.ts';

/** Filters of the directory: every one is optional, all that are given must hold. */
export interface DirectoryFilters {
  readonly status?: Status | undefined;
  readonly segment?: RfmSegment | undefined;
  /** Visits in the window. */
  readonly minVisits?: number | undefined;
  readonly maxVisits?: number | undefined;
  /** Revenue of the window. */
  readonly minRevenue?: number | undefined;
  readonly maxRevenue?: number | undefined;
  readonly minDaysSinceLastVisit?: number | undefined;
  readonly maxDaysSinceLastVisit?: number | undefined;
  /** The contact has (or has not) at least one loyalty card: only with contact data. */
  readonly hasCard?: boolean | undefined;
}

/** What the directory is asked for, validated. */
export interface DirectoryQuery {
  /** The normalized search term (a prefix of the normalized name), absent when there is none. */
  readonly search?: string | undefined;
  readonly filters: DirectoryFilters;
  readonly sort: SortField;
  readonly direction: 'asc' | 'desc';
  readonly limit: number;
  /** The cursor as the client sent it (`undefined` for the first page). */
  readonly cursor?: string | undefined;
}

/** One row of the directory. */
export interface DirectoryRow {
  readonly id: string;
  readonly name: string | null;
  readonly status: Status;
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
  /** Margin of the window, only for a caller with `stats:read`. */
  readonly margin?: Profile['margin'];
  /** Facts of the contact, only for a caller with `contacts:read`: whether there is an email and a phone (never the values), the points and the number of cards. */
  readonly contact?: { readonly hasEmail: boolean; readonly hasPhone: boolean; readonly points: number; readonly cards: number };
}

/** A customer ready to be filtered and sorted: the row and the values the filters and the order read. */
export interface Candidate {
  readonly row: DirectoryRow;
  readonly profile: Profile;
  readonly normalizedName: string;
  readonly contact: ContactFacts | null;
}

/** The totals of what the filters kept (before the page is cut). */
export interface DirectoryTotals {
  readonly customers: number;
  readonly visits: number;
  readonly sales: number;
  readonly revenue: number;
}

/**
 * Makes the candidates of a directory: a row for each customer of the window, with its RFM segment and, when allowed, the margin and the facts of the contact.
 *
 * @param profiles The profiles of the eligible customers.
 * @param scores The RFM scores by customer id.
 * @param contacts The contact facts by customer id, or `null` when the caller has no contact data.
 * @returns The candidates.
 */
export function candidatesOf(profiles: readonly Profile[], scores: ReadonlyMap<string, RfmScore>, contacts: ReadonlyMap<string, ContactFacts> | null): Candidate[] {
  return profiles.map((profile) => {
    const contact = contacts === null ? null : (contacts.get(profile.id) as ContactFacts);
    const row: DirectoryRow = {
      id: profile.id,
      name: profile.name,
      status: profile.status,
      segment: (scores.get(profile.id) as RfmScore).segment,
      visits: profile.visits,
      visitsInPeriod: profile.visitsInPeriod,
      sales: profile.sales,
      revenue: profile.revenue,
      revenueInPeriod: profile.revenueInPeriod,
      averageTicket: profile.averageTicket,
      averagePerVisit: profile.averagePerVisit,
      firstVisit: profile.firstVisit,
      lastVisit: profile.lastVisit,
      daysSinceLastVisit: profile.daysSinceLastVisit,
      ...(profile.margin === null ? {} : { margin: profile.margin }),
      ...(contact === null ? {} : { contact: { hasEmail: contact.hasEmail, hasPhone: contact.hasPhone, points: contact.points, cards: contact.cards } }),
    };
    return { row, profile, normalizedName: normalizeName(profile.name ?? ''), contact };
  });
}

/** Whether a candidate passes the search and the filters. */
function passes(candidate: Candidate, search: string | undefined, filters: DirectoryFilters): boolean {
  const { row, contact } = candidate;
  const within = (value: number, min: number | undefined, max: number | undefined): boolean => (min === undefined || value >= min) && (max === undefined || value <= max);
  return (
    (search === undefined || candidate.normalizedName.startsWith(search)) &&
    (filters.status === undefined || row.status === filters.status) &&
    (filters.segment === undefined || row.segment === filters.segment) &&
    within(row.visits, filters.minVisits, filters.maxVisits) &&
    within(row.revenue, filters.minRevenue, filters.maxRevenue) &&
    within(row.daysSinceLastVisit, filters.minDaysSinceLastVisit, filters.maxDaysSinceLastVisit) &&
    (filters.hasCard === undefined || (contact !== null && contact.cards > 0 === filters.hasCard))
  );
}

/** The value a candidate is ordered by. */
function sortValue(candidate: Candidate, field: SortField): SortValue {
  switch (field) {
    case 'name':
      return nameKey(candidate.normalizedName);
    case 'lastSale':
      return candidate.row.lastVisit;
    case 'visits':
      return candidate.row.visits;
    case 'revenue':
      return candidate.row.revenue;
    default:
      return candidate.row.daysSinceLastVisit;
  }
}

/** Compares two values of the same sort field (texts by code point, numbers by value). */
function compareValues(a: SortValue, b: SortValue): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The page of a directory: the rows, whether more follow and the cursor of the next page. */
export interface DirectoryPage {
  readonly items: readonly DirectoryRow[];
  readonly limit: number;
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

/**
 * Filters, sorts and cuts the directory. The order is by the sort field (ascending or descending) and then ALWAYS by id ascending, so it is total; the cursor is the position
 * (value and id) of the last row of the page and is only compared in memory with the rows.
 *
 * @param candidates Every customer of the window.
 * @param query The validated query.
 * @returns The candidates the filters kept (sorted, whole), the totals and the requested page.
 */
export function arrange(candidates: readonly Candidate[], query: DirectoryQuery): { readonly kept: readonly Candidate[]; readonly totals: DirectoryTotals; readonly page: DirectoryPage } {
  const sign = query.direction === 'asc' ? 1 : -1;
  const keyed = candidates
    .filter((candidate) => passes(candidate, query.search, query.filters))
    .map((candidate) => ({ candidate, value: sortValue(candidate, query.sort) }))
    .sort((a, b) => sign * compareValues(a.value, b.value) || compareValues(a.candidate.row.id, b.candidate.row.id));
  const position: Position | null = query.cursor === undefined ? null : (decodeCursor(query.sort, query.cursor) as Position);
  const after = position === null ? 0 : keyed.findIndex((entry) => sign * compareValues(entry.value, position.value) > 0 || (compareValues(entry.value, position.value) === 0 && compareValues(entry.candidate.row.id, position.id) > 0));
  const start = after === -1 ? keyed.length : after;
  const slice = keyed.slice(start, start + query.limit);
  const hasMore = start + query.limit < keyed.length;
  const last = slice.at(-1);
  let revenue: Decimal = ZERO;
  let visits = 0;
  let sales = 0;
  for (const { candidate } of keyed) {
    revenue = add(revenue, candidate.profile.revenueExact);
    visits += candidate.row.visits;
    sales += candidate.row.sales;
  }
  return {
    kept: keyed.map((entry) => entry.candidate),
    totals: { customers: keyed.length, visits, sales, revenue: money(revenue) },
    page: { items: slice.map((entry) => entry.candidate.row), limit: query.limit, hasMore, nextCursor: hasMore && last !== undefined ? encodeCursor({ value: last.value, id: last.candidate.row.id }) : null },
  };
}
