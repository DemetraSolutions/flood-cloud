import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { TicketSaleRow, TicketsSummary } from './pos-records.types';
import { TicketsPage } from './tickets-page';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const USER = '665f1c2e9b1d4a0012ab34e1';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/tickets`;
const SUMMARY = `${BASE}/tickets/summary`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['sales:read'];
const plain = (text: string) => text.replace(/ /g, ' ');
const NOW = new Date(2026, 11, 4, 12);

const routes: Route[] = [
  { path: 'groups/:groupId/documents/tickets', component: TicketsPage },
  { path: 'groups/:groupId/sales/:saleId', children: [] },
];

function row(over: Partial<TicketSaleRow> = {}): TicketSaleRow {
  return {
    id: 's1',
    date: '2026-11-20T10:30:00.000Z',
    companyId: COMPANY,
    placeId: BAR,
    operator: { id: USER, name: 'Mario Verdi' },
    total: 30,
    paid: 20,
    quantity: 4,
    faceValue: 22,
    fiscalState: null,
    detailed: true,
    tickets: [],
    ...over,
  };
}

function summary(over: Partial<TicketsSummary> = {}): TicketsSummary {
  return {
    suppliers: [
      {
        supplierId: 'edenred',
        name: 'Edenred',
        quantity: 7,
        faceValue: 45,
        cuts: [
          { denomination: 5, quantity: 3, faceValue: 15, salesCount: 2 },
          { denomination: 10, quantity: 4, faceValue: 30, salesCount: 3 },
        ],
      },
      { supplierId: null, name: null, quantity: 1, faceValue: 8, cuts: [{ denomination: 8, quantity: 1, faceValue: 8, salesCount: 1 }] },
    ],
    total: { salesCount: 6, paid: 70, quantity: 8, faceValue: 53 },
    undetailed: { salesCount: 0, paid: 0 },
    ...over,
  };
}

const page = (data: TicketSaleRow[], next: string | null = null) => ({ data, page: { limit: 25, next } });

interface Options {
  permissions?: string[];
  noApi?: boolean;
}

async function render(url = 'tickets', options: Options = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []), provideRouter(routes, withComponentInputBinding())] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  mockReferencePages(((_group, kind) =>
    Promise.resolve({
      data: kind === 'places' ? [{ id: BAR, name: 'Bar Centrale', companyId: COMPANY }] : [{ id: COMPANY, name: 'Azienda Uno' }],
      page: { limit: 100, next: null },
    })) as ReferenceStore['page']);
  const reference = TestBed.inject(ReferenceApi);
  vi.spyOn(reference, 'companyNames').mockResolvedValue({ [COMPANY]: 'Azienda Uno' });
  vi.spyOn(reference, 'placeNames').mockResolvedValue({ [BAR]: 'Bar Centrale' });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === LIST);
  const summaryRead = () => backend().expectOne((r) => r.url === SUMMARY);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const currencies = () => backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
  /** Answers the currency, the summary and the list. */
  const answer = async (rows: TicketSaleRow[], data: TicketsSummary = summary(), next: string | null = null) => {
    await view();
    currencies();
    summaryRead().flush({ data });
    listRead().flush(page(rows, next));
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = (index: number) => [...root.querySelectorAll('fc-data-table')[index].querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const text = () => plain(root.textContent ?? '');
  return { harness, root, router, view, answer, listRead, summaryRead, params, currencies, button, rowsOf, control, text };
}

describe('TicketsPage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows both tables as loading while the requests are open', async () => {
      const { view, root, listRead, summaryRead, currencies } = await render();
      await view();
      const tables = [...root.querySelectorAll('table')];
      expect(tables).toHaveLength(2);
      expect(tables.every((table) => table.getAttribute('aria-busy') === 'true')).toBe(true);
      summaryRead().flush({ data: summary() });
      listRead().flush(page([]));
      currencies();
    });

    it('shows the empty states of the summary and of the sales', async () => {
      const { answer, text } = await render();
      await answer([], summary({ suppliers: [], total: { salesCount: 0, paid: 0, quantity: 0, faceValue: 0 } }));
      expect(text()).toContain('POS.TICKETS.SUMMARY_EMPTY');
      expect(text()).toContain('POS.TICKETS.SUMMARY_EMPTY_MESSAGE');
      expect(text()).toContain('POS.TICKETS.EMPTY');
      expect(text()).toContain('POS.TICKETS.EMPTY_MESSAGE');
    });

    it('shows the title and the hint', async () => {
      const { answer, root, text } = await render();
      await answer([]);
      expect(root.querySelector('h1')?.textContent).toContain('POS.TICKETS.TITLE');
      expect(text()).toContain('POS.TICKETS.HINT');
    });

    it('shows the summary while the list fails, and the other way round, each with its own request id and retry', async () => {
      const { view, root, listRead, summaryRead, currencies, button, rowsOf } = await render();
      await view();
      currencies();
      summaryRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-sum' } });
      listRead().flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x', headers: { 'X-Request-Id': 'req-list' } });
      await view();
      const states = [...root.querySelectorAll('fc-error-state')];
      expect(states).toHaveLength(2);
      expect(states[0].textContent).toContain('POS.TICKETS.SUMMARY_LOAD_ERROR');
      expect(states[0].textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(states[0].textContent).toContain('req-sum');
      expect(states[1].textContent).toContain('POS.LOAD_ERROR');
      expect(states[1].textContent).toContain('ERRORS.API.FORBIDDEN');
      expect(states[1].textContent).toContain('req-list');
      expect(root.querySelector('table')).toBeNull();
      button('COMMON.RETRY').click();
      await view();
      summaryRead().flush({ data: summary() });
      listRead().flush(page([row()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf(0)).toHaveLength(5);
      expect(rowsOf(1)).toHaveLength(1);
    });

    it('retries both reads from the error of the list too', async () => {
      const { view, root, listRead, summaryRead, currencies } = await render();
      await view();
      currencies();
      summaryRead().flush({ data: summary() });
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      [...root.querySelectorAll<HTMLButtonElement>('fc-error-state button')].find((b) => b.textContent?.trim() === 'COMMON.RETRY')!.click();
      await view();
      summaryRead().flush({ data: summary() });
      listRead().flush(page([row()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('keeps the list when only the summary fails, and retries both reads', async () => {
      const { view, root, button, summaryRead, listRead, rowsOf } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      summaryRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      listRead().flush(page([row()]));
      await view();
      expect(root.querySelectorAll('fc-error-state')).toHaveLength(1);
      expect(rowsOf(0)).toHaveLength(1);
      button('COMMON.RETRY').click();
      await view();
      summaryRead().flush({ data: summary() });
      listRead().flush(page([row()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('keeps the summary when only the list fails', async () => {
      const { view, root, summaryRead, listRead, currencies } = await render();
      await view();
      currencies();
      summaryRead().flush({ data: summary() });
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelectorAll('fc-error-state')).toHaveLength(1);
      expect(root.querySelectorAll('fc-data-table')).toHaveLength(1);
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('tickets', { noApi: true });
      await view();
      await view();
      const states = [...root.querySelectorAll('fc-error-state')];
      expect(states).toHaveLength(2);
      expect(states.every((state) => state.textContent?.includes('ERRORS.GENERIC.MESSAGE'))).toBe(true);
    });

    it('reads both again with the refresh button', async () => {
      const { answer, button, view, summaryRead, listRead } = await render();
      await answer([row()]);
      button('DOCUMENTS.REFRESH').click();
      await view();
      summaryRead().flush({ data: summary() });
      listRead().flush(page([]));
      await view();
    });
  });

  describe('the summary', () => {
    it('shows a line for each denomination and the total of each supplier, a dash for a supplier without name', async () => {
      const { answer, root, rowsOf } = await render();
      await answer([]);
      expect([...root.querySelectorAll('fc-data-table')[0].querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'POS.TICKETS.SUPPLIER',
        'POS.TICKETS.DENOMINATION',
        'POS.TICKETS.QUANTITY',
        'POS.TICKETS.FACE_VALUE',
        'POS.TICKETS.SALES_COUNT',
      ]);
      const lines = rowsOf(0).map((tr) => [...tr.querySelectorAll('td, th')].map((cell) => plain(cell.textContent ?? '').trim()));
      expect(lines).toEqual([
        ['Edenred', '5,00 €', '3', '15,00 €', '2'],
        ['Edenred', '10,00 €', '4', '30,00 €', '3'],
        ['Edenred', 'POS.TICKETS.SUPPLIER_TOTAL', '7', '45,00 €', '—'],
        ['—', '8,00 €', '1', '8,00 €', '1'],
        ['—', 'POS.TICKETS.SUPPLIER_TOTAL', '1', '8,00 €', '—'],
      ]);
    });

    it('shows the totals and no note when every sale lists its vouchers', async () => {
      const { answer, root } = await render();
      await answer([]);
      const totals = root.querySelector('dl.totals')!;
      expect(totals.getAttribute('aria-label')).toBe('POS.TICKETS.TOTAL');
      expect(plain(totals.textContent ?? '')).toContain('6');
      expect(plain(totals.textContent ?? '')).toContain('53,00 €');
      expect(plain(totals.textContent ?? '')).toContain('70,00 €');
      expect(root.querySelector('.notice')).toBeNull();
    });

    it('tells about the sales that do not list their vouchers, with their number and what was paid', async () => {
      const { answer, root } = await render();
      await answer([], summary({ undetailed: { salesCount: 3, paid: 12.5 } }));
      const note = root.querySelector('p[role="note"]')!;
      expect(plain(note.textContent ?? '')).toContain('POS.TICKETS.UNDETAILED {"count":3,"paid":"12,50 €"}');
    });

    it('uses the currency of the group', async () => {
      const { view, summaryRead, listRead, root } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'USD' }] }));
      summaryRead().flush({ data: summary() });
      listRead().flush(page([]));
      await view();
      expect(plain(root.querySelector('dl.totals')?.textContent ?? '')).toContain('53,00 USD');
    });

    it('uses euros when the group has no currency', async () => {
      const { view, summaryRead, listRead, root } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      summaryRead().flush({ data: summary() });
      listRead().flush(page([]));
      await view();
      expect(plain(root.querySelector('dl.totals')?.textContent ?? '')).toContain('53,00 €');
    });
  });

  describe('the sales', () => {
    it('shows the columns, the date as a link to the sale, the place and the operator', async () => {
      const { answer, root, rowsOf } = await render();
      await answer([row()]);
      expect([...root.querySelectorAll('fc-data-table')[1].querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'POS.TICKETS.DATE',
        'POS.TICKETS.PLACE',
        'POS.TICKETS.OPERATOR',
        'POS.TICKETS.TOTAL_COLUMN',
        'POS.TICKETS.PAID',
        'POS.TICKETS.QUANTITY',
        'POS.TICKETS.FACE_VALUE',
        'POS.TICKETS.NOTES',
      ]);
      const first = rowsOf(1)[0];
      const link = first.querySelector('a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/sales/s1`);
      expect(link.getAttribute('aria-label')).toContain('POS.TICKETS.OPEN_LABEL');
      expect(link.getAttribute('aria-label')).toContain('Bar Centrale');
      expect(link.textContent?.trim()).not.toBe('—');
      const content = plain(first.textContent ?? '');
      expect(content).toContain('Bar Centrale');
      expect(content).toContain('Mario Verdi');
      expect(content).toContain('30,00 €');
      expect(content).toContain('20,00 €');
      expect(content).toContain('22,00 €');
      expect(first.querySelectorAll('fc-status-badge')).toHaveLength(0);
    });

    it('shows the date as plain text to who cannot read the sales', async () => {
      const { answer, rowsOf } = await render('tickets', { permissions: [] });
      await answer([row()]);
      expect(rowsOf(1)[0].querySelector('a')).toBeNull();
      expect(rowsOf(1)[0].textContent).toMatch(/2026/);
    });

    it('shows the badges of refunded and unlisted sales', async () => {
      const { answer, rowsOf } = await render();
      await answer([row({ fiscalState: 'refunded' }), row({ id: 's2', detailed: false }), row({ id: 's3' })]);
      const badges = (index: number) => [...rowsOf(1)[index].querySelectorAll('fc-status-badge')].map((badge) => badge.textContent?.trim());
      expect(badges(0)).toEqual(['POS.TICKETS.REFUNDED']);
      expect(badges(1)).toEqual(['POS.TICKETS.UNLISTED']);
      expect(badges(2)).toEqual([]);
    });

    it('shows a dash for what the sale does not have and the short id of an operator without name', async () => {
      const { answer, rowsOf } = await render();
      await answer([row({ date: null, placeId: null, operator: null }), row({ id: 's2', operator: { id: USER, name: null } }), row({ id: 's3', placeId: 'ffffffffffffffffffffffff', operator: { id: USER, name: 'M' } })]);
      const cells = (index: number) => [...rowsOf(1)[index].querySelectorAll('td')].map((cell) => plain(cell.textContent ?? '').trim());
      expect(rowsOf(1)[0].querySelector('th')?.textContent?.trim()).toBe('—');
      expect(cells(0).slice(0, 2)).toEqual(['—', '—']);
      expect(cells(1)[1]).toContain('ab34e1');
      expect(cells(2)[0]).toContain('ffffff');
    });
  });

  describe('the request', () => {
    it('asks for the last 30 days as the instants of the local days, 25 sales at a time', async () => {
      const { view, summaryRead, listRead, params, currencies } = await render();
      await view();
      const dates = { from: new Date(2026, 10, 5).toISOString(), to: new Date(2026, 11, 5).toISOString() };
      const summaryRequest = summaryRead();
      expect(summaryRequest.request.method).toBe('GET');
      expect(params(summaryRequest)).toEqual(dates);
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({ ...dates, limit: '25' });
      summaryRequest.flush({ data: summary() });
      request.flush(page([]));
      currencies();
    });

    it('sends the valid filters and drops the invalid or unknown ones', async () => {
      const { view, summaryRead, listRead, params, currencies } = await render(
        `tickets?from=2026-11-01&to=2026-11-30&companyId=${COMPANY}&placeId=${BAR}&supplierId=edenred&userId=${USER}&limit=50&extra=1`,
      );
      await view();
      const dates = { from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 11, 1).toISOString() };
      const filters = { ...dates, companyId: COMPANY, placeId: BAR, supplierId: 'edenred' };
      const summaryRequest = summaryRead();
      expect(params(summaryRequest)).toEqual(filters);
      const request = listRead();
      expect(params(request)).toEqual({ ...filters, limit: '50' });
      summaryRequest.flush({ data: summary() });
      request.flush(page([]));
      currencies();
    });

    it('drops a bad id, a bad supplier, an unknown page size and keeps the cursor', async () => {
      const { view, summaryRead, listRead, params, currencies } = await render('tickets?companyId=zzz&placeId=1&supplierId=a%20b&limit=7&cursor=c1');
      await view();
      const summaryRequest = summaryRead();
      expect(Object.keys(params(summaryRequest)).sort()).toEqual(['from', 'to']);
      const request = listRead();
      expect(Object.keys(params(request)).sort()).toEqual(['cursor', 'from', 'limit', 'to']);
      expect(params(request)['limit']).toBe('25');
      expect(params(request)['cursor']).toBe('c1');
      summaryRequest.flush({ data: summary() });
      request.flush(page([]));
      currencies();
    });

    it.each([
      ['tickets?from=2026-03-01&to=2026-01-01', 'DOCUMENTS.PERIOD.ORDER'],
      ['tickets?from=2025-01-01&to=2026-06-01', 'DOCUMENTS.PERIOD.TOO_LONG'],
    ])('asks nothing while the period is wrong (%s), and says so', async (url, message) => {
      const { view, text, currencies } = await render(url);
      await view();
      backend().expectNone((r) => r.url === LIST || r.url === SUMMARY);
      expect(text()).toContain(message);
      currencies();
    });
  });

  describe('the filters', () => {
    it('offers the stores, and the companies to who may read them', async () => {
      const { answer, control } = await render(`tickets?companyId=${COMPANY}`, { permissions: [...READ, 'companies:read'] });
      await answer([]);
      const companies = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      expect([...companies.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_COMPANIES', 'Azienda Uno']);
      const places = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      expect([...places.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Bar Centrale']);
    });

    it('puts a filter the user chooses in the address and starts from the first page', async () => {
      const { answer, router, view, listRead, summaryRead, params, control } = await render('tickets?cursor=c1');
      await answer([]);
      const place = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      place.value = BAR;
      place.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain(`placeId=${BAR}`);
      expect(router.url).not.toContain('cursor');
      expect(params(summaryRead())['placeId']).toBe(BAR);
      const request = listRead();
      expect(params(request)['placeId']).toBe(BAR);
      expect(params(request)['cursor']).toBeUndefined();
      backend().match(() => true).forEach((r) => r.flush(r.request.url === SUMMARY ? { data: summary() } : page([])));
      await view();
    });

    it('applies the supplier typed a moment after the last key, and removes it when it is cleared', async () => {
      const { answer, router, view, control } = await render();
      await answer([]);
      const field = control('POS.FILTER.SUPPLIER') as HTMLInputElement;
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });
      field.value = 'ede';
      field.dispatchEvent(new Event('input'));
      field.value = ' edenred ';
      field.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(299);
      expect(router.url).not.toContain('supplierId');
      vi.advanceTimersByTime(1);
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      await view();
      expect(router.url).toContain('supplierId=edenred');
      backend().match(() => true).forEach((r) => r.flush(r.request.url === SUMMARY ? { data: summary() } : page([])));
      await view();
      const typed = control('POS.FILTER.SUPPLIER') as HTMLInputElement;
      expect(typed.value).toBe('edenred');
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });
      typed.value = '  ';
      typed.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(300);
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      await view();
      expect(router.url).not.toContain('supplierId');
      backend().match(() => true).forEach((r) => r.flush(r.request.url === SUMMARY ? { data: summary() } : page([])));
      await view();
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, button, router, view, listRead, params, control } = await render();
      await answer([row()], summary(), 'c1');
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      expect(backend().match((r) => r.url === SUMMARY)).toHaveLength(0);
      second.flush(page([row({ id: 's2' })], 'c2'));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([row()], 'c1'));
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
  });
});
