import { httpResource } from '@angular/common/http';
import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { LinkButton } from '../../shared/ui/button/link-button';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { Icon } from '../../shared/ui/icon/icon';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { ManualBlocks } from './manual-blocks';
import { ManualNav } from './manual-nav';
import { ManualToc } from './manual-toc';
import { visibleBlocks } from './manual-visibility';
import { ManualService } from './manual.service';
import { ManualChapter } from './manual.types';

/**
 * The user manual (`/manual` and `/manual/:chapterId`, with the section in the URL fragment):
 * the chapter index on the left (a toggle on small screens), the chapter in the middle, "In
 * questa pagina" on the right on wide screens, and the previous and next chapters at the bottom.
 *
 * What the user may read is decided by {@link ManualService} (the same rule as the global
 * search). A chapter that is hidden and one that does not exist show the same "not found"
 * panel, and the file of a hidden chapter is never requested. The blocks are drawn by templates
 * (no HTML is ever inserted).
 */
@Component({
  selector: 'fc-manual-page',
  imports: [
    EmptyState,
    ErrorState,
    Icon,
    LinkButton,
    ManualBlocks,
    ManualNav,
    ManualToc,
    RouterLink,
    Skeleton,
    TPipe,
  ],
  templateUrl: './manual-page.html',
  styleUrl: './manual-page.css',
})
export class ManualPage {
  protected readonly manual = inject(ManualService);
  private readonly i18n = inject(I18nService);

  /** Chapter id of the URL (`/manual/:chapterId`); the first visible chapter when absent. */
  readonly chapterId = input<string | undefined>(undefined);

  /** The chapter to show: a visible one, the first when the URL names none; `undefined` is "not found". */
  protected readonly selected = computed(() => {
    const id = this.chapterId();
    return id === undefined ? this.manual.order()[0] : this.manual.chapter(id);
  });

  /** The chapter file, read on demand, only for a chapter of the index the user may read. */
  protected readonly chapterResource = httpResource<ManualChapter>(() => {
    const chapter = this.selected();
    return chapter === undefined ? undefined : this.manual.chapterUrl(chapter);
  });

  /** The blocks of the chapter the user may read, once the file is loaded. */
  protected readonly blocks = computed(() => {
    const chapter = this.selected();
    return chapter === undefined || !this.chapterResource.hasValue()
      ? undefined
      : visibleBlocks(this.chapterResource.value().blocks, this.manual.sectionIds(chapter));
  });

  /** "In questa pagina". */
  protected readonly sections = computed(() => {
    const chapter = this.selected();
    return chapter === undefined ? [] : this.manual.tableOfContents(chapter);
  });

  /** The chapters before and after the open one, in reading order. */
  protected readonly neighbours = computed(() => {
    const order = this.manual.order();
    const position = order.findIndex((chapter) => chapter.id === this.selected()?.id);
    return { previous: order[position - 1], next: order[position + 1] };
  });

  /** Whether the chapter index is open (small screens only; closes when a chapter opens). */
  protected readonly navOpen = linkedSignal<string | undefined, boolean>({
    source: () => this.selected()?.id,
    computation: () => false,
  });

  protected readonly title = computed(() => this.i18n.t('ERRORS.GENERIC.TITLE'));
  protected readonly message = computed(() => this.i18n.t('ERRORS.GENERIC.MESSAGE'));

  private readonly fragment = toSignal(inject(ActivatedRoute).fragment, { initialValue: null });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Id of the chapter drawn, once its blocks are there (it does not change when only visibility does). */
  private readonly drawn = computed(() =>
    this.blocks() === undefined ? undefined : this.selected()?.id,
  );

  constructor() {
    // The index is read on the first visit of the manual (or by the search), not at startup.
    this.manual.request();
    // Scrolls to the section of the URL fragment (or to the top of a new chapter) once drawn, and
    // again on a click on a link to a section, also when the URL stays the same.
    afterRenderEffect(() => {
      this.manual.jumps();
      const fragment = this.fragment();
      if (this.drawn() === undefined) {
        return;
      }
      // The chapter is drawn: its article is in the page.
      const root = this.host.nativeElement.querySelector('article')!;
      const target =
        fragment === null
          ? root.querySelector('h1')
          : [...root.querySelectorAll<HTMLElement>('h2, h3, h4')].find((h) => h.id === fragment);
      target?.scrollIntoView();
      if (fragment !== null) {
        target?.focus({ preventScroll: true });
      }
    });
  }

  /** Toggles the chapter index on small screens. */
  protected toggleNav(): void {
    this.navOpen.update((open) => !open);
  }
}
