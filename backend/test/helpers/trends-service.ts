import { MIN_CUSTOMERS, MIN_RATE_COHORT, ROUND_AMOUNTS_TO, SHARE_PLACES, RATE_PLACES, TOP_GROUP, protectPartition } from '../../../stats-service/src/crm/anonymity.ts';
import type { Cell } from '../../../stats-service/src/crm/anonymity.ts';

/** The constants of the protection in the statistics service, as the backend must have them. */
export const ANONYMITY_CONSTANTS_FOR_TESTS = Object.freeze({ minCustomers: MIN_CUSTOMERS, roundTo: ROUND_AMOUNTS_TO, minRateCohort: MIN_RATE_COHORT, sharePlaces: SHARE_PLACES, ratePlaces: RATE_PLACES, topGroup: TOP_GROUP });

const whole = (value: number): { m: bigint; e: number } => ({ m: BigInt(value), e: 0 });

/**
 * A partition protected by the REAL rules of the statistics service (`protectPartition`): the slices are `sizes` customers with `documents` sales each, an amount of 100 euros per customer and a best customer of `tops` euros.
 *
 * @param sizes Customers of each slice.
 * @param documents Sales of each slice.
 * @param tops The amount of the best customer of each slice.
 * @param withRevenue Whether the slices carry an amount.
 */
export function protectedPartition(sizes: readonly number[], documents: readonly number[], tops: readonly number[], withRevenue: boolean): { cells: readonly Cell[]; total: number | null } {
  return protectPartition(
    sizes.map((customers, at) => ({ customers, documents: documents[at]!, revenue: whole(customers * 100), top: whole(tops[at]!) })),
    withRevenue,
  );
}
