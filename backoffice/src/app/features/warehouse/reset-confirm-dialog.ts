import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ResetApi } from './reset-api';
import { resetFailure } from './reset-errors';
import { ResetJob } from './reset.types';

/**
 * The strong confirmation of the reset of a storage. It says what is deleted (every movement of the storage and its stock,
 * for good; the costs stay), what is blocked while it lasts and that the stock at an earlier date cannot be rebuilt
 * afterwards, and asks to type the name of the storage: the button works only when it is typed exactly (the server checks it
 * again). It is an alert dialog, locked while the request runs. A retry of the same request carries the same
 * `Idempotency-Key`. The job that starts is handed to the page.
 */
@Component({
  selector: 'fc-reset-confirm-dialog',
  imports: [Button, Dialog, FormError, TextField, TPipe],
  templateUrl: './reset-confirm-dialog.html',
  styleUrl: './reset-confirm-dialog.css',
})
export class ResetConfirmDialog {
  private readonly api = inject(ResetApi);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly placeId = input.required<string>();
  readonly storageId = input.required<string>();
  /** The name of the storage, as the user knows it: what has to be typed. */
  readonly storageName = input.required<string>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The job that started. */
  readonly started = output<ResetJob>();

  protected readonly typed = signal('');
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly matches = computed(() => this.typed().trim() === this.storageName());

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.typed.set('');
          this.busy.set(false);
          this.failure.set(null);
        });
      }
    });
  }

  protected async confirm(): Promise<void> {
    if (!this.matches() || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    const body = { placeId: this.placeId(), storageId: this.storageId(), storageName: this.typed().trim() };
    try {
      const job = await this.api.create(this.groupId(), body, this.key.forBody(body));
      this.key.reset();
      this.open.set(false);
      this.started.emit(job);
    } catch (error) {
      this.failure.set(resetFailure(this.i18n, error));
    } finally {
      this.busy.set(false);
    }
  }
}
