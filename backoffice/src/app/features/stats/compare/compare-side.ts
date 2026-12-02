import { Component, computed, inject, input, output, resource } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ReferenceStore } from '../../../core/reference/reference-store';
import { Button } from '../../../shared/ui/button/button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { loadAll } from '../../places/lookup-loader';
import { OperatorFilter } from '../operators/operator-filter';
import { Operator } from '../operators/operators-users';
import { StatsFilters } from '../stats-filters';
import { PERIOD_PRESETS, PeriodPreset } from '../stats-period';
import { CompareFilters, Side } from './compare-filters';

/**
 * The filters of one side of the comparison: its period (a preset the server resolves per store,
 * or a custom range), its stores (none means the whole perimeter of the user) and its operators.
 * Every control writes to the URL through {@link CompareFilters}; what cannot be sent is said in
 * plain words.
 */
@Component({
  selector: 'fc-stats-compare-side',
  imports: [Button, Checkbox, OperatorFilter, Select, TextField, TPipe],
  templateUrl: './compare-side.html',
  styleUrl: './compare-side.css',
})
export class CompareSide {
  private readonly filters = inject(CompareFilters);
  private readonly stats = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly store = inject(ReferenceStore);

  /** Which side this is. */
  readonly side = input.required<Side>();
  /** The operators to choose from. */
  readonly operators = input.required<readonly Operator[]>();
  /** What the list of operators is doing. */
  readonly operatorsState = input.required<'loading' | 'ready' | 'error'>();
  /** The user asks to read the operators again. */
  readonly retry = output<void>();

  protected readonly current = computed(() => this.filters.sides[this.side()]());
  protected readonly periodOptions = computed<SelectOption[]>(() =>
    PERIOD_PRESETS.map((value) => ({
      value,
      label: this.i18n.t(`STATS.PERIOD.${value.toUpperCase()}`),
    })),
  );
  protected readonly places = resource({
    params: () => this.stats.groupId()!,
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  protected readonly placeItems = computed(() =>
    this.places.hasValue() ? this.places.value() : [],
  );
  protected readonly chosenPlaces = computed(() => new Set(this.current().placeIds));
  protected readonly placesSummary = computed(() =>
    this.chosenPlaces().size === 0
      ? this.i18n.t('STATS.FILTER.ALL_PLACES')
      : this.i18n.t('STATS.FILTER.PLACES_CHOSEN', { count: this.chosenPlaces().size }),
  );

  protected onPreset(value: string): void {
    this.filters.setPreset(this.side(), value as PeriodPreset);
  }

  protected onDay(end: 'from' | 'to', day: string): void {
    this.filters.setDay(this.side(), end, day);
  }

  protected togglePlace(id: string, checked: boolean): void {
    const ids = this.current().placeIds.filter((one) => one !== id);
    this.filters.setPlaces(this.side(), checked ? [...ids, id] : ids);
  }

  protected clearPlaces(): void {
    this.filters.setPlaces(this.side(), []);
  }

  protected pickOperators(ids: readonly string[]): void {
    this.filters.setOperators(this.side(), ids);
  }
}
