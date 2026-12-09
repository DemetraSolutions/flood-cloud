import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer } from '../../shared/util/debouncer';
import { FilterValues } from './documents-query';
import { DocumentKind, ELECTRONIC_TYPES, filtersOf, FilterName, ORDER_STATUSES, SEND_STATUSES, sendStatusKey } from './documents.types';

/** A change of the filters: the value of each name changed, `null` to remove it. */
export type FilterChange = Readonly<Record<string, string | null>>;

/**
 * The closed filters of the list of a type of document (the ones the backend allows for it), as a
 * search form. Text and amounts are applied a moment after the last key; the choices at once. It
 * only shows the values it is given and says what changed: the page keeps them in the URL.
 */
@Component({
  selector: 'fc-documents-filters',
  imports: [Checkbox, SearchCombobox, Select, TextField, TPipe],
  templateUrl: './documents-filters.html',
  styleUrl: './documents-filters.css',
})
export class DocumentsFilters {
  private readonly i18n = inject(I18nService);
  private readonly debouncer = createDebouncer();

  /** The type of the list: it decides which filters exist. */
  readonly kind = input.required<DocumentKind>();
  /** The values in force, with the days of the period the page shows. */
  readonly values = input.required<FilterValues>();
  /** The days of the period (they show the defaults the URL does not carry). */
  readonly from = input<string | null>(null);
  readonly to = input<string | null>(null);
  /** The message about the period, already translated; `null` when it is fine. */
  readonly periodError = input<string | null>(null);
  readonly companyOptions = input<readonly SelectOption[] | null>(null);
  readonly placeOptions = input<readonly SelectOption[]>([]);
  /** Searches the customers (or the suppliers) by name; `null` when the user cannot read them. */
  readonly search = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  /** The name of the contact chosen. */
  readonly contactName = input<string | null>(null);
  readonly change = output<FilterChange>();

  private readonly allowed = computed<ReadonlySet<FilterName>>(() => new Set(filtersOf(this.kind())));
  /** The text being typed in each field, until it is applied. */
  protected readonly drafts = linkedSignal<FilterValues, Record<string, string>>({
    source: this.values,
    computation: (values) => ({ ...values }),
  });

  protected readonly typeOptions = computed<SelectOption[]>(() => ELECTRONIC_TYPES.map((type) => ({ value: type, label: type })));
  protected readonly statusOptions = computed<SelectOption[]>(() => SEND_STATUSES.map((status) => ({ value: status, label: this.i18n.t(sendStatusKey(status)) })));
  protected readonly invoicedOptions = computed<SelectOption[]>(() => [
    { value: 'true', label: this.i18n.t('DOCUMENTS.FILTER.INVOICED_YES') },
    { value: 'false', label: this.i18n.t('DOCUMENTS.FILTER.INVOICED_NO') },
  ]);
  protected readonly orderStatusOptions = computed<SelectOption[]>(() =>
    ORDER_STATUSES.map((status) => ({ value: String(status), label: this.i18n.t('DOCUMENTS.INDICATOR.ORDER_STATUS', { status }) })),
  );
  protected readonly contactLabel = computed(() => this.i18n.t(this.kind().counterpart === 'supplier' ? 'DOCUMENTS.FILTER.SUPPLIER' : 'DOCUMENTS.FILTER.CUSTOMER'));

  protected has(name: FilterName): boolean {
    return this.allowed().has(name);
  }

  protected value(name: string): string {
    return this.values()[name] ?? '';
  }

  protected draft(name: string): string {
    return this.drafts()[name] ?? '';
  }

  /** A choice or a date: applied at once. */
  protected choose(name: string, value: string): void {
    this.change.emit({ [name]: value === '' ? null : value });
  }

  /** A text: applied a moment after the last key. */
  protected type(name: string, text: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [name]: text }));
    this.debouncer.schedule(() => {
      const trimmed = text.trim();
      this.change.emit({ [name]: trimmed === '' ? null : trimmed });
    });
  }

  protected pick(option: SearchOption | null): void {
    this.change.emit({ contactId: option === null ? null : option.value });
  }
}
