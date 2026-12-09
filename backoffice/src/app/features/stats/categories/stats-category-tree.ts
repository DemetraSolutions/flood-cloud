import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { EmptyState } from '../../../shared/ui/empty-state/empty-state';
import { Skeleton } from '../../../shared/ui/skeleton/skeleton';
import { CategoryNode, flatten, nodeName } from '../../product-categories/category.types';
import { ComparedQuery, comparisonOf, sideAOf, statsChangeOf } from '../stats-compare';
import { StatsChange, StatsDelta } from '../stats-delta';
import { StatsFormat } from '../stats-format';
import { StatsMeasure, StatsResult, StatsRow } from '../stats.types';
import { StatsCatalog } from './stats-catalog';

/** A line of the tree on the page. */
interface TreeLine {
  /** Unique in the table. */
  readonly key: string;
  /** Id of the category, `null` for the line of the sales without one. */
  readonly id: string | null;
  readonly name: string;
  /** Depth below the roots, from 0. */
  readonly level: number;
  readonly branch: boolean;
  readonly expanded: boolean;
  /** The name opens the products of the category (not for the deleted ones and for "Senza categoria"). */
  readonly openable: boolean;
  readonly cells: readonly TreeCell[];
}

/** A number of the tree, with its change against the reference under it when the page compares. */
interface TreeCell {
  readonly text: string;
  readonly delta?: StatsChange;
}

interface Figures {
  quantity: number;
  revenue: number;
}

/** The figures of a line on both sides: the reference is `null` when the page does not compare, `undefined` when it has no rows for the line. */
interface Sides {
  readonly b: Figures;
  readonly a: Figures | null | undefined;
}

function numberOf(row: StatsRow, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The categories of the catalog as a table with a tree in its first column: quantity, sold and
 * average of each category, which already include its subcategories (the server adds them up).
 * The categories the statistics name that are not in the catalog any more come after the roots as
 * "Categoria eliminata" (only the highest ones: the deeper are inside them), then "Senza
 * categoria"; the totals are the sum of these top lines, so each sold line counts once. A branch
 * opens and closes with its button (every branch is closed at the start when the group asks for
 * it, see {@link StatsCatalog.compress}); the name of a category emits its id. Comparing, the
 * quantity and the sold of each line and of the totals have their change against the same sums
 * of the rows of the reference under them.
 */
@Component({
  selector: 'fc-stats-category-tree',
  imports: [EmptyState, NgTemplateOutlet, Skeleton, StatsDelta, TPipe],
  templateUrl: './stats-category-tree.html',
  styleUrls: ['../stats-table.css', './stats-category-tree.css'],
})
export class StatsCategoryTree {
  private readonly catalog = inject(StatsCatalog);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the table (already translated). */
  readonly caption = input.required<string>();
  /** The answer (rows by `category`), `null` until there is one. */
  readonly result = input<StatsResult | null>(null);
  /** The comparison of the query (side A beside the rows of `result`), `null` when the page does not compare. */
  readonly comparison = input<ComparedQuery | null>(null);
  /** Only the categories that have a row, and the ones above them (the tree of one kind of product). */
  readonly onlyUsed = input(false);
  /** The id of the category whose name the user activated. */
  readonly open = output<string>();

  /** The branches the user turned over from how they start (open, or closed when the group compresses). */
  private readonly flipped = signal<ReadonlySet<string>>(new Set());

  private readonly rows = computed(() => this.result()?.rows ?? []);

  /** The catalog; without it, the categories of the first level that the statistics name. */
  private readonly nodes = computed<readonly CategoryNode[]>(
    () =>
      this.catalog.nodes() ??
      this.rows()
        .filter((row) => row['category'] != null && numberOf(row, 'categoryLevel') === 0)
        .map((row) => ({
          id: String(row['category']),
          name: typeof row['categoryLabel'] === 'string' ? row['categoryLabel'] : null,
          parentId: null,
          position: null,
          enabled: true,
          children: [],
        })),
  );

  private figuresOf(rows: readonly StatsRow[]): Figures {
    return {
      quantity: rows.reduce((sum, row) => sum + numberOf(row, 'quantity'), 0),
      revenue: rows.reduce((sum, row) => sum + numberOf(row, 'lineRevenue'), 0),
    };
  }

  /** The rows of the reference by category (`null` for the ones without), `null` when the page does not compare. */
  private readonly rowsA = computed(() => {
    const compared = this.comparison();
    if (compared === null) {
      return null;
    }
    const byId = new Map<string | null, StatsRow[]>();
    for (const row of sideAOf(compared).rows) {
      const id = row['category'] == null ? null : String(row['category']);
      byId.set(id, [...(byId.get(id) ?? []), row]);
    }
    return byId;
  });

  /** The figures of the reference of a category, `null` without a comparison, `undefined` when it has no rows. */
  private figuresA(id: string | null): Figures | null | undefined {
    const rows = this.rowsA();
    if (rows === null) {
      return null;
    }
    const own = rows.get(id);
    return own === undefined ? undefined : this.figuresOf(own);
  }

  private cellsOf({ a, b }: Sides): TreeCell[] {
    return [
      this.measureCell('quantity', b.quantity, a, 1000),
      {
        text: this.format.derived('averagePrice', (measure) =>
          measure === 'quantity' ? b.quantity : b.revenue,
        ),
      },
      this.measureCell('lineRevenue', b.revenue, a, 100),
    ];
  }

  /** A number of a line with, comparing, its change ("nuovo" when the reference has no rows for a line that has some). */
  private measureCell(
    measure: Extract<StatsMeasure, 'quantity' | 'lineRevenue'>,
    value: number,
    reference: Figures | null | undefined,
    scale: number,
  ): TreeCell {
    const text = this.format.measure(measure, value);
    if (reference === null) {
      return { text };
    }
    const before = reference?.[measure === 'quantity' ? 'quantity' : 'revenue'] ?? 0;
    const presence = reference === undefined ? (value === 0 ? undefined : 'b') : 'both';
    return {
      text,
      delta: statsChangeOf(
        presence === undefined ? undefined : comparisonOf(before, value, scale),
        presence,
        this.comparison()!.truncated.a,
        measure,
        {
          percent: this.format.percent,
          added: this.i18n.t('STATS.COMPARISON.NEW'),
          unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
        },
      ),
    };
  }

  private isOpen(id: string): boolean {
    return this.catalog.compress() === this.flipped().has(id);
  }

  /** The lines in view and the totals (the sum of the top lines). */
  private readonly model = computed(() => {
    const byId = new Map<string, StatsRow[]>();
    for (const row of this.rows()) {
      const id = row['category'];
      if (id != null) {
        byId.set(String(id), [...(byId.get(String(id)) ?? []), row]);
      }
    }
    const nodes = this.nodes();
    const known = new Set(flatten(nodes).map(({ node }) => node.id));
    const lines: TreeLine[] = [];
    const top: Figures[] = [];
    const used = (node: CategoryNode): boolean => byId.has(node.id) || node.children.some(used);
    const walk = (list: readonly CategoryNode[], level: number): void => {
      for (const node of this.onlyUsed() ? list.filter(used) : list) {
        const figures = this.figuresOf(byId.get(node.id) ?? []);
        const branch = node.children.length > 0;
        const expanded = branch && this.isOpen(node.id);
        if (level === 0) {
          top.push(figures);
        }
        lines.push({
          key: node.id,
          id: node.id,
          name: nodeName(node, this.i18n.t('PRODUCT_CATEGORIES.NO_NAME')),
          level,
          branch,
          expanded,
          openable: true,
          cells: this.cellsOf({ b: figures, a: this.figuresA(node.id) }),
        });
        if (expanded) {
          walk(node.children, level + 1);
        }
      }
    };
    walk(nodes, 0);
    const extra = (key: string, id: string | null, name: string, rows: readonly StatsRow[]) => {
      const figures = this.figuresOf(rows);
      top.push(figures);
      lines.push({
        key,
        id,
        name,
        level: 0,
        branch: false,
        expanded: false,
        openable: false,
        cells: this.cellsOf({ b: figures, a: this.figuresA(id) }),
      });
    };
    for (const [id, rows] of byId) {
      if (!known.has(id) && numberOf(rows[0], 'categoryLevel') === 0) {
        extra(id, id, this.i18n.t('STATS.CATEGORY.DELETED'), rows);
      }
    }
    const none = this.rows().filter((row) => row['category'] == null);
    if (none.length > 0) {
      extra('__none__', null, this.i18n.t('STATS.CATEGORY.NONE'), none);
    }
    const sum = top.reduce(
      (all, figures) => ({
        quantity: all.quantity + figures.quantity,
        revenue: all.revenue + figures.revenue,
      }),
      { quantity: 0, revenue: 0 },
    );
    return { lines, totals: this.cellsOf({ b: sum, a: this.totalsA() }) };
  });

  /**
   * The totals of the reference: the sums of its rows of the first level and of the sales without
   * a category, so each sold line counts once (as the totals of the page); `null` without a
   * comparison.
   */
  private readonly totalsA = computed(() => {
    const compared = this.comparison();
    return compared === null
      ? null
      : this.figuresOf(
          sideAOf(compared).rows.filter(
            (row) => row['category'] == null || numberOf(row, 'categoryLevel') === 0,
          ),
        );
  });

  protected readonly lines = computed(() => this.model().lines);
  protected readonly totals = computed(() => this.model().totals);
  protected readonly busy = computed(() => this.catalog.loading());
  protected readonly headers = computed(() => [
    this.i18n.t('STATS.TREE.NAME'),
    this.i18n.t('STATS.COLUMN.quantity'),
    this.i18n.t('STATS.COLUMN.averagePrice'),
    this.i18n.t('STATS.COLUMN.lineRevenue'),
  ]);

  protected toggle(id: string): void {
    this.flipped.update((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }
}
