import { Component, computed, inject, output } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { ActionsMenu } from '../../shared/ui/actions-menu/actions-menu';
import { Button } from '../../shared/ui/button/button';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { saveFile } from '../diagnostics/diagnostics-api';
import { UserFormState } from './user-form-state';
import {
  ImportContext,
  ImportFailure,
  ImportNotice,
  exportPermissions,
  importPermissions,
  MAX_PERMISSIONS_FILE_BYTES,
  permissionsFileName,
} from './user-permissions-file';

/**
 * Menu of the user form that exports the permissions on screen (matrix and POS data) to a JSON
 * file and imports one into the form, for platform administrators, dealers and group
 * administrators. The import only fills the form: what is read is checked against an allowlist,
 * the references to lists of another group are dropped and every adjustment is reported through
 * `report`; nothing is saved until the user saves the user.
 */
@Component({
  selector: 'fc-user-permissions-transfer',
  imports: [ActionsMenu, Button, TPipe],
  templateUrl: './user-permissions-transfer.html',
  styleUrl: './user-permissions-transfer.css',
})
export class UserPermissionsTransfer {
  private readonly state = inject(UserFormState);
  private readonly toast = inject(ToastService);

  /** Lines (already translated) that tell what an import left out or changed; empty on a clean one. */
  readonly report = output<readonly string[]>();

  /** Whether the menu is offered: PSA, D and SA, on a form that shows the permissions. */
  protected readonly available = computed(
    () => ['PSA', 'D', 'SA'].includes(this.state.actorRole()) && this.state.detailsShown(),
  );

  /** Whether the form can take the values of a file (otherwise only the export is offered). */
  protected readonly canImport = computed(
    () =>
      this.state.matrixEditable() ||
      this.state.posGrantsEditable() ||
      this.state.posOptionsEditable(),
  );

  /** Downloads the permissions of the form as `<role>-permessi.json`. */
  protected download(): void {
    const model = this.state.model();
    saveFile(
      new Blob([exportPermissions(model, this.state.posApplies())], { type: 'application/json' }),
      permissionsFileName(model.role),
    );
  }

  /** Reads the chosen file and puts its values in the form. */
  protected async upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file === null || file === undefined) {
      return;
    }
    const result =
      file.size > MAX_PERMISSIONS_FILE_BYTES
        ? ({ ok: false, failure: 'tooLarge' } as const)
        : importPermissions(await file.text(), this.state.model(), this.context());
    if (!result.ok) {
      this.report.emit([]);
      this.toast.error(this.state.i18n.t(failureKey(result.failure)));
      return;
    }
    this.state.model.update((model) => ({
      ...model,
      permissions: result.permissions,
      pos: result.pos,
    }));
    this.report.emit(result.notices.map((notice) => this.line(notice)));
    this.toast.success(this.state.i18n.t('USERS.TRANSFER.IMPORTED', { count: result.changed }));
  }

  private line(notice: ImportNotice): string {
    return this.state.i18n.t(`USERS.TRANSFER.NOTICE.${notice.code.toUpperCase()}`, {
      items: notice.items.join(', '),
    });
  }

  private context(): ImportContext {
    const state = this.state;
    const favorites = state.favorites();
    return {
      role: state.model().role,
      matrix: state.matrixEditable(),
      posApplies: state.posApplies(),
      grants: state.posGrantsEditable(),
      options: state.posOptionsEditable(),
      canGiveModule: (module, flag) => state.canGiveModule(module, flag),
      canGiveFlag: (flag) => state.canGiveFlag(flag),
      canGiveAutomatic: (device, key) => state.canGiveAutomatic(device, key),
      canEnablePos: () => state.canEnablePos(),
      discountCap: state.discountCap(),
      favoriteIds: favorites === null ? null : new Set(favorites.map((list) => list.id)),
      priceListIds: state.priceListsFailed()
        ? null
        : new Set(state.priceLists().map((list) => list.id)),
    };
  }
}

function failureKey(failure: ImportFailure): string {
  return `USERS.TRANSFER.FAILURE.${failure.toUpperCase()}`;
}
