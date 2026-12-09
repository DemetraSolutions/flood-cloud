import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { Icon } from '../../../shared/ui/icon/icon';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { ChangeTexts } from '../stats-compare';
import { injectStatsCardCsv } from '../stats-card-csv';
import { seasonalityTable } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import { StatsTable, TableCell } from '../stats-table';
import {
  AnyViewResponse,
  isViewResponse,
  isYearSeasonality,
  viewAnswerOf,
  viewRequestOf,
  YearSeasonality,
} from '../stats-views';
import { StatsMeta } from '../stats.types';
import { changeCellOf, ratioChangeOf } from './sales-changes';

/** The text of a figure that is not there (a month the year before has no data for). */
const NONE = '–';

/**
 * What is read from the answer of the view: `empty` when the server had nothing to say, `bad` when
 * the answer is not the one asked for, the months otherwise.
 */
type Read =
  | { readonly kind: 'empty' | 'bad' }
  | { readonly kind: 'ready'; readonly seasonality: YearSeasonality; readonly meta: StatsMeta };

/**
 * The seasonality of the sold (the tab "Stagionalità" of the sales): the sold of each of the last
 * twelve months (eleven closed and the one in progress) beside the same month of the year before,
 * as bars and as a table with the change and the totals, read from the view `yearSeasonality` (one
 * request, with the stores of the filters only: the period of the filters does not apply). The
 * month in progress is marked, and the note says that the year before is read up to the same day and
 * time (the cut, in the time zone of the stores). The card follows the request as the ones of
 * `StatsView` do: the extraction while it runs (with "Annulla"), a failure with "Riprova", and an
 * empty state when neither year has sales. It needs {@link StatsFilters} and {@link StatsFormat}.
 */
@Component({
  selector: 'fc-stats-seasonality',
  imports: [Chart, Icon, StatsExtractionStatus, StatsGuide, StatsTable, TPipe, WidgetCard],
  templateUrl: './stats-seasonality.html',
  styleUrl: './stats-seasonality.css',
})
export class StatsSeasonality {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };
  private readonly saveCsv = injectStatsCardCsv();

  /** The stores of the filters, the only thing the view takes. */
  private readonly scope = computed(() => this.filters.bodyFor('today'));
  protected readonly stats = injectStatsRequest<AnyViewResponse>('stats/views/stream', () =>
    viewRequestOf({ view: 'yearSeasonality' }, this.scope(), null),
  );

  private readonly read = computed<Read | null>(() => {
    const response = this.stats.response();
    if (response === null) {
      return null;
    }
    if (!isViewResponse(response) || response.view !== 'yearSeasonality') {
      return { kind: 'bad' };
    }
    const { meta, model } = viewAnswerOf(response);
    if (model === null) {
      return { kind: 'empty' };
    }
    return isYearSeasonality(model) ? { kind: 'ready', seasonality: model, meta } : { kind: 'bad' };
  });
  /** The months read, `null` while there are none (before the answer, with nothing to show or a bad answer). */
  protected readonly ready = computed(() => {
    const read = this.read();
    return read?.kind === 'ready' ? read : null;
  });

  /** The extraction runs, or the user cancelled it: the card shows it in place of its data. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  /** The message of the failure (a cancel is not one: the card says it itself). */
  protected readonly error = computed(() => {
    if (this.stats.cancelled()) {
      return null;
    }
    return (
      this.stats.errorMessage() ??
      (this.read()?.kind === 'bad' ? this.i18n.t('STATS.ERROR.BAD_ANSWER') : null)
    );
  });
  protected readonly state = computed<WidgetCardState>(() => {
    if (this.error() !== null) {
      return 'error';
    }
    return !this.waiting() && this.read()?.kind === 'empty' ? 'empty' : 'ready';
  });

  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.SEASONALITY'));

  /** The stores of the card, by name when it is one. */
  protected readonly placesLabel = computed(() => {
    const count = this.scope().places?.length ?? null;
    if (count === null) {
      return this.i18n.t('STATS.CARD.ALL_PLACES');
    }
    if (count === 1) {
      return this.ready()?.meta.places[0]?.name ?? this.i18n.t('STATS.CARD.ONE_PLACE');
    }
    return this.i18n.t('STATS.CARD.PLACES', { count });
  });

  /** The card offers its CSV once it shows its months. */
  protected readonly exportable = computed(
    () => !this.waiting() && this.error() === null && this.ready() !== null,
  );

  /** The CSV of the months: it does not follow the period of the filters, so the file says the stores instead. */
  protected exportCsv(): void {
    this.saveCsv(
      this.title(),
      [seasonalityTable(this.title(), this.ready()!.seasonality, this.texts)],
      {
        period: false,
        header: [{ label: this.i18n.t('STATS.FILTER.PLACES'), value: this.placesLabel() }],
      },
    );
  }

  /** The note of the month in progress: until when the year before is read, `null` when there is no such month. */
  protected readonly partial = computed(() => {
    const { seasonality, meta } = this.ready()!;
    return seasonality.months.some((month) => month.partial) && seasonality.cut !== null
      ? this.i18n.t('STATS.SEASONALITY.PARTIAL', {
          time: this.format.time(seasonality.cut, meta.timezone),
        })
      : null;
  });

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  /** The month of the server (`YYYY-MM`) as a month of the dimension, written, with its mark when it is in progress. */
  private monthName(month: string, partial: boolean): string {
    const name = this.format.dimension('month', { month });
    return partial ? this.i18n.t('STATS.SEASONALITY.IN_PROGRESS', { month: name }) : name;
  }

  /** The chart: the sold of each month and, when the year before has data, the same months a year earlier. */
  protected readonly chart = computed<ChartData>(() => {
    const { months } = this.ready()!.seasonality;
    return {
      categories: months.map((month) => this.monthName(month.month, month.partial)),
      series: [
        { name: this.i18n.t('STATS.SEASONALITY.CURRENT'), values: months.map((m) => m.value) },
        ...(months.some((month) => month.previous !== null)
          ? [
              {
                name: this.i18n.t('STATS.SEASONALITY.PREVIOUS'),
                values: months.map((month) => month.previous),
              },
            ]
          : []),
      ],
    };
  });

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.month'),
    this.i18n.t('STATS.COLUMN.revenue'),
    this.i18n.t('STATS.SEASONALITY.PREVIOUS'),
    this.i18n.t('STATS.SEASONALITY.CHANGE'),
  ]);

  /** A line of the table: the value, the year before and the change the server computed (a dash for what it could not). */
  private lineOf(
    name: string,
    value: number,
    previous: number | null,
    change: number | null,
  ): (string | TableCell)[] {
    return [
      name,
      this.format.money(value),
      previous === null ? NONE : this.format.money(previous),
      previous === null || change === null
        ? NONE
        : changeCellOf(ratioChangeOf(value, previous, change, 'revenue', this.changeTexts())),
    ];
  }

  protected readonly rows = computed(() =>
    this.ready()!.seasonality.months.map((month) =>
      this.lineOf(
        this.monthName(month.month, month.partial),
        month.value,
        month.previous,
        month.change,
      ),
    ),
  );

  protected readonly totals = computed(() => {
    const { totals } = this.ready()!.seasonality;
    return this.lineOf(this.i18n.t('STATS.TOTAL'), totals.value, totals.previous, totals.change);
  });

  protected readonly formatRevenue = (value: number): string =>
    this.format.measure('revenue', value);
}
