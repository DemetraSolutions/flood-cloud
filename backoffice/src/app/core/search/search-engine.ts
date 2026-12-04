import { detectIntents, intentOfStem, type SearchIntent } from './intents';
import { tokenize } from './normalize';
import { ITALIAN_STOPWORDS } from './stopwords';
import { stemItalian } from './stemmer';
import { segmentWords } from './synonyms';

/** The kind of an entry: it drives the intent bonus. */
export type SearchEntryKind = 'page' | 'tab' | 'create' | 'transfer';

/** An entry of the backoffice that can be found by the search. */
export interface SearchDocument {
  /** Stable id. */
  readonly id: string;
  /** Translated label shown to the user. */
  readonly label: string;
  /** Translated label of the parent menu group or page. */
  readonly parentLabel?: string;
  /** Entry-specific keywords (words or short phrases). */
  readonly keywords: readonly string[];
  readonly kind: SearchEntryKind;
  /**
   * Curated words (or synonym phrases) for which this entry is THE main destination: a query word
   * that matches one of them (same stem or same synonym group) scores above an exact label match.
   * Use sparingly, for common words with one clear destination.
   */
  readonly primaryFor?: readonly string[];
  /** Menu order, tie-breaker (lower first). */
  readonly order: number;
}

/** A search result. */
export interface SearchHit {
  readonly id: string;
  readonly score: number;
}

/** Precomputed matching data of one text field of a document. */
export interface FieldIndex {
  /** Distinct normalized words. */
  readonly words: readonly string[];
  /** Stems of the words outside multi-word synonym phrases. */
  readonly stems: ReadonlySet<string>;
  /** Synonym groups found in the field (phrases included). */
  readonly groups: ReadonlySet<number>;
}

/** A document with its precomputed fields. */
export interface IndexedDocument {
  readonly id: string;
  readonly kind: SearchEntryKind;
  readonly order: number;
  readonly labelWordCount: number;
  readonly label: FieldIndex;
  readonly keywords: FieldIndex;
  readonly parent: FieldIndex;
  readonly primary: FieldIndex;
}

/** The precomputed search index. Opaque: build it with `buildSearchIndex`. */
export interface SearchIndex {
  /** Internal data, do not rely on it. */
  readonly documents: readonly IndexedDocument[];
}

/** Points of each kind of match in one field. */
export interface FieldWeights {
  /** The query stem equals the stem of a word of the field. */
  readonly exact: number;
  /** The query word is the beginning of a word of the field. */
  readonly prefix: number;
  /** The query and the field share a synonym group. */
  readonly group: number;
  /** The query word is within the typo distance of a word of the field. */
  readonly typo: number;
}

/**
 * Weights of the score, per field. Tuned against the behaviour suite in
 * `search-engine.spec.ts`: change them only keeping that suite green.
 *
 * The label typo weight equals `MIN_SCORE` on purpose: a single-word query
 * with a typo ("prdotti") still finds the entry, while a typo alone can not
 * carry a longer query.
 */
/** Weights of the three fields of a document. */
export interface SearchWeights {
  readonly label: FieldWeights;
  readonly keywords: FieldWeights;
  readonly parent: FieldWeights;
}

export const SEARCH_WEIGHTS: SearchWeights = {
  label: { exact: 10, prefix: 7, group: 6, typo: 5 },
  keywords: { exact: 5, prefix: 4, group: 4, typo: 3 },
  parent: { exact: 3, prefix: 3, group: 3, typo: 2 },
};

/**
 * Points of a query word that matches a `primaryFor` word of an entry: one more than an exact
 * match in the label, so that the main destination of a common word comes first.
 */
export const PRIMARY_SCORE = SEARCH_WEIGHTS.label.exact + 1;

/** Added once when the kind of the entry matches an intent of the query. */
export const INTENT_BONUS = 4;

/** Entries scoring less than this (before the specificity penalty) are dropped. */
export const MIN_SCORE = 5;

/** Maximum number of results when the caller gives no limit. */
export const DEFAULT_LIMIT = 8;

/** Shortest query word that is also tried as the beginning of a word. */
export const MIN_PREFIX_LENGTH = 2;

/**
 * Subtracted from the score for every word of the label, to prefer the more
 * specific (shorter) entry among otherwise equal ones: "Contatti" before
 * "Nuovo contatto" for the query "clienti". It never decides the threshold.
 */
export const SPECIFICITY_PENALTY = 0.05;

const INTENT_KINDS: Readonly<Record<SearchIntent, readonly SearchEntryKind[]>> = {
  create: ['create'],
  list: ['page', 'tab'],
  transfer: ['transfer'],
};

const EMPTY_FIELD: FieldIndex = { words: [], stems: new Set(), groups: new Set() };

function buildField(texts: readonly string[]): FieldIndex {
  const words = new Set<string>();
  const stems = new Set<string>();
  const groups = new Set<number>();
  for (const text of texts) {
    const textWords = tokenize(text);
    for (const segment of segmentWords(textWords)) {
      for (const word of segment.text.split(' ')) {
        words.add(word);
        // Words consumed by a synonym phrase only count through the phrase group.
        if (segment.size === 1) {
          stems.add(segment.stem);
        }
      }
      if (segment.group >= 0) {
        groups.add(segment.group);
      }
    }
  }
  return { words: [...words], stems, groups };
}

/**
 * Precomputes the search index of the given documents. The index only knows
 * the documents it receives: pass only the entries visible to the user.
 *
 * @param documents The entries to index.
 * @returns The index to pass to `search`.
 */
export function buildSearchIndex(documents: readonly SearchDocument[]): SearchIndex {
  return {
    documents: documents.map((document) => ({
      id: document.id,
      kind: document.kind,
      order: document.order,
      labelWordCount: tokenize(document.label).length,
      label: buildField([document.label]),
      keywords: buildField(document.keywords),
      parent: document.parentLabel === undefined ? EMPTY_FIELD : buildField([document.parentLabel]),
      primary: document.primaryFor === undefined ? EMPTY_FIELD : buildField(document.primaryFor),
    })),
  };
}

/**
 * Levenshtein distance with an early exit.
 *
 * @param left First word.
 * @param right Second word.
 * @param max Largest distance of interest.
 * @returns The distance when it is at most `max`, otherwise `max + 1`.
 * @example
 * boundedLevenshtein('prdotti', 'prodotti', 1) // 1
 */
export function boundedLevenshtein(left: string, right: string, max: number): number {
  if (Math.abs(left.length - right.length) > max) {
    return max + 1;
  }
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    let rowMinimum = row;
    for (let column = 1; column <= right.length; column++) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      const value = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + cost,
      );
      current.push(value);
      rowMinimum = Math.min(rowMinimum, value);
    }
    if (rowMinimum > max) {
      return max + 1;
    }
    previous = current;
  }
  return Math.min(previous[right.length], max + 1);
}

/**
 * Typo tolerance for a query word: 0 below five letters, 1 from five, 2 from
 * nine.
 *
 * @param length Length of the query word.
 * @returns The largest accepted edit distance.
 */
export function typoLimit(length: number): number {
  if (length >= 9) {
    return 2;
  }
  return length >= 5 ? 1 : 0;
}

interface QueryToken {
  readonly text: string;
  readonly stem: string;
  readonly group: number;
  readonly phrase: boolean;
  readonly typoLimit: number;
  /** Whether the token takes part in the coverage (intent words do not, when the query has other words). */
  readonly counted: boolean;
}

interface AnalyzedQuery {
  readonly tokens: readonly QueryToken[];
  readonly countedTotal: number;
  readonly bonusKinds: ReadonlySet<SearchEntryKind>;
}

function analyzeQuery(query: string): AnalyzedQuery {
  const segments = segmentWords(tokenize(query)).filter(
    (segment) => segment.group >= 0 || !ITALIAN_STOPWORDS.has(segment.text),
  );
  const stems = segments.filter((segment) => segment.size === 1).map((segment) => segment.stem);
  const isIntent = (segment: { size: number; stem: string }): boolean =>
    segment.size === 1 && intentOfStem(segment.stem) !== undefined;
  const hasNouns = segments.some((segment) => !isIntent(segment));
  const tokens = segments.map((segment): QueryToken => ({
    text: segment.text,
    stem: segment.stem,
    group: segment.group,
    phrase: segment.size > 1,
    typoLimit: segment.size > 1 ? 0 : typoLimit(segment.text.length),
    counted: !hasNouns || !isIntent(segment),
  }));
  const bonusKinds = new Set<SearchEntryKind>(
    detectIntents(stems).flatMap((intent) => INTENT_KINDS[intent]),
  );
  return { tokens, countedTotal: tokens.filter((token) => token.counted).length, bonusKinds };
}

function scoreField(field: FieldIndex, token: QueryToken, weights: FieldWeights): number {
  let best = token.group >= 0 && field.groups.has(token.group) ? weights.group : 0;
  if (token.phrase) {
    return best;
  }
  if (field.stems.has(token.stem)) {
    best = Math.max(best, weights.exact);
  }
  if (
    best < weights.prefix &&
    token.text.length >= MIN_PREFIX_LENGTH &&
    field.words.some((word) => word.startsWith(token.text))
  ) {
    best = Math.max(best, weights.prefix);
  }
  if (
    best < weights.typo &&
    token.typoLimit > 0 &&
    field.words.some(
      (word) => boundedLevenshtein(token.text, word, token.typoLimit) <= token.typoLimit,
    )
  ) {
    best = weights.typo;
  }
  return best;
}

/** Whether the query word is one of the words the entry is the main destination for. */
function isPrimary(field: FieldIndex, token: QueryToken): boolean {
  return (
    (token.group >= 0 && field.groups.has(token.group)) ||
    (!token.phrase && field.stems.has(token.stem))
  );
}

interface RankedHit {
  readonly id: string;
  readonly score: number;
  readonly order: number;
}

/**
 * Searches the index.
 *
 * The query is normalized and split into words; multi-word synonym phrases are
 * recognized; stopwords are dropped. Every remaining word scores its best
 * match over label, keywords and parent label (see `SEARCH_WEIGHTS`). The
 * score of an entry is the sum, scaled by the coverage (share of the words
 * found), plus the intent bonus. Entries need a match in the label or in the
 * keywords on at least one word that is not an intent word (when the query has
 * any), and a score of at least `MIN_SCORE`.
 *
 * @param index The index built by `buildSearchIndex`.
 * @param query The text typed or spoken by the user.
 * @param limit Maximum number of results, 8 by default.
 * @param weights Weights of the fields, `SEARCH_WEIGHTS` by default (the manual uses its own).
 * @returns The hits, best first; ties are resolved by menu order, then id.
 * An empty array when nothing significant matches.
 * @example
 * search(index, 'come faccio a creare un nuovo cliente?')[0].id // 'contacts-new'
 */
export function search(
  index: SearchIndex,
  query: string,
  limit: number = DEFAULT_LIMIT,
  weights: SearchWeights = SEARCH_WEIGHTS,
): SearchHit[] {
  const { tokens, countedTotal, bonusKinds } = analyzeQuery(query);
  if (tokens.length === 0 || limit <= 0) {
    return [];
  }
  const ranked: RankedHit[] = [];
  for (const document of index.documents) {
    let sum = 0;
    let matched = 0;
    let solid = false;
    for (const token of tokens) {
      let best = Math.max(
        scoreField(document.label, token, weights.label),
        scoreField(document.keywords, token, weights.keywords),
      );
      if (isPrimary(document.primary, token)) {
        best = PRIMARY_SCORE;
      }
      const own = best > 0;
      if (!own) {
        best = scoreField(document.parent, token, weights.parent);
      }
      if (best > 0) {
        sum += best;
        if (token.counted) {
          matched++;
          solid ||= own;
        }
      }
    }
    if (!solid) {
      continue;
    }
    const coverage = matched / countedTotal;
    const score = sum * (0.5 + 0.5 * coverage) + (bonusKinds.has(document.kind) ? INTENT_BONUS : 0);
    if (score >= MIN_SCORE) {
      ranked.push({
        id: document.id,
        score: score - SPECIFICITY_PENALTY * document.labelWordCount,
        order: document.order,
      });
    }
  }
  ranked.sort(
    (left, right) =>
      right.score - left.score || left.order - right.order || (left.id < right.id ? -1 : 1),
  );
  return ranked.slice(0, limit).map(({ id, score }) => ({ id, score }));
}
