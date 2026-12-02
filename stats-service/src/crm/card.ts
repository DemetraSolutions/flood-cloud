import type { Document } from 'mongodb';
import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { dimensionOf } from '../semantic/catalog.ts';
import type { DimensionContext } from '../semantic/catalog.ts';
import { perimeterMatch } from '../semantic/compile.ts';
import { ZERO, add, compare as compareDecimals, fromValue, roundHalfAwayFromZero, toNumber } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';
import type { ProgressListener } from '../semantic/execute.ts';
import { finite } from '../semantic/expressions.ts';
import { LINE_CODES, NO_LINE_REFERENCE, normalizationStages, sourceStages } from '../semantic/normalize.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import { cleanLabel } from '../semantic/reference.ts';
import type { RequestedDays } from '../semantic/scope.ts';
import { loadEligibleContacts } from './contacts.ts';
import type { ContactFacts } from './contacts.ts';
import { monthIndex, monthLabel } from './dates.ts';
import { money, profileOf, ratio } from './profile.ts';
import type { Profile } from './profile.ts';
import { readInSlices, resolveScope, scanCustomers, windowCalendars } from './scan.ts';
import type { ScanMeta, VisitRow } from './scan.ts';
import { TagRun } from './tag-run.ts';
import type { StaleEntry, EarnedAnswer, TagOnCustomer, TagPlan } from './tag-run.ts';

/** Most distinct products held in memory for one customer: the rest is not listed. */
export const MAX_CARD_PRODUCTS = 5000;
/** Products listed on the card. */
export const CARD_PRODUCTS = 5;

/** The most frequent value of a habit among the visits of the customer. */
export interface Habit<T extends string | number> {
  readonly value: T;
  /** Visits that have it. */
  readonly visits: number;
  /** Share of the visits that have a value for the habit (4 decimals). */
  readonly share: number;
}

/** A favourite product: the most bought by quantity in the window. */
export interface FavoriteProduct {
  /** The product id; `null` for a line without a catalog product. */
  readonly id: string | null;
  readonly code: string | null;
  readonly name: string | null;
  /** Quantity bought in the window (up to 3 decimals). */
  readonly quantity: number;
}

/** The card of one customer. */
export interface CustomerCard extends Omit<Profile, 'revenueExact' | 'revenueInPeriodExact' | 'margin'> {
  /** Margin of the window, only for a caller with `stats:read`. */
  readonly margin?: Profile['margin'];
  readonly habits: {
    /** ISO weekday, 1 (Monday) to 7. */
    readonly weekday: Habit<number> | null;
    readonly timeSlot: Habit<string> | null;
    readonly orderChannel: Habit<string> | null;
    readonly paymentChannel: Habit<string> | null;
  };
  readonly favoriteProducts: readonly FavoriteProduct[];
  /** Quantity bought of the products beyond the 5 000 held in memory (0 for almost every customer): they could not be ranked, but they are not lost. */
  readonly otherProductsQuantity: number;
  /** Visits and revenue by month of the window. */
  readonly visitsByMonth: ReadonlyArray<{ readonly month: string; readonly visits: number; readonly revenue: number }>;
  /** Facts of the contact, only for a caller with `contacts:read`: the birthday without the year, whether there is an email and a phone (never the values), the points and the cards. */
  readonly contact?: { readonly birthday: { readonly month: number; readonly day: number } | null; readonly hasEmail: boolean; readonly hasPhone: boolean; readonly points: number; readonly cards: number };
  /** The tags of the customer (only when the request carries tag definitions). */
  readonly tags?: readonly TagOnCustomer[];
}

/** The answer of the card route. */
export interface CardAnswer {
  readonly meta: ScanMeta;
  readonly customer: CustomerCard;
  /** Tags that cannot be evaluated (only when the request carries tag definitions). */
  readonly stale?: readonly StaleEntry[];
  /** Earned tags found true now and not stored yet (same condition). */
  readonly earned?: EarnedAnswer;
}

/** The order the payment channels are told apart in (the first one wins a tie). */
const PAYMENT_ORDER = ['cash', 'electronic', 'cheque', 'tickets', 'unpaid', 'fidelityCredit'] as const;

/** The most frequent value of a list (ties: the lowest value), with its count and share of the values. */
function mode<T extends string | number>(values: readonly T[]): Habit<T> | null {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best: [T, number] | null = null;
  for (const entry of counts) {
    if (best === null || entry[1] > best[1] || (entry[1] === best[1] && entry[0] < best[0])) {
      best = entry;
    }
  }
  return best === null ? null : { value: best[0], visits: best[1], share: ratio({ m: BigInt(best[1]), e: 0 }, { m: BigInt(values.length), e: 0 }, 4) as number };
}

/** The payment channel that carried most of the money of a visit (the first of {@link PAYMENT_ORDER} on a tie); `null` when nothing was paid. */
function channelOf(row: VisitRow): string | null {
  let best: { name: string; amount: Decimal } | null = null;
  for (const name of PAYMENT_ORDER) {
    const amount = row.payments[name];
    if (compareDecimals(amount, ZERO) > 0 && (best === null || compareDecimals(amount, best.amount) > 0)) {
      best = { name, amount };
    }
  }
  return best === null ? null : best.name;
}

/** The habits of the customer from its visits. */
function habitsOf(rows: readonly VisitRow[]): CustomerCard['habits'] {
  const present = <T>(values: ReadonlyArray<T | null>): T[] => values.filter((value): value is T => value !== null);
  return {
    weekday: mode(rows.map((row) => row.weekday)),
    timeSlot: mode(present(rows.map((row) => row.slot))),
    orderChannel: mode(rows.map((row) => row.channel)),
    paymentChannel: mode(present(rows.map(channelOf))),
  };
}

/** Visits and revenue by month of the visits. */
function byMonth(rows: readonly VisitRow[]): CustomerCard['visitsByMonth'] {
  const months = new Map<number, { visits: number; revenue: Decimal }>();
  for (const row of rows) {
    const index = monthIndex(row.day);
    const entry = months.get(index) ?? { visits: 0, revenue: ZERO };
    months.set(index, { visits: entry.visits + 1, revenue: add(entry.revenue, row.revenue) });
  }
  return [...months].sort(([a], [b]) => a - b).map(([index, entry]) => ({ month: monthLabel(index), visits: entry.visits, revenue: money(entry.revenue) }));
}

/** What the card needs besides the databases. */
export interface CardInput {
  readonly databases: StatsDatabases;
  readonly context: StatsRequestContext & { readonly crm: CrmContext };
  readonly request: RequestedDays & { readonly places?: readonly string[] | undefined };
  /** The customer id, 24 lowercase hex characters. */
  readonly customerId: string;
  readonly maxTimeMs: number;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly requestId: string;
  readonly pool?: ProcessBudget | undefined;
  readonly onProgress?: ProgressListener | undefined;
  readonly sliceDays?: number | undefined;
  /** Tests: most distinct products held (the constant by default). */
  readonly maxProducts?: number | undefined;
  readonly clock?: (() => number) | undefined;
  /** The tags of the request (see `planTags`), `null` or absent when it carries none. */
  readonly plan?: TagPlan | null | undefined;
}

/** Whether a product line is a real product: the special lines (seats, tip, service, discounts) are not. */
const SPECIAL_CODES = Object.values(LINE_CODES);

/**
 * The favourite products of a customer: the quantity of each product in the sales of the window (the discount and special lines are not products), the five most bought, ties by product id.
 * At most {@link MAX_CARD_PRODUCTS} distinct products are held in memory: a product that appears after that is not counted.
 */
async function favoriteProducts(input: CardInput, context: DimensionContext): Promise<{ products: FavoriteProduct[]; other: number }> {
  const { context: token, signal } = input;
  const { groupDb, calendars } = await resolveScope(input.databases, token, input.request, { maxTimeMs: input.maxTimeMs, signal }, input.now());
  const product = dimensionOf('product');
  const extras = (product.extras as (context: DimensionContext) => Record<string, Document | string>)(context);
  const key = product.fields(context)['product'];
  const kept = new Map<string, { code: string | null; name: string | null; quantity: Decimal }>();
  const maxProducts = input.maxProducts ?? MAX_CARD_PRODUCTS;
  let other: Decimal = ZERO;
  await readInSlices({
    active: windowCalendars(calendars, token.crm.profilingMonths),
    signal,
    sliceDays: input.sliceDays,
    clock: input.clock,
    read: async (slice) => {
      const places = slice.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
      const perimeter = (perimeterMatch(slice, false, undefined, [input.customerId]) as { $match: Document }).$match;
      const rows = await groupDb
        .collection('sales')
        .aggregate(
          [
            ...sourceStages({ $and: [perimeter, { 'customer._id': { $exists: true } }, { 'customer._id': { $type: ['objectId', 'string'] } }] }),
            ...normalizationStages(places, NO_LINE_REFERENCE),
            { $match: { _normal: true, _cid: input.customerId } },
            { $unwind: '$_lines' },
            { $match: { '_lines.excl': false, '_lines.code': { $nin: SPECIAL_CODES } } },
            { $group: { _id: key, q: { $sum: { $convert: { input: finite('$_lines.qty'), to: 'decimal', onError: 0, onNull: 0 } } }, code: { $min: extras['productCode'] }, name: { $min: extras['productName'] } } },
          ],
          { maxTimeMS: input.maxTimeMs, allowDiskUse: true, signal, comment: `stats-service ${input.requestId}` },
        )
        .toArray();
      return async () => {
        for (const row of rows) {
          const id = row['_id'] as string;
          const held = kept.get(id);
          if (held !== undefined) {
            held.quantity = add(held.quantity, fromValue(row['q']));
          } else if (kept.size < maxProducts) {
            kept.set(id, { code: typeof row['code'] === 'string' ? cleanLabel(row['code']) : null, name: typeof row['name'] === 'string' ? cleanLabel(row['name']) : null, quantity: fromValue(row['q']) });
          } else {
            // beyond the products held the quantity is summed in one bucket, never dropped
            other = add(other, fromValue(row['q']));
          }
        }
      };
    },
  });
  const products = [...kept]
    .sort(([idA, a], [idB, b]) => compareDecimals(b.quantity, a.quantity) || (idA < idB ? -1 : 1))
    .slice(0, CARD_PRODUCTS)
    .map(([id, entry]) => ({ id: id.startsWith('code:') ? null : id, code: entry.code, name: entry.name, quantity: toNumber(roundHalfAwayFromZero(entry.quantity, 3)) }));
  return { products, other: toNumber(roundHalfAwayFromZero(other, 3)) };
}

/**
 * The card of one customer, over the profiling window that ends with the period: the facts of the directory, the habits (the most frequent weekday, time slot, order channel and payment
 * channel among its visits), the favourite products, the visits by month, the margin (with `stats:read`) and the facts of the contact (with `contacts:read`).
 *
 * A customer with no sale in the perimeter inside the window, one whose contact is missing, trashed, deleted or opted out of profiling, and an id that exists nowhere all answer the SAME
 * `404 CUSTOMER_NOT_FOUND`.
 *
 * @param input Databases, context, days, the customer and limits.
 * @returns The meta and the card.
 * @throws {HttpError} `404 CUSTOMER_NOT_FOUND`, `404 PLACE_NOT_FOUND`, `404 GROUP_NOT_FOUND`, `503 STATS_TOO_HEAVY`.
 */
export async function readCard(input: CardInput): Promise<CardAnswer> {
  const { context } = input;
  const notFound = (): HttpError => new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
  const run = input.plan === undefined || input.plan === null ? null : new TagRun(input, input.request, input.plan);
  let scan: Awaited<ReturnType<typeof scanCustomers>>;
  try {
    scan = await scanCustomers({ ...input, mode: 'window', customers: [input.customerId], margin: context.crm.margin, collectRows: true });
  } catch (error) {
    run?.release();
    throw error;
  }
  try {
    return await cardOf(input, scan, notFound, run);
  } finally {
    scan.release();
    run?.release();
  }
}

/** The card from the scan of the customer. */
async function cardOf(input: CardInput, scan: Awaited<ReturnType<typeof scanCustomers>>, notFound: () => HttpError, run: TagRun | null): Promise<CardAnswer> {
  const { context } = input;
  const state = scan.states.get(input.customerId);
  if (state === undefined) {
    throw notFound();
  }
  const groupDb = input.databases.group(context.groupId, context.cluster);
  const contacts = await loadEligibleContacts(groupDb, [input.customerId], context.crm.contactData, { maxTimeMs: input.maxTimeMs, signal: input.signal });
  const contact = contacts.get(input.customerId) as ContactFacts | undefined;
  if (contact === undefined) {
    throw notFound();
  }
  const { revenueExact: _revenue, revenueInPeriodExact: _period, margin, ...profile } = profileOf(state, scan.meta.period.to, context.crm.margin);
  const rows = scan.rows as VisitRow[];
  const has = run === null ? null : await run.evaluate([input.customerId], context.crm.contactData ? contacts : null);
  const { products, other } = await favoriteProducts(input, { lang: context.lang, timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } });
  return {
    meta: scan.meta,
    customer: {
      ...profile,
      ...(margin === null ? {} : { margin }),
      habits: habitsOf(rows),
      favoriteProducts: products,
      otherProductsQuantity: other,
      visitsByMonth: byMonth(rows),
      ...(run === null || has === null || run.request.tagging === undefined ? {} : { tags: run.rowTags(has.get(input.customerId)) }),
      ...(context.crm.contactData
        ? { contact: { birthday: contact.birthMonth === null || contact.birthDay === null ? null : { month: contact.birthMonth, day: contact.birthDay }, hasEmail: contact.hasEmail, hasPhone: contact.hasPhone, points: contact.points, cards: contact.cards } }
        : {}),
    },
    ...(run === null ? {} : run.answer()),
  };
}
