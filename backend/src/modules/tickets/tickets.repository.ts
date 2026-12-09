import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { readOperatorNames } from '../pos-records/pos-records.operators.ts';

/** One group of the breakdown: the vouchers of one supplier and one denomination, and in how many sales they were taken. */
export interface TicketsBucket {
  /** Groups the entries of one supplier: `id:<id>` when the till wrote the id of the issuer, `name:<name>` otherwise. */
  readonly key: string;
  readonly supplierId: string | null;
  readonly name: string | null;
  /** The face value of one voucher, in whole cents. */
  readonly cents: number;
  readonly quantity: number;
  readonly sales: number;
}

/** The most supplier and denomination groups the breakdown returns: a generous cap (real groups have a handful), so a malformed or hostile history can never build an unbounded answer. Past it the report says `truncated`. */
export const TICKETS_MAX_BUCKETS = 1000;

/** The breakdown of the vouchers, with whether the cap {@link TICKETS_MAX_BUCKETS} cut it. */
export interface TicketsBreakdown {
  readonly buckets: TicketsBucket[];
  /** `true` when more than {@link TICKETS_MAX_BUCKETS} groups exist: the ones returned are an arbitrary subset and the sums over them are partial. */
  readonly truncated: boolean;
}

/** What the sales of the report say as a whole, before any breakdown. */
export interface TicketsTotals {
  /** How many sales were paid with vouchers. */
  readonly sales: number;
  /** What the vouchers paid (`ticketsAmount`), in whole cents. */
  readonly paidCents: number;
  /** The sales that say they were paid with vouchers but carry no list of them (the legacy till did not always write it), and what they paid, in whole cents. */
  readonly undetailedSales: number;
  readonly undetailedCents: number;
}

/** The reads of the sales paid with meal vouchers (the legacy owns the sales: nothing is ever written). */
export interface TicketsRepository {
  /**
   * The breakdown of the vouchers by supplier and denomination, computed by the database over the sales of the filter.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `ticketsFilter`.
   * @param supplierId When set, only the entries of this supplier are counted (a sale may carry vouchers of several).
   * @returns At most {@link TICKETS_MAX_BUCKETS} groups, and whether there were more.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  breakdown(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, supplierId: string | undefined): Promise<TicketsBreakdown>;
  /**
   * What the sales of the filter add up to.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `ticketsFilter`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  totals(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<TicketsTotals>;
  /**
   * A page of the sales, the newest first.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the filters and the position of the page.
   * @param limit How many sales to read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * The names of the users who made a page of sales.
   *
   * @param access Verified access to the group.
   * @param ids The users, at most a page.
   * @returns The name by hexadecimal id; a user that does not exist or is of another group is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  operators(access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
}

/** What a page of the report reads of a sale. */
export const TICKETS_ROW_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ date: 1, companyId: 1, placeId: 1, userId: 1, finalTotalCheckout: 1, ticketsAmount: 1, fiscalState: 1, tickets: 1 });

/** `$let` that keeps a number the aggregation can add (not a text, a `NaN` or an infinity) and gives `0` for any other value. */
function finite(expression: string): Document {
  return {
    $let: {
      vars: { value: expression },
      in: { $cond: [{ $and: [{ $in: [{ $type: '$$value' }, ['double', 'int', 'long']] }, { $gt: ['$$value', -Infinity] }, { $lt: ['$$value', Infinity] }] }, '$$value', 0] },
    },
  };
}

/** The list of vouchers of a sale, empty when the field is not a list. */
const TICKET_LIST: Document = { $cond: [{ $isArray: '$tickets' }, '$tickets', []] };

/** A number of whole cents from an amount: `round(amount * 100)`. */
const centsOf = (expression: Document): Document => ({ $round: [{ $multiply: [expression, 100] }, 0] });

/** A text of the entry, or `null` when the field is not a text. */
const textOrNull = (field: string): Document => ({ $cond: [{ $eq: [{ $type: field }, 'string'] }, field, null] });

/**
 * Builds the repository. Every read has a time limit and a bound, the projections are fixed lists of fields, and the breakdown is computed by the database in whole cents (two stages of grouping, so no list of sale ids is ever built in memory).
 *
 * @param databases Database accessor.
 * @param maxBuckets The cap of the groups of the breakdown (tests lower it).
 */
export function createTicketsRepository(databases: Databases, maxBuckets: number = TICKETS_MAX_BUCKETS): TicketsRepository {
  const sales = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('sales');
  return {
    breakdown: async (principal, access, filter, supplierId) => {
      const found = await bounded(() =>
        sales(principal, access)
          .aggregate(
            [
              { $match: { $and: [filter, { tickets: { $type: 'array' } }] } },
              { $project: { tickets: 1 } },
              { $unwind: '$tickets' },
              ...(supplierId === undefined ? [] : [{ $match: { 'tickets.id': supplierId } }]),
              {
                $set: {
                  cents: centsOf(finite('$tickets.amount')),
                  qty: finite('$tickets.quantity'),
                  supplierId: { $cond: [{ $and: [{ $eq: [{ $type: '$tickets.id' }, 'string'] }, { $ne: ['$tickets.id', ''] }] }, '$tickets.id', null] },
                  name: textOrNull('$tickets.name'),
                },
              },
              { $match: { cents: { $gt: 0 }, qty: { $gt: 0 } } },
              { $set: { key: { $cond: [{ $ne: ['$supplierId', null] }, { $concat: ['id:', '$supplierId'] }, { $concat: ['name:', { $ifNull: ['$name', ''] }] }] } } },
              { $group: { _id: { sale: '$_id', key: '$key', cents: '$cents' }, supplierId: { $first: '$supplierId' }, name: { $first: '$name' }, quantity: { $sum: '$qty' } } },
              { $group: { _id: { key: '$_id.key', cents: '$_id.cents' }, supplierId: { $first: '$supplierId' }, name: { $first: '$name' }, quantity: { $sum: '$quantity' }, sales: { $sum: 1 } } },
              // One more than the cap, to know whether the cap cut the answer.
              { $limit: maxBuckets + 1 },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS, allowDiskUse: true },
          )
          .toArray(),
      );
      const buckets = found.slice(0, maxBuckets).map((entry) => ({ key: entry['_id'].key as string, supplierId: entry['supplierId'] as string | null, name: entry['name'] as string | null, cents: entry['_id'].cents as number, quantity: entry['quantity'] as number, sales: entry['sales'] as number }));
      return { buckets, truncated: found.length > maxBuckets };
    },

    totals: async (principal, access, filter) => {
      const detailed: Document = { $gt: [{ $size: TICKET_LIST }, 0] };
      const paid = centsOf(finite('$ticketsAmount'));
      const [found] = await bounded(() =>
        sales(principal, access)
          .aggregate(
            [
              { $match: filter },
              { $group: { _id: null, sales: { $sum: 1 }, paidCents: { $sum: paid }, undetailedSales: { $sum: { $cond: [detailed, 0, 1] } }, undetailedCents: { $sum: { $cond: [detailed, 0, paid] } } } },
            ],
            { maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      return found === undefined ? { sales: 0, paidCents: 0, undetailedSales: 0, undetailedCents: 0 } : { sales: found['sales'] as number, paidCents: found['paidCents'] as number, undetailedSales: found['undetailedSales'] as number, undetailedCents: found['undetailedCents'] as number };
    },

    find: (principal, access, filter, limit) => bounded(() => sales(principal, access).find(filter, { projection: { ...TICKETS_ROW_PROJECTION }, sort: { date: -1, _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    operators: (access, ids) => readOperatorNames(databases, access, ids),
  };
}
