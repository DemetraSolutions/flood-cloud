import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { flatten, nodeName } from '../../product-categories/category.types';
import { StatsView } from '../stats-view';
import { StatsRequestFilters } from '../stats.types';
import {
  ABC_CHOICES,
  abcMeasureOf,
  CATEGORIES_TABS,
  categoriesTabOf,
  categoriesViewOf,
  DEPARTMENTS_FILTERS,
  FREE_TEXT_EXCLUDED,
} from './categories-views';
import { StatsCatalog } from './stats-catalog';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * The categories and products page (`stats/categories`): the categories as a treemap and a tree
 * of the catalog with quantity and sold, and their margins; the products (optionally of one
 * category and its subcategories, chosen in the list; in the URL, `?category=`); the ABC (Pareto)
 * analysis of the products by sold, quantity or margin (`?abc=`); the margins of the products;
 * the products that grew and declined the most against the reference period; the sold by kind
 * (food, beverage, other) and the lines of the products with a free price by department, one tab
 * each (in the URL, `?tab=`), all under the shared filter bar. The name of a category in the tree
 * opens the products of that category.
 */
@Component({
  selector: 'fc-stats-categories',
  imports: [Select, StatsView, TabList, TPipe],
  providers: [StatsCatalog],
  templateUrl: './categories.html',
  styleUrls: ['../stats-tabs.css', './categories.css'],
})
export class Categories {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  private readonly catalog = inject(StatsCatalog);

  /** The tab of the URL (the categories when it is missing or wrong). */
  readonly tab = input<string>();
  /** The category the products are limited to (`?category=`), none for all of them. */
  readonly category = input<string>();
  /** What the ABC analysis classes by (`?abc=`): the sold, the quantity or the margin. */
  readonly abc = input<string>();

  protected readonly active = computed(() => categoriesTabOf(this.tab()));
  protected readonly measure = computed(() => abcMeasureOf(this.abc()));
  protected readonly view = computed(() => categoriesViewOf(this.active(), this.measure()));
  protected readonly measures = computed<SelectOption[]>(() =>
    ABC_CHOICES.map((value) => ({ value, label: this.i18n.t(`STATS.ABC.MEASURE.${value}`) })),
  );
  protected readonly tabs = computed<TabItem[]>(() =>
    CATEGORIES_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.CATEGORIES.TAB.${id}`) })),
  );

  /** The category chosen (a valid id of the URL), empty for none. */
  protected readonly chosen = computed(() => {
    const id = this.category() ?? '';
    return OBJECT_ID.test(id) ? id : '';
  });
  /** The categories to choose from, each indented by its level, after "all". */
  protected readonly options = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('STATS.CATEGORIES.ALL') },
    ...flatten(this.catalog.nodes() ?? []).map(({ node, level }) => ({
      value: node.id,
      label: `${' '.repeat(level)}${nodeName(node, this.i18n.t('PRODUCT_CATEGORIES.NO_NAME'))}`,
    })),
  ]);

  /** What is counted: the chosen category (and below it) on the products, the free-price lines on the departments. */
  protected readonly counting = computed<StatsRequestFilters | null>(() => {
    switch (this.active()) {
      case 'products':
        return this.chosen() === '' ? null : { categories: [this.chosen()] };
      case 'abc':
      case 'margins':
      case 'growth':
        return FREE_TEXT_EXCLUDED;
      case 'departments':
        return DEPARTMENTS_FILTERS;
      default:
        return null;
    }
  });

  protected select(tab: string): void {
    this.go({ tab });
  }

  protected pickMeasure(measure: string): void {
    this.go({ abc: measure === 'revenue' ? null : measure });
  }

  protected pick(category: string): void {
    this.go({ category: category === '' ? null : category });
  }

  /** A row of the tree was opened: the products of that category. */
  protected opened(event: { readonly section: string; readonly key: string }): void {
    this.go({ tab: 'products', category: event.key });
  }

  private go(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
