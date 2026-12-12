import { formatNumber } from '../../core/i18n/format';
import { Language } from '../../core/i18n/language';
import { formatCents, Translate } from '../activations/activations.types';
import { TREND_GLYPHS } from '../stats/compare/compare-views';
import { StatsChange } from '../stats/stats-delta';

/** What a change is measured in. */
export type ChangeUnit = 'count' | 'money';

/**
 * The change of a figure against its reference as the Home shows it: the arrow of the direction,
 * the percentage and, when the reference is zero (a percentage would mean nothing), the absolute
 * difference. More is always for the better here (it is activations and fees), but the tone only
 * reinforces the arrow and the sign, which carry the meaning on their own.
 *
 * @param current The figure.
 * @param reference What it is compared with.
 * @param unit Whether the figures are counts or amounts in cents.
 * @param t Translation function.
 * @param language Language of the numbers.
 */
export function changeOf(
  current: number,
  reference: number,
  unit: ChangeUnit,
  t: Translate,
  language: Language,
): StatsChange {
  const difference = current - reference;
  if (difference === 0) {
    return { text: t('HOME.CHANGE.NONE'), glyph: TREND_GLYPHS.flat, tone: 'none' };
  }
  const glyph = difference > 0 ? TREND_GLYPHS.up : TREND_GLYPHS.down;
  const tone = difference > 0 ? 'good' : 'bad';
  if (reference === 0) {
    // Only a rise is possible here: nothing activated before, so no percentage.
    const value = unit === 'money' ? formatCents(difference, language) : formatNumber(difference, language);
    return { text: t('HOME.CHANGE.FROM_ZERO', { value: `+${value}` }), glyph, tone };
  }
  const text = formatNumber(difference / reference, language, {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  });
  return { text, glyph, tone };
}
