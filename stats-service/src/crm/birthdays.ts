import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { addDays } from '../semantic/accounting-day.ts';
import { dimensionOf } from '../semantic/catalog.ts';
import type { DimensionContext } from '../semantic/catalog.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { CUSTOMER_ID } from '../semantic/normalize.ts';
import { isLeapYear, monthDay } from './dates.ts';
import { nameOf } from './profile.ts';
import { resolveScope, windowCalendars } from './scan.ts';
import { normalizeName } from './text.ts';

/** Most days ahead a birthday list may look (and so most it may be asked for). */
export const MAX_BIRTHDAY_DAYS = 31;
/** Days ahead of a request that does not say. */
export const DEFAULT_BIRTHDAY_DAYS = 7;
/** Longest list of birthdays: beyond it the request is refused, never silently cut. */
export const MAX_BIRTHDAYS = 500;
/** Most contacts with a birthday in the days asked for that are looked up in the sales. */
export const MAX_BIRTHDAY_CANDIDATES = 20_000;
/** Customers looked up in the sales per read. */
export const BIRTHDAY_CHUNK = 500;

/** One upcoming birthday: month and day only, never the year, and the name copied in the sales of the perimeter. */
export interface Birthday {
  readonly id: string;
  readonly name: string | null;
  /** 1 to 12. */
  readonly month: number;
  /** 1 to 31. */
  readonly day: number;
  /** Days from today (0 for a birthday today). */
  readonly inDays: number;
}

/** The list of the upcoming birthdays. */
export interface Birthdays {
  /** The accounting day "today" of the first place. */
  readonly today: string;
  readonly days: number;
  readonly items: readonly Birthday[];
}

/** What {@link readBirthdays} needs. */
export interface BirthdaysInput {
  readonly databases: StatsDatabases;
  /** The token context of a `crm` request; the caller must have contact data. */
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  readonly places?: readonly string[] | undefined;
  /** Days ahead, 1 to {@link MAX_BIRTHDAY_DAYS}. */
  readonly days: number;
  /** Whether the list is capped at {@link MAX_BIRTHDAYS} (a count of the birthdays does not need the cap). */
  readonly capped: boolean;
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  /** Tests: the most contacts looked up and the longest capped list (the constants by default). */
  readonly limits?: { readonly candidates?: number; readonly items?: number } | undefined;
}

/** The pairs (month, day) of the days from today for `days` days: a birthday on 29 February is celebrated on 28 February in a year that has no 29th. */
function targets(today: string, days: number): Array<{ readonly month: number; readonly day: number; readonly offset: number }> {
  const wanted: Array<{ month: number; day: number; offset: number }> = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(today, offset);
    const [month, day] = monthDay(date);
    wanted.push({ month, day, offset });
    if (month === 2 && day === 28 && !isLeapYear(date)) {
      wanted.push({ month, day: 29, offset });
    }
  }
  return wanted;
}

/**
 * The customers whose birthday falls in the next days: contacts of the group with a birth date, not trashed, not deleted and not opted out of profiling, that have at least one sale in the
 * places of the perimeter inside the profiling window that ends today. Month and day are computed inside the database (the year of birth never leaves it); the name is the one copied in the
 * sales of the perimeter (the latest), never the contact's. The caller must have contact data.
 *
 * @param input Databases, context, days and limits.
 * @returns The list, ordered by days to go, then by name and id.
 * @throws {HttpError} `403 FORBIDDEN` without contact data; `503 STATS_TOO_HEAVY` when more than {@link MAX_BIRTHDAYS} birthdays are found (capped lists) or too many contacts have one.
 */
export async function readBirthdays(input: BirthdaysInput): Promise<Birthdays> {
  const { context, signal } = input;
  if (!context.crm.contactData) {
    throw new HttpError(403, 'FORBIDDEN', 'The contact data is not available to this caller');
  }
  const options = { maxTimeMs: input.maxTimeMs, signal };
  const { groupDb, calendars, days: today, settings } = await resolveScope(input.databases, context, { places: input.places, period: 'today' }, options, input.now());
  const reading = windowCalendars(calendars, context.crm.profilingMonths);
  const wanted = targets(today.to, input.days);
  const maxCandidates = input.limits?.candidates ?? MAX_BIRTHDAY_CANDIDATES;
  const candidates =
    reading.length === 0
      ? []
      : await groupDb
          .collection('contacts')
          .aggregate(
            [
              { $match: { birthDate: { $type: 'date' }, trash: { $ne: true }, deleted: { $ne: true }, profilingOptOut: { $ne: true } } },
              { $project: { bm: { $month: '$birthDate' }, bd: { $dayOfMonth: '$birthDate' } } },
              { $match: { $or: wanted.map(({ month, day }) => ({ bm: month, bd: day })) } },
              { $limit: maxCandidates + 1 },
            ],
            { maxTimeMS: input.maxTimeMs, signal },
          )
          .toArray();
  if (candidates.length > maxCandidates) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many birthdays to look up');
  }
  const dimensionContext: DimensionContext = { lang: context.lang, timeSlots: settings.timeSlots, categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  const label = (dimensionOf('customer').label as (context: DimensionContext) => Document)(dimensionContext);
  const items: Birthday[] = [];
  for (let start = 0; start < candidates.length; start += BIRTHDAY_CHUNK) {
    const chunk = candidates.slice(start, start + BIRTHDAY_CHUNK);
    const ids = chunk.map((candidate) => (candidate['_id'] as ObjectId).toHexString());
    const perimeter = (perimeterMatch(reading, false, undefined, ids) as { $match: Document }).$match;
    const found = await groupDb
      .collection('sales')
      .aggregate(
        [
          { $match: { $and: [perimeter, { 'customer._id': { $exists: true } }, { 'customer._id': { $type: ['objectId', 'string'] } }, { fiscalState: { $ne: 'canceled' }, receiptType: { $ne: 'partitioned' } }] } },
          { $project: { date: 1, 'customer._id': 1, 'customer.name': 1, 'customer.surname': 1, 'customer.companyName': 1 } },
          { $addFields: { _cid: CUSTOMER_ID } },
          { $match: { _cid: { $ne: null } } },
          { $addFields: { _cn: label } },
          { $group: { _id: '$_cid', nm: { $max: { $cond: [{ $ne: ['$_cn', null] }, { $concat: [{ $dateToString: { format: '%Y-%m-%dT%H:%M:%S.%LZ', date: '$date' } }, '|', '$_cn'] }, null] } } } },
        ],
        { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal, comment: `stats-service ${input.requestId}` },
      )
      .toArray();
    const names = new Map(found.map((row) => [row['_id'] as string, row['nm'] as string | null]));
    for (const candidate of chunk) {
      const id = (candidate['_id'] as ObjectId).toHexString();
      if (names.has(id)) {
        const month = candidate['bm'] as number;
        const day = candidate['bd'] as number;
        const nameKey = names.get(id) as string | null;
        const target = wanted.find((entry) => entry.month === month && entry.day === day) as { offset: number };
        items.push({ id, name: nameOf({ nameKey }), month, day, inDays: target.offset });
      }
    }
  }
  if (input.capped && items.length > (input.limits?.items ?? MAX_BIRTHDAYS)) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many birthdays to list: reduce the days');
  }
  const order = (item: Birthday): string => normalizeName(item.name ?? '￿');
  // by days to go, then by name, then by id (no two of them are equal)
  const compare = (a: string, b: string): number => Number(a > b) - Number(a < b);
  items.sort((a, b) => a.inDays - b.inDays || compare(order(a), order(b)) || compare(a.id, b.id));
  return { today: today.to, days: input.days, items };
}
