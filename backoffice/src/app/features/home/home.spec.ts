import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { backend, provideApiTesting } from '../../../testing/api';
import {
  fakeChartRuntime,
  STATS_CURRENCIES_URL,
  STATS_QUERY_URL,
} from '../../../testing/stats';
import { ReferenceStore } from '../../core/reference/reference-store';
import { DASHBOARD_VIEWS } from '../stats/dashboard/dashboard-views';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Role } from '../../core/session/session.types';
import { RELEASES } from '../releases/releases.data';
import { Home } from './home';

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

  describe('statistics dashboard', () => {
    async function open(url: string, role: Role, permissions: string[], groupId?: string | null) {
      TestBed.configureTestingModule({
        providers: [
          ...provideApiTesting(),
          fakeChartRuntime().provider,
          {
            provide: ReferenceStore,
            useValue: { page: async () => ({ data: [], page: { limit: 100, next: null } }) },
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
      await settle();
      return harness.fixture.nativeElement as HTMLElement;
    }

    afterEach(() => {
      backend().match(STATS_QUERY_URL);
      sessionStorage.clear();
    });

    it('opens on today for a group administrator who can read the statistics', async () => {
      const root = await open('/', 'SA', ['stats:read']);
      expect(root.querySelector('h1')?.textContent).toBe('HOME.TITLE');
      expect(root.querySelector('fc-stats-dashboard')).not.toBeNull();
      expect(root.querySelector('[role=tab][aria-selected=true]')!.id).toBe(
        'stats-dashboard-tab-today',
      );
      const sent = backend().expectOne(STATS_QUERY_URL).request;
      expect(sent.body).toEqual({ period: 'today', queries: DASHBOARD_VIEWS.today.queries });
    });

    it('opens the tab named by the URL', async () => {
      const root = await open('/?tab=thisYear', 'SA', ['stats:read']);
      expect(root.querySelector('[role=tab][aria-selected=true]')!.id).toBe(
        'stats-dashboard-tab-thisYear',
      );
      expect(backend().expectOne(STATS_QUERY_URL).request.body).toMatchObject({
        period: 'thisYear',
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
