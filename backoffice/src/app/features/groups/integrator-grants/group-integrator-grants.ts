import { httpResource } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, input, linkedSignal, signal } from '@angular/core';
import { ApiPage } from '../../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../../core/api/api-error';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { SessionService } from '../../../core/session/session.service';
import { ActionsMenu } from '../../../shared/ui/actions-menu/actions-menu';
import { Button } from '../../../shared/ui/button/button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../../shared/ui/data-table/data-table';
import { TableColumn } from '../../../shared/ui/data-table/data-table.types';
import { CellTemplate, RowActionsTemplate } from '../../../shared/ui/data-table/table-templates';
import { Dialog } from '../../../shared/ui/dialog/dialog';
import { ErrorState } from '../../../shared/ui/error-state/error-state';
import { PasswordDialog } from '../../../shared/ui/password-dialog/password-dialog';
import { QuickHelpButton } from '../../../shared/ui/quick-help/quick-help';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { StatusBadge } from '../../../shared/ui/status-badge/status-badge';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { integratorFailureMessage } from '../../integrators/integrator-errors';
import { integratorPermissionKey } from '../../integrators/integrator.types';
import { apiErrorOf } from '../../profile/sessions';
import { GroupSettingsState } from '../group-settings-state';
import { IntegratorGrantForm } from './integrator-grant-form';
import {
  actsOnBehalf,
  AvailableIntegrator,
  awaitsAcknowledgement,
  GRANT_STATUSES,
  GrantStatus,
  IntegratorGrant,
  isGrantStatus,
} from './integrator-grant.types';
import { availableIntegratorsUrl, grantsUrl, IntegratorGrantsApi } from './integrator-grants-api';

/** A grant with what the table needs to know about it, computed when the list was read. */
interface GrantRow {
  readonly grant: IntegratorGrant;
  /** The administrator of the group has to see a change made on its behalf. */
  readonly pending: boolean;
}

/**
 * "Integrazioni di piattaforma" section of the group record (permission `integratorGrants:read`:
 * PSA, dealers and the administrator of the group): which platform integrators the group let in,
 * what each may do and for which places. Granting, changing and revoking need
 * `integratorGrants:manage`; PSA and dealers act on behalf of the customer, so every write asks
 * their password and the administrator of the group is told. The administrator (SA, only) sees
 * which changes were made on its behalf and confirms them with "Presa visione". The server decides
 * on every call.
 */
@Component({
  selector: 'fc-group-integrator-grants',
  imports: [
    ActionsMenu,
    Button,
    CellTemplate,
    Checkbox,
    CursorPaginator,
    DataTable,
    Dialog,
    ErrorState,
    IntegratorGrantForm,
    PasswordDialog,
    QuickHelpButton,
    RowActionsTemplate,
    Select,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './group-integrator-grants.html',
  styleUrl: './group-integrator-grants.css',
})
export class GroupIntegratorGrants {
  private readonly session = inject(SessionService);
  private readonly api = inject(IntegratorGrantsApi);
  private readonly toast = inject(ToastService);
  private readonly state = inject(GroupSettingsState);
  private destroyed = false;
  private readonly watchDestroy = inject(DestroyRef).onDestroy(() => {
    this.destroyed = true;
  });
  protected readonly i18n = inject(I18nService);

  /** The query parameter that opens the list on the changes still to be seen (the Home links to it). */
  readonly pendingAcknowledgement = input<string>();

  protected readonly groupId = computed(() => this.state.groupId() as string);
  protected readonly role = computed(() => this.session.me()?.role);
  protected readonly canManage = computed(() => this.session.can('integratorGrants:manage'));
  /** PSA and dealers act on behalf of the customer. */
  protected readonly onBehalf = computed(() => actsOnBehalf(this.role()));
  /** Only the administrator of the group sees the acknowledgement. */
  protected readonly isGroupAdmin = computed(() => this.role() === 'SA');

  protected readonly statusFilter = signal<GrantStatus | ''>('');
  protected readonly onlyPending = linkedSignal(
    () => this.isGroupAdmin() && this.pendingAcknowledgement() === 'true',
  );
  protected readonly limit = signal(25);
  private readonly cursor = signal<string | null>(null);
  private readonly cursorStack = signal<readonly (string | null)[]>([]);
  protected readonly hasPrevious = computed(() => this.cursorStack().length > 0);
  protected readonly statusOptions = computed<SelectOption[]>(() =>
    GRANT_STATUSES.map((value) => ({
      value,
      label: this.i18n.t(`INTEGRATOR_GRANTS.STATUS.${value.toUpperCase()}`),
    })),
  );

  private readonly resource = httpResource<ApiPage<IntegratorGrant>>(() => ({
    url: grantsUrl(this.groupId()),
    params: {
      limit: this.limit(),
      ...(this.statusFilter() === '' ? {} : { status: this.statusFilter() }),
      ...(this.onlyPending() ? { pendingAcknowledgement: 'true' } : {}),
      ...(this.cursor() === null ? {} : { cursor: this.cursor() as string }),
    },
  }));
  protected readonly rows = computed<GrantRow[]>(() =>
    (this.resource.hasValue() ? this.resource.value().data : []).map((grant) => ({
      grant,
      pending: this.isGroupAdmin() && awaitsAcknowledgement(grant),
    })),
  );
  protected readonly pendingCount = computed(() => this.rows().filter((row) => row.pending).length);
  protected readonly nextCursor = computed(() =>
    this.resource.hasValue() ? this.resource.value().page.next : null,
  );
  protected readonly loading = this.resource.isLoading;
  protected readonly loadFailed = computed(() => this.resource.error() !== undefined);
  protected readonly loadError = computed(() => apiErrorOf(this.resource.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly columns = computed<TableColumn<GrantRow>[]>(() => [
    {
      key: 'integrator',
      header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.INTEGRATOR'),
      cell: (row) => row.grant.integratorName,
    },
    {
      key: 'permissions',
      header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.PERMISSIONS'),
      hideNarrow: true,
      cell: (row) =>
        row.grant.permissions
          .map((permission) => this.i18n.t(integratorPermissionKey(permission, 'LABEL')))
          .join(', '),
    },
    {
      key: 'places',
      header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.PLACES'),
      hideNarrow: true,
      cell: (row) =>
        row.grant.placeIds === null
          ? this.i18n.t('INTEGRATOR_GRANTS.ALL_PLACES')
          : this.i18n.t('INTEGRATOR_GRANTS.PLACES_COUNT', { count: row.grant.placeIds.length }),
    },
    { key: 'grantedBy', header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.GRANTED_BY'), hideNarrow: true },
    { key: 'status', header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.STATUS') },
    {
      key: 'grantedAt',
      header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.GRANTED_AT'),
      hideNarrow: true,
      cell: (row) => this.when(row.grant.grantedAt),
    },
    {
      key: 'updatedAt',
      header: this.i18n.t('INTEGRATOR_GRANTS.COLUMN.UPDATED_AT'),
      hideNarrow: true,
      cell: (row) =>
        row.grant.revokedAt === null
          ? this.when(row.grant.updatedAt)
          : this.i18n.t('INTEGRATOR_GRANTS.REVOKED_ON', { date: this.when(row.grant.revokedAt) }),
    },
  ]);
  protected readonly rowKey = (row: GrantRow): string => row.grant.id;

  protected roleLabel(role: string): string {
    return this.i18n.t(`ROLE.${role}`);
  }

  protected rowLabel(key: string, row: GrantRow): string {
    return this.i18n.t(key, { name: row.grant.integratorName });
  }

  // Editor dialog.
  private readonly availableResource = httpResource<ApiPage<AvailableIntegrator>>(() =>
    this.editorOpen() ? { url: availableIntegratorsUrl(this.groupId()), params: { limit: 100 } } : undefined,
  );
  protected readonly editing = signal<IntegratorGrant | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly available = computed(() =>
    this.availableResource.hasValue() ? this.availableResource.value().data : [],
  );
  protected readonly availableReady = computed(
    () => this.availableResource.hasValue() || this.availableResource.error() !== undefined,
  );
  protected readonly availableFailed = computed(() => this.availableResource.error() !== undefined);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ApiError | null>(null);

  // Revocation.
  protected readonly revoking = signal<IntegratorGrant | null>(null);
  protected readonly revokeOpen = signal(false);
  protected readonly revokeBusy = signal(false);
  protected readonly revokeError = signal<string | null>(null);
  protected readonly revokeFailure = signal<string | null>(null);

  protected create(): void {
    this.open(null);
  }

  protected edit(row: GrantRow): void {
    this.open(row.grant);
  }

  private open(grant: IntegratorGrant | null): void {
    this.editing.set(grant);
    this.saveError.set(null);
    this.editorOpen.set(true);
  }

  protected onStatus(value: string): void {
    this.statusFilter.set(isGrantStatus(value) ? value : '');
    this.resetPaging();
  }

  protected onOnlyPending(value: boolean): void {
    this.onlyPending.set(value);
    this.resetPaging();
  }

  private resetPaging(): void {
    this.cursor.set(null);
    this.cursorStack.set([]);
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor()]);
    this.cursor.set(cursor);
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursor.set(stack[stack.length - 1]);
    this.cursorStack.set(stack.slice(0, -1));
  }

  protected onLimit(limit: number): void {
    this.limit.set(limit);
    this.resetPaging();
  }

  protected reload(): void {
    this.resource.reload();
  }

  protected async onSave(body: Record<string, unknown>): Promise<void> {
    const grant = this.editing();
    this.saving.set(true);
    this.saveError.set(null);
    try {
      if (grant === null) {
        await this.api.create(this.groupId(), body);
      } else {
        await this.api.update(this.groupId(), grant.id, body);
      }
    } catch (error) {
      this.failSave(error, grant !== null);
      return;
    } finally {
      this.saving.set(false);
    }
    if (!this.destroyed) {
      this.editorOpen.set(false);
      this.toast.success(this.i18n.t('INTEGRATOR_GRANTS.SAVED'));
      this.resource.reload();
    }
  }

  /** The form shows the error; a grant that changed state under the user is read again. */
  private failSave(error: unknown, modifying: boolean): void {
    if (error instanceof ApiError) {
      this.saveError.set(error);
      if (modifying && (error.code === 'CONFLICT' || error.code === 'NOT_FOUND')) {
        this.resource.reload();
      }
      return;
    }
    console.error(error);
    this.saveError.set(new ApiError({ status: 0, code: 'UNKNOWN_ERROR', message: 'Unexpected error' }));
  }

  protected askRevoke(row: GrantRow): void {
    this.revoking.set(row.grant);
    this.revokeError.set(null);
    this.revokeFailure.set(null);
    this.revokeOpen.set(true);
  }

  protected async confirmRevoke(password: string): Promise<void> {
    const grant = this.revoking() as IntegratorGrant;
    this.revokeBusy.set(true);
    this.revokeError.set(null);
    this.revokeFailure.set(null);
    try {
      await this.api.revoke(this.groupId(), grant.id, this.onBehalf() ? password : null);
      this.toast.success(this.i18n.t('INTEGRATOR_GRANTS.REVOKED'));
      this.revokeOpen.set(false);
      this.resource.reload();
    } catch (error) {
      const message = integratorFailureMessage(this.i18n, error);
      if (error instanceof ApiError && error.code === 'FORBIDDEN') {
        this.revokeError.set(message);
      } else {
        this.revokeFailure.set(message);
      }
    } finally {
      this.revokeBusy.set(false);
    }
  }

  protected async acknowledge(row: GrantRow): Promise<void> {
    try {
      await this.api.acknowledge(this.groupId(), row.grant.id);
      this.toast.success(this.i18n.t('INTEGRATOR_GRANTS.ACKNOWLEDGED'));
    } catch (error) {
      this.toast.error(integratorFailureMessage(this.i18n, error));
    }
    this.resource.reload();
  }

  private when(value: string): string {
    return formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }
}
