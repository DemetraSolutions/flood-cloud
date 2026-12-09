import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { loadAll } from '../places/lookup-loader';
import { apiErrorOf } from '../profile/sessions';
import {
  DASH,
  formatAmount,
  formatDateTime,
  readErrorMessage,
  textOrDash,
} from './integration-order-format';
import {
  DEFAULT_LIMIT,
  DEFAULT_SORT,
  IntegrationOrderRow,
  isOrderSort,
  isOrderStatus,
  isOrderType,
  ORDER_PAGE_SIZES,
  ORDER_STATUSES,
  ORDER_TYPES,
  OrderSort,
  PROVIDER_PATTERN,
  statusKey,
  STATUS_TONES,
  typeKey,
} from './integration-order.types';
import { IntegrationOrdersApi } from './integration-orders-api';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/** A calendar day (`YYYY-MM-DD`) or `null` when the text is not a real date. */
function validDay(value: string | undefined): string | null {
  return value !== undefined &&
    DAY.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00:00`).getTime())
    ? value
    : null;
}

/**
 * The orders the integrations (self-ordering, delivery) sent to the points of sale of a group
 * (`/groups/:groupId/integration-orders`), read only: one row per order, newest first. Company,
 * place, provider, state, kind and period filters, the order and the cursor pagination live in
 * the URL. The page never refreshes by itself, and nothing is kept in the browser. The total of
 * a row is the one declared by the order itself, which the till may compute differently. A fixed
 * notice says that the orders already received by the point of sale are removed after about
 * three days.
 */
@Component({
  selector: 'fc-integration-orders-list',
  imports: [
    Button,
    CellTemplate,
    CursorPaginator,
    DataTable,
    ErrorState,
    PageHeader,
    RouterLink,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './integration-orders-list.html',
  styleUrl: './integration-orders-list.css',
})
export class IntegrationOrdersList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(IntegrationOrdersApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly provider = input<string>();
  readonly status = input<string>();
  readonly type = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly companyValue = computed(() =>
    OBJECT_ID.test(this.companyId() ?? '') ? (this.companyId() as string) : '',
  );
  protected readonly placeValue = computed(() =>
    OBJECT_ID.test(this.placeId() ?? '') ? (this.placeId() as string) : '',
  );
  protected readonly providerValue = computed(() => {
    const value = this.provider() ?? '';
    return PROVIDER_PATTERN.test(value) ? value : '';
  });
  protected readonly statusValue = computed(() => {
    const value = this.status();
    return isOrderStatus(value) ? value : '';
  });
  protected readonly typeValue = computed(() => {
    const value = this.type();
    return isOrderType(value) ? value : '';
  });
  protected readonly fromDay = computed(() => validDay(this.from()));
  protected readonly toDay = computed(() => validDay(this.to()));
  protected readonly sortValue = computed<OrderSort>(() => {
    const value = this.sort();
    return isOrderSort(value) ? value : DEFAULT_SORT;
  });
  protected readonly tableSort = computed<TableSort>(() => ({
    key: 'insertedAt',
    direction: this.sortValue() === 'date' ? 'asc' : 'desc',
  }));
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (ORDER_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** The text of the provider filter as typed (the URL changes after a pause). */
  protected readonly providerText = linkedSignal(() => this.provider() ?? '');
  /** Error of the provider as typed: the API only takes lowercase letters, digits, `_` and `-`. */
  protected readonly providerError = computed(() => {
    const value = this.providerText().trim().toLowerCase();
    return value === '' || PROVIDER_PATTERN.test(value)
      ? null
      : this.i18n.t('INTEGRATION_ORDERS.FILTER.PROVIDER_INVALID');
  });
  /** Cursors of the pages already visited; another group starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: this.groupId,
    computation: () => [],
  });

  /** Error of the period when it ends before it starts: the list is not read until it is fixed. */
  protected readonly periodError = computed(() => {
    const from = this.fromDay();
    const to = this.toDay();
    return from !== null && to !== null && to < from
      ? this.i18n.t('INTEGRATION_ORDERS.PERIOD_ORDER')
      : null;
  });

  protected readonly entries = httpResource<ApiPage<IntegrationOrderRow>>(() => {
    if (this.periodError() !== null) {
      return undefined;
    }
    const from = this.fromDay();
    const to = this.toDay();
    const filters = {
      companyId: this.companyValue(),
      placeId: this.placeValue(),
      provider: this.providerValue(),
      status: this.statusValue(),
      type: this.typeValue(),
      from: from === null ? '' : new Date(`${from}T00:00:00`).toISOString(),
      to: to === null ? '' : new Date(`${to}T23:59:59.999`).toISOString(),
      cursor: this.cursor() ?? '',
    };
    const params: Record<string, string | number> = {
      sort: this.sortValue(),
      limit: this.pageSize(),
    };
    for (const [name, value] of Object.entries(filters)) {
      if (value !== '') {
        params[name] = value;
      }
    }
    return { url: this.api.baseUrl(this.groupId()), params };
  });
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(
    () => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`,
  );
  /** The places and companies to filter by (a failure only leaves the filter empty). */
  private readonly placesRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  private readonly companiesRead = resource({
    params: () => (this.showCompanyFilter() ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'companies'),
  });

  protected readonly showCompanyFilter = computed(() => this.session.can('companies:read'));
  protected readonly currency = computed(() =>
    this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR',
  );
  protected readonly companyOptions = computed<SelectOption[]>(() =>
    (this.companiesRead.hasValue() ? this.companiesRead.value() : []).map((company) => ({
      value: company.id,
      label: company.name,
    })),
  );
  /** The places of the chosen company, or all of them. */
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.companyValue();
    return (this.placesRead.hasValue() ? this.placesRead.value() : [])
      .filter((place) => company === '' || place.companyId === company)
      .map((place) => ({ value: place.id, label: place.name }));
  });
  protected readonly statusOptions = computed<SelectOption[]>(() =>
    ORDER_STATUSES.map((status) => ({ value: status, label: this.i18n.t(statusKey(status)) })),
  );
  protected readonly typeOptions = computed<SelectOption[]>(() =>
    ORDER_TYPES.map((type) => ({ value: type, label: this.i18n.t(typeKey(type)) })),
  );

  protected readonly rows = computed(() =>
    this.entries.hasValue() ? this.entries.value().data : [],
  );
  protected readonly nextCursor = computed(() =>
    this.entries.hasValue() ? this.entries.value().page.next : null,
  );
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));

  protected readonly columns = computed<TableColumn<IntegrationOrderRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`INTEGRATION_ORDERS.COLUMN.${key}`);
    return [
      { key: 'insertedAt', header: col('DATE'), sortable: true },
      { key: 'placeName', header: col('PLACE'), cell: (row) => textOrDash(row.placeName) },
      {
        key: 'provider',
        header: col('PROVIDER'),
        hideNarrow: true,
        cell: (row) => textOrDash(row.provider),
      },
      {
        key: 'reference',
        header: col('REFERENCE'),
        hideNarrow: true,
        cell: (row) => textOrDash(row.reference),
      },
      { key: 'type', header: col('TYPE'), cell: (row) => this.i18n.t(typeKey(row.type)) },
      { key: 'customerName', header: col('CUSTOMER'), cell: (row) => textOrDash(row.customerName) },
      { key: 'status', header: col('STATUS') },
      {
        key: 'total',
        header: col('TOTAL'),
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.total, this.currency()),
      },
    ];
  });
  protected readonly rowKey = (row: IntegrationOrderRow): string => row.id;

  protected detailRoute(row: IntegrationOrderRow): string[] {
    return ['/groups', this.groupId(), 'integration-orders', row.id];
  }

  protected dateText(row: IntegrationOrderRow): string {
    return formatDateTime(this.i18n, row.insertedAt);
  }

  protected openLabel(row: IntegrationOrderRow): string {
    return this.i18n.t('INTEGRATION_ORDERS.OPEN_LABEL', {
      date: this.dateText(row),
      place: row.placeName ?? DASH,
    });
  }

  protected statusLabel(row: IntegrationOrderRow): string {
    return this.i18n.t(statusKey(row.status));
  }

  protected tone(row: IntegrationOrderRow) {
    return STATUS_TONES[row.status];
  }

  /** Reads the list again (the page never does it by itself). */
  protected refresh(): void {
    this.entries.reload();
  }

  protected onFilter(change: QueryChange): void {
    this.cursorStack.set([]);
    void this.navigate({ ...change, cursor: null });
  }

  protected onCompany(value: string): void {
    this.onFilter({ companyId: value || null, placeId: null });
  }

  protected onProvider(text: string): void {
    this.providerText.set(text);
    const value = text.trim().toLowerCase();
    if (value === '' || PROVIDER_PATTERN.test(value)) {
      this.debouncer.schedule(() => this.onFilter({ provider: value || null }));
    } else {
      this.debouncer.cancel();
    }
  }

  protected onSort(sort: TableSort): void {
    this.onFilter({ sort: sort.direction === 'asc' ? 'date' : '-date' });
  }

  protected onLimit(limit: number): void {
    this.onFilter({ limit: String(limit) });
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

  private navigate(change: QueryChange): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
    });
  }
}
