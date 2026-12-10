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
import { withGroupLookups } from '../../../testing/reference';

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
        useValue: { page: withGroupLookups(async () => ({ data: [], page: { limit: 100, next: null } }) )},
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

  it('has no links between the pages: they are in the side menu', async () => {
    const { root } = await render(Probe, `/groups/${GROUP}/stats?period=today`, {
      tobaccosGamesMonopoly: true,
    });
    expect(root.querySelector('nav')).toBeNull();
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
  });
});
