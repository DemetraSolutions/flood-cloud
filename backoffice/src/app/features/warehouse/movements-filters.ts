import { Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { MovementFilters } from './warehouse-query';
import { MOVEMENT_ORIGINS, MOVEMENT_TYPES, MovementType, originKey, ruleTypeOf, SetupRule, typeKey } from './warehouse.types';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type MovementFilterChange = Readonly<Record<string, string | null>>;

/** Searches by name, `null` when the user cannot read what it searches. */
type Search = ((text: string) => Promise<readonly SearchOption[]>) | null;

/**
 * The filters of the list of movements as a search form: the period, the type, the rule (only the ones that go with the
 * type), the company, the point of sale, the storage (of the point of sale chosen), the supplier, the product and the
 * origin. It only shows the values it is given and says what changed: the page keeps them in the URL. A filter whose
 * choices are not known (the rules, the companies, the suppliers, the products) is not shown.
 */
@Component({
  selector: 'fc-movements-filters',
  imports: [SearchCombobox, Select, TextField, TPipe],
  templateUrl: './movements-filters.html',
  styleUrl: './movements-filters.css',
})
export class MovementsFilters {
  private readonly i18n = inject(I18nService);

  /** The values in force. */
  readonly values = input.required<MovementFilters>();
  /** The days of the period (they show the defaults the URL does not carry). */
  readonly from = input.required<string>();
  readonly to = input.required<string>();
  /** The message about the period, already translated; `null` when it is fine. */
  readonly periodError = input<string | null>(null);
  /** The rules of the group, `null` while they are not known. */
  readonly rules = input<readonly SetupRule[] | null>(null);
  /** The companies, `null` while they are not known. */
  readonly companyOptions = input<readonly SelectOption[] | null>(null);
  readonly placeOptions = input<readonly SelectOption[]>([]);
  /** The storages of the point of sale chosen. */
  readonly storageOptions = input<readonly SelectOption[]>([]);
  readonly supplierSearch = input<Search>(null);
  readonly supplierName = input<string | null>(null);
  readonly productSearch = input<Search>(null);
  readonly productName = input<string | null>(null);
  /** Named so it never meets the native `change` event that rises from the inner inputs to the host. */
  readonly filtersChange = output<MovementFilterChange>();

  protected readonly typeOptions = computed<SelectOption[]>(() => MOVEMENT_TYPES.map((type) => ({ value: type, label: this.i18n.t(typeKey(type)) })));
  protected readonly originOptions = computed<SelectOption[]>(() => MOVEMENT_ORIGINS.map((origin) => ({ value: origin, label: this.i18n.t(originKey(origin)) })));
  /** The rules that go with the type chosen (all of them without one). */
  protected readonly ruleOptions = computed<SelectOption[] | null>(() => {
    const rules = this.rules();
    const type = this.values()['type'];
    if (rules === null) {
      return null;
    }
    const wanted = type === undefined ? null : ruleTypeOf(type as MovementType);
    return rules.filter((rule) => wanted === null || rule.type === wanted).map((rule) => ({ value: rule.id, label: rule.name }));
  });

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  /** A choice or a date: applied at once, and what depends on it is cleared. */
  protected choose(name: string, value: string): void {
    const dependent: Readonly<Record<string, readonly string[]>> = {
      type: ['ruleId'],
      companyId: ['placeId', 'storageId'],
      placeId: ['storageId'],
    };
    const change: Record<string, string | null> = { [name]: value === '' ? null : value };
    for (const other of dependent[name] ?? []) {
      if (this.values()[other] !== undefined) {
        change[other] = null;
      }
    }
    this.filtersChange.emit(change);
  }

  protected pick(name: string, option: SearchOption | null): void {
    this.filtersChange.emit({ [name]: option === null ? null : option.value });
  }
}
