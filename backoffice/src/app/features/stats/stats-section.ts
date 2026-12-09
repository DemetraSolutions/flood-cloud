import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData, ChartSeries } from '../../shared/ui/chart/chart.types';
import { Icon } from '../../shared/ui/icon/icon';
import { Sparkline } from '../../shared/ui/sparkline/sparkline';
import { SelectOption } from '../../shared/ui/select/select';
import { WidgetCard } from '../../shared/ui/widget-card/widget-card';
import { ABC_CHOICES } from './categories/categories-views';
import { StatsAbc } from './categories/stats-abc';
import { StatsCategoryTree } from './categories/stats-category-tree';
import { StatsCategoryTreemap } from './categories/stats-category-treemap';
import { StatsGrowth } from './categories/stats-growth';
import { StatsMargins } from './categories/stats-margins';
import { Comparison, CompareRow } from './compare/compare-views';
import { customerFiguresOf } from './customers/customer-figures';
import { StatsAttention } from './operators/stats-attention';
import { StatsCalendar } from './series/stats-calendar';
import { StatsShareSeries } from './series/stats-share-series';
import {
  ChangeTexts,
  comparisonOf,
  sideAOf,
  statsChangeOf,
  StatsComparison,
  sumRows,
} from './stats-compare';
import { StatsChange as Change, StatsDelta } from './stats-delta';
import { StatsExportApi } from './stats-export-api';
import { csvOf, CsvTable, fileNameOf } from './stats-export-csv';
import {
  abcTableOf,
  attentionTableOf,
  calendarTableOf,
  CsvTexts,
  growthTableOf,
  marginsTableOf,
  shareSeriesTableOf,
} from './stats-export-tables';
import { StatsExtractionStatus } from './stats-extraction-status';
import { StatsFilters } from './stats-filters';
import {
  HIDDEN_OPERATORS,
  MEASURE_OPTIONS,
  NON_ADDITIVE_MEASURES,
  StatsFormat,
  UNALLOCATED_PRODUCT,
  UNREGISTERED_CUSTOMER,
} from './stats-format';
import {
  AbcSection,
  ColumnKey,
  isDerivedKey,
  isDimensionKey,
  isFieldKey,
  isShareKey,
  KpiSection,
  StatsSection as StatsSectionSpec,
  SectionJoin,
  SectionSpan,
  SummaryRow,
  SummarySection,
  TableSection,
} from './stats-spec';
import { StatsGuide } from './stats-guide';
import { sparkSeriesOf } from './stats-spark';
import { DayRange, elapsedDays, GRAINS } from './stats-period';
import { StatsProgress } from './stats-stream';
import { StatsTable, TableCell } from './stats-table';
import { StatsValue } from './stats-value';
import {
  AbcResult,
  AttentionResult,
  BalanceLine,
  BalanceResult,
  DailyResult,
  GrowthResult,
  HeatResult,
  MarginsResult,
  ShareResult,
} from './stats-views';
import { StatsHeat } from './time-slots/stats-heat';
import { HeatMeasure } from './time-slots/time-slots-views';
import {
  CALENDAR_DIMENSIONS,
  OTHERS,
  StatsDimension,
  StatsMeasure,
  StatsQuery,
  StatsResult,
  StatsRow,
} from './stats.types';

/** Hours in a day, the points of a chart by hour. */
const HOURS = 24;

/** Fewest days of a period for each weekday of a heat map to be read at least twice. */
export const HEAT_MIN_DAYS = 14;

/** The media type of a CSV made on the page. */
const CSV_TYPE = 'text/csv;charset=utf-8';

/**
 * What a card of a block draws: `block` is the content of a block drawn in one card; the analyses
 * of the page with more than one chart or table (ABC, margins, growth, attention) have one card
 * each; `growth-off` is the card of the growth while the comparison is off.
 */
export type CardBody =
  | 'block'
  | 'abc-figures'
  | 'abc-pareto'
  | 'abc-ranking'
  | 'margins-scatter'
  | 'margins-review'
  | 'margins-ranking'
  | 'growth-chart'
  | 'growth-up'
  | 'growth-down'
  | 'growth-off'
  | 'attention-figures'
  | 'attention-table';

/** One card of a block: what it draws, its title, its guide, its width and where its CSV comes from. */
export interface CardPart {
  /** Unique in the page. */
  readonly id: string;
  readonly body: CardBody;
  /** Already translated. */
  readonly title: string;
  readonly guide: string | undefined;
  readonly span: SectionSpan;
  /** `server` for the file of the block, `client` for one made on the page from what the card shows, `null` for none. */
  readonly csv: 'server' | 'client' | null;
}

/** A note of a card: a dictionary key and what goes in it. */
interface Note {
  readonly key: string;
  readonly params?: Record<string, string | number>;
}

/** What the balance of the games says before there is an answer (it is hidden then): nothing sold, nothing paid out. */
const NO_BALANCE: BalanceResult = {
  lines: [],
  soldTotal: 0,
  winsCountTotal: 0,
  winsAmountTotal: 0,
  soldTruncated: false,
  winsTruncated: false,
};

/** A number of a row of the answer, 0 where the server left it out (or answered `null`). */
function numberOf(row: StatsRow | undefined, key: string): number {
  const value = row?.[key];
  return typeof value === 'number' ? value : 0;
}

/** The numbers of a line of the balance of the games: sold, winnings, amount won and balance. */
function figuresOfLine(line: BalanceLine): number[] {
  return [line.soldAmount, line.winsCount, line.winsAmount, line.soldAmount - line.winsAmount];
}

/** The totals of the balance of the games, in the order of {@link figuresOfLine}. */
function totalsOfBalance(balance: BalanceResult): number[] {
  return [
    balance.soldTotal,
    balance.winsCountTotal,
    balance.winsAmountTotal,
    balance.soldTotal - balance.winsAmountTotal,
  ];
}

/** Parts of a unit the sums of the rows are exact to (thousandths: the quantity of a weighed product). */
const SUM_SCALE = 1000;

/** The average of an amount over a count, 0 when the count is 0 (as the server answers an average with no sale). */
function averageOf(amount: number, count: number): number {
  return count === 0 ? 0 : amount / count;
}

/** A total of an answer, 0 where there is none. */
function totalOf(result: StatsResult | undefined, key: string): number {
  return result?.totals[key] ?? 0;
}

/** A column of the table on the page: one of the spec, or one of the two that follow its main measure. */
type PageColumn = ColumnKey | 'mainShare' | 'mainChange';

/** A line of a table of the page: the row, the row of the other query that goes with it, and what the comparison says of it. */
interface Line {
  readonly row: StatsRow;
  readonly joined: StatsRow | undefined;
  /** The row of the comparison (side A and B) this line is, when the page compares and the line has one. */
  readonly compare?: CompareRow;
}

/** A big number: its label and value (`null` when the rows cannot tell it), and with a comparison the change against the reference and what the reference is. */
interface Figure {
  readonly id: string;
  readonly label: string;
  readonly value: string | null;
  readonly change?: Change;
  readonly reference?: string;
  /** The trend of the number over the period (and the reference, aligned with it), when the block asks for one. */
  readonly spark?: FigureSpark;
}

/** What a sparkline under a big number draws: the series, the reference dashed and what they are (its accessible name). */
interface FigureSpark {
  readonly values: readonly (number | null)[];
  readonly reference: readonly (number | null)[] | null;
  readonly label: string;
}

/** The dimensions a series by time can be compared over by position: the days, weeks and months, and the hours of the day. */
const COMPARABLE_SERIES: ReadonlySet<string> = new Set<string>([...CALENDAR_DIMENSIONS, 'hour']);

/**
 * One block of a page of the statistics, written as data ({@link StatsSectionSpec}) and drawn from
 * the answers of the request: a table of rows with its totals line and, if there is one, the chart
 * of a measure over the first dimension (comparing, the bars of the reference beside the bars and
 * the dashed line of the reference on a series by time); a short table whose lines are measures;
 * big numbers; a heat map; or an analysis of the page.
 * Numbers and names are formatted by {@link StatsFormat} (it must run below the shell of the
 * statistics). Nothing is invented: a table shows the rows the server answered (and the stores that
 * only have rows in the joined query), but every big number is 0 when there is none.
 *
 * It is drawn in one {@link WidgetCard} per chart or table ({@link CardPart}: the analyses with more
 * charts and tables have more cards, each one a cell of the grid of the page: the host is
 * `display: contents`). Each card has the guide in the info corner, its own controls (the measure
 * of the heat map, what the ABC analysis classes by, the granularity of a series by time) and
 * "Esporta CSV" in the actions: the file of the server for a block a file can say (when
 * `exportable`, see `export`), else a CSV made here from what the card shows, in the same format
 * (none for the treemap). The page has one extraction: while it runs, or after the user cancelled
 * it, every card shows it ({@link StatsExtractionStatus}, with "Annulla" and "Riprova" for the whole
 * page: `cancel`, `retry`; only the first card of the page announces it, see `announce`); a failure
 * is the error state of the card, with "Riprova". With the data, each card starts with its context
 * (the subtitle with the period, the stores it represents, by name when there is one); the first
 * card of the block adds its notes (what the data says of itself, a cut answer, a period too short
 * for a heat map) and, when the day in progress was cut, that the period is partial.
 */
@Component({
  selector: 'fc-stats-section',
  imports: [
    Button,
    Chart,
    Icon,
    NgTemplateOutlet,
    StatsAbc,
    StatsAttention,
    StatsCalendar,
    StatsCategoryTree,
    StatsCategoryTreemap,
    StatsDelta,
    StatsExtractionStatus,
    StatsGrowth,
    StatsGuide,
    StatsHeat,
    StatsMargins,
    StatsShareSeries,
    StatsTable,
    Sparkline,
    StatsValue,
    TPipe,
    WidgetCard,
  ],
  templateUrl: './stats-section.html',
  styleUrls: ['./stats-control.css', './stats-section.css'],
})
export class StatsSection {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly exportApi = inject(StatsExportApi);

  /** The block to draw. */
  readonly spec = input.required<StatsSectionSpec>();
  /** The answers of the request by the `id` of the query, `null` until there are some. */
  readonly results = input<Readonly<Record<string, StatsResult>> | null>(null);
  /** What the view of the server derived, for the blocks that draw one (ABC, margins, growth, the attention, the heat map…); `null` while there is none or when it has nothing to show. */
  readonly model = input<unknown>(null);
  /** What the view derived from the reference period (the balance of the games of the reference), `null` while the page does not compare. */
  readonly referenceModel = input<unknown>(null);
  /** What the comparison says of each row and total of the answers (side B is in `results`), `null` without one. */
  readonly comparison = input<StatsComparison | null>(null);
  /** The questions of the page, to know how each one is sorted. */
  readonly queries = input<readonly StatsQuery[]>([]);
  /** The data is being read. */
  readonly loading = input(false);
  /** How far the extraction of the page is, `null` before the first line of the server. */
  readonly progress = input<StatsProgress | null>(null);
  /** The user cancelled the extraction of the page. */
  readonly cancelled = input(false);
  /** Message of the failure of the extraction (already translated), `null` without one. */
  readonly error = input<string | null>(null);
  /** Request id of the failure, for support. */
  readonly requestId = input<string | null>(null);
  /** How many stores the page reads; `null` for all of them (no store chosen). */
  readonly places = input<number | null>(null);
  /** The name of the store, when the page reads one and the answer names it. */
  readonly placeName = input<string | null>(null);
  /** The line under the title of every card (the period, the hours, the reference), none when `null`. */
  readonly subtitle = input<string | null>(null);
  /** The first card announces the extraction (the first block of the page): the others do not repeat it. */
  readonly announce = input(true);
  /** The block is a series by time: its card offers the granularity (day, week, month) of the page. */
  readonly grainable = input(false);
  /** The measure the page keeps for a block that offers a choice (the heat map); its first one when `null`. */
  readonly choice = input<string | null>(null);
  /** The block has a CSV of its own ("Esporta CSV"). */
  readonly exportable = input(false);
  /** The CSV of the block is being made. */
  readonly exporting = input(false);
  /** The page is comparing its period (the user did not turn the comparison off). */
  readonly comparing = input(true);
  /** Hour (`HH:MM`) a chart by hour starts at (the opening of the first store); rows in order of the server when `null`. */
  readonly startHour = input<string | null>(null);
  /** First and last day of the period the answers read, `null` until there is an answer (the calendar and the moving average need it). */
  readonly days = input<DayRange | null>(null);
  /** Time zone of the days of the answer (to know how many days of the period have begun), `null` until there is an answer. */
  readonly timezone = input<string | null>(null);
  /** The key (the id of a category, of an operator…) of the row the user opened. */
  readonly open = output<string>();
  /** The user asks for the file of the block (the server makes it). */
  readonly export = output<void>();
  /** The user chose the measure of a block (the heat map, what the ABC analysis classes by). */
  readonly choiceChange = output<string>();
  /** The user asks to stop the extraction of the page. */
  readonly cancel = output<void>();
  /** The user asks to read the page again (after a cancel or a failure). */
  readonly retry = output<void>();

  protected readonly title = computed(() => this.i18n.t(this.spec().title));
  /** The card shows the extraction (running, or cancelled) instead of the data. */
  protected readonly waiting = computed(() => this.loading() || this.cancelled());

  // Context --------------------------------------------------------------------------------

  /** The stores the block represents. */
  protected readonly placesLabel = computed(() => {
    const count = this.places();
    if (count === null) {
      return this.i18n.t('STATS.CARD.ALL_PLACES');
    }
    if (count === 1) {
      return this.placeName() ?? this.i18n.t('STATS.CARD.ONE_PLACE');
    }
    return this.i18n.t('STATS.CARD.PLACES', { count });
  });

  /** The notes of the block: its explanation, then what the data says of itself. */
  protected readonly notes = computed<Note[]>(() => {
    const spec = this.spec();
    const note = 'note' in spec ? spec.note : undefined;
    const keys = [
      ...(note === undefined ? [] : [note]),
      ...(spec.kind === 'table' && this.unallocated() ? ['STATS.PRODUCT.UNALLOCATED_NOTE'] : []),
      ...(spec.kind === 'table' && this.rowNoted() ? [spec.rowNote!.note] : []),
      ...(spec.kind === 'winsBalance' && this.balanceCut() ? ['STATS.SECTION.WINS_CUT'] : []),
      ...(this.cut() ? ['STATS.CARD.TRUNCATED'] : []),
    ];
    const seen = this.daysSeen();
    const few =
      spec.kind === 'heatmap' && seen !== null && seen > 0 && seen < HEAT_MIN_DAYS
        ? [{ key: 'STATS.HEATMAP.FEW_DAYS', params: { days: seen } }]
        : [];
    return [...keys.map((key) => ({ key })), ...few];
  });

  /** Days of the period read so far (the days to come of a period in progress have no sales yet), `null` until there is an answer. */
  private readonly daysSeen = computed(() => {
    const days = this.days();
    const timezone = this.timezone();
    return days === null || timezone === null ? null : elapsedDays(days, timezone);
  });

  /** The table has the row its block notes (the unpaid among the methods of payment). */
  private readonly rowNoted = computed(() => {
    const spec = this.table()!;
    const dimension = spec.columns.find(isDimensionKey);
    return (
      spec.rowNote !== undefined &&
      this.lines().some((line) => line.row[dimension!] === spec.rowNote!.value)
    );
  });

  /** The answer of a table, a pivot or a tree was cut at the limit: the rest is summed in "Altri". */
  private readonly cut = computed(() => {
    const spec = this.spec();
    return (
      (spec.kind === 'table' || spec.kind === 'pivot' || spec.kind === 'categoryTree') &&
      this.results()?.[spec.query]?.truncated === true
    );
  });

  // Cards --------------------------------------------------------------------------------

  /** The cards of the block, in order. */
  protected readonly parts = computed<CardPart[]>(() => {
    const spec = this.spec();
    const title = this.title();
    const card = (
      body: CardBody,
      span: SectionSpan,
      name: string = title,
      guide: string | undefined = spec.guide,
    ): CardPart => ({
      id: body === 'block' ? spec.id : `${spec.id}-${body}`,
      body,
      title: name,
      guide,
      span,
      csv: 'client',
    });
    const t = (key: string) => this.i18n.t(key);
    switch (spec.kind) {
      case 'abc':
        return [
          card('abc-figures', 'full'),
          card('abc-pareto', 'full', t('STATS.ABC.PARETO_TITLE')),
          card('abc-ranking', 'full', t('STATS.ABC.RANKING_TITLE')),
        ];
      case 'margins':
        return [
          card('margins-scatter', 'full'),
          card('margins-review', 'half', t('STATS.MARGINS.REVIEW'), 'categories.marginsReview'),
          card('margins-ranking', 'half', t('STATS.MARGINS.RANKING'), 'categories.marginsRanking'),
        ];
      case 'growth':
        return this.comparing()
          ? [
              card('growth-chart', 'full'),
              card('growth-up', 'full', t('STATS.GROWTH.UP_TITLE'), 'categories.growthUp'),
              card('growth-down', 'full', t('STATS.GROWTH.DOWN_TITLE'), 'categories.growthDown'),
            ]
          : [{ ...card('growth-off', 'full'), csv: null }];
      case 'attention':
        return [
          card('attention-figures', 'full'),
          card('attention-table', 'full', t('STATS.ATTENTION.TABLE_TITLE')),
        ];
      default:
        return [
          {
            ...card('block', spec.span ?? 'full'),
            csv:
              spec.kind === 'shareSeries' || spec.kind === 'dayCalendar'
                ? 'client'
                : spec.kind === 'treemap'
                  ? null
                  : 'server',
          },
        ];
    }
  });

  /** Whether a card offers "Esporta CSV": the file of the block when the page has one, a CSV of the page once there is data. */
  protected exportableOf(part: CardPart): boolean {
    switch (part.csv) {
      case 'server':
        return this.exportable();
      case 'client':
        return this.results() !== null;
      default:
        return false;
    }
  }

  /**
   * "Esporta CSV" of a card: the page asks the server for the file of the block, or the CSV is made
   * here from what the card shows and saved (named after the title of the card and the period).
   */
  protected exportPart(part: CardPart): void {
    if (part.csv === 'server') {
      this.export.emit();
      return;
    }
    const days = this.days();
    const header = [
      ...(days === null
        ? []
        : [{ label: this.i18n.t('STATS.CARD.CSV_PERIOD'), value: this.format.range(days) }]),
      { label: this.i18n.t('STATS.FILTER.PLACES'), value: this.placesLabel() },
    ];
    const text = csvOf(
      { title: part.title, header, tables: [this.tableOf(part)] },
      this.format.decimalSeparator(),
    );
    this.exportApi.saveText(text, CSV_TYPE, fileNameOf(part.title, 'csv', days));
  }

  /** The table of the CSV of a card made on the page. */
  private tableOf(part: CardPart): CsvTable {
    const texts: CsvTexts = { t: (key, params) => this.i18n.t(key, params), format: this.format };
    const spec = this.spec();
    switch (part.body) {
      case 'abc-figures':
      case 'abc-pareto':
      case 'abc-ranking': {
        const name = part.body.slice('abc-'.length) as 'figures' | 'pareto' | 'ranking';
        return abcTableOf(name, part.title, this.abc().measure, this.abcModel(), texts);
      }
      case 'margins-scatter':
      case 'margins-review':
      case 'margins-ranking': {
        const name = part.body.slice('margins-'.length) as 'scatter' | 'review' | 'ranking';
        return marginsTableOf(name, part.title, this.marginsModel(), texts);
      }
      case 'growth-chart':
      case 'growth-up':
      case 'growth-down': {
        const name = part.body.slice('growth-'.length) as 'chart' | 'up' | 'down';
        return growthTableOf(name, part.title, this.growthModel(), texts);
      }
      case 'attention-figures':
      case 'attention-table':
        return attentionTableOf(
          part.body === 'attention-figures' ? 'figures' : 'table',
          part.title,
          this.attentionModel(),
          texts,
        );
      default:
        return spec.kind === 'shareSeries'
          ? shareSeriesTableOf(part.title, spec, this.shareSeriesModel(), texts)
          : calendarTableOf(part.title, this.dayCalendar()!, this.calendarModel(), texts);
    }
  }

  // Controls -------------------------------------------------------------------------------

  /** What the ABC analysis can class by. */
  protected readonly abcOptions = computed<SelectOption[]>(() =>
    ABC_CHOICES.map((value) => ({ value, label: this.i18n.t(`STATS.ABC.MEASURE.${value}`) })),
  );

  /** The user chose what the ABC analysis classes by: the page reads it again. */
  protected pickChoice(event: Event): void {
    this.choiceChange.emit((event.target as HTMLSelectElement).value);
  }

  /** The granularities, the automatic one first (it is the empty value). */
  protected readonly grainOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('STATS.FILTER.GRAIN_AUTO') },
    ...GRAINS.map((value) => ({
      value,
      label: this.i18n.t(`STATS.FILTER.GRAIN_${value.toUpperCase()}`),
    })),
  ]);
  protected readonly grain = computed(() => this.filters.grain() ?? '');

  /** The user chose the granularity of the series by time: the page reads it again. */
  protected pickGrain(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.filters.setGrain(GRAINS.find((grain) => grain === value) ?? null);
  }

  /** Turns the comparison on (with the previous period, the default), for the growth. */
  protected turnOnComparison(): void {
    this.filters.setComparison('previous');
  }

  /** The time the day in progress was read until, when the comparison cut it; `null` otherwise. */
  protected readonly partial = computed(() => {
    const meta = this.comparison()?.b;
    return meta?.cut === undefined ? null : this.format.time(meta.cut, meta.timezone);
  });

  protected readonly table = computed(() => {
    const spec = this.spec();
    return spec.kind === 'table' ? spec : null;
  });
  protected readonly pivot = computed(() => {
    const spec = this.spec();
    return spec.kind === 'pivot' ? spec : null;
  });
  protected readonly heatmap = computed(() => {
    const spec = this.spec();
    return spec.kind === 'heatmap' ? spec : null;
  });
  protected readonly summary = computed(() => {
    const spec = this.spec();
    return spec.kind === 'summary' ? spec : null;
  });
  protected readonly kpi = computed(() => {
    const spec = this.spec();
    return spec.kind === 'kpi' ? spec : null;
  });
  protected readonly categoryTree = computed(() => {
    const spec = this.spec();
    return spec.kind === 'categoryTree' ? spec : null;
  });
  protected readonly customerFigures = computed(() => {
    const spec = this.spec();
    return spec.kind === 'customerFigures' ? spec : null;
  });
  protected readonly winsBalance = computed(() => {
    const spec = this.spec();
    return spec.kind === 'winsBalance' ? spec : null;
  });
  protected readonly treemap = computed(() => {
    const spec = this.spec();
    return spec.kind === 'treemap' ? spec : null;
  });
  // The analyses with more cards are only read by their own cards (see `parts`).
  protected readonly abc = computed(() => this.spec() as AbcSection);
  protected readonly abcModel = computed(() => this.model() as AbcResult | null);
  protected readonly marginsModel = computed(() => this.model() as MarginsResult | null);
  protected readonly growthModel = computed(() => this.model() as GrowthResult | null);
  protected readonly attentionModel = computed(() => this.model() as AttentionResult | null);
  protected readonly shareSeries = computed(() => {
    const spec = this.spec();
    return spec.kind === 'shareSeries' ? spec : null;
  });
  protected readonly dayCalendar = computed(() => {
    const spec = this.spec();
    return spec.kind === 'dayCalendar' ? spec : null;
  });
  /** The result of the view `salesByDay`, `null` until there is an answer. */
  private readonly dailyModel = computed(() => this.model() as DailyResult | null);
  /** The calendar of the days of the view `salesByDay`, `null` until there is an answer. */
  protected readonly calendarModel = computed(() => this.dailyModel()?.calendar ?? null);
  /** The series of the block (by its dimension) of the view `shareSeries`, `null` until there is an answer or when it has no rows to share. */
  protected readonly shareSeriesModel = computed(
    () => (this.model() as ShareResult | null)?.series[this.shareSeries()!.dimension] ?? null,
  );
  protected readonly heatModel = computed(() => this.model() as HeatResult | null);

  // Table of rows --------------------------------------------------------------------------

  private readonly lines = computed<Line[]>(() => {
    const spec = this.table()!;
    const rows = this.results()?.[spec.query]?.rows ?? [];
    const compared = this.comparison()?.queries[spec.query]?.rows;
    const join = spec.join;
    let lines: Line[];
    if (join === undefined) {
      lines = rows.map((row, index) => ({ row, joined: undefined, compare: compared?.[index] }));
    } else {
      const read = this.results()?.[join.query]?.rows ?? [];
      const joinedRows = join.sum === true ? this.summedBy(join, read) : read;
      const key = (row: StatsRow) => String(row[join.dimension] ?? '');
      const byKey = new Map(joinedRows.map((row) => [key(row), row]));
      const main = rows.map((row, index) => ({
        row,
        joined: byKey.get(key(row)),
        compare: compared?.[index],
      }));
      // The values only the other query has get a row of their own, unless that query is summed
      // into the table: its own query is then the one that says what the table has.
      const known = new Set(rows.map(key));
      const only =
        join.sum === true
          ? []
          : joinedRows.filter((row) => !known.has(key(row))).map((row) => ({ row, joined: row }));
      lines = [...main, ...only];
    }
    if (spec.hidden !== undefined) {
      lines = this.withHiddenSummed(spec, lines);
    }
    const first = spec.columns.find(isDimensionKey);
    if (spec.ranked !== undefined) {
      // A ranking: real values only (not "no value", "others" nor the unregistered customers).
      lines = lines
        .filter(({ row }) => {
          const value = row[first!];
          return value != null && value !== OTHERS && value !== UNREGISTERED_CUSTOMER;
        })
        .slice(0, spec.ranked);
    }
    if (first === 'timeSlot') {
      // The sales outside every slot ("Fuori fascia") come last.
      lines = [
        ...lines.filter((line) => line.row['timeSlot'] != null),
        ...lines.filter((line) => line.row['timeSlot'] == null),
      ];
    }
    const start = this.startHour();
    if (first === 'hour' && start !== null && lines.length > 0) {
      // A table or chart by hour has the 24 hours, from the opening of the first store.
      const opening = Number(start.slice(0, 2));
      const byHour = new Map(lines.map((line) => [Number(line.row['hour']), line]));
      return Array.from({ length: HOURS }, (_, index) => {
        const hour = (opening + index) % HOURS;
        return byHour.get(hour) ?? { row: { hour }, joined: undefined };
      });
    }
    return lines;
  });

  /**
   * The rows of the other query of a join summed by its dimension (the documents by store and type
   * summed by store), in the order each value first appears. The additive measures of the join are
   * added in whole thousandths, so amounts and counts stay exact; the average ticket is the sold
   * over the sales of the sums, never an average of averages.
   */
  private summedBy(join: SectionJoin, rows: readonly StatsRow[]): StatsRow[] {
    const ticket = join.measures.includes('averageTicket');
    const measures = new Set<StatsMeasure>([
      ...join.measures.filter((measure) => !NON_ADDITIVE_MEASURES.has(measure)),
      ...(ticket ? (['revenue', 'salesCount'] as const) : []),
    ]);
    const groups = new Map<string, StatsRow[]>();
    for (const row of rows) {
      const key = String(row[join.dimension] ?? '');
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()].map((group) => {
      const first = group[0]!;
      const sums = Object.fromEntries(
        [...measures].map((measure) => [
          measure,
          Number(
            group.reduce(
              (sum, row) => sum + BigInt(Math.round(numberOf(row, measure) * SUM_SCALE)),
              0n,
            ),
          ) / SUM_SCALE,
        ]),
      );
      return {
        [join.dimension]: first[join.dimension] ?? null,
        [`${join.dimension}Label`]: first[`${join.dimension}Label`] ?? null,
        ...sums,
        ...(ticket ? { averageTicket: averageOf(sums['revenue']!, sums['salesCount']!) } : {}),
      };
    });
  }

  /**
   * The rows of the operators hidden from the statistics replaced by one row per value of the other
   * dimensions, with their measures summed, after the rows that stay.
   */
  private withHiddenSummed(spec: TableSection, lines: Line[]): Line[] {
    const dimension = spec.hidden!;
    const others = spec.columns.filter(
      (key): key is StatsDimension => isDimensionKey(key) && key !== dimension,
    );
    const summed = new Map<
      string,
      { sum: Record<string, string | number | boolean | null>; compares: CompareRow[] }
    >();
    const kept: Line[] = [];
    for (const line of lines) {
      if (line.row[`${dimension}Hidden`] !== true) {
        kept.push(line);
        continue;
      }
      const key = JSON.stringify(others.map((other) => line.row[other] ?? null));
      const entry = summed.get(key) ?? {
        sum: {
          ...Object.fromEntries(
            others.flatMap((other) => [
              [other, line.row[other] ?? null],
              [`${other}Label`, line.row[`${other}Label`] ?? null],
            ]),
          ),
          [dimension]: HIDDEN_OPERATORS,
        },
        compares: [],
      };
      // Every number of the row is summed, also the measures that only feed a computed column.
      for (const [name, value] of Object.entries(line.row)) {
        if (typeof value === 'number' && !others.some((other) => other === name)) {
          entry.sum[name] = numberOf(entry.sum, name) + value;
        }
      }
      if (line.compare !== undefined) {
        entry.compares.push(line.compare);
      }
      summed.set(key, entry);
    }
    return [
      ...kept,
      ...[...summed.values()].map(({ sum, compares }): Line => ({
        // An average ticket is not a sum: it is the sold of the hidden rows over their sales.
        row:
          'averageTicket' in sum
            ? {
                ...sum,
                averageTicket: averageOf(numberOf(sum, 'revenue'), numberOf(sum, 'salesCount')),
              }
            : sum,
        joined: undefined,
        // The change of the hidden operators is the one of their sum (A and B added, not the changes).
        compare: compares.length === 0 ? undefined : this.hiddenCompare(compares),
      })),
    ];
  }

  /**
   * The comparison of the hidden rows summed in one: A and B added, the change recomputed from them;
   * an average ticket is recomputed too, as the sold over the sales of each side.
   */
  private hiddenCompare(compares: CompareRow[]): CompareRow {
    const sum = sumRows(compares, Object.keys(compares[0]!.values) as StatsMeasure[]);
    const { averageTicket, revenue, salesCount } = sum.values;
    const values =
      averageTicket === undefined
        ? sum.values
        : {
            ...sum.values,
            averageTicket: comparisonOf(
              averageOf(revenue!.a, salesCount!.a),
              averageOf(revenue!.b, salesCount!.b),
            ),
          };
    return { ...sum, values, others: false };
  }

  /** A part of the sold as a percentage of the whole, a dash when there is no sold to compare it with. */
  private share(part: number, whole: number): string {
    return whole === 0 ? '–' : this.format.percent(part / whole);
  }

  private measureOf(spec: TableSection, line: Line, key: StatsMeasure): number {
    return numberOf(spec.join?.measures.includes(key) ? line.joined : line.row, key);
  }

  /** Texts of what a change says that is not a number. */
  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  /** The comparison of the query of the table, `undefined` when the page does not compare. */
  private readonly compared = computed(() => this.comparison()?.queries[this.table()!.query]);

  /**
   * The measure the table shows the share of the total and the change of: the one the block says,
   * else the measure of its chart, else the one its query sorts by, else its first measure column
   * (the first of those that is a measure column of the query). `null` for a table with none.
   */
  protected readonly mainMeasure = computed<StatsMeasure | null>(() => {
    const spec = this.table()!;
    const joined = new Set<ColumnKey>(spec.join?.measures ?? []);
    const measures = spec.columns.filter(
      (key): key is StatsMeasure =>
        !isDimensionKey(key) &&
        !isFieldKey(key) &&
        !isDerivedKey(key) &&
        !isShareKey(key) &&
        !joined.has(key),
    );
    const sorted = this.queries().find((query) => query.id === spec.query)?.sort?.measure;
    const wanted = [spec.mainMeasure, spec.chart?.measure, sorted, measures[0]];
    return wanted.find((key) => key !== undefined && measures.includes(key)) ?? null;
  });

  /**
   * The columns of the page: the ones of the block, and after its main measure the share of the
   * total (unless the measure is not a sum, or the block already has the share of the sold) and,
   * comparing, the change.
   */
  private readonly pageColumns = computed<PageColumn[]>(() => {
    const spec = this.table()!;
    const main = this.mainMeasure();
    const shared = spec.columns.includes('revenueShare') && main === 'revenue';
    return spec.columns.flatMap((key): PageColumn[] =>
      key === main
        ? [
            key,
            ...(shared || NON_ADDITIVE_MEASURES.has(main) ? [] : (['mainShare'] as const)),
            ...(this.compared() === undefined ? [] : (['mainChange'] as const)),
          ]
        : [key],
    );
  });

  protected readonly headers = computed(() =>
    this.pageColumns().map((key) => this.i18n.t(`STATS.COLUMN.${key}`)),
  );

  /** A change as the cell of a table. */
  private changeCell(change: Change): TableCell {
    return { text: change.text, change: { glyph: change.glyph, tone: change.tone } };
  }

  /** The share of a part of a whole as the cell of a table: the percentage and a bar, a dash when there is no whole. */
  private shareCell(part: number, whole: number): TableCell {
    return whole === 0
      ? { text: this.share(part, whole) }
      : { text: this.share(part, whole), bar: part / whole };
  }

  /** What a line did against its reference, on the main measure. */
  private lineChange(line: Line, main: StatsMeasure): Change {
    return this.change(
      line.compare?.values[main],
      line.compare?.presence,
      this.compared()!.truncated.a,
      main,
    );
  }

  /** A change as its text, mark and tone (see {@link statsChangeOf}). */
  private change(
    comparison: Comparison | undefined,
    presence: CompareRow['presence'] | undefined,
    truncatedA: boolean,
    measure: StatsMeasure,
  ): Change {
    return statsChangeOf(comparison, presence, truncatedA, measure, this.changeTexts());
  }

  protected readonly rows = computed(() => {
    const spec = this.table()!;
    const main = this.mainMeasure()!;
    const columns = this.pageColumns();
    return this.lines().map((line) =>
      columns.map((key): string | TableCell => {
        if (key === 'mainShare') {
          return this.shareCell(
            numberOf(line.row, main),
            totalOf(this.results()?.[spec.query], main),
          );
        }
        if (key === 'mainChange') {
          return this.changeCell(this.lineChange(line, main));
        }
        if (isDimensionKey(key)) {
          return this.format.dimension(key, line.row);
        }
        if (isFieldKey(key)) {
          return String(line.row[key] ?? '');
        }
        if (isDerivedKey(key)) {
          return this.format.derived(key, (measure) => numberOf(line.row, measure));
        }
        if (isShareKey(key)) {
          return this.share(
            numberOf(line.row, 'revenue'),
            totalOf(this.results()?.[spec.query], 'revenue'),
          );
        }
        const options = MEASURE_OPTIONS[key];
        const text =
          options === undefined
            ? this.format.measure(key, this.measureOf(spec, line, key))
            : this.format.measureWith(key, options, (measure) => numberOf(line.row, measure));
        return this.withDelta(spec, key, text, () =>
          this.change(
            line.compare?.values[key],
            line.compare?.presence,
            this.compared()!.truncated.a,
            key,
          ),
        );
      }),
    );
  });

  /**
   * A value of a measure with its change against the reference under it, when the page compares
   * and the comparison has the measure: not the main measure (its change has a column of its own)
   * nor the columns read from another query (the comparison of the table does not have them).
   */
  private withDelta(
    spec: TableSection,
    key: StatsMeasure,
    text: string,
    change: () => Change,
  ): string | TableCell {
    const compared = this.compared();
    return compared === undefined ||
      key === this.mainMeasure() ||
      compared.totals[key] === undefined ||
      spec.join?.measures.includes(key) === true
      ? text
      : { text, delta: change() };
  }

  /** The table has the row of what could not be spread on products: the page says what it is. */
  protected readonly unallocated = computed(() => {
    const spec = this.table()!;
    return (
      spec.columns.includes('product') &&
      this.lines().some((line) => line.row['product'] === UNALLOCATED_PRODUCT)
    );
  });

  /** What each row opens (the value of the first dimension), `null` for a row that cannot be opened. */
  protected readonly openKeys = computed<(string | null)[] | null>(() => {
    const spec = this.table()!;
    if (spec.open !== true) {
      return null;
    }
    const dimension = spec.columns.find(isDimensionKey)!;
    return this.lines().map(({ row }) => {
      const value = row[dimension];
      return value == null || value === OTHERS || value === HIDDEN_OPERATORS ? null : String(value);
    });
  });

  protected readonly totals = computed(() => {
    const spec = this.table()!;
    const results = this.results();
    const main = this.mainMeasure()!;
    return this.pageColumns().map((key, index): string | TableCell => {
      if (key === 'mainShare') {
        return this.share(
          totalOf(results?.[spec.query], main),
          totalOf(results?.[spec.query], main),
        );
      }
      if (key === 'mainChange') {
        return this.changeCell(this.change(this.compared()!.totals[main], 'both', false, main));
      }
      if (isDimensionKey(key) || isFieldKey(key)) {
        return index === 0 ? this.i18n.t('STATS.TOTAL') : '';
      }
      if (isDerivedKey(key)) {
        return this.format.derived(key, (measure) => totalOf(results?.[spec.query], measure));
      }
      if (isShareKey(key)) {
        const revenue = totalOf(results?.[spec.query], 'revenue');
        return this.share(revenue, revenue);
      }
      const join = spec.join?.measures.includes(key) ? spec.join : undefined;
      const source = results?.[join?.query ?? spec.query];
      if (join?.sum === true && key === 'averageTicket') {
        return this.format.measure(
          key,
          averageOf(totalOf(source, 'revenue'), totalOf(source, 'salesCount')),
        );
      }
      const options = MEASURE_OPTIONS[key];
      const text =
        options === undefined
          ? this.format.measure(key, totalOf(source, key))
          : this.format.measureWith(key, options, (measure) => totalOf(source, measure));
      return this.withDelta(spec, key, text, () =>
        this.change(this.compared()!.totals[key], 'both', false, key),
      );
    });
  });

  // Chart ----------------------------------------------------------------------------------

  /** The lines the chart draws: the table's, or for a breakdown by parts sorted by value (the "others" row last). */
  private readonly chartLines = computed<Line[]>(() => {
    const spec = this.table()!;
    const lines = this.lines();
    if (spec.chart?.sorted !== true) {
      return lines;
    }
    const dimension = spec.columns.find(isDimensionKey) as StatsDimension;
    const measure = spec.chart.measure;
    const [others, parts] = [
      lines.filter((line) => line.row[dimension] === OTHERS),
      lines.filter((line) => line.row[dimension] !== OTHERS),
    ];
    return [
      ...parts.sort((x, y) => this.measureOf(spec, y, measure) - this.measureOf(spec, x, measure)),
      ...others,
    ];
  });

  /**
   * The series of the reference period. On a line by time, dashed and aligned with the points of the
   * chart by position (the same day, week or month number, or the same hour). On a bar chart of
   * parts (stores, types…), the bars of the reference beside each bar, from the comparison of each
   * row. `null` when the page does not compare, or the chart is a line that is not by time.
   */
  private referenceSeries(spec: TableSection, lines: readonly Line[]): ChartSeries | null {
    const compared = this.compared();
    const dimension = spec.columns.find(isDimensionKey) as StatsDimension;
    if (compared === undefined) {
      return null;
    }
    const measure = spec.chart!.measure;
    if (spec.chart!.kind !== 'line') {
      return COMPARABLE_SERIES.has(dimension)
        ? null
        : {
            name: this.i18n.t('STATS.COMPARISON.SERIES'),
            values: lines.map((line) =>
              line.compare === undefined ? null : line.compare.values[measure]!.a,
            ),
          };
    }
    if (!COMPARABLE_SERIES.has(dimension)) {
      return null;
    }
    const hours = dimension === 'hour';
    const referenceOf = new Map(
      compared.all.map((row) => [
        Number(row[hours ? 'hour' : `${dimension}Index`]),
        row[`${dimension}A`] === null ? null : row.values[measure]!.a,
      ]),
    );
    const positionOf = (line: Line) =>
      Number(hours ? line.row['hour'] : line.compare?.[`${dimension}Index`]);
    return {
      name: this.i18n.t('STATS.COMPARISON.SERIES'),
      dashed: true,
      values: lines.map((line) => referenceOf.get(positionOf(line)) ?? null),
      // By day, the tooltip says which day of the reference each value is from.
      ...(dimension === 'day' ? { notes: this.referenceDays(compared.all, lines) } : {}),
    };
  }

  /** The day of the reference (with its weekday) aligned with each day of a series, `null` where the reference has none. */
  private referenceDays(rows: readonly CompareRow[], lines: readonly Line[]): (string | null)[] {
    const dayOf = new Map(rows.map((row) => [Number(row['dayIndex']), row['dayA']]));
    return lines.map((line) => {
      const day = dayOf.get(Number(line.compare?.['dayIndex']));
      return typeof day === 'string' ? this.format.weekdayDay(day) : null;
    });
  }

  /**
   * The trailing moving average of the measure of a chart by day, aligned with its points (the
   * server derived it, see the view `salesByDay`): `null` when the block does not ask for one or
   * the chart is not by day (week and month have none).
   */
  private averageSeries(
    spec: TableSection,
    dimension: StatsDimension,
    lines: readonly Line[],
  ): ChartSeries | null {
    const window = spec.chart!.movingAverage;
    if (window === undefined || dimension !== 'day' || spec.chart!.kind !== 'line') {
      return null;
    }
    // The server derived the average of each day of the answer (side B, the period of the page).
    const averages = new Map(this.dailyModel()?.days.map((one) => [one.day, one.average]));
    return {
      name: this.i18n.t('STATS.SERIES.MOVING_AVERAGE', { days: window }),
      values: lines.map((line) => averages.get(String(line.row['day'])) ?? null),
    };
  }

  protected readonly chart = computed<(ChartData & { readonly titles?: string[] }) | null>(() => {
    const spec = this.table()!;
    const chart = spec.chart;
    if (chart === undefined) {
      return null;
    }
    const dimension = spec.columns.find(isDimensionKey) as StatsDimension;
    const lines = this.chartLines();
    const total = totalOf(this.results()?.[spec.query], chart.measure);
    const reference = this.referenceSeries(spec, lines);
    const average = this.averageSeries(spec, dimension, lines);
    return {
      categories: lines.map((line) => this.format.dimension(dimension, line.row)),
      // By day, the tooltip of each point names the day with its weekday.
      ...(dimension === 'day'
        ? { titles: lines.map((line) => this.format.weekdayDay(String(line.row['day']))) }
        : {}),
      series: [
        {
          name: this.i18n.t(`STATS.COLUMN.${chart.measure}`),
          values: lines.map((line) => this.measureOf(spec, line, chart.measure)),
          ...(chart.sorted === true
            ? {
                labels: lines.map((line) =>
                  this.share(this.measureOf(spec, line, chart.measure), total),
                ),
              }
            : {}),
        },
        ...(chart.also ?? []).map((measure) => ({
          name: this.i18n.t(`STATS.COLUMN.${measure}`),
          values: lines.map((line) => this.measureOf(spec, line, measure)),
        })),
        ...(average === null ? [] : [average]),
        ...(reference === null ? [] : [reference]),
      ],
    };
  });

  protected readonly formatChart = computed(() => {
    const measure = this.table()!.chart!.measure;
    return (value: number) => this.format.measure(measure, value);
  });

  // Pivot table ----------------------------------------------------------------------------

  private readonly pivotModel = computed(() => {
    const spec = this.pivot()!;
    const rows = this.results()?.[spec.query]?.rows ?? [];
    const rowKeys: string[] = rows.length === 0 ? [] : [...spec.rowValues];
    const columnKeys: string[] = rows.length === 0 ? [] : [...spec.columnValues];
    const cells = new Map<string, number>();
    for (const row of rows) {
      const side = String(row[spec.rows] ?? '');
      const top = String(row[spec.columns] ?? '');
      if (!rowKeys.includes(side)) {
        rowKeys.push(side);
      }
      if (!columnKeys.includes(top)) {
        columnKeys.push(top);
      }
      cells.set(
        `${side}\u0000${top}`,
        (cells.get(`${side}\u0000${top}`) ?? 0) + numberOf(row, spec.measure),
      );
    }
    return { spec, rowKeys, columnKeys, cells };
  });

  /** The comparison of the query of the pivot, `undefined` when the page does not compare. */
  private readonly pivotCompared = computed(() => this.comparison()?.queries[this.pivot()!.query]);

  /**
   * A number of the pivot with, comparing, its change against the reference under it: the change
   * of the sum of the rows of the comparison it adds up (every row the server answered, also the
   * ones only the reference has), a dash where there are none.
   */
  private pivotCell(value: number, keep: (row: CompareRow) => boolean): string | TableCell {
    const spec = this.pivot()!;
    const text = this.format.measure(spec.measure, value);
    const compared = this.pivotCompared();
    if (compared === undefined) {
      return text;
    }
    const rows = compared.all.filter(keep);
    const sum = rows.length === 0 ? undefined : sumRows(rows, [spec.measure]);
    return {
      text,
      delta: this.change(
        sum?.values[spec.measure],
        sum?.presence,
        compared.truncated.a,
        spec.measure,
      ),
    };
  }

  /** Whether a row of the comparison is in a line (`side`) and a column (`top`) of the pivot; `null` for any. */
  private inPivot(side: string | null, top: string | null): (row: CompareRow) => boolean {
    const spec = this.pivot()!;
    return (row) =>
      (side === null || String(row[spec.rows] ?? '') === side) &&
      (top === null || String(row[spec.columns] ?? '') === top);
  }

  protected readonly pivotHeaders = computed(() => {
    const { spec, columnKeys } = this.pivotModel();
    return [
      this.i18n.t(`STATS.COLUMN.${spec.rows}`),
      ...columnKeys.map((key) => this.format.dimension(spec.columns, { [spec.columns]: key })),
      this.i18n.t('STATS.TOTAL'),
    ];
  });

  protected readonly pivotRows = computed(() => {
    const { spec, rowKeys, columnKeys, cells } = this.pivotModel();
    return rowKeys.map((side) => {
      const values = columnKeys.map((top) => cells.get(`${side}\u0000${top}`) ?? 0);
      return [
        this.format.dimension(spec.rows, { [spec.rows]: side }),
        ...values.map((value, index) =>
          this.pivotCell(value, this.inPivot(side, columnKeys[index]!)),
        ),
        this.pivotCell(
          values.reduce((sum, value) => sum + value, 0),
          this.inPivot(side, null),
        ),
      ];
    });
  });

  protected readonly pivotTotals = computed(() => {
    const { rowKeys, columnKeys, cells } = this.pivotModel();
    const sums = columnKeys.map((top) =>
      rowKeys.reduce((sum, side) => sum + (cells.get(`${side}\u0000${top}`) ?? 0), 0),
    );
    return [
      this.i18n.t('STATS.TOTAL'),
      ...sums.map((value, index) => this.pivotCell(value, this.inPivot(null, columnKeys[index]!))),
      this.pivotCell(
        sums.reduce((sum, value) => sum + value, 0),
        this.inPivot(null, null),
      ),
    ];
  });

  // Heat map -------------------------------------------------------------------------------

  /** The measure the heat map draws: the page's choice when it is one of the block, else its first one; the user's pick. */
  protected readonly heatMeasure = linkedSignal<HeatMeasure>(() => {
    const measures = this.heatmap()!.measures;
    return measures.find((measure) => measure === this.choice()) ?? measures[0];
  });
  protected readonly heatOptions = computed<SelectOption[]>(() =>
    this.heatmap()!.measures.map((measure) => ({
      value: measure,
      label: this.i18n.t(`STATS.COLUMN.${measure}`),
    })),
  );

  /** The user picked another measure for the heat map (the page can keep it: `choiceChange`). */
  protected pickHeat(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as HeatMeasure;
    this.heatMeasure.set(value);
    this.choiceChange.emit(value);
  }

  // Summary --------------------------------------------------------------------------------

  protected readonly summaryHeaders = computed(() => [
    this.i18n.t('STATS.SUMMARY.ITEM'),
    ...(this.summary()!.counts ? [this.i18n.t('STATS.SUMMARY.COUNT')] : []),
    this.i18n.t('STATS.SUMMARY.AMOUNT'),
  ]);

  private summaryLine(spec: SummarySection, row: SummaryRow): string[] {
    const result = this.results()?.[row.query];
    return [
      this.i18n.t(row.label),
      ...(spec.counts
        ? [
            row.count === undefined
              ? '–'
              : this.format.measure(row.count, totalOf(result, row.count)),
          ]
        : []),
      this.format.measure(row.amount, totalOf(result, row.amount)),
    ];
  }

  protected readonly summaryRows = computed(() => {
    const spec = this.summary()!;
    return spec.rows.filter((row) => row.total !== true).map((row) => this.summaryLine(spec, row));
  });

  protected readonly summaryTotals = computed(() => {
    const spec = this.summary()!;
    const row = spec.rows.find((one) => one.total === true);
    return row === undefined ? null : this.summaryLine(spec, row);
  });

  // Big numbers ----------------------------------------------------------------------------

  /** What the reference of a comparison is, for the line under a big number: the days of side A and, when the day in progress was cut, until when. */
  private readonly referencePeriod = computed(() => {
    const meta = this.comparison()!.a;
    const days = this.format.range(meta.period);
    return meta.cut === undefined
      ? days
      : this.i18n.t('STATS.COMPARISON.UNTIL', {
          days,
          time: this.format.time(meta.cut, meta.timezone),
        });
  });

  protected readonly figures = computed<Figure[]>(() => {
    const spec = this.kpi();
    if (spec === null) {
      return this.customerCards();
    }
    const result = this.results()?.[spec.query];
    const compared = this.comparison()?.queries[spec.query];
    const derived = (spec.derived ?? []).map((key): Figure => ({
      id: key,
      label: this.i18n.t(`STATS.COLUMN.${key}`),
      value: this.format.derived(key, (measure) => totalOf(result, measure)),
    }));
    const measures = spec.measures.map((measure): Figure => {
      const comparison = compared?.totals[measure];
      const change = this.change(comparison, 'both', false, measure);
      const label = this.i18n.t(`STATS.COLUMN.${measure}`);
      return {
        id: measure,
        label,
        value: this.format.measure(measure, totalOf(result, measure)),
        ...(spec.spark === undefined ? {} : { spark: this.sparkOf(spec, measure, label) }),
        // Nothing to say (both sides are 0) shows no badge.
        ...(comparison === undefined || change.text === '–'
          ? {}
          : {
              change,
              reference: this.i18n.t('STATS.COMPARISON.REFERENCE', {
                value: this.format.measure(measure, comparison.a),
                period: this.referencePeriod(),
              }),
            }),
      };
    });
    return [...measures, ...derived];
  });

  /** The sparkline under a big number: the trend of the measure over the query of the block, the reference (side A) dashed. */
  private sparkOf(spec: KpiSection, measure: StatsMeasure, label: string): FigureSpark {
    const id = spec.spark!;
    const dimension = this.queries().find((query) => query.id === id)!.dimensions![0]!;
    const series = sparkSeriesOf(
      dimension,
      measure,
      this.results()?.[id]?.rows ?? [],
      this.comparison()?.queries[id],
      Number((this.startHour() ?? '00').slice(0, 2)),
    );
    return {
      ...series,
      label: [
        this.i18n.t(`STATS.SPARK.${dimension.toUpperCase()}`, { measure: label }),
        ...(series.reference === null ? [] : [this.i18n.t('STATS.SPARK.REFERENCE')]),
      ].join(', '),
    };
  }

  /**
   * The change of a big number the page computed against the same number of the reference, and
   * what the reference is; nothing when either side cannot be told or there is nothing to say
   * (both are 0).
   */
  private figureChange(
    measure: StatsMeasure,
    a: number | null,
    b: number | null,
    format: (value: number) => string,
  ): Pick<Figure, 'change' | 'reference'> {
    if (a === null || b === null) {
      return {};
    }
    const change = this.change(comparisonOf(a, b), 'both', false, measure);
    return change.text === '–'
      ? {}
      : {
          change,
          reference: this.i18n.t('STATS.COMPARISON.REFERENCE', {
            value: format(a),
            period: this.referencePeriod(),
          }),
        };
  }

  /**
   * The numbers of the customers: a dash for the ones the rows cannot tell. Comparing, each has its
   * change against the same number computed from the rows of the reference (the distinct customers
   * from the total of the reference).
   */
  private readonly customerCards = computed<Figure[]>(() => {
    const spec = this.customerFigures()!;
    const results = this.results();
    const figures = customerFiguresOf(results?.[spec.query], results?.[spec.distinct]);
    const queries = this.comparison()?.queries;
    const [rows, distinct] = [queries?.[spec.query], queries?.[spec.distinct]];
    const before =
      rows === undefined || distinct === undefined
        ? null
        : customerFiguresOf(sideAOf(rows), sideAOf(distinct));
    const money = (value: number | null) => (value === null ? null : this.format.money(value));
    const changed = (
      measure: StatsMeasure,
      key: keyof typeof figures,
      format: (value: number) => string,
    ) => (before === null ? {} : this.figureChange(measure, before[key], figures[key], format));
    return [
      {
        id: 'customersCount',
        label: this.i18n.t('STATS.COLUMN.customersCount'),
        value: this.format.quantity(figures.distinct),
        ...changed('customersCount', 'distinct', this.format.quantity),
      },
      {
        id: 'revenue',
        label: this.i18n.t('STATS.CUSTOMERS.FIGURE.REVENUE'),
        value: money(figures.revenue),
        ...changed('revenue', 'revenue', this.format.money),
      },
      {
        id: 'averageTicket',
        label: this.i18n.t('STATS.CUSTOMERS.FIGURE.AVERAGE_TICKET'),
        value: money(figures.averageTicket),
        ...changed('averageTicket', 'averageTicket', this.format.money),
      },
    ];
  });

  // Balance of the games ---------------------------------------------------------------------

  /** What the server derived (the view `gamesBalance`), an empty balance until there is an answer. */
  private readonly balance = computed(() => (this.model() as BalanceResult | null) ?? NO_BALANCE);

  protected readonly balanceHeaders = computed(() =>
    (['winProduct', 'lineRevenue', 'winsCount', 'winsAmount', 'balance'] as const).map((key) =>
      this.i18n.t(`STATS.COLUMN.${key}`),
    ),
  );

  /**
   * The balance of the reference period, as the server derived it, and whether one of its answers
   * was cut; `null` when the page does not compare.
   */
  private readonly balanceA = computed(() => {
    const balance = this.referenceModel() as BalanceResult | null;
    return balance === null
      ? null
      : { balance, truncated: balance.soldTruncated || balance.winsTruncated };
  });

  /**
   * The numbers of a line of the balance (sold, winnings, amount won, balance) with, comparing,
   * their change against the same line of the reference ("nuovo" when the reference has not the
   * line).
   */
  private balanceCells(
    b: readonly number[],
    a: readonly number[] | undefined,
  ): (string | TableCell)[] {
    const measures = ['lineRevenue', 'winsCount', 'winsAmount', 'lineRevenue'] as const;
    const reference = this.balanceA();
    return b.map((value, index) => {
      const measure = measures[index]!;
      const text = measure === 'winsCount' ? this.format.quantity(value) : this.format.money(value);
      if (reference === null) {
        return text;
      }
      const change = this.change(
        comparisonOf(a?.[index] ?? 0, value),
        a === undefined ? 'b' : 'both',
        reference.truncated,
        measure,
      );
      return { text, delta: change };
    });
  }

  protected readonly balanceRows = computed(() => {
    const before = new Map(
      (this.balanceA()?.balance.lines ?? []).map((line) => [line.key, figuresOfLine(line)]),
    );
    return this.balance().lines.map((line) => [
      line.product === null
        ? this.format.dimension('winProduct', line.winProduct!)
        : this.format.dimension('product', line.product),
      ...this.balanceCells(figuresOfLine(line), before.get(line.key)),
    ]);
  });

  protected readonly balanceTotals = computed(() => {
    const reference = this.balanceA()?.balance;
    return [
      this.i18n.t('STATS.TOTAL'),
      ...this.balanceCells(
        totalsOfBalance(this.balance()),
        reference === undefined ? undefined : totalsOfBalance(reference),
      ),
    ];
  });

  /** The sold of the games was cut at the limit: the page says some games may be missing. */
  protected readonly balanceCut = computed(() => this.balance().soldTruncated);
}
