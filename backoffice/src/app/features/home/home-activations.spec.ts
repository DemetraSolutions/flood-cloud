import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeFigure, fakeOverview } from '../../../testing/home';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { CHART_RUNTIME } from '../../shared/ui/chart/chart-runtime';
import { HomeActivations } from './home-activations';

const URL = `${API}/v1/activations/overview`;

async function render(profile: Partial<Profile>) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([]),
      {
        provide: CHART_RUNTIME,
        useValue: async () => ({
          create: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
        }),
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'PSA', groupId: null, group: null, permissions: ['activations:read'], ...profile });
  const fixture = TestBed.createComponent(HomeActivations);
  fixture.detectChanges();
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  return { root, view };
}

describe('HomeActivations', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows a platform administrator the three periods, the charts and the latest activations', async () => {
    const { root, view } = await render({});
    expect(root.textContent).toContain('COMMON.LOADING');
    backend().expectOne(URL).flush({ data: fakeOverview() });
    await view();
    expect(root.querySelector('h2')!.textContent).toBe('HOME.ACTIVATIONS.TITLE');
    expect(root.querySelector('fc-quick-help')).not.toBeNull();
    const cards = [...root.querySelectorAll('fc-home-period-card')];
    expect(cards.map((card) => card.querySelector('h3')!.textContent)).toEqual([
      'HOME.ACTIVATIONS.CURRENT_MONTH',
      'HOME.ACTIVATIONS.LAST_MONTH',
      'HOME.ACTIVATIONS.CURRENT_YEAR',
    ]);
    expect(cards.map((card) => card.querySelector('.subtitle')!.textContent)).toEqual([
      'HOME.ACTIVATIONS.TO_DAY {"period":"dicembre 2026","day":12}',
      'novembre 2026',
      'HOME.ACTIVATIONS.TO_DATE {"period":"2026","date":"12 dicembre"}',
    ]);
    expect(cards.map((card) => card.querySelector('.reference')?.textContent?.trim())).toEqual([
      'HOME.ACTIVATIONS.COMPARED_WITH {"reference":"HOME.ACTIVATIONS.SAME_PERIOD {\\"period\\":\\"novembre 2026\\"}"}',
      undefined,
      'HOME.ACTIVATIONS.COMPARED_WITH {"reference":"HOME.ACTIVATIONS.SAME_PERIOD_YEAR {\\"period\\":\\"2025\\"}"}',
    ]);
    expect(root.querySelector('.intro')!.textContent).toContain('HOME.ACTIVATIONS.INTRO ');
    expect(root.querySelector('.generated')!.textContent!.replace(/\s/g, ' ')).toContain(
      '12 dic 2026, 10:30',
    );
    expect(root.querySelectorAll('fc-chart')).toHaveLength(4);
    expect(root.querySelectorAll('fc-home-latest-activations li')).toHaveLength(2);
    expect(root.querySelector('fc-home-latest-activations')!.textContent).toContain(
      'HOME.ACTIVATIONS.DEALER',
    );
    expect(root.querySelector('a[href="/activations/stats"]')!.textContent).toBe(
      'HOME.ACTIVATIONS.ALL_STATS',
    );
  });

  it('tells a dealer that the data are his own, and shows no dealer chart and no dealer', async () => {
    const { root, view } = await render({ role: 'D' });
    backend().expectOne(URL).flush({ data: fakeOverview({ byDealer: null }) });
    await view();
    expect(root.querySelector('.intro')!.textContent).toContain('HOME.ACTIVATIONS.INTRO_DEALER');
    expect(root.querySelectorAll('fc-chart')).toHaveLength(3);
    expect(root.querySelector('fc-home-latest-activations')!.textContent).not.toContain(
      'HOME.ACTIVATIONS.DEALER',
    );
  });

  it('has no latest list when nothing was activated recently', async () => {
    const { root, view } = await render({});
    backend().expectOne(URL).flush({ data: fakeOverview({ latest: [] }) });
    await view();
    expect(root.querySelector('fc-home-latest-activations')).toBeNull();
    expect(root.textContent).toContain('HOME.ACTIVATIONS.LATEST_NONE');
  });

  it('is empty when nothing was activated in the window', async () => {
    const { root, view } = await render({});
    const none = fakeFigure();
    backend()
      .expectOne(URL)
      .flush({
        data: fakeOverview({
          latest: [],
          month: { current: none, previousToDate: none, previous: none },
          year: { current: none, previousToDate: none, previous: none },
        }),
      });
    await view();
    expect(root.textContent).toContain('HOME.ACTIVATIONS.EMPTY');
    expect(root.querySelector('fc-home-period-card')).toBeNull();
  });

  it('fails with a retry that reads it again', async () => {
    const { root, view } = await render({});
    backend().expectOne(URL).flush(errorBody('SERVICE_UNAVAILABLE'), {
      status: 503,
      statusText: 'SERVICE_UNAVAILABLE',
    });
    await view();
    expect(root.textContent).toContain('ERRORS.API.SERVICE_UNAVAILABLE');
    root.querySelector<HTMLButtonElement>('fc-widget-card .state button')!.click();
    await view();
    backend().expectOne(URL).flush({ data: fakeOverview() });
    await view();
    expect(root.querySelectorAll('fc-home-period-card')).toHaveLength(3);
  });

  it.each([
    ['a role that is not PSA or D', { role: 'SA' as const, groupId: '665f1c2e9b1d4a0012ab34a1' }],
    ['a user without the permission', { permissions: ['profile:read'] }],
  ])('is not shown, and requests nothing, to %s', async (_name, profile) => {
    const { root } = await render(profile);
    backend().expectNone(URL);
    expect(root.querySelector('fc-widget-card')).toBeNull();
  });
});
