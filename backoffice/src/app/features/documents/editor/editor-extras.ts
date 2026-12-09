import { Component, inject, input } from '@angular/core';
import { FieldTree, FormField, ReadonlyFieldTree } from '@angular/forms/signals';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { fieldErrorMessage } from '../../../shared/forms/form-errors';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { EditorModel } from './editor-model';

/**
 * The transport data of a delivery note or an invoice and the purchase order (CUP, CIG) of a pro
 * forma invoice or an invoice. Each block is shown only for the types that have it; every field is
 * optional, and what is left empty is not written in the document.
 */
@Component({
  selector: 'fc-editor-extras',
  imports: [FormField, TextField, TPipe],
  templateUrl: './editor-extras.html',
  styleUrl: './editor-extras.css',
})
export class EditorExtras {
  private readonly i18n = inject(I18nService);

  readonly form = input.required<FieldTree<EditorModel>>();
  readonly transport = input(false);
  readonly purchaseOrder = input(false);

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }
}
