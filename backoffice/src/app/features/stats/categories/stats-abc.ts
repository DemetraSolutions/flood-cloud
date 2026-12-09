import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData, ChartGuide } from '../../../shared/ui/chart/chart.types';
import { StatsFormat } from '../stats-format';
import { AbcMeasure } from '../stats-spec';
import { StatsTable } from '../stats-table';
import { ABC_CLASSES, AbcClass, AbcResult } from '../stats-views';

/** Products the Pareto chart draws one by one: the rest is one point that closes the cumulative line. */
export const ABC_CHART_PRODUCTS = 40;

/** The card of the analysis a {@link StatsAbc} draws: the figures of the classes, the Pareto chart or the ranking. */
export type AbcPart = 'figures' | 'pareto' | 'ranking';

/** A big number of the page: a class with its products and its share of the measure. */
interface ClassFigure {
  readonly id: AbcClass;
  readonly label: string;
  readonly products: string;
  readonly detail: string;
}

/**
 * One card of the ABC (Pareto) analysis of the products (the result of the view `abc` of the
 * server, which holds the rule of the classes), by `part`: the figures of each class, with what the analysis left out (a cut ranking,
 * the products without a cost for the margin, the negative margins); the Pareto chart (the bars of
 * the measure of the best products and the line of the cumulative share, with the thresholds of
 * the classes); or the ranking of the products with their share, cumulative share and class.
 */
@Component({
  selector: 'fc-stats-abc',
  imports: [Chart, StatsTable, TPipe],
  templateUrl: './stats-abc.html',
  styleUrl: './stats-abc.css',
})
export class StatsAbc {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the chart and the table (already translated). */
  readonly caption = input.required<string>();
  /** What the analysis classes by. */
  readonly measure = input.required<AbcMeasure>();
  /** The card to draw. */
  readonly part = input.required<AbcPart>();
  /** The result of the view, `null` until there is one or when there is nothing to class. */
  readonly result = input<AbcResult | null>(null);

  private readonly model = this.result;
  // The figures and the notes below are only read when there is something to class (see the template).
  protected readonly empty = computed(() => this.model() === null);
  protected readonly truncated = computed(() => this.model()!.truncated);
  protected readonly negatives = computed(() => this.model()!.negatives);
  protected readonly excluded = computed(() => this.model()!.excluded);
  protected readonly excludedShare = computed(() => {
    const share = this.excluded()?.revenueShare ?? null;
    return share === null ? '–' : this.format.percent(share);
  });
  protected readonly measureLabel = computed(() =>
    this.i18n.t(`STATS.ABC.MEASURE.${this.measure()}`),
  );

  private readonly formatValue = computed(() => {
    // Only called for the values of the lines, which exist only with a result.
    const key = this.model()?.valueMeasure;
    return (value: number) => this.format.measure(key!, value);
  });
  protected readonly formatChart = computed(() => this.formatValue());

  protected readonly figures = computed<ClassFigure[]>(() => {
    // Only drawn when there is something to class (see the template).
    const model = this.model()!;
    return ABC_CLASSES.map((id) => {
      const { count, countShare, valueShare } = model.classes[id];
      return {
        id,
        label: this.i18n.t(`STATS.ABC.CLASS.${id}`),
        products: this.i18n.t('STATS.ABC.PRODUCTS', { count: this.format.quantity(count) }),
        detail: this.i18n.t('STATS.ABC.SHARES', {
          products: this.format.percent(countShare),
          measure: this.format.percent(valueShare),
          name: this.measureLabel().toLowerCase(),
        }),
      };
    });
  });

  protected readonly chart = computed<ChartData>(() => {
    const model = this.model();
    if (model === null) {
      return { categories: [], series: [] };
    }
    const ranked = model.lines.filter((line) => line.class !== null);
    const shown = ranked.filter((line) => !line.others).slice(0, ABC_CHART_PRODUCTS);
    const rest = ranked.length - shown.length;
    const points = shown.map((line) => ({
      name: this.format.dimension('product', line.key),
      bar: line.value as number | null,
      cumulative: line.cumulative! * 100,
    }));
    if (rest > 0) {
      // The "others" row of a cut answer is one of the ranked lines, but not a product that can be counted.
      const exact = ranked.length - shown.length - (model.truncated ? 1 : 0);
      points.push({
        name: this.i18n.t(
          !model.truncated
            ? 'STATS.ABC.REST'
            : exact === 0
              ? 'STATS.ABC.REST_ONLY'
              : 'STATS.ABC.REST_CUT',
          { count: this.format.quantity(exact) },
        ),
        bar: null,
        cumulative: ranked[ranked.length - 1]!.cumulative! * 100,
      });
    }
    return {
      categories: points.map((point) => point.name),
      series: [
        { name: this.measureLabel(), values: points.map((point) => point.bar) },
        {
          name: this.i18n.t('STATS.ABC.CUMULATIVE'),
          values: points.map((point) => point.cumulative),
          line: true,
          secondary: true,
          format: (value: number) => this.format.percent(value / 100),
        },
      ],
    };
  });

  /** The thresholds of the classes, as lines of the cumulative share. */
  protected readonly guides = computed<ChartGuide[]>(() => {
    const limits = this.model()?.limits;
    return limits === undefined
      ? []
      : [limits.a, limits.b].map((value) => ({
          axis: 'y',
          value,
          series: 1,
          label: this.i18n.t('STATS.ABC.GUIDE', { value: this.format.percent(value / 100) }),
        }));
  });

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.productCode'),
    this.i18n.t('STATS.COLUMN.product'),
    this.measureLabel(),
    this.i18n.t('STATS.ABC.SHARE'),
    this.i18n.t('STATS.ABC.CUMULATIVE'),
    this.i18n.t('STATS.ABC.CLASS_HEADER'),
  ]);

  protected readonly rows = computed(() => {
    const format = this.formatValue();
    const ratio = (value: number | null) => (value === null ? '–' : this.format.percent(value));
    return (this.model()?.lines ?? []).map((line) => [
      line.others ? '' : String(line.key['productCode'] ?? ''),
      this.format.dimension('product', line.key),
      format(line.value),
      ratio(line.share),
      ratio(line.cumulative),
      line.class ?? '—',
    ]);
  });
}
