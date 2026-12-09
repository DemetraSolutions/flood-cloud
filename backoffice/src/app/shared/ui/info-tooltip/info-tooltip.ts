import {
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  Renderer2,
  signal,
} from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { measureNaturalPanelHeight } from '../../util/natural-panel-height';
import { IconButton } from '../icon-button/icon-button';
import { IconName } from '../icon/icons';
import { computeTooltipPosition, TooltipPosition } from './info-tooltip-position';

/** Counter that builds document-unique ARIA ids (two panels with the same id would break `aria-labelledby`). */
let tooltipInstanceCounter = 0;

/**
 * The panel currently open, if any: opening a panel closes the one open elsewhere ("one panel at a
 * time"), or two panels could stack without anything telling the user.
 */
let openTooltip: InfoTooltip | null = null;

/**
 * Info panel anchored to a button, reusable on any page (a port of the one of flood-ai).
 *
 * It explains something in place: a discreet button next to the element and a panel that opens
 * nearby. Unlike a hover hint it holds long structured texts and does not vanish when the pointer
 * moves: it opens on click and closes only when the user decides. The content is projected:
 *
 * ```html
 * <fc-info-tooltip [triggerLabel]="'…' | t" [panelTitle]="'…' | t">
 *   <p>…</p>
 * </fc-info-tooltip>
 * ```
 *
 * Accessibility: the trigger is a real `<button>` (Enter and Space work, Tab reaches it) with
 * `aria-expanded`, `aria-controls` and `aria-haspopup`; the panel is a NON-modal `dialog`
 * labelled by its own title (a purely descriptive content can ask for `role="tooltip"`); on open
 * the focus moves into the panel and on close it goes back to the trigger, but only when it was
 * inside the panel; Esc, a click outside and a second click on the trigger close it.
 *
 * Why the panel ends up under `<body>`: it is `position: fixed`, but an ancestor with
 * `backdrop-filter` (the glass design has them almost everywhere) becomes the containing block of
 * the fixed elements inside it, so window coordinates would be read against that box. The node is
 * therefore moved under `<body>` right after being drawn; it stays a view of this component
 * (projected content and ARIA links included) and is removed when the panel closes or the
 * component is destroyed.
 */
@Component({
  selector: 'fc-info-tooltip',
  imports: [IconButton, TPipe],
  templateUrl: './info-tooltip.html',
  styleUrl: './info-tooltip.css',
})
export class InfoTooltip {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);
  private readonly cdr = inject(ChangeDetectorRef);

  /** Accessible name of the trigger button, ALREADY TRANSLATED (the button only has an icon). */
  readonly triggerLabel = input.required<string>();
  /** Title of the panel, already translated: it is also its accessible name. */
  readonly panelTitle = input.required<string>();
  /** Icon of the trigger button. */
  readonly icon = input<IconName>('info');
  /** ARIA role of the panel: `dialog` for content the user walks through, `tooltip` for a single sentence. */
  readonly panelRole = input<'dialog' | 'tooltip'>('dialog');
  /** Emitted at every opening and closing, with the state reached. */
  readonly openedChange = output<boolean>();

  /** Id of the panel, unique in the document. */
  protected readonly panelId = `fc-info-tooltip-${++tooltipInstanceCounter}`;
  /** Id of the title, target of `aria-labelledby`. */
  protected readonly titleId = `${this.panelId}-title`;
  /** Whether the panel is open. */
  readonly isOpen = signal(false);
  /** Geometry applied to the panel; `null` until it has been measured. */
  protected readonly position = signal<TooltipPosition | null>(null);
  /** Current placement, used as a class (`bottom`, the default, before the measure). */
  protected readonly placement = computed<string>(() => this.position()?.placement ?? 'bottom');

  /** Removers of the listeners registered while the panel is open (a document listener left on would react forever). */
  private listenerCleanups: (() => void)[] = [];

  constructor() {
    // A component destroyed while open (the page that hosts it was replaced) must leave no
    // listener, no "open panel" reference and no panel hanging under `<body>`.
    inject(DestroyRef).onDestroy(() => {
      this.releaseListeners();
      this.removePanelNode();
      if (openTooltip === this) {
        openTooltip = null;
      }
    });
  }

  /** Opens the panel when closed, closes it when open (the click on the trigger, Enter and Space included). */
  protected toggle(): void {
    if (this.isOpen()) {
      this.close();
      return;
    }
    this.open();
  }

  /**
   * Opens the panel, positions it and moves the focus into it. The position needs the real size of
   * the panel, which exists only after drawing it: the view is refreshed at once (`detectChanges`)
   * instead of waiting for the next cycle, which would show the panel for an instant in the wrong place.
   */
  open(): void {
    if (this.isOpen()) {
      return;
    }

    openTooltip?.close();
    openTooltip = this;

    this.isOpen.set(true);
    this.cdr.detectChanges();

    this.movePanelToBody();
    this.reposition();
    this.panelElement()?.focus();

    this.registerListeners();
    this.openedChange.emit(true);
  }

  /**
   * Closes the panel and gives the focus back to the trigger, but only when the focus was INSIDE
   * the panel: if the user had already moved on (a click on another field is what closed it),
   * taking the focus back would snatch the cursor.
   */
  close(): void {
    if (!this.isOpen()) {
      return;
    }

    const panel = this.panelElement();
    const focusWasInside = panel !== null && panel.contains(document.activeElement);

    this.releaseListeners();
    this.isOpen.set(false);
    this.position.set(null);
    if (openTooltip === this) {
      openTooltip = null;
    }
    this.cdr.detectChanges();
    this.removePanelNode();

    if (focusWasInside) {
      this.trigger().focus();
    }
    this.openedChange.emit(false);
  }

  /** Closes the panel on Esc, consuming the event so it does not also close what is behind. */
  private onDocumentKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.close();
  }

  /** Closes the panel on a click outside it. A click on the trigger is left to `toggle`, or it would reopen at once. */
  private onDocumentClick(event: Event): void {
    const target = event.target as Node;
    const insideTrigger = this.host.nativeElement.contains(target);
    const insidePanel = this.panelElement()?.contains(target) === true;
    if (insideTrigger || insidePanel) {
      return;
    }
    this.close();
  }

  /**
   * Recomputes the position, on opening and on every resize or EXTERNAL scroll. The height given
   * to the computation is the NATURAL one (see `measureNaturalPanelHeight`), and the side chosen
   * last time is passed so the pure function can confirm it while it is still valid (hysteresis):
   * together they stop the below/above choice from flipping at every recomputation.
   */
  private reposition(): void {
    const panel = this.panelElement();
    if (panel === null) {
      return;
    }

    const height = this.place(panel);
    // The limits just applied (the maximum width above all) can make the text wrap on more lines:
    // a second pass with them in place measures the height the panel really needs, or its last
    // lines (the link to the manual, say) would end up below its bottom edge.
    if (measureNaturalPanelHeight(panel) !== height) {
      this.place(panel);
    }
  }

  /**
   * Computes and applies one position of the panel.
   *
   * @param panel The panel, in the document.
   * @returns The natural height the computation used.
   */
  private place(panel: HTMLElement): number {
    const anchor = this.trigger().getBoundingClientRect();
    const height = measureNaturalPanelHeight(panel);
    this.position.set(
      computeTooltipPosition(
        { top: anchor.top, left: anchor.left, width: anchor.width, height: anchor.height },
        { width: panel.offsetWidth, height },
        { width: window.innerWidth, height: window.innerHeight },
        this.position()?.placement ?? null,
      ),
    );
    this.cdr.detectChanges();
    return height;
  }

  /** The trigger button: always in the view, whether the panel is open or not. */
  private trigger(): HTMLButtonElement {
    return this.host.nativeElement.querySelector<HTMLButtonElement>('.info-tooltip-trigger')!;
  }

  /** The panel, `null` when closed. */
  private panelElement(): HTMLElement | null {
    return document.getElementById(this.panelId);
  }

  /** Moves the panel to the end of `<body>` (see the class documentation). */
  private movePanelToBody(): void {
    this.renderer.appendChild(document.body, this.panelElement()!);
  }

  /**
   * Takes the panel node out of the document: it was moved under `<body>`, so Angular, which would
   * remove it from where it created it, would not find it and the orphan would keep covering the
   * interface, one more at every opening.
   */
  private removePanelNode(): void {
    this.panelElement()?.remove();
  }

  /**
   * Registers the listeners that live only while the panel is open. The scroll is listened to
   * in the CAPTURE phase on the document, not on the window: on a page that scrolls inside a
   * container the event does not bubble up to `window`. The capture also catches the scroll
   * INSIDE the panel, which does not move the trigger by a pixel; recomputing the position for
   * it is what made the panel jump, so a panel (or a descendant) as target is ignored.
   */
  private registerListeners(): void {
    const onScroll = (event: Event) => {
      const panel = this.panelElement();
      if (panel !== null && panel.contains(event.target as Node)) {
        return;
      }
      this.reposition();
    };
    document.addEventListener('scroll', onScroll, true);

    this.listenerCleanups = [
      this.renderer.listen('document', 'keydown', (event: KeyboardEvent) =>
        this.onDocumentKeydown(event),
      ),
      this.renderer.listen('document', 'click', (event: Event) => this.onDocumentClick(event)),
      this.renderer.listen('window', 'resize', () => this.reposition()),
      () => document.removeEventListener('scroll', onScroll, true),
    ];
  }

  /** Removes the listeners registered at opening. */
  private releaseListeners(): void {
    for (const cleanup of this.listenerCleanups) {
      cleanup();
    }
    this.listenerCleanups = [];
  }
}
