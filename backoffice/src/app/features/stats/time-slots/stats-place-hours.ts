import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { uniqueId } from '../../../shared/ui/unique-id';
import { StatsFormat } from '../stats-format';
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
 * shown, and a note says how many stores are not drawn.
 */
@Component({
  selector: 'fc-stats-place-hours',
  imports: [TPipe],
  templateUrl: './stats-place-hours.html',
  styleUrl: './stats-place-hours.css',
})
export class StatsPlaceHours {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The answer of the query by `place`. */
  readonly byPlace = input<StatsResult | null>(null);
  /** The answer of the query by `place` and `hour`. */
  readonly byHour = input<StatsResult | null>(null);

  protected readonly headingId = uniqueId('fc-stats-place-hours');
  protected readonly viewBox = `0 0 ${WIDTH} ${HEIGHT}`;
  private readonly model = computed(() =>
    placesByHourOf(this.byPlace() ?? undefined, this.byHour() ?? undefined),
  );
  protected readonly shown = computed(() => this.model() !== null);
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
}
