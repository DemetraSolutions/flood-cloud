import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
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
import { loadAll } from '../places/lookup-loader';
import { apiErrorOf } from '../profile/sessions';
import { DASH, formatCount, formatDateTime } from '../table-states/table-state-format';
import {
  listProviderLabel,
  readErrorMessage,
  statusLabel,
  tableNames,
} from './table-reservation-format';
import {
  DEFAULT_LIMIT,
  DEFAULT_SORT,
  dayInstants,
  effectiveDays,
  isKnownStatus,
  isReservationOrigin,
  isReservationSort,
  NOTE_PREVIEW_LENGTH,
  preview,
  RESERVATION_ORIGINS,
  RESERVATION_PAGE_SIZES,
  RESERVATION_STATUSES,
  ReservationSort,
  statusKey,
  statusTone,
  TableReservationRow,
  TableReservationSummary,
  validDay,
} from './table-reservation.types';
import { TableReservationsApi } from './table-reservations-api';
import { createListNavigation, sortParam } from '../../shared/util/list-navigation';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/**
 * The table reservations of a group (`/groups/:groupId/table-reservations`), read only: one row
 * per reservation as the booking services and the points of sale sent it, with the number of
 * reservations and the seats booked above the table. Company, place, state and day range
 * filters, the order and the cursor pagination live in the URL; with no day in the URL the page
 * opens on today. The days are those of the browser and reach the API as instants. The list never
 * refreshes by itself (the user asks with "Aggiorna") and nothing is kept in the browser.
 * Everything the booking services sent (names, phone, notes) is hostile text and is only ever
 * interpolated.
 */
@Component({
  selector: 'fc-table-reservations-list',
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
  templateUrl: './table-reservations-list.html',
  styleUrl: './table-reservations-list.css',
})
export class TableReservationsList {
  private readonly api = inject(TableReservationsApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly status = input<string>();
  readonly origin = input<string>();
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
  protected readonly statusValue = computed(() => {
    const value = this.status();
    return isKnownStatus(value) ? value : '';
  });
  protected readonly originValue = computed(() => {
    const value = this.origin();
    return isReservationOrigin(value) ? value : '';
  });
  /** The days shown: the ones of the URL, or today when it has none. */
  protected readonly days = computed(() => effectiveDays(this.from(), this.to()));
  /** Whether the URL names at least one valid day (otherwise the page opens on today). */
  private readonly hasDays = computed(
    () => validDay(this.from()) !== '' || validDay(this.to()) !== '',
  );
  protected readonly rangeError = computed(() => {
    const { from, to } = this.days();
    return from !== '' && to !== '' && from > to;
  });
  protected readonly sortValue = computed<ReservationSort>(() => {
    const value = this.sort();
    return isReservationSort(value) ? value : DEFAULT_SORT;
  });
  protected readonly tableSort = computed<TableSort>(() => {
    const value = this.sortValue();
    return {
      key: value.endsWith('seats') ? 'seats' : 'date',
      direction: value.startsWith('-') ? 'desc' : 'asc',
    };
  });
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (RESERVATION_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** Cursors of the pages already visited; another group starts again from the first page. */
  protected readonly listNav = createListNavigation(
    () => this.cursor(),
    () => this.groupId(),
  );

  /** The filters the list and the totals share, `null` while the range of days is not valid. */
  private readonly filters = computed<Record<string, string> | null>(() => {
    if (this.rangeError()) {
      return null;
    }
    const filters: Record<string, string> = {};
    const named = {
      companyId: this.companyValue(),
      placeId: this.placeValue(),
      status: this.statusValue(),
      origin: this.originValue(),
    };
    for (const [name, value] of Object.entries(named)) {
      if (value !== '') {
        filters[name] = value;
      }
    }
    return { ...filters, ...dayInstants(this.days()) };
  });

  protected readonly entries = httpResource<ApiPage<TableReservationRow>>(() => {
    const filters = this.filters();
    if (filters === null) {
      return undefined;
    }
    const params: Record<string, string | number> = {
      ...filters,
      sort: this.sortValue(),
      limit: this.pageSize(),
    };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.baseUrl(this.groupId()), params };
  });
  protected readonly summary = httpResource<ApiData<TableReservationSummary>>(() => {
    const filters = this.filters();
    return filters === null
      ? undefined
      : { url: `${this.api.baseUrl(this.groupId())}/summary`, params: filters };
  });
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
    RESERVATION_STATUSES.map((status) => ({
      value: status,
      label: this.i18n.t(statusKey(status)),
    })),
  );

  protected readonly originOptions = computed<SelectOption[]>(() =>
    RESERVATION_ORIGINS.map((origin) => ({
      value: origin,
      label: this.i18n.t(`TABLE_RESERVATIONS.ORIGIN.${origin}`),
    })),
  );

  protected readonly rows = computed(() =>
    this.entries.hasValue() ? this.entries.value().data : [],
  );
  protected readonly nextCursor = computed(() =>
    this.entries.hasValue() ? this.entries.value().page.next : null,
  );
  protected readonly totals = computed(() =>
    this.summary.hasValue() ? this.summary.value().data : null,
  );
  protected readonly countText = computed(() =>
    formatCount(this.i18n, this.totals()?.count ?? null),
  );
  protected readonly seatsText = computed(() =>
    formatCount(this.i18n, this.totals()?.seats ?? null),
  );
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));
  protected readonly summaryError = computed(() => apiErrorOf(this.summary.error()));
  protected readonly summaryMessage = computed(() =>
    readErrorMessage(this.i18n, this.summaryError()),
  );
  protected readonly refreshing = computed(
    () => this.entries.isLoading() || this.summary.isLoading(),
  );

  protected readonly columns = computed<TableColumn<TableReservationRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`TABLE_RESERVATIONS.COLUMN.${key}`);
    return [
      { key: 'provider', header: col('PROVIDER'), hideNarrow: true },
      { key: 'placeName', header: col('PLACE'), cell: (row) => row.placeName ?? DASH },
      { key: 'date', header: col('DATE'), sortable: true },
      {
        key: 'seats',
        header: col('SEATS'),
        sortable: true,
        align: 'end',
        cell: (row) => formatCount(this.i18n, row.seats),
      },
      { key: 'status', header: col('STATUS') },
      { key: 'tables', header: col('TABLES'), cell: (row) => tableNames(row.tables) },
      { key: 'customerName', header: col('NAME'), cell: (row) => row.customerName ?? DASH },
      {
        key: 'phone',
        header: col('PHONE'),
        hideNarrow: true,
        cell: (row) => row.phone ?? DASH,
      },
      {
        key: 'notes',
        header: col('NOTES'),
        hideNarrow: true,
        cell: (row) => preview(row.notes, NOTE_PREVIEW_LENGTH) ?? DASH,
      },
    ];
  });
  protected readonly rowKey = (row: TableReservationRow): string => row.id;

  protected detailRoute(row: TableReservationRow): string[] {
    return ['/groups', this.groupId(), 'table-reservations', row.id];
  }

  protected dateText(row: TableReservationRow): string {
    return formatDateTime(this.i18n, row.date, null).text;
  }

  protected openLabel(row: TableReservationRow): string {
    return this.i18n.t('TABLE_RESERVATIONS.OPEN_LABEL', {
      name: row.customerName ?? DASH,
      date: this.dateText(row),
      place: row.placeName ?? DASH,
    });
  }

  protected statusText(row: TableReservationRow): string {
    return statusLabel(this.i18n, row.status);
  }

  protected providerText(row: TableReservationRow): string {
    return listProviderLabel(this.i18n, row.provider);
  }

  /** Whether the point of sale confirmed a public reservation; `null` for any other. */
  protected deliveredText(row: TableReservationRow): string | null {
    return row.delivered === null
      ? null
      : this.i18n.t(
          row.delivered ? 'TABLE_RESERVATIONS.DELIVERED.YES' : 'TABLE_RESERVATIONS.DELIVERED.NO',
        );
  }

  protected tone(row: TableReservationRow) {
    return statusTone(row.status);
  }

  /** Reads the list and the totals again (the page never does it by itself). */
  protected refresh(): void {
    this.entries.reload();
    this.summary.reload();
  }

  protected onFilter(change: QueryChange): void {
    void this.listNav.change(change);
  }

  protected onCompany(value: string): void {
    this.onFilter({ companyId: value || null, placeId: null });
  }

  /**
   * Sets one end of the range of days. While the URL has no day (the page shows today) the other
   * end is written too, so that clearing one field leaves the other as it is on screen.
   */
  protected onDay(end: 'from' | 'to', value: string): void {
    const change: QueryChange = { [end]: value || null };
    if (!this.hasDays()) {
      const other = end === 'from' ? 'to' : 'from';
      change[other] = this.days()[other];
    }
    this.onFilter(change);
  }

  protected onSort(sort: TableSort): void {
    this.onFilter({ sort: sortParam(sort) });
  }

  protected onLimit(limit: number): void {
    this.onFilter({ limit: String(limit) });
  }
}
