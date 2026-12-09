import { Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { MovementFilters } from './warehouse-query';
import { MOVEMENT_ORIGINS, MOVEMENT_TYPES, MovementType, originKey, ruleTypeOf, SetupPlace, SetupRule, typeKey } from './warehouse.types';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type PrintFilterChange = Readonly<Record<string, string | null>>;

/** Searches by name, `null` when the user cannot read what it searches. */
type Search = ((text: string) => Promise<readonly SearchOption[]>) | null;

/**
 * The filters of the printed movements as a search form: the period (both days are required), the type, the rule (only the
 * ones that go with the type), the point of sale and its storage, the supplier, the product and the origin. The points of
 * sale and the rules come from the setup of the warehouse. It only shows the values it is given and says what changed.
 */
@Component({
  selector: 'fc-print-filters',
  imports: [SearchCombobox, Select, TextField, TPipe],
  templateUrl: './print-filters.html',
  styleUrl: './print-filters.css',
})
export class PrintFilters {
  private readonly i18n = inject(I18nService);

  readonly values = input.required<MovementFilters>();
  /** The message about the period, already translated; `null` when it is fine. */
  readonly periodError = input<string | null>(null);
  readonly places = input<readonly SetupPlace[]>([]);
  readonly rules = input<readonly SetupRule[]>([]);
  readonly supplierSearch = input<Search>(null);
  readonly supplierName = input<string | null>(null);
  readonly productSearch = input<Search>(null);
  readonly productName = input<string | null>(null);
  /** Named so it never meets the native `change` event that rises from the inner inputs to the host. */
  readonly filtersChange = output<PrintFilterChange>();

  protected readonly typeOptions = computed<SelectOption[]>(() => MOVEMENT_TYPES.map((type) => ({ value: type, label: this.i18n.t(typeKey(type)) })));
  protected readonly originOptions = computed<SelectOption[]>(() => MOVEMENT_ORIGINS.map((origin) => ({ value: origin, label: this.i18n.t(originKey(origin)) })));
  protected readonly placeOptions = computed<SelectOption[]>(() => this.places().map((place) => ({ value: place.id, label: place.name })));
  protected readonly storageOptions = computed<SelectOption[]>(() =>
    (this.places().find((place) => place.id === this.values()['placeId'])?.storages ?? []).map((storage) => ({ value: storage.id, label: storage.name })),
  );
  /** The rules that go with the type chosen (all of them without one). */
  protected readonly ruleOptions = computed<SelectOption[]>(() => {
    const type = this.values()['type'];
    const wanted = type === undefined ? null : ruleTypeOf(type as MovementType);
    return this.rules()
      .filter((rule) => wanted === null || ruleTypeOf(rule.type) === wanted)
      .map((rule) => ({ value: rule.id, label: rule.name }));
  });

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  /** A choice or a date: applied at once, and what depends on it is cleared. */
  protected choose(name: string, value: string): void {
    const dependent: Readonly<Record<string, readonly string[]>> = { type: ['ruleId'], placeId: ['storageId'] };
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
