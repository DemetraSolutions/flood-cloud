import { ComponentFixture, TestBed } from '@angular/core/testing';
import { fakeOverview } from '../../../testing/home';
import { I18nService } from '../../core/i18n/i18n.service';
import { CHART_RUNTIME } from '../../shared/ui/chart/chart-runtime';
import { HomeActivationCharts } from './home-activation-charts';
import { ActivationsOverview } from './home.types';

const plain = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

async function render(overview: ActivationsOverview): Promise<{
  fixture: ComponentFixture<HomeActivationCharts>;
  root: HTMLElement;
}> {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  TestBed.configureTestingModule({
    providers: [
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
  const fixture = TestBed.createComponent(HomeActivationCharts);
  fixture.componentRef.setInput('overview', overview);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    root,
  };
}

const rows = (root: HTMLElement, index: number) =>
  [...root.querySelectorAll('fc-chart')[index].querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)),
  );
const headers = (root: HTMLElement, index: number) =>
  [...root.querySelectorAll('fc-chart')[index].querySelectorAll('thead th')].map((cell) =>
    plain(cell.textContent),
  );

describe('HomeActivationCharts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('draws the month day by day against the previous one, with gaps for the days to come', async () => {
    const { root } = await render(fakeOverview());
    expect(root.querySelector('#home-chart-daily')!.textContent).toBe('HOME.ACTIVATIONS.DAILY');
    expect(headers(root, 0)).toEqual(['CHART.CATEGORY', 'dicembre 2026', 'novembre 2026']);
    const days = rows(root, 0);
    expect(days).toHaveLength(31);
    expect(days[2]).toEqual(['3', '2', '1']);
    expect(days[12]).toEqual(['13', '–', '1']);
    expect(days[30]).toEqual(['31', '–', '–']);
  });

  it('draws the year month by month, activations or fee with the switch', async () => {
    const overview = fakeOverview();
    const { root, fixture } = await render({
      ...overview,
      monthly: {
        ...overview.monthly,
        points: overview.monthly.points.map((point) => ({
          ...point,
          current: point.month > 10 ? null : point.current,
        })),
      },
    });
    expect(headers(root, 1)).toEqual(['CHART.CATEGORY', '2026', '2025']);
    expect(rows(root, 1)[0]).toEqual(['gen', '4', '3']);
    expect(rows(root, 1)[10]).toEqual(['nov', '–', '3']);
    const [count, fee] = [...root.querySelectorAll<HTMLButtonElement>('.switch button')];
    expect(count.getAttribute('aria-pressed')).toBe('true');
    expect(fee.getAttribute('aria-pressed')).toBe('false');
    fee.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fee.getAttribute('aria-pressed')).toBe('true');
    expect(count.getAttribute('aria-pressed')).toBe('false');
    expect(rows(root, 1)[0]).toEqual(['gen', '120,00 €', '90,00 €']);
    expect(root.querySelectorAll('[role=img]')[1].getAttribute('aria-label')).toBe(
      'HOME.ACTIVATIONS.MONTHLY_FEE',
    );
    count.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows(root, 1)[0]).toEqual(['gen', '4', '3']);
    expect(root.querySelectorAll('[role=img]')[1].getAttribute('aria-label')).toBe(
      'HOME.ACTIVATIONS.MONTHLY_COUNT',
    );
  });

  it('draws the places of the year by plan, with their fee, and the dealers for a platform administrator', async () => {
    const { root } = await render(fakeOverview());
    expect(root.querySelector('#home-chart-plans')!.textContent).toBe(
      'HOME.ACTIVATIONS.PLANS {"year":"2026"}',
    );
    expect(rows(root, 2)).toEqual([
      ['ACTIVATIONS.ITEM.PLAN {"plan":"basic"}', '3'],
      ['ACTIVATIONS.ITEM.NO_PLAN', '1'],
    ]);
    expect(root.querySelector('#home-chart-dealers')!.textContent).toBe(
      'HOME.ACTIVATIONS.DEALERS {"year":"2026"}',
    );
    expect(rows(root, 3)).toEqual([['Dealer Nord', '4']]);
  });

  it('has no dealer chart for a dealer', async () => {
    const { root } = await render(fakeOverview({ byDealer: null }));
    expect(root.querySelectorAll('fc-chart')).toHaveLength(3);
    expect(root.querySelector('#home-chart-dealers')).toBeNull();
  });
});
