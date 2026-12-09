import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { apiErrorOf } from '../profile/sessions';
import { comparedAnswer, isCompareResponse } from './stats-compare';
import { StatsExport } from './stats-export';
import { StatsExportApi } from './stats-export-api';
import { fileNameOf } from './stats-export-csv';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';
import { sectionsFor, viewWithGrain } from './stats-grain';
import { Grain, grainOf, periodMaxDays } from './stats-period';
import { injectStatsQuery, statsErrorKey } from './stats-query';
import { STATS_REQUEST, StatsRequestState } from './stats-request';
import { StatsSection } from './stats-section';
import { exportSourceOf, ReportTexts, sectionExportSourceOf, StatsViewSpec } from './stats-spec';
import { isViewResponse, viewAnswerOf } from './stats-views';
import {
  ServerPeriod,
  StatsExportSource,
  StatsFilterBody,
  StatsRequestFilters,
  StatsResult,
} from './stats.types';

/** The state of the request of the {@link StatsView} that provides it, for the cards projected in it. */
function requestOfView(): StatsRequestState {
  return inject(StatsView).request;
}

/**
 * What a page of the statistics shows for one request: it sends the queries of the {@link StatsViewSpec}
 * with the filters of the section (or, with a `period`, with that period and the stores only), draws
 * each block from the answer in the cards of a grid (a block takes the row or, with `span: 'half'`,
 * half of it; an analysis with more charts and tables has a card for each, see `StatsSection`) and
 * offers the export of exactly those blocks (and "Stampa") in the bar above them; each card also
 * has "Esporta CSV" of its own data only (the file of the server, named after the block and the
 * period, or a CSV the card makes). Cards the page draws itself can be projected in the grid,
 * after the blocks: `<fc-widget-card span="full">` (or `half`) as content of the view; a component
 * projected there reads the state of the request ({@link STATS_REQUEST}: the extraction, a failure,
 * the subtitle and the comparison) to show it as the cards of the blocks do. Every card
 * has the period read under its title (with the hours and the reference), and the store by name
 * when the page reads one. The page reads one
 * extraction: while it runs every card shows it (the blocks of the server, the time elapsed,
 * "Annulla"), and a cancelled extraction or a failure is shown in every card with "Riprova" (both
 * act on the whole page). A page can add `counting` filters to the request and hear which row of
 * which block the user opens. It must run below the shell of the statistics.
 *
 * Unless the user turned it off ("Confronta con"), the request is a comparison of the period with
 * its reference (the previous period, or the previous year): the blocks draw side B as always and
 * show the change against side A beside it (a page can read the plain query only: see
 * {@link StatsViewSpec.comparison}). A page that is a view of the server ({@link StatsViewSpec.server}:
 * the ABC analysis, the margins, the growth) sends the view instead of the queries and its blocks
 * draw what the server derived. The export is always the plain query. A page with a
 * series by day is read by day, week or month (`grain` in the URL, by day up to 62 days of period):
 * the card of each series by day offers the choice.
 */
@Component({
  selector: 'fc-stats-view',
  imports: [StatsExport, StatsSection],
  providers: [{ provide: STATS_REQUEST, useFactory: requestOfView }],
  templateUrl: './stats-view.html',
  styleUrl: './stats-view.css',
})
export class StatsView {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly exportApi = inject(StatsExportApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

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

  /** The measure the page keeps (in the URL) for the blocks that offer a choice (the heat map), `null` for their first one. */
  readonly choice = input<string | null>(null);
  /** The user chose the measure of a block in its card (the heat map, what the ABC analysis classes by). */
  readonly choiceChange = output<{ readonly section: string; readonly value: string }>();

  private readonly body = computed<StatsFilterBody | null>(() => {
    const period = this.period();
    const base = period === null ? this.filters.body() : this.filters.bodyFor(period);
    const counting = this.counting();
    return base === null || counting === null ? base : { ...base, filters: counting };
  });
  /** The granularity the series by day are read at (by day while the filters are not valid). */
  private readonly grain = computed<Grain>(() => {
    const body = this.body();
    return body === null ? 'day' : grainOf(this.filters.grain(), periodMaxDays(body));
  });
  /** The page as it is read: its series by day at the granularity in use. */
  protected readonly shown = computed(() => viewWithGrain(this.view(), this.grain()));
  /** The view of the server the page asks for: none for a page of questions, or for one that only exists by day at another granularity. */
  private readonly server = computed(() => {
    const server = this.view().server;
    return server?.dailyOnly === true && this.grain() !== 'day' ? null : (server ?? null);
  });
  /** What the period is compared with: the user's choice, unless the page reads the plain query. */
  private readonly reference = computed(() =>
    this.view().comparison === 'never' ? null : this.filters.reference(),
  );
  /** The page is comparing its period (it needs the comparison, and the user turned it off: nothing is asked). */
  protected readonly comparing = computed(() => this.reference() !== null);
  protected readonly stats = injectStatsQuery(
    () => this.shown().queries,
    () => this.body(),
    () => this.reference(),
    () => this.server(),
    () => this.grain(),
  );

  /**
   * The answer as side B alone plus, for a comparison, what each row and total did against side A;
   * for a view of the server, also what the view derived (`model`, and `referenceModel` from the
   * reference period): the answers of the queries come with the view when the page asks for them.
   */
  private readonly answer = computed(() => {
    const response = this.stats.response();
    if (response === null) {
      return null;
    }
    if (isViewResponse(response)) {
      return viewAnswerOf(response, this.shown().queries);
    }
    return isCompareResponse(response)
      ? { ...comparedAnswer(response, this.shown().queries), model: null, referenceModel: null }
      : {
          meta: response.meta,
          results: response.results,
          comparison: null,
          model: null,
          referenceModel: null,
        };
  });
  protected readonly results = computed(() => this.answer()?.results ?? null);
  /** What the view of the server derived (the block of an analysis draws it), `null` without one. */
  protected readonly model = computed(() => this.answer()?.model ?? null);
  /** What the view derived from the reference period (the balance of the games of the reference), `null` without one. */
  protected readonly referenceModel = computed(() => this.answer()?.referenceModel ?? null);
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
  /** Time zone of the days of the answer, `null` until there is one. */
  protected readonly timezone = computed(() => this.answer()?.meta.timezone ?? null);
  /** Opening hour of the first store: where a chart by hour starts. */
  protected readonly startHour = computed(() => this.answer()?.meta.places[0]?.dayStart ?? null);
  private readonly texts: ReportTexts = {
    t: (key) => this.i18n.t(key),
    code: (dimension, value) => this.format.code(dimension, value),
  };
  // The bar offers what this page can do: compare its period (unless it reads the plain query).
  private readonly offerComparison = effect(() =>
    this.filters.comparable.set(this.view().comparison !== 'never'),
  );

  constructor() {
    this.destroyRef.onDestroy(() => this.filters.comparable.set(false));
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

  /** The failure of the extraction for the cards, `null` without one (a cancel is not a failure: the cards say it themselves). */
  protected readonly failure = computed(() =>
    this.stats.cancelled() ? null : this.stats.errorMessage(),
  );

  /** How many stores the page reads, `null` for all of them. */
  protected readonly places = computed(() => this.body()?.places?.length ?? null);

  /** The name of the one store the page reads: the answer names it (or a row of it does); `null` otherwise. */
  protected readonly placeName = computed(() => {
    const id = this.body()?.places?.[0];
    const answer = this.answer();
    if (this.places() !== 1 || answer === null) {
      return null;
    }
    const named = answer.meta.places.find((place) => place.id === id)?.name;
    if (typeof named === 'string' && named !== '') {
      return named;
    }
    const row = Object.values(answer.results)
      .flatMap((result) => result.rows)
      .find((one) => one['place'] === id && typeof one['placeLabel'] === 'string');
    return (row?.['placeLabel'] as string | undefined) ?? null;
  });

  /** The line under the title of every card: the days read, the hours asked and, comparing, the reference. */
  protected readonly subtitle = computed(() => {
    const days = this.days();
    if (days === null) {
      return null;
    }
    const body = this.body();
    const parts = [this.format.range(days)];
    if (body?.fromTime !== undefined || body?.toTime !== undefined) {
      parts.push(
        this.i18n.t('STATS.CARD.HOURS', { from: body.fromTime ?? '…', to: body.toTime ?? '…' }),
      );
    }
    const reference = this.comparison()?.a.period;
    if (reference !== undefined) {
      parts.push(this.i18n.t('STATS.CARD.REFERENCE', { period: this.format.range(reference) }));
    }
    return parts.join(' · ');
  });

  /** The state of the request for the cards the page projects (see {@link STATS_REQUEST}). */
  readonly request: StatsRequestState = {
    loading: this.stats.loading,
    progress: this.stats.progress,
    cancelled: this.stats.cancelled,
    error: this.failure,
    requestId: this.stats.requestId,
    subtitle: this.subtitle,
    startHour: this.startHour,
    comparison: this.comparison,
    model: this.model,
    referenceModel: this.referenceModel,
    cancel: () => this.stats.cancel(),
    retry: () => this.stats.reload(),
  };

  /** The blocks that are a series by day in the page as written: their card offers the granularity. */
  protected readonly grainable = computed(
    () =>
      new Set(
        this.view()
          .sections.filter((section) =>
            section.kind === 'shareSeries'
              ? section.time === 'day'
              : section.kind === 'table' && section.columns.includes('day'),
          )
          .map((section) => section.id),
      ),
  );

  /** What the "Esporta CSV" of each block sends, by the `id` of the block; a block a file cannot say has none. */
  protected readonly sectionExports = computed(() => {
    const body = this.body();
    const exports = new Map<string, StatsExportSource>();
    if (body === null || this.stats.response() === null) {
      return exports;
    }
    const view = this.view();
    for (const section of view.sections) {
      const source = sectionExportSourceOf(body, view, section.id, this.texts, this.results());
      if (source !== null) {
        exports.set(section.id, source);
      }
    }
    return exports;
  });

  /** The `id` of the block whose CSV is being made, `null` when none is. */
  protected readonly exporting = signal<string | null>(null);

  /**
   * Makes the CSV of one block (one at a time) and saves it; a failure is shown as a toast, in the
   * words of {@link statsErrorKey}.
   *
   * @param id The `id` of the block.
   */
  protected exportSection(id: string): void {
    if (this.exporting() !== null) {
      return;
    }
    // A block offers its CSV only with an answer, which was read for the group in use.
    const source = this.sectionExports().get(id)!;
    this.exporting.set(id);
    this.exportApi
      .download(
        this.filters.groupId()!,
        { ...source, format: 'csv' },
        'export',
        fileNameOf(source.report.title, 'csv', this.days()),
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        error: (error: unknown) => {
          const failure = apiErrorOf(error);
          this.toast.error(
            this.i18n.t(failure === null ? 'ERRORS.GENERIC.MESSAGE' : statsErrorKey(failure)),
          );
          this.exporting.set(null);
        },
        complete: () => this.exporting.set(null),
      });
  }
}
