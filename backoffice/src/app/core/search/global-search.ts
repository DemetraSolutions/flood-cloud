import { DOCUMENT } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { I18nService } from '../i18n/i18n.service';
import { TPipe } from '../i18n/t-pipe';
import { Icon } from '../../shared/ui/icon/icon';
import { IconButton } from '../../shared/ui/icon-button/icon-button';
import { IconName } from '../../shared/ui/icon/icons';
import { uniqueId } from '../../shared/ui/unique-id';
import { ManualService } from '../../features/manual/manual.service';
import { ManualSearchService } from './manual-search.service';
import { SearchLauncher } from './search-launcher';
import { PARENT_SEPARATOR, SearchIndexService } from './search-index.service';

/** Most results of the section of the functions. */
export const FUNCTIONS_LIMIT = 6;

/** Most results of the section of the manual. */
export const MANUAL_LIMIT = 5;

/** An option of the list, whatever its section: where it leads and how it is drawn. */
export interface SearchOptionItem {
  /** Place in the whole list (the sections are one sequence for the keyboard). */
  readonly index: number;
  /** Id of the option element. */
  readonly id: string;
  readonly label: string;
  /** Translated path to the option (menu group, chapter). */
  readonly parentLabel?: string;
  /** Translated note on where the function is. */
  readonly hint?: string;
  readonly icon: IconName;
  /** Router link. */
  readonly link: string;
  readonly queryParams: Readonly<Record<string, string>>;
  /** Fragment of the link (the section of a chapter of the manual). */
  readonly fragment?: string;
  /** Whether the option is a section of the manual. */
  readonly manual: boolean;
}

/** A titled group of results. */
export interface SearchSection {
  /** Dictionary key of the heading. */
  readonly sectionKey: string;
  readonly options: readonly SearchOptionItem[];
}

/**
 * The global search panel: a modal dialog with a combobox (ARIA 1.2) and a grouped list of
 * results, opened through {@link SearchLauncher}. It has two sections, "Funzioni" (at most six)
 * and "Manuale" (at most five), searched with the same engine and ONE sequence for the keyboard.
 * Both sources leave out whatever the user cannot use ({@link SearchIndexService} and
 * {@link ManualSearchService}) and the panel shows nothing else: no counts or hints about hidden
 * items. The manual corpus is read the first time the panel opens; while it loads, or if it
 * fails, only the functions show.
 *
 * It is lazy-loaded (`@defer` in the shell) because the index imports the page constants of
 * the whole backoffice, which must not weigh on the initial bundle.
 *
 * Privacy: the text typed is never stored (no storage, no URL) and is cleared whenever the
 * panel closes. Keys: arrows (wrapping), Enter; Escape and a click outside close.
 */
@Component({
  selector: 'fc-global-search',
  imports: [Icon, IconButton, TPipe],
  templateUrl: './global-search.html',
  styleUrl: './global-search.css',
})
export class GlobalSearch {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly index = inject(SearchIndexService);
  private readonly manualSearch = inject(ManualSearchService);
  private readonly manual = inject(ManualService);
  private readonly i18n = inject(I18nService);
  protected readonly launcher = inject(SearchLauncher);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private opener: HTMLElement | null = null;

  protected readonly baseId = uniqueId('fc-global-search');
  protected readonly listId = `${this.baseId}-list`;
  protected readonly helpId = `${this.baseId}-help`;

  /** The text typed; lives only while the panel is open. */
  protected readonly query = signal('');
  private readonly trimmed = computed(() => this.query().trim());

  /** The options of both sections, in the order of the keyboard sequence. */
  private readonly options = computed<readonly SearchOptionItem[]>(() => {
    const text = this.trimmed();
    if (text === '') {
      return [];
    }
    const functions = this.index.search(text, FUNCTIONS_LIMIT).map((result) => ({
      label: result.label,
      ...(result.parentLabel === undefined ? {} : { parentLabel: result.parentLabel }),
      ...(result.hint === undefined ? {} : { hint: result.hint }),
      icon: result.icon,
      link: result.link,
      queryParams: result.queryParams,
      manual: false,
    }));
    const manualPath = this.i18n.t('SEARCH.BOX.SECTION.MANUAL');
    const sections = this.manualSearch.search(text, MANUAL_LIMIT).map((result) => ({
      label: result.label,
      parentLabel:
        result.parentLabel === undefined
          ? manualPath
          : `${manualPath}${PARENT_SEPARATOR}${result.parentLabel}`,
      icon: 'book' as const,
      link: `/manual/${result.chapter}`,
      queryParams: {},
      ...(result.section === undefined ? {} : { fragment: result.section }),
      manual: true,
    }));
    return [...functions, ...sections].map((option, index) => ({
      ...option,
      index,
      id: `${this.baseId}-option-${index}`,
    }));
  });

  /** Results grouped by section; a section with no results is not shown. */
  protected readonly sections = computed<readonly SearchSection[]>(() => {
    const options = this.options();
    return [
      { sectionKey: 'SEARCH.BOX.SECTION.FUNCTIONS', options: options.filter((o) => !o.manual) },
      { sectionKey: 'SEARCH.BOX.SECTION.MANUAL', options: options.filter((o) => o.manual) },
    ].filter((section) => section.options.length > 0);
  });

  private readonly total = computed(() => this.options().length);

  /** Highlighted option: the first one whenever the results change. */
  protected readonly active = linkedSignal<readonly SearchOptionItem[], number>({
    source: this.options,
    computation: () => 0,
  });

  protected readonly activeId = computed(() =>
    this.total() > 0 ? `${this.baseId}-option-${this.active()}` : null,
  );

  protected readonly state = computed<'help' | 'empty' | 'results'>(() => {
    if (this.trimmed() === '') {
      return 'help';
    }
    return this.total() === 0 ? 'empty' : 'results';
  });

  /** Text of the polite live region. */
  protected readonly announcement = computed(() => {
    switch (this.state()) {
      case 'help':
        return '';
      case 'empty':
        return this.i18n.t('SEARCH.BOX.RESULTS_NONE');
      default:
        return this.i18n.t(
          this.total() === 1 ? 'SEARCH.BOX.RESULTS_ONE' : 'SEARCH.BOX.RESULTS_OTHER',
          { count: this.total() },
        );
    }
  });

  constructor() {
    effect(() => {
      const open = this.launcher.isOpen();
      // Asking again while open brings the focus back to the field.
      this.launcher.focusRequests();
      const dialog = this.dialog();
      if (open) {
        if (!dialog.open) {
          this.opener = this.document.activeElement as HTMLElement | null;
          dialog.showModal();
          // The manual is read the first time the panel opens, not before.
          this.manualSearch.request();
        }
        this.host.nativeElement.querySelector<HTMLInputElement>('input')!.focus();
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  protected onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const total = this.total();
    if (total === 0) {
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.move((this.active() + 1) % total);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.move((this.active() - 1 + total) % total);
        break;
      case 'Enter':
        event.preventDefault();
        this.choose(this.active());
        break;
    }
  }

  /** A click on the dialog itself (not on its panel) is a click on the backdrop. */
  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog()) {
      this.launcher.close();
    }
  }

  /** Whatever closed the dialog (Escape, backdrop, button, sign-out): forget the text, return the focus. */
  protected onClose(): void {
    this.query.set('');
    this.launcher.close();
    this.opener?.focus();
    this.opener = null;
  }

  /** Opens the option at a position of the list, then closes the panel. */
  protected choose(index: number): void {
    const option = this.options()[index]!;
    void this.router.navigate([option.link], {
      queryParams: option.queryParams,
      ...(option.fragment === undefined ? {} : { fragment: option.fragment }),
    });
    if (option.manual) {
      // The manual scrolls to the section again, also when the URL is already this one.
      this.manual.jump();
    }
    this.launcher.close();
  }

  private dialog(): HTMLDialogElement {
    return this.host.nativeElement.querySelector('dialog')!;
  }

  private move(index: number): void {
    this.active.set(index);
    this.document
      .getElementById(`${this.baseId}-option-${index}`)!
      .scrollIntoView({ block: 'nearest' });
  }
}
