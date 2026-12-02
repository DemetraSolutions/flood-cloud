import { StatsResult, StatsRow } from '../stats.types';

/** The big numbers of the customers page; `null` is a number that cannot be known from the answer. */
export interface CustomerFigures {
  /** Different customers that bought (the exact count of the server, not a sum of rows). */
  readonly distinct: number;
  /** What the sales with a customer sold. */
  readonly revenue: number | null;
  /** Average ticket of the sales with a customer. */
  readonly averageTicket: number | null;
}

function numberOf(row: StatsRow | undefined, key: string): number {
  const value = row?.[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The figures of the customers from the rows by `customer` (measures `salesCount` and `revenue`)
 * and the answer without dimensions that counts the distinct customers. The sales with a customer
 * are all the sales but the ones of the row with no customer (`customer` null): when the rows were
 * cut at the limit and that row is not among them, it is in the "others" row and the two figures
 * cannot be known.
 *
 * @param customers Answer of the query by `customer`.
 * @param distinct Answer of the query without dimensions that has `customersCount`.
 */
export function customerFiguresOf(
  customers: StatsResult | undefined,
  distinct: StatsResult | undefined,
): CustomerFigures {
  const rows = customers?.rows ?? [];
  const none = rows.find((row) => row['customer'] == null);
  const count = distinct?.totals['customersCount'] ?? 0;
  if (none === undefined && customers?.truncated === true) {
    return { distinct: count, revenue: null, averageTicket: null };
  }
  const revenue = (customers?.totals['revenue'] ?? 0) - numberOf(none, 'revenue');
  const sales = (customers?.totals['salesCount'] ?? 0) - numberOf(none, 'salesCount');
  return { distinct: count, revenue, averageTicket: sales > 0 ? revenue / sales : null };
}
