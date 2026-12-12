import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { LinkButton } from '../../shared/ui/button/link-button';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { createListNavigation } from '../../shared/util/list-navigation';
import { DealerRecord } from '../dealers/dealer.types';
import { apiErrorOf } from '../profile/sessions';
import { FLITE_URL } from './flite-api';
import {
  BOOLEAN_FILTERS,
  FliteCount,
  FliteListItem,
  isDealerFilter,
  isSortKey,
  NO_DEALER,
  oneOf,
  STATUS_FILTERS,
} from './flite.types';

const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_LIMIT = 25;
/** Most dealers read for the filter (the API limit of a page). */
const DEALERS_LIMIT = 100;
const DEFAULT_SORT = 'email';

/**
 * The fLite accounts (`/flite`, platform administrators and dealers): who they belong to, their
 * company and store and when the subscription ends. Search, dealer (platform administrators),
 * status, demo, expired, sort and cursor pagination live in the URL; the total comes from the
 * count with the same filters. A dealer's accounts are the ones the server lets it see.
 */
@Component({
  selector: 'fc-flite-list',
  imports: [
    CellTemplate,
    CursorPaginator,
    DataTable,
    ErrorState,
    LinkButton,
    PageHeader,
    RouterLink,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './flite-list.html',
  styleUrl: './flite-list.css',
})
export class FliteList {
  private readonly session = inject(SessionService);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Query parameters (bound by the router). */
  readonly q = input<string>();
  readonly dealerId = input<string>();
  readonly status = input<string>();
  readonly demo = input<string>();
  readonly expired = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly canCreate = computed(() => this.session.can('flite:write'));
  /** The dealer filter and column are for platform administrators (the server refuses the filter to a dealer). */
  protected readonly isPsa = computed(() => this.session.me()?.role === 'PSA');

  /** The sort of the URL, the e-mail ascending when it is missing or not one of the columns. */
  protected readonly sortValue = computed(() => {
    const value = this.sort() ?? '';
    return isSortKey(value.replace(/^-/, '')) ? value : DEFAULT_SORT;
  });
  protected readonly tableSort = computed<TableSort>(() => {
    const value = this.sortValue();
    return value.startsWith('-')
      ? { key: value.slice(1), direction: 'desc' }
      : { key: value, direction: 'asc' };
  });
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return PAGE_SIZES.includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly searchText = linkedSignal(() => this.q() ?? '');
  protected readonly listNav = createListNavigation(() => this.cursor());

  /** The filters shared by the list and the count; a wrong value of the URL is dropped. */
  protected readonly filters = computed(() => {
    const filters: Record<string, string> = {};
    const text = this.q()?.trim();
    if (text) {
      filters['q'] = text;
    }
    const dealer = this.dealerId();
    if (this.isPsa() && isDealerFilter(dealer)) {
      filters['dealerId'] = dealer;
    }
    const status = this.status();
    if (oneOf(STATUS_FILTERS, status)) {
      filters['status'] = status;
    }
    const demo = this.demo();
    if (oneOf(BOOLEAN_FILTERS, demo)) {
      filters['demo'] = demo;
    }
    const expired = this.expired();
    if (oneOf(BOOLEAN_FILTERS, expired)) {
      filters['expired'] = expired;
    }
    return filters;
  });

  private readonly dealersResource = httpResource<ApiPage<DealerRecord>>(() =>
    this.isPsa() && this.session.can('dealers:read')
      ? { url: '/v1/dealers', params: { limit: DEALERS_LIMIT, sort: 'businessName' } }
      : undefined,
  );
  protected readonly dealerOptions = computed<SelectOption[]>(() => [
    { value: NO_DEALER, label: this.i18n.t('FLITE.NO_DEALER') },
    ...(this.dealersResource.hasValue() ? this.dealersResource.value().data : []).map((dealer) => ({
      value: dealer.id,
      label: dealer.businessName,
    })),
  ]);
  protected readonly statusOptions = computed<SelectOption[]>(() =>
    STATUS_FILTERS.map((value) => ({
      value,
      label: this.i18n.t(`FLITE.STATUS.${value.toUpperCase()}`),
    })),
  );
  protected readonly yesNoOptions = computed<SelectOption[]>(() =>
    BOOLEAN_FILTERS.map((value) => ({
      value,
      label: this.i18n.t(value === 'true' ? 'COMMON.YES' : 'COMMON.NO'),
    })),
  );

  protected readonly accounts = httpResource<ApiPage<FliteListItem>>(() => {
    const params: Record<string, string | number> = {
      ...this.filters(),
      limit: this.pageSize(),
      sort: this.sortValue(),
    };
    if (this.cursor()) {
      params['cursor'] = this.cursor() as string;
    }
    return { url: FLITE_URL, params };
  });
  private readonly countResource = httpResource<{ data: FliteCount }>(() => ({
    url: `${FLITE_URL}/count`,
    params: this.filters(),
  }));

  protected readonly rows = computed(() => this.accounts.value()?.data ?? []);
  protected readonly nextCursor = computed(() => this.accounts.value()?.page.next ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.accounts.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  /** "12 account", "Oltre 100.000 account"; nothing while the count is not there (it is a courtesy: its failure is not an error of the page). */
  protected readonly totalText = computed(() => {
    if (!this.countResource.hasValue()) {
      return null;
    }
    const { total, capped } = this.countResource.value().data;
    const count = formatNumber(total, this.i18n.locale());
    return this.i18n.t(capped ? 'FLITE.TOTAL_CAPPED' : 'FLITE.TOTAL', { count });
  });

  protected readonly columns = computed<TableColumn<FliteListItem>[]>(() => [
    ...(this.isPsa()
      ? [{ key: 'dealer', header: this.i18n.t('FLITE.COLUMN.DEALER'), hideNarrow: true }]
      : []),
    { key: 'email', header: this.i18n.t('FLITE.COLUMN.EMAIL'), sortable: true },
    { key: 'name', header: this.i18n.t('FLITE.COLUMN.NAME'), hideNarrow: true, cell: (r) => r.name ?? '' },
    { key: 'surname', header: this.i18n.t('FLITE.COLUMN.SURNAME'), sortable: true, hideNarrow: true, cell: (r) => r.surname ?? '' },
    { key: 'companyName', header: this.i18n.t('FLITE.COLUMN.COMPANY'), sortable: true, hideNarrow: true, cell: (r) => r.companyName ?? '' },
    { key: 'vatNumber', header: this.i18n.t('FLITE.COLUMN.VAT'), hideNarrow: true, cell: (r) => r.vatNumber ?? '' },
    { key: 'storeName', header: this.i18n.t('FLITE.COLUMN.STORE'), hideNarrow: true, cell: (r) => r.storeName ?? '' },
    { key: 'subscriptionExpiration', header: this.i18n.t('FLITE.COLUMN.EXPIRATION'), sortable: true },
    { key: 'status', header: this.i18n.t('FLITE.COLUMN.STATUS') },
  ]);
  protected readonly rowKey = (row: FliteListItem): string => row.id;

  /** The expiration is a calendar day stored as its last instant in UTC (the legacy `23:59:59.999Z`): read it in UTC, or Italy would show the next day. */
  protected date(value: string | null): string {
    return value === null ? '' : formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeZone: 'UTC' });
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(
      () => void this.listNav.change({ q: text.trim() === '' ? null : text.trim() }),
    );
  }

  protected onFilter(name: 'dealerId' | 'status' | 'demo' | 'expired', value: string): void {
    void this.listNav.change({ [name]: value === '' ? null : value });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sort.direction === 'desc' ? `-${sort.key}` : sort.key });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: String(limit) });
  }
}
