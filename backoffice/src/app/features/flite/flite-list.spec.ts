import { Provider, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeDealer } from '../../../testing/dealers';
import { fakeFliteItem } from '../../../testing/flite';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { FliteList } from './flite-list';
import { FliteListItem } from './flite.types';

const LIST = `${API}/v1/flite/accounts`;
const COUNT = `${API}/v1/flite/accounts/count`;
const DEALERS = `${API}/v1/dealers`;
const ONE = fakeFliteItem();
const TWO = fakeFliteItem({
  id: '665f1c2e9b1d4a0012ab34f2',
  email: 'demo@example.test',
  name: null,
  surname: null,
  companyName: null,
  vatNumber: null,
  storeName: null,
  subscriptionExpiration: null,
  status: false,
  demo: true,
  expired: true,
  dealer: null,
});
const THREE = fakeFliteItem({ id: '665f1c2e9b1d4a0012ab34f3', email: null, expired: true });
const ALL = ['flite:read', 'flite:write', 'dealers:read', 'profile:read'];

const page = (data: FliteListItem[], next: string | null = null) => ({
  data,
  page: { limit: 25, next },
});

async function render(
  url = '/flite',
  profile: Partial<Profile> = {},
  count: number | null = 3,
  capped = false,
  extra: Provider[] = [],
) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...extra,
      provideRouter([{ path: 'flite', component: FliteList }], withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'PSA', permissions: ALL, ...profile });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  /** Answers the count and the dealers (side requests of the page) and renders. */
  const view = async () => {
    await settle();
    harness.detectChanges();
    if (count !== null) {
      answerSideRequests(count, capped);
    }
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const request = () => backend().expectOne((r) => r.url === LIST);
  const flush = async (data: FliteListItem[], next: string | null = null) => {
    const req = request();
    req.flush(page(data, next));
    await view();
    return req;
  };
  const cells = (row: number) =>
    [...root.querySelectorAll('tbody tr')[row].querySelectorAll('th, td')].map((c) =>
      c.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const search = () => new URL(TestBed.inject(Router).url, 'http://x').searchParams;
  return { root, view, request, flush, cells, search };
}

/** Answers the count and the dealers the page asks for next to the list. */
function answerSideRequests(count: number, capped: boolean): void {
  backend()
    .match((r) => r.url === COUNT)
    .forEach((r) => r.flush({ data: { total: count, capped } }));
  backend()
    .match((r) => r.url === DEALERS)
    .forEach((r) => r.flush({ data: [fakeDealer()], page: { limit: 100, next: null } }));
}

afterEach(() => {
  answerSideRequests(0, false);
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('FliteList', () => {
  it('requests the first page sorted by e-mail, with the count of the same filters', async () => {
    const { request, root, view } = await render();
    const req = request();
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('sort')).toBe('email');
    expect(req.request.params.keys().sort()).toEqual(['limit', 'sort']);
    expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
    req.flush(page([]));
    await view();
  });

  it('shows the columns of a platform administrator, with the demo and expired badges', async () => {
    const { flush, cells, root } = await render();
    await flush([ONE, TWO, THREE]);
    expect(cells(0)).toEqual([
      'Dealer Nord Srl',
      'mario@example.test',
      'Mario',
      'Rossi',
      'Rossi Srl',
      '12345678901',
      'Negozio Centro',
      // 2026-12-31T23:59:59.999Z is the 31st of December, also where it is already the 1st of January.
      expect.stringMatching(/^31 .*2026$/),
      'FLITE.STATUS.ACTIVE',
    ]);
    expect(cells(1)).toEqual([
      'FLITE.NO_DEALER',
      'demo@example.testFLITE.DEMO',
      '',
      '',
      '',
      '',
      '',
      'FLITE.EXPIRED',
      'FLITE.STATUS.DISABLED',
    ]);
    expect(cells(2)[1]).toBe('FLITE.NO_EMAIL');
    expect(cells(2)[7]).toMatch(/FLITE.EXPIRED/);
    const links = [...root.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/flite/${ONE.id}`, `/flite/${TWO.id}`, `/flite/${THREE.id}`]);
  });

  it('hides the dealer column and filter from a dealer, which does not read the dealers', async () => {
    const { request, view, cells, root } = await render('/flite?dealerId=none', {
      role: 'D',
      permissions: ['flite:read', 'flite:write'],
    });
    const req = request();
    expect(req.request.params.has('dealerId')).toBe(false);
    req.flush(page([ONE]));
    await view();
    expect(backend().match((r) => r.url === DEALERS)).toHaveLength(0);
    expect(cells(0)[0]).toBe('mario@example.test');
    expect(root.querySelector('thead th')?.textContent).toContain('FLITE.COLUMN.EMAIL');
    expect(root.textContent).not.toContain('FLITE.FILTER.DEALER');
  });

  it('shows the total, and says when it is capped', async () => {
    const first = await render('/flite', {}, 12);
    await first.flush([ONE]);
    expect(first.root.querySelector('.total')?.textContent).toContain('FLITE.TOTAL {"count":"12"}');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const capped = await render('/flite', {}, 100000, true);
    await capped.flush([ONE]);
    expect(capped.root.querySelector('.total')?.textContent).toContain('FLITE.TOTAL_CAPPED');
  });

  it('offers "new account" only with flite:write', async () => {
    const allowed = await render();
    await allowed.flush([]);
    expect(allowed.root.querySelector('a[href="/flite/new"]')).not.toBeNull();
    expect(allowed.root.querySelector('fc-empty-state a')?.getAttribute('href')).toBe('/flite/new');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const denied = await render('/flite', { permissions: ['flite:read', 'dealers:read'] });
    await denied.flush([]);
    expect(denied.root.querySelector('a[href="/flite/new"]')).toBeNull();
    expect(denied.root.querySelector('fc-empty-state a')).toBeNull();
  });

  it('reads the filters, sort, size and cursor from the URL and ignores invalid values', async () => {
    const { request, view } = await render(
      '/flite?q=%20rossi%20&dealerId=665f1c2e9b1d4a0012ab34d1&status=disabled&demo=true&expired=false&sort=-surname&limit=50&cursor=abc',
    );
    const req = request();
    const { params } = req.request;
    expect(Object.fromEntries(params.keys().map((k) => [k, params.get(k)]))).toEqual({
      q: 'rossi',
      dealerId: '665f1c2e9b1d4a0012ab34d1',
      status: 'disabled',
      demo: 'true',
      expired: 'false',
      sort: '-surname',
      limit: '50',
      cursor: 'abc',
    });
    req.flush(page([]));
    await view();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const bad = await render('/flite?sort=x&limit=7&status=z&demo=1&expired=2&dealerId=bad');
    const reqBad = bad.request();
    expect(reqBad.request.params.keys().sort()).toEqual(['limit', 'sort']);
    expect(reqBad.request.params.get('sort')).toBe('email');
    expect(reqBad.request.params.get('limit')).toBe('25');
    reqBad.flush(page([]));
    await bad.view();
  });

  it('accepts "none" as the dealer filter', async () => {
    const { request, view } = await render('/flite?dealerId=none');
    const req = request();
    expect(req.request.params.get('dealerId')).toBe('none');
    req.flush(page([]));
    await view();
  });

  it('changes the filters in the URL and goes back to the first page', async () => {
    const { flush, root, view, search } = await render('/flite?cursor=abc');
    await flush([ONE]);
    const selects = root.querySelectorAll<HTMLSelectElement>('form select');
    expect(selects).toHaveLength(4);
    const choose = async (select: HTMLSelectElement, value: string) => {
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await view();
    };
    await choose(selects[0], 'none');
    expect(search().get('dealerId')).toBe('none');
    expect(search().has('cursor')).toBe(false);
    await flush([ONE]);
    await choose(selects[1], 'active');
    expect(search().get('status')).toBe('active');
    await flush([ONE]);
    await choose(selects[2], 'true');
    expect(search().get('demo')).toBe('true');
    await flush([ONE]);
    await choose(selects[3], 'false');
    expect(search().get('expired')).toBe('false');
    await flush([ONE]);
    await choose(selects[3], '');
    expect(search().has('expired')).toBe(false);
    await flush([ONE]);
  });

  it('puts the search in the URL once typing pauses, and clears it', async () => {
    const { flush, root, view, search } = await render();
    await flush([]);
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 'ro';
    input.dispatchEvent(new Event('input'));
    input.value = 'rossi ';
    input.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    expect(search().get('q')).toBe('rossi');
    await flush([]);
    input.value = ' ';
    input.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    expect(search().has('q')).toBe(false);
    await flush([]);
  });

  it('does not reload the page on submit', async () => {
    const { flush, root } = await render();
    await flush([]);
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('sorts both ways, changes the page size and walks the pages', async () => {
    const { flush, root, view, search } = await render();
    await flush([ONE], 'c1');
    root.querySelector<HTMLButtonElement>('th button.sort')!.click();
    await view();
    expect(search().get('sort')).toBe('-email');
    await flush([ONE], 'c1');
    root.querySelector<HTMLButtonElement>('th button.sort')!.click();
    await view();
    expect(search().get('sort')).toBe('email');
    await flush([ONE], 'c1');
    const [previous, next] = [
      ...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator .buttons button'),
    ];
    expect(previous.disabled).toBe(true);
    next.click();
    await view();
    expect(search().get('cursor')).toBe('c1');
    await flush([TWO]);
    previous.click();
    await view();
    expect(search().has('cursor')).toBe(false);
    await flush([ONE], 'c1');
    const select = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    select.value = '50';
    select.dispatchEvent(new Event('change'));
    await view();
    expect(search().get('limit')).toBe('50');
    await flush([ONE]);
  });

  it('shows the error state with the request id and retries', async () => {
    const { request, view, root } = await render();
    request().flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'x',
      headers: { 'X-Request-Id': 'req-3' },
    });
    await view();
    const state = root.querySelector('fc-error-state')!;
    expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(state.textContent).toContain('req-3');
    state.querySelector('button')!.click();
    await view();
    request().flush(page([ONE]));
    await view();
    expect(root.querySelector('fc-error-state')).toBeNull();
  });

  it('reports an unexpected failure generically', async () => {
    const { root, view } = await render('/flite', {}, 0, false, [
      { provide: AppConfig, useValue: { apiBaseUrl: signal(null) } },
    ]);
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('leaves out the total while the count is not there', async () => {
    const { flush, root } = await render('/flite', {}, null);
    await flush([ONE]);
    expect(root.querySelector('.total')).toBeNull();
  });
});
