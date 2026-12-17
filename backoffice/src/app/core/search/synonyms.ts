import { tokenize } from './normalize';
import { stemItalian } from './stemmer';

/** Longest synonym phrase, in words. */
export const MAX_PHRASE_WORDS = 3;

/**
 * Shared dictionary of synonym groups of the backoffice domain, valid for
 * every entry. Members are written as humans write them (accents, hyphens,
 * up to three words); the engine normalizes and stems them. A word must not
 * belong to two groups (checked after normalization and stemming).
 *
 * Note: "fatturato" is deliberately absent from the sales group, because the
 * stemmer maps it onto the same stem as "fattura".
 */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['cliente', 'contatto', 'anagrafica', 'rubrica'],
  ['prezzo', 'listino', 'tariffa'],
  ['deposito', 'magazzino', 'giacenza', 'scorta'],
  ['scontrino', 'ricevuta'],
  ['addebito', 'conto in camera', 'conto camera'],
  ['punto vendita', 'negozio', 'locale', 'esercizio', 'store'],
  ['azienda', 'società', 'ragione sociale', 'impresa'],
  ['utente', 'operatore', 'account', 'persona'],
  ['prodotto', 'articolo', 'referenza', 'item'],
  ['variante', 'modificatore'],
  ['categoria', 'famiglia'],
  ['marca', 'brand'],
  ['reparto', 'settore'],
  ['fidelity', 'fedeltà', 'loyalty', 'tessera'],
  ['carta', 'card'],
  ['punti', 'raccolta punti'],
  ['premio', 'regalo', 'omaggio'],
  ['promozione', 'offerta', 'sconto'],
  ['impostazioni', 'configurazione', 'settaggi', 'opzioni', 'preferenze'],
  ['cestino', 'eliminati', 'cancellati'],
  ['statistiche', 'report', 'analisi', 'andamento', 'numeri'],
  ['vendita', 'incasso', 'ricavi'],
  ['fattura', 'fatturazione'],
  ['fatturazione elettronica', 'sdi', 'fattura elettronica', 'e-fattura'],
  // "posta" alone is not a member: it shares its stem with "postazioni".
  ['email', 'e-mail', 'posta elettronica', 'mail'],
  ['template', 'modello'],
  ['tabacchi', 'sigarette', 'monopoli'],
  ['matricola', 'seriale', 'numero di serie'],
  ['registro attività', 'log', 'cronologia', 'storico'],
  ['sicurezza', 'password', 'accesso'],
  ['profilo', 'mio account', 'dati personali'],
  ['dealer', 'rivenditore', 'partner'],
  ['gruppo', 'cliente cloud', 'tenant'],
  ['nuovo', 'creare', 'crea', 'creo', 'aggiungere', 'inserire'],
  ['modificare', 'cambiare', 'cambio'],
  ['duplicare', 'copiare', 'clonare'],
  ['importare', 'import', 'caricare'],
  ['esportare', 'export', 'scaricare'],
  ['excel', 'xlsx', 'csv', 'foglio di calcolo'],
];

/** A piece of a text: one word or a recognized synonym phrase. */
export interface Segment {
  /** The normalized words, separated by a space. */
  readonly text: string;
  /** The stems of the words, separated by a space (the dictionary key). */
  readonly stem: string;
  /** Index of the synonym group, or -1 when the segment has none. */
  readonly group: number;
  /** How many words the segment spans (1 to `MAX_PHRASE_WORDS`). */
  readonly size: number;
}

/** Maps a stemmed word or phrase to the index of its synonym group. */
export type SynonymLookup = ReadonlyMap<string, number>;

/**
 * Builds the lookup from groups of synonyms.
 *
 * @param groups The synonym groups.
 * @returns A map from the stemmed key of every member to its group index.
 * @throws Error when two different groups contain the same stemmed member
 * or when a member has no words or more than `MAX_PHRASE_WORDS` words.
 */
export function buildSynonymLookup(groups: readonly (readonly string[])[]): SynonymLookup {
  const lookup = new Map<string, number>();
  groups.forEach((group, index) => {
    for (const member of group) {
      const words = tokenize(member);
      if (words.length === 0 || words.length > MAX_PHRASE_WORDS) {
        throw new Error(`Invalid synonym member "${member}"`);
      }
      const key = words.map(stemItalian).join(' ');
      const existing = lookup.get(key);
      if (existing !== undefined && existing !== index) {
        throw new Error(`Synonym "${member}" belongs to two groups`);
      }
      lookup.set(key, index);
    }
  });
  return lookup;
}

/** The lookup of `SYNONYM_GROUPS`. */
export const SYNONYM_LOOKUP: SynonymLookup = buildSynonymLookup(SYNONYM_GROUPS);

/**
 * Splits normalized words into segments, recognizing synonym phrases greedily
 * (longest first, left to right, without overlaps).
 *
 * @param words Normalized words.
 * @param lookup The synonym lookup, `SYNONYM_LOOKUP` by default.
 * @returns The segments, in order; words without a group are single segments
 * with `group` equal to -1.
 * @example
 * segmentWords(['punto', 'vendita']) // one segment of size 2 with a group
 */
export function segmentWords(
  words: readonly string[],
  lookup: SynonymLookup = SYNONYM_LOOKUP,
): Segment[] {
  const stems = words.map(stemItalian);
  const segments: Segment[] = [];
  let position = 0;
  while (position < words.length) {
    let size = Math.min(MAX_PHRASE_WORDS, words.length - position);
    // Size 1 always produces a segment, so the loop ends.
    for (; size > 1; size--) {
      if (lookup.has(stems.slice(position, position + size).join(' '))) {
        break;
      }
    }
    const stem = stems.slice(position, position + size).join(' ');
    segments.push({
      text: words.slice(position, position + size).join(' '),
      stem,
      group: lookup.get(stem) ?? -1,
      size,
    });
    position += size;
  }
  return segments;
}
