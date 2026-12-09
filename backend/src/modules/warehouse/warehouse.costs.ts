import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { zeroCosts } from '../products/products.document.ts';

/** Decimals the averages of the costs are rounded to. */
const AVERAGE_DECIMALS = 2;

/** Decimals the other amounts of the costs are rounded to (only to drop the noise of the sums of decimal numbers). */
const AMOUNT_DECIMALS = 8;

/**
 * What the loads with a supplier of one product, of one supplier and of one calendar year (UTC) add up to: the output of the aggregation of the repository, before it becomes the cost record of the product.
 * A row is one record of one movement: its cost is `quantity x discountedPrice`, its unit price the price of one load unit.
 */
export interface CostGroup {
  /** The product, hexadecimal id. */
  readonly product: string;
  /** The calendar year (UTC) of the date of the movements. */
  readonly year: number;
  /** The supplier, as stored (an id as text). */
  readonly supplier: string;
  /** How many rows. */
  readonly rows: number;
  /** The sum of the unit prices of the rows (the price of one load unit). */
  readonly unitPrices: number;
  /** The sum of the effective quantities of the rows, in load units. */
  readonly quantity: number;
  /** The sum of the costs of the rows. */
  readonly cost: number;
  /** The date of the most recent movement of the group. */
  readonly lastDate: Date;
  /** The id of the most recent movement of the group (the tie-break of two with the same date). */
  readonly lastId: ObjectId;
  /** The unit price of the row of the most recent movement. */
  readonly lastPrice: number;
}

/** A number, or zero when it is not a finite one: a cost is never `NaN` or `Infinity`. */
const finite = (value: number): number => (Number.isFinite(value) ? value : 0);

/** A number rounded to `decimals` decimals, zero when it is not finite. */
const rounded = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return finite(Math.round(finite(value) * factor) / factor);
};

/** A hexadecimal id of 24 digits. */
const HEX_ID = /^[0-9a-f]{24}$/;

/** What the groups of the same year add up to, as the cost record of the legacy has it (`total` and each supplier of `suppliers`). */
function recordOf(groups: readonly CostGroup[], year: number): Document {
  const rows = groups.reduce((sum, group) => sum + group.rows, 0);
  const unitPrices = groups.reduce((sum, group) => sum + group.unitPrices, 0);
  const quantity = groups.reduce((sum, group) => sum + group.quantity, 0);
  const cost = groups.reduce((sum, group) => sum + group.cost, 0);
  const last = latestOf(groups);
  return {
    year,
    lastPrice: rounded(last.lastPrice, AMOUNT_DECIMALS),
    totalN: rows,
    totalCost: rounded(unitPrices, AMOUNT_DECIMALS),
    averagePrice: rounded(rows > 0 ? unitPrices / rows : 0, AVERAGE_DECIMALS),
    totalQuantity: rounded(quantity, AMOUNT_DECIMALS),
    totalCostQt: rounded(cost, AMOUNT_DECIMALS),
    weightedAveragePrice: rounded(quantity > 0 ? cost / quantity : 0, AVERAGE_DECIMALS),
  };
}

/** The group of the most recent movement: the latest date, then the greatest id. */
function latestOf(groups: readonly CostGroup[]): CostGroup {
  return groups.reduce((latest, group) => {
    const later = group.lastDate.getTime() - latest.lastDate.getTime();
    return later > 0 || (later === 0 && group.lastId.toHexString() > latest.lastId.toHexString()) ? group : latest;
  });
}

/**
 * The cost record (`lastAveragePrice`) of each product, recomputed from the groups the repository read: the loads with a supplier of the **calendar year of the latest load** of the product (so a movement dated in an earlier year never
 * zeroes the year in progress), in total and for each supplier. A product with no group gets the record a new product has (everything zero). A supplier that is not an id is left out. The averages are rounded to two decimals; a division by zero or a
 * value that is not finite is `0`.
 *
 * @param productIds The products (hexadecimal ids) the groups were read for.
 * @param groups The groups, of those products.
 * @returns The record of each product, by hexadecimal id.
 * @example
 * // Two loads of the product in 2026, 10 at 2 and 30 at 4: averagePrice 3, weightedAveragePrice 3.5, lastPrice of the later one.
 */
export function costsOf(productIds: readonly string[], groups: readonly CostGroup[]): Map<string, Document> {
  const costs = new Map<string, Document>();
  for (const product of productIds) {
    const own = groups.filter((group) => group.product === product && HEX_ID.test(group.supplier));
    if (own.length === 0) {
      costs.set(product, zeroCosts());
    } else {
      const year = Math.max(...own.map((group) => group.year));
      const ofYear = own.filter((group) => group.year === year);
      const bySupplier = new Map<string, CostGroup[]>();
      for (const group of ofYear) {
        bySupplier.set(group.supplier, [...(bySupplier.get(group.supplier) ?? []), group]);
      }
      costs.set(product, {
        lastSupplierId: ObjectId.createFromHexString(latestOf(ofYear).supplier),
        total: recordOf(ofYear, year),
        suppliers: Object.fromEntries([...bySupplier].map(([supplier, supplierGroups]) => [supplier, recordOf(supplierGroups, year)])),
      });
    }
  }
  return costs;
}
