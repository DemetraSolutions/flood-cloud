import { Component, computed, DestroyRef, inject, input } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatsExport } from '../stats/stats-export';
import { StatsFilters } from '../stats/stats-filters';
import { injectStatsRequest } from '../stats/stats-query';
import { formatBirthday, formatDay } from './crm-format';
import { CrmState } from './crm-state';
import { CrmBirthday, CrmBirthdaysAnswer } from './crm.types';
import { StatsGuide } from '../stats/stats-guide';

/** The days ahead the page offers (the server accepts 1 to 31). */
export const BIRTHDAY_DAYS = [7, 14, 21, 31] as const;
const DEFAULT_DAYS = 7;

/**
 * The upcoming birthdays (`groups/:groupId/crm/birthdays`): the customers of the stores in view
 * whose birthday falls in the next days (7 by default, up to 31), with the day and month only,
 * never the year. It has no period: the filter bar shows the stores alone. The list is personal
 * data of the contacts: the server answers `403` to who may not read them (the page then says so)
 * and refuses a list over 500 customers (reduce the days or the stores). "Esporta" is for who
 * holds `crm:export`.
 */
@Component({
  selector: 'fc-crm-birthdays',
  imports: [Can, CrmState, RouterLink, Select, StatsExport, StatsGuide, TPipe],
  templateUrl: './crm-birthdays.html',
  styleUrl: './crm-customers.css',
})
export class CrmBirthdays {
  protected readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Days ahead of the URL (7 when it is missing or wrong). */
  readonly days = input<string>();

  protected readonly daysValue = computed(
    () => BIRTHDAY_DAYS.find((value) => String(value) === this.days()) ?? DEFAULT_DAYS,
  );
  protected readonly daysOptions = computed<SelectOption[]>(() =>
    BIRTHDAY_DAYS.map((value) => ({
      value: String(value),
      label: this.i18n.t('CRM.BIRTHDAYS.NEXT_DAYS', { days: value }),
    })),
  );

  private readonly language = computed(() => this.i18n.language() ?? DEFAULT_LANGUAGE);
  private readonly body = computed(() => {
    const places = this.filters.placeIds();
    return { ...(places.length === 0 ? {} : { places }), days: this.daysValue() };
  });
  protected readonly stats = injectStatsRequest<CrmBirthdaysAnswer>('crm/birthdays/stream', () =>
    this.body(),
  );
  protected readonly answer = this.stats.response;
  protected readonly rows = computed(() => this.answer()?.items ?? []);
  protected readonly exportSource = computed(() =>
    this.answer() === null ? null : { query: this.body() },
  );
  protected readonly today = computed(() => {
    const answer = this.answer();
    return answer === null ? '' : formatDay(answer.today, this.language());
  });

  constructor() {
    // The birthdays have no period: the bar keeps only the stores while the page is open.
    this.filters.scope.set('places');
    inject(DestroyRef).onDestroy(() => this.filters.scope.set('period'));
  }

  protected whenOf(row: CrmBirthday): string {
    return formatBirthday(row.month, row.day, this.language());
  }

  protected inOf(row: CrmBirthday): string {
    return row.inDays === 0
      ? this.i18n.t('CRM.BIRTHDAYS.TODAY')
      : this.i18n.t('CRM.BIRTHDAYS.IN_DAYS', { days: row.inDays });
  }

  protected nameOf(row: CrmBirthday): string {
    return row.name ?? this.i18n.t('CRM.CUSTOMERS.UNNAMED');
  }

  protected cardRoute(row: CrmBirthday): string[] {
    return ['/groups', this.filters.groupId() as string, 'crm', 'customers', row.id];
  }

  protected onDays(value: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { days: value === String(DEFAULT_DAYS) ? null : value },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
