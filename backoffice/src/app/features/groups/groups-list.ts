import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { ActionsMenu } from '../../shared/ui/actions-menu/actions-menu';
import { createBulkSelection } from '../../shared/bulk/bulk-selection';
import { BulkActionConfig } from '../../shared/bulk/bulk.types';
import { BulkAction } from '../../shared/ui/bulk-action/bulk-action';
import { BulkBar } from '../../shared/ui/bulk-bar/bulk-bar';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate, RowActionsTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { Select } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { abbreviateId } from '../activity-log/activity-log.types';
import { DealerRecord } from '../dealers/dealer.types';
import { apiErrorOf } from '../profile/sessions';
import { GroupActions } from './group-actions';
import { GroupCount } from './group-count';
import { GroupListItem } from './group.types';
import { createListNavigation, sortParam, tableSortOf } from '../../shared/util/list-navigation';
import { planText } from '../places/plan-text';

const PAGE_SIZES = [10, 25, 50, 100];
const SORT_KEYS = ['name', 'createdAt', 'plan', 'expirationDate'] as const;
const DEFAULT_LIMIT = 25;
const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Most dealers read to name the dealer of each group (the API limit of a page). */
const DEALERS_LIMIT = 200;


/**
 * Groups of the platform (`/groups/list`, PSA and dealers): search, filters (demo; for the PSA
 * also status, trash and dealer), sorting and cursor pagination live in the URL. Opening a row
 * makes it the working group and shows its record; the PSA can also suspend or trash a group
 * from the row menu.
 */
@Component({
  selector: 'fc-groups-list',
  imports: [
    ActionsMenu,
    BulkAction,
    BulkBar,
    Button,
    Can,
    CellTemplate,
    Checkbox,
    CursorPaginator,
    DataTable,
    ErrorState,
    GroupActions,
    GroupCount,
    RouterLink,
    RowActionsTemplate,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './groups-list.html',
  styleUrl: './groups-list.css',
})
export class GroupsList {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Query parameters (bound by the router). */
  readonly q = input<string>();
  readonly demo = input<string>();
  readonly status = input<string>();
  readonly trashed = input<string>();
  readonly dealerId = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  /** Status, trash and dealer filters (and the dealer column) are for the platform administrator. */
  protected readonly isPlatform = computed(() => this.session.me()?.role === 'PSA');
  protected readonly sortValue = computed(() => {
    const value = this.sort() ?? '';
    return SORT_KEYS.some((key) => value === key || value === `-${key}`) ? value : 'name';
  });
  protected readonly tableSort = computed<TableSort>(() => tableSortOf(this.sortValue()));
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return PAGE_SIZES.includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly searchText = linkedSignal(() => this.q() ?? '');
  protected readonly listNav = createListNavigation(() => this.cursor());

  protected readonly demoOptions = computed(() => [
    { value: 'true', label: this.i18n.t('GROUPS.FILTER.DEMO_ONLY') },
    { value: 'false', label: this.i18n.t('GROUPS.FILTER.NO_DEMO') },
  ]);
  protected readonly statusOptions = computed(() => [
    { value: 'active', label: this.i18n.t('GROUPS.STATUS.ACTIVE') },
    { value: 'suspended', label: this.i18n.t('GROUPS.STATUS.SUSPENDED') },
  ]);

  private readonly dealers = httpResource<ApiPage<DealerRecord>>(() =>
    this.isPlatform()
      ? {
          url: '/v1/dealers',
          params: { limit: DEALERS_LIMIT, sort: 'businessName' },
        }
      : undefined,
  );
  private readonly dealerList = computed(() =>
    this.dealers.hasValue() ? this.dealers.value().data : [],
  );
  protected readonly dealerOptions = computed(() =>
    this.dealerList().map((dealer) => ({ value: dealer.id, label: dealer.businessName })),
  );

  protected readonly groups = httpResource<ApiPage<GroupListItem>>(() => {
    const params: Record<string, string | number> = {
      limit: this.pageSize(),
      sort: this.sortValue(),
    };
    const platform = this.isPlatform();
    const filters = {
      q: this.q()?.trim(),
      demo: this.demo() === 'true' || this.demo() === 'false' ? this.demo() : undefined,
      status:
        platform &&
        this.status() !== undefined &&
        this.statusOptions().some((option) => option.value === this.status())
          ? this.status()
          : undefined,
      trashed: platform && this.trashed() === 'true' ? 'true' : undefined,
      dealerId: platform && OBJECT_ID.test(this.dealerId() ?? '') ? this.dealerId() : undefined,
      cursor: this.cursor(),
    };
    for (const [name, value] of Object.entries(filters)) {
      if (value) {
        params[name] = value;
      }
    }
    return { url: '/v1/groups', params };
  });

  protected readonly rows = computed(() => this.groups.value()?.data ?? []);
  protected readonly nextCursor = computed(() => this.groups.value()?.page.next ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.groups.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly showTrashed = computed(() => this.trashed() === 'true');

  protected readonly columns = computed<TableColumn<GroupListItem>[]>(() => [
    ...(this.canBulk()
      ? [{ key: 'select', header: this.i18n.t('GROUPS.COLUMN.SELECT'), narrow: true }]
      : []),
    { key: 'name', header: this.i18n.t('GROUPS.COLUMN.NAME'), sortable: true },
    ...(this.isPlatform()
      ? [
          {
            key: 'dealerId',
            header: this.i18n.t('GROUPS.COLUMN.DEALER'),
            hideNarrow: true,
            cell: (row: GroupListItem) => this.dealerName(row),
          },
        ]
      : []),
    ...(['companies', 'places', 'users'] as const).map((kind) => ({
      key: kind,
      header: this.i18n.t(`GROUPS.COLUMN.${kind.toUpperCase()}`),
      align: 'end' as const,
      hideNarrow: true,
    })),
    {
      key: 'createdAt',
      header: this.i18n.t('GROUPS.COLUMN.CREATED'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => this.date(row.createdAt),
    },
    {
      key: 'plan',
      header: this.i18n.t('GROUPS.COLUMN.PLAN'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => (row.plan == null ? '' : planText(this.i18n, row.plan)),
    },
    {
      key: 'expirationDate',
      header: this.i18n.t('GROUPS.COLUMN.EXPIRATION'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => this.date(row.expirationDate),
    },
    { key: 'status', header: this.i18n.t('GROUPS.COLUMN.STATUS') },
    { key: 'demo', header: this.i18n.t('GROUPS.COLUMN.DEMO'), hideNarrow: true },
    ...(this.isPlatform()
      ? [{ key: 'trashed', header: this.i18n.t('GROUPS.COLUMN.TRASH'), hideNarrow: true }]
      : []),
  ]);
  protected readonly rowKey = (row: GroupListItem): string => row.id;

  // Bulk move to the trash: the active groups, for the platform administrator.
  protected readonly canBulk = computed(
    () => this.isPlatform() && !this.showTrashed() && this.session.can('groups:trash'),
  );
  protected readonly selection = createBulkSelection(
    this.rows,
    (row) => row.id,
    () => this.canBulk(),
  );
  protected readonly bulkTrash: BulkActionConfig = {
    url: '/v1/groups/trash',
    limit: 100,
    text: 'GROUPS.BULK.TRASH',
    okOutcome: 'trashed',
    note: true,
  };

  protected selectLabel(row: GroupListItem): string {
    return this.i18n.t('GROUPS.SELECT_ROW', { name: row.name });
  }

  protected toggleRow(row: GroupListItem, event: Event): void {
    this.selection.toggle(row, (event.target as HTMLInputElement).checked);
  }

  protected trashSelected(bulk: BulkAction): void {
    bulk.start(this.selection.selectedRows().map((row) => ({ id: row.id, label: row.name })));
  }

  private date(value: string | null | undefined): string {
    return value == null ? '' : formatDate(value, this.i18n.locale());
  }

  private dealerName(row: GroupListItem): string {
    if (row.dealerId === null) {
      return '';
    }
    return (
      this.dealerList().find((dealer) => dealer.id === row.dealerId)?.businessName ??
      abbreviateId(row.dealerId)
    );
  }

  /** Row action: opens the record of the group (the working group does not change). */
  protected openCard(row: GroupListItem): void {
    void this.router.navigate(['/groups', row.id, 'settings']);
  }

  protected rowLabel(key: string, row: GroupListItem): string {
    return this.i18n.t(key, { name: row.name });
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(() => void this.listNav.change({ q: text.trim() === '' ? null : text.trim() }));
  }

  protected onFilter(name: 'demo' | 'status' | 'dealerId', value: string): void {
    void this.listNav.change({ [name]: value === '' ? null : value });
  }

  protected onTrashed(checked: boolean): void {
    void this.listNav.change({ trashed: checked ? 'true' : null });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sortParam(sort) });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: String(limit) });
  }
}
