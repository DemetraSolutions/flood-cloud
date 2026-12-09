import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData, ChartGuide } from '../../../shared/ui/chart/chart.types';
import { CardCsv } from '../stats-card-csv';
import { placesScatterTable } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsFormat } from '../stats-format';
import { StatsModelCard } from '../stats-model-card';
import { STATS_REQUEST } from '../stats-request';
import { isPlacesProfile } from '../stats-views';

/** Fewest stores a scatter has something to say about: with one store there is nothing to compare it with. */
const MIN_PLACES = 2;

/**
 * The scatter of the stores (the card "Dispersione dei punti vendita"): a point per store, the
 * number of sales across and the average ticket up, with the medians of both as reference lines,
 * to tell the stores that sell a lot with a high ticket from the ones that sell a lot for little.
 * The chart is the shared one (the numbers are also in its table, "Mostra la tabella dei dati",
 * and in the tooltip of each point). It draws what the server derived (the view `placesProfile`,
 * the `model` of the request of the page it is projected in) and is not there with fewer than two
 * stores.
 */
@Component({
  selector: 'fc-stats-places-scatter',
  imports: [Chart, StatsModelCard, TPipe],
  templateUrl: './stats-places-scatter.html',
  styleUrl: './sales-cards.css',
})
export class StatsPlacesScatter {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly request = inject(STATS_REQUEST);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The stores of the answer, `null` when it has none to compare (an older server, fewer than two stores). */
  protected readonly profile = computed(() => {
    const model = this.request.model();
    return isPlacesProfile(model) && model.points.length >= MIN_PLACES ? model : null;
  });
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.PLACES_SCATTER'));
  /** The CSV of the stores of the scatter. */
  protected readonly csv = computed<CardCsv | null>(() => {
    const profile = this.profile();
    return profile === null
      ? null
      : { tables: [placesScatterTable(this.title(), profile.points, this.texts)] };
  });
  protected readonly quantity = (value: number): string => this.format.quantity(value);

  protected readonly chart = computed<ChartData>(() => {
    const points = this.profile()!.points;
    return {
      categories: points.map((point) => this.format.dimension('place', point.key)),
      series: [
        { name: this.i18n.t('STATS.COLUMN.salesCount'), values: points.map((p) => p.salesCount) },
        {
          name: this.i18n.t('STATS.COLUMN.averageTicket'),
          values: points.map((point) => point.averageTicket),
          format: this.format.money,
          labels: points.map((point) =>
            this.i18n.t('STATS.PLACES_SCATTER.REVENUE', {
              value: this.format.money(point.revenue),
            }),
          ),
        },
      ],
    };
  });

  protected readonly guides = computed<ChartGuide[]>(() => {
    const medians = this.profile()?.medians;
    return [
      ...(medians?.salesCount == null
        ? []
        : [
            {
              axis: 'x' as const,
              value: medians.salesCount,
              label: this.i18n.t('STATS.PLACES_SCATTER.MEDIAN_SALES', {
                value: this.format.quantity(medians.salesCount),
              }),
            },
          ]),
      ...(medians?.averageTicket == null
        ? []
        : [
            {
              axis: 'y' as const,
              value: medians.averageTicket,
              label: this.i18n.t('STATS.PLACES_SCATTER.MEDIAN_TICKET', {
                value: this.format.money(medians.averageTicket),
              }),
            },
          ]),
    ];
  });

  protected readonly truncated = computed(() => this.profile()?.truncated === true);
}
