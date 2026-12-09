/** Types of record the data search can return, in the order the backend gives them. */
export const DATA_SEARCH_TYPES = [
  'products',
  'contacts',
  'fidelityCards',
  'companies',
  'places',
  'users',
  'groups',
  'dealers',
] as const;

/** A type of record of the data search. */
export type DataSearchType = (typeof DATA_SEARCH_TYPES)[number];

/** Product families the answer carries on product items. */
export type DataSearchFamily = 'products' | 'services' | 'tgm' | 'modifiers';

/** One record found. Only these fields exist: the backend never sends anything else. */
export interface DataSearchItem {
  readonly id: string;
  /** Main text (the name; the code when the record has no name). Shown as plain text only. */
  readonly title: string;
  /** Secondary text (code, city, VAT number…), `null` when there is none. */
  readonly subtitle: string | null;
  readonly match: 'code' | 'name';
  /** Family of a product. */
  readonly family?: DataSearchFamily;
  /** Group of a record found across groups (`null` for a platform user). */
  readonly groupId?: string | null;
}

/** The records of one type (at most five). */
export interface DataSearchSection {
  readonly type: DataSearchType;
  /** Whether more records than the ones listed exist. */
  readonly more: boolean;
  readonly items: readonly DataSearchItem[];
}

/** Body (`data`) of `GET /v1/groups/{groupId}/search` and `GET /v1/search`. */
export interface DataSearchAnswer {
  readonly sections: readonly DataSearchSection[];
  /** Types that ran out of time (absent from `sections`). */
  readonly partial: readonly string[];
}

/** Where the data search is. */
export type DataSearchStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Why a data search failed: too many searches (`429`) or anything else. */
export type DataSearchFailure = 'rateLimited' | 'failed';

/** What the panel shows of the data search of the moment. */
export interface DataSearchView {
  readonly status: DataSearchStatus;
  readonly sections: readonly DataSearchSection[];
  /** Whether some types did not answer in time. */
  readonly partial: boolean;
  /** Set while `status` is `error`. */
  readonly failure: DataSearchFailure | null;
}
