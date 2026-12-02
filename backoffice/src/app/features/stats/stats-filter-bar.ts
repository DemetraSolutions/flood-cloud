import { Component, computed, inject, resource } from '@angular/core';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { loadAll } from '../places/lookup-loader';
import { COMPARISON_CHOICES, ComparisonChoice, StatsFilters } from './stats-filters';
import { Grain, GRAINS, PERIOD_PRESETS, PeriodPreset } from './stats-period';

/**
 * The filter bar shared by every page of the statistics: period (with the presets and a custom
 * range), optional hours and the stores of the perimeter of the user (a multiple choice; none
 * means all of them). Every control writes to the URL through {@link StatsFilters}; what is not
 * valid is said in plain words under the bar. For a relative period the bar says which days the
 * server resolved it to; a page that fixes its own period (the dashboard) shows only the stores.
 * A page that compares its period also gets "Confronta con" (the previous period, the previous
 * year, nothing), and one with a series by day the granularity (day, week, month).
 */
@Component({
  selector: 'fc-stats-filter-bar',
  imports: [Button, Checkbox, Select, TextField, TPipe],
  templateUrl: './stats-filter-bar.html',
  styleUrl: './stats-filter-bar.css',
})
export class StatsFilterBar {
  protected readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly store = inject(ReferenceStore);

  protected readonly periodOptions = computed<SelectOption[]>(() =>
    PERIOD_PRESETS.map((value) => ({
      value,
      label: this.i18n.t(`STATS.PERIOD.${value.toUpperCase()}`),
    })),
  );

  protected readonly comparisonOptions = computed<SelectOption[]>(() =>
    COMPARISON_CHOICES.map(({ id }) => ({
      value: id,
      label: this.i18n.t(`STATS.FILTER.COMPARE_${id.toUpperCase()}`),
    })),
  );

  /** The granularities, the automatic one first (it is the empty value). */
  protected readonly grainOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('STATS.FILTER.GRAIN_AUTO') },
    ...GRAINS.map((value) => ({
      value,
      label: this.i18n.t(`STATS.FILTER.GRAIN_${value.toUpperCase()}`),
    })),
  ]);

  /** The days of a relative period, as the server resolved them (empty until it answers, and for a custom one). */
  protected readonly resolvedText = computed(() => {
    const days = this.filters.resolved();
    if (days === null || this.filters.preset() === 'custom') {
      return '';
    }
    const language = this.i18n.language() ?? DEFAULT_LANGUAGE;
    const [from, to] = [days.from, days.to].map((day) =>
      formatDate(`${day}T00:00:00Z`, language, { dateStyle: 'medium', timeZone: 'UTC' }),
    );
    return from === to
      ? this.i18n.t('STATS.FILTER.RESOLVED_DAY', { day: from })
      : this.i18n.t('STATS.FILTER.RESOLVED', { from, to });
  });

  /** The stores of the perimeter of the user (the server filters them), read once per group. */
  protected readonly places = resource({
    params: () => this.filters.groupId() ?? undefined,
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  protected readonly placeItems = computed(() =>
    this.places.hasValue() ? this.places.value() : [],
  );
  protected readonly chosen = computed(() => new Set(this.filters.placeIds()));
  /** Text of the button that opens the list of stores. */
  protected readonly placesSummary = computed(() =>
    this.chosen().size === 0
      ? this.i18n.t('STATS.FILTER.ALL_PLACES')
      : this.i18n.t('STATS.FILTER.PLACES_CHOSEN', { count: this.chosen().size }),
  );

  protected onPreset(value: string): void {
    this.filters.setPreset(value as PeriodPreset);
  }

  protected onComparison(value: string): void {
    this.filters.setComparison(value as ComparisonChoice);
  }

  protected onGrain(value: string): void {
    this.filters.setGrain(value === '' ? null : (value as Grain));
  }

  protected togglePlace(id: string, checked: boolean): void {
    const ids = this.filters.placeIds().filter((one) => one !== id);
    this.filters.setPlaces(checked ? [...ids, id] : ids);
  }
}
