import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { createDebouncer } from '../../shared/util/debouncer';
import { createListNavigation } from '../../shared/util/list-navigation';
import { apiErrorOf } from '../profile/sessions';
import { IntegratorForm } from './integrator-form';
import { IntegratorStatusBadge } from './integrator-status-badge';
import {
  DEFAULT_INTEGRATOR_SORT,
  INTEGRATOR_STATUSES,
  Integrator,
  integratorPermissionKey,
  isIntegratorSort,
  isIntegratorStatus,
  isKeyActive,
} from './integrator.types';
import { INTEGRATORS_URL, IntegratorsApi } from './integrators-api';

const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_LIMIT = 25;

/**
 * The registry of the platform integrators (`/tools/integrators`, platform administrators): the
 * third parties that call `/partner/v1` for many groups. Search, status, sort and cursor
 * pagination live in the URL. Creating one needs `integrators:manage` and asks the password; the
 * record, with its keys and its status, opens from the name.
 */
@Component({
  selector: 'fc-integrators-list',
  imports: [
    Button,
    CellTemplate,
    CursorPaginator,
    DataTable,
    Dialog,
    ErrorState,
    IntegratorForm,
    IntegratorStatusBadge,
    PageHeader,
    RouterLink,
    Select,
    TextField,
    TPipe,
  ],
  templateUrl: './integrators-list.html',
  styleUrl: './integrators-list.css',
})
export class IntegratorsList {
  private readonly session = inject(SessionService);
  private readonly api = inject(IntegratorsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Query parameters (bound by the router). */
  readonly q = input<string>();
  readonly status = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly canManage = computed(() => this.session.can('integrators:manage'));
  /** The sort of the URL, the newest first when it is missing or not one of the sorts. */
  protected readonly sortValue = computed(() => {
    const value = this.sort();
    return isIntegratorSort(value) ? value : DEFAULT_INTEGRATOR_SORT;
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
  protected readonly statusFilter = computed(() => {
    const status = this.status();
    return isIntegratorStatus(status) ? status : '';
  });
  protected readonly statusOptions = computed<SelectOption[]>(() =>
    INTEGRATOR_STATUSES.map((value) => ({
      value,
      label: this.i18n.t(`INTEGRATORS.STATUS.${value.toUpperCase()}`),
    })),
  );

  protected readonly integrators = httpResource<ApiPage<Integrator>>(() => {
    const params: Record<string, string | number> = {
      limit: this.pageSize(),
      sort: this.sortValue(),
    };
    const text = this.q()?.trim();
    if (text) {
      params['q'] = text;
    }
    if (this.statusFilter() !== '') {
      params['status'] = this.statusFilter();
    }
    if (this.cursor()) {
      params['cursor'] = this.cursor() as string;
    }
    return { url: INTEGRATORS_URL, params };
  });
  protected readonly rows = computed(() => this.integrators.value()?.data ?? []);
  protected readonly nextCursor = computed(() => this.integrators.value()?.page.next ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.integrators.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly columns = computed<TableColumn<Integrator>[]>(() => [
    { key: 'name', header: this.i18n.t('INTEGRATORS.COLUMN.NAME'), sortable: true },
    {
      key: 'legalName',
      header: this.i18n.t('INTEGRATORS.COLUMN.LEGAL_NAME'),
      hideNarrow: true,
      cell: (row) => row.legalName,
    },
    {
      key: 'permissions',
      header: this.i18n.t('INTEGRATORS.COLUMN.PERMISSIONS'),
      hideNarrow: true,
      cell: (row) =>
        row.maxPermissions
          .map((permission) => this.i18n.t(integratorPermissionKey(permission, 'LABEL')))
          .join(', '),
    },
    {
      key: 'keys',
      header: this.i18n.t('INTEGRATORS.COLUMN.KEYS'),
      hideNarrow: true,
      cell: (row) => String(row.keys.filter((key) => isKeyActive(key, new Date())).length),
    },
    { key: 'status', header: this.i18n.t('INTEGRATORS.COLUMN.STATUS') },
    {
      key: 'createdAt',
      header: this.i18n.t('INTEGRATORS.COLUMN.CREATED'),
      sortable: true,
      hideNarrow: true,
      cell: (row) => formatDate(row.createdAt, this.i18n.locale(), { dateStyle: 'medium' }),
    },
  ]);
  protected readonly rowKey = (row: Integrator): string => row.id;

  // Creation dialog.
  protected readonly creating = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ApiError | null>(null);

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(
      () => void this.listNav.change({ q: text.trim() === '' ? null : text.trim() }),
    );
  }

  protected onStatus(value: string): void {
    void this.listNav.change({ status: value === '' ? null : value });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sort.direction === 'desc' ? `-${sort.key}` : sort.key });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: String(limit) });
  }

  protected openCreate(): void {
    this.saveError.set(null);
    this.creating.set(true);
  }

  protected async onCreate(body: Record<string, unknown>): Promise<void> {
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const created = await this.api.create(body);
      this.creating.set(false);
      this.toast.success(this.i18n.t('INTEGRATORS.CREATED'));
      await this.router.navigate(['/tools/integrators', created.id]);
    } catch (error) {
      this.saveError.set(
        error instanceof ApiError
          ? error
          : new ApiError({ status: 0, code: 'UNKNOWN_ERROR', message: 'Unexpected error' }),
      );
      if (!(error instanceof ApiError)) {
        console.error(error);
      }
    } finally {
      this.saving.set(false);
    }
  }
}
