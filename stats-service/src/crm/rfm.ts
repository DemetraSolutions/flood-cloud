import { compare as compareDecimals } from '../semantic/decimal.ts';
import type { Decimal } from '../semantic/decimal.ts';

/** The eleven named segments of the standard RFM map. */
export const RFM_SEGMENTS = ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost'] as const;
/** A segment of the RFM map. */
export type RfmSegment = (typeof RFM_SEGMENTS)[number];

/**
 * The map from the recency score (row, 5 = most recent) and the frequency score (column, 5 = most frequent) to the segment. The monetary score is reported but does not change the segment.
 * Rows are recency 5, 4, 3, 2, 1; columns are frequency 1, 2, 3, 4, 5.
 */
export const RFM_MAP: ReadonlyArray<readonly RfmSegment[]> = Object.freeze([
  ['newCustomers', 'potentialLoyalist', 'loyal', 'champions', 'champions'],
  ['newCustomers', 'potentialLoyalist', 'loyal', 'champions', 'champions'],
  ['promising', 'needAttention', 'needAttention', 'loyal', 'loyal'],
  ['aboutToSleep', 'aboutToSleep', 'needAttention', 'atRisk', 'atRisk'],
  ['lost', 'hibernating', 'atRisk', 'cantLoseThem', 'cantLoseThem'],
]);

/** With fewer customers than this the scores are terciles, not quintiles. */
export const QUINTILE_MIN_CUSTOMERS = 25;

/** A dimension where one value is shared by more than this share of the customers (three in five) does not discriminate: every customer gets the neutral score 3. */
export const TIE_SHARE_NUMERATOR = 3;
export const TIE_SHARE_DENOMINATOR = 5;

/** What the scoring reads of a customer. */
export interface RfmInput {
  readonly id: string;
  /** Days since the last visit at the end of the period: fewer is better. */
  readonly recency: number;
  /** Visits in the window: more is better. */
  readonly frequency: number;
  /** Revenue in the window: more is better. */
  readonly monetary: Decimal;
}

/** The scores of one customer. */
export interface RfmScore {
  readonly recency: number;
  readonly frequency: number;
  readonly monetary: number;
  readonly segment: RfmSegment;
}

/** How a dimension was scored. */
export interface RfmDimension {
  /** `false` when one value was shared by more than three customers in five: every customer got the neutral score 3. */
  readonly discriminating: boolean;
}

/** The scores of a population and how they were made. */
export interface RfmResult {
  readonly scores: ReadonlyMap<string, RfmScore>;
  /** `quintiles` (5 scores) from 25 customers, `terciles` (scores 1, 3, 5) below. */
  readonly method: 'quintiles' | 'terciles';
  readonly customers: number;
  readonly recency: RfmDimension;
  readonly frequency: RfmDimension;
  readonly monetary: RfmDimension;
}

/**
 * Scores one dimension: customers are ranked from the worst to the best value, ties share the AVERAGE rank (so equal values always get the same score), and the score is the
 * bin of the average rank. Everything is computed on integers (twice the average rank), so no score depends on a floating-point rounding.
 *
 * @param count Number of customers.
 * @param order Compares two customers by position: negative when the first is worse.
 * @param bins Number of scores (5 or 3).
 * @returns The score (1 to `bins`) of each position and whether the dimension discriminates.
 */
function scoreDimension(count: number, order: (a: number, b: number) => number, bins: number): { scores: number[]; discriminating: boolean } {
  const positions = Array.from({ length: count }, (_, index) => index).sort(order);
  const scores = new Array<number>(count).fill(0);
  let start = 0;
  let largest = 0;
  while (start < count) {
    let end = start;
    while (end + 1 < count && order(positions[start] as number, positions[end + 1] as number) === 0) {
      end += 1;
    }
    // ranks are start + 1 .. end + 1: twice their average is start + end + 2
    const twiceAverage = start + end + 2;
    const score = Math.min(bins, Math.max(1, Math.floor((twiceAverage * bins + 2 * count - 1) / (2 * count))));
    for (let at = start; at <= end; at += 1) {
      scores[positions[at] as number] = score;
    }
    largest = Math.max(largest, end - start + 1);
    start = end + 1;
  }
  const discriminating = largest * TIE_SHARE_DENOMINATOR <= count * TIE_SHARE_NUMERATOR;
  return { scores: discriminating ? scores : scores.map(() => (bins === 5 ? 3 : 2)), discriminating };
}

/**
 * The RFM scores of a population: R from the days since the last visit, F from the visits and M from the revenue of the window, each ranked with average ranks for ties, in
 * quintiles (terciles below {@link QUINTILE_MIN_CUSTOMERS} customers, scored 1, 3 and 5), then the segment of the map {@link RFM_MAP} (recency row, frequency column).
 *
 * @param inputs The customers with at least one visit in the window.
 * @returns The scores by customer id and how they were made.
 */
export function scoreRfm(inputs: readonly RfmInput[]): RfmResult {
  const count = inputs.length;
  const bins = count < QUINTILE_MIN_CUSTOMERS ? 3 : 5;
  const recency = scoreDimension(count, (a, b) => (inputs[b] as RfmInput).recency - (inputs[a] as RfmInput).recency, bins);
  const frequency = scoreDimension(count, (a, b) => (inputs[a] as RfmInput).frequency - (inputs[b] as RfmInput).frequency, bins);
  const monetary = scoreDimension(count, (a, b) => compareDecimals((inputs[a] as RfmInput).monetary, (inputs[b] as RfmInput).monetary), bins);
  const level = (score: number): number => (bins === 5 ? score : score * 2 - 1);
  const scores = new Map<string, RfmScore>();
  inputs.forEach((input, index) => {
    const r = level(recency.scores[index] as number);
    const f = level(frequency.scores[index] as number);
    scores.set(input.id, { recency: r, frequency: f, monetary: level(monetary.scores[index] as number), segment: (RFM_MAP[5 - r] as readonly RfmSegment[])[f - 1] as RfmSegment });
  });
  return {
    scores,
    method: bins === 5 ? 'quintiles' : 'terciles',
    customers: count,
    recency: { discriminating: recency.discriminating },
    frequency: { discriminating: frequency.discriminating },
    monetary: { discriminating: monetary.discriminating },
  };
}
