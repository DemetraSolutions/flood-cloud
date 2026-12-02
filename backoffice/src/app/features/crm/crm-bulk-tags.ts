import { Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { FormError } from '../../shared/ui/form-error/form-error';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { CrmDefinitions } from './crm-definitions';
import { BulkTagged } from './crm-definitions.types';

/** Most customers one bulk tagging names (the server's limit). */
export const MAX_BULK_CUSTOMERS = 500;

/**
 * Manual tagging of the customers ticked in the directory (`crm:tag`): the user picks the manual
 * tags to add and the ones to remove, and "Applica" sends one request for all the customers
 * (up to 500). The answer is only counts: how many customers got the change, how many were not
 * found (out of the perimeter or not eligible: the same absence) and how many were left alone
 * because they would pass 50 manual tags. Automatic tags are not offered (the server refuses
 * them). A retry of the same request carries the same `Idempotency-Key`.
 */
@Component({
  selector: 'fc-crm-bulk-tags',
  imports: [Button, Checkbox, FormError, TPipe],
  templateUrl: './crm-bulk-tags.html',
  styleUrl: './crm-bulk-tags.css',
})
export class CrmBulkTags {
  private readonly definitions = inject(CrmDefinitions);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  /** The customers to tag. */
  readonly customerIds = input.required<readonly string[]>();
  /** The tagging was applied. */
  readonly tagged = output();

  protected readonly tags = this.definitions.manualTags;
  protected readonly add = signal<readonly string[]>([]);
  protected readonly remove = signal<readonly string[]>([]);
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly result = signal<BulkTagged | null>(null);

  protected readonly tooMany = computed(() => this.customerIds().length > MAX_BULK_CUSTOMERS);
  /** A tag in both lists is refused by the server: it is refused here first. */
  protected readonly overlap = computed(() => this.add().some((id) => this.remove().includes(id)));
  protected readonly ready = computed(
    () =>
      !this.tooMany() && !this.overlap() && (this.add().length > 0 || this.remove().length > 0),
  );
  protected readonly counts = computed(() => {
    const result = this.result();
    return result === null
      ? null
      : this.i18n.t('CRM.BULK.RESULT', {
          applied: result.applied,
          notFound: result.notFound,
          skipped: result.skipped,
        });
  });

  protected toggle(list: 'add' | 'remove', id: string, on: boolean): void {
    const target = list === 'add' ? this.add : this.remove;
    target.update((ids) => (on ? [...ids.filter((one) => one !== id), id] : ids.filter((one) => one !== id)));
  }

  protected async apply(): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    const body = { customerIds: this.customerIds(), add: this.add(), remove: this.remove() };
    try {
      this.result.set(
        await this.definitions.tagCustomers(
          body.customerIds,
          body.add,
          body.remove,
          this.key.forBody(body),
        ),
      );
      this.key.reset();
      this.tagged.emit();
    } catch (error) {
      this.failure.set(failureMessage(this.i18n, error));
    } finally {
      this.busy.set(false);
    }
  }
}
