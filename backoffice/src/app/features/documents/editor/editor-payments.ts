import { Component, computed, inject, input, output } from '@angular/core';
import { FieldTree, FormField, ReadonlyFieldTree } from '@angular/forms/signals';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { fieldErrorMessage } from '../../../shared/forms/form-errors';
import { Button } from '../../../shared/ui/button/button';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { formatAmount } from '../documents-format';
import { PaymentModel } from './editor-model';
import { MAX_PAYMENTS, PAYMENT_CONDITIONS, PAYMENT_METHODS } from './editor-rules';
import { PreviewInvoice } from './editor.types';

/**
 * The payments of a document. For an invoice they are required and must add up exactly to the
 * amount due (the total, or the total less the tax with split payment): the amount due and the
 * problems come from the server's preview and the form shows them as the user types, so the
 * invoice is never refused for a payment the user could not see. A payment with no amount takes
 * what the others leave. The IBAN is one of the banks of the company, when the user may read them.
 */
@Component({
  selector: 'fc-editor-payments',
  imports: [Button, FormField, Select, TextField, TPipe],
  templateUrl: './editor-payments.html',
  styleUrl: './editor-payments.css',
  host: { '(input)': 'edited.emit()', '(change)': 'edited.emit()' },
})
export class EditorPayments {
  private readonly i18n = inject(I18nService);

  readonly conditions = input.required<FieldTree<string>>();
  readonly fields = input.required<FieldTree<PaymentModel[]>>();
  readonly values = input.required<readonly PaymentModel[]>();
  /** The IBANs of the company (empty when the user cannot read them: the IBAN is then not offered). */
  readonly banks = input<readonly SelectOption[]>([]);
  /** What the server said of the invoice (the amount due and the problems), `null` for other types or before the preview. */
  readonly invoice = input<PreviewInvoice | null>(null);
  /** The payments are required (an invoice). */
  readonly required = input(false);
  readonly currency = input.required<string>();

  readonly add = output<void>();
  /** The user changed something in the payments (a field, a detail added or removed). */
  readonly edited = output<void>();
  readonly remove = output<number>();

  protected readonly canAdd = computed(() => this.values().length < MAX_PAYMENTS);
  protected readonly conditionOptions = computed<SelectOption[]>(() => PAYMENT_CONDITIONS.map((code) => ({ value: code, label: this.i18n.t(`DOCUMENTS.EDITOR.CONDITION.${code}`) })));
  protected readonly methodOptions = computed<SelectOption[]>(() => PAYMENT_METHODS.map((code) => ({ value: code, label: this.i18n.t(`DOCUMENTS.EDITOR.METHOD.${code}`) })));
  protected readonly amountDue = computed(() => {
    const due = this.invoice()?.amountDue ?? null;
    return due === null ? null : formatAmount(this.i18n, due, this.currency());
  });

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected title(index: number): string {
    return this.i18n.t('DOCUMENTS.EDITOR.PAYMENT.TITLE', { position: index + 1 });
  }
}
