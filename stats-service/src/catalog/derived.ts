/**
 * The computed columns of the backoffice tables, published in the catalog as the only definition: a column is the ratio of two measures of the same row,
 * `of / (per + plus)`, shown as an amount (`money`) or as a percentage (`percent`); with a base of 0 the value is not available. The backoffice keeps the same
 * list (`DERIVED_COLUMNS` of `stats-format.ts`) and a test of its own checks that the two are equal.
 */

/** A computed column. */
export interface DerivedColumnDescription {
  /** The name of the column. */
  readonly id: string;
  /** The measure that is the numerator. */
  readonly of: string;
  /** The measure that is the base. */
  readonly per: string;
  /** A second measure added to the base, when there is one (the discount rate is over the sold plus the discounts). */
  readonly plus?: string;
  /** How the ratio is shown. */
  readonly kind: 'money' | 'percent';
}

/** The computed columns, in the order of the backoffice. */
export const DERIVED_COLUMNS: readonly DerivedColumnDescription[] = [
  { id: 'averagePrice', of: 'lineRevenue', per: 'quantity', kind: 'money' },
  { id: 'averageTip', of: 'tips', per: 'tipsCount', kind: 'money' },
  { id: 'commissionRate', of: 'commission', per: 'lineNet', kind: 'percent' },
  { id: 'marginAveragePct', of: 'marginAverage', per: 'lineNetWithAverageCost', kind: 'percent' },
  { id: 'marginSimplePct', of: 'marginSimple', per: 'lineNetWithSimpleCost', kind: 'percent' },
  { id: 'averageElectronic', of: 'electronic', per: 'salesCount', kind: 'money' },
  { id: 'unpaidShare', of: 'unpaid', per: 'revenue', kind: 'percent' },
  { id: 'anomalyShare', of: 'paymentAnomalies', per: 'salesCount', kind: 'percent' },
  { id: 'discountRate', of: 'discount', per: 'revenue', plus: 'discount', kind: 'percent' },
];
