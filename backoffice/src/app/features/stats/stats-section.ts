import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Chart } from '../../shared/ui/chart/chart';
import { ChartData } from '../../shared/ui/chart/chart.types';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { uniqueId } from '../../shared/ui/unique-id';
import { StatsCategoryTree } from './categories/stats-category-tree';
import { customerFiguresOf } from './customers/customer-figures';
import {
  HIDDEN_OPERATORS,
  MEASURE_OPTIONS,
  StatsFormat,
  UNALLOCATED_PRODUCT,
  UNREGISTERED_CUSTOMER,
} from './stats-format';
import {
  isDerivedKey,
  isDimensionKey,
  isFieldKey,
  isShareKey,
  StatsSection as StatsSectionSpec,
  SummaryRow,
  SummarySection,
  TableSection,
} from './stats-spec';
import { StatsTable } from './stats-table';
import { balanceOf } from './tgm/wins-balance';
import { OTHERS, StatsDimension, StatsMeasure, StatsResult, StatsRow } from './stats.types';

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

/** A line of a table of the page: the row, and the row of the other query that goes with it. */
interface Line {
  readonly row: StatsRow;
  readonly joined: StatsRow | undefined;
}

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
  imports: [Chart, Select, Skeleton, StatsCategoryTree, StatsTable, TPipe],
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
  /** The data is being read. */
  readonly loading = input(false);
  /** Hour (`HH:MM`) a chart by hour starts at (the opening of the first store); rows in order of the server when `null`. */
  readonly startHour = input<string | null>(null);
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

  // Table of rows --------------------------------------------------------------------------

  private readonly lines = computed<Line[]>(() => {
    const spec = this.table()!;
    const rows = this.results()?.[spec.query]?.rows ?? [];
    const join = spec.join;
    let lines: Line[];
    if (join === undefined) {
      lines = rows.map((row) => ({ row, joined: undefined }));
    } else {
      const joinedRows = this.results()?.[join.query]?.rows ?? [];
      const key = (row: StatsRow) => String(row[join.dimension] ?? '');
      const byKey = new Map(joinedRows.map((row) => [key(row), row]));
      const main = rows.map((row) => ({ row, joined: byKey.get(key(row)) }));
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
    const summed = new Map<string, Record<string, string | number | boolean | null>>();
    const kept: Line[] = [];
    for (const line of lines) {
      if (line.row[`${dimension}Hidden`] !== true) {
        kept.push(line);
        continue;
      }
      const key = JSON.stringify(others.map((other) => line.row[other] ?? null));
      const sum = summed.get(key) ?? {
        ...Object.fromEntries(
          others.flatMap((other) => [
            [other, line.row[other] ?? null],
            [`${other}Label`, line.row[`${other}Label`] ?? null],
          ]),
        ),
        [dimension]: HIDDEN_OPERATORS,
      };
      // Every number of the row is summed, also the measures that only feed a computed column.
      for (const [name, value] of Object.entries(line.row)) {
        if (typeof value === 'number' && !others.some((other) => other === name)) {
          sum[name] = numberOf(sum, name) + value;
        }
      }
      summed.set(key, sum);
    }
    return [...kept, ...[...summed.values()].map((row) => ({ row, joined: undefined }))];
  }

  /** A part of the sold as a percentage of the whole, a dash when there is no sold to compare it with. */
  private share(part: number, whole: number): string {
    return whole === 0 ? '–' : this.format.percent(part / whole);
  }

  private measureOf(spec: TableSection, line: Line, key: StatsMeasure): number {
    return numberOf(spec.join?.measures.includes(key) ? line.joined : line.row, key);
  }

  protected readonly headers = computed(() =>
    this.table()!.columns.map((key) => this.i18n.t(`STATS.COLUMN.${key}`)),
  );

  protected readonly rows = computed(() => {
    const spec = this.table()!;
    return this.lines().map((line) =>
      spec.columns.map((key) => {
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
    return spec.columns.map((key, index) => {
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

  protected readonly chart = computed<ChartData | null>(() => {
    const spec = this.table()!;
    const chart = spec.chart;
    if (chart === undefined) {
      return null;
    }
    const dimension = spec.columns.find(isDimensionKey) as StatsDimension;
    const lines = this.lines();
    return {
      categories: lines.map((line) => this.format.dimension(dimension, line.row)),
      series: [
        {
          name: this.i18n.t(`STATS.COLUMN.${chart.measure}`),
          values: lines.map((line) => this.measureOf(spec, line, chart.measure)),
        },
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

  protected readonly figures = computed(() => {
    const spec = this.kpi();
    if (spec === null) {
      return this.customerCards();
    }
    const result = this.results()?.[spec.query];
    return spec.measures.map((measure) => ({
      id: measure,
      label: this.i18n.t(`STATS.COLUMN.${measure}`),
      value: this.format.measure(measure, totalOf(result, measure)),
    }));
  });

  /** The numbers of the customers: a dash for the ones the rows cannot tell. */
  private readonly customerCards = computed(() => {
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
