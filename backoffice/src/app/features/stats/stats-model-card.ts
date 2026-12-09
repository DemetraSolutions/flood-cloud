import { Component, computed, inject, input } from '@angular/core';
import {
  WidgetCard,
  WidgetCardSpan,
  WidgetCardState,
} from '../../shared/ui/widget-card/widget-card';
import { CardCsv, injectStatsCardCsv } from './stats-card-csv';
import { StatsExtractionStatus } from './stats-extraction-status';
import { StatsGuide } from './stats-guide';
import { STATS_REQUEST } from './stats-request';

/**
 * The card of a figure, chart or table a page draws itself from what the view of the server
 * derived (the `model` of the request), projected in the grid of `StatsView`: the weekday profile
 * and the anomalous days of the sold by day, the scatter of the stores and the articles per sale.
 * It is one cell of the grid (the host is `display: contents`), with the subtitle of the page
 * under its title and its guide in the info corner. It follows the request of the page it is
 * projected in ({@link STATS_REQUEST}): while the extraction runs it shows it (with "Annulla"), a
 * failure is its error state with "Riprova". The content is projected, and the page only shows
 * it once the answer has what the card draws.
 *
 * With `csv` (the tables of what the card shows, `null` while there are none) the header has
 * "Esporta CSV": the file is made in the browser (see {@link injectStatsCardCsv}), and the button is
 * only there once the card shows its data (not while the extraction runs, nor on a failure).
 *
 * The card is not there at all when the page does not ask for what it draws (`expected`: the view
 * only exists by day) or when the answer has nothing to draw (`ready`: an older server, a single
 * store for a scatter), unless the extraction is running or failed.
 *
 * @example
 * <fc-stats-model-card title="Giorno medio della settimana" guide="sales.weekdayProfile" [ready]="profile() !== null">
 *   @if (profile(); as days) { … }
 * </fc-stats-model-card>
 */
@Component({
  selector: 'fc-stats-model-card',
  imports: [StatsExtractionStatus, StatsGuide, WidgetCard],
  templateUrl: './stats-model-card.html',
  styleUrl: './stats-model-card.css',
})
export class StatsModelCard {
  /** The request of the page the card is projected in. */
  protected readonly request = inject(STATS_REQUEST);

  /** Title of the card (already translated). */
  readonly title = input.required<string>();
  /** Id of the guide of the info corner. */
  readonly guide = input.required<string>();
  /** How much of the row of the grid the card takes. */
  readonly span = input<WidgetCardSpan>('full');
  /** The page asks for what the card draws: without it there is no card, not even while the extraction runs. */
  readonly expected = input(true);
  /** The answer has what the card draws. */
  readonly ready = input(false);
  /** The CSV of what the card shows, `null` while it has none (no button). */
  readonly csv = input<CardCsv | null>(null);

  private readonly saveCsv = injectStatsCardCsv();

  /** The extraction runs, or the user cancelled it: the card shows it in place of its content. */
  protected readonly waiting = computed(() => this.request.loading() || this.request.cancelled());
  /** What the card shows, `null` for no card at all. */
  protected readonly state = computed<WidgetCardState | null>(() => {
    if (!this.expected()) {
      return null;
    }
    if (this.request.error() !== null) {
      return 'error';
    }
    return this.waiting() || this.ready() ? 'ready' : null;
  });
  /** The card offers its CSV once it shows its data. */
  protected readonly exportable = computed(
    () => this.state() === 'ready' && !this.waiting() && this.csv() !== null,
  );

  /** Saves the CSV of the card. */
  protected exportCsv(): void {
    const { tables, options } = this.csv()!;
    this.saveCsv(this.title(), tables, options);
  }
}
