import { ChangeTexts, comparisonOf, statsChangeOf } from '../stats-compare';
import { StatsChange } from '../stats-delta';
import { TableCell } from '../stats-table';
import { StatsMeasure } from '../stats.types';

/**
 * The change of a value against its expected one (or its year before) when the server already
 * computed it as a ratio: written as the other changes of the statistics (the sign, the arrow and
 * the tone of a rise of `measure`).
 *
 * @param value The value.
 * @param expected What it is compared with.
 * @param ratio The change the server computed, `(value - expected) / expected` (1 being +100%).
 * @param measure The measure the values are of (decides whether a rise is for the worse).
 * @param texts How to write a percentage.
 */
export function ratioChangeOf(
  value: number,
  expected: number,
  ratio: number,
  measure: StatsMeasure,
  texts: ChangeTexts,
): StatsChange {
  return statsChangeOf(
    { a: expected, b: value, diff: value - expected, pct: Math.round(ratio * 10_000) / 100 },
    'both',
    false,
    measure,
    texts,
  );
}

/**
 * The change of a value against its reference, both known: the percentage is recomputed from the
 * values rounded to `scale` (thousandths for a ratio of counts) as every change of the page is.
 *
 * @param reference The value of the reference.
 * @param value The value.
 * @param measure The measure the values are of.
 * @param texts How to write a percentage.
 * @param presence `b` for a value the reference has not ("nuovo"), `both` otherwise.
 */
export function referenceChangeOf(
  reference: number,
  value: number,
  measure: StatsMeasure,
  texts: ChangeTexts,
  presence: 'both' | 'b' = 'both',
): StatsChange {
  return statsChangeOf(comparisonOf(reference, value, 1000), presence, false, measure, texts);
}

/**
 * A cell of a table that is a change: its text with the arrow and the tone.
 *
 * @param change The change.
 */
export function changeCellOf(change: StatsChange): TableCell {
  return { text: change.text, change: { glyph: change.glyph, tone: change.tone } };
}
