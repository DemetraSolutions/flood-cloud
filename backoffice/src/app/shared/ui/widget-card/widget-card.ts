import { booleanAttribute, Component, input, output } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../button/button';
import { EmptyState } from '../empty-state/empty-state';
import { Icon } from '../icon/icon';
import { Skeleton } from '../skeleton/skeleton';
import { uniqueId } from '../unique-id';

/** What the body of a {@link WidgetCard} shows: its content, or one of the three states that stand in for it. */
export type WidgetCardState = 'loading' | 'empty' | 'error' | 'ready';

/** How much of the row of a grid a {@link WidgetCard} takes: all of it, or one cell. */
export type WidgetCardSpan = 'full' | 'half';

/**
 * The card of a block of information (a chart, a table, a set of figures): a glass panel with a
 * `<section>` labelled by its title and a body that shows the projected content or a state.
 *
 * The header has two rows:
 * - the title (`h2` or `h3`, see `headingLevel`) with its optional subtitle and, always in the
 *   top right corner, the info slot (`[cardInfo]`, for an info button);
 * - the actions, aligned to the end: first the card's own controls (`[cardActions]`), then
 *   "Esporta CSV" when `exportable` (it emits `export`). The row disappears when it is empty.
 *
 * The body, by `state`: `loading` a skeleton of `skeletonLines` lines; `empty` an icon, a title,
 * a text and the actions of the `[cardEmptyActions]` slot; `error` a warning, the message (and
 * the request id, for support) with "Riprova" (`retry`); `ready` the projected content. The three
 * states are `role="status"` regions. The card fills the height of its cell (`height: 100%`), the
 * body takes the space left. In a grid, `span="full"` makes it take the whole row (every column),
 * `half` (the default) one cell. Nothing of a specific feature: the statistics are one user.
 *
 * @example
 * <fc-widget-card title="Venduto per giorno" [state]="state()" exportable (export)="save()" (retry)="reload()">
 *   <fc-stats-guide cardInfo guide="sales.daily" />
 *   <label cardActions>…</label>
 *   <fc-chart … />
 * </fc-widget-card>
 */
@Component({
  selector: 'fc-widget-card',
  imports: [Button, EmptyState, Icon, Skeleton, TPipe],
  templateUrl: './widget-card.html',
  styleUrl: './widget-card.css',
  host: { '[attr.data-span]': 'span()' },
})
export class WidgetCard {
  /** Title of the card (already translated). */
  readonly title = input.required<string>();
  /** Line under the title (already translated), none when `null`. */
  readonly subtitle = input<string | null>(null);
  /** How much of the row of a grid the card takes. */
  readonly span = input<WidgetCardSpan>('half');
  /** Level of the title in the outline of the page. */
  readonly headingLevel = input<2 | 3>(3);
  /** What the body shows. */
  readonly state = input<WidgetCardState>('ready');
  /** Lines of the skeleton of the `loading` state. */
  readonly skeletonLines = input(3);
  /** Title of the `empty` state (already translated); a generic one when `null`. */
  readonly emptyTitle = input<string | null>(null);
  /** Text of the `empty` state (already translated), none when `null`. */
  readonly emptyMessage = input<string | null>(null);
  /** Message of the `error` state (already translated); a generic one when `null`. */
  readonly errorMessage = input<string | null>(null);
  /** Request id of the failure, shown for support in the `error` state. */
  readonly requestId = input<string | null>(null);
  /** Whether the card offers "Esporta CSV". */
  readonly exportable = input(false, { transform: booleanAttribute });
  /** An export is running: the button shows it is busy and cannot be pressed again. */
  readonly exporting = input(false, { transform: booleanAttribute });
  /** The user asks for the CSV of the card. */
  readonly export = output<void>();
  /** The user asks to read the data again after a failure. */
  readonly retry = output<void>();

  protected readonly headingId = uniqueId('fc-widget-card');
}
