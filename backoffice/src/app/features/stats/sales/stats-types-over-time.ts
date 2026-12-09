import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { injectStatsCardCsv } from '../stats-card-csv';
import { CsvTexts, shareSeriesTableOf } from '../stats-export-tables';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { Grain, grainOf, periodMaxDays } from '../stats-period';
import { injectStatsRequest } from '../stats-query';
import { StatsShareSeries } from '../series/stats-share-series';
import {
  AnyViewResponse,
  isViewResponse,
  ShareSeries,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';
import { CalendarDimension, StatsDimension } from '../stats.types';

/** What the card asks: the mix of the document types, by the granularity of the page, and nothing else. */
const SPEC = {
  view: 'shareSeries',
  params: { mix: 'documentTypes' },
  grain: true,
} as const;

/**
 * The mix of the document types over time (the card "Tipi documento nel tempo" of the sales, tab
 * Types), read from the view `shareSeries` with its own request: the view only answers the series
 * (not the tables of the page), so the card sits beside the page and does not share its request.
 * It follows the period, the stores and the granularity of the filters (by day up to 62 days of
 * period, by week or month beyond), and shows the extraction with "Annulla", a failure with
 * "Riprova" and an empty state without sales. It needs {@link StatsFilters}.
 */
@Component({
  selector: 'fc-stats-types-over-time',
  imports: [StatsExtractionStatus, StatsGuide, StatsShareSeries, TPipe, WidgetCard],
  templateUrl: './stats-types-over-time.html',
})
export class StatsTypesOverTime {
  private readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly format = inject(StatsFormat);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };
  private readonly saveCsv = injectStatsCardCsv();

  /** The filters to send with the granularity of the series, `null` while the filters have no period. */
  private readonly asked = computed(() => {
    const body = this.filters.body();
    return body === null
      ? null
      : { body, grain: grainOf(this.filters.grain(), periodMaxDays(body)) };
  });
  protected readonly stats = injectStatsRequest<AnyViewResponse>('stats/views/stream', () => {
    const asked = this.asked();
    return asked === null ? null : viewRequestOf(SPEC, asked.body, null, asked.grain);
  });

  /** The series of the answer, `null` while there is none (before the answer, nothing to share or another answer). */
  protected readonly series = computed<ShareSeries | null>(() => {
    const response = this.stats.response();
    if (response === null || !isViewResponse(response) || response.view !== 'shareSeries') {
      return null;
    }
    const model = viewAnswerOf(response).model as { series?: Record<string, ShareSeries | null> };
    return model?.series?.['documentType'] ?? null;
  });
  /** The calendar dimension of the series: read only while a series is drawn, so there is a request. */
  protected readonly time = computed(() => this.asked()!.grain as StatsDimension);
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.TYPE_SHARE_TIME'));
  /** The extraction runs, or the user cancelled it. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  protected readonly error = computed(() =>
    this.stats.cancelled() ? null : this.stats.errorMessage(),
  );
  /** The card offers its CSV once it shows its series. */
  protected readonly exportable = computed(
    () => !this.waiting() && this.error() === null && this.series() !== null,
  );

  /** Saves the CSV of the series: a row per period and document type, with the amount and its share. */
  protected exportCsv(): void {
    const table = shareSeriesTableOf(
      this.title(),
      {
        kind: 'shareSeries',
        id: 'typeShareTime',
        title: this.title(),
        time: this.time() as CalendarDimension,
        dimension: 'documentType',
        measure: 'revenue',
        note: '',
      },
      this.series(),
      this.texts,
    );
    this.saveCsv(this.title(), [table], {
      days: viewAnswerOf(this.stats.response()!).meta.period,
    });
  }

  protected readonly state = computed<WidgetCardState>(() => {
    if (this.error() !== null) {
      return 'error';
    }
    return !this.waiting() && this.stats.response() !== null && this.series() === null
      ? 'empty'
      : 'ready';
  });
}
