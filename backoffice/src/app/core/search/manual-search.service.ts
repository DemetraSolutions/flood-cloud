import { httpResource } from '@angular/common/http';
import { computed, effect, ErrorHandler, inject, Service, signal } from '@angular/core';
import { MANUAL_PATH, ManualService } from '../../features/manual/manual.service';
import { ManualSearchCorpus, ManualSearchRecord } from '../../features/manual/manual.types';
import {
  buildSearchIndex,
  search,
  SEARCH_WEIGHTS,
  SearchDocument,
  SearchIndex,
  SearchWeights,
} from './search-engine';

/**
 * Weights of the search in the manual. The text of a section is long and says many things, so in
 * it only whole words (and synonyms) count, and less than in the title: the title says what the
 * section is about. Tuned against the golden queries of the manual (`manual-search-golden.spec.ts`).
 */
export const MANUAL_WEIGHTS: SearchWeights = {
  label: SEARCH_WEIGHTS.label,
  keywords: { exact: 3, prefix: 0, group: 2, typo: 0 },
  parent: SEARCH_WEIGHTS.parent,
};

/** A result of the search in the manual: a section (or the introduction of a chapter). */
export interface ManualSearchResult {
  /** Title of the section; for an introduction, the title of the chapter. */
  readonly label: string;
  /** Title of the chapter, for a section (an introduction is the chapter itself). */
  readonly parentLabel?: string;
  /** Id of the chapter. */
  readonly chapter: string;
  /** Id of the section, absent for the introduction of a chapter. */
  readonly section?: string;
}

/**
 * The "Manuale" source of the global search: the text of the sections of the user manual, found
 * with the same engine as the functions.
 *
 * The corpus (`/manual/search.json`) is read once, the first time the search panel asks for it
 * ({@link request}); until it is there the search simply has no manual results. What the user
 * may read is decided by the rules of the manual page, with the same functions
 * ({@link ManualService}: the visible chapters of the index and, in each, the visible sections),
 * BEFORE the engine builds its index. A chapter or section the user may not read never reaches
 * the engine, so no query, not even the exact title or text of a hidden section, can reveal it.
 *
 * A failed load is reported to the application error handler and otherwise ignored: the search
 * goes on with the functions alone. The handler gets a fixed message, never the text typed.
 */
@Service()
export class ManualSearchService {
  private readonly manual = inject(ManualService);
  private readonly errors = inject(ErrorHandler);
  private readonly requested = signal(false);

  private readonly corpus = httpResource<ManualSearchCorpus>(() =>
    this.requested() ? `${MANUAL_PATH}/search.json` : undefined,
  );

  /** The records the user may read, in corpus order. */
  private readonly records = computed<readonly ManualSearchRecord[]>(() => {
    if (!this.corpus.hasValue()) {
      return [];
    }
    const sections = new Map(
      this.manual.chapters().map((chapter) => [chapter.id, this.manual.sectionIds(chapter)]),
    );
    return this.corpus
      .value()
      .records.filter(
        ({ chapter, section }) =>
          sections.has(chapter) && (section === undefined || sections.get(chapter)!.has(section)),
      );
  });

  private readonly index = computed<SearchIndex>(() =>
    buildSearchIndex(
      this.records().map((record, position): SearchDocument => ({
        id: String(position),
        label: record.title,
        ...(record.section === undefined ? {} : { parentLabel: record.chapterTitle }),
        keywords: record.text === '' ? [] : [record.text],
        kind: 'page',
        order: position,
      })),
    ),
  );

  constructor() {
    effect(() => {
      const failure = this.corpus.error();
      if (failure !== undefined) {
        this.errors.handleError(
          new Error('The manual search corpus could not be loaded', { cause: failure }),
        );
      }
    });
  }

  /**
   * Starts reading the corpus and the index of the manual that says what of it the user may read
   * (once: later calls do nothing).
   */
  request(): void {
    this.manual.request();
    this.requested.set(true);
  }

  /**
   * Searches the sections of the manual the user may read.
   *
   * @param query What the user typed or said.
   * @param limit Maximum number of results.
   * @returns The results, best first; empty while the corpus is not there or on a failure.
   */
  search(query: string, limit: number): ManualSearchResult[] {
    const records = this.records();
    return search(this.index(), query, limit, MANUAL_WEIGHTS).map(({ id }) => {
      const record = records[Number(id)];
      return {
        label: record.title,
        ...(record.section === undefined
          ? {}
          : { parentLabel: record.chapterTitle, section: record.section }),
        chapter: record.chapter,
      };
    });
  }
}
