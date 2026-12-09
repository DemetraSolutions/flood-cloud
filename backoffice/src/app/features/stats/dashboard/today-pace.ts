import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartSeries } from '../../../shared/ui/chart/chart.types';
import { Icon } from '../../../shared/ui/icon/icon';
import { Sparkline } from '../../../shared/ui/sparkline/sparkline';
import {
  WidgetCard,
  WidgetCardSpan,
  WidgetCardState,
} from '../../../shared/ui/widget-card/widget-card';
import { ChangeTexts, comparisonOf, statsChangeOf } from '../stats-compare';
import { StatsChange, StatsDelta } from '../stats-delta';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsFilters } from '../stats-filters';
import { COUNT_MEASURES, StatsFormat } from '../stats-format';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import { StatsValue } from '../stats-value';
import {
  AnyViewResponse,
  isTodayPace,
  isViewResponse,
  PaceHour,
  PaceMeasure,
  TodayPace as TodayPaceResult,
  viewAnswerOf,
  viewRequestOf,
} from '../stats-views';
import { StatsMeta } from '../stats.types';

/** Hours of a day. */
const HOURS = 24;
/** How many days the reference averages: with fewer that have sales the card says on how many. */
const REFERENCE_DAYS = 4;

/** A card of the day in progress: the sales, the covers, or the sold by hour. */
interface Part {
  readonly id: 'sales' | 'covers' | 'byHour';
  readonly title: string;
  readonly span: WidgetCardSpan;
  /** The measures of the figures of the card; none for the chart. */
  readonly measures: readonly PaceMeasure[];
}

const PARTS: readonly Part[] = [
  {
    id: 'sales',
    title: 'STATS.SECTION.SALES',
    span: 'half',
    measures: ['revenue', 'salesCount', 'averageTicket'],
  },
  {
    id: 'covers',
    title: 'STATS.SECTION.COVERS',
    span: 'half',
    measures: ['revenueWithCovers', 'covers', 'averagePerCover'],
  },
  { id: 'byHour', title: 'STATS.SECTION.REVENUE_BY_HOUR', span: 'full', measures: [] },
];

/** A figure of the day in progress: what it is so far, against the reference, with its projection and its trend. */
interface Figure {
  readonly id: PaceMeasure;
  readonly label: string;
  /** The value so far, `null` when there is nothing to divide by (a ratio). */
  readonly value: string | null;
  /** The change against the reference, none without a reference or when there is nothing to say. */
  readonly change: StatsChange | null;
  /** What the reference is (with its value when it has one), or that there is none. */
  readonly reference: string;
  /** The estimate of the end of the day, `null` when it cannot be told. */
  readonly projection: string | null;
  readonly spark: {
    readonly values: readonly (number | null)[];
    readonly reference: readonly (number | null)[] | null;
    readonly label: string;
  };
}

/** One hour of the chart, from the opening of the store: the entry of the answer (`null` when it has none) and whether the day has reached it. */
interface Slot {
  readonly hour: number;
  readonly entry: PaceHour | null;
  readonly reached: boolean;
}

/**
 * What is read from the answer of the view: `empty` when the server had nothing to say, `bad` when
 * the answer is not the one asked for, the day otherwise.
 */
type Read =
  | { readonly kind: 'empty' | 'bad' }
  | { readonly kind: 'ready'; readonly pace: TodayPaceResult; readonly meta: StatsMeta };

/**
 * The day in progress of the dashboard (the tab "Oggi"): the cards "Vendite" and "Coperti" and the
 * chart of the sold by hour, read from the view `todayPace` (one request, with the stores of the
 * filters). Every figure is what the day sold so far against the average of the same weekday of the
 * last four weeks cut at the same time of day (the change, and what the reference is: until when,
 * and on how many days when fewer than four had sales), with the estimate of the end of the day
 * under it and a sparkline of the sold by hour (the reference dashed). The chart draws the sold by
 * hour from the opening of the store, the average of the four weeks dashed. The cards follow the
 * request as the ones of {@link StatsView} do: the extraction while it runs (with "Annulla"), a
 * failure with "Riprova". It needs {@link StatsFilters} and {@link StatsFormat}.
 */
@Component({
  selector: 'fc-today-pace',
  imports: [
    Chart,
    Icon,
    Sparkline,
    StatsDelta,
    StatsExtractionStatus,
    StatsGuide,
    StatsValue,
    TPipe,
    WidgetCard,
  ],
  templateUrl: './today-pace.html',
  styleUrl: './today-pace.css',
})
export class TodayPace {
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  protected readonly parts = PARTS;
  /** The stores of the filters, the only thing the view takes. */
  private readonly scope = computed(() => this.filters.bodyFor('today'));
  protected readonly stats = injectStatsRequest<AnyViewResponse>('stats/views/stream', () =>
    viewRequestOf({ view: 'todayPace' }, this.scope(), null),
  );

  private readonly read = computed<Read | null>(() => {
    const response = this.stats.response();
    if (response === null) {
      return null;
    }
    if (!isViewResponse(response) || response.view !== 'todayPace') {
      return { kind: 'bad' };
    }
    const { meta, model } = viewAnswerOf(response);
    if (model === null) {
      return { kind: 'empty' };
    }
    return isTodayPace(model) ? { kind: 'ready', pace: model, meta } : { kind: 'bad' };
  });
  /** The day read, `null` while there is none (before the answer, with nothing to show or a bad answer). */
  protected readonly ready = computed(() => {
    const read = this.read();
    return read?.kind === 'ready' ? read : null;
  });

  /** The extraction runs, or the user cancelled it: the cards show it in place of their data. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  /** The message of the failure (a cancel is not one: the cards say it themselves). */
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

  /** The line under the title of every card: the day the server read. */
  protected readonly subtitle = computed(() => {
    const meta = this.ready()?.meta;
    return meta === undefined ? null : this.format.range(meta.period);
  });

  /** The stores of the cards, by name when it is one. */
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

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  /** What the reference is: the average of the last four weeks until the time of the cut, on how many days when not all four. */
  private readonly referenceText = computed(() => {
    const { pace, meta } = this.ready()!;
    const average =
      pace.cut === null
        ? this.i18n.t('STATS.TODAY_PACE.AVERAGE')
        : this.i18n.t('STATS.TODAY_PACE.AVERAGE_UNTIL', {
            time: this.format.time(pace.cut, meta.timezone),
          });
    if (pace.daysCounted >= REFERENCE_DAYS) {
      return average;
    }
    return pace.daysCounted === 1
      ? this.i18n.t('STATS.TODAY_PACE.ON_ONE_DAY', { text: average })
      : this.i18n.t('STATS.TODAY_PACE.ON_DAYS', { text: average, days: pace.daysCounted });
  });

  /** The 24 hours of the chart from the opening of the first store, each with its entry and whether the day has reached it. */
  private readonly slots = computed<Slot[]>(() => {
    const { pace, meta } = this.ready()!;
    const opening = Number(meta.places[0]?.dayStart.slice(0, 2) ?? 0);
    const byHour = new Map(pace.hours.map((entry) => [entry.hour, entry]));
    const cutHour =
      pace.cut === null
        ? null
        : Number(
            new Intl.DateTimeFormat('en-GB', {
              hour: 'numeric',
              hourCycle: 'h23',
              timeZone: meta.timezone,
            }).format(new Date(pace.cut)),
          );
    const reached = (index: number) =>
      cutHour === null || index <= (cutHour - opening + HOURS) % HOURS;
    return Array.from({ length: HOURS }, (_, index) => {
      const hour = (opening + index) % HOURS;
      return { hour, entry: byHour.get(hour) ?? null, reached: reached(index) };
    });
  });

  /** A value as the cards show it: the averaged counts (sales, covers) are whole numbers on screen, the amounts keep their cents. */
  private measureText(measure: PaceMeasure, value: number | null): string | null {
    return value === null
      ? null
      : this.format.measure(measure, COUNT_MEASURES.has(measure) ? Math.round(value) : value);
  }

  private changeOf(
    measure: PaceMeasure,
    reference: number | null,
    value: number | null,
  ): StatsChange | null {
    if (reference === null || value === null) {
      return null;
    }
    const scale = COUNT_MEASURES.has(measure) ? 1000 : 100;
    const change = statsChangeOf(
      comparisonOf(reference, value, scale),
      'both',
      false,
      measure,
      this.changeTexts(),
    );
    // Nothing to say (both sides are 0) shows no badge.
    return change.text === '–' ? null : change;
  }

  /** The figures of each card (the sales, the covers), `null` for the chart. */
  protected readonly figures = computed(() => {
    const { pace } = this.ready()!;
    const slots = this.slots();
    const referenceText = this.referenceText();
    const figuresOf = (measures: readonly PaceMeasure[]): Figure[] =>
      measures.map((measure) => {
        const value = pace.today[measure];
        const before = pace.reference?.[measure] ?? null;
        const beforeText = this.measureText(measure, before);
        const label = this.i18n.t(`STATS.COLUMN.${measure}`);
        return {
          id: measure,
          label,
          value: this.measureText(measure, value),
          change: this.changeOf(measure, before, value),
          reference:
            pace.reference === null
              ? this.i18n.t('STATS.TODAY_PACE.NO_HISTORY')
              : beforeText === null
                ? referenceText
                : this.i18n.t('STATS.COMPARISON.REFERENCE', {
                    value: beforeText,
                    period: referenceText,
                  }),
          projection: this.measureText(measure, pace.projection[measure]),
          spark: {
            values: slots.map((slot) =>
              slot.reached && slot.entry !== null ? slot.entry.today[measure] : null,
            ),
            reference:
              pace.reference === null
                ? null
                : slots.map((slot) => slot.entry?.reference?.[measure] ?? null),
            label: [
              this.i18n.t('STATS.SPARK.HOUR', { measure: label }),
              ...(pace.reference === null ? [] : [this.i18n.t('STATS.SPARK.REFERENCE')]),
            ].join(', '),
          },
        };
      });
    return new Map(PARTS.map((part) => [part.id, figuresOf(part.measures)]));
  });

  /** The chart of the sold by hour: today, and the average of the last four weeks dashed. */
  protected readonly chart = computed(() => {
    const { pace } = this.ready()!;
    const slots = this.slots();
    const series: ChartSeries[] = [
      {
        name: this.i18n.t('STATS.COLUMN.revenue'),
        values: slots.map((slot) =>
          slot.reached && slot.entry !== null ? slot.entry.today.revenue : null,
        ),
      },
      ...(pace.reference === null
        ? []
        : [
            {
              name: this.i18n.t('STATS.TODAY_PACE.SERIES'),
              dashed: true as const,
              values: slots.map((slot) => slot.entry?.reference?.revenue ?? null),
            },
          ]),
    ];
    return {
      categories: slots.map((slot) => this.format.dimension('hour', { hour: slot.hour })),
      series,
    };
  });

  protected readonly formatRevenue = (value: number): string =>
    this.format.measure('revenue', value);
}
