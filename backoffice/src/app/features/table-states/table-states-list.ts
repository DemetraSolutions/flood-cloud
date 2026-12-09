import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ServerClock } from '../../core/session/server-clock';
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
import { loadAll } from '../places/lookup-loader';
import { apiErrorOf } from '../profile/sessions';
import {
  DASH,
  elapsedLabel,
  formatAmount,
  formatCount,
  formatDateTime,
  readErrorMessage,
} from './table-state-format';
import {
  DEFAULT_LIMIT,
  DEFAULT_SORT,
  isTableStateSort,
  isTableStatus,
  PlaceLookup,
  staleDays,
  statusKey,
  statusTone,
  TABLE_STATE_PAGE_SIZES,
  TABLE_STATUSES,
  TableStateRow,
  TableStateSort,
  TableStateSummary,
} from './table-state.types';
import { TableStatesApi } from './table-states-api';
import { TableStatesClear } from './table-states-clear';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const ROOM_ID = /^[a-z0-9]{1,40}$/;

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/**
 * The open checks of the tables of a group (`/groups/:groupId/table-states`), read only: one row
 * per table as the points of sale last sent it, with the totals of covers and amount above the
 * table. Company, place, room and state filters, the order and the cursor pagination live in the
 * URL. The list never refreshes by itself (the user asks with "Aggiorna"), and nothing is kept
 * in the browser: the checks are read again on every visit. A check that has not been saved by
 * its point of sale for more than {@link STALE_AFTER_DAYS} days is flagged as stuck. Whoever may
 * clear the checks of a place finds the clean-up in the header.
 */
@Component({
  selector: 'fc-table-states-list',
  imports: [
    Button,
    Can,
    CellTemplate,
    CursorPaginator,
    DataTable,
    ErrorState,
    PageHeader,
    RouterLink,
    Select,
    StatusBadge,
    TableStatesClear,
    TPipe,
  ],
  templateUrl: './table-states-list.html',
  styleUrl: './table-states-list.css',
})
export class TableStatesList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TableStatesApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly roomId = input<string>();
  readonly status = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly companyValue = computed(() =>
    OBJECT_ID.test(this.companyId() ?? '') ? (this.companyId() as string) : '',
  );
  protected readonly placeValue = computed(() =>
    OBJECT_ID.test(this.placeId() ?? '') ? (this.placeId() as string) : '',
  );
  /** A room only makes sense inside a place: the rooms are the ones of the chosen place. */
  protected readonly roomValue = computed(() =>
    this.placeValue() !== '' && ROOM_ID.test(this.roomId() ?? '') ? (this.roomId() as string) : '',
  );
  protected readonly statusValue = computed(() => {
    const value = this.status();
    return isTableStatus(value) ? value : '';
  });
  protected readonly sortValue = computed<TableStateSort>(() => {
    const value = this.sort();
    return isTableStateSort(value) ? value : DEFAULT_SORT;
  });
  protected readonly tableSort = computed<TableSort>(() => {
    const value = this.sortValue();
    return {
      key: value.endsWith('total') ? 'total' : 'tableName',
      direction: value.startsWith('-') ? 'desc' : 'asc',
    };
  });
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (TABLE_STATE_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** Cursors of the pages already visited; another group starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: this.groupId,
    computation: () => [],
  });

  /** The filters the list and the totals share (only the valid ones of the URL). */
  private readonly filters = computed(() => {
    const filters: Record<string, string> = {};
    const named = {
      companyId: this.companyValue(),
      placeId: this.placeValue(),
      roomId: this.roomValue(),
      status: this.statusValue(),
    };
    for (const [name, value] of Object.entries(named)) {
      if (value !== '') {
        filters[name] = value;
      }
    }
    return filters;
  });

  protected readonly entries = httpResource<ApiPage<TableStateRow>>(() => {
    const params: Record<string, string | number> = {
      ...this.filters(),
      sort: this.sortValue(),
      limit: this.pageSize(),
    };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.baseUrl(this.groupId()), params };
  });
  protected readonly summary = httpResource<ApiData<TableStateSummary>>(() => ({
    url: `${this.api.baseUrl(this.groupId())}/summary`,
    params: this.filters(),
  }));
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(
    () => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`,
  );
  /** The place chosen as a filter: its rooms are read from it. */
  private readonly place = httpResource<ApiData<PlaceLookup>>(() =>
    this.placeValue() === ''
      ? undefined
      : `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(this.placeValue())}`,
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
  /** The places the clean-up offers: every one the user sees. */
  protected readonly clearOptions = computed<SelectOption[]>(() =>
    (this.placesRead.hasValue() ? this.placesRead.value() : []).map((place) => ({
      value: place.id,
      label: place.name,
    })),
  );
  protected readonly roomOptions = computed<SelectOption[]>(() => {
    const items = this.place.hasValue() ? (this.place.value().data.rooms?.items ?? []) : [];
    return items.flatMap((room) =>
      typeof room.id === 'string' && typeof room.name === 'string'
        ? [{ value: room.id, label: room.name }]
        : [],
    );
  });
  protected readonly statusOptions = computed<SelectOption[]>(() =>
    TABLE_STATUSES.map((status) => ({ value: status, label: this.i18n.t(statusKey(status)) })),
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
  protected readonly coversText = computed(() =>
    formatCount(this.i18n, this.totals()?.covers ?? null),
  );
  protected readonly totalText = computed(() =>
    formatAmount(this.i18n, this.totals()?.total ?? null, this.currency()),
  );
  /** The time the page was read, the one the durations are counted to. */
  protected readonly now = linkedSignal<TableStateRow[] | null, number>({
    source: () => (this.entries.hasValue() ? this.entries.value().data : null),
    computation: () => this.clock.nowSeconds() * 1000,
  });
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));
  protected readonly summaryError = computed(() => apiErrorOf(this.summary.error()));
  protected readonly summaryMessage = computed(() =>
    readErrorMessage(this.i18n, this.summaryError()),
  );
  protected readonly refreshing = computed(
    () => this.entries.isLoading() || this.summary.isLoading(),
  );

  protected readonly columns = computed<TableColumn<TableStateRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`TABLE_STATES.COLUMN.${key}`);
    const now = this.now();
    return [
      { key: 'placeName', header: col('PLACE'), cell: (row) => row.placeName ?? DASH },
      {
        key: 'roomName',
        header: col('ROOM'),
        hideNarrow: true,
        cell: (row) => row.roomName ?? DASH,
      },
      { key: 'tableName', header: col('TABLE'), sortable: true },
      {
        key: 'covers',
        header: col('COVERS'),
        align: 'end',
        cell: (row) =>
          row.configuredSeats === null
            ? formatCount(this.i18n, row.covers)
            : this.i18n.t('TABLE_STATES.COVERS_OF', {
                covers: formatCount(this.i18n, row.covers),
                seats: formatCount(this.i18n, row.configuredSeats),
              }),
      },
      { key: 'status', header: col('STATUS') },
      {
        key: 'total',
        header: col('TOTAL'),
        sortable: true,
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.total, this.currency()),
      },
      {
        key: 'openedAt',
        header: col('OPENED'),
        hideNarrow: true,
        cell: (row) => elapsedLabel(this.i18n, row.openedAt, now),
      },
      { key: 'updatedAt', header: col('UPDATED') },
    ];
  });
  protected readonly rowKey = (row: TableStateRow): string => row.id;

  protected detailRoute(row: TableStateRow): string[] {
    return ['/groups', this.groupId(), 'table-states', row.id];
  }

  protected tableLabel(row: TableStateRow): string {
    return row.tableName ?? this.i18n.t('TABLE_STATES.NO_NAME');
  }

  protected openLabel(row: TableStateRow): string {
    return this.i18n.t('TABLE_STATES.OPEN_LABEL', {
      table: this.tableLabel(row),
      room: row.roomName ?? DASH,
      place: row.placeName ?? DASH,
    });
  }

  protected statusLabel(row: TableStateRow): string {
    return this.i18n.t(statusKey(row.status));
  }

  protected tone(row: TableStateRow) {
    return statusTone(row.status);
  }

  /** `null` for a fresh check, `-1` when its last save is unknown, the days otherwise. */
  protected stale(row: TableStateRow): number | null {
    return staleDays(row.updatedAt, this.now());
  }

  protected updatedText(row: TableStateRow): string {
    return formatDateTime(this.i18n, row.updatedAt, null).text;
  }

  /** Reads the list and the totals again (the page never does it by itself). */
  protected refresh(): void {
    this.entries.reload();
    this.summary.reload();
  }

  protected onFilter(change: QueryChange): void {
    this.cursorStack.set([]);
    void this.navigate({ ...change, cursor: null });
  }

  protected onCompany(value: string): void {
    this.onFilter({ companyId: value || null, placeId: null, roomId: null });
  }

  protected onPlace(value: string): void {
    this.onFilter({ placeId: value || null, roomId: null });
  }

  protected onSort(sort: TableSort): void {
    const name = sort.key === 'total' ? 'total' : 'name';
    this.onFilter({ sort: sort.direction === 'desc' ? `-${name}` : name });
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
