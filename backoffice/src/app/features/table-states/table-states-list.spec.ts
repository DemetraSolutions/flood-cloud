import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { DAY_MS, TableStateRow } from './table-state.types';
import { TableStatesList } from './table-states-list';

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
const LIST = `${BASE}/table-states`;
const SUMMARY = `${LIST}/summary`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const PLACES = `${BASE}/places`;
const COMPANIES = `${BASE}/companies`;
const READ = ['tableStates:read', 'places:read', 'companies:read', 'profile:read'];

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000 - 4000).toISOString();

function row(overrides: Partial<TableStateRow> = {}): TableStateRow {
  return {
    id: ROW_1,
    placeId: BAR,
    placeName: 'Bar Centrale',
    roomId: 'k3j9x2m1q8',
    roomName: 'Sala',
    tableId: 'p4n7c1z6b2',
    tableName: 'T1',
    configuredSeats: 4,
    covers: 3,
    status: 'BUSY',
    total: 42.5,
    openedAt: minutesAgo(45),
    updatedAt: minutesAgo(1),
    subtablesCount: 0,
    ...overrides,
  };
}

const STUCK = row({
  id: ROW_2,
  tableName: 'T2',
  status: 'PREBILLING',
  openedAt: new Date(Date.now() - 3 * DAY_MS - 5_400_000).toISOString(),
  updatedAt: new Date(Date.now() - 30 * DAY_MS).toISOString(),
});
const EMPTY = row({
  id: ROW_3,
  placeName: null,
  roomName: null,
  tableName: null,
  configuredSeats: null,
  covers: 0,
  status: null,
  total: 0,
  openedAt: null,
  updatedAt: null,
});

const page = (data: TableStateRow[], next: string | null = null) => ({
  data,
  page: { limit: 50, next },
});
const refs = (items: { id: string; name: string; companyId?: string }[]) => ({
  data: items,
  page: { limit: 100, next: null },
});

interface Options {
  /** Whether the lookups (places, companies, currencies, the place) fail. */
  lookups?: 'ok' | 'fail';
  group?: string;
}

async function render(query = '', profile: Partial<Profile> = {}, options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/table-states', component: TableStatesList },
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
  await harness.navigateByUrl(`/groups/${options.group ?? GROUP}/table-states${query}`);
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
  const summary = () => backend().expectOne((r) => r.url === SUMMARY);
  const fail = { status: 500, statusText: 'x' };
  const params = (req: {
    request: { params: { keys(): string[]; get(k: string): string | null } };
  }) => Object.fromEntries(req.request.params.keys().map((k) => [k, req.request.params.get(k)]));
  /** Answers the lookups the page makes at the start (places, companies, currencies and the place). */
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
    for (const place of [BAR, PUB]) {
      answer(`${PLACES}/${place}`, {
        data: {
          id: place,
          rooms: {
            items: [
              { id: 'k3j9x2m1q8', name: 'Sala' },
              { id: 'z9', name: 'Terrazza' },
              { id: 7, name: 'Broken' },
              { id: 'x1', name: 3 },
            ],
          },
        },
      });
    }
    await view();
  };
  const flush = async (data: TableStateRow[], next: string | null = null) => {
    list().flush(page(data, next));
    summary().flush({ data: { covers: 12, total: 12345.5 } });
    await lookups();
  };
  const rows = () => [...root.querySelectorAll('tbody tr')];
  const cells = (index: number) =>
    [...rows()[index].querySelectorAll('th, td')].map((c) => c.textContent?.trim());
  const headers = () => [...root.querySelectorAll('thead th')].map((c) => c.textContent?.trim());
  const search = () => new URL(router.url, 'http://x').searchParams;
  const field = (label: string) => {
    const found = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
    return found === undefined ? null : root.querySelector<HTMLSelectElement>(`#${found.htmlFor}`);
  };
  const choose = async (label: string, value: string) => {
    const control = field(label)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => `${t.kind}: ${t.message}`);
  return {
    root,
    router,
    harness,
    view,
    list,
    summary,
    flush,
    lookups,
    params,
    rows,
    cells,
    headers,
    search,
    field,
    choose,
    button,
    toasts,
  };
}

describe('TableStatesList', () => {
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
    it('reads the first page ordered by table and the totals with no filter', async () => {
      const { list, summary, params, lookups } = await render();
      const request = list();
      expect(params(request)).toEqual({ sort: 'name', limit: '50' });
      const totals = summary();
      expect(params(totals)).toEqual({});
      request.flush(page([]));
      totals.flush({ data: { covers: 0, total: 0 } });
      await lookups();
    });

    it('shows the columns, the state with its label and the stuck check', async () => {
      const { flush, cells, headers, rows, root } = await render();
      await flush([row(), STUCK, EMPTY]);
      expect(root.querySelector('h1')?.textContent).toBe('TABLE_STATES.TITLE');
      expect(root.querySelector('caption')?.textContent?.trim()).toBe('TABLE_STATES.TITLE');
      expect(headers()).toEqual([
        'TABLE_STATES.COLUMN.PLACE',
        'TABLE_STATES.COLUMN.ROOM',
        'TABLE_STATES.COLUMN.TABLE',
        'TABLE_STATES.COLUMN.COVERS',
        'TABLE_STATES.COLUMN.STATUS',
        'TABLE_STATES.COLUMN.TOTAL',
        'TABLE_STATES.COLUMN.OPENED',
        'TABLE_STATES.COLUMN.UPDATED',
      ]);
      expect(rows()).toHaveLength(3);
      const first = cells(0);
      expect(first.slice(0, 3)).toEqual(['Bar Centrale', 'Sala', 'T1']);
      expect(first[3]).toBe('TABLE_STATES.COVERS_OF {"covers":"3","seats":"4"}');
      expect(first[4]).toContain('TABLE_STATES.STATUS.BUSY');
      expect(first[5]).toMatch(/42,50\s€/);
      expect(first[6]).toBe('TABLE_STATES.DURATION.MINUTES {"minutes":45}');
      expect(first[7]).not.toContain('TABLE_STATES.STALE');
      expect(first[7]).toMatch(/2026|20\d\d/);
    });

    it('flags a check not saved for days, and one with an unknown last save', async () => {
      const { flush, cells } = await render();
      await flush([STUCK, EMPTY]);
      expect(cells(0)[7]).toMatch(/TABLE_STATES\.STALE\.DAYS \{"days":(29|30)\}/);
      expect(cells(0)[6]).toBe('TABLE_STATES.DURATION.DAYS {"days":3,"hours":1}');
      expect(cells(1)[7]).toContain('TABLE_STATES.STALE.UNKNOWN');
    });

    it('shows dashes and the unknown state for the missing data of a check', async () => {
      const { flush, cells } = await render();
      await flush([EMPTY]);
      expect(cells(0).slice(0, 3)).toEqual(['—', '—', 'TABLE_STATES.NO_NAME']);
      expect(cells(0)[3]).toBe('0');
      expect(cells(0)[4]).toContain('TABLE_STATES.STATUS.UNKNOWN');
      expect(cells(0)[6]).toBe('—');
    });

    it('links each table to its check with a name that says which one it is', async () => {
      const { flush, root } = await render();
      await flush([row()]);
      const link = root.querySelector<HTMLAnchorElement>('tbody a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/table-states/${ROW_1}`);
      expect(link.getAttribute('aria-label')).toBe(
        'TABLE_STATES.OPEN_LABEL {"table":"T1","room":"Sala","place":"Bar Centrale"}',
      );
      expect(root.querySelector('tbody th')?.contains(link)).toBe(true);
    });

    it('writes the status with text, never with the color alone', async () => {
      const { flush, root } = await render();
      await flush([row({ status: 'PAID' }), row({ id: ROW_2, status: 'LOCKED_PRODUCTS' })]);
      const badges = [...root.querySelectorAll('tbody fc-status-badge')].filter((badge) =>
        badge.textContent?.includes('TABLE_STATES.STATUS'),
      );
      expect(badges.map((b) => [b.textContent?.trim(), b.getAttribute('data-tone')])).toEqual([
        ['TABLE_STATES.STATUS.PAID', 'success'],
        ['TABLE_STATES.STATUS.LOCKED_PRODUCTS', 'danger'],
      ]);
      expect(
        badges.every(
          (badge) =>
            badge.querySelector('fc-icon') !== null ||
            badge.getAttribute('data-tone') === 'neutral',
        ),
      ).toBe(true);
    });

    it('shows a loading table, then the empty state', async () => {
      const { list, summary, root, view, lookups } = await render();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await lookups();
      await view();
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'TABLE_STATES.EMPTY_MESSAGE',
      );
    });

    it('shows the amounts in the currency of the group', async () => {
      const { list, summary, view, cells } = await render();
      list().flush(page([row()]));
      summary().flush({ data: { covers: 12, total: 1000 } });
      await view();
      for (const read of backend().match((r) => r.url === CURRENCIES)) {
        read.flush({ data: [{ code: 'USD', symbol: '$' }] });
      }
      await view();
      expect(cells(0)[5]).toMatch(/42,50\sUSD/);
    });

    it('falls back to euro when the currency of the group is unknown', async () => {
      const { flush, cells } = await render('', {}, { lookups: 'fail' });
      await flush([row()]);
      expect(cells(0)[5]).toMatch(/42,50\s€/);
    });
  });

  describe('totals', () => {
    it('shows the covers and the amount of the filtered checks', async () => {
      const { flush, root } = await render();
      await flush([row()]);
      const summary = root.querySelector('.summary')!;
      expect(summary.getAttribute('aria-label')).toBe('TABLE_STATES.SUMMARY.TITLE');
      expect(summary.querySelector('dd')?.textContent).toBe('12');
      expect(summary.querySelectorAll('dd')[1].textContent).toMatch(/12\.345,50\s€/);
    });

    it('says it is loading, then says when it cannot be computed', async () => {
      const { list, summary, root, view } = await render();
      expect(root.querySelector('.summary-loading')?.textContent).toContain('COMMON.LOADING');
      list().flush(page([]));
      summary().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(root.querySelector('.summary-error')?.textContent).toContain('TABLE_STATES.TOO_SLOW');
      expect(root.querySelector('.summary-error')?.getAttribute('role')).toBe('alert');
    });
  });

  describe('filters in the URL', () => {
    it('does not reload the page when the filter form is submitted', async () => {
      const { root, flush } = await render();
      await flush([row()]);
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form.filters')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('sends the valid filters, the order and the page of the URL', async () => {
      const { list, summary, params, lookups, field } = await render(
        `?companyId=${COMPANY}&placeId=${BAR}&roomId=k3j9x2m1q8&status=PAID&sort=-total&limit=25&cursor=abc`,
      );
      const request = list();
      expect(params(request)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        roomId: 'k3j9x2m1q8',
        status: 'PAID',
        sort: '-total',
        limit: '25',
        cursor: 'abc',
      });
      const totals = summary();
      expect(params(totals)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        roomId: 'k3j9x2m1q8',
        status: 'PAID',
      });
      request.flush(page([]));
      totals.flush({ data: { covers: 0, total: 0 } });
      await lookups();
      expect(field('TABLE_STATES.FILTER.STATUS')!.value).toBe('PAID');
      expect(field('TABLE_STATES.FILTER.PLACE')!.value).toBe(BAR);
      expect(field('TABLE_STATES.FILTER.ROOM')!.value).toBe('k3j9x2m1q8');
    });

    it('drops what is not valid and a room without a place', async () => {
      const { list, summary, params, lookups } = await render(
        '?companyId=x&placeId=zzz&roomId=k3j9x2m1q8&status=busy&sort=placeName&limit=7',
      );
      const request = list();
      expect(params(request)).toEqual({ sort: 'name', limit: '50' });
      expect(params(summary())).toEqual({});
      request.flush(page([]));
      await lookups();
    });

    it('marks the sorted column and changes the order from the header', async () => {
      const { flush, root, view, search, list } = await render('?sort=-total');
      await flush([row()]);
      const sorted = root.querySelector('thead th[aria-sort]')!;
      expect(sorted.getAttribute('aria-sort')).toBe('descending');
      expect(sorted.textContent).toContain('TABLE_STATES.COLUMN.TOTAL');
      const table = [...root.querySelectorAll<HTMLElement>('thead th')].find((th) =>
        th.textContent?.includes('TABLE_STATES.COLUMN.TABLE'),
      )!;
      table.querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('name');
      list().flush(page([row()]));
      await view();
      const total = [...root.querySelectorAll<HTMLElement>('thead th')].find((th) =>
        th.textContent?.includes('TABLE_STATES.COLUMN.TOTAL'),
      )!;
      total.querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('total');
      list().flush(page([row()]));
      await view();
      total.querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('-total');
      list().flush(page([row()]));
      await view();
    });

    it('keeps the filters in the URL and starts again from the first page when one changes', async () => {
      const { flush, choose, search, list, summary, view } = await render('?cursor=abc');
      await flush([row()]);
      await choose('TABLE_STATES.FILTER.STATUS', 'PAID');
      expect(search().get('status')).toBe('PAID');
      expect(search().has('cursor')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      await choose('TABLE_STATES.FILTER.STATUS', '');
      expect(search().has('status')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
    });

    it('a company restricts the places and forgets the place and the room', async () => {
      const { flush, choose, field, search, list, summary, view } = await render(
        `?placeId=${BAR}&roomId=z9`,
      );
      await flush([row()]);
      expect([...field('TABLE_STATES.FILTER.PLACE')!.options].map((o) => o.text)).toEqual([
        'TABLE_STATES.FILTER.ALL_PLACES',
        'Bar Centrale',
        'Pub Nord',
      ]);
      await choose('TABLE_STATES.FILTER.COMPANY', COMPANY_2);
      expect(search().get('companyId')).toBe(COMPANY_2);
      expect(search().has('placeId')).toBe(false);
      expect(search().has('roomId')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      expect([...field('TABLE_STATES.FILTER.PLACE')!.options].map((o) => o.text)).toEqual([
        'TABLE_STATES.FILTER.ALL_PLACES',
        'Pub Nord',
      ]);
      await choose('TABLE_STATES.FILTER.COMPANY', '');
      expect(search().has('companyId')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
    });

    it('a place offers its rooms, and changing it forgets the room', async () => {
      const { flush, choose, field, search, list, summary, view, lookups } = await render();
      await flush([row()]);
      expect(field('TABLE_STATES.FILTER.ROOM')!.disabled).toBe(true);
      expect(field('TABLE_STATES.FILTER.ROOM')!.closest('fc-select')?.textContent).toContain(
        'TABLE_STATES.FILTER.ROOM_HINT',
      );
      await choose('TABLE_STATES.FILTER.PLACE', BAR);
      expect(search().get('placeId')).toBe(BAR);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await lookups();
      const room = field('TABLE_STATES.FILTER.ROOM')!;
      expect(room.disabled).toBe(false);
      // The rooms that are not text are left out.
      expect([...room.options].map((o) => o.text)).toEqual([
        'TABLE_STATES.FILTER.ALL_ROOMS',
        'Sala',
        'Terrazza',
      ]);
      await choose('TABLE_STATES.FILTER.ROOM', 'z9');
      expect(search().get('roomId')).toBe('z9');
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      await choose('TABLE_STATES.FILTER.ROOM', '');
      expect(search().has('roomId')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      await choose('TABLE_STATES.FILTER.PLACE', '');
      expect(search().has('placeId')).toBe(false);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
    });

    it('leaves the filters empty when the lookups fail', async () => {
      const { flush, field } = await render(`?placeId=${BAR}`, {}, { lookups: 'fail' });
      await flush([row()]);
      expect(field('TABLE_STATES.FILTER.PLACE')!.options).toHaveLength(1);
      expect(field('TABLE_STATES.FILTER.ROOM')!.options).toHaveLength(1);
      expect(field('TABLE_STATES.FILTER.COMPANY')!.options).toHaveLength(1);
    });

    it('does not ask for the companies of a user who cannot read them', async () => {
      const { flush, field } = await render('', {
        permissions: ['tableStates:read', 'places:read'],
      });
      await flush([row()]);
      expect(field('TABLE_STATES.FILTER.COMPANY')).toBeNull();
      expect(backend().match((r) => r.url === COMPANIES)).toHaveLength(0);
    });

    it('reads a place with no data on its rooms as having none', async () => {
      const { list, summary, view, field } = await render(`?placeId=${BAR}`);
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      for (const read of backend().match((r) => r.url === `${PLACES}/${BAR}`)) {
        read.flush({ data: { id: BAR } });
      }
      await view();
      expect(field('TABLE_STATES.FILTER.ROOM')!.options).toHaveLength(1);
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor and back to the first page', async () => {
      const { flush, root, view, search, list } = await render();
      await flush([row()], 'next-1');
      const next = () => [
        ...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button'),
      ];
      const named = (key: string) => next().find((b) => b.textContent?.includes(key))!;
      named('PAGINATION.NEXT').click();
      await view();
      expect(search().get('cursor')).toBe('next-1');
      const second = list();
      expect(second.request.params.get('cursor')).toBe('next-1');
      second.flush(page([row({ id: ROW_2 })], null));
      await view();
      named('PAGINATION.PREVIOUS').click();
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
      const { flush, root, view, router, list } = await render();
      await flush([row()], 'next-1');
      const nextButton = () =>
        [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
          b.textContent?.includes('PAGINATION.NEXT'),
        )!;
      nextButton().click();
      await view();
      list().flush(page([row()], null));
      await view();
      const previous = () =>
        [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
          b.textContent?.includes('PAGINATION.PREVIOUS'),
        )!;
      expect(previous().disabled).toBe(false);
      await router.navigateByUrl(`/groups/${OTHER_GROUP}/table-states`);
      await view();
      for (const request of backend().match((r) =>
        r.url.startsWith(`${API}/v1/groups/${OTHER_GROUP}`),
      )) {
        request.flush({ data: [], page: { limit: 50, next: null } });
      }
      await view();
      expect(previous().disabled).toBe(true);
    });
  });

  describe('refresh', () => {
    it('reads the list and the totals again, and never by itself', async () => {
      const { flush, button, view, list, summary, rows, cells } = await render();
      await flush([row()]);
      // Nothing is asked again without the user.
      await view();
      expect(backend().match((r) => r.url === LIST || r.url === SUMMARY)).toHaveLength(0);
      button('TABLE_STATES.REFRESH').click();
      await view();
      expect(button('TABLE_STATES.REFRESH').getAttribute('aria-busy')).toBe('true');
      list().flush(page([row({ tableName: 'T9' }), STUCK]));
      summary().flush({ data: { covers: 1, total: 1 } });
      await view();
      expect(rows()).toHaveLength(2);
      expect(cells(0)[2]).toBe('T9');
      expect(button('TABLE_STATES.REFRESH').getAttribute('aria-busy')).toBeNull();
    });
  });

  describe('errors', () => {
    it('shows the error with the request id and retries', async () => {
      const { list, summary, root, view, lookups } = await render();
      list().flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-1' },
      });
      summary().flush({ data: { covers: 0, total: 0 } });
      await lookups();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('TABLE_STATES.LOAD_ERROR');
      expect(state.textContent).toContain('req-1');
      expect(root.querySelector('table')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      list().flush(page([row()]));
      summary().flush({ data: { covers: 1, total: 1 } });
      await view();
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    });

    it.each([
      [503, 'SERVICE_UNAVAILABLE', undefined, 'TABLE_STATES.TOO_SLOW'],
      [403, 'FEATURE_DISABLED', undefined, 'ERRORS.API.FEATURE_DISABLED'],
      [429, 'RATE_LIMITED', '90', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s', async (status, code, retryAfter, message) => {
      const { list, summary, root, lookups } = await render();
      list().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      summary().flush({ data: { covers: 0, total: 0 } });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(message);
    });

    it('reports a network failure generically', async () => {
      const { list, summary, root, lookups } = await render();
      list().error(new ProgressEvent('error'));
      summary().flush({ data: { covers: 0, total: 0 } });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.NETWORK_ERROR',
      );
    });
  });

  describe('clean-up', () => {
    it('is only offered with the permission to clear', async () => {
      const first = await render();
      await first.flush([row()]);
      expect(first.root.querySelector('fc-table-states-clear')).toBeNull();
    });

    it('offers every place, starts from the one of the filter and reads again after it', async () => {
      const { flush, root, view, list, summary, button } = await render(`?placeId=${PUB}`, {
        permissions: [...READ, 'tableStates:clear'],
      });
      await flush([row()]);
      expect(root.querySelector('fc-table-states-clear')).not.toBeNull();
      button('TABLE_STATES.CLEAR.ACTION').click();
      await view();
      const select = root.querySelector<HTMLSelectElement>('dialog select')!;
      expect([...select.options].map((o) => o.text)).toEqual([
        'TABLE_STATES.CLEAR.CHOOSE_PLACE',
        'Bar Centrale',
        'Pub Nord',
      ]);
      expect(select.value).toBe(PUB);
      button('TABLE_STATES.CLEAR.CONFIRM').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${PLACES}/${PUB}/table-states`)
        .flush(null, { status: 204, statusText: 'No Content' });
      await view();
      // The list and the totals are read again.
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      expect(root.querySelector('fc-empty-state')).not.toBeNull();
    });

    it('reads again after an interrupted clean-up, with the dialog still open', async () => {
      const { flush, root, view, list, summary, button } = await render(`?placeId=${PUB}`, {
        permissions: [...READ, 'tableStates:clear'],
      });
      await flush([row()]);
      button('TABLE_STATES.CLEAR.ACTION').click();
      await view();
      button('TABLE_STATES.CLEAR.CONFIRM').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${PLACES}/${PUB}/table-states`)
        .flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      list().flush(page([]));
      summary().flush({ data: { covers: 0, total: 0 } });
      await view();
      expect(root.querySelector('dialog')!.hasAttribute('open')).toBe(true);
      expect(root.querySelector('fc-form-error')).not.toBeNull();
    });
  });
});
