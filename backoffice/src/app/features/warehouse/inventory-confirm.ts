import { Component, computed, effect, inject, input, linkedSignal, model, output, signal, untracked } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { DASH, formatAmount, formatQuantity } from '../documents/documents-format';
import { InventoryApi } from './inventory-api';
import { inventoryFailure } from './inventory-errors';
import { ConfirmationOutcome, InventorySession, UNCOUNTED_CHOICES, UncountedChoice } from './inventory.types';
import { WriteFailure } from './warehouse-errors';

/**
 * The confirmation of an inventory session. It says what happens (a correction is written, in blocks, against the stock of
 * the moment; the counts cannot be changed any more), shows what was counted and what the corrections are worth, and
 * asks for an explicit choice for the products that were not counted (leave their stock as it is, or set it to zero): there
 * is no default. It sends the request with the version of the session in `If-Match` and an `Idempotency-Key` that stays
 * the same on a retry. A session that `failed` is resumed with the choice of the first confirmation, which cannot change.
 * The page is told what the server answered, or why it did not; after a failure it reads the session again. When the server
 * says there were too many operations (`429`) the dialog stays open with the choice made and says when to retry.
 */
@Component({
  selector: 'fc-inventory-confirm',
  imports: [Button, Dialog, FormError, Select, TPipe],
  templateUrl: './inventory-confirm.html',
  styleUrl: './inventory-confirm.css',
})
export class InventoryConfirm {
  private readonly api = inject(InventoryApi);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly session = input.required<InventorySession>();
  /** The version of the session read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** ISO 4217 code of the currency of the group. */
  readonly currency = input.required<string>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The server accepted the confirmation. */
  readonly done = output<ConfirmationOutcome>();
  /** The confirmation did not go through: why, and whether the session has to be read again. */
  readonly failed = output<WriteFailure>();

  protected readonly busy = signal(false);
  /** Why the last attempt did not go through, when the dialog stays open for another one (too many operations). */
  protected readonly retryMessage = signal<string | null>(null);
  /** A session that failed keeps the choice of its first confirmation; any other starts with none. */
  protected readonly choice = linkedSignal<InventorySession, UncountedChoice | ''>({ source: this.session, computation: (session) => session.confirmation?.uncounted ?? '' });
  protected readonly resuming = computed(() => this.session().state === 'failed');
  protected readonly options = computed<SelectOption[]>(() => UNCOUNTED_CHOICES.map((choice) => ({ value: choice, label: this.i18n.t(`WAREHOUSE.INVENTORY.CONFIRM.${choice.toUpperCase()}`) })));
  protected readonly uncounted = computed(() => {
    const { perimeter, counted } = this.session().progress;
    return perimeter === null || counted === null ? null : Math.max(0, perimeter - counted);
  });
  protected readonly counts = computed(() => {
    const { counted, withDifference, increaseValue, decreaseValue } = this.session().progress;
    const value = (amount: number | null): string => (amount === null ? DASH : formatAmount(this.i18n, amount, this.currency()));
    const quantity = (amount: number | null): string => (amount === null ? DASH : formatQuantity(this.i18n, amount));
    return {
      counted: quantity(counted),
      uncounted: quantity(this.uncounted()),
      differences: quantity(withDifference),
      increase: value(increaseValue),
      decrease: value(decreaseValue),
    };
  });

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.busy.set(false);
          this.retryMessage.set(null);
        });
      }
    });
  }

  protected onChoice(value: string): void {
    this.choice.set(value as UncountedChoice | '');
  }

  protected async confirm(): Promise<void> {
    const choice = this.choice();
    if (this.busy() || choice === '') {
      return;
    }
    this.busy.set(true);
    this.retryMessage.set(null);
    try {
      const outcome = await this.api.confirm(this.groupId(), this.session().id, choice, this.etag(), this.key.forBody({ choice, etag: this.etag() }));
      this.key.reset();
      this.open.set(false);
      this.done.emit(outcome);
    } catch (error) {
      const failure = inventoryFailure(this.i18n, error);
      if (error instanceof ApiError && error.code === 'RATE_LIMITED') {
        // Nothing was written and nothing changed: the dialog stays open with the choice made, to send the same request again.
        this.retryMessage.set(failure.message);
      } else {
        this.open.set(false);
        this.failed.emit(failure);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
