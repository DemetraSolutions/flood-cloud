import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { RoomsLogList } from './rooms-log-list';
import { defaultPeriod } from './rooms-log-period';
import { RoomsLogRow } from './rooms-log.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const USER = '665f1c2e9b1d4a0012ab3411';
const ROW_1 = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/rooms-log`;
const EXPORT = `${LIST}/export`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const PLACES = `${BASE}/places`;
const COMPANIES = `${BASE}/companies`;
const USERS = `${BASE}/users`;
const READ = ['roomsLog:read', 'places:read', 'companies:read', 'users:read', 'profile:read'];
const FROM = '2026-12-01T00:00:00.000Z';
const TO = '2026-12-02T00:00:00.000Z';
const PERIOD = `from=${FROM}&to=${TO}`;

function row(overrides: Partial<RoomsLogRow> = {}): RoomsLogRow {
  return {
    id: ROW_1,
    date: '2026-12-01T10:30:00.000Z',
    operation: 'price_change',
    companyId: COMPANY,
    placeId: BAR,
    placeName: 'Bar Centrale',
    operator: { id: USER, name: 'Rossi Mario' },
    table: { id: 'p4n7c1z6b2', name: 'T1', roomId: 'k3j9x2m1q8', roomName: 'Sala', status: 'BUSY' },
    total: 42.5,
    totalWithoutDiscount: null,
    discountPercentage: null,
    discountValue: null,
    customerName: 'Anna Bianchi',
    product: { name: 'Birra', quantity: 2, price: 5.5, sent: true },
    modification: null,
    message: 'Errore di battitura',
    move: null,
    reservation: null,
    delivery: null,
    ...overrides,
  };
}

const EMPTY = row({
  id: '665f1c2e9b1d4a0012ab3402',
  date: null,
  operation: null,
  placeName: null,
  operator: null,
  table: null,
  total: null,
  customerName: null,
  product: null,
  message: null,
});
const UNKNOWN = row({
  id: '665f1c2e9b1d4a0012ab3403',
  operation: 'brand_new_event',
  operator: { id: null, name: null },
  table: { id: null, name: null, roomId: null, roomName: null, status: 'MYSTERY' },
  product: null,
});
const MOVE = row({
  id: '665f1c2e9b1d4a0012ab3404',
  operation: 'move_products',
  product: null,
  move: {
    from: { id: 'a', name: 'T1', roomId: 'r', roomName: 'Sala' },
    to: { id: 'b', name: 'T9', roomId: 'r2', roomName: 'Terrazza' },
    products: [
      { name: 'P1', quantity: 1 },
      { name: 'P2', quantity: 2 },
    ],
    productsCount: 5,
  },
});

const page = (data: RoomsLogRow[], next: string | null = null) => ({
  data,
  page: { limit: 50, next },
});
const refs = (items: { id: string; name: string; companyId?: string }[]) => ({
  data: items,
  page: { limit: 100, next: null },
});

interface Options {
  lookups?: 'ok' | 'fail';
  /** What the place answers, instead of the one with rooms and tables. */
  place?: object;
}

async function render(query = '', profile: Partial<Profile> = {}, options: Options = {}) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/rooms-log', component: RoomsLogList },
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
  await harness.navigateByUrl(`/groups/${GROUP}/rooms-log${query}`);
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
  /** Answers the lookups the page makes at the start. */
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
    answer(USERS, {
      data: [
        {
          id: USER,
          username: 'mrossi',
          firstName: 'Mario',
          lastName: 'Rossi',
          hiddenInStats: false,
        },
        {
          id: '665f1c2e9b1d4a0012ab3412',
          username: 'ghost',
          firstName: '',
          lastName: '',
          hiddenInStats: true,
        },
        {
          id: '665f1c2e9b1d4a0012ab3413',
          username: 'cassa',
          firstName: '',
          lastName: '',
          hiddenInStats: false,
        },
      ],
      page: { limit: 100, next: null },
    });
    for (const place of [BAR, PUB]) {
      answer(
        `${PLACES}/${place}`,
        options.place ?? {
          data: {
            id: place,
            rooms: {
              items: [
                {
                  id: 'k3j9x2m1q8',
                  name: 'Sala',
                  tables: [
                    { id: 'p4n7c1z6b2', name: 'T1' },
                    { id: 'q1', name: 'T2' },
                    { id: 7, name: 'Broken' },
                    { id: 'x1', name: 3 },
                  ],
                },
                { id: 'z9', name: 'Terrazza', tables: [{ id: 'z9t1', name: 'A1' }] },
                { id: 'w1', name: 'Senza tavoli', tables: 'nope' },
                { id: 'w2', tables: [{ id: 'w2t1', name: 'B1' }] },
                { id: 7, name: 'Broken' },
              ],
            },
          },
        },
      );
    }
    await view();
  };
  const flush = async (data: RoomsLogRow[], next: string | null = null) => {
    list().flush(page(data, next));
    await lookups();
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
    return found === undefined
      ? null
      : root.querySelector<HTMLSelectElement | HTMLInputElement>(`#${found.htmlFor}`);
  };
  const choose = async (text: string, value: string) => {
    const control = field(text)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const type = async (text: string, value: string) => {
    const control = field(text)!;
    control.value = value;
    control.dispatchEvent(new Event('input'));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  /** Chooses a format of the export menu. */
  const exportAs = async (format: 'CSV' | 'XLSX') => {
    button('SHARED.EXPORT.LABEL').click();
    await view();
    button(`SHARED.EXPORT.${format}`).click();
    await view();
  };
  const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);
  return {
    root,
    router,
    harness,
    view,
    list,
    flush,
    lookups,
    params,
    rows,
    cells,
    headers,
    search,
    label,
    field,
    choose,
    type,
    button,
    exportAs,
    toasts,
  };
}

describe('RoomsLogList', () => {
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
    it('reads the first page of today, from 00:00 to 00:00 of tomorrow of the browser', async () => {
      const { list, params, lookups, field } = await render();
      const request = list();
      const today = defaultPeriod(new Date());
      expect(params(request)).toEqual({ from: today.from, to: today.to, limit: '50' });
      request.flush(page([]));
      await lookups();
      expect(field('ROOMS_LOG.FILTER.FROM')!.value).toMatch(/^\d{4}-\d{2}-\d{2}T00:00$/);
      expect(field('ROOMS_LOG.FILTER.TO')!.value).toMatch(/^\d{4}-\d{2}-\d{2}T00:00$/);
    });

    it('shows the columns, the event with its label and the details', async () => {
      const { flush, cells, headers, rows, root } = await render(`?${PERIOD}`);
      await flush([row(), MOVE]);
      expect(root.querySelector('h1')?.textContent).toBe('ROOMS_LOG.TITLE');
      expect(root.querySelector('caption')?.textContent?.trim()).toBe('ROOMS_LOG.TITLE');
      expect(headers()).toEqual([
        'ROOMS_LOG.COLUMN.DATE',
        'ROOMS_LOG.COLUMN.PLACE',
        'ROOMS_LOG.COLUMN.OPERATOR',
        'ROOMS_LOG.COLUMN.OPERATION',
        'ROOMS_LOG.COLUMN.LOCATION',
        'ROOMS_LOG.COLUMN.STATUS',
        'ROOMS_LOG.COLUMN.DETAILS',
        'ROOMS_LOG.COLUMN.TOTAL',
        'ROOMS_LOG.COLUMN.CUSTOMER',
        'ROOMS_LOG.COLUMN.MESSAGE',
      ]);
      expect(rows()).toHaveLength(2);
      const first = cells(0);
      expect(first[0]).toContain('2026');
      expect(first[1]).toBe('Bar Centrale');
      expect(first[2]).toBe('Rossi Mario');
      expect(first[3]).toBe('ROOMS_LOG.OPERATION.price_change');
      expect(first[4]).toBe('Sala / T1');
      expect(first[5]).toBe('TABLE_STATES.STATUS.BUSY');
      expect(first[6]).toContain('ROOMS_LOG.DETAIL.PRODUCT');
      expect(first[6]).toContain('ROOMS_LOG.DETAIL.SENT');
      expect(first[7]).toMatch(/42,50\s€/);
      expect(first[8]).toBe('Anna Bianchi');
      expect(first[9]).toBe('Errore di battitura');
      const moved = cells(1);
      expect(moved[3]).toBe('ROOMS_LOG.OPERATION.move_products');
      expect(moved[4]).toBe('Sala / T1 → Terrazza / T9');
      expect(moved[6]).toContain('ROOMS_LOG.DETAIL.MOVED');
      expect(moved[6]).toContain('ROOMS_LOG.DETAIL.MORE');
      expect(root.querySelectorAll('tbody tr:first-child .details li')).toHaveLength(1);
    });

    it('shows a dash for what a row does not have, and an unknown event as stored', async () => {
      const { flush, cells } = await render(`?${PERIOD}`);
      await flush([EMPTY, UNKNOWN]);
      expect(cells(0)).toEqual([
        '—',
        '—',
        '—',
        'ROOMS_LOG.OPERATION.NONE',
        '—',
        '—',
        '—',
        '—',
        '—',
        '—',
      ]);
      const unknown = cells(1);
      expect(unknown[2]).toBe('—');
      expect(unknown[3]).toBe('brand_new_event');
      expect(unknown[4]).toBe('—');
      expect(unknown[5]).toBe('TABLE_STATES.STATUS.UNKNOWN');
    });

    it('shows no HTML a row carries: text only', async () => {
      const { flush, root } = await render(`?${PERIOD}`);
      await flush([
        row({
          message: '<img src=x onerror=alert(1)>',
          customerName: '<b>x</b>',
          operation: '<script>1</script>',
        }),
      ]);
      expect(root.querySelector('tbody img, tbody b, tbody script')).toBeNull();
      expect(root.querySelector('tbody')!.textContent).toContain('<img src=x onerror=alert(1)>');
    });

    it('shows the empty state', async () => {
      const { flush, root } = await render(`?${PERIOD}`);
      await flush([]);
      expect(root.textContent).toContain('ROOMS_LOG.EMPTY');
      expect(root.querySelector('tbody fc-empty-state')).not.toBeNull();
      expect(root.querySelector('.details')).toBeNull();
    });

    it('shows the loading state while the list is read', async () => {
      const { root, view, list, lookups } = await render(`?${PERIOD}`);
      await view();
      expect(root.querySelector('[aria-busy="true"]')).not.toBeNull();
      list().flush(page([]));
      await lookups();
      expect(root.querySelector('table[aria-busy="true"]')).toBeNull();
    });
  });

  describe('filters in the URL', () => {
    it('sends every valid filter and the period', async () => {
      const query =
        `?${PERIOD}&companyId=${COMPANY}&placeId=${BAR}&roomId=k3j9x2m1q8&tableId=p4n7c1z6b2` +
        `&operatorId=${USER}&operation=sent_delete_product&limit=25`;
      const { list, params, lookups, field } = await render(query);
      const request = list();
      expect(params(request)).toEqual({
        from: FROM,
        to: TO,
        companyId: COMPANY,
        placeId: BAR,
        roomId: 'k3j9x2m1q8',
        tableId: 'p4n7c1z6b2',
        operatorId: USER,
        operation: 'sent_delete_product',
        limit: '25',
      });
      request.flush(page([]));
      await lookups();
      expect(field('ROOMS_LOG.FILTER.COMPANY')!.value).toBe(COMPANY);
      expect(field('ROOMS_LOG.FILTER.PLACE')!.value).toBe(BAR);
      expect(field('ROOMS_LOG.FILTER.ROOM')!.value).toBe('k3j9x2m1q8');
      expect(field('ROOMS_LOG.FILTER.TABLE')!.value).toBe('p4n7c1z6b2');
      expect(field('ROOMS_LOG.FILTER.OPERATOR')!.value).toBe(USER);
      expect(field('ROOMS_LOG.FILTER.OPERATION')!.value).toBe('sent_delete_product');
      expect(field('ROOMS_LOG.FILTER.FROM')!.value).toMatch(/^2026-12-0[12]T\d{2}:00$/);
    });

    it('ignores what is not valid: a room or a table without a place, odd ids and events, a bad period', async () => {
      const query =
        `?from=yesterday&to=nope&companyId=x&roomId=k3j9x2m1q8&tableId=q1&operatorId=%24ne` +
        `&operation=%24ne&limit=7`;
      const { list, params, lookups } = await render(query);
      const request = list();
      const today = defaultPeriod(new Date());
      expect(params(request)).toEqual({ from: today.from, to: today.to, limit: '50' });
      request.flush(page([]));
      await lookups();
    });

    it('sends the id of a subtable and drops the ids the points of sale never write', async () => {
      const { list, params, lookups } = await render(
        `?${PERIOD}&placeId=${BAR}&roomId=Sala%201&tableId=p4n7c1z6b2-2`,
      );
      const request = list();
      expect(params(request)['tableId']).toBe('p4n7c1z6b2-2');
      expect(params(request)['roomId']).toBeUndefined();
      request.flush(page([]));
      await lookups();
    });

    it('sends the cursor of the page', async () => {
      const { list, params, lookups } = await render(`?${PERIOD}&cursor=abc`);
      const request = list();
      expect(params(request)['cursor']).toBe('abc');
      request.flush(page([]));
      await lookups();
    });

    it('puts the choices in the URL, starts again from the first page and clears the dependent filters', async () => {
      const { flush, choose, view, search, list, field, lookups } = await render(
        `?${PERIOD}&cursor=abc&companyId=${COMPANY}&placeId=${BAR}`,
      );
      await flush([row()]);
      const next = async () => {
        list().flush(page([]));
        await view();
      };

      await choose('ROOMS_LOG.FILTER.OPERATION', 'price_change');
      expect(search().get('operation')).toBe('price_change');
      expect(search().has('cursor')).toBe(false);
      await next();

      await choose('ROOMS_LOG.FILTER.OPERATOR', USER);
      expect(search().get('operatorId')).toBe(USER);
      await next();
      await choose('ROOMS_LOG.FILTER.OPERATOR', '');
      expect(search().has('operatorId')).toBe(false);
      await next();

      await choose('ROOMS_LOG.FILTER.TABLE', 'q1');
      expect(search().get('tableId')).toBe('q1');
      await next();
      await choose('ROOMS_LOG.FILTER.TABLE', '');
      expect(search().has('tableId')).toBe(false);
      await next();

      await choose('ROOMS_LOG.FILTER.TABLE', 'q1');
      await next();
      await choose('ROOMS_LOG.FILTER.ROOM', 'z9');
      expect(search().get('roomId')).toBe('z9');
      expect(search().has('tableId')).toBe(false);
      await next();
      await choose('ROOMS_LOG.FILTER.ROOM', '');
      expect(search().has('roomId')).toBe(false);
      await next();
      await choose('ROOMS_LOG.FILTER.ROOM', 'z9');
      await next();

      await choose('ROOMS_LOG.FILTER.TABLE', 'z9t1');
      await next();
      await choose('ROOMS_LOG.FILTER.PLACE', '');
      expect(search().has('placeId')).toBe(false);
      expect(search().has('roomId')).toBe(false);
      expect(search().has('tableId')).toBe(false);
      expect(field('ROOMS_LOG.FILTER.ROOM')!.disabled).toBe(true);
      expect(field('ROOMS_LOG.FILTER.TABLE')!.disabled).toBe(true);
      await next();

      await choose('ROOMS_LOG.FILTER.PLACE', BAR);
      expect(search().get('placeId')).toBe(BAR);
      list().flush(page([]));
      await lookups();
      await choose('ROOMS_LOG.FILTER.ROOM', 'k3j9x2m1q8');
      await next();
      await choose('ROOMS_LOG.FILTER.COMPANY', COMPANY_2);
      expect(search().get('companyId')).toBe(COMPANY_2);
      expect(search().has('placeId')).toBe(false);
      expect(search().has('roomId')).toBe(false);
      await next();
      await choose('ROOMS_LOG.FILTER.COMPANY', '');
      expect(search().has('companyId')).toBe(false);
      await next();
      await choose('ROOMS_LOG.FILTER.OPERATION', '');
      expect(search().has('operation')).toBe(false);
      await next();
    });

    it('does not submit the filter form', async () => {
      const { flush, root } = await render(`?${PERIOD}`);
      await flush([]);
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('offers the places of the chosen company, the rooms and tables of the chosen place', async () => {
      const { flush, field } = await render(`?${PERIOD}&companyId=${COMPANY}&placeId=${BAR}`);
      await flush([]);
      const options = (text: string) =>
        [...field(text)!.querySelectorAll('option')].map((o) => o.textContent?.trim());
      expect(options('ROOMS_LOG.FILTER.PLACE')).toEqual([
        'ROOMS_LOG.FILTER.ALL_PLACES',
        'Bar Centrale',
      ]);
      expect(options('ROOMS_LOG.FILTER.COMPANY')).toEqual([
        'ROOMS_LOG.FILTER.ALL_COMPANIES',
        'Azienda Uno',
        'Azienda Due',
      ]);
      expect(options('ROOMS_LOG.FILTER.ROOM')).toEqual([
        'ROOMS_LOG.FILTER.ALL_ROOMS',
        'Sala',
        'Terrazza',
        'Senza tavoli',
      ]);
      expect(options('ROOMS_LOG.FILTER.TABLE')).toEqual([
        'ROOMS_LOG.FILTER.ALL_TABLES',
        'Sala / T1',
        'Sala / T2',
        'Terrazza / A1',
        'B1',
      ]);
      expect(options('ROOMS_LOG.FILTER.OPERATION')).toHaveLength(20);
      expect(options('ROOMS_LOG.FILTER.OPERATION')[19]).toBe(
        'ROOMS_LOG.OPERATION.notsent_delete_product',
      );
      expect(options('ROOMS_LOG.FILTER.OPERATOR')).toEqual([
        'ROOMS_LOG.FILTER.ALL_OPERATORS',
        'Rossi Mario',
        'ghost',
        'cassa',
      ]);
    });

    it('offers only the tables of the chosen room, by their name', async () => {
      const { flush, field } = await render(`?${PERIOD}&placeId=${BAR}&roomId=z9`);
      await flush([]);
      expect(
        [...field('ROOMS_LOG.FILTER.TABLE')!.querySelectorAll('option')].map((o) =>
          o.textContent?.trim(),
        ),
      ).toEqual(['ROOMS_LOG.FILTER.ALL_TABLES', 'A1']);
    });

    it('hides the company and operator filters from who cannot read them', async () => {
      const { flush, label } = await render(`?${PERIOD}`, {
        permissions: ['roomsLog:read', 'places:read'],
      });
      await flush([]);
      expect(label('ROOMS_LOG.FILTER.COMPANY')).toBeUndefined();
      expect(label('ROOMS_LOG.FILTER.OPERATOR')).toBeUndefined();
      expect(label('ROOMS_LOG.FILTER.PLACE')).toBeDefined();
      expect(backend().match((r) => r.url === COMPANIES || r.url === USERS)).toHaveLength(0);
    });

    it.each([{}, { rooms: null }, { rooms: {} }])(
      'offers no room and no table for a place with %j',
      async (place) => {
        const { flush, field } = await render(
          `?${PERIOD}&placeId=${BAR}`,
          {},
          { place: { data: place } },
        );
        await flush([]);
        expect(field('ROOMS_LOG.FILTER.ROOM')!.querySelectorAll('option')).toHaveLength(1);
        expect(field('ROOMS_LOG.FILTER.TABLE')!.querySelectorAll('option')).toHaveLength(1);
      },
    );

    it('still works when the lookups fail: the filters are only empty', async () => {
      const { flush, field, cells } = await render(
        `?${PERIOD}&placeId=${BAR}`,
        {},
        { lookups: 'fail' },
      );
      await flush([row()]);
      expect(field('ROOMS_LOG.FILTER.PLACE')!.querySelectorAll('option')).toHaveLength(1);
      expect(field('ROOMS_LOG.FILTER.OPERATOR')!.querySelectorAll('option')).toHaveLength(1);
      expect(field('ROOMS_LOG.FILTER.TABLE')!.querySelectorAll('option')).toHaveLength(1);
      expect(cells(0)[7]).toMatch(/42,50\s€/);
    });
  });

  describe('period', () => {
    it('changes the period from the fields, in the time zone of the browser', async () => {
      const { flush, type, search, list, view } = await render(`?${PERIOD}&cursor=abc`);
      await flush([row()]);
      await type('ROOMS_LOG.FILTER.FROM', '2026-12-01T08:15');
      expect(search().get('from')).toBe(new Date(2026, 11, 1, 8, 15).toISOString());
      expect(search().has('cursor')).toBe(false);
      expect(list().request.params.get('from')).toBe(new Date(2026, 11, 1, 8, 15).toISOString());
      await view();
    });

    it('changes the end of the period and waits for a complete date while the user types', async () => {
      const { flush, type, search, list, view } = await render(`?${PERIOD}`);
      await flush([]);
      await type('ROOMS_LOG.FILTER.TO', '');
      await type('ROOMS_LOG.FILTER.TO', '2026-12-0');
      expect(search().get('to')).toBe(TO);
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      await type('ROOMS_LOG.FILTER.TO', '2026-12-03T10:00');
      expect(search().get('to')).toBe(new Date(2026, 11, 3, 10).toISOString());
      list().flush(page([]));
      await view();
    });

    it('does not search an end that is not after the start, and says why', async () => {
      const { lookups, root, field } = await render(`?from=${TO}&to=${FROM}`);
      await lookups();
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      expect(root.querySelector('[role="alert"]')?.textContent).toContain('ROOMS_LOG.PERIOD.ORDER');
      expect(root.textContent).toContain('ROOMS_LOG.PERIOD.TITLE');
      expect(field('ROOMS_LOG.FILTER.TO')!.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector('table')).toBeNull();
    });

    it('does not search more than 31 days, and searches again once corrected', async () => {
      const { lookups, root, type, list, view, search } = await render(
        `?from=${FROM}&to=2027-02-01T00:00:00.000Z`,
      );
      await lookups();
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      expect(root.textContent).toContain('ROOMS_LOG.PERIOD.TOO_LONG');
      expect(root.querySelector('fc-error-state button')).toBeNull();
      await type('ROOMS_LOG.FILTER.TO', '2026-12-10T00:00');
      expect(search().get('to')).not.toBeNull();
      list().flush(page([row()]));
      await view();
      expect(root.querySelector('tbody tr')).not.toBeNull();
      expect(root.textContent).not.toContain('ROOMS_LOG.PERIOD.TOO_LONG');
    });
  });

  describe('pagination', () => {
    const named = (root: HTMLElement, key: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')].find((b) =>
        b.textContent?.includes(key),
      )!;

    it('goes to the next and back to the previous page with the cursor in the URL', async () => {
      const { flush, root, view, search, list } = await render(`?${PERIOD}`);
      await flush([row()], 'next-1');
      named(root, 'PAGINATION.NEXT').click();
      await view();
      expect(search().get('cursor')).toBe('next-1');
      const second = list();
      expect(second.request.params.get('cursor')).toBe('next-1');
      second.flush(page([row({ id: 'second' })], null));
      await view();
      expect(named(root, 'PAGINATION.NEXT').disabled).toBe(true);
      named(root, 'PAGINATION.PREVIOUS').click();
      await view();
      expect(search().has('cursor')).toBe(false);
      list().flush(page([row()], 'next-1'));
      await view();
    });

    it('changes the page size and starts again from the first page', async () => {
      const { flush, root, view, search, list } = await render(`?${PERIOD}&cursor=abc`);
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
      const { flush, root, view, router, list, } = await render(`?${PERIOD}`);
      await flush([row()], 'next-1');
      named(root, 'PAGINATION.NEXT').click();
      await view();
      list().flush(page([row()], null));
      await view();
      expect(named(root, 'PAGINATION.PREVIOUS').disabled).toBe(false);
      await router.navigateByUrl(`/groups/${OTHER_GROUP}/rooms-log?${PERIOD}`);
      await view();
      for (const request of backend().match((r) =>
        r.url.startsWith(`${API}/v1/groups/${OTHER_GROUP}`),
      )) {
        request.flush({ data: [], page: { limit: 50, next: null } });
      }
      await view();
      expect(named(root, 'PAGINATION.PREVIOUS').disabled).toBe(true);
    });
  });

  describe('refresh', () => {
    it('reads the list again, and never by itself', async () => {
      const { flush, button, view, list, rows, cells } = await render(`?${PERIOD}`);
      await flush([row()]);
      await view();
      expect(backend().match((r) => r.url === LIST)).toHaveLength(0);
      button('ROOMS_LOG.REFRESH').click();
      await view();
      expect(button('ROOMS_LOG.REFRESH').getAttribute('aria-busy')).toBe('true');
      list().flush(page([row({ placeName: 'Pub' }), MOVE]));
      await view();
      expect(rows()).toHaveLength(2);
      expect(cells(0)[1]).toBe('Pub');
      expect(button('ROOMS_LOG.REFRESH').getAttribute('aria-busy')).toBeNull();
    });
  });

  describe('errors', () => {
    it('shows the error with the request id and retries', async () => {
      const { list, root, view, lookups } = await render(`?${PERIOD}`);
      list().flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-9' },
      });
      await lookups();
      expect(root.textContent).toContain('ROOMS_LOG.LOAD_ERROR');
      expect(root.textContent).toContain('req-9');
      expect(root.querySelector('table')).toBeNull();
      [...root.querySelectorAll<HTMLButtonElement>('fc-error-state button')][0].click();
      await view();
      list().flush(page([row()]));
      await view();
      expect(root.querySelector('tbody tr')).not.toBeNull();
    });

    it.each([
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN'],
      [404, 'NOT_FOUND', 'ERRORS.API.NOT_FOUND'],
      [422, 'VALIDATION_ERROR', 'ROOMS_LOG.PERIOD.REFUSED'],
      [503, 'SERVICE_UNAVAILABLE', 'ROOMS_LOG.TOO_SLOW'],
    ])('maps a %i to its message', async (status, code, text) => {
      const { list, root, lookups } = await render(`?${PERIOD}`);
      list().flush(errorBody(code, [{ field: 'to', issue: 'incorrect' }]), {
        status,
        statusText: code,
      });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(text);
    });

    it('tells how long to wait after a 429', async () => {
      const { list, root, lookups } = await render(`?${PERIOD}`);
      list().flush(errorBody('RATE_LIMITED'), {
        status: 429,
        statusText: 'x',
        headers: { 'Retry-After': '30' },
      });
      await lookups();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
    });
  });

  describe('export', () => {
    let created: Blob[];
    let revoked: string[];
    let clicked: HTMLAnchorElement[];

    beforeEach(() => {
      created = [];
      revoked = [];
      clicked = [];
      URL.createObjectURL = vi.fn((blob: Blob) => {
        created.push(blob);
        return 'blob:test';
      });
      URL.revokeObjectURL = vi.fn((url: string) => {
        revoked.push(url);
      });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clicked.push(this);
      });
    });

    it('downloads the file with the filters and without the page, disabled while it runs', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-09T10:00:00Z') });
      try {
        const { flush, button, view } = await render(
          `?${PERIOD}&placeId=${BAR}&operation=delete_product&cursor=c1&limit=25`,
        );
        await flush([row()]);
        button('SHARED.EXPORT.LABEL').click();
        await view();
        button('SHARED.EXPORT.CSV').click();
        await view();
        const request = backend().expectOne((r) => r.url === EXPORT);
        expect(request.request.responseType).toBe('blob');
        expect(request.request.params.keys().sort()).toEqual([
          'from',
          'operation',
          'placeId',
          'to',
        ]);
        expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
        request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="registro-sale-2026-12-09.csv"' } });
        await view();
        expect(created).toHaveLength(1);
        expect(clicked[0].download).toBe('registro-sale-2026-12-09.csv');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(revoked).toEqual(['blob:test']);
        expect(button('SHARED.EXPORT.LABEL').disabled).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('downloads the Excel from the twin route, with the same filters', async () => {
      const { flush, view, exportAs } = await render(`?${PERIOD}&placeId=${BAR}&cursor=c1&limit=25`);
      await flush([row()]);
      await exportAs('XLSX');
      const request = backend().expectOne((r) => r.url === `${EXPORT}.xlsx`);
      expect(request.request.params.keys().sort()).toEqual(['from', 'placeId', 'to']);
      request.flush(new Blob(['x']));
      await view();
      expect(clicked[0].download).toBe('rooms-log.xlsx');
    });

    it.each([
      [429, 'RATE_LIMITED', 'ERRORS.API.RATE_LIMITED_WAIT', { 'Retry-After': '45' }],
      [413, 'PAYLOAD_TOO_LARGE', 'ROOMS_LOG.TOO_MANY_ROWS', {}],
      [503, 'SERVICE_UNAVAILABLE', 'ROOMS_LOG.TOO_SLOW', {}],
      [422, 'VALIDATION_ERROR', 'ROOMS_LOG.PERIOD.REFUSED', {}],
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN', {}],
    ])('maps a %i of the export to its message', async (httpStatus, code, text, headers) => {
      const { flush, button, view, exportAs, toasts } = await render(`?${PERIOD}`);
      await flush([row()]);
      await exportAs('CSV');
      backend()
        .expectOne((r) => r.url === EXPORT)
        .flush(new Blob([JSON.stringify(errorBody(code))]), {
          status: httpStatus,
          statusText: code,
          headers,
        });
      await view();
      expect(toasts()).toHaveLength(1);
      expect(toasts()[0]).toContain(text);
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(false);
      expect(created).toHaveLength(0);
    });

    it('reports a network failure and a failure to save as generic', async () => {
      const { flush, view, exportAs, toasts } = await render(`?${PERIOD}`);
      await flush([row()]);
      await exportAs('CSV');
      backend()
        .expectOne((r) => r.url === EXPORT)
        .error(new ProgressEvent('error'));
      await view();
      expect(toasts()).toEqual(['ERRORS.API.NETWORK_ERROR']);

      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
        throw new Error('blocked');
      });
      await exportAs('CSV');
      backend()
        .expectOne((r) => r.url === EXPORT)
        .flush(new Blob(['x']));
      await view();
      expect(toasts()).toEqual(['ERRORS.API.NETWORK_ERROR', 'ERRORS.GENERIC.MESSAGE']);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(revoked).toEqual(['blob:test']);
    });

    it('cannot be asked for a period that cannot be searched', async () => {
      const { lookups, button } = await render(`?from=${TO}&to=${FROM}`);
      await lookups();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
    });
  });
});
