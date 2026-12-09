import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { FilterValues } from '../documents/documents-query';
import { PosFilterName } from './pos-records-query';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type PosFilterChange = Readonly<Record<string, string | null>>;

/**
 * The filters of the pages of the closures, shifts, work shifts and meal vouchers, as a search
 * form: the period, the company and the store and, when the page has them, the operator, the
 * state of the shift (closed or open) and the supplier of the vouchers. The supplier is applied a
 * moment after the last key, the other choices at once. It only shows the values it is given and
 * says what changed: the page keeps them in the URL.
 */
@Component({
  selector: 'fc-pos-filters',
  imports: [Select, TextField, TPipe],
  templateUrl: './pos-filters.html',
  styleUrl: './pos-filters.css',
})
export class PosFilters {
  private readonly i18n = inject(I18nService);
  private readonly debouncer = createDebouncer();

  /** The filters the page has. */
  readonly names = input.required<readonly PosFilterName[]>();
  /** The values in force. */
  readonly values = input.required<FilterValues>();
  /** The days of the period (they show the defaults the URL does not carry). */
  readonly from = input<string | null>(null);
  readonly to = input<string | null>(null);
  /** The message about the period, already translated; `null` when fine. */
  readonly periodError = input<string | null>(null);
  readonly companyOptions = input<readonly SelectOption[] | null>(null);
  readonly placeOptions = input<readonly SelectOption[]>([]);
  /** The operators of the group; `null` when the user cannot read the users. */
  readonly operatorOptions = input<readonly SelectOption[] | null>(null);
  readonly change = output<PosFilterChange>();

  /** The text being typed in the supplier field, until it is applied. */
  protected readonly supplierDraft = linkedSignal(() => this.values()['supplierId'] ?? '');
  /** The two ways to say whether a shift is over: the value `true` of `closed` and of `open` mean opposite things. */
  protected readonly stateOptions = computed<SelectOption[]>(() => {
    const closed = this.names().includes('closed');
    return [
      { value: 'true', label: this.i18n.t(closed ? 'POS.FILTER.CLOSED' : 'POS.FILTER.OPEN') },
      { value: 'false', label: this.i18n.t(closed ? 'POS.FILTER.OPEN' : 'POS.FILTER.CLOSED') },
    ];
  });
  protected readonly stateName = computed<'closed' | 'open' | null>(() => (this.names().includes('closed') ? 'closed' : this.names().includes('open') ? 'open' : null));

  protected has(name: PosFilterName): boolean {
    return this.names().includes(name);
  }

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  /** A choice or a date: applied at once. */
  protected choose(name: string, value: string): void {
    this.change.emit({ [name]: value === '' ? null : value });
  }

  /** The supplier: applied a moment after the last key. */
  protected typeSupplier(text: string): void {
    this.supplierDraft.set(text);
    this.debouncer.schedule(() => {
      const trimmed = text.trim();
      this.change.emit({ supplierId: trimmed === '' ? null : trimmed });
    });
  }
}
