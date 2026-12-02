import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { I18nService } from '../../core/i18n/i18n.service';
import { FeatureFlags } from '../../core/groups/feature-catalog';
import { signIn } from '../../../testing/session';
import { fakeFeatureFlags } from '../../../testing/groups';
import { ReferenceStore } from '../../core/reference/reference-store';
import { StatsFilters } from './stats-filters';
import { StatsFormat } from './stats-format';
import { StatsShell } from './stats-shell';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

@Component({ template: '<p>probe</p>' })
class Probe {
  readonly filters = inject(StatsFilters);
  readonly format = inject(StatsFormat);
}

async function render(
  child: unknown,
  url = `/groups/${GROUP}/stats`,
  features: Partial<FeatureFlags> | null = null,
) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: ReferenceStore,
        useValue: { page: async () => ({ data: [], page: { limit: 100, next: null } }) },
      },
      provideRouter([
        {
          path: 'groups/:groupId/stats',
          component: StatsShell,
          children: [{ path: '', component: child as never }],
        },
      ]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  if (features !== null) {
    signIn({ groupFeatures: fakeFeatureFlags(false, features) });
  }
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  harness.fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve, 0));
  harness.fixture.detectChanges();
  return { harness, root: harness.fixture.nativeElement as HTMLElement };
}

describe('StatsShell', () => {
  afterEach(() => {
    backend().verify();
  });

  it('shows the title, the filter bar and the page of the section', async () => {
    const { root } = await render(Probe);
    expect(root.querySelector('h1')!.textContent).toBe('STATS.TITLE');
    expect(root.querySelector('form[aria-label="STATS.FILTER.LABEL"]')).not.toBeNull();
    const section = root.querySelector('section.content')!;
    expect(section.getAttribute('aria-label')).toBe('STATS.TITLE');
    expect(section.textContent).toContain('probe');
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
  });

  it('provides the filters and the formats to the page, the same ones as the filter bar reads', async () => {
    const { harness } = await render(Probe);
    const probe = harness.fixture.debugElement.query(By.directive(Probe))
      .componentInstance as Probe;
    expect(probe.filters).toBeInstanceOf(StatsFilters);
    expect(probe.format).toBeInstanceOf(StatsFormat);
    expect(probe.filters.groupId()).toBe(GROUP);
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
    probe.filters.setPreset('today');
    await harness.fixture.whenStable();
    expect(
      (harness.fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('select')!
        .value,
    ).toBe('today');
  });

  it('links the pages of the section, the filters travelling with them but not the tab', async () => {
    const { root } = await render(Probe, `/groups/${GROUP}/stats?period=today&tab=daily`);
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('STATS.PAGES');
    const [
      dashboard,
      sales,
      payments,
      devices,
      channels,
      timeSlots,
      categories,
      operators,
      ...more
    ] = Array.from(nav.querySelectorAll('a'));
    expect(dashboard.textContent!.trim()).toBe('STATS.DASHBOARD.TITLE');
    expect(dashboard.getAttribute('href')).toBe(`/groups/${GROUP}/stats?period=today`);
    expect(dashboard.getAttribute('aria-current')).toBe('page');
    expect(sales.textContent!.trim()).toBe('STATS.SALES.TITLE');
    expect(sales.getAttribute('href')).toBe(`/groups/${GROUP}/stats/sales?period=today`);
    expect(sales.getAttribute('aria-current')).toBeNull();
    const rest = [
      [payments, 'PAYMENTS', 'payments'],
      [devices, 'DEVICES', 'devices'],
      [channels, 'CHANNELS', 'channels'],
      [timeSlots, 'TIME_SLOTS', 'time-slots'],
      [categories, 'CATEGORIES', 'categories'],
      [operators, 'OPERATORS', 'operators'],
      [more[0], 'CUSTOMERS', 'customers'],
      [more[1], 'ADVANCED', 'advanced-report'],
      [more[2], 'COMPARE', 'compare'],
    ] as const;
    for (const [link, key, path] of rest) {
      expect(link.textContent!.trim()).toBe(`STATS.${key}.TITLE`);
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/stats/${path}?period=today`);
    }
    expect(more).toHaveLength(3);
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
  });

  it('links the tobaccos, games and monopoly page only for the groups with that module', async () => {
    const { root } = await render(Probe, `/groups/${GROUP}/stats?period=today`, {
      tobaccosGamesMonopoly: true,
    });
    const links = Array.from(root.querySelectorAll('nav a'));
    expect(links).toHaveLength(12);
    expect(links[11].textContent!.trim()).toBe('STATS.TGM.TITLE');
    expect(links[11].getAttribute('href')).toBe(`/groups/${GROUP}/stats/tgm?period=today`);
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
  });
});
