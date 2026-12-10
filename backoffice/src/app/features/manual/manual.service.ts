import { httpResource } from '@angular/common/http';
import { computed, inject, Service, signal } from '@angular/core';
import { SearchIndexService } from '../../core/search/search-index.service';
import { chapterTree, readingOrder, visibleChapters, visibleSectionIds } from './manual-visibility';
import {
  ManualChapterMeta,
  ManualIndex,
  ManualLinkTarget,
  ManualSectionMeta,
} from './manual.types';

/** Where a link of the manual leads, ready for `routerLink`. */
export interface ManualHref {
  /** Router link. */
  readonly link: string;
  /** Query parameters of the link (empty when none). */
  readonly queryParams: Readonly<Record<string, string>>;
  /** Fragment (the section of a chapter), when the link has one. */
  readonly fragment: string | undefined;
}

/** Path of the manual JSON files, served as static files like the dictionaries. */
export const MANUAL_PATH = '/manual';

/**
 * The user manual: the chapter index, read once, and what of it the current user may read.
 *
 * The index is not read with the application: it is read the first time something asks for it
 * ({@link request}: the manual page, or the global search when its panel opens). Until then the
 * manual has no chapters, and it is neither failed nor shown as loaded.
 *
 * Visibility follows the global search: a chapter or section that explains search entries is
 * shown only if the user can use at least one of them (`SearchIndexService.manualEntryIds()`, the
 * permissions, role, features and working group of the moment, with the conditions that only the
 * manual uses, such as the right to change what a page shows), and what the user may not see
 * leaves no trace: not in the index, not in the page contents and not as a link. Everything is
 * derived from signals, so a change of permissions or working group updates the manual in place.
 */
@Service()
export class ManualService {
  private readonly search = inject(SearchIndexService);
  private readonly requested = signal(false);
  private readonly indexResource = httpResource<ManualIndex>(() =>
    this.requested() ? `${MANUAL_PATH}/index.json` : undefined,
  );

  private readonly index = computed(() =>
    this.indexResource.hasValue() ? this.indexResource.value() : undefined,
  );
  private readonly visibleEntryIds = this.search.manualEntryIds;

  /** Whether the index is being read. */
  readonly loading = computed(() => this.index() === undefined && !this.failed());
  /** Whether reading the index failed. */
  readonly failed = computed(() => this.indexResource.error() !== undefined);

  /** The chapters the user may read, in reading order. */
  readonly chapters = computed(() =>
    visibleChapters(this.index()?.chapters ?? [], this.visibleEntryIds()),
  );
  /** The visible chapters as a tree (top level chapters with their children). */
  readonly tree = computed(() => chapterTree(this.chapters()));
  /** The visible chapters in the order of the previous and next links. */
  readonly order = computed(() => readingOrder(this.tree()));

  private readonly jumpCount = signal(0);
  /** Counts the clicks on links to a section: it makes the page scroll again to the same section. */
  readonly jumps = this.jumpCount.asReadonly();

  /** Starts reading the index (once: later calls do nothing). */
  request(): void {
    this.requested.set(true);
  }

  /** Reads the index again after a failure. */
  reload(): void {
    this.indexResource.reload();
  }

  /**
   * A visible chapter by id. A chapter that is hidden and one that does not exist give the same
   * answer, and the id of the URL is never used to build a request: only ids of the index are.
   *
   * @param id Chapter id (from the URL).
   * @returns The chapter, or `undefined` when there is none for the user.
   */
  chapter(id: string): ManualChapterMeta | undefined {
    return this.chapters().find((chapter) => chapter.id === id);
  }

  /**
   * URL of the file of a visible chapter.
   *
   * @param chapter A chapter of the index.
   */
  chapterUrl(chapter: ManualChapterMeta): string {
    return `${MANUAL_PATH}/${chapter.id}.json`;
  }

  /**
   * The ids of the sections of a chapter the user may read (a hidden section hides the ones under it).
   *
   * @param chapter A chapter of the index.
   */
  sectionIds(chapter: ManualChapterMeta): ReadonlySet<string> {
    return visibleSectionIds(chapter.sections, this.visibleEntryIds());
  }

  /**
   * The sections of a chapter that go in "In questa pagina": the visible ones of levels 2 and 3.
   *
   * @param chapter A visible chapter.
   */
  tableOfContents(chapter: ManualChapterMeta): ManualSectionMeta[] {
    const visible = this.sectionIds(chapter);
    return chapter.sections.filter((s) => s.level < 4 && visible.has(s.id));
  }

  /**
   * Resolves a link of the manual. A link to a chapter, a section or a search entry that the
   * user may not see resolves to nothing, and the page shows its text without a link.
   *
   * @param target Target of the link.
   * @returns Where the link leads, or `undefined` to draw the text only.
   */
  resolve(target: ManualLinkTarget): ManualHref | undefined {
    if (target.kind === 'entry') {
      const result = this.search.resolve(target.entry);
      return result === undefined
        ? undefined
        : { link: result.link, queryParams: result.queryParams, fragment: undefined };
    }
    const chapter = this.chapter(target.chapter);
    if (chapter === undefined) {
      return undefined;
    }
    if (target.section !== undefined && !this.sectionIds(chapter).has(target.section)) {
      return undefined;
    }
    return { link: `${MANUAL_PATH}/${chapter.id}`, queryParams: {}, fragment: target.section };
  }

  /** Registers a click on a link to a section, so that the page scrolls to it even when the URL is the same. */
  jump(): void {
    this.jumpCount.update((count) => count + 1);
  }
}
