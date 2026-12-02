import { Component, computed, effect, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { StatsExport } from './stats-export';
import { StatsFilters } from './stats-filters';
import { StatsProgressBar } from './stats-progress-bar';
import { StatsFormat } from './stats-format';
import { injectStatsQuery } from './stats-query';
import { StatsSection } from './stats-section';
import { exportSourceOf, ReportTexts, StatsViewSpec } from './stats-spec';
import { ServerPeriod, StatsFilterBody, StatsRequestFilters, StatsResult } from './stats.types';

/**
 * What a page of the statistics shows for one request: it sends the queries of the {@link StatsViewSpec}
 * with the filters of the section (or, with a `period`, with that period and the stores only), draws
 * each block from the answer and offers the export of exactly those blocks (and "Stampa"). While the
 * answer is awaited the blocks show their loading state under a progress bar ("Elaborazione:
 * blocco n di m") with "Annulla"; a cancelled extraction or a failure replaces them with the message
 * and a retry. A page can add `counting` filters to the request and hear which row of which block
 * the user opens. It must run below the shell of the statistics.
 */
@Component({
  selector: 'fc-stats-view',
  imports: [ErrorState, StatsExport, StatsProgressBar, StatsSection, TPipe],
  templateUrl: './stats-view.html',
  styleUrl: './stats-view.css',
})
export class StatsView {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The questions and the blocks. Keep it a constant per view: a new object is a new request. */
  readonly view = input.required<StatsViewSpec>();
  /** A period the page fixes (the dashboard); `null` to use the period and the hours of the filter bar. */
  readonly period = input<ServerPeriod | null>(null);

  /** Filters on what is counted that the page adds to the request (the categories, the operators…); `null` for none. */
  readonly counting = input<StatsRequestFilters | null>(null);
  /** A row the user opened: the block it is in and its key (the id of a category, of an operator…). */
  readonly open = output<{ readonly section: string; readonly key: string }>();

  /** The answers of the page each time a new one arrives (for a page that reads more than the blocks show). */
  readonly answered = output<Readonly<Record<string, StatsResult>>>();

  private readonly body = computed<StatsFilterBody | null>(() => {
    const period = this.period();
    const base = period === null ? this.filters.body() : this.filters.bodyFor(period);
    const counting = this.counting();
    return base === null || counting === null ? base : { ...base, filters: counting };
  });
  protected readonly stats = injectStatsQuery(
    () => this.view().queries,
    () => this.body(),
  );

  protected readonly results = computed(() => this.stats.response()?.results ?? null);
  private readonly announce = effect(() => {
    const results = this.results();
    if (results !== null) {
      this.answered.emit(results);
    }
  });
  /** Opening hour of the first store: where a chart by hour starts. */
  protected readonly startHour = computed(
    () => this.stats.response()?.meta.places[0]?.dayStart ?? null,
  );
  private readonly texts: ReportTexts = {
    t: (key) => this.i18n.t(key),
    code: (dimension, value) => this.format.code(dimension, value),
  };
  /** What the export sends: `null` while there is nothing to export (no valid filters, no answer). */
  protected readonly exportSource = computed(() => {
    const body = this.body();
    return body === null || this.stats.response() === null
      ? null
      : exportSourceOf(body, this.view(), this.texts, this.results());
  });
}
