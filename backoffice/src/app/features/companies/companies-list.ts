import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Countries } from '../../core/reference/countries';
import { SessionService } from '../../core/session/session.service';
import { ActionsMenu } from '../../shared/ui/actions-menu/actions-menu';
import { createBulkSelection } from '../../shared/bulk/bulk-selection';
import { BulkActionConfig } from '../../shared/bulk/bulk.types';
import { BulkAction } from '../../shared/ui/bulk-action/bulk-action';
import { BulkBar } from '../../shared/ui/bulk-bar/bulk-bar';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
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
import { apiErrorOf } from '../profile/sessions';
import { CompanyActions } from './company-actions';
import { CrossGroupFilterChange, CrossGroupFilters } from '../groups/cross-group-filters';
import { CompanyListItem, companyRoute } from './company.types';
import { createListNavigation, sortParam, tableSortOf } from '../../shared/util/list-navigation';

/** Page sizes offered by the list. */
export const COMPANY_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;
const SORT_KEYS = ['name', 'vatNumber', 'city', 'expirationDate'] as const;
const COUNTRY = /^[A-Z]{2}$/;
const PROVINCE = /^.{1,10}$/;
const OBJECT_ID = /^[0-9a-f]{24}$/;


/**
 * Companies of a group (`/groups/:groupId/companies`) or, for a PSA or dealer with no working
 * group, of every group in their scope (`/companies`, route data `scope: 'all'`: `groupId` and
 * `dealerId` are then query filters, rows show their group and open the company in it, and
 * nothing is created or changed from here). Search, status, trash, country and
 * province filters and cursor pagination live in the URL, so a view can be shared and survives
 * a reload. Rows offer trash, restore and delete (from the trash only) according to the
 * permissions of the user.
 */
@Component({
  selector: 'fc-companies-list',
  imports: [LinkButton, 
    ActionsMenu,
    BulkAction,
    BulkBar,
    Button,
    Can,
    CellTemplate,
    Checkbox,
    CompanyActions,
    CrossGroupFilters,
    CursorPaginator,
    DataTable,
    ErrorState,
    RouterLink,
    RowActionsTemplate,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './companies-list.html',
  styleUrl: './companies-list.css',
})
export class CompaniesList {
  private readonly session = inject(SessionService);
  private readonly countries = inject(Countries);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Route parameter of the group list; in the cross-group list it is the `groupId` query filter. */
  readonly groupId = input<string>();
  /** Dealer filter (cross-group list, platform administrator only). */
  readonly dealerId = input<string>();
  /** Route data: `all` for the cross-group list (`/companies`). */
  readonly scope = input<string>();
  /** Query parameters (bound by the router). */
  readonly q = input<string>();
  readonly status = input<string>();
  readonly trashed = input<string>();
  readonly country = input<string>();
  readonly province = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  /** `group` (path parameter) or `all` (the cross-group list of PSA and dealers). */
  protected readonly isAll = computed(() => this.scope() === 'all');
  /** Group of the list: the path parameter, `undefined` in the cross-group list. */
  protected readonly ownGroupId = computed(() => (this.isAll() ? undefined : this.groupId()));
  /** Group the row actions work on (none in the cross-group list, where there are no actions). */
  protected readonly actionGroup = computed(() => this.ownGroupId() ?? '');
  /** Group filter of the cross-group list (valid ids only). */
  protected readonly groupFilter = computed(() => {
    const value = this.groupId();
    return this.isAll() && OBJECT_ID.test(value ?? '') ? value : undefined;
  });
  protected readonly dealerFilter = computed(() => {
    const value = this.dealerId();
    return this.isAll() && this.session.me()?.role === 'PSA' && OBJECT_ID.test(value ?? '')
      ? value
      : undefined;
  });
  /** A user who may create companies is told to choose a group first (creation needs one). */
  protected readonly chooseGroupHint = computed(
    () => this.isAll() && this.session.can('companies:create'),
  );

  protected readonly sortValue = computed(() => {
    const value = this.sort() ?? '';
    return SORT_KEYS.some((key) => value === key || value === `-${key}`) ? value : 'name';
  });
  protected readonly tableSort = computed<TableSort>(() => tableSortOf(this.sortValue()));
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (COMPANY_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly statusOptions = computed(() => [
    { value: 'active', label: this.i18n.t('COMPANIES.STATUS.ACTIVE') },
    { value: 'disabled', label: this.i18n.t('COMPANIES.STATUS.DISABLED') },
  ]);
  protected readonly countryOptions = computed(() =>
    this.countries.list().map((country) => ({ value: country.code, label: country.name })),
  );
  protected readonly provinceOptions = computed(() =>
    this.countries
      .areas(this.country() ?? '')
      .map((area) => ({ value: area.code, label: `${area.name} (${area.code})` })),
  );

  protected readonly searchText = linkedSignal(() => this.q() ?? '');
  protected readonly listNav = createListNavigation(() => this.cursor());

  protected readonly companies = httpResource<ApiPage<CompanyListItem>>(() => {
    const params: Record<string, string | number> = {
      limit: this.pageSize(),
      sort: this.sortValue(),
    };
    const country = this.country();
    const province = this.province();
    const filters = {
      q: this.q()?.trim(),
      status: this.statusOptions().some((option) => option.value === this.status())
        ? this.status()
        : undefined,
      trashed: this.trashed() === 'true' ? 'true' : undefined,
      country: COUNTRY.test(country ?? '') ? country : undefined,
      province: PROVINCE.test(province ?? '') ? province : undefined,
      cursor: this.cursor(),
      groupId: this.groupFilter(),
      dealerId: this.dealerFilter(),
    };
    for (const [name, value] of Object.entries(filters)) {
      if (value) {
        params[name] = value;
      }
    }
    const own = this.ownGroupId();
    return {
      url: own === undefined ? '/v1/companies' : `/v1/groups/${encodeURIComponent(own)}/companies`,
      params,
    };
  });

  protected readonly rows = computed(() =>
    this.companies.hasValue() ? this.companies.value().data : [],
  );
  protected readonly nextCursor = computed(() =>
    this.companies.hasValue() ? this.companies.value().page.next : null,
  );
  protected readonly loadError = computed(() => apiErrorOf(this.companies.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly showTrashed = computed(() => this.trashed() === 'true');
  /** Where "new company" leads: the form of the group; none in the cross-group list. */
  protected readonly newRoute = computed(() => {
    const own = this.ownGroupId();
    return own === undefined ? null : ['/groups', own, 'companies', 'new'];
  });

  protected readonly columns = computed<TableColumn<CompanyListItem>[]>(() => [
    ...(this.canBulk()
      ? [{ key: 'select', header: this.i18n.t('COMPANIES.COLUMN.SELECT'), narrow: true }]
      : []),
    ...(this.isAll()
      ? [
          {
            key: 'groupName',
            header: this.i18n.t('CROSS_GROUP.COLUMN.GROUP'),
            hideNarrow: true,
          },
        ]
      : []),
    { key: 'name', header: this.i18n.t('COMPANIES.COLUMN.NAME'), sortable: true },
    {
      key: 'vatNumber',
      header: this.i18n.t('COMPANIES.COLUMN.VAT_NUMBER'),
      sortable: true,
      cell: (row) => row.vatNumber ?? '',
    },
    {
      key: 'city',
      header: this.i18n.t('COMPANIES.COLUMN.CITY'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => row.city ?? '',
    },
    {
      key: 'province',
      header: this.i18n.t('COMPANIES.COLUMN.PROVINCE'),
      hideNarrow: true,
      cell: (row) => row.province ?? '',
    },
    {
      key: 'country',
      header: this.i18n.t('COMPANIES.COLUMN.COUNTRY'),
      hideNarrow: true,
      cell: (row) => row.country ?? '',
    },
    {
      key: 'expirationDate',
      header: this.i18n.t('COMPANIES.COLUMN.EXPIRATION'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => this.date(row.expirationDate),
    },
    { key: 'status', header: this.i18n.t('COMPANIES.COLUMN.STATUS') },
  ]);
  protected readonly rowKey = (row: CompanyListItem): string => row.id;
  protected readonly detailRoute = (row: CompanyListItem): string[] =>
    companyRoute(this.ownGroupId() ?? row.groupId!, row.id);
  /** Route of the group of a row (cross-group list). */
  protected readonly groupRoute = (row: CompanyListItem): string[] => [
    '/groups',
    row.groupId!,
    'settings',
  ];

  /** Whether the user may do anything to a row (otherwise the actions menu is not offered). */
  protected readonly canAct = computed(
    () =>
      !this.isAll() &&
      (this.session.can('companies:trash') || this.session.can('companies:delete')),
  );

  // Bulk move to the trash: the active companies of a group, for who may trash them.
  protected readonly canBulk = computed(
    () => !this.isAll() && !this.showTrashed() && this.session.can('companies:trash'),
  );
  protected readonly selection = createBulkSelection(
    this.rows,
    (row) => row.id,
    () => this.canBulk(),
  );
  protected readonly bulkTrash = computed<BulkActionConfig>(() => ({
    url: `${this.companiesUrl()}/trash`,
    limit: 100,
    text: 'COMPANIES.BULK.TRASH',
    okOutcome: 'trashed',
    note: true,
  }));

  constructor() {
    this.countries.need();
  }

  private companiesUrl(): string {
    return `/v1/groups/${encodeURIComponent(this.ownGroupId() ?? '')}/companies`;
  }

  protected selectLabel(row: CompanyListItem): string {
    return this.i18n.t('COMPANIES.SELECT_ROW', { name: row.name });
  }

  protected toggleRow(row: CompanyListItem, event: Event): void {
    this.selection.toggle(row, (event.target as HTMLInputElement).checked);
  }

  protected trashSelected(bulk: BulkAction): void {
    bulk.start(this.selection.selectedRows().map((row) => ({ id: row.id, label: row.name })));
  }

  private date(value: string | null | undefined): string {
    return value == null ? '' : formatDate(value, this.i18n.locale());
  }

  protected onCrossGroup(change: CrossGroupFilterChange): void {
    void this.listNav.change({ [change.name]: change.value === '' ? null : change.value });
  }

  protected rowLabel(key: string, row: CompanyListItem): string {
    return this.i18n.t(key, { name: row.name });
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(() => void this.listNav.change({ q: text.trim() === '' ? null : text.trim() }));
  }

  protected onFilter(name: 'status' | 'province', value: string): void {
    void this.listNav.change({ [name]: value === '' ? null : value });
  }

  /** A province of another country makes no sense: it is dropped with the country. */
  protected onCountry(value: string): void {
    void this.listNav.change({ country: value === '' ? null : value, province: null });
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
