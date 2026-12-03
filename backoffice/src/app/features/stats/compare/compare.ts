import { HttpClient } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, resource } from '@angular/core';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../../core/i18n/language';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ChartSeries } from '../../../shared/ui/chart/chart.types';
import { Chart } from '../../../shared/ui/chart/chart';
import { ErrorState } from '../../../shared/ui/error-state/error-state';
import { loadOperators } from '../operators/operators-users';
import { StatsExport } from '../stats-export';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsProgressBar } from '../stats-progress-bar';
import { injectStatsRequest } from '../stats-query';
import { StatsDimension, StatsMeasure } from '../stats.types';
import { CompareFilters } from './compare-filters';
import { CompareSide } from './compare-side';
import { CompareTable } from './compare-table';
import {
  BREAKDOWN_TABLES,
  CompareAnswer,
  CompareBody,
  CompareFormat,
  CompareLine,
  CompareResult,
  CompareRow,
  COMPARE_QUERIES,
  compareLine,
  compareReport,
  dayChart,
  mergeHidden,
  rankingOf,
  RANKINGS,
  statsRowOf,
  WORSE_WHEN_HIGHER,
  TOTAL_MEASURES,
} from './compare-views';
import { contributionWaterfall, ticketWaterfall, WaterfallData } from './waterfall';

/** A waterfall chart of the page: what it shows and the data to draw. */
interface WaterfallView {
  /** What it shows, in a sentence (its heading and the name of the drawing). */
  readonly label: string;
  readonly categories: readonly string[];
  readonly series: readonly ChartSeries[];
}

/** A table of the page: its title, the heading of its first column and its lines. */
interface Block {
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly lines: readonly CompareLine[];
  /** The waterfall above the table, from the total of A to the total of B by row; `null` for the tables that have none. */
  readonly waterfall: WaterfallView | null;
}

/** A ranking of the page: its ten best of A and the ten best of B that are not among them. */
interface RankingBlock {
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly top: readonly CompareLine[];
  readonly onlyB: readonly CompareLine[];
  /** The waterfall above the tables; `null` for the rankings that have none. */
  readonly waterfall: WaterfallView | null;
}

/**
 * The comparison (`stats/compare`): two free perimeters, A and B, each with its own period, stores
 * and operators (in the URL), read together by the server. It shows the totals (sold, sales,
 * average ticket, covers, refunds, discounts), the sold by day on one line chart with the two
 * periods aligned by day number, the ten best products, categories and departments of A (with what
 * B did for them, and apart the ten best of B that are not among A's), and the sold by company,
 * store and operator. Every figure has A, B, the difference `B − A` and the change in percent
 * (empty when A is 0), the direction written with a sign and a glyph and not by colour alone. The
 * export has the same tables.
 *
 * Three waterfall charts go from the sold of A to the sold of B, each step with its signed amount
 * (written, not only coloured): under the totals, in two effects (the number of sales and the
 * average ticket, split symmetrically); above the stores and the categories, by contribution (the
 * ten that changed the most and a step for all the others). They use only the answers the page
 * already reads and are not in the export.
 */
@Component({
  selector: 'fc-stats-compare',
  imports: [Chart, CompareSide, CompareTable, ErrorState, StatsExport, StatsProgressBar, TPipe],
  providers: [CompareFilters],
  templateUrl: './compare.html',
  styleUrl: './compare.css',
})
export class Compare {
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18nService);
  private readonly stats = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly compareFilters = inject(CompareFilters);

  /** The users of the group that can be chosen, read once per group. */
  protected readonly users = resource({
    params: () => this.stats.groupId()!,
    loader: ({ params }) => loadOperators(this.http, params),
  });
  protected readonly operatorItems = computed(() =>
    this.users.hasValue() ? this.users.value() : [],
  );
  protected readonly usersState = computed(() => {
    if (this.users.error() !== undefined) {
      return 'error';
    }
    return this.users.isLoading() ? 'loading' : 'ready';
  });

  private readonly body = computed<CompareBody | null>(() => {
    const sides = this.compareFilters.bodies();
    return sides === null ? null : { ...sides, queries: COMPARE_QUERIES };
  });
  protected readonly read = injectStatsRequest<CompareAnswer>('stats/compare/stream', () =>
    this.body(),
  );
  private readonly answer = this.read.response;
  private readonly results = computed<Readonly<Record<string, CompareResult | undefined>>>(
    () => this.answer()?.results ?? {},
  );

  /** The ids of the operators hidden from the statistics that the answer has rows for. */
  private readonly hiddenOperators = computed(() =>
    (this.results()['operators']?.rows ?? [])
      .filter((row) => row['operatorHidden'] === true)
      .map((row) => String(row['operator'])),
  );

  /** What the export sends: the body of the comparison and the tables of the page. */
  protected readonly exportSource = computed(() => {
    const body = this.body();
    return body === null || this.answer() === null
      ? null
      : {
          query: body,
          report: compareReport({ t: (key) => this.i18n.t(key) }, this.hiddenOperators()),
        };
  });

  private readonly money: CompareFormat = {
    value: (value) => this.format.money(value),
    percent: (ratio) => this.format.percent(ratio),
  };

  protected readonly periods = computed(() => {
    const meta = this.answer()?.meta;
    if (meta === undefined) {
      return '';
    }
    const language = this.i18n.language() ?? DEFAULT_LANGUAGE;
    const range = (side: 'a' | 'b') => {
      const [from, to] = [meta[side].period.from, meta[side].period.to].map((day) =>
        formatDate(`${day}T00:00:00Z`, language, { dateStyle: 'medium', timeZone: 'UTC' }),
      );
      return from === to ? from : this.i18n.t('STATS.COMPARE.RANGE', { from, to });
    };
    return this.i18n.t('STATS.COMPARE.PERIODS', { a: range('a'), b: range('b') });
  });

  /** The text of a row for a dimension: names and codes as in the other pages, "sconosciuto" for a store or company without a name. */
  private label(dimension: StatsDimension, row: CompareRow): string {
    if (row.others) {
      return this.i18n.t('STATS.OTHERS');
    }
    if (dimension === 'company' && row[dimension] === null) {
      return this.i18n.t('STATS.COMPARE.NO_COMPANY');
    }
    if (
      (dimension === 'company' || dimension === 'place') &&
      typeof row[`${dimension}Label`] !== 'string'
    ) {
      return this.i18n.t('STATS.ADVANCED.UNKNOWN');
    }
    return this.format.dimension(dimension, statsRowOf(row));
  }

  private lines(
    rows: readonly CompareRow[],
    dimension: StatsDimension,
    measure: StatsMeasure,
  ): CompareLine[] {
    return rows.map((row) =>
      compareLine(this.label(dimension, row), row.values[measure]!, this.money),
    );
  }

  /** The totals of the comparison, a line per measure. */
  protected readonly total = computed<readonly CompareLine[]>(() => {
    const totals = this.results()['total']?.totals;
    return totals === undefined
      ? []
      : TOTAL_MEASURES.map((measure) =>
          compareLine(
            this.i18n.t(`STATS.COLUMN.${measure}`),
            totals[measure]!,
            {
              value: (value) => this.format.measure(measure, value),
              percent: this.money.percent,
            },
            WORSE_WHEN_HIGHER.has(measure),
          ),
        );
  });

  /** The sold by day number of both periods. */
  protected readonly chart = computed(() =>
    dayChart(this.results()['byDay'], 'revenue', {
      a: this.i18n.t('STATS.COMPARE.SERIES_A'),
      b: this.i18n.t('STATS.COMPARE.SERIES_B'),
    }),
  );
  protected readonly formatMoney = this.money.value;

  /**
   * A waterfall to draw: the data of the model with its texts; while the answer is being read, an
   * empty one (the chart shows its loading state); `null` when there is nothing to show.
   */
  private waterfallView(data: WaterfallData | null, label: string): WaterfallView | null {
    if (data === null) {
      return this.read.loading() ? { label, categories: [], series: [] } : null;
    }
    return {
      label,
      categories: data.categories,
      series: [{ name: this.i18n.t('STATS.COMPARE.WATERFALL.SERIES'), values: data.values }],
    };
  }

  /** The names of the first and last step of a waterfall by contribution. */
  private contribution(
    result: CompareResult | undefined,
    dimension: StatsDimension,
    measure: StatsMeasure,
    label: string,
  ): WaterfallView | null {
    return this.waterfallView(
      contributionWaterfall(result, measure, (row) => this.label(dimension, row), {
        a: this.i18n.t('STATS.COMPARE.WATERFALL.START'),
        b: this.i18n.t('STATS.COMPARE.WATERFALL.END'),
        others: this.i18n.t('STATS.OTHERS'),
      }),
      label,
    );
  }

  /** From the sold of A to the sold of B in the effect of the number of sales and the one of the average ticket. */
  protected readonly ticketSteps = computed(() =>
    this.waterfallView(
      ticketWaterfall(this.results()['total']?.totals, {
        a: this.i18n.t('STATS.COMPARE.WATERFALL.START'),
        volume: this.i18n.t('STATS.COMPARE.WATERFALL.VOLUME'),
        ticket: this.i18n.t('STATS.COMPARE.WATERFALL.TICKET'),
        b: this.i18n.t('STATS.COMPARE.WATERFALL.END'),
      }),
      this.i18n.t('STATS.COMPARE.WATERFALL.TICKET_TITLE'),
    ),
  );

  /** The ten best of A, with B beside, and the ten best of B that A does not have, for each ranking. */
  protected readonly rankings = computed<readonly RankingBlock[]>(() =>
    RANKINGS.map((spec) => {
      const result = this.results()[spec.id];
      const ranked =
        result === undefined
          ? { top: [], onlyB: [] }
          : rankingOf(result, spec.dimension, 'lineRevenue');
      return {
        id: spec.id,
        title: this.i18n.t(`STATS.COMPARE.SECTION.${spec.id}`),
        heading: this.i18n.t(`STATS.COLUMN.${spec.dimension}`),
        top: this.lines(ranked.top, spec.dimension, 'lineRevenue'),
        onlyB: this.lines(ranked.onlyB, spec.dimension, 'lineRevenue'),
        waterfall:
          spec.id === 'categories'
            ? this.contribution(
                result,
                spec.dimension,
                'lineRevenue',
                this.i18n.t('STATS.COMPARE.WATERFALL.CATEGORIES_TITLE'),
              )
            : null,
      };
    }),
  );

  /** The sold by company, store and operator, every row and the total. */
  protected readonly breakdowns = computed<readonly Block[]>(() =>
    BREAKDOWN_TABLES.map((spec) => {
      const result = this.results()[spec.id];
      return {
        id: spec.id,
        title: this.i18n.t(`STATS.COMPARE.SECTION.${spec.id}`),
        heading: this.i18n.t(
          spec.dimension === 'company' ? 'STATS.COMPARE.COMPANY' : `STATS.COLUMN.${spec.dimension}`,
        ),
        lines:
          result === undefined
            ? []
            : [
                ...this.lines(
                  spec.dimension === 'operator'
                    ? mergeHidden(result.rows, 'operator')
                    : result.rows,
                  spec.dimension,
                  'revenue',
                ),
                compareLine(
                  this.i18n.t('STATS.COMPARE.TOTAL'),
                  result.totals['revenue']!,
                  this.money,
                ),
              ],
        waterfall:
          spec.id === 'places'
            ? this.contribution(
                result,
                spec.dimension,
                'revenue',
                this.i18n.t('STATS.COMPARE.WATERFALL.PLACES_TITLE'),
              )
            : null,
      };
    }),
  );

  constructor() {
    this.stats.scope.set('none');
    inject(DestroyRef).onDestroy(() => this.stats.scope.set('full'));
  }
}
