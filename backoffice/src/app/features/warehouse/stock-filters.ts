import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { StockFilters } from './stock-query';
import { STOCK_QUANTITIES, STOCK_VALUATIONS } from './stock.types';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type StockFilterChange = Readonly<Record<string, string | null>>;

/** Which report the filters are for: the current stock (quantity and valuation) or the stock at a date (the date). */
export type StockFilterMode = 'stock' | 'atDate';

/**
 * The filters of a stock report as a search form: the category (when the user can read the products), the quantity and the
 * valuation for the current stock, the date for the stock at a date, and a search text applied on submit. It only shows the
 * values it is given and says what changed: the page keeps them in the URL.
 */
@Component({
  selector: 'fc-stock-filters',
  imports: [Button, SearchCombobox, Select, TextField, TPipe],
  templateUrl: './stock-filters.html',
  styleUrl: './stock-filters.css',
})
export class StockFiltersForm {
  private readonly i18n = inject(I18nService);

  readonly values = input.required<StockFilters>();
  readonly mode = input<StockFilterMode>('stock');
  /** Searches the categories by name, `null` when the user cannot read them. */
  readonly categorySearch = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  readonly categoryName = input<string | null>(null);
  /** The message about the date, already translated. */
  readonly dateError = input<string | null>(null);
  /** Named so it never meets the native `change` event that rises from the inner inputs to the host. */
  readonly filtersChange = output<StockFilterChange>();

  protected readonly quantityOptions = computed<SelectOption[]>(() => STOCK_QUANTITIES.map((value) => ({ value, label: this.i18n.t(`WAREHOUSE.STOCK.QUANTITY.${value.toUpperCase()}`) })));
  protected readonly valuationOptions = computed<SelectOption[]>(() => STOCK_VALUATIONS.map((value) => ({ value, label: this.i18n.t(`WAREHOUSE.STOCK.VALUATION.${value.toUpperCase()}`) })));
  /** The text being typed; the one in the URL until the user types. */
  protected readonly text = linkedSignal(() => this.values()['q'] ?? '');

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  protected choose(name: string, value: string): void {
    this.filtersChange.emit({ [name]: value === '' ? null : value });
  }

  protected pickCategory(option: SearchOption | null): void {
    this.filtersChange.emit({ categoryId: option === null ? null : option.value });
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const text = this.text().trim();
    this.filtersChange.emit({ q: text === '' ? null : text });
  }
}
