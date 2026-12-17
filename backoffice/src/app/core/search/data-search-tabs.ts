import { COMPANY_SECTIONS, COMPANY_TAB_RULES } from '../../features/companies/company.types';
import { CONTACT_SECTIONS, CONTACT_TAB_RULES } from '../../features/contacts/contact.types';
import { PLACE_TAB_RULES, PLACE_TABS } from '../../features/places/place-nav';
import {
  PRODUCT_SECTIONS,
  PRODUCT_TAB_RULES,
  ProductFamily,
} from '../../features/products/product.types';
import { USER_SECTIONS, USER_TAB_RULES } from '../../features/users/user.types';
import { TabRule } from '../groups/tab-rule';
import { AccessConditions } from '../layout/menu';
import { DataSearchType } from './data-search.types';
import { normalizeText, tokenize } from './normalize';
import { SEARCH_ENTRIES, tabConditions } from './search-entries';
import { stemItalian } from './stemmer';
import { ITALIAN_STOPWORDS } from './stopwords';

/** The types of record whose page has tabs. */
export const TABBED_TYPES = ['places', 'companies', 'contacts', 'products', 'users'] as const;

/** A type of record whose page has tabs. */
export type TabbedType = (typeof TABBED_TYPES)[number];

/** Most significant (non stop) words of a keyword used as a tab phrase: questions are left out. */
export const MAX_PHRASE_WORDS = 2;

/** Most words, stop words included, of a keyword used as a tab phrase ("orari di apertura"). */
export const MAX_PHRASE_TOKENS = 3;

/** Query parameter the record pages without a route per tab (contacts, products, users) read. */
export const RECORD_TAB_PARAM = 'tab';

/**
 * The products tabs a family does not have, whatever the user may see: the services have no
 * barcodes, stations, stock, suppliers or shipping; the modifiers have no variants or stations.
 * It is what the product page hides by the type of the product.
 */
export const PRODUCT_TABS_OFF: Readonly<Record<ProductFamily, readonly string[]>> = {
  products: [],
  services: ['barcodes', 'stations', 'stock', 'tracking', 'suppliers', 'shipping'],
  modifiers: ['variants', 'stations'],
  tgm: [],
};

/** A tab of a record page the search can open. */
export interface TabDefinition {
  readonly type: TabbedType;
  /** Identifier of the tab (the one of the page). */
  readonly id: string;
  /** Dictionary key of the name of the tab. */
  readonly labelKey: string;
  /** Curated keywords of the tab (the same of the search of the functions). */
  readonly keywords: readonly string[];
  /** What the tab needs besides the permission of the page (the rule table of the page). */
  readonly conditions: AccessConditions;
  /** Child route below the record, for the pages whose tabs are routes (places, companies). */
  readonly path?: string;
}

const ENTRY_BY_ID: ReadonlyMap<string, (typeof SEARCH_ENTRIES)[number]> = new Map(
  SEARCH_ENTRIES.map((entry) => [entry.id, entry]),
);

/** A tab of a record page, with the labels and keywords of its entry of the search. */
function define(
  type: TabbedType,
  entryId: string,
  id: string,
  rules: Readonly<Record<string, TabRule | undefined>>,
  path?: string,
): TabDefinition {
  const entry = ENTRY_BY_ID.get(entryId)!;
  return {
    type,
    id,
    labelKey: entry.labelKey,
    keywords: entry.keywords,
    conditions: tabConditions(rules, id),
    ...(path === undefined ? {} : { path }),
  };
}

/**
 * Every tab the data search can open, by type: the ones of the record pages (the general one is
 * the record itself), with their rules, labels and keywords taken from the same definitions as the
 * pages and the search of the functions.
 */
export const TAB_DEFINITIONS: Readonly<Record<TabbedType, readonly TabDefinition[]>> = {
  places: PLACE_TABS.filter((tab) => tab.id !== 'general').map((tab) =>
    define('places', `place-tab-${tab.id}`, tab.id, PLACE_TAB_RULES, tab.path),
  ),
  companies: COMPANY_SECTIONS.filter((section) => section.id !== 'general').map((section) =>
    define('companies', `company-tab-${section.id}`, section.id, COMPANY_TAB_RULES, section.path),
  ),
  contacts: CONTACT_SECTIONS.filter((id) => id !== 'general').map((id) =>
    define('contacts', `contact-tab-${id}`, id, CONTACT_TAB_RULES),
  ),
  products: PRODUCT_SECTIONS.filter((id) => id !== 'general').map((id) =>
    define('products', `product-tab-${id}`, id, PRODUCT_TAB_RULES),
  ),
  users: USER_SECTIONS.filter((id) => id !== 'profile').map((id) =>
    define('users', `user-tab-${id}`, id, USER_TAB_RULES),
  ),
};

/** One tab a phrase names (a phrase that names two tabs of one type gives the first one). */
export interface TabHit {
  readonly type: TabbedType;
  readonly id: string;
}

/** The phrases the user can type to name a tab, by stemmed words. */
export interface TabCatalog {
  /** Tabs named by a phrase (words normalized and stemmed, joined by a space). */
  readonly phrases: ReadonlyMap<string, readonly TabHit[]>;
  /** Most words of any phrase. */
  readonly maxWords: number;
}

/** Whether a curated keyword is short enough to be typed after a record name (not a question). */
function isShortPhrase(keyword: string): boolean {
  const words = tokenize(keyword);
  return (
    words.length <= MAX_PHRASE_TOKENS &&
    words.filter((word) => !ITALIAN_STOPWORDS.has(word)).length <= MAX_PHRASE_WORDS
  );
}

/** The words of a text normalized and stemmed, joined by a space (the key of a phrase). */
function stemKey(text: string): string {
  return tokenize(text).map(stemItalian).join(' ');
}

/**
 * Builds the phrases that name a tab: its label (in the language of the dictionary) and the
 * short keywords (at most {@link MAX_PHRASE_WORDS} significant words) of its entry of the search.
 * Words are compared normalized (case, accents, punctuation) and stemmed, so "deposito" and
 * "depositi" are one phrase.
 *
 * @param label Translates a dictionary key.
 * @returns The catalog of phrases.
 */
export function buildTabCatalog(label: (key: string) => string): TabCatalog {
  const phrases = new Map<string, TabHit[]>();
  let maxWords = 0;
  for (const type of TABBED_TYPES) {
    for (const tab of TAB_DEFINITIONS[type]) {
      const candidates = [label(tab.labelKey), ...tab.keywords.filter(isShortPhrase)];
      for (const candidate of candidates) {
        const key = stemKey(candidate);
        phrases.set(key, [...(phrases.get(key) ?? []), { type, id: tab.id }]);
        maxWords = Math.max(maxWords, key.split(' ').length);
      }
    }
  }
  return { phrases, maxWords };
}

/** What a text with a tab phrase is made of. */
export interface TabSplit {
  /** The text of the record, to search: the typed text without the phrase. */
  readonly remainder: string;
  /** The tab each type names, for the types the phrase names a tab of. */
  readonly tabs: Readonly<Partial<Record<TabbedType, string>>>;
}

/** A word of the typed text with its normalized and stemmed form. */
interface Word {
  readonly text: string;
  readonly key: string;
  /** Whether the word is a stop word ("di", "del"…). */
  readonly stop: boolean;
}

/**
 * Splits a typed text into the record text and a tab phrase found at its END or at its START:
 * "bar centrale depositi" is the record "bar centrale" and the tab "Depositi". The longest phrase
 * wins and, at the same length, the one at the end. A phrase in the middle, a text that IS a tab
 * name ("depositi") and a remainder shorter than the search accepts are no split: the text is
 * searched as it is. Stop words next to the phrase leave with it ("depositi del bar centrale").
 *
 * @param text What the user typed.
 * @param catalog The phrases of the tabs.
 * @param minLength Fewest characters the remainder must have to be searched.
 * @returns The record text and the tabs, or `null` when there is no tab phrase to use.
 */
export function splitTabPhrase(
  text: string,
  catalog: TabCatalog,
  minLength: number,
): TabSplit | null {
  const words: Word[] = text
    .trim()
    .split(/\s+/)
    .map((word) => ({
      text: word,
      key: stemKey(word),
      stop: ITALIAN_STOPWORDS.has(normalizeText(word)),
    }))
    .filter((word) => word.key !== '');
  for (let length = Math.min(words.length, catalog.maxWords); length >= 1; length--) {
    for (const atEnd of [true, false]) {
      const phrase = atEnd ? words.slice(words.length - length) : words.slice(0, length);
      const hits = catalog.phrases.get(phrase.map((word) => word.key).join(' '));
      if (hits === undefined) {
        continue;
      }
      if (length === words.length) {
        // The text is the name of a tab: the search of the functions answers it.
        return null;
      }
      const rest = atEnd ? words.slice(0, words.length - length) : words.slice(length);
      const remainder = trimStops(rest, atEnd)
        .map((word) => word.text)
        .join(' ');
      if (remainder.length >= minLength) {
        return {
          remainder,
          tabs: Object.fromEntries([...hits].reverse().map((hit) => [hit.type, hit.id])),
        };
      }
    }
  }
  return null;
}

/** Drops the stop words on the side the phrase was ("bar centrale di" before "depositi"). */
function trimStops(words: readonly Word[], atEnd: boolean): readonly Word[] {
  let kept = words;
  while (kept.length > 0 && kept[atEnd ? kept.length - 1 : 0].stop) {
    kept = atEnd ? kept.slice(0, -1) : kept.slice(1);
  }
  return kept;
}
