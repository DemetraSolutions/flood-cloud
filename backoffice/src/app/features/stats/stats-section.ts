import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData, ChartSeries } from '../../shared/ui/chart/chart.types';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { uniqueId } from '../../shared/ui/unique-id';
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
import { trailingAverage } from './series/series-model';
import { ChangeTexts, changeOf, glyphOf, StatsComparison, sumRows } from './stats-compare';
import {
  HIDDEN_OPERATORS,
  MEASURE_OPTIONS,
  NON_ADDITIVE_MEASURES,
  StatsFormat,
  UNALLOCATED_PRODUCT,
  UNREGISTERED_CUSTOMER,
} from './stats-format';
import {
  ColumnKey,
  isDerivedKey,
  isDimensionKey,
  isFieldKey,
  isShareKey,
  StatsSection as StatsSectionSpec,
  SummaryRow,
  SummarySection,
  TableSection,
} from './stats-spec';
import { StatsGuide } from './stats-guide';
import { DayRange } from './stats-period';
import { StatsTable, TableCell } from './stats-table';
import { balanceOf } from './tgm/wins-balance';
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

/** Days of the week, Monday first (ISO numbering, the way the server answers). */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** A number of a row of the answer, 0 where the server left it out (or answered `null`). */
function numberOf(row: StatsRow | undefined, key: string): number {
  const value = row?.[key];
  return typeof value === 'number' ? value : 0;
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

/** The change a big number shows: its text, the mark before it and whether it is for the better. */
interface Change {
  readonly text: string;
  readonly glyph: string;
  readonly tone: 'good' | 'bad' | 'none';
}

/** A big number: its label and value, and with a comparison the change against the reference and what the reference is. */
interface Figure {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly change?: Change;
  readonly reference?: string;
}

/** The dimensions a series by time can be compared over by position: the days, weeks and months, and the hours of the day. */
const COMPARABLE_SERIES: ReadonlySet<string> = new Set<string>([...CALENDAR_DIMENSIONS, 'hour']);

/**
 * One block of a page of the statistics, written as data ({@link StatsSectionSpec}) and drawn from
 * the answers of the request: a table of rows with its totals line and, if there is one, the chart
 * of a measure over the first dimension; a short table whose lines are measures; or big numbers.
 * Numbers and names are formatted by {@link StatsFormat} (it must run below the shell of the
 * statistics). Nothing is invented: a table shows the rows the server answered (and the stores that
 * only have rows in the joined query), but every big number is 0 when there is none.
 */
@Component({
  selector: 'fc-stats-section',
  imports: [
    Chart,
    Select,
    Skeleton,
    StatsAbc,
    StatsAttention,
    StatsCalendar,
    StatsCategoryTree,
    StatsCategoryTreemap,
    StatsGrowth,
    StatsGuide,
    StatsMargins,
    StatsShareSeries,
    StatsTable,
    TPipe,
  ],
  templateUrl: './stats-section.html',
  styleUrl: './stats-section.css',
})
export class StatsSection {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** The block to draw. */
  readonly spec = input.required<StatsSectionSpec>();
  /** The answers of the request by the `id` of the query, `null` until there are some. */
  readonly results = input<Readonly<Record<string, StatsResult>> | null>(null);
  /** What the comparison says of each row and total of the answers (side B is in `results`), `null` without one. */
  readonly comparison = input<StatsComparison | null>(null);
  /** The questions of the page, to know how each one is sorted. */
  readonly queries = input<readonly StatsQuery[]>([]);
  /** The data is being read. */
  readonly loading = input(false);
  /** The page is comparing its period (the user did not turn the comparison off). */
  readonly comparing = input(true);
  /** Hour (`HH:MM`) a chart by hour starts at (the opening of the first store); rows in order of the server when `null`. */
  readonly startHour = input<string | null>(null);
  /** First and last day of the period the answers read, `null` until there is an answer (the calendar and the moving average need it). */
  readonly days = input<DayRange | null>(null);
  /** The key (the id of a category, of an operator…) of the row the user opened. */
  readonly open = output<string>();

  protected readonly headingId = uniqueId('fc-stats-section');
  protected readonly title = computed(() => this.i18n.t(this.spec().title));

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
  protected readonly abc = computed(() => {
    const spec = this.spec();
    return spec.kind === 'abc' ? spec : null;
  });
  protected readonly margins = computed(() => {
    const spec = this.spec();
    return spec.kind === 'margins' ? spec : null;
  });
  protected readonly growth = computed(() => {
    const spec = this.spec();
    return spec.kind === 'growth' ? spec : null;
  });
  protected readonly attention = computed(() => {
    const spec = this.spec();
    return spec.kind === 'attention' ? spec : null;
  });
  protected readonly shareSeries = computed(() => {
    const spec = this.spec();
    return spec.kind === 'shareSeries' ? spec : null;
  });
  protected readonly dayCalendar = computed(() => {
    const spec = this.spec();
    return spec.kind === 'dayCalendar' ? spec : null;
  });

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
      const joinedRows = this.results()?.[join.query]?.rows ?? [];
      const key = (row: StatsRow) => String(row[join.dimension] ?? '');
      const byKey = new Map(joinedRows.map((row) => [key(row), row]));
      const main = rows.map((row, index) => ({
        row,
        joined: byKey.get(key(row)),
        compare: compared?.[index],
      }));
      const known = new Set(rows.map(key));
      const only = joinedRows
        .filter((row) => !known.has(key(row)))
        .map((row) => ({ row, joined: row }));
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
        row: sum,
        joined: undefined,
        // The change of the hidden operators is the one of their sum (A and B added, not the changes).
        compare:
          compares.length === 0
            ? undefined
            : {
                ...sumRows(compares, Object.keys(compares[0]!.values) as StatsMeasure[]),
                others: false,
              },
      })),
    ];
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

  /** A change as its text, mark and tone (see {@link changeOf}). */
  private change(
    comparison: Comparison | undefined,
    presence: CompareRow['presence'] | undefined,
    truncatedA: boolean,
    measure: StatsMeasure,
  ): Change {
    const cell = changeOf(comparison, presence, truncatedA, measure, this.changeTexts());
    return { text: cell.text, glyph: glyphOf(cell), tone: cell.tone };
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
        return options === undefined
          ? this.format.measure(key, this.measureOf(spec, line, key))
          : this.format.measureWith(key, options, (measure) => numberOf(line.row, measure));
      }),
    );
  });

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
      const source = spec.join?.measures.includes(key) ? spec.join.query : spec.query;
      const options = MEASURE_OPTIONS[key];
      return options === undefined
        ? this.format.measure(key, totalOf(results?.[source], key))
        : this.format.measureWith(key, options, (measure) => totalOf(results?.[source], measure));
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
   * The dashed series with the values of the reference period, aligned with the points of the
   * chart by position: the same day, week or month number, or the same hour. `null` when the page
   * does not compare or the chart is not a series by time.
   */
  private referenceSeries(spec: TableSection, lines: readonly Line[]): ChartSeries | null {
    const compared = this.compared();
    const dimension = spec.columns.find(isDimensionKey) as StatsDimension;
    if (
      compared === undefined ||
      spec.chart!.kind !== 'line' ||
      !COMPARABLE_SERIES.has(dimension)
    ) {
      return null;
    }
    const measure = spec.chart!.measure;
    const hours = dimension === 'hour';
    const referenceOf = new Map(
      compared.all.map((row) => [
        Number(row[hours ? 'hour' : `${dimension}Index`]),
        row[`${dimension}A`] === null ? null : row.values[measure]!.a,
      ]),
    );
    return {
      name: this.i18n.t('STATS.COMPARISON.SERIES'),
      dashed: true,
      values: lines.map((line) =>
        hours
          ? (referenceOf.get(Number(line.row['hour'])) ?? null)
          : (referenceOf.get(Number(line.compare?.[`${dimension}Index`])) ?? null),
      ),
    };
  }

  /**
   * The trailing moving average of the measure of a chart by day, aligned with its points: `null`
   * when the block does not ask for one or the chart is not by day (week and month have none).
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
    const measure = spec.chart!.measure;
    return {
      name: this.i18n.t('STATS.SERIES.MOVING_AVERAGE', { days: window }),
      values: trailingAverage(
        lines.map((line) => String(line.row['day'])),
        lines.map((line) => numberOf(line.row, measure)),
        this.days()?.from ?? null,
        window,
      ),
    };
  }

  protected readonly chart = computed<ChartData | null>(() => {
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
        ...values.map((value) => this.format.measure(spec.measure, value)),
        this.format.measure(
          spec.measure,
          values.reduce((sum, value) => sum + value, 0),
        ),
      ];
    });
  });

  protected readonly pivotTotals = computed(() => {
    const { spec, rowKeys, columnKeys, cells } = this.pivotModel();
    const sums = columnKeys.map((top) =>
      rowKeys.reduce((sum, side) => sum + (cells.get(`${side}\u0000${top}`) ?? 0), 0),
    );
    return [
      this.i18n.t('STATS.TOTAL'),
      ...sums.map((value) => this.format.measure(spec.measure, value)),
      this.format.measure(
        spec.measure,
        sums.reduce((sum, value) => sum + value, 0),
      ),
    ];
  });

  // Heat map -------------------------------------------------------------------------------

  /** The measure the heat map draws: the user's pick, the first one of the block at the start. */
  protected readonly heatMeasure = linkedSignal<string>(() => this.heatmap()!.measures[0]);
  protected readonly heatOptions = computed<SelectOption[]>(() =>
    this.heatmap()!.measures.map((measure) => ({
      value: measure,
      label: this.i18n.t(`STATS.COLUMN.${measure}`),
    })),
  );

  protected readonly heat = computed<ChartData>(() => {
    const spec = this.heatmap()!;
    const rows = this.results()?.[spec.query]?.rows ?? [];
    if (rows.length === 0) {
      return { categories: [], series: [] };
    }
    const measure = this.heatMeasure();
    const start = this.startHour();
    const opening = start === null ? 0 : Number(start.slice(0, 2));
    const hours = Array.from({ length: HOURS }, (_, index) => (opening + index) % HOURS);
    const values = new Map(
      rows.map((row) => [
        `${Number(row['weekday'])}-${Number(row['hour'])}`,
        numberOf(row, measure),
      ]),
    );
    return {
      categories: hours.map((hour) => this.format.dimension('hour', { hour })),
      series: WEEKDAYS.map((weekday) => ({
        name: this.format.dimension('weekday', { weekday }),
        values: hours.map((hour) => values.get(`${weekday}-${hour}`) ?? 0),
      })),
    };
  });

  protected readonly formatHeat = computed(() => {
    const measure = this.heatMeasure() as StatsMeasure;
    return (value: number) => this.format.measure(measure, value);
  });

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
    const { from, to } = meta.period;
    const days =
      from === to
        ? this.format.weekdayDay(from)
        : this.i18n.t('STATS.COMPARISON.RANGE', {
            from: this.format.dayMonth(from),
            to: this.format.dayMonth(to),
          });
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
      return {
        id: measure,
        label: this.i18n.t(`STATS.COLUMN.${measure}`),
        value: this.format.measure(measure, totalOf(result, measure)),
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

  /** The numbers of the customers: a dash for the ones the rows cannot tell. */
  private readonly customerCards = computed<Figure[]>(() => {
    const spec = this.customerFigures()!;
    const results = this.results();
    const figures = customerFiguresOf(results?.[spec.query], results?.[spec.distinct]);
    const money = (value: number | null) => (value === null ? '–' : this.format.money(value));
    return [
      {
        id: 'customersCount',
        label: this.i18n.t('STATS.COLUMN.customersCount'),
        value: this.format.quantity(figures.distinct),
      },
      {
        id: 'revenue',
        label: this.i18n.t('STATS.CUSTOMERS.FIGURE.REVENUE'),
        value: money(figures.revenue),
      },
      {
        id: 'averageTicket',
        label: this.i18n.t('STATS.CUSTOMERS.FIGURE.AVERAGE_TICKET'),
        value: money(figures.averageTicket),
      },
    ];
  });

  // Balance of the games ---------------------------------------------------------------------

  private readonly balance = computed(() => {
    const spec = this.winsBalance()!;
    const results = this.results();
    return balanceOf(results?.[spec.sold], results?.[spec.soldTypes], results?.[spec.query]);
  });

  protected readonly balanceHeaders = computed(() =>
    (['winProduct', 'lineRevenue', 'winsCount', 'winsAmount', 'balance'] as const).map((key) =>
      this.i18n.t(`STATS.COLUMN.${key}`),
    ),
  );

  protected readonly balanceRows = computed(() =>
    this.balance().lines.map((line) => [
      line.sold === undefined
        ? this.format.dimension('winProduct', line.win!)
        : this.format.dimension('product', line.sold),
      this.format.money(line.soldAmount),
      this.format.quantity(line.winsCount),
      this.format.money(line.winsAmount),
      this.format.money(line.soldAmount - line.winsAmount),
    ]),
  );

  protected readonly balanceTotals = computed(() => {
    const { soldTotal, winsCountTotal, winsAmountTotal } = this.balance();
    return [
      this.i18n.t('STATS.TOTAL'),
      this.format.money(soldTotal),
      this.format.quantity(winsCountTotal),
      this.format.money(winsAmountTotal),
      this.format.money(soldTotal - winsAmountTotal),
    ];
  });

  /** The sold of the games was cut at the limit: the page says some games may be missing. */
  protected readonly balanceCut = computed(() => this.balance().soldTruncated);
}
