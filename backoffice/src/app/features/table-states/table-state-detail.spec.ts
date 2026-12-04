import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { DAY_MS, TableStateDetail, TableStateLine } from './table-state.types';
import { TableStateDetailPage } from './table-state-detail';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const ID = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}`;
const URL = `${BASE}/table-states/${ID}`;
const PLACE = `${BASE}/places/${BAR}`;
const CURRENCIES = `${BASE}/lookup/currencies`;

const NO_VARIANTS = { plus: [], minus: [], info: [] };
const PIZZA: TableStateLine = {
  code: 'P1',
  name: { en: 'Pizza (en)', it: 'Pizza' },
  qt: 2,
  price: 8,
  exit: 1,
  sendState: 'sent',
  variants: {
    plus: [
      { name: { it: 'Bacon' }, qt: 2, price: 1 },
      { name: 'Olive', qt: 1, price: 0 },
    ],
    minus: [{ name: null, qt: null, price: null }],
    info: [{ name: 'ben cotta <b>molto</b>', qt: 1, price: null }],
  },
};
const WATER: TableStateLine = {
  code: 'W1',
  name: { en: 'Water' },
  qt: 1,
  price: 2,
  exit: null,
  sendState: 'notSent',
  variants: NO_VARIANTS,
};
const BLANK: TableStateLine = {
  code: null,
  name: null,
  qt: null,
  price: null,
  exit: null,
  sendState: 'locked',
  variants: NO_VARIANTS,
};

function detail(overrides: Partial<TableStateDetail> = {}): TableStateDetail {
  return {
    id: ID,
    placeId: BAR,
    placeName: 'Bar Centrale',
    roomId: 'k3j9x2m1q8',
    roomName: 'Sala',
    tableId: 'p4n7c1z6b2',
    tableName: 'T1',
    configuredSeats: 4,
    covers: 3,
    status: 'PREBILLING',
    total: 42.5,
    openedAt: '2026-12-04T23:30:00.000Z',
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    subtablesCount: 0,
    note: 'Allergia <b>noci</b>\nsecondo rigo',
    operator: { id: 'u1', name: 'Mario Rossi' },
    customerName: '<script>alert(1)</script> Rossi',
    consumed: 40,
    service: 2.5,
    lines: [PIZZA, WATER, BLANK],
    linesCount: 3,
    ...overrides,
  };
}

type PlaceAnswer = 'rome' | 'noZone' | 'fail' | 'pending';

async function render(id = ID, signInAs: object = {}) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/table-states/:tableStateId', component: TableStateDetailPage },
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
    role: 'SA',
    groupId: GROUP,
    permissions: ['tableStates:read', 'places:read'],
    ...signInAs,
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/table-states/${id}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === `${BASE}/table-states/${id}`);
  const answerCurrency = (code = 'EUR') => {
    for (const request of backend().match((r) => r.url === CURRENCIES)) {
      request.flush({ data: [{ code, symbol: '' }] });
    }
  };
  const answerPlace = async (answer: PlaceAnswer) => {
    await view();
    const requests = backend().match((r) => r.url === PLACE);
    for (const request of requests) {
      if (answer === 'rome') {
        request.flush({ data: { openingHours: { timezone: 'Europe/Rome' } } });
      } else if (answer === 'noZone') {
        request.flush({ data: { openingHours: null } });
      } else if (answer === 'fail') {
        request.flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      }
    }
    await view();
  };
  const flush = async (body: TableStateDetail, place: PlaceAnswer = 'rome') => {
    read().flush({ data: body });
    answerCurrency();
    await answerPlace(place);
  };
  const dd = (label: string) => {
    const term = [...root.querySelectorAll('dt')].find((t) => t.textContent?.trim() === label)!;
    return term.nextElementSibling as HTMLElement;
  };
  const rows = () => [...root.querySelectorAll('tbody tr')];
  const cells = (index: number) =>
    [...rows()[index].querySelectorAll('th, td')].map((c) =>
      c.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  return { root, view, read, flush, answerCurrency, answerPlace, dd, rows, cells, button };
}

describe('TableStateDetailPage', () => {
  afterEach(() => {
    for (const request of backend().match(() => true)) {
      if (!request.cancelled) {
        request.flush({ data: [] });
      }
    }
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('the check', () => {
    it('shows the table, the state and the data of the check', async () => {
      const { flush, root, dd } = await render();
      await flush(detail());
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('T1');
      expect(root.querySelector('.page-header fc-status-badge')?.textContent?.trim()).toBe(
        'TABLE_STATES.STATUS.PREBILLING',
      );
      expect(dd('TABLE_STATES.COLUMN.TABLE').textContent?.trim()).toBe('T1');
      expect(dd('TABLE_STATES.COLUMN.ROOM').textContent?.trim()).toBe('Sala');
      expect(dd('TABLE_STATES.COLUMN.PLACE').textContent?.trim()).toBe('Bar Centrale');
      expect(dd('TABLE_STATES.COLUMN.STATUS').textContent?.trim()).toBe(
        'TABLE_STATES.STATUS.PREBILLING',
      );
      expect(dd('TABLE_STATES.COLUMN.COVERS').textContent?.trim()).toBe(
        'TABLE_STATES.COVERS_OF {"covers":"3","seats":"4"}',
      );
      expect(dd('TABLE_STATES.DETAIL.OPERATOR').textContent?.trim()).toBe('Mario Rossi');
      expect(dd('TABLE_STATES.DETAIL.CONSUMED').textContent).toMatch(/40,00\s€/);
      expect(dd('TABLE_STATES.DETAIL.SERVICE').textContent).toMatch(/2,50\s€/);
      expect(dd('TABLE_STATES.COLUMN.TOTAL').textContent).toMatch(/42,50\s€/);
      expect(dd('TABLE_STATES.COLUMN.UPDATED').textContent).not.toContain('TABLE_STATES.STALE');
    });

    it('shows what the point of sale wrote as plain text, never as markup', async () => {
      const { flush, root, dd } = await render();
      await flush(detail());
      const note = root.querySelector('.note p')!;
      expect(note.textContent).toBe('Allergia <b>noci</b>\nsecondo rigo');
      expect(note.querySelector('b')).toBeNull();
      expect(dd('TABLE_STATES.DETAIL.CUSTOMER').textContent?.trim()).toBe(
        '<script>alert(1)</script> Rossi',
      );
      expect(root.querySelector('script')).toBeNull();
      expect(root.innerHTML).not.toContain('<b>noci</b>');
      expect(root.querySelector('tbody b')).toBeNull();
    });

    it('says the time of the opening is in the time zone of the place when it is known', async () => {
      const { flush, dd } = await render();
      await flush(detail(), 'rome');
      const opened = dd('TABLE_STATES.DETAIL.OPENED_AT');
      expect(opened.textContent).toContain('00:30');
      expect(opened.textContent).toContain('TABLE_STATES.DETAIL.ZONE_PLACE {"zone":"Europe/Rome"}');
    });

    it.each<PlaceAnswer>(['fail', 'noZone'])(
      'uses the time zone of the browser, and says so, when the place says none (%s)',
      async (answer) => {
        const { flush, dd } = await render();
        await flush(detail(), answer);
        expect(dd('TABLE_STATES.DETAIL.OPENED_AT').textContent).toContain(
          'TABLE_STATES.DETAIL.ZONE_BROWSER',
        );
      },
    );

    it('does not show an opening time while the time zone of the place is being read', async () => {
      const { read, answerCurrency, view, dd } = await render();
      read().flush({ data: detail() });
      answerCurrency();
      await view();
      const opened = dd('TABLE_STATES.DETAIL.OPENED_AT');
      expect(opened.getAttribute('aria-busy')).toBe('true');
      expect(opened.textContent).toContain('COMMON.LOADING');
      expect(opened.textContent).not.toContain('ZONE');
    });

    it('does not read the place of a check that has none', async () => {
      const { flush, dd } = await render();
      await flush(detail({ placeId: null, placeName: null }), 'pending');
      expect(dd('TABLE_STATES.COLUMN.PLACE').textContent?.trim()).toBe('—');
      expect(dd('TABLE_STATES.DETAIL.OPENED_AT').textContent).toContain('ZONE_BROWSER');
    });

    it('shows dashes, the unknown state and the operator that is not found', async () => {
      const { flush, root, dd } = await render();
      await flush(
        detail({
          tableName: null,
          roomName: null,
          configuredSeats: null,
          status: null,
          operator: { id: 'u1', name: null },
          customerName: null,
          note: null,
          openedAt: null,
          updatedAt: null,
        }),
      );
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('TABLE_STATES.NO_NAME');
      expect(dd('TABLE_STATES.COLUMN.ROOM').textContent?.trim()).toBe('—');
      expect(dd('TABLE_STATES.COLUMN.COVERS').textContent?.trim()).toBe('3');
      expect(dd('TABLE_STATES.COLUMN.STATUS').textContent?.trim()).toBe(
        'TABLE_STATES.STATUS.UNKNOWN',
      );
      expect(dd('TABLE_STATES.DETAIL.OPERATOR').textContent?.trim()).toBe(
        'TABLE_STATES.DETAIL.OPERATOR_NOT_FOUND',
      );
      expect(dd('TABLE_STATES.DETAIL.CUSTOMER').textContent?.trim()).toBe('—');
      expect(dd('TABLE_STATES.DETAIL.OPENED_AT').textContent).toContain('—');
      expect(dd('TABLE_STATES.COLUMN.OPENED').textContent?.trim()).toBe('—');
      expect(dd('TABLE_STATES.COLUMN.UPDATED').textContent).toContain('TABLE_STATES.STALE.UNKNOWN');
      expect(root.querySelector('.note')).toBeNull();
    });

    it('says when the check does not name its operator, and hides an empty note', async () => {
      const { flush, root, dd } = await render();
      await flush(detail({ operator: null, note: '' }));
      expect(dd('TABLE_STATES.DETAIL.OPERATOR').textContent?.trim()).toBe(
        'TABLE_STATES.DETAIL.OPERATOR_NONE',
      );
      expect(root.querySelector('.note')).toBeNull();
    });

    it('flags a check that has not been saved for days and says how long the table has been open', async () => {
      const { flush, dd } = await render();
      await flush(
        detail({
          openedAt: new Date(Date.now() - 5 * DAY_MS - 5_400_000).toISOString(),
          updatedAt: new Date(Date.now() - 4 * DAY_MS - 5_400_000).toISOString(),
        }),
      );
      expect(dd('TABLE_STATES.COLUMN.OPENED').textContent?.trim()).toBe(
        'TABLE_STATES.DURATION.DAYS {"days":5,"hours":1}',
      );
      expect(dd('TABLE_STATES.COLUMN.UPDATED').textContent).toContain(
        'TABLE_STATES.STALE.DAYS {"days":4}',
      );
    });

    it('shows the amounts in the currency of the group, euro when it cannot be read', async () => {
      const { read, answerCurrency, answerPlace, dd } = await render();
      read().flush({ data: detail() });
      answerCurrency('USD');
      await answerPlace('rome');
      expect(dd('TABLE_STATES.COLUMN.TOTAL').textContent).toMatch(/42,50\sUSD/);
    });

    it('uses euro while the currency of the group is not known yet', async () => {
      const { read, answerPlace, dd } = await render();
      read().flush({ data: detail() });
      await answerPlace('rome');
      expect(dd('TABLE_STATES.COLUMN.TOTAL').textContent).toMatch(/42,50\s€/);
    });

    it('uses euro when the group has no currency at all', async () => {
      const { read, answerPlace, dd, view } = await render();
      read().flush({ data: detail() });
      for (const request of backend().match((r) => r.url === CURRENCIES)) {
        request.flush({ data: [] });
      }
      await view();
      await answerPlace('rome');
      expect(dd('TABLE_STATES.COLUMN.TOTAL').textContent).toMatch(/42,50\s€/);
    });
  });

  describe('lines', () => {
    it('shows each line with its name, quantity, price, output and send state', async () => {
      const { flush, cells, rows, root } = await render();
      await flush(detail());
      expect(root.querySelector('table caption')?.textContent?.trim()).toBe(
        'TABLE_STATES.DETAIL.LINES',
      );
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'TABLE_STATES.LINE.NAME',
        'TABLE_STATES.LINE.QUANTITY',
        'TABLE_STATES.LINE.PRICE',
        'TABLE_STATES.LINE.EXIT',
        'TABLE_STATES.LINE.SEND_STATE',
        'TABLE_STATES.LINE.VARIANTS',
      ]);
      expect(rows()).toHaveLength(3);
      const pizza = cells(0);
      expect(pizza.slice(0, 2)).toEqual(['Pizza', '2']);
      expect(pizza[2]).toMatch(/8,00\s€/);
      expect(pizza[3]).toBe('1');
      expect(pizza[4]).toBe('TABLE_STATES.SEND.sent');
      expect(pizza[5]).toContain('TABLE_STATES.VARIANT.plus: Bacon ×2 (');
      expect(pizza[5]).toContain(', Olive');
      expect(pizza[5]).toContain('TABLE_STATES.VARIANT.minus: —');
      expect(pizza[5]).toContain('TABLE_STATES.VARIANT.info: ben cotta <b>molto</b>');
    });

    it('falls back to the first available language and to a dash', async () => {
      const { flush, cells } = await render();
      await flush(detail());
      expect(cells(1)).toEqual([
        'Water',
        '1',
        expect.stringMatching(/2,00\s€/),
        '—',
        'TABLE_STATES.SEND.notSent',
        '—',
      ]);
      expect(cells(2)).toEqual(['—', '—', '—', '—', 'TABLE_STATES.SEND.locked', '—']);
    });

    it('writes the send state with text and a tone', async () => {
      const { flush, root } = await render();
      await flush(detail());
      const badges = [...root.querySelectorAll('tbody fc-status-badge')].map((badge) => [
        badge.textContent?.trim(),
        badge.getAttribute('data-tone'),
      ]);
      expect(badges).toEqual([
        ['TABLE_STATES.SEND.sent', 'success'],
        ['TABLE_STATES.SEND.notSent', 'warning'],
        ['TABLE_STATES.SEND.locked', 'danger'],
      ]);
    });

    it('warns when the check has more lines than the ones shown', async () => {
      const { flush, root } = await render();
      await flush(detail({ linesCount: 700 }));
      expect(root.querySelector('.notice')?.textContent).toContain(
        'TABLE_STATES.DETAIL.LINES_TRUNCATED {"shown":3,"total":700}',
      );
    });

    it('does not warn when all the lines are shown', async () => {
      const { flush, root } = await render();
      await flush(detail());
      expect(root.querySelector('.notice')).toBeNull();
    });

    it('shows an empty state for a check with no lines', async () => {
      const { flush, root } = await render();
      await flush(detail({ lines: [], linesCount: 0 }));
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'TABLE_STATES.DETAIL.NO_LINES_MESSAGE',
      );
    });
  });

  describe('navigation and refresh', () => {
    it('leads back to the list', async () => {
      const { flush, root } = await render();
      await flush(detail());
      expect(root.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/table-states`);
    });

    it('reads the check again on request', async () => {
      const { flush, button, view, read, root, dd } = await render();
      await flush(detail());
      button('TABLE_STATES.REFRESH').click();
      await view();
      expect(button('TABLE_STATES.REFRESH').getAttribute('aria-busy')).toBe('true');
      read().flush({ data: detail({ tableName: 'T9', total: 10 }) });
      await view();
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('T9');
      expect(dd('TABLE_STATES.COLUMN.TOTAL').textContent).toMatch(/10,00\s€/);
    });

    it('shows a loading message before the first answer', async () => {
      const { root } = await render();
      expect(root.querySelector('[role=status]')?.textContent).toContain('COMMON.LOADING');
    });
  });

  describe('errors', () => {
    it('says the table is no longer available when it is gone, and leads back to the list', async () => {
      const { read, view, root, button } = await render();
      read().flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      const gone = root.querySelector('.gone')!;
      expect(gone.getAttribute('role')).toBe('alert');
      expect(gone.textContent).toContain('TABLE_STATES.DETAIL.GONE_TITLE');
      expect(gone.textContent).toContain('TABLE_STATES.DETAIL.GONE');
      expect(gone.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/table-states`);
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(button('TABLE_STATES.REFRESH')).toBeUndefined();
      backend()
        .match((r) => r.url === CURRENCIES)
        .forEach((r) => r.flush({ data: [] }));
    });

    it.each([
      [500, 'INTERNAL_ERROR', undefined, 'ERRORS.API.INTERNAL_ERROR'],
      [403, 'FEATURE_DISABLED', undefined, 'ERRORS.API.FEATURE_DISABLED'],
      [503, 'SERVICE_UNAVAILABLE', undefined, 'TABLE_STATES.TOO_SLOW'],
      [429, 'RATE_LIMITED', '45', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s and retries', async (status, code, retryAfter, message) => {
      const { read, view, root, answerCurrency, flush } = await render();
      read().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      answerCurrency();
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('TABLE_STATES.DETAIL.LOAD_ERROR');
      expect(state.textContent).toContain(message);
      expect(root.querySelector('.gone')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      await flush(detail());
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('T1');
    });
  });
});
