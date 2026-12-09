import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { CardCsv } from '../stats-card-csv';
import { MatrixData, matrixTables } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsFormat } from '../stats-format';
import { MatrixCell, MatrixRow, MatrixTotals, StatsMatrix } from '../stats-matrix';
import { StatsModelCard } from '../stats-model-card';
import { StatsResult, StatsRow } from '../stats.types';

/** The key of a value of a dimension in a map (`null`, the sales with none, has its own). */
const keyOf = (value: string | number | boolean | null | undefined): string =>
  value == null ? '' : String(value);

/** The sold and the quantity of a cell, or of a sum of them. */
interface Figures {
  revenue: number;
  quantity: number;
}

/** What the card draws. */
interface Matrix {
  readonly columns: readonly string[];
  readonly rows: readonly MatrixRow[];
  readonly totals: MatrixTotals;
  /** The figures behind the texts of the cells, for the CSV. */
  readonly data: MatrixData;
}

function addTo(map: Map<string, Figures>, key: string, revenue: number, quantity: number): void {
  const sum = map.get(key) ?? { revenue: 0, quantity: 0 };
  sum.revenue += revenue;
  sum.quantity += quantity;
  map.set(key, sum);
}

/**
 * The sold by category and by time slot (the card "Categorie per fascia oraria" of the tab
 * Categories): a matrix of the root categories down the side and the time slots across the top
 * (the ones that sold the most first, the sales outside every slot last), the sold in each cell
 * with its quantity under it and a colour that is more intense where the cell sold more, and the
 * totals of each line and column. A cell with no sale is a dash. It draws the plain answer of the
 * query `categorySlot` of the page it is projected in (the page hands it over): the card is not
 * there when the answer has no row to draw.
 */
@Component({
  selector: 'fc-stats-category-slots',
  imports: [StatsMatrix, StatsModelCard, TPipe],
  templateUrl: './stats-category-slots.html',
  styleUrl: '../sales/sales-cards.css',
})
export class StatsCategorySlots {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The answer of the query `categorySlot`, `null` while the page has none (or the server did not answer it). */
  readonly result = input<StatsResult | null>(null);

  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.CATEGORY_SLOTS'));

  /** The matrix of the answer: its columns, lines and totals; `null` without rows. */
  protected readonly matrix = computed<Matrix | null>(() => {
    const rows = this.result()?.rows ?? [];
    if (rows.length === 0) {
      return null;
    }
    const cells = new Map<string, Figures>();
    const byCategory = new Map<string, Figures>();
    const bySlot = new Map<string, Figures>();
    const total: Figures = { revenue: 0, quantity: 0 };
    const categoryRows = new Map<string, StatsRow>();
    const slotRows = new Map<string, StatsRow>();
    let highest = 0;
    for (const row of rows) {
      const category = keyOf(row['rootCategory']);
      const slot = keyOf(row['timeSlot']);
      const revenue = Number(row['lineRevenue']);
      const quantity = Number(row['quantity']);
      if (!categoryRows.has(category)) {
        categoryRows.set(category, row);
      }
      if (!slotRows.has(slot)) {
        slotRows.set(slot, row);
      }
      addTo(cells, `${category}\u0000${slot}`, revenue, quantity);
      addTo(byCategory, category, revenue, quantity);
      addTo(bySlot, slot, revenue, quantity);
      total.revenue += revenue;
      total.quantity += quantity;
      highest = Math.max(highest, revenue);
    }
    const biggestFirst = (map: ReadonlyMap<string, StatsRow>, sums: ReadonlyMap<string, Figures>) =>
      [...map]
        .map(([key, row]) => ({ key, row }))
        .sort((a, b) => sums.get(b.key)!.revenue - sums.get(a.key)!.revenue);
    const categories = biggestFirst(categoryRows, byCategory);
    const ranked = biggestFirst(slotRows, bySlot);
    // The sales outside every slot come last, whatever they sold.
    const slots = [
      ...ranked.filter((slot) => slot.row['timeSlot'] != null),
      ...ranked.filter((slot) => slot.row['timeSlot'] == null),
    ];
    const columns = slots.map((slot) => this.format.dimension('timeSlot', slot.row));
    const names = categories.map((category) => this.format.dimension('rootCategory', category.row));
    const plain = (sum: Figures) => ({ revenue: sum.revenue, other: sum.quantity });
    return {
      columns,
      rows: categories.map((category, position) => ({
        label: names[position]!,
        cells: slots.map((slot) => {
          const figures = cells.get(`${category.key}\u0000${slot.key}`);
          return figures === undefined
            ? null
            : this.cellOf(figures, highest > 0 ? figures.revenue / highest : 0);
        }),
        total: this.cellOf(byCategory.get(category.key)!),
      })),
      totals: {
        label: this.i18n.t('STATS.TOTAL'),
        cells: slots.map((slot) => this.cellOf(bySlot.get(slot.key)!)),
        total: this.cellOf(total),
      },
      data: {
        corner: this.i18n.t('STATS.COLUMN.rootCategory'),
        columns,
        lines: categories.map((category, position) => ({
          label: names[position]!,
          cells: slots.map((slot) => {
            const sum = cells.get(`${category.key}\u0000${slot.key}`);
            return sum === undefined ? null : plain(sum);
          }),
          total: plain(byCategory.get(category.key)!),
        })),
        totals: { cells: slots.map((slot) => plain(bySlot.get(slot.key)!)), total: plain(total) },
      },
    };
  });
  /** The CSV of the matrix: the sold and the quantity of each cell. */
  protected readonly csv = computed<CardCsv | null>(() => {
    const matrix = this.matrix();
    return matrix === null ? null : { tables: matrixTables(matrix.data, 'quantity', this.texts) };
  });
  /** The card has what to draw. */
  protected readonly ready = computed(() => this.matrix() !== null);

  private cellOf(figures: Figures, level?: number): MatrixCell {
    return {
      text: this.format.money(figures.revenue),
      detail: this.i18n.t('STATS.CATEGORY_SLOTS.QUANTITY', {
        value: this.format.quantity(figures.quantity),
      }),
      level,
    };
  }
}
