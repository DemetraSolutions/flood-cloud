/**
 * The rows of an answer as the views read them and the fields of a row a view may copy (an allowlist per dimension). The cost of a product as the analyses of the margins read it, ported literally from the backoffice (`categories/product-cost.ts`) so the numbers are the
 * same bit for bit: plain JavaScript numbers, no decimal arithmetic.
 */

/** A row of an answer, as the views read it. */
export type ViewRow = Readonly<Record<string, unknown>>;

/**
 * The tolerance, in currency, under which the net of the lines with an average cost is still the whole net: the same value as `COVERAGE_TOLERANCE` of the
 * backoffice (`stats-format.ts`), which marks the tables "parziale" with it. The two must stay equal.
 */
export const COVERAGE_TOLERANCE = 0.005;

/**
 * A number of a row, `null` when the row has none.
 *
 * @param row A row of an answer.
 * @param key The field.
 * @returns The number, or `null` when the field is not a number.
 */
export function figureOf(row: ViewRow, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : null;
}

/**
 * Whether the average cost is known for the whole net of a product: it has a margin, and the net of the lines that have a cost (`lineNetWithAverageCost`) is the
 * whole net (`lineNet`) within {@link COVERAGE_TOLERANCE}. A product whose lines are all without a cost, or only some of them, has no margin worth comparing.
 *
 * @param row A row by product with `marginAverage`, `lineNet` and `lineNetWithAverageCost`.
 * @returns Whether the cost of the product is full.
 */
export function hasFullCost(row: ViewRow): boolean {
  const margin = figureOf(row, 'marginAverage');
  const costed = figureOf(row, 'lineNetWithAverageCost');
  const net = figureOf(row, 'lineNet');
  return margin !== null && costed !== null && net !== null && costed > 0 && costed >= net - COVERAGE_TOLERANCE;
}

/** The fields of a row by product a view may copy into its answer: the id, the label, the name and the code. Nothing else of a row is ever copied. */
export const PRODUCT_FIELDS = ['product', 'productLabel', 'productName', 'productCode'] as const;

/** The fields of a row by category a view may copy. */
export const CATEGORY_FIELDS = ['category', 'categoryLabel'] as const;

/** The fields of a row by place a view may copy. */
export const PLACE_FIELDS = ['place', 'placeLabel'] as const;

/** The fields of a row by operator a view may copy: never the flag `operatorHidden` (a hidden operator is never copied, see the view of the attention). */
export const OPERATOR_FIELDS = ['operator', 'operatorLabel'] as const;

/** The fields of a row by game of the winnings a view may copy. */
export const WIN_PRODUCT_FIELDS = ['winProduct', 'winProductLabel'] as const;

/**
 * The fields of a row by a dimension that is named by a label: the value and its label.
 *
 * @param dimension A dimension (`paymentChannel`, `paymentType`, `orderChannel`).
 * @returns The two fields that may be copied.
 */
export function dimensionFields(dimension: string): readonly string[] {
  return [dimension, `${dimension}Label`];
}

/**
 * The fields of a row named by an allowlist, the ones the row has (an explicit copy: never the whole row).
 *
 * @param row A row of an answer.
 * @param fields The fields that may be copied.
 * @returns A new object with only those fields.
 */
export function pickFields(row: ViewRow, fields: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    if (Object.hasOwn(row, field)) {
      picked[field] = row[field];
    }
  }
  return picked;
}

/**
 * A number rounded to two decimals (cents for the amounts).
 *
 * @param value The number.
 * @returns The rounded number.
 */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
