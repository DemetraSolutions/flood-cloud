import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData, ChartGuide } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { StatsTable } from '../stats-table';
import { MarginPoint, MarginsResult } from '../stats-views';

/** The margins of an answer with no products: what the card draws before there is a result. */
const NO_MARGINS: MarginsResult = {
  points: [],
  medianRevenue: null,
  medianMarginality: null,
  byMargin: [],
  toReview: [],
  excludedCount: 0,
  excludedShare: null,
  truncated: false,
};

/** The card of the margins a {@link StatsMargins} draws: the scatter, the products to review or the ranking. */
export type MarginsPart = 'scatter' | 'review' | 'ranking';

/**
 * One card of the margins of the products (the result of the view `margins` of the server), by `part`: a scatter of what
 * each product with a full average cost sold (horizontal) and its marginality (vertical), with the
 * medians of both as reference lines to tell the ones that sell a lot and earn little from the
 * rest, and how many products were left out for a missing or partial cost and how much of the sold
 * they are; the ten with the lowest marginality among the best sellers ("da rivedere"); or the
 * products by margin.
 */
@Component({
  selector: 'fc-stats-margins',
  imports: [Chart, StatsTable, TPipe],
  templateUrl: './stats-margins.html',
  styleUrl: './stats-margins.css',
})
export class StatsMargins {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the chart or the table (already translated). */
  readonly caption = input.required<string>();
  /** The card to draw. */
  readonly part = input.required<MarginsPart>();
  /** The result of the view, `null` until there is one. */
  readonly result = input<MarginsResult | null>(null);

  private readonly model = computed(() => this.result() ?? NO_MARGINS);
  protected readonly money = (value: number): string => this.format.money(value);
  protected readonly excludedCount = computed(() => this.model().excludedCount);
  protected readonly excludedShare = computed(() => {
    const share = this.model().excludedShare;
    return share === null ? '–' : this.format.percent(share);
  });
  protected readonly truncated = computed(() => this.model().truncated);

  protected readonly chart = computed<ChartData>(() => {
    const { points } = this.model();
    return {
      categories: points.map((point) => this.format.dimension('product', point.key)),
      series: [
        {
          name: this.i18n.t('STATS.COLUMN.lineRevenue'),
          values: points.map((point) => point.revenue),
        },
        {
          name: this.i18n.t('STATS.MARGINS.MARGINALITY'),
          values: points.map((point) => point.marginality),
          format: this.format.percent,
          labels: points.map((point) =>
            this.i18n.t('STATS.MARGINS.MARGIN', { value: this.format.money(point.margin) }),
          ),
        },
      ],
    };
  });

  protected readonly guides = computed<ChartGuide[]>(() => {
    const { medianRevenue, medianMarginality } = this.model();
    return medianRevenue === null || medianMarginality === null
      ? []
      : [
          {
            axis: 'x',
            value: medianRevenue,
            label: this.i18n.t('STATS.MARGINS.MEDIAN_REVENUE', {
              value: this.format.money(medianRevenue),
            }),
          },
          {
            axis: 'y',
            value: medianMarginality,
            label: this.i18n.t('STATS.MARGINS.MEDIAN_MARGINALITY', {
              value: this.format.percent(medianMarginality),
            }),
          },
        ];
  });

  protected readonly headers = computed(() =>
    (['productCode', 'product', 'lineRevenue', 'marginAverage'] as const)
      .map((key) => this.i18n.t(`STATS.COLUMN.${key}`))
      .concat(this.i18n.t('STATS.MARGINS.MARGINALITY')),
  );

  /** The rows of the table of some points of the result, given by their position in `points`. */
  private rowsOf(positions: readonly number[]): string[][] {
    const { points } = this.model();
    return positions
      .map((position) => points[position]!)
      .map((point: MarginPoint) => [
        String(point.key['productCode'] ?? ''),
        this.format.dimension('product', point.key),
        this.format.money(point.revenue),
        this.format.money(point.margin),
        this.format.percent(point.marginality),
      ]);
  }

  protected readonly byMargin = computed(() => this.rowsOf(this.model().byMargin));
  protected readonly toReview = computed(() => this.rowsOf(this.model().toReview));
}
