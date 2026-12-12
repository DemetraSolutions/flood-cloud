import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { spyOnDownloads } from '../../../testing/documents';
import { signIn } from '../../../testing/session';
import { signal } from '@angular/core';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { PosList } from './pos-list';
import { ClosureRow, ShiftRow, WorkshiftRow } from './pos-records.types';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const USER = '665f1c2e9b1d4a0012ab34e1';
const USER_2 = '665f1c2e9b1d4a0012ab34e2';
const BASE = `${API}/v1/groups/${GROUP}`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const USERS = `${BASE}/users`;
const plain = (text: string) => text.replace(/ /g, ' ');

const routes: Route[] = [
  { path: 'groups/:groupId/documents/closures', component: PosList, data: { kind: 'closures' } },
  { path: 'groups/:groupId/documents/shifts', component: PosList, data: { kind: 'shifts' } },
  { path: 'groups/:groupId/documents/workshifts', component: PosList, data: { kind: 'workshifts' } },
  { path: 'groups/:groupId/documents/closures/:recordId', children: [] },
  { path: 'groups/:groupId/documents/shifts/:recordId', children: [] },
  { path: 'groups/:groupId/stats/operators', children: [] },
];

function closure(over: Partial<ClosureRow> = {}): ClosureRow {
  return {
    id: 'c1',
    date: '2026-11-20T10:30:00.000Z',
    companyId: COMPANY,
    placeId: BAR,
    cashDesk: { id: 'd1', name: 'Cassa 1', serialNumber: 'SN1', driver: null },
    operator: { id: USER, name: 'Mario Verdi' },
    amount: 100,
    receiptsNumber: 7,
    receiptsTotal: 90,
    refundedReceiptsTotal: 5,
    canceledReceiptsNumber: 1,
    canceledReceiptsTotal: 3,
    ...over,
  };
}

function shift(over: Partial<ShiftRow> = {}): ShiftRow {
  return {
    id: 's1',
    start: '2026-11-20T08:00:00.000Z',
    end: '2026-11-20T16:00:00.000Z',
    closed: true,
    companyId: COMPANY,
    placeId: BAR,
    cashDesk: { id: 'd1', name: null, serialNumber: 'SN9', driver: null },
    operator: { id: USER, name: null },
    startCashFound: 50,
    cashFound: 80,
    endCashFound: 120,
    entries: 30,
    exits: 10,
    ...over,
  };
}

function workshift(over: Partial<WorkshiftRow> = {}): WorkshiftRow {
  return {
    id: 'w1',
    start: '2026-11-20T08:00:00.000Z',
    end: '2026-11-20T10:15:00.000Z',
    open: false,
    name: 'Mattina',
    companyId: COMPANY,
    placeId: BAR,
    durationMinutes: 135,
    ...over,
  };
}

const page = (data: unknown[], next: string | null = null) => ({ data, page: { limit: 25, next } });

interface Options {
  permissions?: string[];
  noLanguage?: boolean;
  noApi?: boolean;
}

async function render(url = 'closures', options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  const i18n = TestBed.inject(I18nService);
  vi.spyOn(i18n, 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  if (options.noLanguage !== true) {
    vi.spyOn(i18n, 'language').mockReturnValue('it');
  }
  mockReferencePages(((_group, kind) =>
    Promise.resolve({
      data:
        kind === 'places'
          ? [
              { id: BAR, name: 'Bar Centrale', companyId: COMPANY },
              { id: PUB, name: 'Pub Nord', companyId: COMPANY_2 },
            ]
          : [
              { id: COMPANY, name: 'Azienda Uno' },
              { id: COMPANY_2, name: 'Azienda Due' },
            ],
      page: { limit: 100, next: null },
    })) as ReferenceStore['page']);
  const reference = TestBed.inject(ReferenceApi);
  vi.spyOn(reference, 'companyNames').mockResolvedValue({ [COMPANY]: 'Azienda Uno' });
  vi.spyOn(reference, 'placeNames').mockResolvedValue({ [BAR]: 'Bar Centrale' });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? [] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const kind = url.split('?')[0];
  const list = `${BASE}/${kind}`;
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === list);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  /** Answers the auxiliary reads (currency, operators), when they were asked. */
  const auxiliary = () => {
    backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
    backend()
      .match((r) => r.url === USERS)
      .forEach((r) =>
        r.flush({
          data: [
            { id: USER, username: 'mario', firstName: 'Mario', lastName: 'Verdi', hiddenInStats: false },
            { id: USER_2, username: 'hidden', firstName: 'H', lastName: 'H', hiddenInStats: true },
          ],
          page: { limit: 100, next: null },
        }),
      );
  };
  const answer = async (rows: unknown[], next: string | null = null) => {
    await view();
    auxiliary();
    listRead().flush(page(rows, next));
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const cellsOf = (row: HTMLTableRowElement) => [...row.querySelectorAll('th,td')].map((cell) => plain(cell.textContent ?? '').trim());
  const headers = () => [...root.querySelectorAll('thead th')].map((cell) => cell.textContent?.trim());
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const text = () => plain(root.textContent ?? '');
    return { harness, root, router, view, answer, auxiliary, listRead, params, button, rowsOf, cellsOf, headers, control, text, list };
}

describe('PosList', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows the loading state while the list is read', async () => {
      const { view, root, listRead, auxiliary } = await render();
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      listRead().flush(page([]));
      auxiliary();
    });

    it('shows the empty state', async () => {
      const { answer, text } = await render();
      await answer([]);
      expect(text()).toContain('POS.EMPTY');
      expect(text()).toContain('POS.EMPTY_MESSAGE');
      expect(text()).toContain('POS.CLOSURES.HINT');
    });

    it('shows the rows', async () => {
      const { answer, rowsOf } = await render();
      await answer([closure(), closure({ id: 'c2' })]);
      expect(rowsOf()).toHaveLength(2);
    });

    it('asks to narrow the filters or sort by date when the sort selects too many elements', async () => {
      const { view, root, listRead, auxiliary } = await render();
      await view();
      listRead().flush(errorBody('VALIDATION_ERROR', [{ field: 'sort', issue: 'tooMany' }]), { status: 422, statusText: 'x' });
      auxiliary();
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.SORT_TOO_MANY');
    });

    it('shows the error with the request identifier, and reads again on retry', async () => {
      const { view, root, listRead, button, rowsOf, auxiliary } = await render();
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      auxiliary();
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('POS.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      expect(root.querySelector('table')).toBeNull();
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([closure()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf()).toHaveLength(1);
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('closures', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again when the refresh button is pressed', async () => {
      const { answer, button, view, listRead } = await render();
      await answer([closure()]);
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(page([closure(), closure({ id: 'c2' })]));
      await view();
    });
  });

  describe('closures', () => {
    it('shows the columns and the cells of a closure', async () => {
      const { answer, headers, rowsOf, cellsOf, root } = await render('closures', { permissions: ['users:read', 'companies:read'] });
      await answer([closure()]);
      expect(headers()).toEqual([
        'POS.COLUMN.DATE',
        'POS.COLUMN.PLACE',
        'POS.COLUMN.COMPANY',
        'POS.COLUMN.CASH_DESK',
        'POS.COLUMN.OPERATOR',
        'POS.COLUMN.RECEIPTS',
        'POS.COLUMN.RECEIPTS_TOTAL',
        'POS.COLUMN.REFUNDED',
        'POS.COLUMN.CANCELED_NUMBER',
        'POS.COLUMN.CANCELED',
        'POS.COLUMN.AMOUNT',
      ]);
      const cells = cellsOf(rowsOf()[0]);
      expect(cells[0]).toContain('2026');
      expect(cells.slice(1)).toEqual(['Bar Centrale', 'Azienda Uno', 'Cassa 1', 'Mario Verdi', '7', '90,00 €', '5,00 €', '1', '3,00 €', '100,00 €']);
      expect(root.querySelector('p.hint')?.textContent).toBe('POS.CLOSURES.HINT');
    });

    it('uses the serial of the desk, the short id of the operator and of the places, and dashes', async () => {
      const { answer, rowsOf, cellsOf } = await render();
      await answer([
        closure({ id: 'c1', date: null, placeId: PUB, companyId: COMPANY_2, cashDesk: { id: null, name: null, serialNumber: 'SN7', driver: null }, operator: { id: USER, name: null } }),
        closure({ id: 'c2', placeId: null, companyId: null, cashDesk: null, operator: null }),
      ]);
      const [first, second] = rowsOf().map(cellsOf);
      expect(first.slice(0, 5)).toEqual(['—', `…${PUB.slice(-6)}`, `…${COMPANY_2.slice(-6)}`, 'SN7', `…${USER.slice(-6)}`]);
      expect(second.slice(1, 5)).toEqual(['—', '—', '—', '—']);
    });

    it('shows the amounts in the currency of the group', async () => {
      const { view, listRead, rowsOf, cellsOf } = await render();
      await view();
      backend().expectOne((r) => r.url === CURRENCIES).flush({ data: [{ code: 'USD' }] });
      listRead().flush(page([closure()]));
      await view();
      expect(cellsOf(rowsOf()[0]).at(-1)).toContain('USD');
    });

    it('falls back to euro when the group has no currency', async () => {
      const { view, listRead, rowsOf, cellsOf } = await render();
      await view();
      backend().expectOne((r) => r.url === CURRENCIES).flush({ data: [] });
      listRead().flush(page([closure()]));
      await view();
      expect(cellsOf(rowsOf()[0]).at(-1)).toContain('€');
    });

    it('formats the date with the default language while none is loaded', async () => {
      const { answer, rowsOf, cellsOf } = await render('closures', { noLanguage: true });
      await answer([closure()]);
      expect(cellsOf(rowsOf()[0])[0]).toContain('2026');
    });

    it('links a row to its detail with a label that names it', async () => {
      const { answer, root, router, view } = await render();
      await answer([closure()]);
      const link = root.querySelector<HTMLAnchorElement>('tbody a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/closures/c1`);
      expect(link.getAttribute('aria-label')).toContain('POS.CLOSURES.OPEN_LABEL');
      expect(link.getAttribute('aria-label')).toContain('Bar Centrale');
      link.click();
      await view();
      expect(router.url).toBe(`/groups/${GROUP}/documents/closures/c1`);
    });

    it('has no status badge and no link to the statistics', async () => {
      const { answer, root, text } = await render('closures', { permissions: ['stats:read'] });
      await answer([closure()]);
      expect(root.querySelector('fc-status-badge')).toBeNull();
      expect(text()).not.toContain('POS.WORKSHIFTS.STATS_LINK');
    });
  });

  describe('shifts', () => {
    it('shows the columns and the cells of a closed shift', async () => {
      const { answer, headers, rowsOf, cellsOf } = await render('shifts');
      await answer([shift()]);
      expect(headers()).toEqual([
        'POS.COLUMN.START',
        'POS.COLUMN.END',
        'POS.COLUMN.STATUS',
        'POS.COLUMN.PLACE',
        'POS.COLUMN.CASH_DESK',
        'POS.COLUMN.OPERATOR',
        'POS.COLUMN.START_CASH',
        'POS.COLUMN.ENTRIES',
        'POS.COLUMN.EXITS',
        'POS.COLUMN.CASH_FOUND',
        'POS.COLUMN.END_CASH',
      ]);
      const cells = cellsOf(rowsOf()[0]);
      expect(cells[0]).toContain('2026');
      expect(cells[1]).toContain('2026');
      expect(cells[2]).toBe('POS.STATUS.CLOSED');
      expect(cells.slice(3)).toEqual(['Bar Centrale', 'SN9', `…${USER.slice(-6)}`, '50,00 €', '30,00 €', '10,00 €', '80,00 €', '120,00 €']);
    });

    it('shows an open shift with a dash for the end', async () => {
      const { answer, rowsOf, cellsOf } = await render('shifts');
      await answer([shift({ closed: false, end: null })]);
      const cells = cellsOf(rowsOf()[0]);
      expect(cells[1]).toBe('—');
      expect(cells[2]).toBe('POS.STATUS.OPEN');
    });

    it('links a row to its detail', async () => {
      const { answer, root } = await render('shifts');
      await answer([shift()]);
      const link = root.querySelector<HTMLAnchorElement>('tbody a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/shifts/s1`);
      expect(link.getAttribute('aria-label')).toContain('POS.SHIFTS.OPEN_LABEL');
    });

    it('shows a dash for a shift without a start', async () => {
      const { answer, rowsOf, cellsOf } = await render('shifts');
      await answer([shift({ start: null })]);
      expect(cellsOf(rowsOf()[0])[0]).toBe('—');
    });

    it('offers the sheets, the movements and the workbook of the cash shifts', async () => {
      const { answer, button, view } = await render('shifts');
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      const labels = [...document.body.querySelectorAll('.entries button')].map((item) => item.textContent?.trim());
      expect(labels).toEqual(['POS.EXPORT.SHEETS_CSV', 'POS.EXPORT.MOVEMENTS_CSV', 'POS.EXPORT.WORKBOOK_XLSX']);
    });
  });

  describe('work shifts', () => {
    it('has no export', async () => {
      const { answer, root } = await render('workshifts');
      await answer([]);
      expect(root.querySelector('fc-export-menu')).toBeNull();
    });

    it('shows the columns and the cells of a closed work shift, without a link', async () => {
      const { answer, headers, rowsOf, cellsOf, root } = await render('workshifts', { permissions: ['companies:read'] });
      await answer([workshift()]);
      expect(headers()).toEqual([
        'POS.COLUMN.START',
        'POS.COLUMN.END',
        'POS.COLUMN.STATUS',
        'POS.COLUMN.SHIFT_NAME',
        'POS.COLUMN.PLACE',
        'POS.COLUMN.COMPANY',
        'POS.COLUMN.DURATION',
      ]);
      const cells = cellsOf(rowsOf()[0]);
      expect(cells[0]).toContain('2026');
      expect(cells[2]).toBe('POS.STATUS.CLOSED');
      expect(cells.slice(3)).toEqual(['Mattina', 'Bar Centrale', 'Azienda Uno', 'POS.DURATION {"hours":2,"minutes":15}']);
      expect(root.querySelector('tbody a')).toBeNull();
    });

    it('shows an open work shift without name, end or duration', async () => {
      const { answer, rowsOf, cellsOf } = await render('workshifts');
      await answer([workshift({ open: true, end: null, name: null, durationMinutes: null })]);
      const cells = cellsOf(rowsOf()[0]);
      expect(cells[1]).toBe('—');
      expect(cells[2]).toBe('POS.STATUS.OPEN');
      expect(cells[3]).toBe('—');
      expect(cells[6]).toBe('—');
    });
  });

  describe('statistics link', () => {
    it('is shown for the work shifts to who may read the statistics, with the period', async () => {
      const { answer, root, view, router } = await render('workshifts?from=2026-11-01&to=2026-11-30', { permissions: ['stats:read'] });
      await answer([]);
      const link = [...root.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'POS.WORKSHIFTS.STATS_LINK')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/stats/operators?period=custom&from=2026-11-01&to=2026-11-30`);
      link.click();
      await view();
      expect(router.url).toContain('/stats/operators');
    });

    it('carries the store of the filter', async () => {
      const { answer, root } = await render(`workshifts?placeId=${BAR}`, { permissions: ['stats:read'] });
      await answer([]);
      const link = [...root.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'POS.WORKSHIFTS.STATS_LINK')!;
      expect(link.getAttribute('href')).toContain(`places=${BAR}`);
      expect(link.getAttribute('href')).toContain('period=custom');
    });

    it('is not shown without the permission', async () => {
      const { answer, text } = await render('workshifts');
      await answer([]);
      expect(text()).not.toContain('POS.WORKSHIFTS.STATS_LINK');
    });
  });

  describe('filters', () => {
    it('sends the valid ones, with the period as instants, and the default page size', async () => {
      const { view, listRead, params, auxiliary } = await render(`closures?companyId=${COMPANY}&placeId=${BAR}&userId=${USER}&from=2026-11-01&to=2026-11-30`);
      await view();
      const request = listRead();
      expect(params(request)).toEqual({
        companyId: COMPANY,
        placeId: BAR,
        userId: USER,
        from: new Date(2026, 10, 1).toISOString(),
        to: new Date(2026, 11, 1).toISOString(),
        limit: '25',
        sort: '-date',
      });
      request.flush(page([]));
      auxiliary();
    });

    it('asks the last 30 days up to today by default', async () => {
      const { view, listRead, params, auxiliary } = await render();
      await view();
      const request = listRead();
      expect(params(request)['from']).toBe(new Date(2026, 10, 5).toISOString());
      expect(params(request)['to']).toBe(new Date(2026, 11, 5).toISOString());
      request.flush(page([]));
      auxiliary();
    });

    it('drops the invalid ones and an unknown page size, and keeps the cursor', async () => {
      const { view, listRead, params, auxiliary } = await render('shifts?companyId=zzz&closed=maybe&userId=nope&limit=7&cursor=c1');
      await view();
      const request = listRead();
      expect(Object.keys(params(request)).sort()).toEqual(['cursor', 'from', 'limit', 'sort', 'to']);
      expect(params(request)['limit']).toBe('25');
      expect(params(request)['cursor']).toBe('c1');
      request.flush(page([]));
      auxiliary();
    });

    it('sends the state only to the kinds that have it', async () => {
      const shifts = await render('shifts?closed=true&userId=' + USER + '&open=true');
      await shifts.view();
      const request = shifts.listRead();
      expect(shifts.params(request)['closed']).toBe('true');
      expect(shifts.params(request)['userId']).toBe(USER);
      expect(shifts.params(request)['open']).toBeUndefined();
      request.flush(page([]));
      shifts.auxiliary();
    });

    it('sends open (and no userId) to the work shifts, and neither state to the closures', async () => {
      const work = await render(`workshifts?open=false&closed=true&userId=${USER}`);
      await work.view();
      const request = work.listRead();
      expect(work.params(request)['open']).toBe('false');
      expect(work.params(request)['closed']).toBeUndefined();
      expect(work.params(request)['userId']).toBeUndefined();
      request.flush(page([]));
      work.auxiliary();
    });

    it('does not send the state to the closures', async () => {
      const { view, listRead, params, auxiliary } = await render('closures?closed=true&open=true');
      await view();
      const request = listRead();
      expect(params(request)['closed']).toBeUndefined();
      expect(params(request)['open']).toBeUndefined();
      request.flush(page([]));
      auxiliary();
    });

    it.each([
      ['closures?from=2026-03-01&to=2026-01-01', 'DOCUMENTS.PERIOD.ORDER'],
      ['shifts?from=2025-01-01&to=2026-06-01', 'DOCUMENTS.PERIOD.TOO_LONG'],
    ])('does not ask while the period is wrong (%s), and says so', async (url, message) => {
      const { view, root, text, auxiliary } = await render(url);
      await view();
      backend().expectNone((r) => r.url.startsWith(`${BASE}/${url.split('?')[0]}`));
      expect(text()).toContain(message);
      expect(root.querySelector('fc-error-state')).toBeNull();
      auxiliary();
    });

    it('offers the stores of the company chosen, and the companies and operators to who may read them', async () => {
      const { answer, control, root } = await render(`closures?companyId=${COMPANY_2}`, { permissions: ['users:read', 'companies:read'] });
      await answer([]);
      const places = [...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(places).toContain('Pub Nord');
      expect(places).not.toContain('Bar Centrale');
      const companies = [...(control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(companies).toContain('Azienda Due');
      const operators = [...(control('SALES.RECEIPTS.FILTER.OPERATOR') as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(operators).toContain('Verdi Mario');
      expect(operators).toHaveLength(2);
      expect(root.querySelector('fc-pos-filters')).not.toBeNull();
    });

    it('does not offer the companies and operators to who cannot read them', async () => {
      const { answer, text } = await render();
      await answer([]);
      expect(text()).not.toContain('DOCUMENTS.FILTER.COMPANY');
      expect(text()).not.toContain('SALES.RECEIPTS.FILTER.OPERATOR');
    });

    it('puts a filter the user changes in the address and starts from the first page', async () => {
      const { answer, router, view, listRead, params, control } = await render('closures?cursor=c1', { permissions: ['users:read'] });
      await answer([]);
      const place = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      place.value = BAR;
      place.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain(`placeId=${BAR}`);
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['placeId']).toBe(BAR);
      request.flush(page([]));
      await view();
    });

    it('removes a filter the user clears', async () => {
      const { answer, router, view, listRead, control } = await render(`workshifts?placeId=${BAR}`);
      await answer([]);
      const place = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      place.value = '';
      place.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).not.toContain('placeId');
      listRead().flush(page([]));
      await view();
    });
  });

  describe('export', () => {
    /** Opens the menu and chooses an entry. */
    const choose = async (ctx: { button: (text: string) => HTMLButtonElement; view: () => Promise<void> }, label: string) => {
      ctx.button('SHARED.EXPORT.LABEL').click();
      await ctx.view();
      ctx.button(label).click();
      await ctx.view();
    };

    it('downloads the whole result with the filters of the list and without the page', async () => {
      const saved = spyOnDownloads();
      const ctx = await render(`closures?placeId=${BAR}&cursor=c1&limit=50`);
      await ctx.answer([closure()]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      const request = backend().expectOne((r) => r.url === `${BASE}/closures.csv`);
      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys().sort()).toEqual(['from', 'placeId', 'to']);
      expect(request.request.params.get('placeId')).toBe(BAR);
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="closures_2026-12-04.csv"' } });
      await ctx.view();
      expect(saved.names).toEqual(['closures_2026-12-04.csv']);
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(false);
    });

    it('downloads the closures in Excel', async () => {
      const saved = spyOnDownloads();
      const ctx = await render();
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.XLSX');
      backend().expectOne((r) => r.url === `${BASE}/closures.xlsx`).flush(new Blob(['a']));
      await ctx.view();
      expect(saved.names).toEqual(['closures.xlsx']);
    });

    it.each([
      ['POS.EXPORT.SHEETS_CSV', 'shifts.csv', 'distinte-turni.csv'],
      ['POS.EXPORT.MOVEMENTS_CSV', 'shifts/movements.csv', 'movimenti-turni.csv'],
      ['POS.EXPORT.WORKBOOK_XLSX', 'shifts.xlsx', 'distinte-turni.xlsx'],
    ])('downloads %s from %s with the filters of the list', async (label, path, name) => {
      const saved = spyOnDownloads();
      const ctx = await render(`shifts?placeId=${BAR}&cursor=c1&limit=50`);
      await ctx.answer([]);
      await choose(ctx, label);
      const request = backend().expectOne((r) => r.url === `${BASE}/${path}`);
      expect(request.request.params.keys().sort()).toEqual(['from', 'placeId', 'to']);
      request.flush(new Blob(['a']));
      await ctx.view();
      expect(saved.names).toEqual([name]);
    });

    it.each([
      [413, 'PAYLOAD_TOO_LARGE', 'SHARED.EXPORT.TOO_MANY_ROWS'],
      [429, 'RATE_LIMITED', 'SHARED.EXPORT.IN_PROGRESS'],
    ])('tells why the export failed (%i)', async (status, code, message) => {
      const ctx = await render();
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      backend()
        .expectOne((r) => r.url === `${BASE}/closures.csv`)
        .flush(new Blob([JSON.stringify(errorBody(code))], { type: 'application/json' }), { status, statusText: 'x' });
      await ctx.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([message]);
    });

    it('is disabled while the period is not valid', async () => {
      const { view, button, auxiliary } = await render('closures?from=2026-03-01&to=2026-01-01');
      await view();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      auxiliary();
    });
  });

  describe('sorting', () => {
    it.each([
      ['closures', 'date'],
      ['shifts', 'start'],
      ['workshifts', 'start'],
    ])('sorts the %s by the newest first', async (kind, key) => {
      const { view, listRead, params, auxiliary } = await render(kind);
      await view();
      const request = listRead();
      expect(params(request)['sort']).toBe(`-${key}`);
      request.flush(page([]));
      auxiliary();
    });

    it('asks for the order of the URL when the kind has it, and ignores the one it has not', async () => {
      const closures = await render('closures?sort=-canceledReceiptsNumber');
      await closures.view();
      const request = closures.listRead();
      expect(closures.params(request)['sort']).toBe('-canceledReceiptsNumber');
      request.flush(page([]));
      closures.auxiliary();
    });

    it('does not take the order of another kind', async () => {
      const { view, listRead, params, auxiliary } = await render('workshifts?sort=cashDesk');
      await view();
      const request = listRead();
      expect(params(request)['sort']).toBe('-start');
      request.flush(page([]));
      auxiliary();
    });

    it.each([
      ['closures', 'POS.COLUMN.DATE', 'date', closure],
      ['closures', 'POS.COLUMN.RECEIPTS', 'receiptsNumber', closure],
      ['closures', 'POS.COLUMN.RECEIPTS_TOTAL', 'receiptsTotal', closure],
      ['closures', 'POS.COLUMN.REFUNDED', 'refundedReceiptsTotal', closure],
      ['closures', 'POS.COLUMN.CANCELED_NUMBER', 'canceledReceiptsNumber', closure],
      ['closures', 'POS.COLUMN.CANCELED', 'canceledReceiptsTotal', closure],
      ['closures', 'POS.COLUMN.AMOUNT', 'amount', closure],
      ['closures', 'POS.COLUMN.CASH_DESK', 'cashDesk', closure],
      ['shifts', 'POS.COLUMN.START', 'start', shift],
      ['shifts', 'POS.COLUMN.END', 'end', shift],
      ['shifts', 'POS.COLUMN.START_CASH', 'startCashFound', shift],
      ['shifts', 'POS.COLUMN.CASH_FOUND', 'cashFound', shift],
      ['shifts', 'POS.COLUMN.END_CASH', 'endCashFound', shift],
      ['shifts', 'POS.COLUMN.CASH_DESK', 'cashDesk', shift],
      ['workshifts', 'POS.COLUMN.START', 'start', workshift],
      ['workshifts', 'POS.COLUMN.END', 'end', workshift],
      ['workshifts', 'POS.COLUMN.SHIFT_NAME', 'name', workshift],
    ])('sorts the %s by the column %s (%s): reverses on the second click and starts from the first page', async (kind, header, key, make) => {
      const { answer, root, router, view, listRead } = await render(`${kind}?cursor=c1`);
      await answer([make()], 'c2');
      const click = () => [...root.querySelectorAll<HTMLButtonElement>('th button.sort')].find((b) => b.textContent?.trim() === header)!.click();
      click();
      await view();
      expect(router.url).toContain(`sort=${key}`);
      expect(router.url).not.toContain('cursor');
      const first = listRead();
      expect(first.request.params.get('sort')).toBe(key);
      expect(first.request.params.has('cursor')).toBe(false);
      first.flush(page([make()]));
      await view();
      click();
      await view();
      expect(router.url).toContain(`sort=-${key}`);
      listRead().flush(page([make()]));
      await view();
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, button, router, view, listRead, params, control } = await render();
      await answer([closure()], 'c1');
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(page([closure({ id: 'c2' })], 'c2'));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      button('PAGINATION.NEXT').click();
      await view();
      const third = listRead();
      expect(params(third)['cursor']).toBe('c2');
      third.flush(page([closure({ id: 'c3' })]));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(page([closure()], 'c2'));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([closure()], 'c1'));
      await view();
      const size = control('PAGINATION.PER_PAGE') as HTMLSelectElement;
      size.value = '50';
      size.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain('limit=50');
      const resized = listRead();
      expect(params(resized)['limit']).toBe('50');
      resized.flush(page([]));
      await view();
    });

    it('accepts every page size offered', async () => {
      const { view, listRead, params, auxiliary } = await render('closures?limit=100');
      await view();
      const request = listRead();
      expect(params(request)['limit']).toBe('100');
      request.flush(page([]));
      auxiliary();
    });
  });
});
