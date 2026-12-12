import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { By } from '@angular/platform-browser';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../../testing/api';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { spyOnDownloads } from '../../../../testing/documents';
import {
  dialogButton,
  dialogText,
  manyIds,
  toastMessages,
} from '../../../../testing/bulk-page';
import { fakeFeatureFlags } from '../../../../testing/groups';
import { signIn } from '../../../../testing/session';
import { AppConfig } from '../../../core/config/app-config';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ReferenceApi } from '../../../core/reference/reference-api';
import { ReferenceStore } from '../../../core/reference/reference-store';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { DOCUMENT_KINDS, DocumentKind } from '../../documents/documents.types';
import { SaleRow } from '../sale.types';
import { ReceiptInvoiceDialog } from './receipt-invoice-dialog';
import { ReceiptsList } from './receipts-list';
import { mockReferencePages } from '../../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const USER = '665f1c2e9b1d4a0012ab34e1';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/sales`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['sales:read'];
const WRITE = [...READ, 'documents:write'];
const plain = (text: string) => text.replace(/\u00a0/g, ' ');

const routes: Route[] = [
  { path: 'groups/:groupId/documents/receipts', component: ReceiptsList, data: { kind: 'receipt' } },
  { path: 'groups/:groupId/documents/charges', component: ReceiptsList, data: { kind: 'charge' } },
  { path: 'groups/:groupId/sales/:saleId', children: [] },
];

function sale(over: Partial<SaleRow> = {}): SaleRow {
  return {
    id: 's1',
    date: '2026-11-20T10:30:00.000Z',
    receiptType: 'receipt',
    nonFiscal: false,
    number: { report: 12, number: 345 },
    fiscalState: null,
    refunds: [],
    unpaid: 0,
    invoiced: false,
    total: 30,
    companyId: COMPANY,
    placeId: BAR,
    cashDesk: 'Cassa 1',
    operator: { id: USER, name: 'Mario Verdi' },
    table: null,
    customer: { id: '665f1c2e9b1d4a0012ab3a01', displayName: 'Verdi srl' },
    room: null,
    invoiceable: false,
    version: 'v1',
    ...over,
  };
}

const page = (data: SaleRow[], next: string | null = null) => ({ data, page: { limit: 25, next } });

interface Options {
  permissions?: string[];
  rooms?: boolean;
  noApi?: boolean;
  namesFail?: boolean;
}

async function render(url = 'receipts', options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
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
  vi.spyOn(reference, 'companyNames').mockImplementation(() => (options.namesFail === true ? Promise.reject(new Error('x')) : Promise.resolve({ [COMPANY]: 'Azienda Uno' })));
  vi.spyOn(reference, 'placeNames').mockResolvedValue({ [BAR]: 'Bar Centrale' });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(options.rooms === true) });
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
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  /** Answers the currency and the list. */
  const answer = async (rows: SaleRow[], next: string | null = null) => {
    await view();
    backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
    listRead().flush(page(rows, next));
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const text = () => plain(root.textContent ?? '');
  const instance = () => harness.routeDebugElement!.componentInstance as unknown as { invoiceLink(): string[] };
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, control, text, instance };
}

const invoiceable = (id: string) => sale({ id, version: `v-${id}`, unpaid: 5, invoiceable: true });

describe('ReceiptsList', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows the loading state while the list is read', async () => {
      const { view, root, listRead } = await render();
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      listRead().flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('shows the empty state', async () => {
      const { answer, text } = await render();
      await answer([]);
      expect(text()).toContain('SALES.RECEIPTS.EMPTY');
      expect(text()).toContain('SALES.RECEIPTS.EMPTY_MESSAGE');
    });

    it('shows the rows', async () => {
      const { answer, rowsOf } = await render();
      await answer([sale(), sale({ id: 's2' })]);
      expect(rowsOf()).toHaveLength(2);
    });

    it('shows the error with the request identifier, and reads again on retry', async () => {
      const { view, root, listRead, button, rowsOf } = await render();
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('SALES.RECEIPTS.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      expect(root.querySelector('table')).toBeNull();
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([sale()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf()).toHaveLength(1);
    });

    it('asks to narrow the filters or sort by date when the sort selects too many elements', async () => {
      const { view, root, listRead } = await render();
      await view();
      listRead().flush(errorBody('VALIDATION_ERROR', [{ field: 'sort', issue: 'tooMany' }]), { status: 422, statusText: 'x' });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.SORT_TOO_MANY');
    });

    it('says the read is too slow when the server is', async () => {
      const { view, root, listRead } = await render();
      await view();
      listRead().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('SALES.TOO_SLOW');
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('receipts', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, listRead, view } = await render();
      await answer([sale()]);
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(page([]));
      await view();
    });
  });

  describe('the request', () => {
    it('asks for the receipts of the last 30 days as the instants of the local days, 25 at a time', async () => {
      const { view, listRead, params } = await render();
      await view();
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({
        receiptType: 'receipt',
        from: new Date(2026, 10, 5).toISOString(),
        to: new Date(2026, 11, 5).toISOString(),
        limit: '25',
        sort: '-date',
      });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('asks for the charges, with the room filter', async () => {
      const { view, listRead, params } = await render('charges?room=101');
      await view();
      const request = listRead();
      expect(params(request)['receiptType']).toBe('charge');
      expect(params(request)['room']).toBe('101');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('sends the valid filters and drops the ones that are not valid or not allowed', async () => {
      const { view, listRead, params } = await render(
        `receipts?from=2026-11-01&to=2026-11-30&companyId=${COMPANY}&placeId=${BAR}&userId=${USER}&payment=cash&reportNumber=3&receiptNumber=9&totalMin=5&totalMax=9.5&table=T1&room=101&invoiced=true&invoiceable=true&limit=50&extra=1`,
      );
      await view();
      const request = listRead();
      expect(params(request)).toEqual({
        receiptType: 'receipt',
        from: new Date(2026, 10, 1).toISOString(),
        to: new Date(2026, 11, 1).toISOString(),
        companyId: COMPANY,
        placeId: BAR,
        userId: USER,
        payment: 'cash',
        reportNumber: '3',
        receiptNumber: '9',
        totalMin: '5',
        totalMax: '9.5',
        table: 'T1',
        invoiced: 'true',
        invoiceable: 'true',
        limit: '50',
        sort: '-date',
      });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('drops an invalid value and an unknown page size, and keeps the cursor', async () => {
      const { view, listRead, params } = await render('receipts?reportNumber=abc&payment=nope&limit=7&cursor=c1');
      await view();
      const request = listRead();
      expect(Object.keys(params(request)).sort()).toEqual(['cursor', 'from', 'limit', 'receiptType', 'sort', 'to']);
      expect(params(request)['limit']).toBe('25');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it.each([
      ['receipts?from=2026-03-01&to=2026-01-01', 'DOCUMENTS.PERIOD.ORDER'],
      ['receipts?from=2025-01-01&to=2026-06-01', 'DOCUMENTS.PERIOD.TOO_LONG'],
      ['receipts?totalMin=9&totalMax=1', 'SALES.RECEIPTS.AMOUNT_ORDER'],
    ])('does not ask while the filters are wrong (%s), and says so', async (url, message) => {
      const { view, root, button, text } = await render(url);
      await view();
      backend().expectNone((r) => r.url === LIST);
      expect(text()).toContain(message);
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      expect(root.querySelector('fc-error-state')).toBeNull();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('puts a filter the user changes in the address and starts from the first page', async () => {
      const { answer, router, view, listRead, params, control } = await render('receipts?cursor=c1');
      await answer([]);
      const payment = control('SALES.RECEIPTS.FILTER.PAYMENT') as HTMLSelectElement;
      payment.value = 'cheque';
      payment.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain('payment=cheque');
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['payment']).toBe('cheque');
      request.flush(page([]));
      await view();
    });
  });

  describe('the filters of the group', () => {
    it('offers the places, the companies to who may read them and narrows the places to the company chosen', async () => {
      const { answer, control } = await render(`receipts?companyId=${COMPANY}`, { permissions: [...READ, 'companies:read'] });
      await answer([]);
      const companies = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      expect([...companies.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_COMPANIES', 'Azienda Uno', 'Azienda Due']);
      const places = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      expect([...places.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Bar Centrale']);
    });

    it('offers every place without a company chosen, and no company without the permission', async () => {
      const { answer, control, root } = await render();
      await answer([]);
      expect([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options]).toHaveLength(3);
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'DOCUMENTS.FILTER.COMPANY')).toBe(false);
    });

    it('offers the operators to who may read the users', async () => {
      const { view, control, listRead } = await render(`receipts?userId=${USER}`, { permissions: [...READ, 'users:read'] });
      await view();
      backend()
        .expectOne((r) => r.url === `${BASE}/users`)
        .flush({ data: [{ id: USER, username: 'mrossi', firstName: 'Mario', lastName: 'Rossi', hiddenInStats: false }], page: { limit: 100, next: null } });
      listRead().flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      const select = control('SALES.RECEIPTS.FILTER.OPERATOR') as HTMLSelectElement;
      expect([...select.options].map((option) => option.text.trim())).toEqual(['SALES.RECEIPTS.FILTER.ALL_OPERATORS', 'Rossi Mario']);
      expect(select.value).toBe(USER);
    });

    it('offers the operator filter before the users are read, with no operators', async () => {
      const { answer, root } = await render('receipts', { permissions: [...READ, 'users:read'] });
      await answer([]);
      backend().expectOne((r) => r.url === `${BASE}/users`);
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'SALES.RECEIPTS.FILTER.OPERATOR')).toBe(true);
    });

    it('does not offer the operators to who cannot read the users', async () => {
      const { answer, root } = await render('receipts');
      await answer([]);
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'SALES.RECEIPTS.FILTER.OPERATOR')).toBe(false);
    });
  });

  describe('the rows', () => {
    it('shows the columns of the receipts, the number as a link to the sale and no badge for the kind of sale', async () => {
      const { answer, root, rowsOf } = await render();
      await answer([sale()]);
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'SALES.COLUMN.NUMBER',
        'SALES.COLUMN.DATE',
        'DOCUMENTS.COLUMN.CUSTOMER',
        'SALES.COLUMN.TOTAL',
        'SALES.COLUMN.PLACE',
        'SALES.COLUMN.OPERATOR',
      ]);
      const row = rowsOf()[0];
      const link = row.querySelector('a')!;
      expect(link.textContent?.trim()).toBe('12-345');
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/sales/s1`);
      expect(link.getAttribute('aria-label')).toBe('SALES.RECEIPTS.OPEN_LABEL {"number":"12-345","customer":"Verdi srl"}');
      expect(plain(row.textContent ?? '')).toContain('30,00 €');
      expect(row.textContent).toContain('Bar Centrale');
      expect(row.textContent).toContain('Mario Verdi');
      expect(row.textContent).toContain('Verdi srl');
      expect(row.querySelectorAll('fc-status-badge')).toHaveLength(0);
    });

    it('shows the badges of unpaid, invoiced, canceled and returned sales', async () => {
      const { answer, rowsOf } = await render();
      await answer([
        sale({ unpaid: 5, invoiced: true }),
        sale({ id: 's2', fiscalState: 'canceled' }),
        sale({ id: 's3', fiscalState: 'refunded', refunds: [{ report: 1, number: 2 }] }),
        sale({ id: 's4', receiptType: 'invoice' }),
      ]);
      const badges = (index: number) => [...rowsOf()[index].querySelectorAll('fc-status-badge')].map((badge) => badge.textContent?.trim());
      expect(badges(0)).toEqual(['SALES.BADGE.UNPAID', 'SALES.BADGE.INVOICED']);
      expect(badges(1)).toEqual(['SALES.BADGE.CANCELED']);
      expect(badges(2)).toEqual(['SALES.BADGE.REFUNDED_NUMBERS {"numbers":"1-2"}']);
      expect(badges(3)).toEqual([]);
    });

    it('shows a dash or the short id for what the sale or the names do not have', async () => {
      const { answer, rowsOf } = await render();
      await answer([sale({ number: null, date: null, customer: null, operator: null, placeId: null }), sale({ id: 's2', placeId: 'ffffffffffffffffffffffff' })]);
      const first = rowsOf()[0];
      expect(first.querySelector('a')?.textContent?.trim()).toBe('SALES.NO_NUMBER');
      expect(first.querySelector('a')?.getAttribute('aria-label')).toContain('"customer":"—"');
      expect([...first.querySelectorAll('td')].map((cell) => plain(cell.textContent ?? '').trim())).toEqual(['—', '—', '30,00 €', '—', '—']);
      expect(rowsOf()[1].textContent).toContain('ffffff');
    });

    it('shows the short id of the store when the names cannot be read', async () => {
      const { answer, rowsOf } = await render('receipts', { namesFail: true });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await answer([sale()]);
      expect(rowsOf()[0].textContent).toContain('ab34b3');
    });

    it('shows the amounts in the currency of the group', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'USD' }] }));
      listRead().flush(page([sale()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('30,00 USD');
    });

    it('uses euros while the currency of the group is not known', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      listRead().flush(page([sale()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('30,00 €');
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('uses euros when the group has no currency', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([sale()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('30,00 €');
    });

    it('has the table column for a group with the rooms function and the room column for the charges', async () => {
      const { answer, root, rowsOf } = await render('charges', { rooms: true });
      await answer([sale({ receiptType: 'charge', room: '101', table: 'T4' }), sale({ id: 's2', receiptType: 'charge' })]);
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'SALES.COLUMN.NUMBER',
        'SALES.COLUMN.DATE',
        'DOCUMENTS.COLUMN.CUSTOMER',
        'SALES.COLUMN.TOTAL',
        'SALES.COLUMN.PLACE',
        'SALES.COLUMN.OPERATOR',
        'SALES.COLUMN.TABLE',
        'SALES.RECEIPTS.COLUMN.ROOM',
      ]);
      expect(rowsOf()[0].textContent).toContain('T4');
      expect(rowsOf()[0].textContent).toContain('101');
      expect(root.querySelector('h1')?.textContent).toContain('SALES.RECEIPTS.CHARGE.TITLE');
    });

    it('shows the title and the hint of the list', async () => {
      const { answer, root, text } = await render();
      await answer([]);
      expect(root.querySelector('h1')?.textContent).toContain('SALES.RECEIPTS.RECEIPT.TITLE');
      expect(text()).toContain('SALES.RECEIPTS.RECEIPT.HINT');
    });
  });

  describe('the summary invoice', () => {
    const link = (root: HTMLElement) => [...root.querySelectorAll<HTMLAnchorElement>('.bulk a')].find((a) => a.textContent?.trim() === 'SALES.RECEIPTS.TO_INVOICE');
    const boxes = (rowsOf: () => HTMLTableRowElement[]) => rowsOf().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]'));

    it('offers to select only the sales a summary invoice can gather, and names the ones selected in the link', async () => {
      const { answer, root, rowsOf, view, control } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), sale({ id: 'x1' }), invoiceable('a2')]);
      expect(link(root)).toBeUndefined();
      expect(boxes(rowsOf).map((box) => box !== null)).toEqual([true, false, true]);
      expect(boxes(rowsOf)[0]!.getAttribute('aria-label')).toBe('SALES.RECEIPTS.SELECT_ROW {"number":"12-345"}');
      boxes(rowsOf)[2]!.checked = true;
      boxes(rowsOf)[2]!.dispatchEvent(new Event('change'));
      await view();
      expect(root.querySelector('.bulk')?.textContent).toContain('"count":1');
      expect(link(root)?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=a2`);
      boxes(rowsOf)[2]!.checked = false;
      boxes(rowsOf)[2]!.dispatchEvent(new Event('change'));
      await view();
      expect(link(root)).toBeUndefined();
      (control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement).checked = true;
      control('SALES.RECEIPTS.SELECT_ALL').dispatchEvent(new Event('change'));
      await view();
      expect(link(root)?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=a1,a2`);
      expect((control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement).checked).toBe(true);
      (control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement).checked = false;
      control('SALES.RECEIPTS.SELECT_ALL').dispatchEvent(new Event('change'));
      await view();
      expect(link(root)).toBeUndefined();
    });

    it('offers no selection to who cannot write the documents', async () => {
      const { answer, root } = await render();
      await answer([invoiceable('a1')]);
      expect(root.querySelector('.bulk')).toBeNull();
      expect(root.querySelector('tbody input[type="checkbox"]')).toBeNull();
    });

    it('offers no selection when no sale can be gathered', async () => {
      const { answer, root } = await render('receipts', { permissions: WRITE });
      await answer([sale()]);
      expect(root.querySelector('.bulk')).toBeNull();
    });

    it('forgets the selection when the rows change', async () => {
      const { answer, rowsOf, view, root, button, listRead } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1')]);
      boxes(rowsOf)[0]!.click();
      await view();
      expect(link(root)).toBeDefined();
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(page([invoiceable('a1')]));
      await view();
      expect(link(root)).toBeUndefined();
    });

    it('has nowhere to go when the type of the invoices is not known', async () => {
      const invoices = DOCUMENT_KINDS.findIndex((kind) => kind.type === 'invoice');
      const [removed] = (DOCUMENT_KINDS as DocumentKind[]).splice(invoices, 1);
      try {
        const { answer, instance } = await render('receipts', { permissions: WRITE });
        await answer([]);
        expect(instance().invoiceLink()).toEqual([]);
      } finally {
        (DOCUMENT_KINDS as DocumentKind[]).splice(invoices, 0, removed);
      }
    });
  });

  describe('the selection of invoiceable and invoiced sales', () => {
    const invoiced = (id: string) => sale({ id, version: `v-${id}`, invoiced: true });
    const inBar = (root: HTMLElement, text: string) =>
      [...root.querySelectorAll<HTMLElement>('.bulk button, .bulk a')].find((element) => element.textContent?.trim() === text);
    const boxOf = (rowsOf: () => HTMLTableRowElement[], index: number) => rowsOf()[index].querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const check = (box: HTMLInputElement, on = true) => {
      box.checked = on;
      box.dispatchEvent(new Event('change'));
    };
    const RESET = `${BASE}/sales/invoicing-reset`;

    it('offers a box on the invoiceable and the invoiced sales, and nothing on the others', async () => {
      const { answer, rowsOf } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), invoiced('i1'), sale({ id: 'x1' })]);
      expect(rowsOf().map((row) => row.querySelector('input[type="checkbox"]') !== null)).toEqual([true, true, false]);
    });

    it('offers only the invoice for the invoiceable sales selected', async () => {
      const { answer, root, rowsOf, view } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), invoiced('i1')]);
      expect(inBar(root, 'SALES.RECEIPTS.INVOICE.OPEN')).toBeUndefined();
      expect(inBar(root, 'SALES.BULK.RESET.LABEL')).toBeUndefined();
      check(boxOf(rowsOf, 0));
      await view();
      expect(inBar(root, 'SALES.RECEIPTS.INVOICE.OPEN')).toBeDefined();
      expect(inBar(root, 'SALES.RECEIPTS.TO_INVOICE')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=a1`);
      expect(inBar(root, 'SALES.BULK.RESET.LABEL')).toBeUndefined();
    });

    it('offers only the reset of the mark for the invoiced sales selected', async () => {
      const { answer, root, rowsOf, view } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), invoiced('i1')]);
      check(boxOf(rowsOf, 1));
      await view();
      expect(inBar(root, 'SALES.BULK.RESET.LABEL')).toBeDefined();
      expect(inBar(root, 'SALES.RECEIPTS.INVOICE.OPEN')).toBeUndefined();
      expect(inBar(root, 'SALES.RECEIPTS.TO_INVOICE')).toBeUndefined();
    });

    it('offers both for a mixed selection, and the link names the invoiceable sales only', async () => {
      const { answer, root, view, control } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), invoiced('i1'), invoiceable('a2'), invoiced('i2')]);
      check(control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement);
      await view();
      expect(root.querySelector('.bulk')?.textContent).toContain('"count":4');
      expect(inBar(root, 'SALES.RECEIPTS.INVOICE.OPEN')).toBeDefined();
      expect(inBar(root, 'SALES.BULK.RESET.LABEL')).toBeDefined();
      expect(inBar(root, 'SALES.RECEIPTS.TO_INVOICE')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=a1,a2`);
      expect((control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement).checked).toBe(true);
    });

    it('offers a selection when the page has only invoiced sales', async () => {
      const { answer, root } = await render('receipts', { permissions: WRITE });
      await answer([invoiced('i1')]);
      expect(root.querySelector('.bulk')).not.toBeNull();
    });

    it('opens the invoice dialog with the invoiceable sales selected and the names of the points of sale', async () => {
      const { answer, root, rowsOf, view, harness } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1'), invoiced('i1'), invoiceable('a2')]);
      const dialog = () => harness.fixture.debugElement.query(By.directive(ReceiptInvoiceDialog)).componentInstance as ReceiptInvoiceDialog;
      expect(dialog().open()).toBe(false);
      check(boxOf(rowsOf, 0));
      check(boxOf(rowsOf, 1));
      await view();
      inBar(root, 'SALES.RECEIPTS.INVOICE.OPEN')!.click();
      await view();
      expect(dialog().open()).toBe(true);
      expect(dialog().groupId()).toBe(GROUP);
      expect(dialog().sales().map((row) => row.id)).toEqual(['a1']);
      expect(dialog().placeNames()).toEqual({ [BAR]: 'Bar Centrale', [PUB]: 'Pub Nord' });
      dialog().open.set(false);
      await view();
      expect(dialog().open()).toBe(false);
    });

    it('reads the list again, with nothing selected, when the invoices were made', async () => {
      const { answer, root, rowsOf, view, harness, listRead } = await render('receipts', { permissions: WRITE });
      await answer([invoiceable('a1')]);
      check(boxOf(rowsOf, 0));
      await view();
      harness.fixture.debugElement.query(By.directive(ReceiptInvoiceDialog)).componentInstance.finished.emit();
      await view();
      listRead().flush(page([sale({ id: 'a1', invoiced: true })]));
      await view();
      expect(root.querySelector('.bulk')?.textContent).not.toContain('DOCUMENTS.SELECTED');
      expect(boxOf(rowsOf, 0).checked).toBe(false);
    });

    it('confirms, resets the mark of the invoiced sales selected, tells what it skipped and reads the list again', async () => {
      const { answer, root, rowsOf, view, listRead } = await render('receipts', { permissions: WRITE });
      await answer([invoiced('i1'), invoiced('i2'), invoiceable('a1')]);
      check(boxOf(rowsOf, 0));
      check(boxOf(rowsOf, 1));
      check(boxOf(rowsOf, 2));
      await view();
      inBar(root, 'SALES.BULK.RESET.LABEL')!.click();
      await view();
      expect(dialogText(root)).toContain('SALES.BULK.RESET.CONFIRM {"count":2}');
      expect(dialogText(root)).toContain('SALES.BULK.RESET.NOTE');
      dialogButton(root, 'SALES.BULK.RESET.LABEL')!.click();
      await settle();
      const post = backend().expectOne(RESET);
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ ids: ['i1', 'i2'] });
      post.flush({
        data: {
          results: [
            { id: 'i1', outcome: 'reset' },
            { id: 'i2', outcome: 'skipped', issue: 'notInvoiced' },
          ],
        },
      });
      await view();
      expect(dialogText(root)).toContain('BULK.SUMMARY.SKIPPED {"count":1}');
      expect(dialogText(root)).toContain('BULK.ISSUE.NOT_INVOICED');
      expect(dialogText(root)).toContain('12-345');
      listRead().flush(page([invoiced('i2'), invoiceable('a1')]));
      await view();
      expect(root.querySelector('.bulk')?.textContent).not.toContain('DOCUMENTS.SELECTED');
      expect(rowsOf().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked)).toEqual([false, false]);
    });

    it.each([
      ['notAllowed', 'BULK.ISSUE.NOT_ALLOWED'],
      ['conflict', 'BULK.ISSUE.CONFLICT'],
    ])('names the sales skipped as %s and does not read the list again when nothing was reset', async (issue, text) => {
      const { answer, root, rowsOf, view } = await render('receipts', { permissions: WRITE });
      await answer([invoiced('i1')]);
      check(boxOf(rowsOf, 0));
      await view();
      inBar(root, 'SALES.BULK.RESET.LABEL')!.click();
      await view();
      dialogButton(root, 'SALES.BULK.RESET.LABEL')!.click();
      await settle();
      backend().expectOne(RESET).flush({ data: { results: [{ id: 'i1', outcome: 'skipped', issue }] } });
      await view();
      expect(dialogText(root)).toContain(text);
      backend().expectNone((r) => r.url === LIST);
    });

    it('shows a toast when every mark was reset, in blocks of 100 sales', async () => {
      const ids = manyIds(101);
      const rows = ids.map((id) => invoiced(id));
      const { answer, root, view, control, listRead } = await render('receipts', { permissions: WRITE });
      await answer(rows);
      check(control('SALES.RECEIPTS.SELECT_ALL') as HTMLInputElement);
      await view();
      inBar(root, 'SALES.BULK.RESET.LABEL')!.click();
      await view();
      expect(dialogText(root)).toContain('BULK.BLOCKS {"count":101,"blocks":2,"limit":100}');
      dialogButton(root, 'SALES.BULK.RESET.LABEL')!.click();
      await settle();
      const first = backend().expectOne(RESET);
      expect(first.request.body.ids).toEqual(ids.slice(0, 100));
      first.flush({ data: { results: ids.slice(0, 100).map((id) => ({ id, outcome: 'reset' })) } });
      await settle();
      const second = backend().expectOne(RESET);
      expect(second.request.body.ids).toEqual(ids.slice(100));
      second.flush({ data: { results: [{ id: ids[100], outcome: 'reset' }] } });
      await view();
      expect(toastMessages()).toEqual(['SALES.BULK.RESET.DONE {"count":101}']);
      listRead().flush(page([]));
      await view();
    });
  });

  describe('the reset of invoiced', () => {
    const resetButton = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('tbody button')].find((b) => b.textContent?.trim() === 'SALES.RECEIPTS.RESET.OPEN');

    it('is offered on the invoiced rows only', async () => {
      const { answer, root } = await render('receipts', { permissions: WRITE });
      await answer([sale({ invoiced: true }), sale({ id: 's2' })]);
      expect(root.querySelectorAll('tbody button')).toHaveLength(1);
      expect(resetButton(root)?.getAttribute('aria-label')).toBe('SALES.RECEIPTS.RESET.OPEN_LABEL {"number":"12-345"}');
    });

    it('is not offered to who cannot write the documents', async () => {
      const { answer, root } = await render('receipts');
      await answer([sale({ invoiced: true })]);
      expect(root.querySelector('tbody button')).toBeNull();
    });

    it('asks for the confirmation, writes with the version of the row, tells the user and reads the list again', async () => {
      const { answer, root, view, listRead } = await render('receipts', { permissions: WRITE });
      const toast = vi.spyOn(TestBed.inject(ToastService), 'success');
      await answer([sale({ invoiced: true, version: 'v9' })]);
      resetButton(root)!.click();
      await view();
      const dialog = root.querySelector('fc-receipt-reset-dialog dialog')!;
      expect(dialog.hasAttribute('open')).toBe(true);
      root.querySelector<HTMLButtonElement>('fc-receipt-reset-dialog footer button:last-child')!.click();
      await settle();
      const request = backend().expectOne(`${BASE}/sales/s1/invoicing-reset`);
      expect(request.request.headers.get('If-Match')).toBe('"v9"');
      request.flush({ data: { id: 's1', invoiced: false, version: 'v10' } });
      await view();
      expect(toast).toHaveBeenCalledWith('SALES.RECEIPTS.RESET.DONE');
      listRead().flush(page([sale({ invoiced: false, version: 'v10' })]));
      await view();
      expect(root.querySelector('fc-receipt-reset-dialog')).toBeNull();
      expect(resetButton(root)).toBeUndefined();
    });

    it('closes without writing when the user goes back', async () => {
      const { answer, root, view } = await render('receipts', { permissions: WRITE });
      await answer([sale({ invoiced: true })]);
      resetButton(root)!.click();
      await view();
      [...root.querySelectorAll<HTMLButtonElement>('fc-receipt-reset-dialog footer button')][0].click();
      await view();
      expect(root.querySelector('fc-receipt-reset-dialog')).toBeNull();
    });

    it('reads the list again after a 412 and offers the new version', async () => {
      const { answer, root, view, listRead } = await render('receipts', { permissions: WRITE });
      await answer([sale({ invoiced: true, version: 'old' })]);
      resetButton(root)!.click();
      await view();
      root.querySelector<HTMLButtonElement>('fc-receipt-reset-dialog footer button:last-child')!.click();
      await settle();
      backend().expectOne(`${BASE}/sales/s1/invoicing-reset`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-receipt-reset-dialog fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.STALE');
      listRead().flush(page([sale({ invoiced: true, version: 'new' })]));
      await view();
      root.querySelector<HTMLButtonElement>('fc-receipt-reset-dialog footer button:last-child')!.click();
      await settle();
      expect(backend().expectOne(`${BASE}/sales/s1/invoicing-reset`).request.headers.get('If-Match')).toBe('"new"');
      backend().match(() => true).forEach((r) => r.flush({ data: { id: 's1', invoiced: false, version: 'n' } }));
      await view();
      backend().match((r) => r.url === LIST).forEach((r) => r.flush(page([])));
      await view();
    });
  });

  describe('export', () => {
    /** Opens the menu and chooses an entry. */
    const choose = async (ctx: Awaited<ReturnType<typeof render>>, label: string) => {
      ctx.button('SHARED.EXPORT.LABEL').click();
      await ctx.view();
      ctx.button(label).click();
      await ctx.view();
    };

    it('downloads the whole result with the filters of the list and without the page', async () => {
      const saved = spyOnDownloads();
      const ctx = await render('charges?table=T1&cursor=c1&limit=50');
      await ctx.answer([sale()]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      const request = backend().expectOne((r) => r.url === `${LIST}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['from', 'receiptType', 'table', 'to']);
      expect(request.request.params.get('receiptType')).toBe('charge');
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="sales_2026-12-04.csv"' } });
      await ctx.view();
      expect(saved.names).toEqual(['sales_2026-12-04.csv']);
    });

    it('downloads the Excel of the same filters from the twin route', async () => {
      const saved = spyOnDownloads();
      const ctx = await render('receipts?table=T1');
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.XLSX');
      const request = backend().expectOne((r) => r.url === `${LIST}.xlsx`);
      expect(request.request.params.keys().sort()).toEqual(['from', 'receiptType', 'table', 'to']);
      request.flush(new Blob(['a']));
      await ctx.view();
      expect(saved.names).toEqual(['sales.xlsx']);
    });

    it('tells why the export failed (413)', async () => {
      const ctx = await render();
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      backend()
        .expectOne((r) => r.url === `${LIST}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      await ctx.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.TOO_MANY_ROWS']);
    });

    it('is disabled while the filters are not valid', async () => {
      const { view, button } = await render('receipts?from=2026-03-01&to=2026-01-01');
      await view();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('sorting', () => {
    it('asks for the order of the URL when the backend has it', async () => {
      const first = await render('charges?sort=-number');
      await first.view();
      const request = first.listRead();
      expect(first.params(request)['sort']).toBe('-number');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('ignores an order the backend does not have', async () => {
      const ctx = await render('receipts?sort=table');
      await ctx.view();
      const request = ctx.listRead();
      expect(ctx.params(request)['sort']).toBe('-date');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('sorts by a column, reverses on the second click and starts again from the first page', async () => {
      const { answer, root, router, view, listRead } = await render('charges?cursor=c1');
      await answer([sale()], 'c2');
      const header = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('th button.sort')].find((b) => b.textContent?.includes(text))!;
      expect(root.querySelector('th[aria-sort=descending]')?.textContent).toContain('SALES.COLUMN.DATE');
      header('SALES.COLUMN.TOTAL').click();
      await view();
      expect(router.url).toContain('sort=total');
      expect(router.url).not.toContain('cursor');
      const asc = listRead();
      expect(asc.request.params.get('sort')).toBe('total');
      expect(asc.request.params.has('cursor')).toBe(false);
      asc.flush(page([sale()]));
      await view();
      header('SALES.COLUMN.TOTAL').click();
      await view();
      expect(router.url).toContain('sort=-total');
      listRead().flush(page([sale()]));
      await view();
      header('SALES.COLUMN.NUMBER').click();
      await view();
      expect(router.url).toContain('sort=number');
      listRead().flush(page([sale()]));
      await view();
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, button, router, view, listRead, params, control } = await render();
      await answer([sale()], 'c1');
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(page([sale({ id: 's2' })], 'c2'));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([sale()], 'c1'));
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
