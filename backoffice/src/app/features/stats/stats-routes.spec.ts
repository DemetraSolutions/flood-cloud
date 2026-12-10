import { Component, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { CanMatchFn, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { answerGuides, fakeChartRuntime, statsStreamText } from '../../../testing/stats';
import { routes } from '../../app.routes';
import { GroupFeatures } from '../../core/groups/group-features';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { AdvancedReport } from './advanced-report/advanced-report';
import { Categories } from './categories/categories';
import { Compare } from './compare/compare';
import { Channels } from './channels/channels';
import { Customers } from './customers/customers';
import { Dashboard } from './dashboard/dashboard';
import { Devices } from './devices/devices';
import { Operators } from './operators/operators';
import { Payments } from './payments/payments';
import { Sales } from './sales/sales';
import { StatsShell } from './stats-shell';
import { Tgm } from './tgm/tgm';
import { TimeSlots } from './time-slots/time-slots';
import { withGroupLookups } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const STATS = 'groups/:groupId/stats';
const ANSWER = {
  meta: {
    source: 'raw',
    timezone: 'Europe/Rome',
    um: false,
    places: [],
    range: null,
    period: { from: '2026-12-01', to: '2026-12-31' },
  },
  results: {},
};

@Component({ template: 'forbidden' })
class Forbidden {}

function statsRoute(): Route {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === STATS) {
        return item;
      }
      const found = find(item.children ?? []);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return find(routes) as Route;
}

function configure(permissions: string[], extra: Provider[] = []) {
  TestBed.configureTestingModule({
    providers: [
      ...extra,
      ...provideApiTesting(),
      // The answer is drawn: the charts need the doubles of the chart library.
      fakeChartRuntime().provider,
      {
        provide: ReferenceStore,
        useValue: { page: withGroupLookups(async () => ({ data: [], page: { limit: 100, next: null } }) )},
      },
      provideRouter([
        statsRoute(),
        { path: 'forbidden', component: Forbidden },
        { path: 'feature-disabled', component: Forbidden },
      ]),
    ],
  });
  signIn({ role: 'SA', permissions });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
}

describe('statistics route', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the shell lazily, with the dashboard first and the other pages after it', async () => {
    const route = statsRoute();
    expect(await route.loadComponent?.()).toBe(StatsShell);
    expect(route.children).toHaveLength(12);
    const [
      dashboard,
      sales,
      payments,
      devices,
      channels,
      timeSlots,
      categories,
      operators,
      customers,
      advanced,
      compare,
      tgm,
    ] = route.children!;
    expect(dashboard.path).toBe('');
    expect(dashboard.pathMatch).toBe('full');
    expect(dashboard.title).toBe('STATS.DASHBOARD.TITLE');
    expect(await dashboard.loadComponent?.()).toBe(Dashboard);
    expect(sales.path).toBe('sales');
    expect(sales.title).toBe('STATS.SALES.TITLE');
    expect(await sales.loadComponent?.()).toBe(Sales);
    expect([payments.path, payments.title]).toEqual(['payments', 'STATS.PAYMENTS.TITLE']);
    expect(await payments.loadComponent?.()).toBe(Payments);
    expect([devices.path, devices.title]).toEqual(['devices', 'STATS.DEVICES.TITLE']);
    expect(await devices.loadComponent?.()).toBe(Devices);
    expect([channels.path, channels.title]).toEqual(['channels', 'STATS.CHANNELS.TITLE']);
    expect(await channels.loadComponent?.()).toBe(Channels);
    expect([timeSlots.path, timeSlots.title]).toEqual(['time-slots', 'STATS.TIME_SLOTS.TITLE']);
    expect(await timeSlots.loadComponent?.()).toBe(TimeSlots);
    expect([categories.path, categories.title]).toEqual(['categories', 'STATS.CATEGORIES.TITLE']);
    expect(await categories.loadComponent?.()).toBe(Categories);
    expect([operators.path, operators.title]).toEqual(['operators', 'STATS.OPERATORS.TITLE']);
    expect(await operators.loadComponent?.()).toBe(Operators);
    expect([customers.path, customers.title]).toEqual(['customers', 'STATS.CUSTOMERS.TITLE']);
    expect(customers.canMatch).toBeUndefined();
    expect(await customers.loadComponent?.()).toBe(Customers);
    expect([advanced.path, advanced.title]).toEqual(['advanced-report', 'STATS.ADVANCED.TITLE']);
    expect(await advanced.loadComponent?.()).toBe(AdvancedReport);
    expect([compare.path, compare.title]).toEqual(['compare', 'STATS.COMPARE.TITLE']);
    expect(await compare.loadComponent?.()).toBe(Compare);
    expect([tgm.path, tgm.title]).toEqual(['tgm', 'STATS.TGM.TITLE']);
    expect(tgm.canMatch).toHaveLength(1);
    expect(await tgm.loadComponent?.()).toBe(Tgm);
  });

  it('opens the tobaccos, games and monopoly page only for the groups with that module', async () => {
    const tgm = statsRoute().children!.find((child) => child.path === 'tgm')!;
    const segments = ['tgm'].map((part) => new UrlSegment(part, {}));
    const run = async (on: boolean) => {
      TestBed.resetTestingModule();
      configure(
        ['stats:read'],
        [{ provide: GroupFeatures, useValue: { isEnabledFor: async () => on } }],
      );
      const [guard] = tgm.canMatch as CanMatchFn[];
      return TestBed.runInInjectionContext(() => guard(tgm, segments, {} as never));
    };
    expect(await run(true)).toBe(true);
    const denied = await run(false);
    expect(TestBed.inject(Router).serializeUrl(denied as UrlTree)).toBe('/feature-disabled');
  });

  it('matches only with stats:read, sending the others to /forbidden', async () => {
    const route = statsRoute();
    const segments = ['groups', GROUP, 'stats'].map((part) => new UrlSegment(part, {}));
    const run = async (permissions: string[]) => {
      TestBed.resetTestingModule();
      configure(permissions);
      const [guard] = route.canMatch as CanMatchFn[];
      return TestBed.runInInjectionContext(() => guard(route, segments, {} as never));
    };
    expect(await run(['stats:read'])).toBe(true);
    const denied = await run(['places:read']);
    expect(denied).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(denied as UrlTree)).toBe('/forbidden');
  });

  it('shows the section to who holds stats:read', async () => {
    configure(['stats:read']);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${GROUP}/stats?vs=off`);
    harness.fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.fixture.detectChanges();
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(TestBed.inject(Title).getTitle()).toBe('STATS.DASHBOARD.TITLE');
    expect(root.querySelector('h1')!.textContent).toBe('STATS.TITLE');
    expect(root.querySelector('fc-stats-dashboard')).not.toBeNull();
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
    answerGuides();
    backend()
      .expectOne(`${API}/v1/groups/${GROUP}/stats/query/stream`)
      .flush(statsStreamText(ANSWER));
    backend().verify();
  });

  it('sends who lacks stats:read to /forbidden', async () => {
    configure(['places:read']);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${GROUP}/stats`);
    expect(TestBed.inject(Router).url).toBe('/forbidden');
    expect((harness.fixture.nativeElement as HTMLElement).textContent).toContain('forbidden');
    backend().verify();
  });
});
