import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { createBulkSelection } from '../../shared/bulk/bulk-selection';
import { BulkActionConfig } from '../../shared/bulk/bulk.types';
import { BulkAction } from '../../shared/ui/bulk-action/bulk-action';
import { BulkBar } from '../../shared/ui/bulk-bar/bulk-bar';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { dayOf } from '../documents/documents-query';
import { formatDay, textOrDash } from '../documents/documents-format';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { isSortTooMany } from '../../shared/util/sort-too-many';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { MovementFilterChange, MovementsFilters } from './movements-filters';
import { WarehouseApi } from './warehouse-api';
import { formatDateTime } from './warehouse-format';
import { movementPeriod, movementRequest, validMovementFilters } from './warehouse-query';
import { MovementRow, originKey, ruleLabel, SetupRule, typeKey, typeTone, warehouseRoute } from './warehouse.types';
import { createListNavigation, sortParam, tableSortOf, validSort } from '../../shared/util/list-navigation';

/** Page sizes offered by the table. */
export const MOVEMENTS_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;
/** The orders the backend offers for the movements. */
const MOVEMENT_SORT_KEYS = ['date', 'documentDate', 'documentNumber', 'lineCount'] as const;


/**
 * The list of the warehouse movements of a group (`/groups/:groupId/warehouse/movements`), read only: the movements of
 * every origin, newest first, with the filters in the URL (the period, which is the last 14 days when the user chose
 * none, the type, the rule, the company, the point of sale, the storage, the supplier, the product and the origin) and
 * the cursor pagination. The movements of one inventory (`inventoryId`, opened from its detail) are listed with no default
 * period, under a line that names the inventory and takes the filter away. The rules, the companies, the points of sale and their storages come from the setup of the warehouse (the ones the server shows the user). Who may write
 * finds the button of the new movement.
 */
@Component({
  selector: 'fc-movements-list',
  imports: [BulkAction, BulkBar, Button, Can, CellTemplate, CursorPaginator, DataTable, ErrorState, MovementsFilters, PageHeader, RouterLink, StatusBadge, TPipe],
  templateUrl: './movements-list.html',
  styleUrl: './movements-list.css',
})
export class MovementsList {
  private readonly api = inject(WarehouseApi);
  private readonly inventories = inject(InventoryApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router); the filters are the ones of `MOVEMENT_FILTER_NAMES`. */
  readonly groupId = input.required<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly type = input<string>();
  readonly ruleId = input<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly supplierId = input<string>();
  readonly productId = input<string>();
  readonly origin = input<string>();
  /** The inventory whose movements are listed (from the detail of a confirmed inventory). */
  readonly inventoryId = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (MOVEMENTS_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });

  /** The valid filters of the URL. */
  protected readonly filters = computed(() =>
    validMovementFilters({
      from: this.from(),
      to: this.to(),
      type: this.type(),
      ruleId: this.ruleId(),
      companyId: this.companyId(),
      placeId: this.placeId(),
      storageId: this.storageId(),
      supplierId: this.supplierId(),
      productId: this.productId(),
      origin: this.origin(),
      inventoryId: this.inventoryId(),
    }),
  );
  protected readonly period = computed(() => movementPeriod(this.filters(), this.today));
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });
  private readonly request = computed(() => movementRequest(this.filters(), this.period()));

  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly listNav = createListNavigation(
    () => this.cursor(),
    () => JSON.stringify([this.groupId(), this.request()]),
  );

  /** The order of the list: the date (newest first) unless the URL asks for another one the backend has. */
  protected readonly sortValue = computed(() => validSort(this.sort(), MOVEMENT_SORT_KEYS, '-date'));
  protected readonly tableSort = computed<TableSort>(() => tableSortOf(this.sortValue()));
  /** Another order than the date is computed on the whole period: with no end of the period it can be too slow. */
  protected readonly periodHint = computed(() => this.tableSort().key !== 'date' && (this.period().from === '' || this.period().to === ''));

  protected readonly entries = httpResource<ApiPage<MovementRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize(), sort: this.sortValue() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.movementsUrl(this.groupId()), params };
  });
  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (isSortTooMany(error)) {
      return this.i18n.t('ERRORS.SORT_TOO_MANY');
    }
    if (error?.code === 'SERVICE_UNAVAILABLE') {
      return this.i18n.t('WAREHOUSE.MOVEMENTS.TOO_SLOW');
    }
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // ---- What the filters and the rows are named ------------------------------------------------

  /** The rules, the points of sale and their storages: one read, with only `warehouse:read` (a failed read leaves the names out). */
  private readonly setupRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => this.api.setup(params),
  });
  private readonly setup = computed(() => (this.setupRead.hasValue() ? this.setupRead.value() : null));
  private readonly supplierNames = selectionNames(
    () => [...new Set([...this.rows().flatMap((row) => (row.supplierId === null ? [] : [row.supplierId])), ...(this.filters()['supplierId'] === undefined ? [] : [this.filters()['supplierId']])])],
    (ids) => this.reference.lookupNames(this.groupId(), 'suppliers', ids),
  );
  private readonly productNames = selectionNames(
    () => (this.filters()['productId'] === undefined ? [] : [this.filters()['productId']]),
    (ids) => this.reference.lookupNames(this.groupId(), 'products', ids),
  );

  /** The inventory of the filter, read for its name; a failed read leaves the filter without the name. */
  private readonly inventoryRead = resource({
    params: () => {
      const id = this.filters()['inventoryId'];
      return id === undefined ? undefined : { group: this.groupId(), id };
    },
    loader: ({ params }) => this.inventories.detail(params.group, params.id),
  });
  protected readonly inventoryFilter = computed(() => {
    if (this.filters()['inventoryId'] === undefined) {
      return null;
    }
    const name = this.inventoryRead.hasValue() ? this.inventoryRead.value().session.name : null;
    return name === null ? this.i18n.t('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY_UNNAMED') : this.i18n.t('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY', { name });
  });

  protected readonly rules = computed<readonly SetupRule[] | null>(() => this.setup()?.rules ?? null);
  /** The companies of the points of sale of the user. */
  protected readonly companyOptions = computed<SelectOption[] | null>(() => {
    const setup = this.setup();
    if (setup === null) {
      return null;
    }
    const companies = new Map(setup.places.map((place) => [place.companyId, textOrDash(place.companyName)] as const));
    return [...companies].map(([value, label]) => ({ value, label }));
  });
  private readonly places = computed(() => this.setup()?.places ?? []);
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.filters()['companyId'];
    return this.places()
      .filter((place) => company === undefined || place.companyId === company)
      .map((place) => ({ value: place.id, label: place.name }));
  });
  protected readonly storageOptions = computed<SelectOption[]>(() => {
    const place = this.filters()['placeId'];
    return (this.places().find((item) => item.id === place)?.storages ?? []).map((storage) => ({ value: storage.id, label: storage.name }));
  });
  /** Searches the suppliers and the products: a lookup that needs the permission to read the products. */
  protected readonly supplierSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read')
      ? async (text) => (await this.reference.lookup(this.groupId(), 'suppliers', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }))
      : null,
  );
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read')
      ? async (text) => (await this.reference.lookup(this.groupId(), 'products', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }))
      : null,
  );
  protected readonly supplierName = computed(() => this.nameOf(this.supplierNames(), this.filters()['supplierId']));
  protected readonly productName = computed(() => this.nameOf(this.productNames(), this.filters()['productId']));

  // Bulk cancellation: the manual movements not yet canceled (and not reversals), for who may write.
  protected readonly canWrite = computed(() => this.session.can('warehouse:write'));
  protected readonly selection = createBulkSelection(
    this.rows,
    (row) => row.id,
    (row) => this.canWrite() && row.origin.kind === 'manual' && !row.canceled && row.reversalOf === null,
  );
  protected readonly bulkCancel = computed<BulkActionConfig>(() => ({
    url: `${this.api.movementsUrl(this.groupId())}/cancellation`,
    limit: 20,
    text: 'WAREHOUSE.BULK.CANCEL',
    okOutcome: 'canceled',
    note: true,
  }));

  protected readonly columns = computed<TableColumn<MovementRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.COLUMN.${key}`);
    return [
      ...(this.canWrite() ? [{ key: 'select', header: col('SELECT'), narrow: true }] : []),
      { key: 'date', header: col('DATE'), sortable: true },
      { key: 'rule', header: col('RULE') },
      { key: 'type', header: col('TYPE') },
      { key: 'place', header: col('PLACE'), hideNarrow: true, cell: (row) => textOrDash(this.placeName(row)) },
      { key: 'storage', header: col('STORAGE'), hideNarrow: true, cell: (row) => textOrDash(this.storageName(row)) },
      { key: 'documentNumber', header: col('DOCUMENT'), sortable: true, hideNarrow: true, cell: (row) => textOrDash([row.documentType, row.documentNumber].filter((part) => part !== null).join(' ')) },
      { key: 'documentDate', header: col('DOCUMENT_DATE'), sortable: true, hideNarrow: true, cell: (row) => formatDay(this.i18n, row.documentDate) },
      { key: 'supplier', header: col('SUPPLIER'), hideNarrow: true, cell: (row) => textOrDash(row.supplierId === null ? null : this.supplierNames()[row.supplierId]) },
      { key: 'origin', header: col('ORIGIN') },
      { key: 'status', header: col('STATUS') },
      { key: 'lineCount', header: col('LINES'), sortable: true, align: 'end', cell: (row) => String(row.lineCount) },
    ];
  });
  protected readonly rowKey = (row: MovementRow): string => row.id;
  protected readonly newLink = computed(() => warehouseRoute(this.groupId(), 'movements', 'new'));

  protected detailRoute(row: MovementRow): string[] {
    return warehouseRoute(this.groupId(), 'movements', row.id);
  }

  protected dateText(row: MovementRow): string {
    return formatDateTime(this.i18n, row.date);
  }

  protected ruleText(row: MovementRow): string {
    return textOrDash(ruleLabel(this.i18n, row));
  }

  protected openLabel(row: MovementRow): string {
    return this.i18n.t('WAREHOUSE.MOVEMENTS.OPEN_LABEL', { rule: this.ruleText(row), date: this.dateText(row) });
  }

  protected typeText(row: MovementRow): string {
    return this.i18n.t(typeKey(row.type));
  }

  protected typeTone(row: MovementRow) {
    return typeTone(row.type);
  }

  protected originText(row: MovementRow): string {
    return this.i18n.t(originKey(row.origin.kind));
  }

  protected refresh(): void {
    this.entries.reload();
  }

  protected selectLabel(row: MovementRow): string {
    return this.i18n.t('WAREHOUSE.MOVEMENTS.SELECT_ROW', { rule: this.ruleText(row), date: this.dateText(row) });
  }

  protected toggleRow(row: MovementRow, event: Event): void {
    this.selection.toggle(row, (event.target as HTMLInputElement).checked);
  }

  /** Asks to cancel the selected movements (the whole operation of each, with its siblings). */
  protected cancelSelected(bulk: BulkAction): void {
    bulk.start(this.selection.selectedRows().map((row) => ({ id: row.id, label: `${this.dateText(row)} · ${this.ruleText(row)}` })));
  }

  protected onFilter(change: MovementFilterChange): void {
    void this.listNav.navigate({ ...change, cursor: null });
  }

  /** Takes the filter of the inventory away (the period goes back to the default). */
  protected removeInventory(): void {
    void this.listNav.navigate({ inventoryId: null, cursor: null });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sortParam(sort) });
  }

  protected onLimit(limit: number): void {
    void this.listNav.navigate({ limit: String(limit), cursor: null });
  }

  private placeName(row: MovementRow): string | null {
    return this.places().find((place) => place.id === row.placeId)?.name ?? null;
  }

  private storageName(row: MovementRow): string | null {
    return (this.places().find((place) => place.id === row.placeId)?.storages ?? []).find((storage) => storage.id === row.storageId)?.name ?? null;
  }

  private nameOf(names: Readonly<Record<string, string>>, id: string | undefined): string | null {
    return id === undefined ? null : (names[id] ?? null);
  }
}
