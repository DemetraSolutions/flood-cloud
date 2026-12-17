import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { backend, provideApiTesting } from '../../../testing/api';
import {
  compareAnswer,
  compareResult,
  fakeChartRuntime,
  answerGuides,
  statsStreamText,
  STATS_COMPARE_URL,
  STATS_CURRENCIES_URL,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
} from '../../../testing/stats';
import { ReferenceStore } from '../../core/reference/reference-store';
import { DASHBOARD_VIEWS } from '../stats/dashboard/dashboard-views';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Role } from '../../core/session/session.types';
import { RELEASES } from '../releases/releases.data';
import { Home } from './home';
import { withGroupLookups } from '../../../testing/reference';

async function render(role: Role | null) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  if (role !== null) {
    signIn({ role });
  }
  const fixture = TestBed.createComponent(Home);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('Home', () => {
  it.each(['PSA', 'D'] as const)('shows the latest release to %s', async (role) => {
    const root = await render(role);
    expect(root.querySelector('h1')?.textContent).toBe('HOME.TITLE');
    expect(root.querySelector('h2')?.textContent).toBe('RELEASES.LATEST');
    const cards = root.querySelectorAll('fc-release-notes');
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector('[role=heading]')?.id).toBe(`release-${RELEASES[0].version}`);
    expect(cards[0].querySelector('[role=heading]')?.getAttribute('aria-level')).toBe('3');
    expect(cards[0].querySelectorAll('li')).toHaveLength(
      RELEASES[0].features.length + RELEASES[0].fixes.length,
    );
    expect(root.querySelector('a[href="/releases"]')?.textContent).toBe('RELEASES.ALL');
  });

  it.each(['SA', 'CA', 'PA', 'E', null] as const)('shows no release to %s', async (role) => {
    const root = await render(role);
    expect(root.querySelector('h1')?.textContent).toBe('HOME.TITLE');
    expect(root.querySelector('fc-latest-release')).toBeNull();
    expect(root.textContent).not.toContain('RELEASES');
  });

  describe('boxes', () => {
    it('shows the boxes in order, each one only to who can read what it shows', async () => {
      TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
      vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
      signIn({
        role: 'PSA',
        groupId: null,
        group: null,
        permissions: ['groups:read', 'activations:read', 'activityLog:read'],
      });
      const fixture = TestBed.createComponent(Home);
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      const order = [...(fixture.nativeElement as HTMLElement).children].map((el) =>
        el.tagName.toLowerCase(),
      );
      expect(order).toEqual([
        'h1',
        'p',
        'fc-home-integrator-alert',
        'fc-home-counters',
        'fc-home-activations',
        'fc-home-recent-activity',
        'fc-latest-release',
      ]);
      const urls = backend()
        .match(() => true)
        .map((request) => request.request.url.replace(/\?.*$/, ''));
      expect(urls.sort()).toEqual([
        'https://api.test/v1/activations/overview',
        'https://api.test/v1/activity-log',
        'https://api.test/v1/home/counters',
      ]);
    });
  });

  describe('statistics dashboard', () => {
    async function open(url: string, role: Role, permissions: string[], groupId?: string | null) {
      TestBed.configureTestingModule({
        providers: [
          ...provideApiTesting(),
          fakeChartRuntime().provider,
          {
            provide: ReferenceStore,
            useValue: { page: withGroupLookups(async () => ({ data: [], page: { limit: 100, next: null } }) )},
          },
          provideRouter([{ path: '', component: Home }], withComponentInputBinding()),
        ],
      });
      vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
      signIn({ role, permissions, ...(groupId === undefined ? {} : { groupId }) });
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(url);
      const settle = async () => {
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        harness.fixture.detectChanges();
      };
      await settle();
      backend()
        .match(STATS_CURRENCIES_URL)
        .forEach((request) => request.flush({ data: [{ code: 'EUR' }] }));
      answerGuides();
      await settle();
      return harness.fixture.nativeElement as HTMLElement;
    }

    afterEach(() => {
      backend().match(STATS_QUERY_URL);
      backend().match(STATS_COMPARE_URL);
      sessionStorage.clear();
    });

    it('opens on today for a group administrator who can read the statistics', async () => {
      const root = await open('/', 'SA', ['stats:read']);
      expect(root.querySelector('h1')?.textContent).toBe('HOME.TITLE');
      expect(root.querySelector('fc-stats-dashboard')).not.toBeNull();
      expect(root.querySelector('[role=tab][aria-selected=true]')!.id).toBe(
        'stats-dashboard-tab-today',
      );
      // The period is compared with the previous one (side A is resolved by the server).
      const sent = backend().expectOne(STATS_COMPARE_URL).request;
      expect(sent.body).toEqual({
        a: { reference: 'previous' },
        b: { period: 'today' },
        queries: DASHBOARD_VIEWS.today.queries,
      });
      backend().expectNone(STATS_QUERY_URL);
      // The figures and the chart by hour of today are the view of the day in progress.
      expect(backend().expectOne(STATS_VIEW_URL).request.body).toEqual({ view: 'todayPace' });
      expect(root.querySelector('fc-today-pace')).not.toBeNull();
    });

    it('has no "Confronta con" selector: the comparison is on, with the previous period', async () => {
      const root = await open('/', 'SA', ['stats:read']);
      expect(root.querySelector('fc-stats-filter-bar')).toBeNull();
      expect(backend().expectOne(STATS_COMPARE_URL).request.body).toMatchObject({
        a: { reference: 'previous' },
      });
    });

    it('shows the big numbers of a period with their change against the previous period', async () => {
      const root = await open('/?tab=thisMonth', 'SA', ['stats:read']);
      const measures = DASHBOARD_VIEWS.thisMonth.queries.find(
        (query) => query.id === 'kpi',
      )!.measures;
      backend()
        .expectOne(STATS_COMPARE_URL)
        .flush(
          statsStreamText(
            compareAnswer(
              {
                kpi: compareResult(
                  [],
                  Object.fromEntries(measures.map((measure) => [measure, [100, 150]] as const)),
                ),
              },
              {
                a: {
                  period: { from: '2026-11-30', to: '2026-11-30' },
                  cut: '2026-11-30T14:02:00Z',
                },
              },
            ),
          ),
        );
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
      TestBed.tick();
      const change = root.querySelector('fc-stats-section dd.change')!;
      expect(change.textContent!.replace(/\s+/g, ' ').trim()).toBe('▲ +50%');
      expect(change.getAttribute('data-tone')).toBe('good');
      expect(root.querySelector('fc-stats-section dd.reference')!.textContent).toBe(
        'STATS.COMPARISON.REFERENCE',
      );
    });

    it('can still be turned off from the URL, and then asks the plain query', async () => {
      await open('/?vs=off', 'SA', ['stats:read']);
      expect(backend().expectOne(STATS_QUERY_URL).request.body).toEqual({
        period: 'today',
        queries: DASHBOARD_VIEWS.today.queries,
      });
      backend().expectNone(STATS_COMPARE_URL);
      backend().expectOne(STATS_VIEW_URL);
    });

    it('opens the tab named by the URL', async () => {
      const root = await open('/?tab=thisYear', 'SA', ['stats:read']);
      expect(root.querySelector('[role=tab][aria-selected=true]')!.id).toBe(
        'stats-dashboard-tab-thisYear',
      );
      expect(backend().expectOne(STATS_COMPARE_URL).request.body).toMatchObject({
        a: { reference: 'previous' },
        b: { period: 'thisYear' },
      });
    });

    it('is not shown without the statistics permission', async () => {
      const root = await open('/', 'SA', ['profile:read']);
      expect(root.querySelector('fc-stats-dashboard')).toBeNull();
    });

    it('is not shown while a PSA has not chosen a group', async () => {
      const root = await open('/', 'PSA', ['stats:read'], null);
      expect(root.querySelector('fc-stats-dashboard')).toBeNull();
      expect(root.querySelector('fc-latest-release')).not.toBeNull();
    });
  });
});
