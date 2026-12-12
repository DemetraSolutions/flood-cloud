import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeDealer } from '../../../testing/dealers';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { CHART_RUNTIME } from '../../shared/ui/chart/chart-runtime';
import { ActivationsStatsPage } from './activations-stats-page';
import { ActivationStats, ActivationStatsResponse } from './activations-stats.types';

const STATS = `${API}/v1/activations/stats`;
const DEALERS = `${API}/v1/dealers`;
const DEALER = '665f1c2e9b1d4a0012ab34d1';
const NBSP = /\s/g;

function stats(overrides: Partial<ActivationStats> = {}): ActivationStatsResponse {
  return {
    data: {
      totals: {
        groups: 5,
        companies: 4,
        places: 6,
        users: 14,
        excludedPlaces: 2,
        fliteAccounts: 3,
        fliteDemoExcluded: 1,
      },
      usersByRole: [
        { role: 'CA', count: 3 },
        { role: 'SA', count: 1 },
        { role: 'XX', count: 0 },
      ],
      devices: [
        { type: 'desk', count: 3 },
        { type: 'unknown', count: 1 },
        { type: 'printer', count: 0 },
      ],
      placesByPlan: [
        { plan: null, count: 2, monthlyCents: 0 },
        { plan: 'basic', count: 1, monthlyCents: 2000 },
      ],
      feeItems: [
        { key: 'plan:enterprice', quantity: 1, places: 1, monthlyCents: 4000 },
        { key: 'extraDesk', quantity: 2, places: 1, monthlyCents: 500 },
        { key: 'newService', quantity: 1, places: 1, monthlyCents: 0 },
      ],
      integrations: [
        { key: 'floodPay', places: 1 },
        { key: 'statmanager', places: 1 },
      ],
      revenue: {
        monthlyCents: 17800,
        annualCents: 213600,
        byCategory: [
          { category: 'plans', monthlyCents: 9000 },
          { category: 'devices', monthlyCents: 2000 },
          { category: 'api', monthlyCents: 1000 },
          { category: 'modules', monthlyCents: 2800 },
          { category: 'flite', monthlyCents: 3000 },
        ],
      },
      trend: Array.from({ length: 24 }, (_, index) => ({
        month: `${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
        places: index === 23 ? 1 : 0,
        monthlyCents: index === 23 ? 6000 : 0,
        fliteAccounts: index === 23 ? 1 : 0,
        fliteMonthlyCents: index === 23 ? 1000 : 0,
      })),
      byDealer: [
        {
          dealerId: DEALER,
          dealerName: 'Dealer Nord Srl',
          groups: 2,
          places: 3,
          monthlyCents: 9000,
          fliteAccounts: 1,
          fliteMonthlyCents: 1000,
        },
        {
          dealerId: null,
          dealerName: 'Senza rivenditore',
          groups: 1,
          places: 1,
          monthlyCents: 0,
          fliteAccounts: 0,
          fliteMonthlyCents: 0,
        },
      ],
      anomalies: [
        { flag: 'unpricedPlan', count: 3 },
        { flag: 'expired', count: 0 },
        { flag: 'fliteDisabled', count: 2 },
        { flag: 'oddFlag', count: 1 },
      ],
      generatedAt: '2026-12-11T10:00:00.000Z',
      ...overrides,
    },
  };
}

async function render(url = '/activations/stats', profile: Partial<Profile> = {}, withApi = true) {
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
      ...(withApi ? [] : [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }]),
      {
        provide: CHART_RUNTIME,
        useValue: async () => ({
          create: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
        }),
      },
      provideRouter(
        [
          { path: 'activations/stats', component: ActivationsStatsPage },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({
    role: 'PSA',
    groupId: null,
    group: null,
    permissions: ['activations:read', 'dealers:read'],
    ...profile,
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const dealers = () =>
    backend()
      .match((r) => r.url === DEALERS)
      .forEach((r) =>
        r.flush({
          data: [fakeDealer({ id: DEALER, businessName: 'Dealer Nord' })],
          page: { limit: 100, next: null },
        }),
      );
  const request = () => backend().expectOne((r) => r.url === STATS);
  const flush = async (body: ActivationStatsResponse = stats()) => {
    request().flush(body);
    dealers();
    await view();
  };
  const section = (id: string) => root.querySelector(`#${id}`)!.closest('section')!;
  const rows = (id: string) =>
    [...section(id).querySelectorAll('.scroll tbody tr, .scroll tfoot tr')].map((tr) =>
      [...tr.querySelectorAll('th, td')].map((c) => c.textContent?.trim().replace(NBSP, ' ')),
    );
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    ) as HTMLButtonElement;
  const search = () => new URL(TestBed.inject(Router).url, 'http://x').searchParams;
  return { root, view, request, flush, dealers, section, rows, button, search };
}

describe('ActivationsStatsPage', () => {
  afterEach(() => {
    for (const r of backend().match((q) => q.url === DEALERS)) {
      r.flush({ data: [], page: { limit: 100, next: null } });
    }
    backend().verify();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('states', () => {
    it('shows loading, then the data', async () => {
      const { root, flush, view } = await render();
      await view();
      expect(root.textContent).toContain('COMMON.LOADING');
      await flush();
      expect(root.textContent).not.toContain('COMMON.LOADING');
      expect(root.querySelectorAll('section').length).toBe(9);
    });

    it('shows the empty state when no place counts', async () => {
      const { root, flush } = await render();
      await flush(
        stats({
          totals: {
            groups: 0,
            companies: 0,
            places: 0,
            users: 0,
            excludedPlaces: 0,
            fliteAccounts: 0,
            fliteDemoExcluded: 0,
          },
        }),
      );
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'ACTIVATIONS.STATS.EMPTY',
      );
      expect(root.querySelector('dl')).toBeNull();
    });

    it('shows the failure and reads again on retry', async () => {
      const { root, request, view, button, flush } = await render();
      request().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.INTERNAL_ERROR',
      );
      button('COMMON.RETRY').click();
      await view();
      await flush();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelector('section')).not.toBeNull();
    });

    it('reports an unexpected failure generically', async () => {
      const { root, view } = await render('/activations/stats', {}, false);
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with Aggiorna', async () => {
      const { flush, button, view, request } = await render();
      await flush();
      button('ACTIVATIONS.STATS.REFRESH').click();
      await view();
      request().flush(stats());
      await view();
      expect(button('ACTIVATIONS.STATS.REFRESH').disabled).toBe(false);
    });
  });

  describe('data', () => {
    it('shows the figures, the date of the computation and the excluded places', async () => {
      const { root, flush } = await render();
      await flush();
      const figures = [...root.querySelectorAll('.figure')].map(
        (f) =>
          `${f.querySelector('dt')?.textContent} ${f.querySelector('dd')?.textContent?.replace(NBSP, ' ')}`,
      );
      expect(figures).toEqual([
        'ACTIVATIONS.STATS.GROUPS 5',
        'ACTIVATIONS.STATS.COMPANIES 4',
        'ACTIVATIONS.STATS.PLACES 6',
        'ACTIVATIONS.STATS.FLITE_ACCOUNTS 3',
        'ACTIVATIONS.STATS.USERS 14',
        'ACTIVATIONS.STATS.MONTHLY_FEE 178,00 €',
        'ACTIVATIONS.STATS.ANNUAL_PROJECTION 2136,00 €',
      ]);
      expect(root.querySelector('.generated')?.textContent).toContain('11 dic 2026');
      expect(root.querySelector('.generated')?.textContent).toContain('11:00');
      expect(root.querySelector('[role=note]')?.textContent).toContain('"count":2');
    });

    it('shows no note when no place is excluded', async () => {
      const { root, flush } = await render();
      await flush(
        stats({
          totals: {
            groups: 1,
            companies: 1,
            places: 1,
            users: 1,
            excludedPlaces: 0,
            fliteAccounts: 0,
            fliteDemoExcluded: 0,
          },
        }),
      );
      expect(root.querySelector('[role=note]')).toBeNull();
    });

    it('counts the fLite accounts, and says how many demo accounts are left out', async () => {
      const { root, flush } = await render();
      await flush();
      expect([...root.querySelectorAll('[role=note]')].map((n) => n.textContent?.trim())).toEqual([
        'ACTIVATIONS.STATS.EXCLUDED {"count":2}',
        'ACTIVATIONS.STATS.FLITE_DEMO {"count":1}',
      ]);
    });

    it('does not take a fleet with only fLite accounts for an empty one', async () => {
      const { root, flush } = await render();
      await flush(
        stats({
          totals: {
            groups: 0,
            companies: 0,
            places: 0,
            users: 0,
            excludedPlaces: 0,
            fliteAccounts: 2,
            fliteDemoExcluded: 0,
          },
        }),
      );
      expect(root.querySelector('fc-empty-state')).toBeNull();
      expect(root.querySelector('.figures')).not.toBeNull();
    });

    it('shows the revenue by category with year and share', async () => {
      const { rows, flush } = await render();
      await flush();
      expect(rows('stats-revenue')).toEqual([
        ['ACTIVATIONS.STATS.CATEGORY.PLANS', '90,00 €', '1080,00 €', '50,6%'],
        ['ACTIVATIONS.STATS.CATEGORY.DEVICES', '20,00 €', '240,00 €', '11,2%'],
        ['ACTIVATIONS.STATS.CATEGORY.API', '10,00 €', '120,00 €', '5,6%'],
        ['ACTIVATIONS.STATS.CATEGORY.MODULES', '28,00 €', '336,00 €', '15,7%'],
        ['ACTIVATIONS.STATS.CATEGORY.FLITE', '30,00 €', '360,00 €', '16,9%'],
        ['ACTIVATIONS.TOTALS', '178,00 €', '2136,00 €', ''],
      ]);
    });

    it('shows the places by plan with the totals', async () => {
      const { rows, flush } = await render();
      await flush();
      expect(rows('stats-plans')).toEqual([
        ['ACTIVATIONS.ITEM.NO_PLAN', '2', '66,7%', '0,00 €', '0,00 €'],
        ['ACTIVATIONS.ITEM.PLAN {"plan":"basic"}', '1', '33,3%', '20,00 €', '240,00 €'],
        ['ACTIVATIONS.TOTALS', '3', '', '20,00 €', '240,00 €'],
      ]);
    });

    it('shows the items of the fee, an unknown key as it is', async () => {
      const { rows, flush } = await render();
      await flush();
      expect(rows('stats-fee')).toEqual([
        ['ACTIVATIONS.ITEM.PLAN {"plan":"enterprice"}', '1', '1', '40,00 €', '480,00 €'],
        ['PRICE_SERVICE.EXTRA_DESK', '2', '1', '5,00 €', '60,00 €'],
        ['newService', '1', '1', '0,00 €', '0,00 €'],
      ]);
    });

    it('shows the integrations', async () => {
      const { rows, flush } = await render();
      await flush();
      expect(rows('stats-integrations')).toEqual([
        ['PRICE_SERVICE.FLOOD_PAY', '1'],
        ['ACTIVATIONS.PROVIDER.STATMANAGER', '1'],
      ]);
    });

    it('shows the devices and the users by role with their shares', async () => {
      const { rows, flush } = await render();
      await flush();
      expect(rows('stats-devices')).toEqual([
        ['DIAGNOSTICS.TYPE.DESK', '3', '75%'],
        ['ACTIVATIONS.STATS.DEVICE_UNKNOWN', '1', '25%'],
        ['printer', '0', '0%'],
      ]);
      expect(rows('stats-roles')).toEqual([
        ['ROLE.CA', '3', '75%'],
        ['ROLE.SA', '1', '25%'],
        ['XX', '0', '0%'],
      ]);
    });

    it('shows the trend of 24 months', async () => {
      const { rows, flush } = await render();
      await flush();
      const trend = rows('stats-trend');
      expect(trend).toHaveLength(24);
      expect(trend[23]).toEqual([
        expect.stringMatching(/dic.*26/),
        '1',
        '60,00 €',
        '1',
        '10,00 €',
      ]);
      expect(trend[0][1]).toBe('0');
    });

    it('shows the anomalies, an unknown flag as it is, with a link to the activations', async () => {
      const { rows, section, flush } = await render();
      await flush();
      expect(rows('stats-anomalies')).toEqual([
        ['ACTIVATIONS.FLAG.UNPRICED_PLAN', '3'],
        ['ACTIVATIONS.FLAG.EXPIRED', '0'],
        ['ACTIVATIONS.FLAG.FLITE_DISABLED', '2'],
        ['oddFlag', '1'],
      ]);
      expect(section('stats-anomalies').querySelector('a')?.getAttribute('href')).toBe(
        '/activations',
      );
    });

    it('draws seven charts with their numbers as tables beside them', async () => {
      const { root, flush } = await render();
      await flush();
      expect(root.querySelectorAll('fc-chart')).toHaveLength(9);
      expect(root.querySelectorAll('fc-chart[kind="bar-horizontal"]')).toHaveLength(6);
    });

    it('draws only the first ten entries of a long list', async () => {
      const long = Array.from({ length: 12 }, (_, i) => ({
        key: `svc${i}`,
        quantity: 1,
        places: 1,
        monthlyCents: 100 - i,
      }));
      const { rows, flush, root } = await render();
      await flush(stats({ feeItems: long }));
      expect(rows('stats-fee')).toHaveLength(12);
      expect(
        root.querySelector('#stats-fee')!.closest('section')!.querySelectorAll('fc-chart'),
      ).toHaveLength(1);
    });

    it('says so for every list that is empty', async () => {
      const { root, flush } = await render();
      await flush(
        stats({
          usersByRole: [],
          devices: [],
          placesByPlan: [],
          feeItems: [],
          integrations: [],
          byDealer: [],
        }),
      );
      expect(root.querySelectorAll('.none')).toHaveLength(6);
    });
  });

  describe('dealers', () => {
    it('lists the dealers with a link to the statement of each, none included', async () => {
      const { rows, section, flush } = await render();
      await flush();
      expect(rows('stats-dealers')).toEqual([
        ['Dealer Nord Srl', '2', '3', '1', '10,00 €', '90,00 €', '1080,00 €'],
        ['Senza rivenditore', '1', '1', '0', '0,00 €', '0,00 €', '0,00 €'],
      ]);
      const links = [...section('stats-dealers').querySelectorAll('a')].map((a) =>
        a.getAttribute('href'),
      );
      expect(links).toEqual([`/activations/${DEALER}`, '/activations/none']);
    });

    it('leaves the section out when the server sends no breakdown', async () => {
      const { root, flush } = await render();
      await flush(stats({ byDealer: null }));
      expect(root.querySelector('#stats-dealers')).toBeNull();
    });

    it('offers the filter to a platform administrator and puts the choice in the URL', async () => {
      const { root, flush, view, request, search } = await render();
      await flush();
      const select = root.querySelector<HTMLSelectElement>('select')!;
      expect([...select.options].map((o) => o.value)).toEqual(['', DEALER, 'none']);
      select.value = 'none';
      select.dispatchEvent(new Event('change'));
      await view();
      expect(search().get('dealerId')).toBe('none');
      let req = request();
      expect(req.request.params.get('dealerId')).toBe('none');
      req.flush(stats({ byDealer: null }));
      await view();
      expect(root.querySelector('#stats-dealers')).toBeNull();
      select.value = DEALER;
      select.dispatchEvent(new Event('change'));
      await view();
      req = request();
      expect(req.request.params.get('dealerId')).toBe(DEALER);
      req.flush(stats({ byDealer: null }));
      await view();
      select.value = '';
      select.dispatchEvent(new Event('change'));
      await view();
      expect(search().has('dealerId')).toBe(false);
      request().flush(stats());
      await view();
      expect(root.querySelector('#stats-dealers')).not.toBeNull();
    });

    it('does not submit the filter form', async () => {
      const { root, flush } = await render();
      await flush();
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('reads the dealer of the URL', async () => {
      const { request, view } = await render(`/activations/stats?dealerId=${DEALER}`);
      await view();
      const req = request();
      expect(req.request.params.get('dealerId')).toBe(DEALER);
      req.flush(stats());
      await view();
    });

    it('drops a wrong dealer of the URL', async () => {
      const { request, view } = await render('/activations/stats?dealerId=bad');
      await view();
      const req = request();
      expect(req.request.params.has('dealerId')).toBe(false);
      req.flush(stats());
      await view();
    });

    it('does not offer the filter to a dealer, and never sends it', async () => {
      const { root, request, view } = await render(`/activations/stats?dealerId=none`, {
        role: 'D',
        permissions: ['activations:read'],
      });
      const req = request();
      expect(req.request.params.has('dealerId')).toBe(false);
      req.flush(stats({ byDealer: null }));
      await view();
      expect(root.querySelector('fc-select')).toBeNull();
      expect(root.querySelector('#stats-dealers')).toBeNull();
    });

    it('does not offer the filter without dealers:read', async () => {
      const { root, request, view } = await render('/activations/stats', {
        permissions: ['activations:read'],
      });
      request().flush(stats());
      await view();
      expect(root.querySelector('fc-select')).toBeNull();
    });
  });

  describe('header', () => {
    it('prints the page', async () => {
      const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      const { flush, button } = await render();
      await flush();
      button('ACTIVATIONS.PRINT').click();
      expect(print).toHaveBeenCalledOnce();
    });

    it('links back to the activations and has the quick help', async () => {
      const { root, flush } = await render();
      await flush();
      const back = [...root.querySelectorAll('a')].find(
        (a) => a.textContent?.trim() === 'ACTIVATIONS.STATS.BACK',
      );
      expect(back?.getAttribute('href')).toBe('/activations');
      expect(root.querySelector('fc-quick-help')).not.toBeNull();
      expect(root.querySelectorAll('.no-print').length).toBeGreaterThan(0);
    });
  });
});
