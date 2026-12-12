import { Component, computed, inject, input, output, viewChildren } from '@angular/core';
import { FieldTree, FormField, ReadonlyFieldTree } from '@angular/forms/signals';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { fieldErrorMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { formatAmount, formatQuantity } from '../documents/documents-format';
import { ProductInfo } from './product-info';
import { discountedPrice, firstDuplicate, LineModel, lineValue, MAX_LINES, totals } from './movement-model';

/** A choice of the search of the products for a line. */
export interface LinePick {
  /** The position of the line. */
  readonly index: number;
  /** The product chosen, `null` when the choice was cleared. */
  readonly option: SearchOption | null;
}

/** Two lines to join: the quantity of `from` is added to `into` and `from` goes away. */
export interface LineMerge {
  readonly from: number;
  readonly into: number;
}

/**
 * The lines of a movement in a form: each is a product of the warehouse (found by name, code or barcode) and a quantity;
 * with a supplier also the price, the tax rate, the three discounts (the price after them is shown, the server calculates
 * it again) and the code and name the supplier gives the article. A product written twice is pointed out and the user
 * chooses: add the quantities into the first line, or take the product off the second. The totals follow the lines.
 */
@Component({
  selector: 'fc-movement-lines',
  imports: [Button, FormField, ProductInfo, SearchCombobox, TextField, TPipe],
  templateUrl: './movement-lines.html',
  styleUrl: './movement-lines.css',
})
export class MovementLines {
  private readonly i18n = inject(I18nService);

  /** The lines of the Signal Form. */
  readonly fields = input.required<FieldTree<LineModel[]>>();
  /** The lines as the form holds them (for their identity and the product chosen). */
  readonly values = input.required<readonly LineModel[]>();
  /** Searches the products of the warehouse, `null` when the user cannot read them. */
  readonly search = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  /** The lines of a load or an unload with a supplier: price, tax, discounts and the codes of the supplier. */
  readonly pricing = input(false);
  /** The quantity is the one counted of a correction (the same product is not added up). */
  readonly counting = input(false);
  /** The text of the quantity field, already translated. */
  readonly quantityLabel = input.required<string>();
  readonly currency = input.required<string>();
  /**
   * The group, to show under each line what is known of its product (stock in the storage, sale price and costs); empty for
   * no information box.
   */
  readonly groupId = input('');
  /** The store of the movement (for the stock shown in the information box). */
  readonly placeId = input('');
  /** The storage of the movement (for the stock shown in the information box). */
  readonly storageId = input('');

  readonly add = output<void>();
  readonly remove = output<number>();
  readonly pick = output<LinePick>();
  readonly merge = output<LineMerge>();

  private readonly quantityFields = viewChildren<TextField>('quantityField');

  protected readonly canAdd = computed(() => this.values().length < MAX_LINES);
  protected readonly canRemove = computed(() => this.values().length > 1);
  protected readonly duplicate = computed(() => firstDuplicate(this.values()));
  protected readonly sum = computed(() => totals(this.values()));
  protected readonly sumQuantity = computed(() => formatQuantity(this.i18n, this.sum().quantity));
  protected readonly sumValue = computed(() => formatAmount(this.i18n, this.sum().value, this.currency()));
  protected readonly sumValueWithTax = computed(() => formatAmount(this.i18n, this.sum().valueWithTax, this.currency()));

  /**
   * Removes a line after moving the focus onto the quantity of a neighbour (the previous line, the next one for the
   * first): the focus never stays in a view that is about to be destroyed (the browser would blur its field while the
   * form no longer holds it) and is not lost on the page (WCAG 2.4.3).
   */
  protected removeAt(index: number): void {
    this.focusQuantity(index > 0 ? index - 1 : 1);
    this.remove.emit(index);
  }

  private focusQuantity(index: number): void {
    this.quantityFields()[index]?.focus();
  }

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected title(index: number): string {
    return this.i18n.t('WAREHOUSE.LINES.TITLE', { position: index + 1 });
  }

  /** The price after the discounts of a line, in words, `null` while it cannot be known. */
  protected discounted(line: LineModel): string | null {
    const price = discountedPrice(line);
    const value = lineValue(line);
    return price === null ? null : this.i18n.t('WAREHOUSE.LINES.DISCOUNTED', { price: formatAmount(this.i18n, price, this.currency()), value: value === null ? '—' : formatAmount(this.i18n, value, this.currency()) });
  }

  protected duplicateText(): string {
    const found = this.duplicate();
    return found === null ? '' : this.i18n.t(this.counting() ? 'WAREHOUSE.LINES.DUPLICATE_COUNT' : 'WAREHOUSE.LINES.DUPLICATE', { position: found.index + 1, existing: found.existing + 1 });
  }

  protected mergeDuplicate(): void {
    const found = this.duplicate();
    if (found !== null) {
      this.focusQuantity(found.existing);
      this.merge.emit({ from: found.index, into: found.existing });
    }
  }

  protected clearDuplicate(): void {
    const found = this.duplicate();
    if (found !== null) {
      this.pick.emit({ index: found.index, option: null });
    }
  }
}
