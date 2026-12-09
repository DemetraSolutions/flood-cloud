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
import { Router, RouterLink } from '@angular/router';
import { I18nService } from '../i18n/i18n.service';
import { TPipe } from '../i18n/t-pipe';
import { QUICK_HELP } from '../help/quick-help';
import { InfoContent } from '../../shared/ui/info-tooltip/info-content';
import { Icon } from '../../shared/ui/icon/icon';
import { IconButton } from '../../shared/ui/icon-button/icon-button';
import { IconName } from '../../shared/ui/icon/icons';
import { uniqueId } from '../../shared/ui/unique-id';
import { ManualService } from '../../features/manual/manual.service';
import { ManualSearchService } from './manual-search.service';
import { DATA_SECTION_KEYS, dataIcon, resolveDataLink, seeAllLink } from './data-search-links';
import { DataSearchService } from './data-search.service';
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
  /** What the option is, whatever its place in the list: how the highlight follows it. */
  readonly key: string;
  /** Dictionary key of the heading of the section the option belongs to. */
  readonly sectionKey: string;
  readonly label: string;
  /** Secondary text of a record of the data (code, city…): plain text, never HTML. */
  readonly subtitle?: string;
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

/** An option before its place in the list is known. */
type OptionDraft = Omit<SearchOptionItem, 'index' | 'id' | 'key'>;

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
  imports: [Icon, IconButton, InfoContent, RouterLink, TPipe],
  templateUrl: './global-search.html',
  styleUrl: './global-search.css',
})
export class GlobalSearch {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly index = inject(SearchIndexService);
  private readonly manualSearch = inject(ManualSearchService);
  private readonly manual = inject(ManualService);
  private readonly data = inject(DataSearchService);
  private readonly i18n = inject(I18nService);
  protected readonly launcher = inject(SearchLauncher);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private opener: HTMLElement | null = null;

  protected readonly baseId = uniqueId('fc-global-search');
  protected readonly listId = `${this.baseId}-list`;
  protected readonly helpId = `${this.baseId}-help`;
  protected readonly quickHelpId = `${this.baseId}-quick-help`;

  /**
   * Whether the quick help ("?") is open. The panel is a modal dialog, so the anchored panel of
   * `fc-quick-help` (moved under `<body>`, outside the dialog) would be inert here: the same
   * registry text is shown inline instead.
   */
  protected readonly helpOpen = signal(false);

  /** The quick help of the box, from the registry, ready to draw. */
  protected readonly quickHelp = computed(() => {
    const help = QUICK_HELP['global-search']!;
    return {
      title: this.i18n.t(help.titleKey),
      text: help.bodyKeys.map((key) => this.i18n.t(key)).join('\n'),
      link: `/manual/${help.manual!.chapter}`,
    };
  });

  /** The text typed; lives only while the panel is open. */
  protected readonly query = signal('');
  private readonly trimmed = computed(() => this.query().trim());

  /** The options of every section, in the order of the keyboard sequence. */
  private readonly options = computed<readonly SearchOptionItem[]>(() => {
    const text = this.trimmed();
    if (text === '') {
      return [];
    }
    const functions = this.index.search(text, FUNCTIONS_LIMIT).map((result): OptionDraft => ({
      sectionKey: 'SEARCH.BOX.SECTION.FUNCTIONS',
      label: result.label,
      ...(result.parentLabel === undefined ? {} : { parentLabel: result.parentLabel }),
      ...(result.hint === undefined ? {} : { hint: result.hint }),
      icon: result.icon,
      link: result.link,
      queryParams: result.queryParams,
      manual: false,
    }));
    const manualPath = this.i18n.t('SEARCH.BOX.SECTION.MANUAL');
    const sections = this.manualSearch.search(text, MANUAL_LIMIT).map((result): OptionDraft => ({
      sectionKey: 'SEARCH.BOX.SECTION.MANUAL',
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
    const data = this.dataOptions();
    // A record opened on the tab the user named comes first: it is what the text asks for.
    const ordered = data.tabbed
      ? [...data.options, ...functions, ...sections]
      : [...functions, ...sections, ...data.options];
    return ordered.map((option, index) => ({
      ...option,
      index,
      id: `${this.baseId}-option-${index}`,
      key: `${option.sectionKey}|${option.link}|${option.fragment ?? ''}|${option.label}`,
    }));
  });

  /** Results grouped by section; a section with no results is not shown. */
  protected readonly sections = computed<readonly SearchSection[]>(() => {
    const sections: { sectionKey: string; options: SearchOptionItem[] }[] = [];
    for (const option of this.options()) {
      const last = sections.at(-1);
      if (last?.sectionKey === option.sectionKey) {
        last.options.push(option);
      } else {
        sections.push({ sectionKey: option.sectionKey, options: [option] });
      }
    }
    return sections;
  });

  private readonly total = computed(() => this.options().length);

  /**
   * Highlighted option: the first one whenever the text changes. When only the results change
   * (the data arrive) the option the user moved to stays highlighted, found by what it is; the
   * default (the first one) stays the first one.
   */
  protected readonly active = linkedSignal<
    { readonly options: readonly SearchOptionItem[]; readonly text: string },
    number
  >({
    source: () => ({ options: this.options(), text: this.trimmed() }),
    computation: (source, previous) => {
      if (previous === undefined || previous.value === 0 || previous.source.text !== source.text) {
        return 0;
      }
      const key = previous.source.options[previous.value]!.key;
      const found = source.options.findIndex((option) => option.key === key);
      return found === -1 ? 0 : found;
    },
  });

  protected readonly activeId = computed(() =>
    this.total() > 0 ? `${this.baseId}-option-${this.active()}` : null,
  );

  /** Whether the search of the data is still waiting for its answer. */
  protected readonly dataLoading = computed(() => this.data.view().status === 'loading');

  /** Dictionary keys of the notes about the data under the results (never a technical detail). */
  protected readonly dataNotes = computed<readonly string[]>(() => {
    const view = this.data.view();
    switch (view.status) {
      case 'loading':
        return ['SEARCH.BOX.DATA.LOADING'];
      case 'error':
        return [
          view.failure === 'rateLimited'
            ? 'SEARCH.BOX.DATA.RATE_LIMITED'
            : 'SEARCH.BOX.DATA.UNAVAILABLE',
        ];
      case 'ready':
        return view.partial ? ['SEARCH.BOX.DATA.PARTIAL'] : [];
      default:
        return [];
    }
  });

  /**
   * What the panel shows: the help, the results, a wait for the data while no option exists
   * yet (the "no results" note must not flash before the data answer), or no results.
   */
  protected readonly state = computed<'help' | 'loading' | 'empty' | 'results'>(() => {
    if (this.trimmed() === '') {
      return 'help';
    }
    if (this.total() > 0) {
      return 'results';
    }
    return this.dataLoading() ? 'loading' : 'empty';
  });

  /** Text of the polite live region: the count of every option, the data notes that matter. */
  protected readonly announcement = computed(() => {
    const state = this.state();
    if (state === 'help') {
      return '';
    }
    const notes = this.dataNotes().filter((key) => key !== 'SEARCH.BOX.DATA.LOADING');
    const main =
      state === 'loading'
        ? this.i18n.t('SEARCH.BOX.DATA.LOADING')
        : state === 'empty'
          ? this.i18n.t('SEARCH.BOX.RESULTS_NONE')
          : this.i18n.t(
              this.total() === 1 ? 'SEARCH.BOX.RESULTS_ONE' : 'SEARCH.BOX.RESULTS_OTHER',
              {
                count: this.total(),
              },
            );
    return [main, ...notes.map((key) => this.i18n.t(key))].join('. ');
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

  protected toggleHelp(): void {
    this.helpOpen.update((open) => !open);
  }

  protected onInput(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    this.query.set(text);
    this.data.setText(text);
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
    this.helpOpen.set(false);
    this.data.setText('');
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

  /**
   * The options of the data sections: only records whose page the user can open, then "Vedi
   * tutti". When the typed text ends or starts with the name of a tab ("bar centrale depositi")
   * the records of the types that have that tab open it, if the user sees it, and say which one.
   *
   * @returns The options and whether at least one of them opens a tab (then they go first).
   */
  private dataOptions(): { readonly options: OptionDraft[]; readonly tabbed: boolean } {
    let tabbed = false;
    const context = this.data.linkContext();
    const text = this.data.requestText();
    const tabs: Readonly<Record<string, string | undefined>> = this.data.tabSplit()?.tabs ?? {};
    const options = this.data.view().sections.flatMap((section) => {
      const sectionKey = DATA_SECTION_KEYS[section.type];
      const tab = tabs[section.type];
      const shown = section.items.filter(
        (item) => resolveDataLink(section.type, item, context) !== null,
      );
      const records = shown.map((item): OptionDraft => {
        const target = resolveDataLink(section.type, item, context, tab)!;
        tabbed ||= target.tabKey !== undefined;
        const secondary =
          target.tabKey === undefined
            ? item.subtitle
            : [this.i18n.t(target.tabKey), item.subtitle]
                .filter((part) => part !== null)
                .join(' · ');
        return {
          sectionKey,
          label: item.title,
          ...(secondary === null ? {} : { subtitle: secondary }),
          icon: dataIcon(section.type, item),
          link: target.link,
          queryParams: target.queryParams,
          manual: false,
        };
      });
      // A section whose records are all hidden shows nothing, not even the way to the list; the
      // way to the list is judged on the records shown only.
      const all =
        records.length === 0 ? null : seeAllLink({ ...section, items: shown }, text, context);
      return all === null
        ? records
        : [
            ...records,
            {
              sectionKey,
              label: this.i18n.t('SEARCH.BOX.SEE_ALL'),
              icon: 'search' as const,
              link: all.link,
              queryParams: all.queryParams,
              manual: false,
            },
          ];
    });
    return { options, tabbed };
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
