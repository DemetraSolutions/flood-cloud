import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import {
  DayRange,
  DEFAULT_PRESET,
  daysIn,
  Grain,
  GRAINS,
  isDay,
  isTime,
  MAX_PERIOD_DAYS,
  PERIOD_PRESETS,
  PeriodPreset,
} from './stats-period';
import { ServerPeriod, StatsFilterBody } from './stats.types';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const CARRIED = ['period', 'from', 'to', 'fromTime', 'toTime', 'places', 'vs', 'grain'] as const;
/** Whether two values are the same once written as JSON (the filters are plain data). */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Most stores one request can name. */
export const MAX_PLACES = 1000;

/** What a page of the statistics compares its period with: the previous period of the same length or the same days of the previous year (`null` for nothing). */
export type StatsReference = 'previous' | 'previousYear';

/** The choices of "Confronta con", with the value of the `vs` parameter that stands for each (`null`: no parameter). */
export const COMPARISON_CHOICES = [
  { id: 'previous', param: null, reference: 'previous' },
  { id: 'year', param: 'year', reference: 'previousYear' },
  { id: 'off', param: 'off', reference: null },
] as const;

/** A choice of "Confronta con". */
export type ComparisonChoice = (typeof COMPARISON_CHOICES)[number]['id'];

/** Why the filters cannot be sent: the period is incomplete, back to front, too long, or a time is not an hour. */
export type StatsFilterIssue = 'incomplete' | 'order' | 'tooLong' | 'time';

/** Changes to the query parameters of the filters (`null` removes one). */
type Change = Readonly<Record<string, string | null>>;

/**
 * The filters every page of the statistics shares, kept in the query parameters of the URL so they
 * survive a reload and travel with a shared link: `period` (a preset, or `custom` with `from` and
 * `to`), `fromTime` and `toTime` (`HH:MM`, optional) and `places` (ids separated by commas, none
 * meaning the whole perimeter of the user); `vs` (what the period is compared with: absent for the
 * previous period, `year` for the previous year, `off` for nothing) and `grain` (`day`, `week` or
 * `month` for a series by time, absent for the automatic one). The service of the section is provided by the shell of
 * the statistics, so it lives as long as the section and reads the group from its route.
 *
 * A relative period is never turned into days here: the request carries the preset and the server
 * resolves it per store (its time zone and opening). The days it resolved come back in
 * `meta.period` and are published with {@link showResolved}, for the bar to show them.
 *
 * Whatever the URL carries is validated: unknown or malformed values are ignored (or, for a
 * period that cannot be sent, reported by {@link issue}), never trusted. The perimeter itself is
 * the server's: an id that is not in it is answered with a `404`.
 */
@Injectable()
export class StatsFilters {
  private readonly router = inject(Router);
  protected readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  /** The group in the URL, `null` outside the group pages. */
  protected readonly routeGroupId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('groupId'))),
    { requireSync: true },
  );

  /** Group the statistics are about (the one in the URL). */
  readonly groupId: Signal<string | null> = this.routeGroupId;

  /**
   * What the pages in view can show of the filters: everything, the period and the stores without
   * the hours (the CRM), only the stores (the dashboard) or nothing (a page with filters of its own).
   */
  readonly scope = signal<'full' | 'period' | 'places' | 'none'>('full');

  /** Whether the page in view compares its period (it sets it): the bar then offers "Confronta con". */
  readonly comparable = signal(false);
  /** Whether the page in view has a series by day (it sets it): the bar then offers the granularity. */
  readonly grainable = signal(false);

  private readonly resolvedDays = signal<DayRange | null>(null);
  /** The days the server resolved for the period of the last answer, `null` while there are none. */
  readonly resolved = this.resolvedDays.asReadonly();

  /** The period chosen. */
  readonly preset = computed<PeriodPreset>(() => {
    const query = this.query();
    const period = PERIOD_PRESETS.find((value) => value === query.get('period'));
    if (period !== undefined) {
      return period;
    }
    return query.has('from') || query.has('to') ? 'custom' : DEFAULT_PRESET;
  });

  /** The first and last day typed in a custom period (empty when not valid). */
  readonly customFrom = computed(() => this.dayParam('from'));
  readonly customTo = computed(() => this.dayParam('to'));

  /** The days typed in a custom period, `null` while it is incomplete (or the period is relative). */
  private readonly customRange = computed<DayRange | null>(() => {
    const [from, to] = [this.customFrom(), this.customTo()];
    return this.preset() !== 'custom' || from === '' || to === '' ? null : { from, to };
  });

  /** Hours the first and last day are restricted to (empty for none). */
  readonly fromTime = computed(() => this.query().get('fromTime') ?? '');
  readonly toTime = computed(() => this.query().get('toTime') ?? '');

  /** The stores chosen: distinct valid ids, in the order of the URL (empty for the whole perimeter). */
  readonly placeIds = computed<readonly string[]>(
    () => {
      const ids = (this.query().get('places') ?? '').split(',').filter((id) => OBJECT_ID.test(id));
      return [...new Set(ids)].slice(0, MAX_PLACES);
    },
    // The same stores are the same perimeter: a change of another parameter must not look like a new one.
    { equal: sameJson },
  );

  /** What "Confronta con" is set to (the previous period when the URL says nothing or something unknown). */
  readonly comparison = computed<ComparisonChoice>(() => {
    const param = this.query().get('vs');
    return COMPARISON_CHOICES.find((choice) => choice.param === param)?.id ?? 'previous';
  });

  /** The reference the period is compared with, `null` when the comparison is off. */
  readonly reference = computed<StatsReference | null>(
    () => COMPARISON_CHOICES.find((choice) => choice.id === this.comparison())!.reference,
  );

  /** The granularity the user chose for a series by time, `null` for the automatic one. */
  readonly grain = computed<Grain | null>(
    () => GRAINS.find((grain) => grain === this.query().get('grain')) ?? null,
  );

  /** The parameters of the filters that follow the user from one page of the section to another (not the tab). */
  readonly carried = computed<Record<string, string>>(() => {
    const query = this.query();
    return Object.fromEntries(
      CARRIED.flatMap((name) => {
        const value = query.get(name);
        return value === null ? [] : [[name, value]];
      }),
    );
  });

  /** What stops the filters from being sent, `null` when they are fine (or the page ignores them). */
  readonly issue = computed<StatsFilterIssue | null>(() => {
    const scope = this.scope();
    if (scope !== 'full' && scope !== 'period') {
      return null;
    }
    const times = [this.fromTime(), this.toTime()];
    if (scope === 'full' && times.some((time) => time !== '' && !isTime(time))) {
      return 'time';
    }
    if (this.preset() !== 'custom') {
      return null;
    }
    const range = this.customRange();
    if (range === null) {
      return 'incomplete';
    }
    if (range.from > range.to) {
      return 'order';
    }
    return daysIn(range) > MAX_PERIOD_DAYS ? 'tooLong' : null;
  });

  /** The filters as the body of a request, `null` while they are not valid. */
  readonly body = computed<StatsFilterBody | null>(
    () => {
      if (this.issue() !== null) {
        return null;
      }
      const preset = this.preset();
      return {
        ...(preset === 'custom' ? this.customRange()! : { period: preset }),
        ...(this.scope() === 'period' || this.fromTime() === ''
          ? {}
          : { fromTime: this.fromTime() }),
        ...(this.scope() === 'period' || this.toTime() === '' ? {} : { toTime: this.toTime() }),
        ...this.placesBody(),
      };
    },
    // The same filters are the same request: a change of another parameter (`heat`, `abc`…) sends nothing.
    { equal: sameJson },
  );

  /**
   * The filters of a page that fixes its own period (the dashboard): that period and the stores
   * chosen; the dates and hours of the URL do not apply.
   *
   * @param period The period of the page.
   */
  bodyFor(period: ServerPeriod): StatsFilterBody {
    return { period, ...this.placesBody() };
  }

  /**
   * Publishes the days the server resolved for the period in view (`meta.period`), or clears
   * them while a new answer is awaited.
   *
   * @param days The resolved days, `null` for none.
   */
  showResolved(days: DayRange | null): void {
    this.resolvedDays.set(days);
  }

  /**
   * Chooses a period. A relative one drops the days; `custom` starts from the days of the period
   * that was shown, so the fields are never empty.
   *
   * @param preset The period.
   */
  setPreset(preset: PeriodPreset): void {
    if (preset === 'custom') {
      const shown = this.shownDays();
      this.navigate({ period: 'custom', from: emptyAsNull(shown.from), to: emptyAsNull(shown.to) });
    } else {
      this.navigate({
        period: preset === DEFAULT_PRESET ? null : preset,
        from: null,
        to: null,
      });
    }
  }

  /**
   * Sets one end of a custom period (the filter becomes `custom`, keeping the other end shown).
   *
   * @param end Which end.
   * @param day The day `YYYY-MM-DD`, empty to clear it.
   */
  setDay(end: 'from' | 'to', day: string): void {
    const shown = this.shownDays();
    this.navigate({
      period: 'custom',
      from: emptyAsNull(end === 'from' ? day : shown.from),
      to: emptyAsNull(end === 'to' ? day : shown.to),
    });
  }

  /**
   * Sets one of the hours that restrict the period.
   *
   * @param end Which end.
   * @param time `HH:MM`, empty to clear it.
   */
  setTime(end: 'from' | 'to', time: string): void {
    this.navigate({ [end === 'from' ? 'fromTime' : 'toTime']: emptyAsNull(time) });
  }

  /**
   * Chooses the stores.
   *
   * @param ids Their ids; none means the whole perimeter.
   */
  setPlaces(ids: readonly string[]): void {
    this.navigate({ places: ids.length === 0 ? null : ids.join(',') });
  }

  /**
   * Chooses what the period is compared with.
   *
   * @param choice The choice; the previous period is the default and leaves the URL clean.
   */
  setComparison(choice: ComparisonChoice): void {
    this.navigate({ vs: COMPARISON_CHOICES.find((one) => one.id === choice)!.param });
  }

  /**
   * Chooses the granularity of a series by time.
   *
   * @param grain The granularity, `null` for the automatic one.
   */
  setGrain(grain: Grain | null): void {
    this.navigate({ grain });
  }

  /** The two days the period fields show: the custom ones (maybe empty) or those of the relative period. */
  private shownDays(): { readonly from: string; readonly to: string } {
    if (this.preset() === 'custom') {
      return { from: this.customFrom(), to: this.customTo() };
    }
    return this.resolved() ?? { from: '', to: '' };
  }

  private placesBody(): Pick<StatsFilterBody, 'places'> {
    const places = this.placeIds();
    return places.length === 0 ? {} : { places };
  }

  private dayParam(name: 'from' | 'to'): string {
    const value = this.query().get(name) ?? '';
    return isDay(value) ? value : '';
  }

  private navigate(change: Change): void {
    void this.router.navigate([], {
      queryParams: change,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}

function emptyAsNull(value: string): string | null {
  return value === '' ? null : value;
}
