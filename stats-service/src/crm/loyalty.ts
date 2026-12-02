import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ReadOnlyDb } from '../db/clusters.ts';
import { ZERO, add, fromValue } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import { finite } from '../semantic/expressions.ts';
import type { PlaceCalendar, ReadOptions } from '../semantic/scope.ts';
import { accountingInterval } from '../semantic/accounting-day.ts';
import type { Interval } from '../semantic/accounting-day.ts';
import { money } from './profile.ts';

/** Days before the end of the period a card must have moved in to count as active. */
export const ACTIVE_CARD_DAYS = 90;

/** What the loyalty cards moved in one month. */
export interface LoyaltyMonth {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly pointsEarned: number;
  readonly pointsUsed: number;
  readonly creditLoaded: number;
  readonly creditUsed: number;
}

/** The loyalty block of the overview. */
export interface Loyalty {
  /** `group`: every movement of the group and its balances. `perimeter`: only the movements of sales of the places in scope (a caller limited to some places never sees group balances). */
  readonly scope: 'group' | 'perimeter';
  readonly months: readonly LoyaltyMonth[];
  readonly totals: Omit<LoyaltyMonth, 'month'>;
  /** Cards (advanced) with a movement in the last {@link ACTIVE_CARD_DAYS} days before the end of the period. */
  readonly activeCards: number;
  /** Credit currently held on the advanced prepaid cards: only for the whole group, `null` for a perimeter. */
  readonly prepaidInCirculation: number | null;
  /** Points currently held on the simple cards of the contacts that may be profiled: only for the whole group, `null` for a perimeter. */
  readonly pointsHeld: number | null;
  /** Contacts that may be profiled and hold at least one card: only for the whole group, `null` for a perimeter. */
  readonly cardHolders: number | null;
}

/** A number as a decimal inside the database, `0` when it is not a number. */
const dec = (path: string): Document => ({ $convert: { input: finite(path), to: 'decimal', onError: 0, onNull: 0 } });

/**
 * The loyalty block: the points and the credit the cards moved by month (from `fidelity_cards_movements`), the cards that moved in the last 90 days, and, for the whole group only,
 * the credit held on the prepaid cards and the points held by the contacts that may be profiled. For a caller limited to some places only the movements `sale` and `canceled_sale`
 * that belong to a sale of those places are read (joined to the sales), and no balance of the group is ever read.
 *
 * @param db The database of the group.
 * @param calendars The places of the perimeter with the accounting days of the period.
 * @param whole Whether the caller sees the whole group (the token scope is `all` and the request names no place).
 * @param options Time limit and cancellation.
 * @returns The block.
 */
export async function readLoyalty(db: ReadOnlyDb, calendars: readonly PlaceCalendar[], whole: boolean, options: ReadOptions): Promise<Loyalty> {
  // a range of whole days is never empty, so it always has an interval
  const intervals = calendars.map((calendar) => accountingInterval(calendar.days, calendar.dayStartMinutes, calendar.timezone) as Interval);
  const start = new Date(Math.min(...intervals.map((interval) => interval.start.getTime())));
  const end = new Date(Math.max(...intervals.map((interval) => interval.end.getTime())));
  const recent = new Date(end.getTime() - ACTIVE_CARD_DAYS * 86_400_000);
  const timezone = (calendars[0] as PlaceCalendar).timezone;
  const read = { maxTimeMS: options.maxTimeMs, signal: options.signal, allowDiskUse: true };
  const placeIds = calendars.flatMap((calendar) => [ObjectId.createFromHexString(calendar.id), calendar.id]);
  // the movements of the perimeter: all of them for the whole group, else only those of a sale of the places in scope
  const scoped: Document[] = whole
    ? []
    : [
        { $match: { type: { $in: ['sale', 'canceled_sale'] } } },
        { $lookup: { from: 'sales', let: { sid: '$saleId' }, pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$sid'] } } }, { $match: { placeId: { $in: placeIds } } }, { $project: { _id: 1 } }], as: '_s' } },
        { $match: { '_s.0': { $exists: true } } },
      ];
  const movements = db.collection('fidelity_cards_movements');
  const byMonth = await movements
    .aggregate(
      [
        { $match: { date: { $gte: start, $lt: end } } },
        ...scoped,
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$date', timezone } },
            pe: { $sum: { $cond: [{ $gt: [dec('$points'), 0] }, dec('$points'), 0] } },
            pu: { $sum: { $cond: [{ $lt: [dec('$points'), 0] }, { $abs: dec('$points') }, 0] } },
            cl: { $sum: { $cond: [{ $gt: [dec('$balance'), 0] }, dec('$balance'), 0] } },
            cu: { $sum: { $cond: [{ $lt: [dec('$balance'), 0] }, { $abs: dec('$balance') }, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ],
      read,
    )
    .toArray();
  const active = await movements.aggregate([{ $match: { date: { $gte: recent, $lt: end } } }, ...scoped, { $group: { _id: '$cardId' } }, { $count: 'n' }], read).toArray();
  const sum = (field: string): Decimal => byMonth.reduce<Decimal>((total, row) => add(total, fromValue(row[field])), ZERO);
  let prepaid: number | null = null;
  let held: number | null = null;
  let holders: number | null = null;
  if (whole) {
    const [cards] = await db.collection('fidelity_cards').aggregate([{ $group: { _id: null, b: { $sum: dec('$balance') } } }], read).toArray();
    prepaid = money(fromValue(cards?.['b'] ?? 0));
    const [contacts] = await db
      .collection('contacts')
      .aggregate(
        [
          { $match: { trash: { $ne: true }, deleted: { $ne: true }, profilingOptOut: { $ne: true }, 'fidelities.0': { $exists: true } } },
          { $project: { pt: { $sum: { $map: { input: { $filter: { input: '$fidelities', as: 'f', cond: { $eq: [{ $type: '$$f' }, 'object'] } } }, as: 'f', in: dec('$$f.points') } } } } },
          { $group: { _id: null, pt: { $sum: '$pt' }, n: { $sum: 1 } } },
        ],
        read,
      )
      .toArray();
    held = money(fromValue(contacts?.['pt'] ?? 0));
    holders = (contacts?.['n'] as number | undefined) ?? 0;
  }
  return {
    scope: whole ? 'group' : 'perimeter',
    months: byMonth.map((row) => ({ month: row['_id'] as string, pointsEarned: money(fromValue(row['pe'])), pointsUsed: money(fromValue(row['pu'])), creditLoaded: money(fromValue(row['cl'])), creditUsed: money(fromValue(row['cu'])) })),
    totals: { pointsEarned: money(sum('pe')), pointsUsed: money(sum('pu')), creditLoaded: money(sum('cl')), creditUsed: money(sum('cu')) },
    activeCards: (active[0]?.['n'] as number | undefined) ?? 0,
    prepaidInCirculation: prepaid,
    pointsHeld: held,
    cardHolders: holders,
  };
}
