import { computed, inject, Injectable, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { StatsFilterIssue } from '../stats-filters';
import { daysIn, isDay, MAX_PERIOD_DAYS, PERIOD_PRESETS, PeriodPreset } from '../stats-period';
import { StatsFilterBody } from '../stats.types';

/** The two perimeters of the comparison. */
export const SIDES = ['a', 'b'] as const;

/** A perimeter of the comparison. */
export type Side = (typeof SIDES)[number];

/** The period each side starts with: the previous month against the current one. */
export const DEFAULT_PRESETS: Readonly<Record<Side, PeriodPreset>> = {
  a: 'previousMonth',
  b: 'thisMonth',
};

const OBJECT_ID = /^[0-9a-f]{24}$/;
/** Most stores and operators a side can name. */
const MAX_IDS = 100;

/** What one side of the comparison is limited to, read from the URL. */
export interface SideFilters {
  readonly preset: PeriodPreset;
  readonly from: string;
  readonly to: string;
  readonly placeIds: readonly string[];
  readonly operatorIds: readonly string[];
  /** Why the side cannot be sent, `null` when it can. */
  readonly issue: StatsFilterIssue | null;
  /** The side as a part of the request body, `null` while it is not valid. */
  readonly body: StatsFilterBody | null;
}

/**
 * The filters of the two sides of the comparison, kept in the query parameters of the URL
 * (`aPeriod`, `aFrom`, `aTo`, `aPlaces`, `aOperators` and the same for `b`) so they survive a
 * reload and travel with a shared link. Whatever the URL carries is validated: unknown or
 * malformed values are ignored, never trusted. It is provided by the page, so it lives as long
 * as the page does.
 */
@Injectable()
export class CompareFilters {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  /** The filters of each side. */
  readonly sides: Readonly<Record<Side, Signal<SideFilters>>> = {
    a: computed(() => this.read('a')),
    b: computed(() => this.read('b')),
  };

  /** The request body of the comparison perimeters, `null` while one side is not valid. */
  readonly bodies = computed(() => {
    const [a, b] = [this.sides.a().body, this.sides.b().body];
    return a === null || b === null ? null : { a, b };
  });

  private read(side: Side): SideFilters {
    const query = this.query();
    const name = (field: string) => `${side}${field}`;
    const period = PERIOD_PRESETS.find((value) => value === query.get(name('Period')));
    const preset = period ?? DEFAULT_PRESETS[side];
    const day = (field: string) => {
      const value = query.get(name(field)) ?? '';
      return isDay(value) ? value : '';
    };
    const [from, to] = [day('From'), day('To')];
    const ids = (field: string) =>
      [
        ...new Set((query.get(name(field)) ?? '').split(',').filter((id) => OBJECT_ID.test(id))),
      ].slice(0, MAX_IDS);
    const [placeIds, operatorIds] = [ids('Places'), ids('Operators')];
    const issue = preset === 'custom' ? this.issueOf({ from, to }) : null;
    return {
      preset,
      from,
      to,
      placeIds,
      operatorIds,
      issue,
      body:
        issue !== null
          ? null
          : {
              ...(preset === 'custom' ? { from, to } : { period: preset }),
              ...(placeIds.length === 0 ? {} : { places: placeIds }),
              ...(operatorIds.length === 0 ? {} : { filters: { operators: operatorIds } }),
            },
    };
  }

  private issueOf(range: { readonly from: string; readonly to: string }): StatsFilterIssue | null {
    if (range.from === '' || range.to === '') {
      return 'incomplete';
    }
    if (range.from > range.to) {
      return 'order';
    }
    return daysIn(range) > MAX_PERIOD_DAYS ? 'tooLong' : null;
  }

  /** Chooses the period of a side; a custom period starts empty. */
  setPreset(side: Side, preset: PeriodPreset): void {
    this.navigate({ [`${side}Period`]: preset === DEFAULT_PRESETS[side] ? null : preset });
  }

  /** Sets one end of the custom period of a side (empty clears it). */
  setDay(side: Side, end: 'from' | 'to', day: string): void {
    this.navigate({
      [`${side}Period`]: 'custom',
      [`${side}${end === 'from' ? 'From' : 'To'}`]: day === '' ? null : day,
    });
  }

  /** Chooses the stores of a side (none means the whole perimeter of the user). */
  setPlaces(side: Side, ids: readonly string[]): void {
    this.navigate({ [`${side}Places`]: ids.length === 0 ? null : ids.join(',') });
  }

  /** Chooses the operators of a side (none means all of them). */
  setOperators(side: Side, ids: readonly string[]): void {
    this.navigate({ [`${side}Operators`]: ids.length === 0 ? null : ids.join(',') });
  }

  private navigate(change: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
