import { Component, computed, inject, input } from '@angular/core';
import { FieldTree, FormField, ReadonlyFieldTree } from '@angular/forms/signals';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { fieldErrorMessage } from '../../../shared/forms/form-errors';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { formatQuantity, textOrDash } from '../documents-format';
import { DocumentLine } from '../documents.types';
import { CreditRow, EditorModel } from './editor-model';
import { PreviewCredit } from './editor.types';

/**
 * What a credit note takes back from its invoice: all of it (a total note, equal to the invoice to
 * the cent) or only some lines and quantities. For each line the form shows what the invoice sold
 * and, from the preview, what the credit notes already made took back and what is left; the server
 * refuses a quantity above what the invoice sold, but a quantity above what is left only warns.
 */
@Component({
  selector: 'fc-editor-credit',
  imports: [Checkbox, FormField, Select, TextField, TPipe],
  templateUrl: './editor-credit.html',
  styleUrl: './editor-credit.css',
})
export class EditorCredit {
  private readonly i18n = inject(I18nService);

  readonly form = input.required<FieldTree<EditorModel>>();
  /** The rows of the form, one for each line of the invoice. */
  readonly rows = input.required<readonly CreditRow[]>();
  /** The lines of the invoice, as its detail shows them. */
  readonly invoiceLines = input.required<readonly DocumentLine[]>();
  /** What the invoice has credited already (from the preview), `null` before it. */
  readonly credit = input<PreviewCredit | null>(null);
  /** The invoice has more lines than the detail lists: the ones past them cannot be chosen. */
  readonly truncated = input(false);

  protected readonly modes = computed<SelectOption[]>(() => [
    { value: 'total', label: this.i18n.t('DOCUMENTS.EDITOR.CREDIT.TOTAL') },
    { value: 'partial', label: this.i18n.t('DOCUMENTS.EDITOR.CREDIT.PARTIAL') },
  ]);
  protected readonly partial = computed(() => this.form().creditMode().value() === 'partial');

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected name(row: CreditRow): string {
    const line = this.invoiceLines().find((candidate) => candidate.index === row.index);
    return textOrDash(line?.name ?? line?.code ?? null);
  }

  protected sold(row: CreditRow): string {
    return formatQuantity(this.i18n, this.invoiceLines().find((candidate) => candidate.index === row.index)?.quantity ?? null);
  }

  /** What the credit notes already made took back of the line, `null` before the preview. */
  protected left(row: CreditRow): string | null {
    const line = this.credit()?.lines.find((candidate) => candidate.index === row.index);
    return line === undefined ? null : this.i18n.t('DOCUMENTS.EDITOR.CREDIT.LEFT', { credited: formatQuantity(this.i18n, line.credited), remaining: formatQuantity(this.i18n, line.remaining) });
  }
}
