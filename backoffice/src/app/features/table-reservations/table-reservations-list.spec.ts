import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { TableReservationRow } from './table-reservation.types';
import { TableReservationsList } from './table-reservations-list';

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
const LIST = `${BASE}/table-reservations`;
const SUMMARY = `${LIST}/summary`;
const PLACES = `${BASE}/places`;
const COMPANIES = `${BASE}/companies`;
const READ = ['tableReservations:read', 'places:read', 'companies:read', 'profile:read'];

/** The instants the API gets for a day of the browser (both ends included). */
const startOf = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day).toISOString();
const endOf = (year: number, month: number, day: number) =>
  new Date(new Date(year, month - 1, day + 1).getTime() - 1).toISOString();
const TODAY = { from: startOf(2026, 12, 9), to: endOf(2026, 12, 9) };

function row(overrides: Partial<TableReservationRow> = {}): TableReservationRow {
  return {
    id: ROW_1,
    placeId: BAR,
    placeName: 'Bar Centrale',
    date: '2026-12-09T19:30:00.000Z',
    durationMinutes: 90,
    seats: 4,
    status: 'confirmed',
    provider: 'plateform',
    tables: [
      { id: 't1', name: 'T1', roomName: 'Sala' },
      { id: 't2', name: 'T2', roomName: 'Sala' },
    ],
    customerName: 'Mario <b>Rossi</b>',
    phone: '+39 333 1234567',
    notes: 'x'.repeat(100),
    origin: null,
    delivered: null,
    ...overrides,
  };
}

const MANUAL = row({
  id: ROW_2,
  provider: 'manually',
  status: 'unconfirmed',
  notes: 'Seggiolone',
  tables: [],
});
const PUBLIC = row({ id: ROW_2, provider: null, origin: 'public', delivered: false });
const PUBLIC_DELIVERED = row({ id: ROW_3, origin: 'public', delivered: true });
const EMPTY = row({
  id: ROW_3,
  placeName: null,
  date: null,
  seats: null,
  status: null,
  provider: null,
  tables: [{ id: 't9', name: null, roomName: null }],
  customerName: null,
  phone: null,
  notes: null,
});
const UNKNOWN = row({ id: ROW_3, status: 'brand-new', provider: 'newbooking' });

const page = (data: TableReservationRow[], next: string | null = null) => ({
  data,
  page: { limit: 50, next },
});
const refs = (items: { id: string; name: string; companyId?: string }[]) => ({
  data: items,
  page: { limit: 100, next: null },
});

interface Options {
  /** Whether the lookups (places, companies) fail. */
  lookups?: 'ok' | 'fail';
  group?: string;
}

async function render(query = '', profile: Partial<Profile> = {}, options: Options = {}) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/table-reservations', component: TableReservationsList },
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
  await harness.navigateByUrl(`/groups/${options.group ?? GROUP}/table-reservations${query}`);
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
  /** Answers the lookups the page makes at the start (places and companies). */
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
    await view();
  };
  const flush = async (data: TableReservationRow[], next: string | null = null) => {
    list().flush(page(data, next));
    summary().flush({ data: { count: 12, seats: 1234 } });
    await lookups();
  };
  /** Answers the list and the totals of a change of filter. */
  const reload = async (data: TableReservationRow[] = []) => {
    list().flush(page(data));
    summary().flush({ data: { count: 0, seats: 0 } });
    await view();
  };
  const rows = () => [...root.querySelectorAll('tbody tr')];
  const cells = (index: number) =>
    [...rows()[index].querySelectorAll('th, td')].map((c) => c.textContent?.trim());
  const headers = () => [...root.querySelectorAll('thead th')].map((c) => c.textContent?.trim());
  const search = () => new URL(router.url, 'http://x').searchParams;
  const label = (text: string) =>
    [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === text);
  const field = (text: string) => {
    const found = label(text);
    return found === undefined ? null : root.querySelector<HTMLSelectElement>(`#${found.htmlFor}`);
  };
  const input = (text: string) => root.querySelector<HTMLInputElement>(`#${label(text)!.htmlFor}`)!;
  const choose = async (text: string, value: string) => {
    const control = field(text)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const type = async (text: string, value: string) => {
    const control = input(text);
    control.value = value;
    control.dispatchEvent(new Event('input'));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  return {
    root,
    router,
    harness,
    view,
    list,
    summary,
    flush,
    reload,
    lookups,
    params,
    rows,
    cells,
    headers,
    search,
    field,
    input,
    choose,
    type,
    button,
  };
}

describe('TableReservationsList', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 15, 30));
  });

  afterEach(() => {
    for (const request of backend().match(() => true)) {
      if (!request.cancelled) {
        request.flush({ data: [], page: { limit: 100, next: null } });
      }
    }
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('table', () => {
    it('opens on today, latest first, with the days as instants of the browser', async () => {
      const { list, summary, params, lookups, input } = await render();
      const request = list();
      expect(params(request)).toEqual({ ...TODAY, sort: '-date', limit: '50' });
      const totals = summary();
      expect(params(totals)).toEqual(TODAY);
      request.flush(page([]));
      totals.flush({ data: { count: 0, seats: 0 } });
      await lookups();
      expect(input('TABLE_RESERVATIONS.FILTER.FROM').value).toBe('2026-12-09');
      expect(input('TABLE_RESERVATIONS.FILTER.TO').value).toBe('2026-12-09');
    });

    it('shows the columns, the state with its label and the source only when it is not manual', async () => {
      const { flush, cells, headers, rows, root } = await render();
      await flush([row(), MANUAL, EMPTY]);
      expect(root.querySelector('h1')?.textContent).toBe('TABLE_RESERVATIONS.TITLE');
      expect(root.querySelector('caption')?.textContent?.trim()).toBe('TABLE_RESERVATIONS.TITLE');
      expect(headers()).toEqual([
        'TABLE_RESERVATIONS.COLUMN.PROVIDER',
        'TABLE_RESERVATIONS.COLUMN.PLACE',
        'TABLE_RESERVATIONS.COLUMN.DATE',
        'TABLE_RESERVATIONS.COLUMN.SEATS',
        'TABLE_RESERVATIONS.COLUMN.STATUS',
        'TABLE_RESERVATIONS.COLUMN.TABLES',
        'TABLE_RESERVATIONS.COLUMN.NAME',
        'TABLE_RESERVATIONS.COLUMN.PHONE',
        'TABLE_RESERVATIONS.COLUMN.NOTES',
      ]);
      expect(rows()).toHaveLength(3);
      const first = cells(0);
      expect(first[0]).toBe('TABLE_RESERVATIONS.PROVIDER.plateform');
      expect(first[1]).toBe('Bar Centrale');
      expect(first[2]).toMatch(/2026/);
      expect(first[3]).toBe('4');
      expect(first[4]).toContain('TABLE_RESERVATIONS.STATUS.confirmed');
      expect(first.slice(5, 8)).toEqual(['T1, T2', 'Mario <b>Rossi</b>', '+39 333 1234567']);
      // A long note is cut, the whole text is in the detail.
      expect(first[8]).toBe(`${'x'.repeat(60)}…`);
      expect(cells(1)[0]).toBe('—');
      expect(cells(1)[5]).toBe('—');
      expect(cells(1)[8]).toBe('Seggiolone');
    });

    it('shows the origin of a public reservation and whether the point of sale confirmed it', async () => {
      const { flush, cells, root } = await render();
      await flush([PUBLIC, PUBLIC_DELIVERED, row()]);
      expect(cells(0)[0]).toContain('TABLE_RESERVATIONS.ORIGIN.public');
      expect(cells(0)[4]).toContain('TABLE_RESERVATIONS.DELIVERED.NO');
      expect(cells(1)[0]).toContain('TABLE_RESERVATIONS.PROVIDER.plateform');
      expect(cells(1)[0]).toContain('TABLE_RESERVATIONS.ORIGIN.public');
      expect(cells(1)[4]).toContain('TABLE_RESERVATIONS.DELIVERED.YES');
      expect(cells(2)[0]).not.toContain('TABLE_RESERVATIONS.ORIGIN.public');
      expect(cells(2)[4]).not.toContain('TABLE_RESERVATIONS.DELIVERED');
      expect(root.querySelectorAll('tbody .delivered')).toHaveLength(2);
    });

    it('shows dashes and a missing state for the missing data of a reservation', async () => {
      const { flush, cells } = await render();
      await flush([EMPTY]);
      expect(cells(0).slice(0, 2)).toEqual(['—', '—']);
      expect(cells(0)[2]).toBe('—');
      expect(cells(0)[3]).toBe('—');
      expect(cells(0)[4]).toContain('TABLE_RESERVATIONS.STATUS_NONE');
      expect(cells(0).slice(5)).toEqual(['—', '—', '—', '—']);
    });

    it('shows the text of a state and a source it does not know, as it is', async () => {
      const { flush, cells, root } = await render();
      await flush([UNKNOWN]);
      expect(cells(0)[0]).toBe('newbooking');
      expect(cells(0)[4]).toContain('brand-new');
      expect(root.querySelector('tbody fc-status-badge')?.getAttribute('data-tone')).toBe(
        'neutral',
      );
    });

    it('shows hostile text as text, never as markup', async () => {
      const { flush, root } = await render();
      await flush([row({ customerName: '<img src=x onerror=alert(1)>' })]);
      expect(root.querySelector('tbody img')).toBeNull();
      expect(root.querySelector('tbody')?.textContent).toContain('<img src=x');
    });

    it('links each reservation to its detail with a name that says which one it is', async () => {
      const { flush, root } = await render();
      await flush([row(), EMPTY]);
      const links = [...root.querySelectorAll<HTMLAnchorElement>('tbody a')];
      expect(links[0].getAttribute('href')).toBe(`/groups/${GROUP}/table-reservations/${ROW_1}`);
      expect(links[0].getAttribute('aria-label')).toMatch(
        /^TABLE_RESERVATIONS\.OPEN_LABEL \{"name":"Mario <b>Rossi<\/b>","date":".*2026.*","place":"Bar Centrale"\}$/,
      );
      expect(links[1].getAttribute('aria-label')).toContain('"name":"—","date":"—","place":"—"');
      expect(root.querySelector('tbody th')?.contains(links[0])).toBe(true);
    });

    it('writes the status with text, never with the color alone', async () => {
      const { flush, root } = await render();
      await flush([row({ status: 'arrived' }), row({ id: ROW_2, status: 'rejected' })]);
      const badges = [...root.querySelectorAll('tbody fc-status-badge')];
      expect(badges.map((b) => [b.textContent?.trim(), b.getAttribute('data-tone')])).toEqual([
        ['TABLE_RESERVATIONS.STATUS.arrived', 'success'],
        ['TABLE_RESERVATIONS.STATUS.rejected', 'danger'],
      ]);
    });

    it('shows a loading table, then the empty state', async () => {
      const { list, summary, root, view, lookups } = await render();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      list().flush(page([]));
      summary().flush({ data: { count: 0, seats: 0 } });
      await lookups();
      await view();
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'TABLE_RESERVATIONS.EMPTY_MESSAGE',
      );
    });
  });

  describe('totals', () => {
    it('shows the number of reservations and the seats of the filtered ones', async () => {
      const { flush, root } = await render();
      await flush([row()]);
      const summary = root.querySelector('.summary')!;
      expect(summary.getAttribute('aria-label')).toBe('TABLE_RESERVATIONS.SUMMARY.TITLE');
      expect([...summary.querySelectorAll('dt')].map((t) => t.textContent)).toEqual([
        'TABLE_RESERVATIONS.SUMMARY.COUNT',
        'TABLE_RESERVATIONS.SUMMARY.SEATS',
      ]);
      expect([...summary.querySelectorAll('dd')].map((t) => t.textContent)).toEqual(['12', '1234']);
    });

    it('says it is loading, then says when it cannot be computed', async () => {
      const { list, summary, root, view } = await render();
      expect(root.querySelector('.summary-loading')?.textContent).toContain('COMMON.LOADING');
      list().flush(page([]));
      summary().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(root.querySelector('.summary-error')?.textContent).toContain(
        'TABLE_RESERVATIONS.TOO_SLOW',
      );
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

    it('sends the valid filters, the days, the order and the page of the URL', async () => {
      const { list, summary, params, lookups, field, input } = await render(
        `?companyId=${COMPANY}&placeId=${BAR}&status=arrived&from=2026-12-01&to=2026-12-05&sort=seats&limit=25&cursor=abc`,
      );
      const request = list();
      const days = { from: startOf(2026, 12, 1), to: endOf(2026, 12, 5) };
      expect(params(request)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        status: 'arrived',
        ...days,
        sort: 'seats',
        limit: '25',
        cursor: 'abc',
      });
      const totals = summary();
      expect(params(totals)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        status: 'arrived',
        ...days,
      });
      request.flush(page([]));
      totals.flush({ data: { count: 0, seats: 0 } });
      await lookups();
      expect(field('TABLE_RESERVATIONS.FILTER.STATUS')!.value).toBe('arrived');
      expect(field('TABLE_RESERVATIONS.FILTER.PLACE')!.value).toBe(BAR);
      expect(field('TABLE_RESERVATIONS.FILTER.COMPANY')!.value).toBe(COMPANY);
      expect(input('TABLE_RESERVATIONS.FILTER.FROM').value).toBe('2026-12-01');
      expect(input('TABLE_RESERVATIONS.FILTER.TO').value).toBe('2026-12-05');
    });

    it('sends the origin to the list and to the totals, and shows it chosen', async () => {
      const { list, summary, params, lookups, field } = await render('?origin=public');
      const request = list();
      expect(params(request)).toEqual({ origin: 'public', ...TODAY, sort: '-date', limit: '50' });
      const totals = summary();
      expect(params(totals)).toEqual({ origin: 'public', ...TODAY });
      request.flush(page([]));
      totals.flush({ data: { count: 0, seats: 0 } });
      await lookups();
      expect(field('TABLE_RESERVATIONS.FILTER.ORIGIN')!.value).toBe('public');
    });

    it('keeps the origin in the URL and removes it when cleared', async () => {
      const { flush, choose, search, reload } = await render('?cursor=abc');
      await flush([row()]);
      await choose('TABLE_RESERVATIONS.FILTER.ORIGIN', 'public');
      expect(search().get('origin')).toBe('public');
      expect(search().has('cursor')).toBe(false);
      await reload();
      await choose('TABLE_RESERVATIONS.FILTER.ORIGIN', '');
      expect(search().has('origin')).toBe(false);
      await reload();
    });

    it('leaves an end open when the URL has only one day', async () => {
      const { list, summary, params, lookups } = await render('?from=2026-12-01');
      const request = list();
      expect(params(request)).toEqual({ from: startOf(2026, 12, 1), sort: '-date', limit: '50' });
      const totals = summary();
      expect(params(totals)).toEqual({ from: startOf(2026, 12, 1) });
      request.flush(page([]));
      totals.flush({ data: { count: 0, seats: 0 } });
      await lookups();
    });

    it('goes back to today when the days of the URL are not real, and drops what is not valid', async () => {
      const { list, summary, params, lookups } = await render(
        '?companyId=x&placeId=zzz&status=refused&from=2026-02-30&to=nope&sort=placeName&limit=7',
      );
      const request = list();
      expect(params(request)).toEqual({ ...TODAY, sort: '-date', limit: '50' });
      expect(params(summary())).toEqual(TODAY);
      request.flush(page([]));
      await lookups();
    });

    it('marks the sorted column and changes the order from the header', async () => {
      const { flush, root, view, search, list } = await render();
      await flush([row()]);
      const sorted = root.querySelector('thead th[aria-sort]')!;
      expect(sorted.getAttribute('aria-sort')).toBe('descending');
      expect(sorted.textContent).toContain('TABLE_RESERVATIONS.COLUMN.DATE');
      const header = (key: string) =>
        [...root.querySelectorAll<HTMLElement>('thead th')].find((th) =>
          th.textContent?.includes(key),
        )!;
      header('COLUMN.DATE').querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('date');
      list().flush(page([row()]));
      await view();
      header('COLUMN.SEATS').querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('seats');
      list().flush(page([row()]));
      await view();
      header('COLUMN.SEATS').querySelector('button')!.click();
      await view();
      expect(search().get('sort')).toBe('-seats');
      list().flush(page([row()]));
      await view();
    });

    it('keeps the filters in the URL and starts again from the first page when one changes', async () => {
      const { flush, choose, search, reload } = await render('?cursor=abc');
      await flush([row()]);
      await choose('TABLE_RESERVATIONS.FILTER.STATUS', 'ended');
      expect(search().get('status')).toBe('ended');
      expect(search().has('cursor')).toBe(false);
      await reload();
      await choose('TABLE_RESERVATIONS.FILTER.STATUS', '');
      expect(search().has('status')).toBe(false);
      await reload();
    });

    it('offers the eleven states', async () => {
      const { flush, field } = await render();
      await flush([row()]);
      expect([...field('TABLE_RESERVATIONS.FILTER.STATUS')!.options].map((o) => o.value)).toEqual([
        '',
        'confirmed',
        'unconfirmed',
        'rejected',
        'arrived',
        'notArrived',
        'deleted',
        'ended',
        'waitingCard',
        'tableReady',
        'onQueue',
        'waitingList',
      ]);
    });

    it('a company restricts the places and forgets the place', async () => {
      const { flush, choose, field, search, reload } = await render(`?placeId=${BAR}`);
      await flush([row()]);
      expect([...field('TABLE_RESERVATIONS.FILTER.PLACE')!.options].map((o) => o.text)).toEqual([
        'TABLE_RESERVATIONS.FILTER.ALL_PLACES',
        'Bar Centrale',
        'Pub Nord',
      ]);
      await choose('TABLE_RESERVATIONS.FILTER.COMPANY', COMPANY_2);
      expect(search().get('companyId')).toBe(COMPANY_2);
      expect(search().has('placeId')).toBe(false);
      await reload();
      expect([...field('TABLE_RESERVATIONS.FILTER.PLACE')!.options].map((o) => o.text)).toEqual([
        'TABLE_RESERVATIONS.FILTER.ALL_PLACES',
        'Pub Nord',
      ]);
      await choose('TABLE_RESERVATIONS.FILTER.COMPANY', '');
      expect(search().has('companyId')).toBe(false);
      await reload();
    });

    it('filters by place', async () => {
      const { flush, choose, search, reload } = await render();
      await flush([row()]);
      await choose('TABLE_RESERVATIONS.FILTER.PLACE', PUB);
      expect(search().get('placeId')).toBe(PUB);
      await reload();
      await choose('TABLE_RESERVATIONS.FILTER.PLACE', '');
      expect(search().has('placeId')).toBe(false);
      await reload();
    });

    it('leaves the filters empty when the lookups fail', async () => {
      const { flush, field } = await render(`?placeId=${BAR}`, {}, { lookups: 'fail' });
      await flush([row()]);
      expect(field('TABLE_RESERVATIONS.FILTER.PLACE')!.options).toHaveLength(1);
      expect(field('TABLE_RESERVATIONS.FILTER.COMPANY')!.options).toHaveLength(1);
    });

    it('does not ask for the companies of a user who cannot read them', async () => {
      const { flush, field } = await render('', {
        permissions: ['tableReservations:read', 'places:read'],
      });
      await flush([row()]);
      expect(field('TABLE_RESERVATIONS.FILTER.COMPANY')).toBeNull();
      expect(backend().match((r) => r.url === COMPANIES)).toHaveLength(0);
    });
  });

  describe('days', () => {
    it('writes both days of today when one of them is changed and the URL has none', async () => {
      const { flush, type, search, reload, input } = await render('?cursor=abc');
      await flush([row()]);
      await type('TABLE_RESERVATIONS.FILTER.FROM', '2026-12-01');
      expect(search().get('from')).toBe('2026-12-01');
      expect(search().get('to')).toBe('2026-12-09');
      expect(search().has('cursor')).toBe(false);
      await reload();
      expect(input('TABLE_RESERVATIONS.FILTER.TO').value).toBe('2026-12-09');
    });

    it('writes both days of today when the last day is changed and the URL has none', async () => {
      const { flush, type, search, reload } = await render();
      await flush([row()]);
      await type('TABLE_RESERVATIONS.FILTER.TO', '2026-12-20');
      expect(search().get('from')).toBe('2026-12-09');
      expect(search().get('to')).toBe('2026-12-20');
      await reload();
    });

    it('clearing a day while the URL has none keeps the other one, open on the other side', async () => {
      const { flush, type, search, list, summary, view, params } = await render();
      await flush([row()]);
      await type('TABLE_RESERVATIONS.FILTER.FROM', '');
      expect(search().has('from')).toBe(false);
      expect(search().get('to')).toBe('2026-12-09');
      const request = list();
      expect(params(request)).toEqual({ to: TODAY.to, sort: '-date', limit: '50' });
      request.flush(page([]));
      summary().flush({ data: { count: 0, seats: 0 } });
      await view();
    });

    it('changes the last day and clears one end of a range of the URL', async () => {
      const { flush, type, search, reload } = await render('?from=2026-12-01&to=2026-12-05');
      await flush([row()]);
      await type('TABLE_RESERVATIONS.FILTER.TO', '2026-12-07');
      expect(search().get('from')).toBe('2026-12-01');
      expect(search().get('to')).toBe('2026-12-07');
      await reload();
      await type('TABLE_RESERVATIONS.FILTER.FROM', '');
      expect(search().has('from')).toBe(false);
      expect(search().get('to')).toBe('2026-12-07');
      await reload();
    });

    it('does not read anything when the last day comes before the first, and says so', async () => {
      const { root, input, lookups } = await render('?from=2026-12-05&to=2026-12-01');
      await lookups();
      expect(backend().match((r) => r.url === LIST || r.url === SUMMARY)).toHaveLength(0);
      expect(root.querySelector('table')).toBeNull();
      expect(root.querySelector('.summary')).toBeNull();
      expect(root.textContent).toContain('TABLE_RESERVATIONS.FIX_RANGE');
      const end = input('TABLE_RESERVATIONS.FILTER.TO');
      expect(end.getAttribute('aria-invalid')).toBe('true');
      expect(
        root.querySelector('fc-text-field [role="alert"], fc-text-field [aria-live]'),
      ).not.toBeNull();
      expect(root.textContent).toContain('TABLE_RESERVATIONS.FILTER.RANGE_ERROR');
    });

    it('reads again once the range is corrected', async () => {
      const { type, lookups, list, summary, view, root } = await render(
        '?from=2026-12-05&to=2026-12-01',
      );
      await lookups();
      await type('TABLE_RESERVATIONS.FILTER.TO', '2026-12-06');
      list().flush(page([row()]));
      summary().flush({ data: { count: 1, seats: 4 } });
      await view();
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor and back to the first page', async () => {
      const { flush, root, view, search, list } = await render();
      await flush([row()], 'next-1');
      const named = (key: string) =>
        [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
          b.textContent?.includes(key),
        )!;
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
      const button = (key: string) =>
        [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
          b.textContent?.includes(key),
        )!;
      button('PAGINATION.NEXT').click();
      await view();
      list().flush(page([row()], null));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      await router.navigateByUrl(`/groups/${OTHER_GROUP}/table-reservations`);
      await view();
      for (const request of backend().match((r) =>
        r.url.startsWith(`${API}/v1/groups/${OTHER_GROUP}`),
      )) {
        request.flush({ data: [], page: { limit: 50, next: null } });
      }
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
    });
  });

  describe('refresh', () => {
    it('reads the list and the totals again, and never by itself', async () => {
      const { flush, button, view, list, summary, rows, cells } = await render();
      await flush([row()]);
      await view();
      expect(backend().match((r) => r.url === LIST || r.url === SUMMARY)).toHaveLength(0);
      button('TABLE_RESERVATIONS.REFRESH').click();
      await view();
      expect(button('TABLE_RESERVATIONS.REFRESH').getAttribute('aria-busy')).toBe('true');
      list().flush(page([row({ placeName: 'Pub Nord' }), MANUAL]));
      summary().flush({ data: { count: 1, seats: 1 } });
      await view();
      expect(rows()).toHaveLength(2);
      expect(cells(0)[1]).toBe('Pub Nord');
      expect(button('TABLE_RESERVATIONS.REFRESH').getAttribute('aria-busy')).toBeNull();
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
      summary().flush({ data: { count: 0, seats: 0 } });
      await lookups();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('TABLE_RESERVATIONS.LOAD_ERROR');
      expect(state.textContent).toContain('req-1');
      expect(root.querySelector('table')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      list().flush(page([row()]));
      summary().flush({ data: { count: 1, seats: 1 } });
      await view();
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    });

    it.each([
      [503, 'SERVICE_UNAVAILABLE', undefined, 'TABLE_RESERVATIONS.TOO_SLOW'],
      [403, 'FEATURE_DISABLED', undefined, 'ERRORS.API.FEATURE_DISABLED'],
      [403, 'FORBIDDEN', undefined, 'ERRORS.API.FORBIDDEN'],
      [429, 'RATE_LIMITED', '90', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s %s', async (status, code, retryAfter, message) => {
      const { list, summary, root, lookups } = await render();
      list().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      summary().flush({ data: { count: 0, seats: 0 } });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(message);
    });

    it('reports a network failure generically', async () => {
      const { list, summary, root, lookups } = await render();
      list().error(new ProgressEvent('error'));
      summary().flush({ data: { count: 0, seats: 0 } });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.NETWORK_ERROR',
      );
    });
  });
});
