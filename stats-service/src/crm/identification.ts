import type { Document } from 'mongodb';
import type { StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { accountingInterval } from '../semantic/accounting-day.ts';
import type { Interval } from '../semantic/accounting-day.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { ZERO, add, fromValue } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { finite } from '../semantic/expressions.ts';
import { NO_LINE_REFERENCE, normalizationStages, sourceStages } from '../semantic/normalize.ts';
import type { RequestedDays } from '../semantic/scope.ts';
import { money, ratio } from './profile.ts';
import { readInSlices, resolveScope } from './scan.ts';
import type { ActiveCalendar } from '../semantic/slices.ts';

/** The share of the sales that carry a customer, in one month of the period. */
export interface IdentificationMonth {
  /** `YYYY-MM` of the accounting day. */
  readonly month: string;
  /** Normal sales of the month (not canceled, not parents of split bills). */
  readonly sales: number;
  readonly revenue: number;
  /** Sales whose customer copy has an id. */
  readonly identifiedSales: number;
  readonly identifiedRevenue: number;
  /** Sales whose customer copy has no id (a customer created at the till): they cannot be tied to a contact. */
  readonly copiesWithoutId: number;
  /** `identifiedSales / sales` (4 decimals), `null` when there are no sales. */
  readonly salesShare: number | null;
  readonly revenueShare: number | null;
}

/** The identification share of a period: by month and in all. */
export interface Identification {
  readonly months: readonly IdentificationMonth[];
  readonly totals: Omit<IdentificationMonth, 'month'>;
}

interface Sums {
  sales: number;
  revenue: Decimal;
  identifiedSales: number;
  identifiedRevenue: Decimal;
  copies: number;
}

const empty = (): Sums => ({ sales: 0, revenue: ZERO, identifiedSales: 0, identifiedRevenue: ZERO, copies: 0 });

/** The numbers of a month or of the whole period. */
function figures(sums: Sums): Omit<IdentificationMonth, 'month'> {
  return {
    sales: sums.sales,
    revenue: money(sums.revenue),
    identifiedSales: sums.identifiedSales,
    identifiedRevenue: money(sums.identifiedRevenue),
    copiesWithoutId: sums.copies,
    salesShare: ratio({ m: BigInt(sums.identifiedSales), e: 0 }, { m: BigInt(sums.sales), e: 0 }, 4),
    revenueShare: ratio(sums.identifiedRevenue, sums.revenue, 4),
  };
}

/** What {@link readIdentification} needs. */
export interface IdentificationInput {
  readonly databases: StatsDatabases;
  readonly context: StatsRequestContext;
  readonly request: RequestedDays & { readonly places?: readonly string[] | undefined };
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly onProgress?: ProgressListener | undefined;
  readonly sliceDays?: number | undefined;
  readonly clock?: (() => number) | undefined;
}

/**
 * The share of the sales with an identified customer, by month of the period: ALL the normal sales of the period read in slices (a normal statistics read, not the history of the customers), grouped
 * by month and by whether the customer copy has an id, has a copy without id or has none. Sums are exact decimals. The sales of customers whose contact is trashed or opted out are still counted: it
 * is a count of sales, not a profile.
 *
 * @param input Databases, context, days and limits.
 * @returns The months in order and the totals.
 */
export async function readIdentification(input: IdentificationInput): Promise<Identification> {
  const { context, signal } = input;
  const { groupDb, calendars } = await resolveScope(input.databases, context, input.request, { maxTimeMs: input.maxTimeMs, signal }, input.now());
  // a range of whole days is never empty, so it always has an interval
  const active = calendars.map((calendar): ActiveCalendar => ({ ...calendar, interval: accountingInterval(calendar.days, calendar.dayStartMinutes, calendar.timezone) as Interval }));
  const months = new Map<string, Sums>();
  const comment = `stats-service ${input.requestId}`;
  await readInSlices({
    active,
    signal,
    sliceDays: input.sliceDays,
    clock: input.clock,
    onProgress: input.onProgress,
    read: async (slice) => {
      const places = slice.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
      const pipeline: Document[] = [
        ...sourceStages((perimeterMatch(slice, false) as { $match: Document }).$match),
        ...normalizationStages(places, NO_LINE_REFERENCE),
        { $match: { _normal: true } },
        {
          $group: {
            _id: { m: { $substrCP: ['$_day', 0, 7] }, k: { $cond: [{ $ne: ['$_cid', null] }, 'id', { $cond: [{ $eq: [{ $type: '$customer' }, 'object'] }, 'copy', 'none'] }] } },
            n: { $sum: 1 },
            rev: { $sum: { $convert: { input: finite('$_revenue'), to: 'decimal', onError: 0, onNull: 0 } } },
          },
        },
      ];
      const rows = await groupDb.collection('sales').aggregate(pipeline, { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal, comment }).toArray();
      return async () => {
        for (const row of rows) {
          const { m, k } = row['_id'] as { m: string; k: 'id' | 'copy' | 'none' };
          const sums = months.get(m) ?? empty();
          months.set(m, sums);
          sums.sales += row['n'] as number;
          sums.revenue = add(sums.revenue, fromValue(row['rev']));
          if (k === 'id') {
            sums.identifiedSales += row['n'] as number;
            sums.identifiedRevenue = add(sums.identifiedRevenue, fromValue(row['rev']));
          } else if (k === 'copy') {
            sums.copies += row['n'] as number;
          }
        }
      };
    },
  });
  const total = empty();
  for (const sums of months.values()) {
    total.sales += sums.sales;
    total.revenue = add(total.revenue, sums.revenue);
    total.identifiedSales += sums.identifiedSales;
    total.identifiedRevenue = add(total.identifiedRevenue, sums.identifiedRevenue);
    total.copies += sums.copies;
  }
  return { months: [...months].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, sums]) => ({ month, ...figures(sums) })), totals: figures(total) };
}
