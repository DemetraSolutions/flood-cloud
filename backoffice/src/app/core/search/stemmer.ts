/**
 * Light, hand-written Italian stemmer.
 *
 * It is not a linguistic stemmer: it only has to make the singular and the
 * plural, the masculine and the feminine and the common verb forms of the
 * backoffice vocabulary collapse onto the same stem. It works on normalized
 * words (see `normalizeText`).
 *
 * Known limits: irregular forms are not handled; "fatturato" collapses with
 * "fattura" (inherent to suffix stripping); "limite" (lim) and "limitare" (limit) stay apart.
 */

/** The shortest stem the stemmer is allowed to produce. */
const MIN_STEM_LENGTH = 3;

/**
 * Words of this length or shorter are returned unchanged: stripping a vowel from a short word
 * collapses unrelated words ("logo" and "log", "posta" and "post" of "postazioni").
 */
const MAX_UNCHANGED_LENGTH = 4;

/** Suffix rules as `[suffix, replacement]`; the longest suffix is tried first. */
const RULES: readonly (readonly [string, string])[] = (
  [
    // nouns in -zione
    ['azione', ''],
    ['azioni', ''],
    ['izione', ''],
    ['izioni', ''],
    ['zione', ''],
    ['zioni', ''],
    // verb forms
    ['are', ''],
    ['ere', ''],
    ['ire', ''],
    ['ando', ''],
    ['endo', ''],
    ['ato', ''],
    ['ata', ''],
    ['ati', ''],
    ['ate', ''],
    ['ito', ''],
    ['ita', ''],
    ['iti', ''],
    ['ite', ''],
    ['uto', ''],
    ['uta', ''],
    ['uti', ''],
    ['ute', ''],
    ['isco', ''],
    ['isci', ''],
    ['isce', ''],
    ['iamo', ''],
    // plurals in -che, -chi, -ghe, -ghi (tabacco / tabacchi, elenco / elenchi)
    ['che', 'c'],
    ['chi', 'c'],
    ['ghe', 'g'],
    ['ghi', 'g'],
    // nominal endings
    ['ia', ''],
    ['io', ''],
    ['ie', ''],
    ['ii', ''],
    ['a', ''],
    ['e', ''],
    ['i', ''],
    ['o', ''],
  ] as const
)
  .slice()
  .sort((left, right) => right[0].length - left[0].length);

/**
 * Reduces an Italian word to its stem by stripping the longest matching
 * suffix that leaves at least three characters; when a suffix would leave
 * less, the next shorter suffix is tried.
 *
 * Words of four characters or fewer and words containing digits are
 * returned unchanged ("logo" is not "log"; "sala" and "sale" are two words).
 *
 * @param word A normalized word.
 * @returns The stem (or the word itself when nothing can be stripped).
 * @example
 * stemItalian('prodotti') // 'prodott'
 * stemItalian('creare') // 'cre'
 */
export function stemItalian(word: string): string {
  if (word.length <= MAX_UNCHANGED_LENGTH || /\d/.test(word)) {
    return word;
  }
  for (const [suffix, replacement] of RULES) {
    if (word.endsWith(suffix)) {
      const stem = word.slice(0, word.length - suffix.length) + replacement;
      if (stem.length >= MIN_STEM_LENGTH) {
        return stem;
      }
    }
  }
  return word;
}
