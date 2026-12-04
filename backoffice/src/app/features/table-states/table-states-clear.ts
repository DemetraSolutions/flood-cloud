import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { clearErrorMessage } from './table-state-format';
import { TableStatesApi } from './table-states-api';

/**
 * The clean-up of the open checks of one place: a button that opens a confirmation. The user
 * chooses the place (among the ones the page offers, which are the ones the user sees) and the
 * dialog says what the operation does: the checks are deleted, the points of sale send them
 * again at their next save, and the copy from which the point of sale restores its tables is
 * lost too. Confirming calls the API; on success it reports and asks the page to read again.
 */
@Component({
  selector: 'fc-table-states-clear',
  imports: [Button, Dialog, FormError, Select, TPipe],
  templateUrl: './table-states-clear.html',
  styleUrl: './table-states-clear.css',
})
export class TableStatesClear {
  private readonly api = inject(TableStatesApi);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  /** The working group. */
  readonly groupId = input.required<string>();
  /** The places the user may clean (label already shown to the user). */
  readonly places = input.required<readonly SelectOption[]>();
  /** The place the page is filtered by, chosen at the start when there is one. */
  readonly preselected = input('');
  /** Emitted after the checks were deleted, or after an interrupted clean-up (it may have deleted some). */
  readonly cleared = output<void>();

  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  /** Message of the last failure, `null` when none. */
  protected readonly failure = signal<string | null>(null);
  protected readonly choice = linkedSignal(() => this.preselected());
  protected readonly placeName = computed(
    () => this.places().find((place) => place.value === this.choice())?.label ?? null,
  );

  protected openDialog(): void {
    this.choice.set(this.preselected());
    this.failure.set(null);
    this.open.set(true);
  }

  /** Deletes the checks of the chosen place; the dialog stays open on a failure. */
  protected async confirm(): Promise<void> {
    const name = this.placeName();
    // Guards a second submit that arrives before the zoneless render disables the button.
    if (this.busy() || name === null) {
      return;
    }
    const placeId = this.choice();
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.api.clear(this.groupId(), placeId);
      this.open.set(false);
      this.toast.success(this.i18n.t('TABLE_STATES.CLEAR.DONE', { place: name }));
      this.cleared.emit();
    } catch (error) {
      this.failure.set(clearErrorMessage(this.i18n, error));
      if (error instanceof ApiError && error.code === 'SERVICE_UNAVAILABLE') {
        // An interrupted clean-up may already have deleted part of the checks: read again.
        this.cleared.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }
}
