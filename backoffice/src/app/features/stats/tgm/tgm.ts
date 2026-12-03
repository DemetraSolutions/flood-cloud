import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsCatalog } from '../categories/stats-catalog';
import { flatten, nodeName } from '../../product-categories/category.types';
import { StatsView } from '../stats-view';
import { StatsRequestFilters, StatsResult } from '../stats.types';
import { CategoryNode } from '../../product-categories/category.types';
import { StatsTrend } from './stats-trend';
import { TGM_FILTERS, TGM_TABS, TGM_VIEWS, tgmTabOf } from './tgm-views';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * The tobaccos, games and monopoly page (`stats/tgm`, only for the groups with that module): the
 * sold by type of product and the categories of those products as a tree, the products (optionally
 * of one category, chosen in the list; in the URL, `?category=`) and the games with what they
 * sold, what they paid out and the balance, one tab each (in the URL, `?tab=`), all under the
 * shared filter bar. Every request reads only the lines of those products. The name of a category
 * in the tree opens the products of that category.
 */
@Component({
  selector: 'fc-stats-tgm',
  imports: [Select, StatsTrend, StatsView, TabList, TPipe],
  providers: [StatsCatalog],
  templateUrl: './tgm.html',
  styleUrls: ['../stats-tabs.css', './tgm.css'],
})
export class Tgm {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  private readonly catalog = inject(StatsCatalog);

  /** The tab of the URL (the categories when it is missing or wrong). */
  readonly tab = input<string>();
  /** The category the products are limited to (`?category=`), none for all of them. */
  readonly category = input<string>();

  protected readonly active = computed(() => tgmTabOf(this.tab()));
  protected readonly view = computed(() => TGM_VIEWS[this.active()]);
  protected readonly tabs = computed<TabItem[]>(() =>
    TGM_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.TGM.TAB.${id}`) })),
  );

  /** The answers of the tab, for the trend that the page draws itself (none while the tab is read). */
  private readonly answers = linkedSignal<Readonly<Record<string, StatsResult>> | null>(() => {
    this.view();
    return null;
  });

  /** The answers of the trend tab (none until they arrive). */
  protected readonly trend = computed(() => {
    const answers = this.answers();
    return this.active() === 'trend' && answers?.['kinds'] !== undefined ? answers : null;
  });

  /** The category chosen (a valid id of the URL), empty for none. */
  protected readonly chosen = computed(() => {
    const id = this.category() ?? '';
    return OBJECT_ID.test(id) ? id : '';
  });
  /**
   * The categories that have TGM sales: kept from the last answer that was not limited to one
   * category (so choosing one does not shrink the list); the first answer when none was.
   */
  private readonly used = signal<ReadonlySet<string> | null>(null);
  /** The categories to choose from: the ones with TGM sales and those above them, each indented by its level, after "all". */
  protected readonly options = computed<SelectOption[]>(() => {
    const used = this.used() ?? new Set<string>();
    const inUse = (node: CategoryNode): boolean => used.has(node.id) || node.children.some(inUse);
    const roots = (this.catalog.nodes() ?? []).filter(inUse);
    const prune = (node: CategoryNode): CategoryNode => ({
      ...node,
      children: node.children.filter(inUse).map(prune),
    });
    return [
      { value: '', label: this.i18n.t('STATS.TGM.ALL') },
      ...flatten(roots.map(prune)).map(({ node, level }) => ({
        value: node.id,
        label: `${' '.repeat(level)}${nodeName(node, this.i18n.t('PRODUCT_CATEGORIES.NO_NAME'))}`,
      })),
    ];
  });

  /** What is counted: the lines of the tobaccos, games and monopoly, of the chosen category on the products. */
  protected readonly counting = computed<StatsRequestFilters>(() =>
    this.active() === 'products' && this.chosen() !== ''
      ? { ...TGM_FILTERS, categories: [this.chosen()] }
      : TGM_FILTERS,
  );

  /** An answer arrived: its categories with sales feed the list. */
  protected answered(results: Readonly<Record<string, StatsResult>>): void {
    this.answers.set(results);
    const rows = results['used']?.rows;
    if (rows !== undefined && (this.chosen() === '' || this.used() === null)) {
      this.used.set(
        new Set(rows.flatMap((row) => (row['category'] == null ? [] : [String(row['category'])]))),
      );
    }
  }

  protected select(tab: string): void {
    this.go({ tab });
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
