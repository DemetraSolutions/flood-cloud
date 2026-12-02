import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { findControl, typeInto } from '../../../testing/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { StatsFilterBar } from './stats-filter-bar';
import { StatsFilters } from './stats-filters';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';
const BASE = `/groups/${GROUP}/stats`;

@Component({
  imports: [StatsFilterBar],
  providers: [StatsFilters],
  template: '<fc-stats-filter-bar />',
})
class Host {
  readonly filters = inject(StatsFilters);
}

interface Options {
  places?: () => Promise<unknown>;
  /** The stores never arrive (the page is never stable). */
  pending?: boolean;
  /** Path of the route of the page (without `:groupId` there is no group to list the stores of). */
  path?: string;
}

async function render(url = BASE, options: Options = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 12, 0));
  const page = vi.fn(
    options.places ??
      (async () => ({
        data: [
          { id: P1, name: 'Bar Roma' },
          { id: P2, name: 'Bar Milano' },
        ],
        page: { limit: 100, next: null },
      })),
  );
  TestBed.configureTestingModule({
    providers: [
      { provide: ReferenceStore, useValue: { page } },
      provideRouter([{ path: options.path ?? 'groups/:groupId/stats', component: Host }]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  if (options.pending === true) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.fixture.detectChanges();
  } else {
    await harness.fixture.whenStable();
  }
  const root = harness.fixture.nativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  return {
    harness,
    filters: host.filters,
    page,
    root,
    fixture: harness.fixture,
    query: () => router.parseUrl(router.url).queryParams,
    text: () => root.textContent!.replace(/\s+/g, ' ').trim(),
    button: (label: string) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!,
    async tick() {
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
    },
  };
}

async function check(
  fixture: { whenStable(): Promise<unknown> },
  box: HTMLInputElement,
  checked: boolean,
) {
  box.checked = checked;
  box.dispatchEvent(new Event('change'));
  await fixture.whenStable();
}

describe('StatsFilterBar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is a labelled form with the period select, its eight options and the current one', async () => {
    const { root, fixture } = await render();
    expect(root.querySelector('form')!.getAttribute('aria-label')).toBe('STATS.FILTER.LABEL');
    const select = findControl(fixture, 'STATS.FILTER.PERIOD') as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.textContent!.trim()])).toEqual([
      ['today', 'STATS.PERIOD.TODAY'],
      ['yesterday', 'STATS.PERIOD.YESTERDAY'],
      ['thisWeek', 'STATS.PERIOD.THISWEEK'],
      ['lastWeek', 'STATS.PERIOD.LASTWEEK'],
      ['thisMonth', 'STATS.PERIOD.THISMONTH'],
      ['previousMonth', 'STATS.PERIOD.PREVIOUSMONTH'],
      ['thisYear', 'STATS.PERIOD.THISYEAR'],
      ['custom', 'STATS.PERIOD.CUSTOM'],
    ]);
    expect(select.value).toBe('thisMonth');
  });

  it('does not submit the page', async () => {
    const { root, fixture } = await render();
    const submit = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(submit);
    await fixture.whenStable();
    expect(submit.defaultPrevented).toBe(true);
  });

  it('shows the day fields only for a custom period', async () => {
    const { root, fixture, query, filters } = await render();
    expect(root.querySelector('input[type="date"]')).toBeNull();
    filters.showResolved({ from: '2026-11-01', to: '2026-11-18' });
    await typeInto(fixture, 'STATS.FILTER.PERIOD', 'custom');
    expect(query()).toEqual({ period: 'custom', from: '2026-11-01', to: '2026-11-18' });
    expect((findControl(fixture, 'STATS.FILTER.FROM') as HTMLInputElement).value).toBe(
      '2026-11-01',
    );
    expect((findControl(fixture, 'STATS.FILTER.TO') as HTMLInputElement).value).toBe('2026-11-18');
    await typeInto(fixture, 'STATS.FILTER.PERIOD', 'yesterday');
    expect(query()).toEqual({ period: 'yesterday' });
    expect(root.querySelector('input[type="date"]')).toBeNull();
    await typeInto(fixture, 'STATS.FILTER.PERIOD', 'thisMonth');
    expect(query()).toEqual({});
  });

  it('says which days the server resolved a relative period to, not for a custom one', async () => {
    const { fixture, filters, text, query } = await render();
    expect(text()).not.toContain('STATS.FILTER.RESOLVED');
    filters.showResolved({ from: '2026-11-01', to: '2026-11-18' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text()).toContain('STATS.FILTER.RESOLVED {"from":"1 nov 2026","to":"18 nov 2026"}');
    filters.showResolved({ from: '2026-11-18', to: '2026-11-18' });
    fixture.detectChanges();
    expect(text()).toContain('STATS.FILTER.RESOLVED_DAY {"day":"18 nov 2026"}');
    await typeInto(fixture, 'STATS.FILTER.PERIOD', 'custom');
    expect(query()['period']).toBe('custom');
    expect(text()).not.toContain('STATS.FILTER.RESOLVED');
  });

  it('shows only the stores for a page that fixes its own period', async () => {
    const { root, fixture, filters } = await render();
    expect(root.querySelector('select')).not.toBeNull();
    expect(root.querySelector('input[type="time"]')).not.toBeNull();
    filters.scope.set('places');
    fixture.detectChanges();
    expect(root.querySelector('select')).toBeNull();
    expect(root.querySelector('input[type="time"]')).toBeNull();
    expect(root.querySelector('details.places')).not.toBeNull();
  });

  describe('the comparison and the granularity', () => {
    async function pick(
      fixture: { whenStable(): Promise<unknown>; detectChanges(): void },
      label: string,
      value: string,
    ) {
      const select = findControl(fixture as never, label) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('offers what to compare with only to the pages that compare, the previous period being the choice', async () => {
      const { root, fixture, filters } = await render();
      expect(root.textContent).not.toContain('STATS.FILTER.COMPARE');
      filters.comparable.set(true);
      fixture.detectChanges();
      const select = findControl(fixture, 'STATS.FILTER.COMPARE') as HTMLSelectElement;
      expect([...select.options].map((o) => [o.value, o.textContent!.trim()])).toEqual([
        ['previous', 'STATS.FILTER.COMPARE_PREVIOUS'],
        ['year', 'STATS.FILTER.COMPARE_YEAR'],
        ['off', 'STATS.FILTER.COMPARE_OFF'],
      ]);
      expect(select.value).toBe('previous');
    });

    it('writes the choice to the URL and clears it for the previous period', async () => {
      const { fixture, filters, query } = await render();
      filters.comparable.set(true);
      fixture.detectChanges();
      await pick(fixture, 'STATS.FILTER.COMPARE', 'year');
      expect(query()).toEqual({ vs: 'year' });
      expect(filters.reference()).toBe('previousYear');
      await pick(fixture, 'STATS.FILTER.COMPARE', 'off');
      expect(query()).toEqual({ vs: 'off' });
      expect(filters.reference()).toBeNull();
      await pick(fixture, 'STATS.FILTER.COMPARE', 'previous');
      expect(query()).toEqual({});
      expect(filters.reference()).toBe('previous');
    });

    it('does not offer it where the page fixes its own period', async () => {
      const { root, fixture, filters } = await render();
      filters.comparable.set(true);
      filters.scope.set('places');
      fixture.detectChanges();
      expect(root.textContent).not.toContain('STATS.FILTER.COMPARE');
    });

    it('offers the granularity of a series by time, automatic first, and writes it to the URL', async () => {
      const { root, fixture, filters, query } = await render();
      expect(root.textContent).not.toContain('STATS.FILTER.GRAIN');
      filters.grainable.set(true);
      fixture.detectChanges();
      const select = findControl(fixture, 'STATS.FILTER.GRAIN') as HTMLSelectElement;
      expect([...select.options].map((o) => [o.value, o.textContent!.trim()])).toEqual([
        ['', 'STATS.FILTER.GRAIN_AUTO'],
        ['day', 'STATS.FILTER.GRAIN_DAY'],
        ['week', 'STATS.FILTER.GRAIN_WEEK'],
        ['month', 'STATS.FILTER.GRAIN_MONTH'],
      ]);
      await pick(fixture, 'STATS.FILTER.GRAIN', 'week');
      expect(query()).toEqual({ grain: 'week' });
      expect(filters.grain()).toBe('week');
      await pick(fixture, 'STATS.FILTER.GRAIN', '');
      expect(query()).toEqual({});
      expect(filters.grain()).toBeNull();
    });
  });

  it('shows the period and the stores, but not the hours, for a page that has no hours (the CRM)', async () => {
    const { root, fixture, filters, text } = await render(`${BASE}?fromTime=25:00`);
    expect(root.querySelector('input[type="time"]')).not.toBeNull();
    expect(text()).toContain('STATS.ISSUE.TIME');
    filters.scope.set('period');
    fixture.detectChanges();
    expect(root.querySelector('select')).not.toBeNull();
    expect(root.querySelector('input[type="time"]')).toBeNull();
    expect(root.querySelector('details.places')).not.toBeNull();
    expect(text()).not.toContain('STATS.ISSUE.TIME');
  });

  it('shows the days of a custom period, and its issue, for a page that has no hours', async () => {
    const { root, fixture, filters, text } = await render(`${BASE}?period=custom&from=2026-10-01`);
    filters.scope.set('period');
    fixture.detectChanges();
    expect(root.querySelectorAll('input[type="date"]')).toHaveLength(2);
    expect(root.querySelector('input[type="time"]')).toBeNull();
    expect(text()).toContain('STATS.ISSUE.INCOMPLETE');
  });

  it('shows nothing for a page that has filters of its own', async () => {
    const { root, fixture, filters } = await render();
    filters.scope.set('none');
    fixture.detectChanges();
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('details.places')).toBeNull();
  });

  it('typing a day changes the URL', async () => {
    const { fixture, query } = await render(`${BASE}?from=2026-10-01&to=2026-10-15`);
    await typeInto(fixture, 'STATS.FILTER.FROM', '2026-10-05');
    expect(query()).toEqual({ period: 'custom', from: '2026-10-05', to: '2026-10-15' });
    await typeInto(fixture, 'STATS.FILTER.TO', '2026-10-20');
    expect(query()).toEqual({ period: 'custom', from: '2026-10-05', to: '2026-10-20' });
  });

  it('typing the hours changes the URL and emptying them removes the parameters', async () => {
    const { fixture, query } = await render(`${BASE}?fromTime=08:00`);
    expect((findControl(fixture, 'STATS.FILTER.FROM_TIME') as HTMLInputElement).value).toBe(
      '08:00',
    );
    await typeInto(fixture, 'STATS.FILTER.TO_TIME', '22:30');
    expect(query()).toEqual({ fromTime: '08:00', toTime: '22:30' });
    await typeInto(fixture, 'STATS.FILTER.FROM_TIME', '');
    expect(query()).toEqual({ toTime: '22:30' });
  });

  describe('stores', () => {
    it('lists the stores of the group in the details, none chosen', async () => {
      const { root, page, text } = await render();
      expect(page).toHaveBeenCalledWith(GROUP, 'places', { limit: 100, cursor: null });
      const details = root.querySelector('details')!;
      expect(details.querySelector('summary')!.textContent).toContain('STATS.FILTER.PLACES');
      expect(details.querySelector('.summary-text')!.textContent).toBe('STATS.FILTER.ALL_PLACES');
      expect([...details.querySelectorAll('li label')].map((l) => l.textContent!.trim())).toEqual([
        'Bar Roma',
        'Bar Milano',
      ]);
      expect(
        [...details.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map(
          (b) => b.checked,
        ),
      ).toEqual([false, false]);
      // With nothing chosen there is no "all" button (the first button would be only the retry one).
      expect(details.querySelector('button')).toBeNull();
      expect(text()).not.toContain('COMMON.RETRY');
    });

    it('choosing and clearing stores writes the URL and the summary', async () => {
      const { root, fixture, query, button, tick } = await render();
      await check(fixture, findControl(fixture, 'Bar Roma') as HTMLInputElement, true);
      await tick();
      expect(query()).toEqual({ places: P1 });
      expect(root.querySelector('.summary-text')!.textContent).toBe(
        'STATS.FILTER.PLACES_CHOSEN {"count":1}',
      );
      await check(fixture, findControl(fixture, 'Bar Milano') as HTMLInputElement, true);
      await tick();
      expect(query()).toEqual({ places: `${P1},${P2}` });
      expect(root.querySelector('.summary-text')!.textContent).toBe(
        'STATS.FILTER.PLACES_CHOSEN {"count":2}',
      );
      await check(fixture, findControl(fixture, 'Bar Roma') as HTMLInputElement, false);
      await tick();
      expect(query()).toEqual({ places: P2 });
      expect((findControl(fixture, 'Bar Roma') as HTMLInputElement).checked).toBe(false);
      expect((findControl(fixture, 'Bar Milano') as HTMLInputElement).checked).toBe(true);
      button('STATS.FILTER.ALL_PLACES').click();
      await tick();
      expect(query()).toEqual({});
      expect(root.querySelector('.summary-text')!.textContent).toBe('STATS.FILTER.ALL_PLACES');
    });

    it('shows the stores chosen in the URL as checked', async () => {
      const { fixture } = await render(`${BASE}?places=${P2}`);
      expect((findControl(fixture, 'Bar Milano') as HTMLInputElement).checked).toBe(true);
    });

    it('says it is loading while the stores are read', async () => {
      let release!: (page: unknown) => void;
      const { root, fixture } = await render(BASE, {
        pending: true,
        places: () => new Promise((resolve) => (release = resolve)),
      });
      expect(root.querySelector('[role="status"]')!.textContent).toBe('COMMON.LOADING');
      release({ data: [{ id: P1, name: 'Bar Roma' }], page: { limit: 100, next: null } });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(root.querySelector('[role="status"]')).toBeNull();
      expect(root.querySelectorAll('li')).toHaveLength(1);
    });

    it('says the stores cannot be loaded and retries', async () => {
      let fail = true;
      const { root, page, button, tick } = await render(BASE, {
        places: async () => {
          if (fail) {
            throw new Error('boom');
          }
          return { data: [{ id: P1, name: 'Bar Roma' }], page: { limit: 100, next: null } };
        },
      });
      expect(root.querySelector('[role="alert"]')!.textContent).toBe('STATS.FILTER.PLACES_ERROR');
      expect(root.querySelectorAll('li')).toHaveLength(0);
      fail = false;
      button('COMMON.RETRY').click();
      await tick();
      await tick();
      expect(page).toHaveBeenCalledTimes(2);
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(root.querySelectorAll('li')).toHaveLength(1);
    });
  });

  it('lists no stores when the route has no group', async () => {
    const { page, root } = await render('/stats', { path: 'stats' });
    expect(page).not.toHaveBeenCalled();
    expect(root.querySelectorAll('li')).toHaveLength(0);
  });

  describe('issues', () => {
    it('shows no message when the filters are fine', async () => {
      const { root } = await render();
      expect(root.querySelector('[role="alert"]')).toBeNull();
    });

    it.each([
      ['an incomplete period', '?period=custom&from=2026-10-01', 'STATS.ISSUE.INCOMPLETE'],
      ['a period back to front', '?from=2026-10-10&to=2026-10-01', 'STATS.ISSUE.ORDER'],
      ['a period too long', '?from=2025-01-01&to=2026-11-01', 'STATS.ISSUE.TOOLONG'],
      ['hours that are not hours', '?fromTime=99:99', 'STATS.ISSUE.TIME'],
    ])('says why %s cannot be sent', async (_name, query, message) => {
      const { root } = await render(`${BASE}${query}`);
      expect(root.querySelector('.issue')!.getAttribute('role')).toBe('alert');
      expect(root.querySelector('.issue')!.textContent).toBe(message);
    });
  });
});
