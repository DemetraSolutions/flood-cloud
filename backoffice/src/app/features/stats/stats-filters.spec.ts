import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MAX_PLACES, StatsFilters } from './stats-filters';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';
const P3 = '665f1c2e9b1d4a0012ab3423';

@Component({ template: '' })
class Leaf {}

@Component({ imports: [RouterOutlet], providers: [StatsFilters], template: '<router-outlet />' })
class Host {
  readonly filters = inject(StatsFilters);
}

async function open(url: string) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        {
          path: 'groups/:groupId/stats',
          component: Host,
          children: [
            { path: '', component: Leaf },
            { path: 'sub', component: Leaf },
          ],
        },
      ]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  const router = TestBed.inject(Router);
  return {
    filters: host.filters,
    router,
    harness,
    query: () => router.parseUrl(router.url).queryParams,
    path: () =>
      router
        .parseUrl(router.url)
        .root.children['primary']?.segments.map((s) => s.path)
        .join('/'),
    go: (target: string) => harness.navigateByUrl(target),
    settle: () => harness.fixture.whenStable(),
  };
}

const BASE = `/groups/${GROUP}/stats`;

describe('StatsFilters', () => {
  describe('reading the URL', () => {
    it('defaults to this month, asked of the server, and reads the group from the route', async () => {
      const { filters } = await open(BASE);
      expect(filters.groupId()).toBe(GROUP);
      expect(filters.preset()).toBe('thisMonth');
      expect(filters.issue()).toBeNull();
      expect(filters.fromTime()).toBe('');
      expect(filters.toTime()).toBe('');
      expect(filters.placeIds()).toEqual([]);
      expect(filters.scope()).toBe('full');
      expect(filters.resolved()).toBeNull();
      expect(filters.body()).toEqual({ period: 'thisMonth' });
    });

    it.each([
      'today',
      'yesterday',
      'thisWeek',
      'lastWeek',
      'thisMonth',
      'previousMonth',
      'thisYear',
    ])('reads the preset %s and sends it as the period, without any date', async (period) => {
      const { filters } = await open(`${BASE}?period=${period}`);
      expect(filters.preset()).toBe(period);
      expect(filters.body()).toEqual({ period });
    });

    it('ignores an unknown period', async () => {
      const { filters } = await open(`${BASE}?period=forever`);
      expect(filters.preset()).toBe('thisMonth');
    });

    it('a relative period wins over days in the URL', async () => {
      const { filters } = await open(`${BASE}?period=today&from=2026-01-01&to=2026-01-05`);
      expect(filters.preset()).toBe('today');
      expect(filters.body()).toEqual({ period: 'today' });
    });

    it('from or to without a period make it custom and are sent as days', async () => {
      const { filters } = await open(`${BASE}?from=2026-10-01&to=2026-10-15`);
      expect(filters.preset()).toBe('custom');
      expect(filters.customFrom()).toBe('2026-10-01');
      expect(filters.customTo()).toBe('2026-10-15');
      expect(filters.body()).toEqual({ from: '2026-10-01', to: '2026-10-15' });
      expect((await open(`${BASE}?to=2026-10-15`)).filters.preset()).toBe('custom');
    });

    it('ignores days that are not real', async () => {
      const { filters } = await open(`${BASE}?period=custom&from=2026-02-30&to=nope`);
      expect(filters.customFrom()).toBe('');
      expect(filters.customTo()).toBe('');
    });

    it('reports an incomplete custom period', async () => {
      const { filters } = await open(`${BASE}?period=custom&from=2026-10-01`);
      expect(filters.issue()).toBe('incomplete');
      expect(filters.body()).toBeNull();
    });

    it('reports a period back to front', async () => {
      const { filters } = await open(`${BASE}?from=2026-10-10&to=2026-10-01`);
      expect(filters.issue()).toBe('order');
      expect(filters.body()).toBeNull();
    });

    it('accepts a year and refuses 367 days', async () => {
      const ok = await open(`${BASE}?from=2027-01-01&to=2027-12-31`);
      expect(ok.filters.issue()).toBeNull();
      const long = await open(`${BASE}?from=2026-01-01&to=2027-01-02`);
      expect(long.filters.issue()).toBe('tooLong');
    });

    it('accepts exactly 366 days', async () => {
      const { filters } = await open(`${BASE}?from=2028-01-01&to=2028-12-31`);
      expect(filters.issue()).toBeNull();
    });

    it('reports hours that are not hours', async () => {
      expect((await open(`${BASE}?fromTime=25:00`)).filters.issue()).toBe('time');
      expect((await open(`${BASE}?toTime=abc`)).filters.issue()).toBe('time');
      expect((await open(`${BASE}?toTime=abc`)).filters.body()).toBeNull();
    });

    it('reads valid hours into the body, with the period', async () => {
      const { filters } = await open(`${BASE}?fromTime=08:00&toTime=23:30`);
      expect(filters.fromTime()).toBe('08:00');
      expect(filters.toTime()).toBe('23:30');
      expect(filters.issue()).toBeNull();
      expect(filters.body()).toEqual({
        period: 'thisMonth',
        fromTime: '08:00',
        toTime: '23:30',
      });
    });

    it('includes only the hour that is set', async () => {
      expect((await open(`${BASE}?fromTime=08:00`)).filters.body()).toEqual({
        period: 'thisMonth',
        fromTime: '08:00',
      });
      expect((await open(`${BASE}?toTime=08:00`)).filters.body()).toEqual({
        period: 'thisMonth',
        toTime: '08:00',
      });
    });

    it('reads the stores: valid ids only, distinct, in order', async () => {
      const { filters } = await open(
        `${BASE}?places=${P2},nope,${P1},${P2},${P1.toUpperCase()},,12345`,
      );
      expect(filters.placeIds()).toEqual([P2, P1]);
      expect(filters.body()?.places).toEqual([P2, P1]);
    });

    it('keeps the same body and stores while the perimeter is the same, whatever else the URL says', async () => {
      const { filters, go } = await open(`${BASE}?places=${P1},${P2}&period=today`);
      const [body, places] = [filters.body(), filters.placeIds()];
      await go(`${BASE}?places=${P1},${P2}&period=today&heat=revenue`);
      expect(filters.body()).toBe(body);
      expect(filters.placeIds()).toBe(places);
      await go(`${BASE}?places=${P1}&period=today&heat=revenue`);
      expect(filters.placeIds()).toEqual([P1]);
      expect(filters.body()).not.toBe(body);
      await go(`${BASE}?places=${P1}&period=yesterday&heat=revenue`);
      expect(filters.body()?.period).toBe('yesterday');
    });

    it('keeps at most the allowed number of stores', async () => {
      const ids = Array.from({ length: MAX_PLACES + 5 }, (_, i) =>
        i.toString(16).padStart(24, '0'),
      );
      const { filters } = await open(`${BASE}?places=${ids.join(',')}`);
      expect(filters.placeIds()).toHaveLength(MAX_PLACES);
      expect(filters.placeIds()[0]).toBe(ids[0]);
    });

    it('carries its own parameters to the other pages of the section, and nothing else', async () => {
      const { filters } = await open(
        `${BASE}?period=today&fromTime=08:00&places=${P1}&tab=daily&cursor=x`,
      );
      expect(filters.carried()).toEqual({ period: 'today', fromTime: '08:00', places: P1 });
      expect((await open(BASE)).filters.carried()).toEqual({});
    });
  });

  describe('the comparison and the granularity', () => {
    it('compares with the previous period unless the URL says otherwise', async () => {
      const { filters } = await open(BASE);
      expect(filters.comparison()).toBe('previous');
      expect(filters.reference()).toBe('previous');
      expect(filters.grain()).toBeNull();
      expect(filters.comparable()).toBe(false);
      expect(filters.grainable()).toBe(false);
    });

    it.each([
      ['year', 'year', 'previousYear'],
      ['off', 'off', null],
      ['previous', 'previous', 'previous'],
      ['nonsense', 'previous', 'previous'],
    ] as const)('reads vs=%s as %s', async (vs, choice, reference) => {
      const { filters } = await open(`${BASE}?vs=${vs}`);
      expect(filters.comparison()).toBe(choice);
      expect(filters.reference()).toBe(reference);
    });

    it.each(['day', 'week', 'month'] as const)('reads grain=%s', async (grain) => {
      expect((await open(`${BASE}?grain=${grain}`)).filters.grain()).toBe(grain);
    });

    it('ignores a granularity it does not know', async () => {
      expect((await open(`${BASE}?grain=year`)).filters.grain()).toBeNull();
    });

    it('carries both parameters to the other pages', async () => {
      const { filters } = await open(`${BASE}?vs=year&grain=week&tab=daily`);
      expect(filters.carried()).toEqual({ vs: 'year', grain: 'week' });
    });

    it('writes the choice of the comparison, and nothing for the default one', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=today`);
      filters.setComparison('year');
      await settle();
      expect(query()).toEqual({ period: 'today', vs: 'year' });
      filters.setComparison('off');
      await settle();
      expect(query()).toEqual({ period: 'today', vs: 'off' });
      filters.setComparison('previous');
      await settle();
      expect(query()).toEqual({ period: 'today' });
    });

    it('writes the granularity, and nothing for the automatic one', async () => {
      const { filters, query, settle } = await open(BASE);
      filters.setGrain('month');
      await settle();
      expect(query()).toEqual({ grain: 'month' });
      filters.setGrain(null);
      await settle();
      expect(query()).toEqual({});
    });
  });

  describe('a page that fixes its own period', () => {
    it('sends that period with the stores and ignores the dates and hours of the URL', async () => {
      const { filters } = await open(`${BASE}?period=custom&from=bad&fromTime=99:99&places=${P1}`);
      expect(filters.bodyFor('lastWeek')).toEqual({ period: 'lastWeek', places: [P1] });
      expect((await open(BASE)).filters.bodyFor('today')).toEqual({ period: 'today' });
    });

    it('has no issue to report while only the stores count', async () => {
      const { filters } = await open(`${BASE}?period=custom&fromTime=99:99`);
      expect(filters.issue()).toBe('time');
      filters.scope.set('places');
      expect(filters.issue()).toBeNull();
      filters.scope.set('none');
      expect(filters.issue()).toBeNull();
    });
  });

  describe('a page that has the period and the stores but no hours (the CRM)', () => {
    it('sends the period and the stores, leaving the hours of the URL out of the body', async () => {
      const { filters } = await open(
        `${BASE}?period=lastWeek&fromTime=08:00&toTime=20:00&places=${P1}`,
      );
      filters.scope.set('period');
      expect(filters.body()).toEqual({ period: 'lastWeek', places: [P1] });
      filters.scope.set('full');
      expect(filters.body()).toEqual({
        period: 'lastWeek',
        fromTime: '08:00',
        toTime: '20:00',
        places: [P1],
      });
    });

    it('ignores hours that are not hours', async () => {
      const { filters } = await open(`${BASE}?fromTime=25:00&toTime=abc`);
      expect(filters.issue()).toBe('time');
      filters.scope.set('period');
      expect(filters.issue()).toBeNull();
      expect(filters.body()).toEqual({ period: 'thisMonth' });
    });

    it('still reports a custom period that cannot be sent', async () => {
      const { filters } = await open(`${BASE}?fromTime=99:99&period=custom&from=2026-10-01`);
      filters.scope.set('period');
      expect(filters.issue()).toBe('incomplete');
      expect(filters.body()).toBeNull();
      expect((await open(`${BASE}?from=2026-10-10&to=2026-10-01`)).filters.issue()).toBe('order');
    });

    it('sends the days of a valid custom period without the hours', async () => {
      const { filters } = await open(`${BASE}?from=2026-10-01&to=2026-10-15&fromTime=08:00`);
      filters.scope.set('period');
      expect(filters.issue()).toBeNull();
      expect(filters.body()).toEqual({ from: '2026-10-01', to: '2026-10-15' });
    });

    it('has a too long period as an issue too', async () => {
      const { filters } = await open(`${BASE}?from=2026-01-01&to=2027-01-02`);
      filters.scope.set('period');
      expect(filters.issue()).toBe('tooLong');
    });
  });

  describe('the days the server resolved', () => {
    it('are published and cleared', async () => {
      const { filters } = await open(BASE);
      filters.showResolved({ from: '2026-11-01', to: '2026-11-18' });
      expect(filters.resolved()).toEqual({ from: '2026-11-01', to: '2026-11-18' });
      filters.showResolved(null);
      expect(filters.resolved()).toBeNull();
    });
  });

  describe('writing the URL', () => {
    it('setPreset to a relative period writes it and drops the days', async () => {
      const { filters, query, settle } = await open(`${BASE}?from=2026-10-01&to=2026-10-15`);
      filters.setPreset('lastWeek');
      await settle();
      expect(query()).toEqual({ period: 'lastWeek' });
    });

    it('setPreset to the default writes no period', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=today`);
      filters.setPreset('thisMonth');
      await settle();
      expect(query()).toEqual({});
    });

    it('setPreset to custom starts from the days the server resolved', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=yesterday`);
      filters.showResolved({ from: '2026-11-17', to: '2026-11-17' });
      filters.setPreset('custom');
      await settle();
      expect(query()).toEqual({ period: 'custom', from: '2026-11-17', to: '2026-11-17' });
      expect(filters.preset()).toBe('custom');
    });

    it('setPreset to custom with no resolved days yet starts empty', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=yesterday`);
      filters.setPreset('custom');
      await settle();
      expect(query()).toEqual({ period: 'custom' });
    });

    it('setPreset to custom starts from the custom days already there, even half empty', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=custom&from=2026-10-01`);
      filters.setPreset('custom');
      await settle();
      expect(query()).toEqual({ period: 'custom', from: '2026-10-01' });
    });

    it('setDay changes one end and keeps the other one shown', async () => {
      const { filters, query, settle } = await open(`${BASE}?period=today`);
      filters.showResolved({ from: '2026-11-18', to: '2026-11-18' });
      filters.setDay('from', '2026-11-10');
      await settle();
      expect(query()).toEqual({ period: 'custom', from: '2026-11-10', to: '2026-11-18' });
      filters.setDay('to', '2026-11-12');
      await settle();
      expect(query()).toEqual({ period: 'custom', from: '2026-11-10', to: '2026-11-12' });
    });

    it('setDay with an empty day removes it', async () => {
      const { filters, query, settle } = await open(`${BASE}?from=2026-10-01&to=2026-10-15`);
      filters.setDay('to', '');
      await settle();
      expect(query()).toEqual({ period: 'custom', from: '2026-10-01' });
      expect(filters.issue()).toBe('incomplete');
      filters.setDay('from', '');
      await settle();
      expect(query()).toEqual({ period: 'custom' });
    });

    it('setTime sets and removes each hour', async () => {
      const { filters, query, settle } = await open(BASE);
      filters.setTime('from', '08:00');
      await settle();
      filters.setTime('to', '22:15');
      await settle();
      expect(query()).toEqual({ fromTime: '08:00', toTime: '22:15' });
      filters.setTime('from', '');
      await settle();
      expect(query()).toEqual({ toTime: '22:15' });
      filters.setTime('to', '');
      await settle();
      expect(query()).toEqual({});
    });

    it('setPlaces writes the list and removes it when empty', async () => {
      const { filters, query, settle } = await open(BASE);
      filters.setPlaces([P1, P3]);
      await settle();
      expect(query()).toEqual({ places: `${P1},${P3}` });
      expect(filters.placeIds()).toEqual([P1, P3]);
      filters.setPlaces([]);
      await settle();
      expect(query()).toEqual({});
    });

    it('keeps the other parameters and the page of the section, replacing the history entry', async () => {
      const { filters, query, path, settle, router } = await open(`${BASE}/sub?period=today`);
      const history = vi.spyOn(globalThis.history, 'pushState');
      filters.setPlaces([P1]);
      await settle();
      expect(path()).toBe(`groups/${GROUP}/stats/sub`);
      expect(query()).toEqual({ period: 'today', places: P1 });
      expect(router.url).toContain('/sub?');
      expect(history).not.toHaveBeenCalled();
    });
  });
});
