import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { loadAll } from '../places/lookup-loader';
import { apiErrorOf } from '../profile/sessions';
import { loadOperators } from '../stats/operators/operators-users';
import { saveFile } from '../diagnostics/diagnostics-api';
import { DASH, formatAmount, formatDateTime } from '../table-states/table-state-format';
import { statusKey, statusTone } from '../table-states/table-state.types';
import { RoomsLogApi } from './rooms-log-api';
import {
  detailLines,
  locationText,
  operationLabel,
  roomsLogErrorMessage,
} from './rooms-log-format';
import {
  defaultPeriod,
  fromLocalInput,
  parseInstant,
  periodProblem,
  toLocalInput,
} from './rooms-log-period';
import {
  asTableStatus,
  DEFAULT_LIMIT,
  isRoomsLogFilterOperation,
  operationTone,
  PlaceRoomsLookup,
  ROOMS_LOG_FILTER_OPERATIONS,
  ROOMS_LOG_PAGE_SIZES,
  RoomsLogRow,
} from './rooms-log.types';

const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Ids of a room and of a table as the points of sale write them (a table may have a subtable suffix). */
const ROOM_ID = /^[a-z0-9]{1,40}$/;
const TABLE_ID = /^[a-z0-9]{1,40}(-[0-9]{1,3})?$/;

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/**
 * The rooms log of a group (`/groups/:groupId/rooms-log`), read only: what the operators did at
 * the tables (deleted a table or a product, changed a price or a quantity, moved products…), as
 * the points of sale wrote it. The period (at most 31 days, today by default), company, place,
 * room, table, operator and event filters and the cursor pagination live in the URL. Nothing is
 * kept in the browser and the list never refreshes by itself ("Aggiorna"). The same filters
 * drive the CSV export.
 */
@Component({
  selector: 'fc-rooms-log-list',
  imports: [
    Button,
    CellTemplate,
    CursorPaginator,
    DataTable,
    ErrorState,
    PageHeader,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './rooms-log-list.html',
  styleUrl: './rooms-log-list.css',
})
export class RoomsLogList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly api = inject(RoomsLogApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly roomId = input<string>();
  readonly tableId = input<string>();
  readonly operatorId = input<string>();
  readonly operation = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  /** Today, from 00:00 to 00:00 of tomorrow in the time zone of the browser, when the URL names no period. */
  private readonly defaults = defaultPeriod(new Date());

  protected readonly fromValue = computed(() => parseInstant(this.from()) ?? this.defaults.from);
  protected readonly toValue = computed(() => parseInstant(this.to()) ?? this.defaults.to);
  protected readonly fromText = computed(() => toLocalInput(this.fromValue()));
  protected readonly toText = computed(() => toLocalInput(this.toValue()));
  protected readonly problem = computed(() => periodProblem(this.fromValue(), this.toValue()));
  /** The message of a period that cannot be searched, `null` when it is fine. */
  protected readonly periodMessage = computed(() => {
    const problem = this.problem();
    return problem === null ? null : this.i18n.t(`ROOMS_LOG.PERIOD.${problem}`);
  });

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
  /** A table only makes sense inside a place: the tables are the ones of the chosen place (and room). */
  protected readonly tableValue = computed(() =>
    this.placeValue() !== '' && TABLE_ID.test(this.tableId() ?? '')
      ? (this.tableId() as string)
      : '',
  );
  protected readonly operatorValue = computed(() =>
    OBJECT_ID.test(this.operatorId() ?? '') ? (this.operatorId() as string) : '',
  );
  protected readonly operationValue = computed(() => {
    const value = this.operation();
    return isRoomsLogFilterOperation(value) ? value : '';
  });
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (ROOMS_LOG_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** Cursors of the pages already visited; another group starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: this.groupId,
    computation: () => [],
  });

  /** The filters the list and the export share (the period and only the valid ones of the URL). */
  private readonly filters = computed(() => {
    const filters: Record<string, string> = { from: this.fromValue(), to: this.toValue() };
    const named = {
      companyId: this.companyValue(),
      placeId: this.placeValue(),
      roomId: this.roomValue(),
      tableId: this.tableValue(),
      operatorId: this.operatorValue(),
      operation: this.operationValue(),
    };
    for (const [name, value] of Object.entries(named)) {
      if (value !== '') {
        filters[name] = value;
      }
    }
    return filters;
  });

  /** The log: it is not read while the period cannot be searched. */
  protected readonly entries = httpResource<ApiPage<RoomsLogRow>>(() => {
    if (this.problem() !== null) {
      return undefined;
    }
    const params: Record<string, string | number> = {
      ...this.filters(),
      limit: this.pageSize(),
    };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.baseUrl(this.groupId()), params };
  });
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(
    () => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`,
  );
  /** The place chosen as a filter: its rooms and tables are read from it. */
  private readonly place = httpResource<ApiData<PlaceRoomsLookup>>(() =>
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
  /**
   * The operators to filter by, the users hidden from the statistics included: this page is
   * management control, not a statistic (a failure only leaves the filter empty).
   */
  private readonly operatorsRead = resource({
    params: () => (this.showOperatorFilter() ? this.groupId() : undefined),
    loader: ({ params }) => loadOperators(this.http, params, true),
  });

  protected readonly showCompanyFilter = computed(() => this.session.can('companies:read'));
  protected readonly showOperatorFilter = computed(() => this.session.can('users:read'));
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
  protected readonly operatorOptions = computed<SelectOption[]>(() =>
    (this.operatorsRead.hasValue() ? this.operatorsRead.value() : []).map((operator) => ({
      value: operator.id,
      label: operator.label,
    })),
  );
  private readonly rooms = computed(() =>
    this.place.hasValue() ? (this.place.value().data.rooms?.items ?? []) : [],
  );
  protected readonly roomOptions = computed<SelectOption[]>(() =>
    this.rooms().flatMap((room) =>
      typeof room.id === 'string' && typeof room.name === 'string'
        ? [{ value: room.id, label: room.name }]
        : [],
    ),
  );
  /** The tables of the chosen room, or of every room of the place (then named with their room). */
  protected readonly tableOptions = computed<SelectOption[]>(() => {
    const chosen = this.roomValue();
    return this.rooms().flatMap((room) => {
      if (chosen !== '' && room.id !== chosen) {
        return [];
      }
      const tables = Array.isArray(room.tables)
        ? (room.tables as { id?: unknown; name?: unknown }[])
        : [];
      return tables.flatMap((table) =>
        typeof table.id === 'string' && typeof table.name === 'string'
          ? [
              {
                value: table.id,
                label:
                  chosen === '' && typeof room.name === 'string'
                    ? `${room.name} / ${table.name}`
                    : table.name,
              },
            ]
          : [],
      );
    });
  });
  protected readonly operationOptions = computed<SelectOption[]>(() =>
    ROOMS_LOG_FILTER_OPERATIONS.map((operation) => ({
      value: operation,
      label: this.i18n.t(`ROOMS_LOG.OPERATION.${operation}`),
    })),
  );

  protected readonly rows = computed(() =>
    this.entries.hasValue() ? this.entries.value().data : [],
  );
  protected readonly nextCursor = computed(() =>
    this.entries.hasValue() ? this.entries.value().page.next : null,
  );
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() =>
    roomsLogErrorMessage(this.i18n, this.loadError()),
  );

  protected readonly columns = computed<TableColumn<RoomsLogRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`ROOMS_LOG.COLUMN.${key}`);
    const currency = this.currency();
    return [
      {
        key: 'date',
        header: col('DATE'),
        cell: (row) => formatDateTime(this.i18n, row.date, null).text,
      },
      { key: 'placeName', header: col('PLACE'), cell: (row) => row.placeName ?? DASH },
      { key: 'operator', header: col('OPERATOR'), cell: (row) => row.operator?.name ?? DASH },
      { key: 'operation', header: col('OPERATION') },
      { key: 'location', header: col('LOCATION'), cell: (row) => locationText(row) },
      { key: 'status', header: col('STATUS'), hideNarrow: true },
      {
        key: 'details',
        header: col('DETAILS'),
      },
      {
        key: 'total',
        header: col('TOTAL'),
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.total, currency),
      },
      {
        key: 'customerName',
        header: col('CUSTOMER'),
        hideNarrow: true,
        cell: (row) => row.customerName ?? DASH,
      },
      {
        key: 'message',
        header: col('MESSAGE'),
        hideNarrow: true,
        cell: (row) => row.message ?? DASH,
      },
    ];
  });
  /** Shown for a cell without a value. */
  protected readonly dash = DASH;
  protected readonly rowKey = (row: RoomsLogRow): string => row.id;

  /** `true` while the CSV is being downloaded. */
  protected readonly downloading = signal(false);
  /** Message of the last failed download, `null` when none; another group clears it. */
  protected readonly downloadError = linkedSignal<string, string | null>({
    source: this.groupId,
    computation: () => null,
  });
  protected readonly downloadStatus = computed(
    () => this.downloadError() ?? (this.downloading() ? this.i18n.t('ROOMS_LOG.DOWNLOADING') : ''),
  );

  protected operationLabel(row: RoomsLogRow): string {
    return operationLabel(this.i18n, row.operation);
  }

  protected tone(row: RoomsLogRow) {
    return operationTone(row.operation);
  }

  /** The state of the table of a row, `null` when the row has no table. */
  protected statusText(row: RoomsLogRow): string | null {
    return row.table === null ? null : this.i18n.t(statusKey(asTableStatus(row.table.status)));
  }

  protected statusTone(row: RoomsLogRow) {
    return statusTone(asTableStatus(row.table?.status));
  }

  protected details(row: RoomsLogRow): string[] {
    return detailLines(this.i18n, row, this.currency());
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
    this.onFilter({ companyId: value || null, placeId: null, roomId: null, tableId: null });
  }

  protected onPlace(value: string): void {
    this.onFilter({ placeId: value || null, roomId: null, tableId: null });
  }

  protected onRoom(value: string): void {
    this.onFilter({ roomId: value || null, tableId: null });
  }

  /**
   * A change of the start or of the end of the period. A text that is not a complete date and
   * time (the user is still typing) changes nothing.
   */
  protected onPeriod(name: 'from' | 'to', text: string): void {
    const instant = fromLocalInput(text);
    if (instant !== null) {
      this.onFilter({ [name]: instant });
    }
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

  /** Downloads the CSV with the filters of the list (never the page or the cursor). */
  protected async download(): Promise<void> {
    this.downloading.set(true);
    this.downloadError.set(null);
    try {
      saveFile(
        await this.api.export(this.groupId(), this.filters()),
        `rooms-log_${new Date().toISOString().slice(0, 10)}.csv`,
      );
    } catch (error) {
      this.downloadError.set(
        roomsLogErrorMessage(this.i18n, error instanceof ApiError ? error : null),
      );
    } finally {
      this.downloading.set(false);
    }
  }

  private navigate(change: QueryChange): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
    });
  }
}
