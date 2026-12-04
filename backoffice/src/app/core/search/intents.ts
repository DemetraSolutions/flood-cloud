import { tokenize } from './normalize';
import { stemItalian } from './stemmer';

/** What the user wants to do, as recognized from the verbs of the query. */
export type SearchIntent = 'create' | 'list' | 'transfer';

/** The words (plain Italian, as humans write them) that reveal each intent. */
export const INTENT_WORDS: Readonly<Record<SearchIntent, readonly string[]>> = {
  create: ['nuovo', 'nuova', 'creare', 'crea', 'creo', 'aggiungere', 'inserire'],
  list: [
    'vedere',
    'vedo',
    'elenco',
    'lista',
    'cercare',
    'trovare',
    'consultare',
    'visualizzare',
    'mostrare',
  ],
  transfer: [
    'importare',
    'esportare',
    'scaricare',
    'caricare',
    'export',
    'import',
    'excel',
    'csv',
    'xlsx',
  ],
};

const INTENT_BY_STEM: ReadonlyMap<string, SearchIntent> = new Map(
  (Object.keys(INTENT_WORDS) as SearchIntent[]).flatMap((intent) =>
    INTENT_WORDS[intent].map((word): [string, SearchIntent] => [
      stemItalian(tokenize(word)[0]),
      intent,
    ]),
  ),
);

/**
 * Returns the intent a stemmed word reveals.
 *
 * @param stem A stem produced by `stemItalian`.
 * @returns The intent, or `undefined` when the word is not an intent word.
 */
export function intentOfStem(stem: string): SearchIntent | undefined {
  return INTENT_BY_STEM.get(stem);
}

/**
 * Detects the intents present in a query.
 *
 * @param stems The stems of the significant words of the query.
 * @returns The distinct intents found, in order of first appearance.
 * @example
 * detectIntents(['aggiung', 'client']) // ['create']
 */
export function detectIntents(stems: readonly string[]): SearchIntent[] {
  const found = new Set<SearchIntent>();
  for (const stem of stems) {
    const intent = INTENT_BY_STEM.get(stem);
    if (intent !== undefined) {
      found.add(intent);
    }
  }
  return [...found];
}
