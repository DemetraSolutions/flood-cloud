import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { StatsExportApi } from '../stats-export-api';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { csvOf, fileNameOf } from '../stats-export-csv';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { STATS_REQUEST } from '../stats-request';
import { StatsResult } from '../stats.types';
import { placesByHourOf } from './place-hours';

/** Width and height of the drawing of a store (it scales with its box). */
const WIDTH = 240;
const HEIGHT = 80;

/** A bar of the drawing of a store. */
interface Bar {
  readonly hour: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** What the browser shows on hover: hour, sold and sales. */
  readonly title: string;
}

/** A store ready to draw. */
interface PlaceFigure {
  readonly key: string;
  readonly name: string;
  readonly total: string;
  readonly label: string;
  readonly bars: readonly Bar[];
  readonly lines: readonly {
    readonly hour: string;
    readonly revenue: string;
    readonly sales: string;
  }[];
}

/**
 * The sold by hour of each store, one small chart per store (the 12 that sold the most) in a grid
 * (one column on a phone), all on the same scale so the bars of different stores compare. The
 * charts are drawn here, as SVG, because the shared chart cannot be given the top of its axis;
 * each one has its numbers in a table for screen readers. With fewer than two stores nothing is
 * shown, and a note says how many stores are not drawn. It is one card of the grid of the page
 * (the host is `display: contents`), with the subtitle of the page under its title, its guide in
 * the info corner and "Esporta CSV" (a row per store and hour, made here). It follows the request
 * of the page it is projected in ({@link STATS_REQUEST}): while the extraction runs it shows it, a
 * failure is its error state with "Riprova".
 */
@Component({
  selector: 'fc-stats-place-hours',
  imports: [StatsExtractionStatus, StatsGuide, TPipe, WidgetCard],
  templateUrl: './stats-place-hours.html',
  styleUrl: './stats-place-hours.css',
})
export class StatsPlaceHours {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly exportApi = inject(StatsExportApi);
  /** The request of the page the card is projected in. */
  protected readonly request = inject(STATS_REQUEST);

  /** The answer of the query by `place`. */
  readonly byPlace = input<StatsResult | null>(null);
  /** The answer of the query by `place` and `hour`. */
  readonly byHour = input<StatsResult | null>(null);

  protected readonly viewBox = `0 0 ${WIDTH} ${HEIGHT}`;
  private readonly model = computed(() =>
    placesByHourOf(this.byPlace() ?? undefined, this.byHour() ?? undefined),
  );
  /** The extraction runs, or the user cancelled it: the card shows it in place of its data. */
  protected readonly waiting = computed(() => this.request.loading() || this.request.cancelled());
  /** What the card shows: the failure, the extraction or the charts (with fewer than two stores, no card). */
  protected readonly state = computed<WidgetCardState | null>(() => {
    if (this.request.error() !== null) {
      return 'error';
    }
    return this.waiting() || this.model() !== null ? 'ready' : null;
  });
  /**
   * There are charts to draw. The content of the card is built whatever its state (a failure
   * after an answer with too few stores too), so the charts are read only when there is a model.
   */
  protected readonly drawn = computed(() => this.model() !== null);
  /** The line under the title of the card, the one of the page. */
  protected readonly subtitle = this.request.subtitle;
  // The figures below are only read when there is a model (see the template).
  protected readonly more = computed(() => this.model()!.more);
  protected readonly truncated = computed(() => this.model()!.truncated);
  protected readonly max = computed(() => this.format.measure('revenue', this.model()!.max));
  protected readonly span = computed(() => {
    const { hours } = this.model()!;
    return `${this.format.dimension('hour', { hour: hours[0] })} – ${this.format.dimension('hour', { hour: hours[hours.length - 1] })}`;
  });
  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.hour'),
    this.i18n.t('STATS.COLUMN.revenue'),
    this.i18n.t('STATS.COLUMN.salesCount'),
  ]);

  protected readonly figures = computed<PlaceFigure[]>(() => {
    // Only drawn when there is a model (see the template).
    const model = this.model()!;
    const slot = WIDTH / model.hours.length;
    return model.places.map((place) => {
      const name = this.format.dimension('place', place.row);
      const lines = place.hours.map((one) => ({
        hour: this.format.dimension('hour', { hour: one.hour }),
        revenue: this.format.measure('revenue', one.revenue),
        sales: this.format.measure('salesCount', one.salesCount),
      }));
      const peak = place.hours.reduce((best, one) => (one.revenue > best.revenue ? one : best));
      return {
        key: place.key,
        name,
        total: this.format.measure('revenue', place.revenue),
        label: this.i18n.t('STATS.TIME_SLOTS.BY_PLACE.LABEL', {
          name,
          hour: this.format.dimension('hour', { hour: peak.hour }),
          revenue: this.format.measure('revenue', peak.revenue),
        }),
        lines,
        bars: place.hours.map((one, index) => {
          const height = model.max > 0 ? (Math.max(0, one.revenue) / model.max) * HEIGHT : 0;
          return {
            hour: one.hour,
            x: index * slot + slot * 0.15,
            y: HEIGHT - height,
            width: slot * 0.7,
            height,
            title: `${lines[index].hour}: ${lines[index].revenue} (${lines[index].sales})`,
          };
        }),
      };
    });
  });

  /** Saves the CSV of the card: a row per store and hour, with what it sold and its sales. */
  protected exportCsv(): void {
    const title = this.i18n.t('STATS.TIME_SLOTS.BY_PLACE.TITLE');
    const days = this.filters.resolved();
    const table = {
      title,
      columns: [
        this.i18n.t('STATS.COLUMN.place'),
        this.i18n.t('STATS.COLUMN.hour'),
        this.i18n.t('STATS.COLUMN.revenue'),
        this.i18n.t('STATS.COLUMN.salesCount'),
      ],
      rows: this.model()!.places.flatMap((place) =>
        place.hours.map((one) => [
          this.format.dimension('place', place.row),
          this.format.dimension('hour', { hour: one.hour }),
          { kind: 'amount' as const, value: one.revenue },
          { kind: 'count' as const, value: one.salesCount },
        ]),
      ),
    };
    const header =
      days === null
        ? []
        : [{ label: this.i18n.t('STATS.CARD.CSV_PERIOD'), value: this.format.range(days) }];
    const text = csvOf({ title, header, tables: [table] }, this.format.decimalSeparator());
    this.exportApi.saveText(text, 'text/csv;charset=utf-8', fileNameOf(title, 'csv', days));
  }
}
