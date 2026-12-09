import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TabItem, TabList } from '../../../shared/ui/tab-list/tab-list';
import { StatsFilters } from '../stats-filters';
import { StatsHourMatrix } from '../stats-hour-matrix';
import { StatsView } from '../stats-view';
import { StatsRequestFilters, StatsResult } from '../stats.types';
import { OperatorFilter } from './operator-filter';
import {
  LOGS_VIEW,
  OPERATOR_HOUR_QUERY,
  OPERATORS_TABS,
  OPERATORS_VIEWS,
  operatorsTabOf,
  SENT_TABS,
} from './operators-views';
import { loadOperators } from './operators-users';

const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Most operators a request can name. */
export const MAX_OPERATORS = 100;

/**
 * The operators page (`stats/operators`): the takings by operator and store, the products sent
 * by each operator (by store, by product and by category, with the commission), the tips and the
 * operators worth a look (the "Attenzione" tab, which always reads every operator), one
 * tab each (in the URL, `?tab=`), all under the shared filter bar and a choice of operators (in
 * the URL, `?operators=`, ids separated by commas, none meaning all of them). The takings and the
 * tips are of the operator who made the sale, the sent products of the one who sent them. The
 * operators hidden from the statistics are never offered, but they are in the rows ("Operatori
 * nascosti") and in the totals. The name of an operator in the sent products opens the products
 * he or she sent. The sold by operator and hour is a card the page draws itself in the tab of the
 * takings, from the answer of a query of the page; the changes and deletions of the operations log
 * over time are a block of their own under the operators worth a look (the server derives those,
 * so the page cannot share its request with them).
 */
@Component({
  selector: 'fc-stats-operators',
  imports: [OperatorFilter, StatsHourMatrix, StatsView, TabList, TPipe],
  templateUrl: './operators.html',
  styleUrls: ['../stats-tabs.css', './operators.css'],
})
export class Operators {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  private readonly http = inject(HttpClient);
  private readonly filters = inject(StatsFilters);

  /** The tab of the URL (the takings when it is missing or wrong). */
  readonly tab = input<string>();
  /** The operators chosen (`?operators=`), ids separated by commas. */
  readonly operators = input<string>();

  protected readonly active = computed(() => operatorsTabOf(this.tab()));
  protected readonly view = computed(() => OPERATORS_VIEWS[this.active()]);
  protected readonly logsView = LOGS_VIEW;
  protected readonly tabs = computed<TabItem[]>(() =>
    OPERATORS_TABS.map((id) => ({ id, label: this.i18n.t(`STATS.OPERATORS.TAB.${id}`) })),
  );

  /** The users of the group that can be chosen, read once per group. */
  protected readonly users = resource({
    params: () => this.filters.groupId()!,
    loader: ({ params }) => loadOperators(this.http, params),
  });
  protected readonly items = computed(() => (this.users.hasValue() ? this.users.value() : []));
  protected readonly state = computed(() => {
    if (this.users.error() !== undefined) {
      return 'error';
    }
    return this.users.isLoading() ? 'loading' : 'ready';
  });

  /** The valid ids of the URL, without repetitions. */
  protected readonly chosen = computed<readonly string[]>(() => {
    const ids = (this.operators() ?? '').split(',').filter((id) => OBJECT_ID.test(id));
    return [...new Set(ids)].slice(0, MAX_OPERATORS);
  });

  /**
   * What is counted: the lines sent by the operators chosen, or the sales they made. Not on the
   * attention tab, which compares each operator with the whole store: it reads every operator.
   */
  protected readonly counting = computed<StatsRequestFilters | null>(() => {
    const ids = this.chosen();
    if (ids.length === 0 || this.active() === 'attention') {
      return null;
    }
    return SENT_TABS.has(this.active()) ? { sentBy: ids } : { operators: ids };
  });

  /** The answer of the query of the sold by operator and hour, `null` while there is none. */
  protected readonly hours = signal<StatsResult | null>(null);

  /** An answer arrived: the card of the hours draws its query. */
  protected answered(results: Readonly<Record<string, StatsResult>>): void {
    this.hours.set(results[OPERATOR_HOUR_QUERY] ?? null);
  }

  protected select(tab: string): void {
    this.go({ tab });
  }

  protected pick(ids: readonly string[]): void {
    this.go({ operators: ids.length === 0 ? null : ids.join(',') });
  }

  /** The name of an operator of the sent products was opened: what that operator sent, by product. */
  protected opened(event: { readonly section: string; readonly key: string }): void {
    this.go({ tab: 'sentProducts', operators: event.key });
  }

  private go(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
