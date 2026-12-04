import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { WidgetCard } from '../../../shared/ui/widget-card/widget-card';
import { SearchOption } from '../../../shared/ui/search-combobox/search-combobox';
import { ContactApi } from '../../contacts/contact-api';
import { OperatorFilter } from '../operators/operator-filter';
import { loadOperators } from '../operators/operators-users';
import { MAX_OPERATORS } from '../operators/operators';
import { StatsExport } from '../stats-export';
import { StatsFilters } from '../stats-filters';
import { StatsFormat } from '../stats-format';
import { StatsExtractionStatus } from '../stats-extraction-status';
import { StatsGuide } from '../stats-guide';
import { injectStatsRequest } from '../stats-query';
import { StatsRequestFilters } from '../stats.types';
import { AdvancedSubject } from './advanced-subject';
import { CustomerFilter } from './customer-filter';
import {
  AdvancedAnswer,
  AdvancedBody,
  MAX_CUSTOMERS,
  MAX_DAYS_ON_PAGE,
  periodDays,
  ReportItem,
  ReportPlace,
  SWITCHES,
  Switch,
} from './advanced-report-views';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/** The valid ids of a URL parameter (separated by commas), without repetitions, at most `max`. */
function idsOf(value: string | undefined, max: number): readonly string[] {
  const ids = (value ?? '').split(',').filter((id) => OBJECT_ID.test(id));
  return [...new Set(ids)].slice(0, max);
}

/**
 * The advanced report (`stats/advanced-report`): for the period and stores of the filter bar, the
 * fixed list of figures of the sales (sold, settlement, covers, tips, discounts, refunds, canceled,
 * taxable and VAT per rate, document types, payments, channels, rooms, operators, devices, kinds of
 * product, credit notes, deferred invoices) for the grand total, every company and every place,
 * and on request the day by day detail (for periods up to {@link MAX_DAYS_ON_PAGE} days; a longer
 * one has it in the export only), the categories and products of every place and the summary of
 * the logs of the rooms (which cover about the last 30 days). The operators and the customers the
 * report is limited to, and the switches, are in the URL. Every figure comes from the server;
 * the export has the same figures in a long format (CSV, Excel) or a section per place (PDF).
 * Each subject (the grand total, a company, a place, a day) is a disclosure whose items are cards
 * of a grid (see `AdvancedItems`: the title, the subject and the days, the info button of its own
 * guide, the table and "Esporta CSV" of that table); the warnings about the whole report are in
 * the grand total. While the extraction runs, or after a cancel or a failure, a card says so
 * ("Annulla", "Riprova") in place of the subjects. The headings of the companies, the places and
 * the days carry the info button of the guide of how the report is built.
 */
@Component({
  selector: 'fc-stats-advanced-report',
  imports: [
    AdvancedSubject,
    Checkbox,
    CustomerFilter,
    OperatorFilter,
    StatsExport,
    StatsExtractionStatus,
    StatsGuide,
    TPipe,
    WidgetCard,
  ],
  templateUrl: './advanced-report.html',
  styleUrl: './advanced-report.css',
})
export class AdvancedReport {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly contacts = inject(ContactApi);
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly format = inject(StatsFormat);

  /** The operators chosen (`?operators=`), ids separated by commas. */
  readonly operators = input<string>();
  /** The customers chosen (`?customers=`), ids separated by commas. */
  readonly customers = input<string>();
  /** The switches (`?days=1`, `categories`, `products`, `logs`). */
  readonly days = input<string>();
  readonly categories = input<string>();
  readonly products = input<string>();
  readonly logs = input<string>();

  protected readonly switches = SWITCHES;
  protected readonly maxDays = MAX_DAYS_ON_PAGE;
  /** The users of the group that can be chosen, read once per group. */
  protected readonly users = resource({
    params: () => this.filters.groupId()!,
    loader: ({ params }) => loadOperators(this.http, params),
  });
  protected readonly operatorItems = computed(() =>
    this.users.hasValue() ? this.users.value() : [],
  );
  protected readonly usersState = computed(() => {
    if (this.users.error() !== undefined) {
      return 'error';
    }
    return this.users.isLoading() ? 'loading' : 'ready';
  });
  protected readonly chosenOperators = computed(() => idsOf(this.operators(), MAX_OPERATORS));
  protected readonly chosenCustomers = computed(() => idsOf(this.customers(), MAX_CUSTOMERS));
  /** The names of the customers chosen in this session, by id. */
  protected readonly customerNames = signal<Readonly<Record<string, string>>>({});
  protected readonly canAddCustomer = computed(() => this.chosenCustomers().length < MAX_CUSTOMERS);
  protected readonly searchCustomers = (text: string): Promise<readonly SearchOption[]> =>
    this.contacts.searchContacts(this.filters.groupId()!, text);

  private readonly on = computed<Readonly<Record<Switch, boolean>>>(() => ({
    days: this.days() === '1',
    categories: this.categories() === '1',
    products: this.products() === '1',
    logs: this.logs() === '1',
  }));
  protected readonly checked = (name: Switch): boolean => this.on()[name];
  /** The logs have no customer: with customers chosen the switch is off and cannot be turned on. */
  protected readonly logsBlocked = computed(() => this.chosenCustomers().length > 0);

  /** The request the report and its export share, without the switches. */
  private readonly base = computed<AdvancedBody | null>(() => {
    const filters = this.filters.body();
    if (filters === null) {
      return null;
    }
    const operators = this.chosenOperators();
    const customers = this.chosenCustomers();
    const counting: StatsRequestFilters = {
      ...(operators.length === 0 ? {} : { operators }),
      ...(customers.length === 0 ? {} : { customers }),
    };
    const on = this.on();
    return {
      ...filters,
      ...(operators.length + customers.length === 0 ? {} : { filters: counting }),
      days: on.days,
      categories: on.categories,
      products: on.products,
      logs: on.logs && !this.logsBlocked(),
    };
  });
  /** The day detail is asked for and the period is too long to show it on the page. */
  protected readonly daysInExport = computed(() => {
    const body = this.base();
    return body !== null && body.days && periodDays(body) > MAX_DAYS_ON_PAGE;
  });
  private readonly body = computed<AdvancedBody | null>(() => {
    const body = this.base();
    return body === null ? null : { ...body, days: body.days && !this.daysInExport() };
  });

  protected readonly stats = injectStatsRequest<AdvancedAnswer>(
    'stats/advanced-report/stream',
    () => this.body(),
    (answer) => answer.meta.period,
  );
  protected readonly answer = this.stats.response;
  /** The extraction runs, or the user cancelled it: a card says so and the report waits. */
  protected readonly waiting = computed(() => this.stats.loading() || this.stats.cancelled());
  /** The failure of the extraction, `null` without one (a cancel is not a failure: the card says it itself). */
  protected readonly failure = computed(() =>
    this.stats.cancelled() ? null : this.stats.errorMessage(),
  );
  /** What the export sends: the same body, with the day detail whatever the length of the period. */
  protected readonly exportSource = computed(() => {
    const body = this.base();
    return body === null || this.answer() === null ? null : { query: body };
  });

  protected readonly unknown = computed(() => this.i18n.t('STATS.ADVANCED.UNKNOWN'));

  /** The days of every place, by place. */
  protected readonly daysByPlace = computed(() => {
    const byPlace = new Map<string, { title: string; items: readonly ReportItem[] }[]>();
    for (const entry of this.answer()?.blocks.days ?? []) {
      const list = byPlace.get(entry.place) ?? [];
      list.push({
        title: this.format.dimension('day', { day: entry.day }),
        items: entry.block.items,
      });
      byPlace.set(entry.place, list);
    }
    return byPlace;
  });

  /** The items a place shows: its block, then its categories and products. */
  protected itemsOf(place: ReportPlace): readonly ReportItem[] {
    return [
      ...place.block.items,
      ...(place.categories === undefined ? [] : [place.categories]),
      ...(place.products === undefined ? [] : [place.products]),
    ];
  }

  protected toggle(name: Switch, checked: boolean): void {
    this.go({ [name]: checked ? '1' : null });
  }

  protected pickOperators(ids: readonly string[]): void {
    this.go({ operators: ids.length === 0 ? null : ids.join(',') });
  }

  protected addCustomer(option: SearchOption): void {
    this.customerNames.update((names) => ({ ...names, [option.value]: option.label }));
    const ids = this.chosenCustomers();
    if (!ids.includes(option.value) && ids.length < MAX_CUSTOMERS) {
      this.setCustomers([...ids, option.value]);
    }
  }

  protected removeCustomer(id: string): void {
    this.setCustomers(this.chosenCustomers().filter((one) => one !== id));
  }

  private setCustomers(ids: readonly string[]): void {
    this.go({ customers: ids.length === 0 ? null : ids.join(',') });
  }

  private go(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
