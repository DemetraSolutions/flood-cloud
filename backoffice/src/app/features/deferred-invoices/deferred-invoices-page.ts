import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import { TextField } from '../../shared/ui/text-field/text-field';
import { abbreviateId } from '../activity-log/activity-log.types';
import { DASH, formatAmount } from '../documents/documents-format';
import { dayOf } from '../documents/documents-query';
import { DocumentKind, documentsRoute, kindOfType } from '../documents/documents.types';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { loadAll } from '../places/lookup-loader';
import { groupCurrency } from '../pos-records/pos-records-support';
import { apiErrorOf } from '../profile/sessions';
import { saleRoute } from '../sales/sale.types';
import { DeferredCreateDialog } from './deferred-create-dialog';
import { candidatesRequest, deferredPeriod, isDeferredSource, pageSizeOf, validDeferredFilters } from './deferred-invoices-query';
import { editorQuery } from './deferred-invoices-support';
import {
  CandidateGroup,
  CandidatesResult,
  DEFERRED_PAGE_SIZES,
  DEFERRED_SOURCES,
  DeferredSource,
  groupKey,
  MAX_BATCH_GROUPS,
  MAX_GROUP_SOURCES,
} from './deferred-invoices.types';

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/**
 * The tool of the deferred and summary invoices (`/groups/:groupId/tools/deferred-invoices`, the
 * legacy "Strumenti > Fatture riepilogative"): the receipts and the charges not collected and the
 * delivery notes still to be invoiced, in three tabs, grouped by company and customer. The tab,
 * the period (the last 30 days by default, at most a year), the company, the store and the
 * customer are in the URL; the groups are paginated by cursor. Each group lists the oldest
 * sources (at most 100) with a link to each; the sources without a customer are declared apart.
 * Who may write documents and sales selects up to 20 groups and creates one `TD24` invoice for
 * each in one request, after a confirmation; the outcome of each group is shown and the
 * candidates are read again.
 */
@Component({
  selector: 'fc-deferred-invoices-page',
  imports: [
    Button,
    Checkbox,
    CursorPaginator,
    DeferredCreateDialog,
    EmptyState,
    ErrorState,
    PageHeader,
    RouterLink,
    SearchCombobox,
    Select,
    Skeleton,
    StatusBadge,
    TabList,
    TextField,
    TPipe,
  ],
  templateUrl: './deferred-invoices-page.html',
  styleUrl: './deferred-invoices-page.css',
})
export class DeferredInvoicesPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  private readonly reference = inject(ReferenceApi);
  private readonly store = inject(ReferenceStore);
  protected readonly i18n = inject(I18nService);

  /** Route parameter (bound by the router). */
  readonly groupId = input.required<string>();
  /** Query parameters (bound by the router). */
  readonly source = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly contactId = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly maxBatch = MAX_BATCH_GROUPS;
  protected readonly maxSources = MAX_GROUP_SOURCES;
  protected readonly pageSizes = DEFERRED_PAGE_SIZES;

  /** The tab of the URL, the receipts when it is missing or wrong. */
  protected readonly active = computed<DeferredSource>(() => {
    const source = this.source();
    return isDeferredSource(source) ? source : 'receipts';
  });
  protected readonly tabs = computed<TabItem[]>(() => DEFERRED_SOURCES.map((id) => ({ id, label: this.i18n.t(`DEFERRED_INVOICES.TAB.${id.toUpperCase()}`) })));
  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly filters = computed(() =>
    validDeferredFilters({ from: this.from(), to: this.to(), companyId: this.companyId(), placeId: this.placeId(), contactId: this.contactId() }),
  );
  protected readonly period = computed(() => deferredPeriod(this.filters(), this.today));
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });
  protected readonly pageSize = computed(() => pageSizeOf(this.limit()));
  private readonly request = computed(() => candidatesRequest(this.active(), this.filters(), this.period(), this.pageSize(), this.cursor()));
  /** What the page of cursors belongs to: another group, tab, period, filter or size starts again from the first page (a text, so the cursor alone does not change it). */
  private readonly listKey = computed(() => JSON.stringify([this.groupId(), candidatesRequest(this.active(), this.filters(), this.period(), this.pageSize(), undefined)]));
  /** Cursors of the pages already visited. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: this.listKey,
    computation: () => [],
  });

  protected readonly candidates = httpResource<ApiData<CandidatesResult>>(() => {
    const params = this.request();
    return params === null ? undefined : { url: `/v1/groups/${encodeURIComponent(this.groupId())}/deferred-invoices/candidates`, params };
  });
  protected readonly data = computed(() => (this.candidates.hasValue() ? this.candidates.value().data : null));
  protected readonly groups = computed(() => this.data()?.groups ?? []);
  protected readonly orphans = computed(() => this.data()?.withoutCustomer ?? []);
  protected readonly nextCursor = computed(() => this.data()?.page.next ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.candidates.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (error?.code === 'SERVICE_UNAVAILABLE') {
      return this.i18n.t('DEFERRED_INVOICES.TOO_SLOW');
    }
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly currency = groupCurrency(this.groupId);
  private readonly placesRead = resource({ params: () => this.groupId(), loader: ({ params }) => loadAll(this.store, params, 'places') });
  private readonly companiesRead = resource({
    params: () => (this.session.can('companies:read') ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'companies'),
  });
  private readonly contactNames = selectionNames(
    () => (this.filters()['contactId'] === undefined ? [] : [this.filters()['contactId']]),
    (ids) => this.reference.lookupNames(this.groupId(), 'customers', ids),
  );
  protected readonly companyOptions = computed<SelectOption[] | null>(() =>
    this.session.can('companies:read') ? (this.companiesRead.hasValue() ? this.companiesRead.value() : []).map((company) => ({ value: company.id, label: company.name })) : null,
  );
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.filters()['companyId'];
    return (this.placesRead.hasValue() ? this.placesRead.value() : [])
      .filter((place) => company === undefined || place.companyId === company)
      .map((place) => ({ value: place.id, label: place.name }));
  });
  /** The names of all the stores of the group, for the stores a group gathers. */
  protected readonly placeNames = computed<Readonly<Record<string, string>>>(() =>
    Object.fromEntries((this.placesRead.hasValue() ? this.placesRead.value() : []).map((place) => [place.id, place.name])),
  );
  /** The customers are a lookup that needs the permission to read the products. */
  protected readonly contactSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read')
      ? async (text) => (await this.reference.lookup(this.groupId(), 'customers', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }))
      : null,
  );
  protected readonly contactName = computed(() => {
    const id = this.filters()['contactId'];
    return id === undefined ? null : (this.contactNames()[id] ?? null);
  });

  /** An invoice is also a sale: both permissions are needed (the server checks them too). */
  protected readonly canCreate = computed(() => this.session.can('documents:write') && this.session.can('sales:write'));
  protected readonly canReadSales = computed(() => this.session.can('sales:read'));
  protected readonly isDeliveries = computed(() => this.active() === 'deliveries');

  // ---- Selection and expansion -------------------------------------------------------------------

  /** The keys of the groups selected (only groups of the page read; another page or filter clears it). */
  protected readonly selected = linkedSignal<readonly CandidateGroup[], ReadonlySet<string>>({
    source: this.groups,
    computation: () => new Set<string>(),
  });
  private readonly expanded = linkedSignal<readonly CandidateGroup[], ReadonlySet<string>>({
    source: this.groups,
    computation: () => new Set<string>(),
  });
  protected readonly chosen = computed(() => this.groups().filter((group) => this.selected().has(groupKey(group))));
  protected readonly full = computed(() => this.selected().size >= MAX_BATCH_GROUPS);
  protected readonly allSelected = computed(() => this.groups().length > 0 && this.chosen().length === Math.min(this.groups().length, MAX_BATCH_GROUPS));
  protected readonly creating = signal(false);

  protected readonly rows = computed(() =>
    this.groups().map((group) => {
      const key = groupKey(group);
      return {
        group,
        key,
        company: group.company.name ?? DASH,
        customer: group.customer.name ?? this.i18n.t('DEFERRED_INVOICES.NO_NAME'),
        total: formatAmount(this.i18n, group.total, this.currency()),
        unpaid: formatAmount(this.i18n, group.unpaid, this.currency()),
        places: group.placeIds.map((id) => this.placeNames()[id] ?? abbreviateId(id)).join(', ') || DASH,
        dates: this.i18n.t('DEFERRED_INVOICES.DATES', { from: this.dateText(group.firstDate), to: this.dateText(group.lastDate) }),
        open: this.expanded().has(key),
        selected: this.selected().has(key),
        blocked: !this.selected().has(key) && this.full(),
        sources: group.ids.map((id) => ({ id, label: abbreviateId(id), link: this.sourceLink(id) })),
        editorQuery: editorQuery(this.active(), group.ids),
      };
    }),
  );
  protected readonly orphanRows = computed(() =>
    this.orphans().map((orphan) => ({
      orphan,
      company: orphan.company.name ?? DASH,
      total: formatAmount(this.i18n, orphan.total, this.currency()),
      unpaid: formatAmount(this.i18n, orphan.unpaid, this.currency()),
    })),
  );
  /** Where the receipts or charges of the period that can be invoiced are listed (to choose a customer in the editor). */
  protected readonly salesRoute = computed(() => ['/groups', this.groupId(), 'documents', this.active() === 'charges' ? 'charges' : 'receipts']);
  protected readonly salesQuery = computed(() => ({ invoiceable: 'true', from: this.period().from, to: this.period().to }));
  /** Where the editor opens the invoice of a group. */
  protected readonly editorRoute = computed(() => {
    return [...documentsRoute(this.groupId(), kindOfType('invoice') as DocumentKind), 'new'];
  });

  protected toggleGroup(key: string, on: boolean): void {
    const next = new Set(this.selected());
    if (on) {
      next.add(key);
    } else {
      next.delete(key);
    }
    this.selected.set(next);
  }

  protected toggleAll(on: boolean): void {
    this.selected.set(on ? new Set(this.groups().slice(0, MAX_BATCH_GROUPS).map(groupKey)) : new Set());
  }

  protected toggleOpen(key: string): void {
    const next = new Set(this.expanded());
    if (!next.delete(key)) {
      next.add(key);
    }
    this.expanded.set(next);
  }

  // ---- Reading and navigation --------------------------------------------------------------------

  protected refresh(): void {
    this.candidates.reload();
  }

  protected openCreate(): void {
    this.creating.set(true);
  }

  protected selectTab(source: string): void {
    void this.navigate({ source, cursor: null });
  }

  /** A choice or a date: applied at once, an empty value removes the filter. */
  protected choose(name: string, value: string): void {
    void this.navigate({ [name]: value === '' ? null : value, cursor: null });
  }

  protected pickContact(option: SearchOption | null): void {
    void this.navigate({ contactId: option === null ? null : option.value, cursor: null });
  }

  protected onLimit(limit: number): void {
    void this.navigate({ limit: String(limit), cursor: null });
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor() ?? null]);
    void this.navigate({ cursor });
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursorStack.set(stack.slice(0, -1));
    void this.navigate({ cursor: stack[stack.length - 1] });
  }

  protected selectLabel(row: { company: string; customer: string }): string {
    return this.i18n.t('DEFERRED_INVOICES.SELECT_ROW', { company: row.company, customer: row.customer });
  }

  protected openLabel(row: { company: string; customer: string }): string {
    return this.i18n.t('DEFERRED_INVOICES.SOURCES_LABEL', { company: row.company, customer: row.customer });
  }

  protected sourceText(label: string): string {
    return this.i18n.t(this.isDeliveries() ? 'DEFERRED_INVOICES.OPEN_DELIVERY' : 'DEFERRED_INVOICES.OPEN_SALE', { id: label });
  }

  /** The page of a source: the sale, or the delivery note. */
  private sourceLink(id: string): string[] {
    const deliveries = kindOfType('delivery');
    return this.isDeliveries() && deliveries !== null ? documentsRoute(this.groupId(), deliveries, id) : saleRoute(this.groupId(), id);
  }

  private dateText(date: string): string {
    return formatDate(date, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium' });
  }

  private navigate(change: QueryChange): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
