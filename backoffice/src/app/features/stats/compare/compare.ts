import { HttpClient } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, inject, resource } from '@angular/core';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../../core/i18n/language';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ChartSeries } from '../../../shared/ui/chart/chart.types';
import { Chart } from '../../../shared/ui/chart/chart';
import { WidgetCard, WidgetCardState } from '../../../shared/ui/widget-card/widget-card';
import { loadOperators } from '../operators/operators-users';
import { StatsExport } from '../stats-export';
import { StatsExportApi } from '../stats-export-api';
import { CsvCell, csvKindOf, csvOf, CsvTable, fileNameOf } from '../stats-export-csv';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import {
  StatsViewResponse,
  StatsViewSidesMeta,
  Waterfall,
  WaterfallsResult,
  WaterfallStep,
} from '../stats-views';
import { StatsDimension, StatsMeasure, StatsRow } from '../stats.types';
import { CompareFilters } from './compare-filters';
import { CompareSide } from './compare-side';
import { CompareTable } from './compare-table';
import {
  BREAKDOWN_LIMIT,
  BREAKDOWN_TABLES,
  CompareBody,
  CompareFormat,
  CompareLine,
  CompareResult,
  CompareRow,
  Comparison,
  COMPARE_QUERIES,
  compareLine,
  compareReport,
  dayChart,
  mergeHidden,
  rankingOf,
  RANK_LIMIT,
  RANKINGS,
  statsRowOf,
  WORSE_WHEN_HIGHER,
  TOTAL_MEASURES,
} from './compare-views';

/** The step names of a waterfall that do not depend on its rows, by the kind of the step. */
const STEP_KEYS = {
  start: 'STATS.COMPARE.WATERFALL.START',
  volume: 'STATS.COMPARE.WATERFALL.VOLUME',
  ticket: 'STATS.COMPARE.WATERFALL.TICKET',
  others: 'STATS.OTHERS',
  end: 'STATS.COMPARE.WATERFALL.END',
} as const;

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
  /** The rows of the comparison the lines are made of (the total last), for the CSV of the card. */
  readonly rows: readonly CsvLine[];
  /** The waterfall above the table, from the total of A to the total of B by row; `null` for the tables that have none. */
  readonly waterfall: WaterfallView | null;
  /** The most rows the table has when the server cut it on a side, `null` when it did not. */
  readonly truncated: number | null;
}

/** A ranking of the page: its ten best of A and the ten best of B that are not among them. */
interface RankingBlock {
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly top: readonly CompareLine[];
  readonly onlyB: readonly CompareLine[];
  /** The numbers of the two tables, for the CSV of the card. */
  readonly topRows: readonly CsvLine[];
  readonly onlyBRows: readonly CsvLine[];
  /** The waterfall above the tables; `null` for the rankings that have none. */
  readonly waterfall: WaterfallView | null;
  /** The most rows read for each side when the server cut the ranking on one of them, `null` when it did not. */
  readonly truncated: number | null;
}

/** A line of a table of the comparison as the CSV of its card writes it: its name and the numbers of the two sides. */
interface CsvLine {
  readonly label: string;
  readonly measure: StatsMeasure;
  readonly comparison: Comparison;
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
 * ten that changed the most and a step for all the others). The server computes them (the view
 * `compareWaterfalls`, asked together with the raw answers of the tables in one request: the page
 * only names the steps) and they are not in the export.
 *
 * Every block is a card of a grid (`fc-widget-card`, with the two periods as the subtitle of each),
 * each one the whole row (a table of five columns would scroll in half of it): the totals, the
 * waterfall of the ticket, the sold by day, the three rankings, the companies, the stores and the
 * operators. While the answer is read each card
 * shows the wait (`fc-stats-extraction-status`: the blocks of the server, "Annulla"), a failure is
 * shown in every card with "Riprova"; a table the server cut says so under it.
 *
 * Every block has the info button of its guide in the corner of its card (family `compare`: the three
 * rankings share one guide, the three breakdowns another, the two waterfalls by contribution a
 * third) and, once the answer is there, "Esporta CSV" with what the card shows (made on the page:
 * A, B, the difference and the change of each line, the steps of its waterfall, the days of both
 * periods), named after the card and the period of B. The export of the page stays as it is.
 */
@Component({
  selector: 'fc-stats-compare',
  imports: [
    Chart,
    CompareSide,
    CompareTable,
    NgTemplateOutlet,
    StatsExport,
    StatsExtractionStatus,
    StatsGuide,
    TPipe,
    WidgetCard,
  ],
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
  private readonly exportApi = inject(StatsExportApi);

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

  /** What the export sends: the two sides and the questions of the page. */
  private readonly body = computed<CompareBody | null>(() => {
    const sides = this.compareFilters.bodies();
    return sides === null ? null : { ...sides, queries: COMPARE_QUERIES };
  });
  /** What the page asks the server: the view of the waterfalls and, beside it, the raw answers of the tables. */
  private readonly viewBody = computed(() => {
    const sides = this.compareFilters.bodies();
    return sides === null ? null : { view: 'compareWaterfalls', ...sides, tables: true };
  });
  protected readonly read = injectStatsRequest<StatsViewResponse<WaterfallsResult, CompareResult>>(
    'stats/views/stream',
    () => this.viewBody(),
  );
  private readonly answer = this.read.response;
  /** The extraction runs, or the user cancelled it: the cards show its state in place of their data. */
  protected readonly waiting = computed(() => this.read.loading() || this.read.cancelled());
  /** The failure of the extraction for the cards, `null` without one (a cancel is not a failure: the cards say it themselves). */
  protected readonly failure = computed(() =>
    this.read.cancelled() ? null : this.read.errorMessage(),
  );
  protected readonly state = computed<WidgetCardState>(() =>
    this.failure() === null ? 'ready' : 'error',
  );
  private readonly results = computed<Readonly<Record<string, CompareResult | undefined>>>(
    () => this.answer()?.tables ?? {},
  );
  /** What the server says of each side (the view of two sides always answers both). */
  private readonly meta = computed(() => this.answer()?.meta as StatsViewSidesMeta | undefined);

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
    const meta = this.meta();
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
  private label(dimension: StatsDimension, row: StatsRow, others = false): string {
    if (others) {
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
    return this.format.dimension(dimension, row);
  }

  private lines(
    rows: readonly CompareRow[],
    dimension: StatsDimension,
    measure: StatsMeasure,
  ): CompareLine[] {
    return rows.map((row) =>
      compareLine(
        this.label(dimension, statsRowOf(row), row.others),
        row.values[measure]!,
        this.money,
      ),
    );
  }

  /** The rows of a table as the CSV writes them. */
  private csvLines(
    rows: readonly CompareRow[],
    dimension: StatsDimension,
    measure: StatsMeasure,
  ): CsvLine[] {
    return rows.map((row) => ({
      label: this.label(dimension, statsRowOf(row), row.others),
      measure,
      comparison: row.values[measure]!,
    }));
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
   * A waterfall to draw: the steps of the result with their names; while the answer is being
   * read, an empty one (the chart shows its loading state); `null` when there is nothing to show.
   */
  private waterfallView(
    waterfall: Waterfall | null | undefined,
    label: string,
    dimension: StatsDimension | null,
  ): WaterfallView | null {
    if (waterfall === null || waterfall === undefined) {
      return this.read.loading() ? { label, categories: [], series: [] } : null;
    }
    return {
      label,
      categories: waterfall.steps.map((step) => this.stepName(step, dimension)),
      series: [
        {
          name: this.i18n.t('STATS.COMPARE.WATERFALL.SERIES'),
          values: waterfall.steps.map((step) => step.value),
        },
      ],
    };
  }

  /** The name of a step of a waterfall: the fixed ones by their kind, a row by its dimension. */
  private stepName(step: WaterfallStep, dimension: StatsDimension | null): string {
    return step.kind === 'row'
      ? this.label(dimension!, step.key!)
      : this.i18n.t(STEP_KEYS[step.kind]);
  }

  /** `limit` when the server cut the rows of a result on either side, `null` otherwise. */
  private cut(result: CompareResult | undefined, limit: number): number | null {
    return result?.truncated.a === true || result?.truncated.b === true ? limit : null;
  }

  /** From the sold of A to the sold of B in the effect of the number of sales and the one of the average ticket. */
  protected readonly ticketSteps = computed(() =>
    this.waterfallView(
      this.answer()?.result?.ticket,
      this.i18n.t('STATS.COMPARE.WATERFALL.TICKET_TITLE'),
      null,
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
        topRows: this.csvLines(ranked.top, spec.dimension, 'lineRevenue'),
        onlyBRows: this.csvLines(ranked.onlyB, spec.dimension, 'lineRevenue'),
        waterfall:
          spec.id === 'categories'
            ? this.waterfallView(
                this.answer()?.result?.categories,
                this.i18n.t('STATS.COMPARE.WATERFALL.CATEGORIES_TITLE'),
                spec.dimension,
              )
            : null,
        truncated: this.cut(result, RANK_LIMIT),
      };
    }),
  );

  /** The sold by company, store and operator, every row and the total. */
  protected readonly breakdowns = computed<readonly Block[]>(() =>
    BREAKDOWN_TABLES.map((spec) => {
      const result = this.results()[spec.id];
      const rows =
        result === undefined
          ? []
          : spec.dimension === 'operator'
            ? mergeHidden(result.rows, 'operator')
            : result.rows;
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
                ...this.lines(rows, spec.dimension, 'revenue'),
                compareLine(
                  this.i18n.t('STATS.COMPARE.TOTAL'),
                  result.totals['revenue']!,
                  this.money,
                ),
              ],
        rows:
          result === undefined
            ? []
            : [
                ...this.csvLines(rows, spec.dimension, 'revenue'),
                {
                  label: this.i18n.t('STATS.COMPARE.TOTAL'),
                  measure: 'revenue',
                  comparison: result.totals['revenue']!,
                },
              ],
        truncated: this.cut(result, BREAKDOWN_LIMIT),
        waterfall:
          spec.id === 'places'
            ? this.waterfallView(
                this.answer()?.result?.places,
                this.i18n.t('STATS.COMPARE.WATERFALL.PLACES_TITLE'),
                spec.dimension,
              )
            : null,
      };
    }),
  );

  /** A card offers its CSV once the answer is there (not while it is read again). */
  protected readonly exportable = computed(
    () => this.answer() !== null && !this.waiting() && this.failure() === null,
  );

  /** "Esporta CSV" of a card: what it shows, made here and saved (named after the card and the period of B). */
  protected exportCard(id: string): void {
    const meta = this.meta()!;
    const { title, tables } = this.cardTables(id);
    const header = (['a', 'b'] as const).map((side) => ({
      label: this.i18n.t(`STATS.COMPARE.SIDE_${side.toUpperCase()}`),
      value: this.format.range(meta[side].period),
    }));
    const text = csvOf({ title, header, tables }, this.format.decimalSeparator());
    this.exportApi.saveText(
      text,
      'text/csv;charset=utf-8',
      fileNameOf(title, 'csv', meta.b.period),
    );
  }

  /**
   * The title of a card and the tables of its CSV.
   *
   * @param id `total`, `ticket`, `byDay`, `ranking:<id>` or `breakdown:<id>`.
   */
  private cardTables(id: string): { title: string; tables: CsvTable[] } {
    const t = (key: string) => this.i18n.t(key);
    if (id === 'total') {
      const totals = this.results()['total']!.totals;
      const title = t('STATS.COMPARE.SECTION.total');
      return {
        title,
        tables: [
          this.compareTable(
            title,
            t('STATS.COMPARE.MEASURE'),
            TOTAL_MEASURES.map((measure) => ({
              label: t(`STATS.COLUMN.${measure}`),
              measure,
              comparison: totals[measure]!,
            })),
          ),
        ],
      };
    }
    if (id === 'ticket') {
      const waterfall = this.ticketSteps()!;
      return { title: waterfall.label, tables: [this.waterfallTable(waterfall)] };
    }
    if (id === 'byDay') {
      const title = t('STATS.COMPARE.SECTION.byDay');
      const rows = this.results()['byDay']!.rows.filter(
        (row) => typeof row['dayIndex'] === 'number',
      );
      const day = (value: unknown) => (typeof value === 'string' ? value : '');
      return {
        title,
        tables: [
          {
            title,
            columns: [
              t('STATS.COMPARE.DAY_NUMBER'),
              t('STATS.COMPARE.DAY_A'),
              t('STATS.COMPARE.DAY_B'),
              t('STATS.COMPARE.A'),
              t('STATS.COMPARE.B'),
            ],
            rows: rows.map((row) => [
              String(row['dayIndex']),
              day(row['dayA']),
              day(row['dayB']),
              { kind: 'amount', value: row['dayA'] === null ? null : row.values['revenue']!.a },
              { kind: 'amount', value: row['dayB'] === null ? null : row.values['revenue']!.b },
            ]),
          },
        ],
      };
    }
    if (id.startsWith('ranking:')) {
      const block = this.rankings().find((one) => `ranking:${one.id}` === id)!;
      return {
        title: block.title,
        tables: [
          ...(block.waterfall === null ? [] : [this.waterfallTable(block.waterfall)]),
          this.compareTable(t('STATS.COMPARE.TOP_A'), block.heading, block.topRows),
          ...(block.onlyBRows.length === 0
            ? []
            : [this.compareTable(t('STATS.COMPARE.ONLY_B'), block.heading, block.onlyBRows)]),
        ],
      };
    }
    const block = this.breakdowns().find((one) => `breakdown:${one.id}` === id)!;
    return {
      title: block.title,
      tables: [
        ...(block.waterfall === null ? [] : [this.waterfallTable(block.waterfall)]),
        this.compareTable(block.title, block.heading, block.rows),
      ],
    };
  }

  /** A table of A, B, the difference and the change in percent (with 2 decimals, empty when A is 0). */
  private compareTable(title: string, heading: string, lines: readonly CsvLine[]): CsvTable {
    const t = (key: string) => this.i18n.t(key);
    return {
      title,
      columns: [
        heading,
        t('STATS.COMPARE.A'),
        t('STATS.COMPARE.B'),
        t('STATS.COMPARE.DIFF'),
        t('STATS.COMPARE.PCT'),
      ],
      rows: lines.map(({ label, measure, comparison }): CsvCell[] => {
        const kind = csvKindOf(measure);
        return [
          label,
          { kind, value: comparison.a },
          { kind, value: comparison.b },
          { kind, value: comparison.diff },
          { kind: 'amount', value: comparison.pct },
        ];
      }),
    };
  }

  /** The steps of a waterfall: the start, the signed changes and the end. */
  private waterfallTable(waterfall: WaterfallView): CsvTable {
    const values = waterfall.series[0]!.values;
    return {
      title: waterfall.label,
      columns: [
        this.i18n.t('STATS.COMPARE.MEASURE'),
        this.i18n.t('STATS.COMPARE.WATERFALL.SERIES'),
      ],
      rows: waterfall.categories.map((category, index) => [
        category,
        { kind: 'amount', value: values[index]! },
      ]),
    };
  }

  constructor() {
    this.stats.scope.set('none');
    inject(DestroyRef).onDestroy(() => this.stats.scope.set('full'));
  }
}
