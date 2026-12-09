import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { CardCsv } from './stats-card-csv';
import { MatrixData, matrixTables } from './stats-card-tables';
import { CsvTexts } from './stats-export-tables';
import { HIDDEN_OPERATORS, StatsFormat } from './stats-format';
import { MatrixCell, MatrixRow, MatrixTotals, StatsMatrix } from './stats-matrix';
import { StatsModelCard } from './stats-model-card';
import { STATS_REQUEST } from './stats-request';
import { StatsDimension, StatsResult, StatsRow } from './stats.types';

/** Hours in a day. */
const HOURS = 24;

/** The key of a value of a dimension in a map (`null`, the sales with none, has its own). */
const keyOf = (value: string | number | boolean | null | undefined): string =>
  value == null ? '' : String(value);

/** The sold and the number of sales of a cell, or of a sum of them. */
interface Figures {
  revenue: number;
  sales: number;
}

/** What the card draws. */
interface Matrix {
  readonly columns: readonly string[];
  readonly rows: readonly MatrixRow[];
  readonly totals: MatrixTotals;
  /** The figures behind the texts of the cells, for the CSV. */
  readonly data: MatrixData;
}

function addTo(map: Map<string, Figures>, key: string, revenue: number, sales: number): void {
  const sum = map.get(key) ?? { revenue: 0, sales: 0 };
  sum.revenue += revenue;
  sum.sales += sales;
  map.set(key, sum);
}

/**
 * The sold by a dimension and by hour of the day (the cards "Operatori per ora" and "Tipo d'ordine
 * per ora"): a matrix with the values of the dimension down the side (the ones that sold the most
 * first, the operators hidden from the statistics gathered in one line, last), the hours with sales
 * across the top (from the opening hour of the first store), the sold in each cell with the number
 * of sales under it and a colour that is more intense where the cell sold more, and the totals of
 * each line and column. A cell with no sale is a dash. It draws the plain answer of a query with the
 * measures `revenue` and `salesCount` and the dimensions of its page and `hour` (the page hands it
 * over): the card is not there when the answer has no row to draw. It must be projected in a
 * `StatsView`.
 *
 * @example
 * <fc-stats-hour-matrix dimension="operator" title="STATS.SECTION.OPERATOR_HOUR" note="STATS.HOUR_MATRIX.OPERATOR_NOTE" guide="operators.operatorHour" [result]="hours()" />
 */
@Component({
  selector: 'fc-stats-hour-matrix',
  imports: [StatsMatrix, StatsModelCard, TPipe],
  templateUrl: './stats-hour-matrix.html',
  styleUrl: './sales/sales-cards.css',
})
export class StatsHourMatrix {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly request = inject(STATS_REQUEST);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The answer of the query, `null` while the page has none (or the server did not answer it). */
  readonly result = input<StatsResult | null>(null);
  /** The dimension down the side. */
  readonly dimension = input.required<StatsDimension>();
  /** Dictionary key of the title of the card. */
  readonly title = input.required<string>();
  /** Dictionary key of the line under the title. */
  readonly note = input.required<string>();
  /** Id of the guide of the info corner. */
  readonly guide = input.required<string>();

  protected readonly heading = computed(() => this.i18n.t(this.title()));
  /** Header of the column of the lines: the name of the dimension. */
  protected readonly corner = computed(() => this.i18n.t(`STATS.COLUMN.${this.dimension()}`));

  /** The matrix of the answer: its columns, lines and totals; `null` without rows. */
  protected readonly matrix = computed<Matrix | null>(() => {
    const rows = this.result()?.rows ?? [];
    if (rows.length === 0) {
      return null;
    }
    const dimension = this.dimension();
    const cells = new Map<string, Figures>();
    const byLine = new Map<string, Figures>();
    const byHour = new Map<string, Figures>();
    const total: Figures = { revenue: 0, sales: 0 };
    const lineRows = new Map<string, StatsRow>();
    for (const row of rows) {
      // The rows of the operators hidden from the statistics are one line.
      const line = row[`${dimension}Hidden`] === true ? HIDDEN_OPERATORS : keyOf(row[dimension]);
      const hour = Number(row['hour']);
      const revenue = Number(row['revenue']);
      const sales = Number(row['salesCount']);
      if (!lineRows.has(line)) {
        lineRows.set(line, row);
      }
      addTo(cells, `${line}\u0000${hour}`, revenue, sales);
      addTo(byLine, line, revenue, sales);
      addTo(byHour, String(hour), revenue, sales);
      total.revenue += revenue;
      total.sales += sales;
    }
    const highest = Math.max(0, ...[...cells.values()].map((figures) => figures.revenue));
    const lines = [...lineRows]
      .map(([key, row]) => ({ key, row }))
      .sort(
        (a, b) =>
          Number(a.key === HIDDEN_OPERATORS) - Number(b.key === HIDDEN_OPERATORS) ||
          byLine.get(b.key)!.revenue - byLine.get(a.key)!.revenue,
      );
    const opening = Number((this.request.startHour() ?? '00').slice(0, 2));
    const hours = [...new Set(rows.map((row) => Number(row['hour'])))].sort(
      (a, b) => ((a - opening + HOURS) % HOURS) - ((b - opening + HOURS) % HOURS),
    );
    const columns = hours.map((hour) => this.format.dimension('hour', { hour }));
    const names = lines.map((line) =>
      line.key === HIDDEN_OPERATORS
        ? this.i18n.t('STATS.OPERATOR.HIDDEN')
        : this.format.dimension(dimension, line.row),
    );
    const plain = (sum: Figures) => ({ revenue: sum.revenue, other: sum.sales });
    return {
      columns,
      rows: lines.map((line, position) => ({
        label: names[position]!,
        cells: hours.map((hour) => {
          const figures = cells.get(`${line.key}\u0000${hour}`);
          return figures === undefined
            ? null
            : this.cellOf(figures, highest > 0 ? figures.revenue / highest : 0);
        }),
        total: this.cellOf(byLine.get(line.key)!),
      })),
      totals: {
        label: this.i18n.t('STATS.TOTAL'),
        cells: hours.map((hour) => this.cellOf(byHour.get(String(hour))!)),
        total: this.cellOf(total),
      },
      data: {
        corner: this.corner(),
        columns,
        lines: lines.map((line, position) => ({
          label: names[position]!,
          cells: hours.map((hour) => {
            const sum = cells.get(`${line.key}\u0000${hour}`);
            return sum === undefined ? null : plain(sum);
          }),
          total: plain(byLine.get(line.key)!),
        })),
        totals: { cells: hours.map((hour) => plain(byHour.get(String(hour))!)), total: plain(total) },
      },
    };
  });
  /** The CSV of the matrix: the sold and the number of sales of each cell. */
  protected readonly csv = computed<CardCsv | null>(() => {
    const matrix = this.matrix();
    return matrix === null ? null : { tables: matrixTables(matrix.data, 'salesCount', this.texts) };
  });
  /** The card has what to draw. */
  protected readonly ready = computed(() => this.matrix() !== null);

  private cellOf(figures: Figures, level?: number): MatrixCell {
    return {
      text: this.format.money(figures.revenue),
      detail: this.i18n.t('STATS.HOUR_MATRIX.SALES', { value: this.format.quantity(figures.sales) }),
      level,
    };
  }
}
