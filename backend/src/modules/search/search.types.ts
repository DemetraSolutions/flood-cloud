/** The types of data the global search looks into, in the fixed order the answer lists them: the ones of a group, then the ones across groups (`companies`, `places` and `users` are in both). */
export const SEARCH_TYPES = Object.freeze(['products', 'contacts', 'fidelityCards', 'companies', 'places', 'users', 'groups', 'dealers'] as const);

/** A type of data the global search looks into. */
export type SearchType = (typeof SEARCH_TYPES)[number];

/** How a record was found: by one of its codes (exactly) or by its name. */
export type SearchMatch = 'code' | 'name';

/**
 * One record of the answer. Only what the list of its type shows: the id, a title that is never empty, one secondary text, how it was found, and (for the products and for what is found across groups) what the
 * backoffice needs to build the link.
 */
export interface SearchItem {
  /** Id of the record, hexadecimal. */
  readonly id: string;
  /** The group of the record, for the companies, places and users found across groups (`null` for a user of the platform). Absent in the search of one group and for groups and dealers. */
  readonly groupId?: string | null;
  /** The display name; when the record has none, its code, and in the end its id. Never empty. */
  readonly title: string;
  /** One secondary text (a code, the city, the user name, the holder of a card), or `null`. */
  readonly subtitle: string | null;
  readonly match: SearchMatch;
  /** The family of a product (`products`, `services`, `tgm`, `modifiers`), which decides the page of its link. Only for the products. */
  readonly family?: 'products' | 'services' | 'tgm' | 'modifiers';
}

/** The records of one type: at most five, and whether a sixth exists. */
export interface SearchSection {
  readonly type: SearchType;
  /** `true` when there are more records than the ones shown. */
  readonly more: boolean;
  /** At least one, at most five. */
  readonly items: readonly SearchItem[];
}

/** The answer of the global search. */
export interface SearchResult {
  /** Only the types that were searched (the caller may read them) and have at least one record, in the fixed order of {@link SEARCH_TYPES}. */
  readonly sections: readonly SearchSection[];
  /** The types whose query went over the time limit: they are missing from `sections` (and may have records). Empty when the answer is complete. */
  readonly partial: readonly SearchType[];
}
