import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { Chart } from '../../../shared/ui/chart/chart';
import { ChartData } from '../../../shared/ui/chart/chart.types';
import { CategoryNode, nodeName } from '../../product-categories/category.types';
import { StatsFormat } from '../stats-format';
import { StatsResult, StatsRow } from '../stats.types';
import { StatsCatalog } from './stats-catalog';

/** What the treemap is made of: the categories in order (a category after the one that contains it), what each sold and where it sits. */
interface Parts {
  readonly names: string[];
  readonly paths: string[];
  readonly values: number[];
  readonly parents: number[];
}

/** The sold of the rows of a category (the server already adds up its subcategories). */
function soldOf(rows: readonly StatsRow[] | undefined): number {
  return (rows ?? []).reduce(
    (sum, row) => sum + (typeof row['lineRevenue'] === 'number' ? row['lineRevenue'] : 0),
    0,
  );
}

/**
 * The categories of the catalog as a treemap sized by the sold, with the hierarchy of the
 * catalog: each rectangle says the name of the category, what it sold and its share of the total
 * (the sum of the first level, as in the tree), and the same figures are in the data table of the
 * chart. A category that sold nothing is not drawn; the ones the statistics name that the catalog
 * does not have any more come on the first level as "Categoria eliminata", and the sales with no
 * category as "Senza categoria". It is drawn from the rows by `category` that also feed the tree.
 */
@Component({
  selector: 'fc-stats-category-treemap',
  imports: [Chart],
  templateUrl: './stats-category-treemap.html',
})
export class StatsCategoryTreemap {
  private readonly catalog = inject(StatsCatalog);
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);

  /** Accessible name of the chart (already translated). */
  readonly caption = input.required<string>();
  /** The answer (rows by `category`), `null` until there is one. */
  readonly result = input<StatsResult | null>(null);
  /** The data is being read. */
  readonly loading = input(false);

  protected readonly money = (value: number): string => this.format.measure('lineRevenue', value);
  protected readonly catalogLoading = computed(() => this.catalog.loading());

  /** The catalog; without it, the categories of the first level that the statistics name. */
  private readonly nodes = computed<readonly CategoryNode[]>(
    () =>
      this.catalog.nodes() ??
      (this.result()?.rows ?? [])
        .filter((row) => row['category'] != null && Number(row['categoryLevel'] ?? 0) === 0)
        .map((row) => ({
          id: String(row['category']),
          name: typeof row['categoryLabel'] === 'string' ? row['categoryLabel'] : null,
          parentId: null,
          position: null,
          enabled: true,
          children: [],
        })),
  );

  protected readonly data = computed<ChartData>(() => {
    const rows = this.result()?.rows ?? [];
    const byId = new Map<string, StatsRow[]>();
    for (const row of rows) {
      if (row['category'] != null) {
        const id = String(row['category']);
        byId.set(id, [...(byId.get(id) ?? []), row]);
      }
    }
    const parts: Parts = { names: [], paths: [], values: [], parents: [] };
    const known = new Set<string>();
    let total = 0;
    const add = (name: string, path: string, value: number, parent: number): number => {
      parts.names.push(name);
      parts.paths.push(path);
      parts.values.push(value);
      parts.parents.push(parent);
      return parts.names.length - 1;
    };
    const walk = (list: readonly CategoryNode[], parent: number, prefix: string): void => {
      for (const node of list) {
        known.add(node.id);
        const value = soldOf(byId.get(node.id));
        if (parent < 0) {
          total += value;
        }
        if (value > 0) {
          const name = nodeName(node, this.i18n.t('PRODUCT_CATEGORIES.NO_NAME'));
          walk(node.children, add(name, `${prefix}${name}`, value, parent), `${prefix}${name} › `);
        } else {
          markKnown(node);
        }
      }
    };
    const markKnown = (node: CategoryNode): void => {
      known.add(node.id);
      node.children.forEach(markKnown);
    };
    walk(this.nodes(), -1, '');
    for (const [id, own] of byId) {
      if (!known.has(id) && Number(own[0]!['categoryLevel'] ?? 0) === 0) {
        const value = soldOf(own);
        total += value;
        if (value > 0) {
          const name = this.i18n.t('STATS.CATEGORY.DELETED');
          add(name, name, value, -1);
        }
      }
    }
    const none = soldOf(rows.filter((row) => row['category'] == null));
    total += none;
    if (none > 0) {
      const name = this.i18n.t('STATS.CATEGORY.NONE');
      add(name, name, none, -1);
    }
    return {
      categories: parts.paths,
      series: [
        {
          name: this.i18n.t('STATS.COLUMN.lineRevenue'),
          values: parts.values,
          parents: parts.parents,
          labels: parts.values.map(
            (value, index) =>
              `${parts.names[index]}\n${this.format.measure('lineRevenue', value)} · ${
                total === 0 ? '–' : this.format.percent(value / total)
              }`,
          ),
        },
      ],
    };
  });
}
