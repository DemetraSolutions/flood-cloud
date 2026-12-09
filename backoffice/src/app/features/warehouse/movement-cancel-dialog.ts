import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { WarehouseApi } from './warehouse-api';
import { cancelFailure } from './warehouse-errors';
import { MovementDetail } from './warehouse.types';

/**
 * The confirmation of the cancellation of a manual movement. It says what happens (the stock does not go back by
 * erasing the movement: a reversal is written, linked to it, and the movement stays in the register; for a correction,
 * a transfer or a production the whole operation is canceled, never half of it), sends the request with the version
 * of the movement in `If-Match` and tells the page when it is done. It is an alert dialog (the focus starts on "Torna
 * indietro", the safe answer), locked while the request runs. After a `412`, a `409` or an uncertain outcome the page
 * reads the movement again and the dialog cannot confirm until that read ends, so a retry never carries an old version.
 */
@Component({
  selector: 'fc-movement-cancel-dialog',
  imports: [Button, Dialog, FormError, TPipe],
  templateUrl: './movement-cancel-dialog.html',
  styleUrl: './movement-cancel-dialog.css',
})
export class MovementCancelDialog {
  private readonly api = inject(WarehouseApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly movement = input.required<MovementDetail>();
  /** The version of the movement read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** The page is reading the movement. */
  readonly refreshing = input.required<boolean>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The movement was canceled. */
  readonly done = output<void>();
  /** The movement has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  /** After a failure the dialog waits for the page to read the movement again. */
  protected readonly waiting = signal(false);
  private sawRefresh = false;
  protected readonly blocked = computed(() => this.busy() || this.waiting());
  /** The movements of the operation the cancellation reaches (shown only for an operation: this one and its siblings). */
  protected readonly count = computed(() => (this.movement().siblings?.length ?? 0) + 1);
  protected readonly wholeOperation = computed(() => this.movement().operation !== null);

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => this.begin());
      }
    });
    effect(() => {
      const refreshing = this.refreshing();
      untracked(() => {
        if (!this.waiting()) {
          return;
        }
        if (refreshing) {
          this.sawRefresh = true;
        } else if (this.sawRefresh) {
          this.sawRefresh = false;
          this.waiting.set(false);
        }
      });
    });
  }

  protected async confirm(): Promise<void> {
    if (this.blocked()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.api.cancel(this.groupId(), this.movement().id, this.etag());
      this.open.set(false);
      this.done.emit();
    } catch (error) {
      const failure = cancelFailure(this.i18n, error);
      this.failure.set(failure.message);
      if (failure.reread) {
        this.sawRefresh = this.refreshing();
        this.waiting.set(true);
        this.reread.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }

  private begin(): void {
    this.busy.set(false);
    this.failure.set(null);
    this.waiting.set(false);
    this.sawRefresh = false;
  }
}
