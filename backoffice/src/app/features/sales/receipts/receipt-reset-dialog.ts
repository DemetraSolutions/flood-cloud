import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../../../shared/ui/button/button';
import { Dialog } from '../../../shared/ui/dialog/dialog';
import { FormError } from '../../../shared/ui/form-error/form-error';
import { actionFailure } from '../../documents/documents-labels';
import { SaleApi } from '../sale-api';
import { receiptLabel, SaleRow } from '../sale.types';

/**
 * The confirmation of the reset of "invoiced" on a receipt or a charge (decision 12 of
 * `doc/Tasks.md` 9-terdecies.2): it says what happens (the sale can be invoiced again; nothing else
 * changes, not even the invoice that gathered it), sends the request with the `version` of the row
 * in `If-Match` and tells the page when it is done. It is an alert dialog (the focus starts on
 * "Torna indietro"), locked while the request runs. After a `412`, a `409` or an uncertain outcome
 * the page reads the list again and the dialog cannot confirm until that read ends, so a retry
 * never carries an old version.
 */
@Component({
  selector: 'fc-receipt-reset-dialog',
  imports: [Button, Dialog, FormError, TPipe],
  templateUrl: './receipt-reset-dialog.html',
})
export class ReceiptResetDialog {
  private readonly api = inject(SaleApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** The sale, as the list read it (its `version` is the one sent). */
  readonly sale = input.required<SaleRow>();
  /** The page is reading the list. */
  readonly refreshing = input.required<boolean>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The reset was done. */
  readonly done = output<void>();
  /** The list has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  /** After a failure the dialog waits for the page to read the list again. */
  protected readonly waiting = signal(false);
  private sawRefresh = false;
  protected readonly blocked = computed(() => this.busy() || this.waiting());
  protected readonly reference = computed(() => receiptLabel(this.sale().number) || this.i18n.t('SALES.NO_NUMBER'));
  protected readonly messageKey = computed(() => `SALES.RECEIPTS.RESET.${this.sale().receiptType === 'charge' ? 'CHARGE' : 'RECEIPT'}_MESSAGE`);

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
      await this.api.resetInvoicing(this.groupId(), this.sale().id, this.sale().version);
      this.open.set(false);
      this.done.emit();
    } catch (error) {
      const failure = actionFailure(this.i18n, error);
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
