import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { OBJECT_ID } from '../documents/documents.types';
import { DASH, formatQuantity, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { InventorySession, inventoryRoute, INVENTORY_STATES, isInventoryState, stateKey, stateTone } from './inventory.types';
import { formatDateTime } from './warehouse-format';
import { WarehouseApi } from './warehouse-api';
import { SetupPlace } from './warehouse.types';

/** Page sizes offered by the table. */
export const INVENTORY_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;

/**
 * The list of the inventory sessions of a group (`/groups/:groupId/warehouse/inventories`): the newest first, with the
 * state, the storage, the progress of the count and the filters (state, point of sale, storage) in the URL, and the cursor
 * pagination. Who may write finds the button that opens a session. The points of sale and the storages are the ones of the
 * setup of the warehouse; if it cannot be read the names are replaced by a dash.
 */
@Component({
  selector: 'fc-inventory-list',
  imports: [Button, Can, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, RouterLink, Select, StatusBadge, TPipe],
  templateUrl: './inventory-list.html',
  styleUrl: './inventory-list.css',
})
export class InventoryList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(InventoryApi);
  private readonly warehouse = inject(WarehouseApi);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly state = input<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (INVENTORY_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** The valid filters of the URL. */
  protected readonly filters = computed<Record<string, string>>(() => {
    const state = this.state();
    const place = this.placeId();
    const storage = this.storageId();
    const placeValid = place !== undefined && OBJECT_ID.test(place);
    // A storage is the pair (point of sale, storage): the server answers `422` to a storage alone, so it is never sent alone.
    return {
      ...(state !== undefined && isInventoryState(state) ? { state } : {}),
      ...(placeValid ? { placeId: place } : {}),
      ...(placeValid && storage !== undefined && OBJECT_ID.test(storage) ? { storageId: storage } : {}),
    };
  });

  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: () => JSON.stringify([this.groupId(), this.filters()]),
    computation: () => [],
  });

  protected readonly entries = resource({
    params: () => ({ group: this.groupId(), filters: this.filters(), limit: this.pageSize(), cursor: this.cursor() ?? null }),
    loader: ({ params }) => this.api.list(params.group, { ...params.filters, limit: params.limit, ...(params.cursor === null ? {} : { cursor: params.cursor }) }),
  });
  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });
  private readonly places = computed<readonly SetupPlace[]>(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly stateOptions = computed<SelectOption[]>(() => INVENTORY_STATES.map((state) => ({ value: state, label: this.i18n.t(stateKey(state)) })));
  protected readonly placeOptions = computed<SelectOption[]>(() => this.places().map((place) => ({ value: place.id, label: place.name })));
  protected readonly storageOptions = computed<SelectOption[]>(() => {
    const place = this.filters()['placeId'];
    return (this.places().find((item) => item.id === place)?.storages ?? []).map((storage) => ({ value: storage.id, label: storage.name }));
  });

  protected readonly columns = computed<TableColumn<InventorySession>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.INVENTORY.COLUMN.${key}`);
    return [
      { key: 'name', header: col('NAME') },
      { key: 'state', header: col('STATE') },
      { key: 'place', header: col('PLACE'), hideNarrow: true, cell: (row) => textOrDash(this.placeOf(row)?.name) },
      { key: 'storage', header: col('STORAGE'), hideNarrow: true, cell: (row) => textOrDash(this.placeOf(row)?.storages.find((storage) => storage.id === row.storageId)?.name) },
      { key: 'progress', header: col('PROGRESS'), align: 'end', cell: (row) => this.progressText(row) },
      { key: 'created', header: col('CREATED'), hideNarrow: true, cell: (row) => formatDateTime(this.i18n, row.createdAt) },
    ];
  });
  protected readonly rowKey = (row: InventorySession): string => row.id;
  protected readonly newLink = computed(() => inventoryRoute(this.groupId(), 'new'));

  protected detailRoute(row: InventorySession): string[] {
    return inventoryRoute(this.groupId(), row.id);
  }

  protected stateText(row: InventorySession): string {
    return this.i18n.t(stateKey(row.state));
  }

  protected tone(row: InventorySession) {
    return stateTone(row.state);
  }

  protected openLabel(row: InventorySession): string {
    return this.i18n.t('WAREHOUSE.INVENTORY.OPEN_LABEL', { name: row.name });
  }

  protected refresh(): void {
    this.entries.reload();
  }

  protected onFilter(name: 'state' | 'placeId' | 'storageId', value: string): void {
    void this.navigate({ [name]: value === '' ? null : value, ...(name === 'placeId' ? { storageId: null } : {}), cursor: null });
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

  private placeOf(row: InventorySession): SetupPlace | undefined {
    return this.places().find((place) => place.id === row.placeId);
  }

  private progressText(row: InventorySession): string {
    // In the list the count is not live: a number the server did not give is a dash, not a zero.
    const { counted, perimeter } = row.progress;
    const show = (value: number | null): string => (value === null ? DASH : formatQuantity(this.i18n, value));
    return `${show(counted)} / ${show(perimeter)}`;
  }

  private navigate(change: Record<string, string | null>): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
