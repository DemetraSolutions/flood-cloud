import { Component, computed, inject, input, output } from '@angular/core';
import { FieldTree, FormField, ReadonlyFieldTree } from '@angular/forms/signals';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { fieldErrorMessage } from '../../../shared/forms/form-errors';
import { Button } from '../../../shared/ui/button/button';
import { SearchCombobox, SearchOption } from '../../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { SerialList } from '../../../shared/ui/serial-list/serial-list';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { formatAmount, formatQuantity, textOrDash } from '../documents-format';
import { isLotTracked, lotOptions, ProductTracking } from '../lot-serials';
import { LineModel, loadQuantityOf } from './editor-model';
import { MAX_LINES } from './editor-rules';
import { PreviewLine } from './editor.types';

/** A choice of the search of the products for a line. */
export interface LinePick {
  /** The position of the line. */
  readonly index: number;
  /** The product chosen, `null` when the choice was cleared (the line becomes a free line). */
  readonly option: SearchOption | null;
}

/** A quantity of load typed for a line. */
export interface LoadChange {
  /** The position of the line. */
  readonly index: number;
  readonly text: string;
}

/**
 * The lines of a document in the form: each is a product of the catalog (found by name, code or
 * barcode) or a free line (a description and a VAT rate), with quantity, price (without or with
 * tax: the other one comes from the preview), discount, and what the server calculated for it.
 * An invoice of delivery notes has no lines to write: the ones the server copies are shown, read only.
 */
@Component({
  selector: 'fc-editor-lines',
  imports: [Button, FormField, SearchCombobox, Select, SerialList, TextField, TPipe],
  templateUrl: './editor-lines.html',
  styleUrl: './editor-lines.css',
})
export class EditorLines {
  private readonly i18n = inject(I18nService);

  /** The lines of the Signal Form. */
  readonly fields = input.required<FieldTree<LineModel[]>>();
  /** The lines as the form holds them (for their identity and the product chosen). */
  readonly values = input.required<readonly LineModel[]>();
  /** What the server calculated for each line, in the same order. */
  readonly calculated = input<readonly PreviewLine[]>([]);
  /** The VAT rates of the group, for the free lines. */
  readonly taxOptions = input<readonly SelectOption[]>([]);
  /** Searches the products, `null` when the user cannot read them (only free lines then). */
  readonly search = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  /** The lines are the server's (an invoice of delivery notes): shown, not written. */
  readonly readOnly = input(false);
  readonly currency = input.required<string>();
  /** The order counts in the unit of load: a line of a product also shows its quantity in that unit. */
  readonly loadUnit = input(false);
  /** The ratio of conversion of each product of the lines (`null`: it has none), by id. */
  readonly ratios = input<ReadonlyMap<string, number | null>>(new Map());
  /** How the products of the lines are tracked and their lots, by id (groups with stock tracking; empty otherwise). */
  readonly tracking = input<ReadonlyMap<string, ProductTracking>>(new Map());
  /** The tracking of the products could not be read: the lot and the serial numbers cannot be chosen. */
  readonly trackingFailed = input(false);
  /** The goods of the document go into the warehouse (a credit note): a lot must be chosen, the warehouse cannot choose it. */
  readonly load = input(false);

  readonly add = output<void>();
  readonly remove = output<number>();
  readonly pick = output<LinePick>();
  /** The user typed a quantity of load for a line. */
  readonly loadChange = output<LoadChange>();

  protected readonly canAdd = computed(() => this.values().length < MAX_LINES);
  protected readonly canRemove = computed(() => this.values().length > 1);
  protected readonly priceKinds = computed<SelectOption[]>(() => [
    { value: 'net', label: this.i18n.t('DOCUMENTS.EDITOR.LINE.NET') },
    { value: 'gross', label: this.i18n.t('DOCUMENTS.EDITOR.LINE.GROSS') },
  ]);

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected title(index: number): string {
    return this.i18n.t('DOCUMENTS.EDITOR.LINE.TITLE', { position: index + 1 });
  }

  protected calculatedOf(index: number): PreviewLine | null {
    const lines = this.calculated();
    return lines.length === this.values().length ? (lines[index] ?? null) : null;
  }

  protected money(value: number): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected quantity(value: number): string {
    return formatQuantity(this.i18n, value);
  }

  protected taxText(line: PreviewLine): string {
    return line.taxNature === null ? `${formatQuantity(this.i18n, line.taxRate)}%` : `${formatQuantity(this.i18n, line.taxRate)}% ${line.taxNature}`;
  }

  /** The ratio of the product of a line, `undefined` while it is not read, `null` when the product has none. */
  protected ratioOf(line: LineModel): number | null | undefined {
    return this.ratios().get(line.productId);
  }

  protected loadText(line: LineModel, ratio: number): string {
    return loadQuantityOf(line.qt, ratio);
  }

  /** The tracking of the product of a line, `null` for a free line, an untracked product or one not read. */
  protected trackingOf(line: LineModel): ProductTracking | null {
    const info = this.tracking().get(line.productId);
    return info === undefined || info.tracking === 'none' ? null : info;
  }

  protected lotChoices(info: ProductTracking): SelectOption[] {
    return lotOptions(this.i18n, info.lots);
  }

  protected byLot(info: ProductTracking): boolean {
    return isLotTracked(info.tracking);
  }

  /** The serial numbers the list holds go to the field of the line, which counts as touched. */
  protected setSerials(field: FieldTree<string[]>, serials: readonly string[]): void {
    field().value.set([...serials]);
    field().markAsTouched();
  }

  protected text(value: string | null): string {
    return textOrDash(value);
  }
}
