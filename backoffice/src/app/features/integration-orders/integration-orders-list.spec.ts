import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { IntegrationOrderRow } from './integration-order.types';
import { IntegrationOrdersList } from './integration-orders-list';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const ROW_1 = '665f1c2e9b1d4a0012ab3401';
const ROW_2 = '665f1c2e9b1d4a0012ab3402';
const ROW_3 = '665f1c2e9b1d4a0012ab3403';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/integration-orders`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const PLACES = `${BASE}/places`;
const COMPANIES = `${BASE}/companies`;
const READ = ['integrationOrders:read', 'places:read', 'companies:read', 'profile:read'];

function row(overrides: Partial<IntegrationOrderRow> = {}): IntegrationOrderRow {
  return {
    id: ROW_1,
    placeId: BAR,
    placeName: 'Bar Centrale',
    provider: 'yellgo',
    reference: 'YG-1001',
    type: 'delivery',
    tableId: null,
    status: 'new',
    insertedAt: '2026-12-08T10:30:00.000Z',
    deliveryDate: '2026-12-08T12:00:00.000Z',
    customerName: 'Mario <b>Rossi</b>',
    prepaid: false,
    itemsCount: 2,
    total: 42.5,
    origin: null,
    publicType: null,
    publicStatus: null,
    delivered: null,
    overdue: false,
    ...overrides,
  };
}

const RECEIVED = row({ id: ROW_2, type: 'table', tableId: 'T4', status: 'received', total: 8 });
const EMPTY = row({
  id: ROW_3,
  placeName: null,
  provider: null,
  reference: null,
  status: 'canceled',
  insertedAt: null,
  customerName: null,
  total: null,
});

const PUBLIC = row({
  id: ROW_2,
  provider: null,
  type: 'delivery',
  origin: 'public',
  publicType: 'pickup',
  publicStatus: 'preparing',
  delivered: false,
  overdue: true,
  total: 23.5,
});
const PUBLIC_DONE = row({
  id: ROW_3,
  origin: 'public',
  publicType: 'table',
  publicStatus: 'rejected',
  delivered: true,
});

const page = (data: IntegrationOrderRow[], next: string | null = null) => ({
  data,
  page: { limit: 50, next },
});
const refs = (items: { id: string; name: string; companyId?: string }[]) => ({
  data: items,
  page: { limit: 100, next: null },
});

async function render(
  query = '',
  profile: Partial<Profile> = {},
  options: { lookups?: 'ok' | 'fail' } = {},
) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/integration-orders', component: IntegrationOrdersList },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: READ, ...profile });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/integration-orders${query}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const list = () => backend().expectOne((r) => r.url === LIST);
  const fail = { status: 500, statusText: 'x' };
  const params = (req: {
    request: { params: { keys(): string[]; get(k: string): string | null } };
  }) => Object.fromEntries(req.request.params.keys().map((k) => [k, req.request.params.get(k)]));
  /** Answers the lookups the page makes at the start (places, companies, currencies). */
  const lookups = async () => {
    await view();
    const failing = options.lookups === 'fail';
    const answer = (url: string, body: object) => {
      for (const read of backend().match((r) => r.url === url)) {
        if (failing) {
          read.flush(errorBody('INTERNAL_ERROR'), fail);
        } else {
          read.flush(body);
        }
      }
    };
    answer(
      PLACES,
      refs([
        { id: BAR, name: 'Bar Centrale', companyId: COMPANY },
        { id: PUB, name: 'Pub Nord', companyId: COMPANY_2 },
      ]),
    );
    answer(
      COMPANIES,
      refs([
        { id: COMPANY, name: 'Azienda Uno' },
        { id: COMPANY_2, name: 'Azienda Due' },
      ]),
    );
    answer(CURRENCIES, { data: [{ code: 'EUR', symbol: '€' }] });
    await view();
  };
  const flush = async (data: IntegrationOrderRow[], next: string | null = null) => {
    list().flush(page(data, next));
    await lookups();
  };
  const rows = () => [...root.querySelectorAll('tbody tr')];
  const cells = (index: number) =>
    [...rows()[index].querySelectorAll('th, td')].map((c) => c.textContent?.trim());
  const headers = () => [...root.querySelectorAll('thead th')].map((c) => c.textContent?.trim());
  const search = () => new URL(router.url, 'http://x').searchParams;
  const field = (label: string) => {
    const found = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
    return found === undefined
      ? null
      : root.querySelector<HTMLSelectElement | HTMLInputElement>(`#${found.htmlFor}`);
  };
  const choose = async (label: string, value: string) => {
    const control = field(label) as HTMLSelectElement;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const type = async (label: string, value: string, event = 'input') => {
    const control = field(label) as HTMLInputElement;
    control.value = value;
    control.dispatchEvent(new Event(event));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  const paginator = (key: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
      b.textContent?.includes(key),
    )!;
  return {
    root,
    router,
    view,
    list,
    flush,
    lookups,
    params,
    rows,
    cells,
    headers,
    search,
    field,
    choose,
    type,
    button,
    paginator,
  };
}

describe('IntegrationOrdersList', () => {
  afterEach(() => {
    for (const request of backend().match(() => true)) {
      if (!request.cancelled) {
        request.flush({ data: [], page: { limit: 100, next: null } });
      }
    }
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('table', () => {
    it('reads the first page, newest first, with no filter', async () => {
      const { list, params, lookups } = await render();
      const request = list();
      expect(params(request)).toEqual({ sort: '-date', limit: '50' });
      request.flush(page([]));
      await lookups();
    });

    it('says what the page is, that it is read only and that received orders are removed', async () => {
      const { flush, root } = await render();
      await flush([row()]);
      expect(root.querySelector('h1')?.textContent).toBe('INTEGRATION_ORDERS.TITLE');
      expect(root.querySelector('.hint')?.textContent).toContain('INTEGRATION_ORDERS.HINT');
      const notice = root.querySelector('.notice')!;
      expect(notice.getAttribute('role')).toBe('note');
      expect(notice.textContent).toContain('INTEGRATION_ORDERS.RETENTION');
      expect(root.querySelector('caption')?.textContent?.trim()).toBe('INTEGRATION_ORDERS.TITLE');
    });

    it('shows the columns, the kind, the declared total and the state with its label', async () => {
      const { flush, cells, headers, rows } = await render();
      await flush([row(), RECEIVED]);
      expect(headers()).toEqual([
        'INTEGRATION_ORDERS.COLUMN.DATE',
        'INTEGRATION_ORDERS.COLUMN.PLACE',
        'INTEGRATION_ORDERS.COLUMN.PROVIDER',
        'INTEGRATION_ORDERS.COLUMN.REFERENCE',
        'INTEGRATION_ORDERS.COLUMN.TYPE',
        'INTEGRATION_ORDERS.COLUMN.CUSTOMER',
        'INTEGRATION_ORDERS.COLUMN.STATUS',
        'INTEGRATION_ORDERS.COLUMN.TOTAL',
      ]);
      expect(rows()).toHaveLength(2);
      const first = cells(0);
      expect(first[0]).toMatch(/2026/);
      expect(first.slice(1, 6)).toEqual([
        'Bar Centrale',
        'yellgo',
        'YG-1001',
        'INTEGRATION_ORDERS.TYPE.delivery',
        'Mario <b>Rossi</b>',
      ]);
      expect(first[6]).toContain('INTEGRATION_ORDERS.STATUS.new');
      expect(first[7]).toMatch(/42,50\s€/);
      expect(cells(1)[4]).toBe('INTEGRATION_ORDERS.TYPE.table');
      expect(cells(1)[6]).toContain('INTEGRATION_ORDERS.STATUS.received');
    });

    it('shows a public order with its origin, its public state and kind, the delay and the delivery', async () => {
      const { flush, cells, root } = await render();
      await flush([PUBLIC, PUBLIC_DONE, row()]);
      const first = cells(0);
      expect(first[2]).toContain('—');
      expect(first[2]).toContain('INTEGRATION_ORDERS.ORIGIN.public');
      expect(first[4]).toBe('INTEGRATION_ORDERS.PUBLIC_TYPE.pickup');
      expect(first[6]).toContain('INTEGRATION_ORDERS.PUBLIC_STATUS.preparing');
      expect(first[6]).not.toContain('INTEGRATION_ORDERS.STATUS.');
      expect(first[6]).toContain('INTEGRATION_ORDERS.OVERDUE');
      expect(first[6]).toContain('INTEGRATION_ORDERS.DELIVERED.NO');
      expect(first[7]).toMatch(/23,50\s€/);
      expect(cells(1)[4]).toBe('INTEGRATION_ORDERS.PUBLIC_TYPE.table');
      expect(cells(1)[6]).toContain('INTEGRATION_ORDERS.DELIVERED.YES');
      expect(cells(1)[6]).not.toContain('INTEGRATION_ORDERS.OVERDUE');
      expect(cells(2)[2]).not.toContain('INTEGRATION_ORDERS.ORIGIN.public');
      expect(cells(2)[6]).not.toContain('INTEGRATION_ORDERS.DELIVERED');
      const badges = [...root.querySelectorAll('tbody tr:nth-child(1) fc-status-badge')];
      expect(badges.map((b) => [b.textContent?.trim(), b.getAttribute('data-tone')])).toEqual([
        ['INTEGRATION_ORDERS.ORIGIN.public', 'neutral'],
        ['INTEGRATION_ORDERS.PUBLIC_STATUS.preparing', 'info'],
        ['INTEGRATION_ORDERS.OVERDUE', 'danger'],
      ]);
      const rejected = root.querySelectorAll('tbody tr:nth-child(2) fc-status-badge');
      expect(rejected[1].getAttribute('data-tone')).toBe('danger');
    });

    it('shows dashes for the missing data of an order, and no invented total', async () => {
      const { flush, cells } = await render();
      await flush([EMPTY]);
      expect(cells(0)).toEqual([
        '—',
        '—',
        '—',
        '—',
        'INTEGRATION_ORDERS.TYPE.delivery',
        '—',
        expect.stringContaining('INTEGRATION_ORDERS.STATUS.canceled'),
        '—',
      ]);
    });

    it('writes the state with text, never with the color alone', async () => {
      const { flush, root } = await render();
      await flush([row(), RECEIVED, EMPTY]);
      const badges = [...root.querySelectorAll('tbody fc-status-badge')];
      expect(badges.map((b) => [b.textContent?.trim(), b.getAttribute('data-tone')])).toEqual([
        ['INTEGRATION_ORDERS.STATUS.new', 'info'],
        ['INTEGRATION_ORDERS.STATUS.received', 'success'],
        ['INTEGRATION_ORDERS.STATUS.canceled', 'neutral'],
      ]);
    });

    it('links each date to its order with a name that says which one it is', async () => {
      const { flush, root } = await render();
      await flush([row(), EMPTY]);
      const links = root.querySelectorAll<HTMLAnchorElement>('tbody a');
      expect(links[0].getAttribute('href')).toBe(`/groups/${GROUP}/integration-orders/${ROW_1}`);
      expect(links[0].getAttribute('aria-label')).toMatch(
        /^INTEGRATION_ORDERS\.OPEN_LABEL \{"date":".*2026.*","place":"Bar Centrale"\}$/,
      );
      expect(links[1].getAttribute('aria-label')).toContain('"date":"—","place":"—"');
      expect(root.querySelector('tbody th')?.contains(links[0])).toBe(true);
    });

    it('shows a loading table, then the empty state', async () => {
      const { list, root, view, lookups } = await render();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      list().flush(page([]));
      await lookups();
      await view();
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'INTEGRATION_ORDERS.EMPTY_MESSAGE',
      );
    });

    it('falls back to euro when the currency of the group is unknown', async () => {
      const { list, view, cells } = await render();
      list().flush(page([row()]));
      for (const request of backend().match((r) => r.url === CURRENCIES)) {
        request.flush({ data: [] });
      }
      await view();
      expect(cells(0)[7]).toMatch(/42,50\s€/);
    });

    it('marks the sorted column and changes the order from the header', async () => {
      const { flush, root, view, search, list } = await render('?sort=date');
      await flush([row()]);
      const sorted = () => root.querySelector('thead th[aria-sort]')!;
      expect(sorted().getAttribute('aria-sort')).toBe('ascending');
      sorted().querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('-date');
      list().flush(page([row()]));
      await view();
      expect(sorted().getAttribute('aria-sort')).toBe('descending');
      sorted().querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('date');
      list().flush(page([row()]));
      await view();
    });
  });

  describe('filters', () => {
    it('sends the valid filters, the order and the page of the URL', async () => {
      const { list, params, lookups, field } = await render(
        `?companyId=${COMPANY}&placeId=${BAR}&provider=leggi-menu_2&status=received&type=table&from=2026-12-01&to=2026-12-03&sort=date&limit=25&cursor=abc`,
      );
      const request = list();
      expect(params(request)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        provider: 'leggi-menu_2',
        status: 'received',
        type: 'table',
        from: new Date('2026-12-01T00:00:00').toISOString(),
        to: new Date('2026-12-03T23:59:59.999').toISOString(),
        sort: 'date',
        limit: '25',
        cursor: 'abc',
      });
      request.flush(page([]));
      await lookups();
      expect(field('INTEGRATION_ORDERS.FILTER.STATUS')!.value).toBe('received');
      expect(field('INTEGRATION_ORDERS.FILTER.TYPE')!.value).toBe('table');
      expect(field('INTEGRATION_ORDERS.FILTER.PLACE')!.value).toBe(BAR);
      expect(field('INTEGRATION_ORDERS.FILTER.PROVIDER')!.value).toBe('leggi-menu_2');
      expect(field('INTEGRATION_ORDERS.FILTER.FROM')!.value).toBe('2026-12-01');
      expect(field('INTEGRATION_ORDERS.FILTER.TO')!.value).toBe('2026-12-03');
    });

    it('sends the origin and the public state of the URL and shows them chosen', async () => {
      const { list, params, lookups, field } = await render(
        '?origin=public&publicStatus=outForDelivery',
      );
      const request = list();
      expect(params(request)).toEqual({
        origin: 'public',
        publicStatus: 'outForDelivery',
        sort: '-date',
        limit: '50',
      });
      request.flush(page([]));
      await lookups();
      expect(field('INTEGRATION_ORDERS.FILTER.ORIGIN')!.value).toBe('public');
      expect(field('INTEGRATION_ORDERS.FILTER.PUBLIC_STATUS')!.value).toBe('outForDelivery');
    });

    it('accepts a public state while the origin is empty', async () => {
      const { list, params, lookups } = await render('?publicStatus=pending');
      const request = list();
      expect(params(request)).toEqual({ publicStatus: 'pending', sort: '-date', limit: '50' });
      request.flush(page([]));
      await lookups();
    });

    it('keeps the origin and the public state in the URL and removes them when cleared', async () => {
      const { flush, choose, search, list, view } = await render('?cursor=abc');
      await flush([row()]);
      await choose('INTEGRATION_ORDERS.FILTER.ORIGIN', 'public');
      expect(search().get('origin')).toBe('public');
      expect(search().has('cursor')).toBe(false);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.PUBLIC_STATUS', 'ready');
      expect(search().get('publicStatus')).toBe('ready');
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.ORIGIN', '');
      expect(search().has('origin')).toBe(false);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.PUBLIC_STATUS', '');
      expect(search().has('publicStatus')).toBe(false);
      list().flush(page([]));
      await view();
    });

    it('drops what is not valid', async () => {
      const { list, params, lookups } = await render(
        '?companyId=x&placeId=zzz&provider=Bad%20Name&status=NEW&type=takeaway&origin=provider&publicStatus=done&from=2026-13-45&to=yesterday&sort=placeName&limit=7',
      );
      const request = list();
      expect(params(request)).toEqual({ sort: '-date', limit: '50' });
      request.flush(page([]));
      await lookups();
    });

    it('does not read the list while the period ends before it starts', async () => {
      const { root, lookups, view, type, search, list } = await render(
        '?from=2026-12-05&to=2026-12-01',
      );
      await lookups();
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      expect(root.textContent).toContain('INTEGRATION_ORDERS.PERIOD_ORDER');
      await type('INTEGRATION_ORDERS.FILTER.TO', '2026-12-06');
      expect(search().get('to')).toBe('2026-12-06');
      list().flush(page([]));
      await view();
      expect(root.textContent).not.toContain('INTEGRATION_ORDERS.PERIOD_ORDER');
    });

    it('keeps the filters in the URL and starts again from the first page when one changes', async () => {
      const { flush, choose, type, search, list, view } = await render('?cursor=abc');
      await flush([row()]);
      await choose('INTEGRATION_ORDERS.FILTER.STATUS', 'canceled');
      expect(search().get('status')).toBe('canceled');
      expect(search().has('cursor')).toBe(false);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.STATUS', '');
      expect(search().has('status')).toBe(false);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.TYPE', 'delivery');
      expect(search().get('type')).toBe('delivery');
      list().flush(page([]));
      await view();
      await type('INTEGRATION_ORDERS.FILTER.FROM', '2026-12-02');
      expect(search().get('from')).toBe('2026-12-02');
      list().flush(page([]));
      await view();
      await type('INTEGRATION_ORDERS.FILTER.FROM', '');
      expect(search().has('from')).toBe(false);
      list().flush(page([]));
      await view();
    });

    it('does not reload the page when the filter form is submitted', async () => {
      const { root, flush } = await render();
      await flush([row()]);
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form.filters')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('removes the place, the kind and the end of the period from the URL when they are cleared', async () => {
      const { flush, choose, type, search, list, view } = await render(
        `?placeId=${BAR}&type=table&to=2026-12-03`,
      );
      await flush([row()]);
      await choose('INTEGRATION_ORDERS.FILTER.PLACE', '');
      expect(search().has('placeId')).toBe(false);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.TYPE', '');
      expect(search().has('type')).toBe(false);
      list().flush(page([]));
      await view();
      await type('INTEGRATION_ORDERS.FILTER.TO', '');
      expect(search().has('to')).toBe(false);
      list().flush(page([]));
      await view();
    });

    it('a company restricts the places and forgets the place', async () => {
      const { flush, choose, field, search, list, view } = await render(`?placeId=${BAR}`);
      await flush([row()]);
      const places = () =>
        [...(field('INTEGRATION_ORDERS.FILTER.PLACE') as HTMLSelectElement).options].map(
          (o) => o.text,
        );
      expect(places()).toEqual([
        'INTEGRATION_ORDERS.FILTER.ALL_PLACES',
        'Bar Centrale',
        'Pub Nord',
      ]);
      await choose('INTEGRATION_ORDERS.FILTER.COMPANY', COMPANY_2);
      expect(search().get('companyId')).toBe(COMPANY_2);
      expect(search().has('placeId')).toBe(false);
      list().flush(page([]));
      await view();
      expect(places()).toEqual(['INTEGRATION_ORDERS.FILTER.ALL_PLACES', 'Pub Nord']);
      await choose('INTEGRATION_ORDERS.FILTER.PLACE', PUB);
      expect(search().get('placeId')).toBe(PUB);
      list().flush(page([]));
      await view();
      await choose('INTEGRATION_ORDERS.FILTER.COMPANY', '');
      expect(search().has('companyId')).toBe(false);
      list().flush(page([]));
      await view();
    });

    it('leaves the filters empty when the lookups fail', async () => {
      const { flush, field } = await render(`?placeId=${BAR}`, {}, { lookups: 'fail' });
      await flush([row()]);
      expect((field('INTEGRATION_ORDERS.FILTER.PLACE') as HTMLSelectElement).options).toHaveLength(
        1,
      );
      expect(
        (field('INTEGRATION_ORDERS.FILTER.COMPANY') as HTMLSelectElement).options,
      ).toHaveLength(1);
    });

    it('does not ask for the companies of a user who cannot read them', async () => {
      const { flush, field } = await render('', {
        permissions: ['integrationOrders:read', 'places:read'],
      });
      await flush([row()]);
      expect(field('INTEGRATION_ORDERS.FILTER.COMPANY')).toBeNull();
      expect(backend().match((r) => r.url === COMPANIES)).toHaveLength(0);
    });

    describe('provider', () => {
      const pause = () => new Promise((resolve) => setTimeout(resolve, 400));

      it('changes the URL after a pause, in lowercase, and removes it when emptied', async () => {
        const { flush, type, search, list, view } = await render();
        await flush([row()]);
        await type('INTEGRATION_ORDERS.FILTER.PROVIDER', ' YellGo ');
        expect(search().has('provider')).toBe(false);
        await pause();
        await view();
        expect(search().get('provider')).toBe('yellgo');
        expect(list().request.params.get('provider')).toBe('yellgo');
        await type('INTEGRATION_ORDERS.FILTER.PROVIDER', '');
        await pause();
        await view();
        expect(search().has('provider')).toBe(false);
        list().flush(page([]));
        await view();
      });

      it('says what a provider may contain and waits for a valid one', async () => {
        const { flush, type, root, search, view } = await render();
        await flush([row()]);
        await type('INTEGRATION_ORDERS.FILTER.PROVIDER', 'yell go!');
        await pause();
        await view();
        expect(root.textContent).toContain('INTEGRATION_ORDERS.FILTER.PROVIDER_INVALID');
        expect(search().has('provider')).toBe(false);
        await type('INTEGRATION_ORDERS.FILTER.PROVIDER', 'yellgo');
        expect(root.textContent).not.toContain('INTEGRATION_ORDERS.FILTER.PROVIDER_INVALID');
        await pause();
        await view();
        expect(search().get('provider')).toBe('yellgo');
        backend()
          .match((r) => r.url === LIST)
          .forEach((r) => r.flush(page([])));
      });
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor and back to the first page', async () => {
      const { flush, view, search, list, paginator } = await render();
      await flush([row()], 'next-1');
      paginator('PAGINATION.NEXT').click();
      await view();
      expect(search().get('cursor')).toBe('next-1');
      const second = list();
      expect(second.request.params.get('cursor')).toBe('next-1');
      second.flush(page([row({ id: ROW_2 })], null));
      await view();
      paginator('PAGINATION.PREVIOUS').click();
      await view();
      expect(search().has('cursor')).toBe(false);
      list().flush(page([row()], 'next-1'));
      await view();
    });

    it('changes the page size and starts again from the first page', async () => {
      const { flush, root, view, search, list } = await render('?cursor=abc');
      await flush([row()]);
      const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
      size.value = '100';
      size.dispatchEvent(new Event('change'));
      await view();
      expect(search().get('limit')).toBe('100');
      expect(search().has('cursor')).toBe(false);
      list().flush(page([]));
      await view();
    });

    it('forgets the visited pages when the group changes', async () => {
      const { flush, view, router, list, paginator } = await render();
      await flush([row()], 'next-1');
      paginator('PAGINATION.NEXT').click();
      await view();
      list().flush(page([row()], null));
      await view();
      expect(paginator('PAGINATION.PREVIOUS').disabled).toBe(false);
      await router.navigateByUrl(`/groups/${OTHER_GROUP}/integration-orders`);
      await view();
      for (const request of backend().match((r) =>
        r.url.startsWith(`${API}/v1/groups/${OTHER_GROUP}`),
      )) {
        request.flush({ data: [], page: { limit: 50, next: null } });
      }
      await view();
      expect(paginator('PAGINATION.PREVIOUS').disabled).toBe(true);
    });
  });

  describe('refresh', () => {
    it('reads the list again, and never by itself', async () => {
      const { flush, button, view, list, rows } = await render();
      await flush([row()]);
      await view();
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      button('INTEGRATION_ORDERS.REFRESH').click();
      await view();
      expect(button('INTEGRATION_ORDERS.REFRESH').getAttribute('aria-busy')).toBe('true');
      list().flush(page([row(), RECEIVED]));
      await view();
      expect(rows()).toHaveLength(2);
      expect(button('INTEGRATION_ORDERS.REFRESH').getAttribute('aria-busy')).toBeNull();
    });
  });

  describe('errors', () => {
    it('shows the error with the request id and retries', async () => {
      const { list, root, view, lookups } = await render();
      list().flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-1' },
      });
      await lookups();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('INTEGRATION_ORDERS.LOAD_ERROR');
      expect(state.textContent).toContain('req-1');
      expect(root.querySelector('table')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      list().flush(page([row()]));
      await view();
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    });

    it.each([
      [503, 'SERVICE_UNAVAILABLE', undefined, 'INTEGRATION_ORDERS.TOO_SLOW'],
      [403, 'FORBIDDEN', undefined, 'ERRORS.API.FORBIDDEN'],
      [429, 'RATE_LIMITED', '90', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s', async (status, code, retryAfter, message) => {
      const { list, root, lookups } = await render();
      list().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(message);
    });

    it('reports a network failure generically', async () => {
      const { list, root, lookups } = await render();
      list().error(new ProgressEvent('error'));
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.NETWORK_ERROR',
      );
    });
  });
});
