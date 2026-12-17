import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { ActionsMenu } from '../../shared/ui/actions-menu/actions-menu';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate, RowActionsTemplate } from '../../shared/ui/data-table/table-templates';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { PasswordDialog } from '../../shared/ui/password-dialog/password-dialog';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { apiErrorOf } from '../profile/sessions';
import { IntegratorForm } from './integrator-form';
import { IntegratorKeyForm } from './integrator-key-form';
import { integratorFailureMessage } from './integrator-errors';
import { IntegratorStatusBadge } from './integrator-status-badge';
import {
  Integrator,
  integratorPermissionKey,
  IntegratorKey,
  keyState,
  KeyState,
  MAX_ACTIVE_KEYS,
} from './integrator.types';
import { integratorUrl, IntegratorsApi, IntegratorTransition } from './integrators-api';

const KEY_TONES: Record<KeyState, BadgeTone> = {
  active: 'success',
  expired: 'warning',
  revoked: 'neutral',
};

/** A key with its state computed when the record was read. */
interface KeyRow {
  readonly key: IntegratorKey;
  readonly state: KeyState;
}

/**
 * Record of a platform integrator (`/tools/integrators/:integratorId`, platform administrators):
 * its data, its public keys and the operations that give or take away access. Everything that
 * changes access asks the current password again; revoking an integrator is final and says so.
 * Revoking one key takes access away and asks only for confirmation. The server decides on every
 * call; a state that does not allow an operation answers `409`, shown clearly.
 */
@Component({
  selector: 'fc-integrator-page',
  imports: [
    ActionsMenu,
    Button,
    CellTemplate,
    ConfirmDialog,
    DataTable,
    Dialog,
    ErrorState,
    IntegratorForm,
    IntegratorKeyForm,
    IntegratorStatusBadge,
    PageHeader,
    PasswordDialog,
    RouterLink,
    RowActionsTemplate,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './integrator-page.html',
  styleUrl: './integrator-page.css',
})
export class IntegratorPage {
  private readonly session = inject(SessionService);
  private readonly api = inject(IntegratorsApi);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter. */
  readonly integratorId = input.required<string>();

  protected readonly resource = httpResource<ApiData<Integrator>>(() =>
    integratorUrl(this.integratorId()),
  );
  /** The integrator as the server has it; replaced by every write that answers with it. */
  protected readonly integrator = linkedSignal<Integrator | null>(() =>
    this.resource.hasValue() ? this.resource.value().data : null,
  );
  protected readonly loadError = computed(() => apiErrorOf(this.resource.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly loading = this.resource.isLoading;
  protected readonly failed = computed(() => this.resource.error() !== undefined);

  protected readonly canManage = computed(() => this.session.can('integrators:manage'));
  /** Whether the integrator can still change: a revoked one cannot. */
  protected readonly editable = computed(
    () => this.canManage() && this.integrator()?.status !== 'revoked',
  );

  protected readonly rows = computed<KeyRow[]>(() => {
    const now = new Date();
    return (this.integrator()?.keys ?? []).map((key) => ({ key, state: keyState(key, now) }));
  });
  protected readonly activeKeys = computed(
    () => this.rows().filter((row) => row.state === 'active').length,
  );
  protected readonly keysFull = computed(() => this.activeKeys() >= MAX_ACTIVE_KEYS);
  protected readonly permissions = computed(() =>
    (this.integrator()?.maxPermissions ?? []).map((permission) =>
      this.i18n.t(integratorPermissionKey(permission, 'LABEL')),
    ),
  );
  protected readonly keyColumns = computed<TableColumn<KeyRow>[]>(() => [
    { key: 'kid', header: this.i18n.t('INTEGRATORS.KEYS.KID'), cell: (row) => row.key.kid },
    {
      key: 'thumbprint',
      header: this.i18n.t('INTEGRATORS.KEYS.THUMBPRINT'),
      hideNarrow: true,
      cell: (row) => row.key.thumbprint,
    },
    {
      key: 'createdAt',
      header: this.i18n.t('INTEGRATORS.KEYS.CREATED'),
      hideNarrow: true,
      cell: (row) => this.when(row.key.createdAt),
    },
    {
      key: 'expiresAt',
      header: this.i18n.t('INTEGRATORS.KEYS.EXPIRES'),
      cell: (row) => this.when(row.key.expiresAt),
    },
    { key: 'state', header: this.i18n.t('INTEGRATORS.KEYS.STATE') },
  ]);
  protected readonly keyRowKey = (row: KeyRow): string => row.key.kid;
  protected readonly tone = (state: KeyState): BadgeTone => KEY_TONES[state];

  // Edit dialog.
  protected readonly editing = signal(false);
  // Key dialog.
  protected readonly addingKey = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ApiError | null>(null);
  // Revocation of a key.
  protected readonly revokingKey = signal<IntegratorKey | null>(null);
  protected readonly revokeKeyOpen = signal(false);
  protected readonly revokeKeyBusy = signal(false);
  // Suspension, reactivation, revocation of the integrator.
  protected readonly transition = signal<IntegratorTransition>('suspend');
  protected readonly transitionOpen = signal(false);
  protected readonly transitionBusy = signal(false);
  protected readonly transitionError = signal<string | null>(null);
  protected readonly transitionFailure = signal<string | null>(null);

  protected when(value: string): string {
    return formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected openEdit(): void {
    this.saveError.set(null);
    this.editing.set(true);
  }

  protected openAddKey(): void {
    this.saveError.set(null);
    this.addingKey.set(true);
  }

  /** Runs a save of a dialog form; the form shows the error, a success closes the dialog. */
  private async save(run: () => Promise<void>, close: () => void): Promise<void> {
    this.saving.set(true);
    this.saveError.set(null);
    try {
      await run();
      close();
    } catch (error) {
      if (error instanceof ApiError) {
        this.saveError.set(error);
      } else {
        console.error(error);
        this.saveError.set(
          new ApiError({ status: 0, code: 'UNKNOWN_ERROR', message: 'Unexpected error' }),
        );
      }
    } finally {
      this.saving.set(false);
    }
  }

  protected async onEdit(body: Record<string, unknown>): Promise<void> {
    await this.save(
      async () => {
        this.integrator.set(await this.api.update(this.integratorId(), body));
        this.toast.success(this.i18n.t('INTEGRATORS.SAVED'));
      },
      () => this.editing.set(false),
    );
  }

  protected async onAddKey(body: Record<string, unknown>): Promise<void> {
    await this.save(
      async () => {
        await this.api.addKey(this.integratorId(), body);
        this.toast.success(this.i18n.t('INTEGRATORS.KEY.ADDED'));
        this.resource.reload();
      },
      () => this.addingKey.set(false),
    );
  }

  protected askRevokeKey(row: KeyRow): void {
    this.revokingKey.set(row.key);
    this.revokeKeyOpen.set(true);
  }

  protected async confirmRevokeKey(): Promise<void> {
    const key = this.revokingKey() as IntegratorKey;
    this.revokeKeyBusy.set(true);
    try {
      this.integrator.set(await this.api.revokeKey(this.integratorId(), key.kid));
      this.toast.success(this.i18n.t('INTEGRATORS.KEY.REVOKED'));
    } catch (error) {
      this.toast.error(integratorFailureMessage(this.i18n, error));
      this.resource.reload();
    } finally {
      this.revokeKeyBusy.set(false);
      this.revokeKeyOpen.set(false);
    }
  }

  protected askTransition(action: IntegratorTransition): void {
    this.transition.set(action);
    this.transitionError.set(null);
    this.transitionFailure.set(null);
    this.transitionOpen.set(true);
  }

  protected async confirmTransition(password: string): Promise<void> {
    this.transitionBusy.set(true);
    this.transitionError.set(null);
    this.transitionFailure.set(null);
    const action = this.transition();
    try {
      this.integrator.set(await this.api.transition(this.integratorId(), action, password));
      this.toast.success(this.i18n.t(`INTEGRATORS.TRANSITION.${action.toUpperCase()}.DONE`));
      this.transitionOpen.set(false);
    } catch (error) {
      const message = integratorFailureMessage(this.i18n, error);
      if (error instanceof ApiError && error.code === 'FORBIDDEN') {
        this.transitionError.set(message);
      } else {
        this.transitionFailure.set(message);
      }
      if (error instanceof ApiError && error.code === 'CONFLICT') {
        this.resource.reload();
      }
    } finally {
      this.transitionBusy.set(false);
    }
  }
}
