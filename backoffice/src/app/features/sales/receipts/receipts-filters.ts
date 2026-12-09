import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../../shared/util/debouncer';
import { FilterValues } from '../../documents/documents-query';
import { RECEIPT_PAYMENTS, ReceiptFilterName, ReceiptKind, receiptFiltersOf } from './receipts-query';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type ReceiptFilterChange = Readonly<Record<string, string | null>>;

/**
 * The filters of the list of the receipts or of the charges, as a search form: the period, the
 * company and the store, the operator, the way of payment, the numbers, the amounts, the table
 * and (charges only) the room, and the two states that help the invoicing. Text and amounts are
 * applied a moment after the last key; the choices at once. It only shows the values it is given
 * and says what changed: the page keeps them in the URL.
 */
@Component({
  selector: 'fc-receipts-filters',
  imports: [Checkbox, Select, TextField, TPipe],
  templateUrl: './receipts-filters.html',
  styleUrl: './receipts-filters.css',
})
export class ReceiptsFilters {
  private readonly i18n = inject(I18nService);
  private readonly debouncer = createDebouncer();

  /** The list: it decides whether the room filter exists. */
  readonly kind = input.required<ReceiptKind>();
  /** The values in force. */
  readonly values = input.required<FilterValues>();
  /** The days of the period (they show the defaults the URL does not carry). */
  readonly from = input<string | null>(null);
  readonly to = input<string | null>(null);
  /** The messages about the period and the amounts, already translated; `null` when fine. */
  readonly periodError = input<string | null>(null);
  readonly amountError = input<string | null>(null);
  readonly companyOptions = input<readonly SelectOption[] | null>(null);
  readonly placeOptions = input<readonly SelectOption[]>([]);
  /** The operators of the group; `null` when the user cannot read the users. */
  readonly operatorOptions = input<readonly SelectOption[] | null>(null);
  readonly change = output<ReceiptFilterChange>();

  private readonly allowed = computed<ReadonlySet<ReceiptFilterName>>(() => new Set(receiptFiltersOf(this.kind())));
  /** The text being typed in each field, until it is applied. */
  protected readonly drafts = linkedSignal<FilterValues, Record<string, string>>({
    source: this.values,
    computation: (values) => ({ ...values }),
  });
  protected readonly paymentOptions = computed<SelectOption[]>(() =>
    RECEIPT_PAYMENTS.map((payment) => ({ value: payment, label: this.i18n.t(`SALES.RECEIPTS.PAYMENT.${payment.toUpperCase()}`) })),
  );

  protected has(name: ReceiptFilterName): boolean {
    return this.allowed().has(name);
  }

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  protected draft(name: string): string {
    return this.drafts()[name] ?? '';
  }

  /** A choice or a date: applied at once. */
  protected choose(name: string, value: string): void {
    this.change.emit({ [name]: value === '' ? null : value });
  }

  /** A text: applied a moment after the last key. */
  protected type(name: string, text: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [name]: text }));
    this.debouncer.schedule(() => {
      const trimmed = text.trim();
      this.change.emit({ [name]: trimmed === '' ? null : trimmed });
    });
  }

  /** A check box: on is `true`, off removes the filter. */
  protected toggle(name: string, on: boolean): void {
    this.change.emit({ [name]: on ? 'true' : null });
  }
}
