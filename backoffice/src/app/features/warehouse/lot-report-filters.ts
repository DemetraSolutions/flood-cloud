import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { LotReport, LotReportFilters } from './lot-reports.types';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type LotReportChange = Readonly<Record<string, string | null>>;

/**
 * The filters of a lot or serial report as a search form: the product and the category (when the user can read the
 * products), then what the report asks (the day the lots expire by, whether they are expired, the serial number, the lot code
 * or the serial number to trace). The texts apply on submit; the choices of a list apply at once. It only shows the values it
 * is given and says what changed: the page keeps them in the URL.
 */
@Component({
  selector: 'fc-lot-report-filters',
  imports: [Button, SearchCombobox, Select, TextField, TPipe],
  templateUrl: './lot-report-filters.html',
  styleUrl: './lot-report-filters.css',
})
export class LotReportFiltersForm {
  private readonly i18n = inject(I18nService);

  readonly report = input.required<LotReport>();
  readonly values = input.required<LotReportFilters>();
  /** The day the expiring lots look up to when none is chosen. */
  readonly defaultBefore = input('');
  /** Searches the products by name, `null` when the user cannot read them. */
  readonly productSearch = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  readonly productName = input<string | null>(null);
  /** Searches the categories by name, `null` when the user cannot read them. */
  readonly categorySearch = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  readonly categoryName = input<string | null>(null);
  /** Named so it never meets the native `change` event that rises from the inner inputs to the host. */
  readonly filtersChange = output<LotReportChange>();

  protected readonly expiredOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('WAREHOUSE.LOTS.REPORT.EXPIRED_ALL') },
    { value: 'true', label: this.i18n.t('WAREHOUSE.LOTS.REPORT.EXPIRED_ONLY') },
    { value: 'false', label: this.i18n.t('WAREHOUSE.LOTS.REPORT.EXPIRED_NOT') },
  ]);
  protected readonly zeroOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('WAREHOUSE.LOTS.REPORT.ZERO_HIDE') },
    { value: 'true', label: this.i18n.t('WAREHOUSE.LOTS.REPORT.ZERO_SHOW') },
  ]);

  /** The texts being typed; the ones in the URL until the user types. */
  protected readonly number = linkedSignal(() => this.values()['number'] ?? '');
  protected readonly lotCode = linkedSignal(() => this.values()['lotCode'] ?? '');
  protected readonly serial = linkedSignal(() => this.values()['serial'] ?? '');
  protected readonly before = linkedSignal(() => this.values()['before'] ?? this.defaultBefore());
  protected readonly expiringBefore = linkedSignal(() => this.values()['expiringBefore'] ?? '');

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  protected choose(name: string, value: string): void {
    this.filtersChange.emit({ [name]: value === '' ? null : value });
  }

  protected pickProduct(option: SearchOption | null): void {
    this.filtersChange.emit({ productId: option === null ? null : option.value });
  }

  protected pickCategory(option: SearchOption | null): void {
    this.filtersChange.emit({ categoryId: option === null ? null : option.value });
  }

  /** Applies the texts: the ones the report has, empty ones removed. */
  protected submit(event: Event): void {
    event.preventDefault();
    const trimmed = (text: string): string | null => (text.trim() === '' ? null : text.trim());
    switch (this.report()) {
      case 'lots-stock':
        this.filtersChange.emit({ expiringBefore: trimmed(this.expiringBefore()) });
        break;
      case 'lots-expiring':
        this.filtersChange.emit({ before: trimmed(this.before()) });
        break;
      case 'serials':
        this.filtersChange.emit({ number: trimmed(this.number()) });
        break;
      case 'traceability':
        // A way to search replaces the other one: a lot (with its code) or a serial number.
        this.filtersChange.emit({ lotCode: trimmed(this.lotCode()), lotId: null, serial: trimmed(this.serial()) });
        break;
    }
  }
}
