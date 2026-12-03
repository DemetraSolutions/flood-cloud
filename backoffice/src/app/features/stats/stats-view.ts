import { Component, computed, DestroyRef, effect, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { comparedAnswer, isCompareResponse } from './stats-compare';
import { StatsExport } from './stats-export';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';
import { hasDailySeries, sectionsFor, viewWithGrain } from './stats-grain';
import { grainOf, periodMaxDays } from './stats-period';
import { StatsProgressBar } from './stats-progress-bar';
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
 *
 * Unless the user turned it off ("Confronta con"), the request is a comparison of the period with
 * its reference (the previous period, or the previous year): the blocks draw side B as always and
 * show the change against side A beside it (a page can read the plain query only, or need the
 * comparison: see {@link StatsViewSpec.comparison}). The export is always the plain query. A page with a
 * series by day is read by day, week or month (`grain` in the URL, by day up to 62 days of period).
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
  /** The page as it is read: its series by day at the granularity in use. */
  protected readonly shown = computed(() => {
    const body = this.body();
    const view = this.view();
    return body === null
      ? view
      : viewWithGrain(view, grainOf(this.filters.grain(), periodMaxDays(body)));
  });
  /** What the period is compared with: the user's choice, unless the page reads the plain query. */
  private readonly reference = computed(() =>
    this.view().comparison === 'never' ? null : this.filters.reference(),
  );
  /** The page is comparing its period (it needs the comparison, and the user turned it off: nothing is asked). */
  protected readonly comparing = computed(() => this.reference() !== null);
  protected readonly stats = injectStatsQuery(
    () =>
      this.view().comparison === 'required' && !this.comparing() ? null : this.shown().queries,
    () => this.body(),
    () => this.reference(),
  );

  /** The answer as side B alone plus, for a comparison, what each row and total did against side A. */
  private readonly answer = computed(() => {
    const response = this.stats.response();
    if (response === null) {
      return null;
    }
    return isCompareResponse(response)
      ? comparedAnswer(response, this.shown().queries)
      : { meta: response.meta, results: response.results, comparison: null };
  });
  protected readonly results = computed(() => this.answer()?.results ?? null);
  /** The days the answer says it read (the first store's accounting days), `null` until there is an answer. */
  protected readonly days = computed(() => this.answer()?.meta.period ?? null);
  /** The blocks to draw for this answer: the ones the period allows. */
  protected readonly sections = computed(() => sectionsFor(this.shown().sections, this.days()));
  protected readonly comparison = computed(() => this.answer()?.comparison ?? null);
  private readonly announce = effect(() => {
    const results = this.results();
    if (results !== null) {
      this.answered.emit(results);
    }
  });
  /** Opening hour of the first store: where a chart by hour starts. */
  protected readonly startHour = computed(() => this.answer()?.meta.places[0]?.dayStart ?? null);
  private readonly texts: ReportTexts = {
    t: (key) => this.i18n.t(key),
    code: (dimension, value) => this.format.code(dimension, value),
  };
  private readonly offerGrain = effect(() =>
    this.filters.grainable.set(hasDailySeries(this.view())),
  );
  // The bar offers what this page can do: compare its period (unless it reads the plain query), and read a series by day by week or month.
  private readonly offerComparison = effect(() =>
    this.filters.comparable.set(this.view().comparison !== 'never'),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.filters.comparable.set(false);
      this.filters.grainable.set(false);
    });
  }

  /** What the export sends: `null` while there is nothing to export (no valid filters, no answer). */
  protected readonly exportSource = computed(() => {
    const body = this.body();
    if (body === null || this.stats.response() === null) {
      return null;
    }
    const source = exportSourceOf(body, this.view(), this.texts, this.results());
    // A page of analyses that only the page can draw has no file.
    return source.report.sections.length === 0 ? null : source;
  });
}
