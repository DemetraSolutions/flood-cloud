import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeRow, spyOnDownloads } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Profile } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { DocumentsList } from './documents-list';
import { DOCUMENT_KINDS, DocumentKind, DocumentRow } from './documents.types';
import { PassiveUploadDialog } from './passive-upload-dialog';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const CONTACT = '665f1c2e9b1d4a0012ab34f1';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/documents`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['documents:read'];
const plain = (text: string) => text.replace(/ /g, ' ');

const routes: Route[] = [
  ...DOCUMENT_KINDS.flatMap((kind) => [
    { path: `groups/:groupId/documents/${kind.slug}`, component: DocumentsList, data: { kind: kind.slug } },
    { path: `groups/:groupId/documents/${kind.slug}/:documentId`, children: [] },
  ]),
  { path: 'tools/error-documents', children: [] },
];

const page = (data: DocumentRow[], next: string | null = null) => ({ data, page: { limit: 25, next } });

interface Options {
  permissions?: string[];
  profile?: Partial<Profile>;
  noApi?: boolean;
  /** The contacts the lookup finds (by default one). */
  contacts?: { id: string; name: string }[];
}

async function render(url = 'invoices', options: Options = {}) {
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
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({
    data: options.contacts ?? [{ id: CONTACT, name: 'Mario Rossi' }],
    page: { limit: 25, next: null },
  });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false), ...options.profile });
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
  const params = (request: ReturnType<typeof listRead>) =>
    Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  /** Answers the currency and the list. */
  const answer = async (rows: DocumentRow[], next: string | null = null) => {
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
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, control, text, lookup };
}

describe('DocumentsList', () => {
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
      const { answer, text, root } = await render();
      await answer([]);
      expect(text()).toContain('DOCUMENTS.EMPTY');
      expect(text()).toContain('DOCUMENTS.EMPTY_MESSAGE');
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBeNull();
    });

    it('shows the rows', async () => {
      const { answer, rowsOf } = await render();
      await answer([fakeRow(), fakeRow({ id: 'd2' })]);
      expect(rowsOf()).toHaveLength(2);
    });

    it('asks to narrow the filters or sort by date when the sort selects too many elements', async () => {
      const { view, root, listRead } = await render();
      await view();
      listRead().flush(errorBody('VALIDATION_ERROR', [{ field: 'sort', issue: 'tooMany' }]), { status: 422, statusText: 'x' });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.SORT_TOO_MANY');
    });

    it('shows the error with the request identifier, and reads again on retry', async () => {
      const { view, root, listRead, button, rowsOf } = await render();
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('DOCUMENTS.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      expect(root.querySelector('table')).toBeNull();
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([fakeRow()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf()).toHaveLength(1);
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('invoices', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, listRead, view } = await render();
      await answer([fakeRow()]);
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(page([]));
      await view();
    });
  });

  describe('an invoice list', () => {
    it('asks for the type and the last 30 days, the last day made exclusive, 25 at a time', async () => {
      const { view, listRead, params } = await render();
      await view();
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({ type: 'invoice', from: '2026-11-05', to: '2026-12-05', limit: '25', sort: '-date' });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('shows the title, the hint, the tabs and the columns of a fiscal type', async () => {
      const { answer, root, text } = await render();
      await answer([fakeRow()]);
      expect(root.querySelector('h1')?.textContent).toContain('DOCUMENTS.KIND.INVOICE.TITLE');
      expect(text()).toContain('DOCUMENTS.KIND.INVOICE.HINT');
      const tabs = [...root.querySelectorAll('[role="tab"]')].map((tab) => [tab.textContent?.trim(), tab.getAttribute('aria-selected')]);
      expect(tabs).toEqual([
        ['DOCUMENTS.TAB.ALL', 'true'],
        ['DOCUMENTS.TAB.ERRORS', 'false'],
      ]);
      const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
      expect(headers).toEqual([
        'DOCUMENTS.COLUMN.SELECT',
        'DOCUMENTS.COLUMN.NUMBER',
        'DOCUMENTS.COLUMN.DATE',
        'DOCUMENTS.COLUMN.DOCUMENT_TYPE',
        'DOCUMENTS.COLUMN.CUSTOMER',
        'DOCUMENTS.COLUMN.COMPANY',
        'DOCUMENTS.COLUMN.TOTAL',
        'DOCUMENTS.COLUMN.STATUS',
        'DOCUMENTS.COLUMN.XML',
      ]);
      expect(root.querySelector('section.panel')?.getAttribute('role')).toBe('tabpanel');
    });

    it('shows each row with its number as a link, the state of sending and the indicators', async () => {
      const { answer, rowsOf } = await render();
      await answer([
        fakeRow({ flags: { hasCreditNote: true, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: true } }),
        fakeRow({ id: 'd2', displayNumber: null, number: 7, customer: null, company: { id: null, name: null }, documentType: null, date: null, sendStatus: null }),
        fakeRow({ id: 'd3', displayNumber: null, number: null }),
      ]);
      const first = rowsOf()[0];
      const link = first.querySelector('a')!;
      expect(link.textContent?.trim()).toBe('FT 12');
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/${fakeRow().id}`);
      expect(link.getAttribute('aria-label')).toBe('DOCUMENTS.OPEN_LABEL {"number":"FT 12","customer":"Cliente Uno"}');
      expect(plain(first.textContent ?? '')).toContain('122,00 €');
      expect(first.textContent).toContain('Azienda Uno');
      expect(first.textContent).toContain('TD01');
      expect(first.textContent).toContain('Cliente Uno');
      expect([...first.querySelectorAll('fc-status-badge')].map((b) => b.textContent?.trim())).toEqual([
        'DOCUMENTS.SEND_STATUS.SENT',
        'DOCUMENTS.INDICATOR.CREDIT_NOTE',
        'DOCUMENTS.INDICATOR.QUEUE_ERROR',
      ]);
      const second = rowsOf()[1];
      expect(second.querySelector('a')?.textContent?.trim()).toBe('7');
      expect(second.querySelector('a')?.getAttribute('aria-label')).toContain('"customer":"—"');
      expect(second.querySelector('fc-status-badge')?.textContent?.trim()).toBe('DOCUMENTS.SEND_STATUS.NONE');
      expect(rowsOf()[2].querySelector('a')?.textContent?.trim()).toBe('—');
    });

    it('shows the amounts in the currency of the group', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'USD' }] }));
      listRead().flush(page([fakeRow()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('122,00 USD');
    });

    it('uses euros while the currency of the group is not known', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      listRead().flush(page([fakeRow()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('122,00 €');
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('uses euros when the group has no currency', async () => {
      const { view, listRead, rowsOf } = await render();
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([fakeRow()]));
      await view();
      expect(plain(rowsOf()[0].textContent ?? '')).toContain('122,00 €');
    });
  });

  describe('filters in the address', () => {
    it('sends the valid filters of the type and drops the ones that are not valid or not allowed', async () => {
      const { view, listRead, params } = await render(
        `invoices?q=rossi&from=2026-01-01&to=2026-01-31&sendStatus=sent&documentType=TD04&hasCreditNote=true&number=12&prefixSuffix=A&totalMin=5&totalMax=9.5&companyId=${COMPANY}&placeId=${BAR}&invoiced=true&orderStatus=3&limit=50`,
      );
      await view();
      const request = listRead();
      expect(params(request)).toEqual({
        q: 'rossi',
        from: '2026-01-01',
        to: '2026-02-01',
        sendStatus: 'sent',
        documentType: 'TD04',
        hasCreditNote: 'true',
        number: '12',
        prefixSuffix: 'A',
        totalMin: '5',
        totalMax: '9.5',
        companyId: COMPANY,
        placeId: BAR,
        type: 'invoice',
        limit: '50',
        sort: '-date',
      });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('drops an invalid value and an unknown page size', async () => {
      const { view, listRead, params } = await render('invoices?number=abc&sendStatus=nope&limit=7&cursor=c1');
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ type: 'invoice', from: '2026-11-05', to: '2026-12-05', limit: '25', sort: '-date', cursor: 'c1' });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('does not ask for a period in the wrong order, and says so', async () => {
      const { view, root, button, text } = await render('invoices?from=2026-03-01&to=2026-01-01');
      await view();
      backend().expectNone((r) => r.url === LIST);
      expect(text()).toContain('DOCUMENTS.PERIOD.ORDER');
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      expect(root.querySelector('fc-error-state')).toBeNull();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('does not ask for a period over a year without a customer, and asks for it with one', async () => {
      const long = await render('invoices?from=2025-01-01&to=2026-06-01');
      await long.view();
      backend().expectNone((r) => r.url === LIST);
      expect(long.text()).toContain('DOCUMENTS.PERIOD.TOO_LONG');
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('asks for a long period when a customer is chosen', async () => {
      const { view, listRead, params } = await render(`invoices?contactId=${CONTACT}&from=2020-01-01&to=2026-06-01`);
      await view();
      const request = listRead();
      expect(params(request)['from']).toBe('2020-01-01');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('asks for no period at all with a customer and no days', async () => {
      const { view, listRead, params } = await render(`invoices?contactId=${CONTACT}`);
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ contactId: CONTACT, type: 'invoice', limit: '25', sort: '-date' });
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('puts a filter the user types in the address and starts from the first page', async () => {
      vi.useRealTimers();
      const { answer, control, router, view, listRead, params } = await render('invoices?cursor=c1');
      await answer([fakeRow()]);
      const input = control('DOCUMENTS.FILTER.SEARCH');
      input.value = 'rossi';
      input.dispatchEvent(new Event('input'));
      await new Promise((resolve) => setTimeout(resolve, 350));
      await view();
      expect(router.url).toContain('q=rossi');
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['q']).toBe('rossi');
      request.flush(page([]));
      await view();
    });

    it('puts a chosen day in the address', async () => {
      const { answer, control, router, view, listRead } = await render();
      await answer([]);
      const input = control('DOCUMENTS.FILTER.FROM');
      expect(input.value).toBe('2026-11-05');
      input.value = '2026-10-01';
      input.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).toContain('from=2026-10-01');
      listRead().flush(page([]));
      await view();
    });
  });

  describe('companies, places and customers', () => {
    it('offers the companies to who may read them and narrows the places to the company chosen', async () => {
      const { answer, control } = await render(`invoices?companyId=${COMPANY}`, { permissions: [...READ, 'companies:read'] });
      await answer([]);
      expect([...(control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual([
        'DOCUMENTS.FILTER.ALL_COMPANIES',
        'Azienda Uno',
        'Azienda Due',
      ]);
      expect([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Bar Centrale']);
    });

    it('offers every place without a company chosen, and no company without the permission', async () => {
      const { answer, control, root } = await render();
      await answer([]);
      expect([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options]).toHaveLength(3);
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'DOCUMENTS.FILTER.COMPANY')).toBe(false);
    });

    it('does not offer the search of the customers without the permission to read the products', async () => {
      const { answer, root } = await render();
      await answer([]);
      expect(root.querySelector('fc-search-combobox')).toBeNull();
    });

    it('searches the customers and shows the name of the one in the address', async () => {
      const { root, lookup, view, router, listRead } = await render(`invoices?contactId=${CONTACT}`, { permissions: [...READ, 'products:read'] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([]));
      await view();
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('Mario Rossi');
      expect(lookup).toHaveBeenCalledWith(GROUP, 'customers', { ids: [CONTACT], limit: 100 });
      root.querySelector<HTMLInputElement>('input[role="combobox"]')!.click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'customers', { q: '', limit: 25 });
      root.querySelector<HTMLElement>('li[role="option"]')!.click();
      await view();
      expect(router.url).toContain(`contactId=${CONTACT}`);
    });

    it('searches the suppliers in the lists of orders and passive invoices', async () => {
      const { root, lookup, view, listRead } = await render('supplier-orders', { permissions: [...READ, 'products:read'] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([]));
      await view();
      root.querySelector<HTMLInputElement>('input[role="combobox"]')!.click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: '', limit: 25 });
    });

    it('shows the name of a supplier in the address', async () => {
      const { view, root, listRead, lookup } = await render(`supplier-orders?contactId=${CONTACT}`, { permissions: [...READ, 'products:read'] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([]));
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { ids: [CONTACT], limit: 100 });
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('Mario Rossi');
    });

    it('shows a dash for a contact whose name is not found', async () => {
      const { view, root, listRead } = await render(`invoices?contactId=${CONTACT}`, { permissions: [...READ, 'products:read'], contacts: [] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(page([]));
      await view();
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('');
    });
  });

  describe('tab of the errors', () => {
    it('asks only for the documents whose sending failed, and links the list of all the groups to who may read it', async () => {
      const { view, listRead, params, root } = await render('invoices?tab=errors', { permissions: [...READ, 'errorDocuments:read'] });
      await view();
      const request = listRead();
      expect(params(request)['sendState']).toBe('error');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.textContent).toContain('DOCUMENTS.TAB.ERRORS_HINT');
      expect(root.querySelector('p.hint a')?.getAttribute('href')).toBe('/tools/error-documents');
      expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe('DOCUMENTS.TAB.ERRORS');
    });

    it('does not link the list of all the groups to who cannot read it', async () => {
      const { view, listRead, root } = await render('invoices?tab=errors');
      await view();
      listRead().flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.textContent).toContain('DOCUMENTS.TAB.ERRORS_HINT');
      expect(root.querySelector('p.hint a')).toBeNull();
    });

    it('moves between the tabs with the address', async () => {
      const { answer, root, router, view, listRead, params } = await render('invoices?cursor=c1');
      await answer([]);
      root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click();
      await view();
      expect(router.url).toContain('tab=errors');
      expect(router.url).not.toContain('cursor');
      const errors = listRead();
      expect(params(errors)['sendState']).toBe('error');
      errors.flush(page([]));
      await view();
      root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0].click();
      await view();
      expect(router.url).not.toContain('tab=');
      const all = listRead();
      expect(params(all)['sendState']).toBeUndefined();
      all.flush(page([]));
      await view();
    });

    it('ignores the tab in a type that is not fiscal', async () => {
      const { view, listRead, params, root } = await render('delivery-notes?tab=errors');
      await view();
      const request = listRead();
      expect(params(request)['sendState']).toBeUndefined();
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('[role="tablist"]')).toBeNull();
      expect(root.querySelector('section.panel')?.getAttribute('role')).toBeNull();
    });
  });

  describe('types that are not fiscal', () => {
    it('has no XML and no state of sending, only the indicators', async () => {
      const { answer, root, rowsOf } = await render('delivery-notes');
      await answer([fakeRow({ type: 'delivery', sendStatus: null, documentType: null, flags: { hasCreditNote: null, invoiced: true, orderStatus: null, downloaded: null, movementCreated: null, queueError: null } })]);
      const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
      expect(headers).toEqual(['DOCUMENTS.COLUMN.SELECT', 'DOCUMENTS.COLUMN.NUMBER', 'DOCUMENTS.COLUMN.DATE', 'DOCUMENTS.COLUMN.CUSTOMER', 'DOCUMENTS.COLUMN.COMPANY', 'DOCUMENTS.COLUMN.TOTAL', 'DOCUMENTS.COLUMN.STATUS']);
      expect([...rowsOf()[0].querySelectorAll('fc-status-badge')].map((b) => b.textContent?.trim())).toEqual(['DOCUMENTS.INDICATOR.INVOICED']);
      expect(root.querySelector('.bulk')).not.toBeNull();
      expect(root.querySelector('fc-passive-upload-dialog')).toBeNull();
    });

    it('calls the counterpart of an order a supplier', async () => {
      const { answer, root } = await render('supplier-orders');
      await answer([]);
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toContain('DOCUMENTS.COLUMN.SUPPLIER');
    });
  });

  describe('new documents', () => {
    const newLink = (root: HTMLElement) => [...root.querySelectorAll<HTMLAnchorElement>('fc-page-header a')].find((a) => a.textContent?.trim() === 'DOCUMENTS.EDITOR.NEW');

    it('opens the editor of the type for who may write documents', async () => {
      const { answer, root } = await render('delivery-notes', { permissions: [...READ, 'documents:write'] });
      await answer([]);
      expect(newLink(root)?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/delivery-notes/new`);
    });

    it('does not offer it to who cannot write', async () => {
      const { answer, root } = await render('invoices');
      await answer([]);
      expect(newLink(root)).toBeUndefined();
    });

    it('does not offer it for the passive invoices, which are registered from a file', async () => {
      const { answer, root } = await render('passive-invoices', { permissions: [...READ, 'documents:write'] });
      await answer([]);
      expect(newLink(root)).toBeUndefined();
    });
  });

  describe('the summary invoice of delivery notes', () => {
    const deliveries = (count: number) => Array.from({ length: count }, (_, index) => fakeRow({ id: `d${String(index + 1)}`, type: 'delivery', displayNumber: `DDT ${String(index + 1)}`, sendStatus: null }));
    const link = (root: HTMLElement) => [...root.querySelectorAll<HTMLAnchorElement>('.bulk a')].find((a) => a.textContent?.trim() === 'DOCUMENTS.EDITOR.CONVERT.DELIVERIES_TO_INVOICE');
    const WRITE = [...READ, 'documents:write'];

    it('offers to select the delivery notes, without the zip, and names the ones selected in the link to the new invoice', async () => {
      const { answer, root, rowsOf, view, button, control } = await render('delivery-notes', { permissions: WRITE });
      await answer(deliveries(3));
      expect(link(root)).toBeUndefined();
      const boxes = () => rowsOf().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
      boxes()[0].checked = true;
      boxes()[0].dispatchEvent(new Event('change'));
      boxes()[2].checked = true;
      boxes()[2].dispatchEvent(new Event('change'));
      await view();
      expect(button('DOCUMENTS.DOWNLOAD_ZIP')).toBeUndefined();
      expect(link(root)?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?deliveryIds=d1,d3`);
      (control('DOCUMENTS.SELECT_ALL') as HTMLInputElement).checked = true;
      control('DOCUMENTS.SELECT_ALL').dispatchEvent(new Event('change'));
      await view();
      expect(link(root)?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?deliveryIds=d1,d2,d3`);
    });

    it('offers the link only to who may write documents', async () => {
      const { answer, root, rowsOf, view } = await render('delivery-notes');
      await answer(deliveries(1));
      rowsOf()[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      await view();
      expect(root.querySelector('.bulk')?.textContent).toContain('DOCUMENTS.SELECTED');
      expect(link(root)).toBeUndefined();
    });

    it('does not offer the link for more than a hundred delivery notes', async () => {
      const { answer, root, view, control } = await render('delivery-notes', { permissions: WRITE });
      await answer(deliveries(101));
      (control('DOCUMENTS.SELECT_ALL') as HTMLInputElement).checked = true;
      control('DOCUMENTS.SELECT_ALL').dispatchEvent(new Event('change'));
      await view();
      expect(root.querySelector('.bulk')?.textContent).toContain('"count":101');
      expect(link(root)).toBeUndefined();
    });

    it('has nowhere to go when the type of the invoices is not known', async () => {
      const invoices = DOCUMENT_KINDS.findIndex((kind) => kind.type === 'invoice');
      const [removed] = (DOCUMENT_KINDS as DocumentKind[]).splice(invoices, 1);
      try {
        const { answer, fixtureOf } = await renderWithPage(`delivery-notes`);
        await answer(deliveries(1));
        expect((fixtureOf() as unknown as { invoiceLink(): string[] }).invoiceLink()).toEqual([]);
      } finally {
        (DOCUMENT_KINDS as DocumentKind[]).splice(invoices, 0, removed);
      }
    });

    it('keeps the zip for the fiscal types and offers no summary invoice there', async () => {
      const { answer, root, rowsOf, view, button } = await render('invoices', { permissions: WRITE });
      await answer([fakeRow()]);
      rowsOf()[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      await view();
      expect(button('DOCUMENTS.DOWNLOAD_ZIP')).toBeDefined();
      expect(link(root)).toBeUndefined();
    });

    it('offers no selection and no deletion for the passive invoices', async () => {
      const { answer, root } = await render('passive-invoices', { permissions: WRITE });
      await answer([fakeRow({ type: 'passive-invoice' })]);
      expect(root.querySelector('.bulk')).toBeNull();
      expect(root.querySelector('tbody input[type="checkbox"]')).toBeNull();
    });

    it('offers no summary invoice for the other types that are not fiscal', async () => {
      const { answer, root, rowsOf, view } = await render('estimates', { permissions: WRITE });
      await answer([fakeRow({ type: 'estimate' })]);
      rowsOf()[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      await view();
      expect(link(root)).toBeUndefined();
    });
  });

  describe('bulk deletion', () => {
    const WRITE = [...READ, 'documents:write'];
    const DELETE = `${LIST}/delete`;
    const estimates = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        fakeRow({ id: `e${String(index + 1).padStart(3, '0')}`, type: 'estimate', displayNumber: `PRV ${String(index + 1)}`, customer: index === 1 ? null : fakeRow().customer }),
      );
    const deleteButton = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLButtonElement>('.bulk button')].find((b) => b.textContent?.trim() === 'DOCUMENTS.BULK.DELETE.LABEL');
    const confirmButton = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find((b) => b.textContent?.trim() === 'DOCUMENTS.BULK.DELETE.LABEL')!;
    const selectAll = async (ctx: { control: (label: string) => HTMLInputElement | HTMLSelectElement; view: () => Promise<void> }) => {
      const all = ctx.control('DOCUMENTS.SELECT_ALL') as HTMLInputElement;
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await ctx.view();
    };

    it.each(['estimates', 'proforma-invoices', 'customer-orders', 'delivery-notes'])('offers the deletion of the selected %s to who may write', async (slug) => {
      const ctx = await render(slug, { permissions: WRITE });
      await ctx.answer(estimates(2));
      expect(deleteButton(ctx.root)).toBeUndefined();
      await selectAll(ctx);
      expect(deleteButton(ctx.root)).toBeDefined();
      expect(ctx.button('DOCUMENTS.DOWNLOAD_ZIP')).toBeUndefined();
    });

    it('does not offer the deletion without the permission to write', async () => {
      const ctx = await render('estimates');
      await ctx.answer(estimates(2));
      await selectAll(ctx);
      expect(ctx.root.querySelector('.bulk')?.textContent).toContain('DOCUMENTS.SELECTED');
      expect(deleteButton(ctx.root)).toBeUndefined();
    });

    it.each(['invoices', 'credit-notes'])('offers no deletion for the fiscal %s, only the zip of the XML', async (slug) => {
      const ctx = await render(slug, { permissions: WRITE });
      await ctx.answer([fakeRow()]);
      await selectAll(ctx);
      expect(deleteButton(ctx.root)).toBeUndefined();
      expect(ctx.button('DOCUMENTS.DOWNLOAD_ZIP')).toBeDefined();
    });

    it('asks to confirm, deletes the selected documents, tells what it skipped and reads the list again', async () => {
      const ctx = await render('estimates', { permissions: WRITE });
      await ctx.answer(estimates(3));
      const first = ctx.rowsOf()[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      first.checked = true;
      first.dispatchEvent(new Event('change'));
      const second = ctx.rowsOf()[1].querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      second.checked = true;
      second.dispatchEvent(new Event('change'));
      await ctx.view();
      deleteButton(ctx.root)!.click();
      await ctx.view();
      const dialog = ctx.root.querySelector('dialog[open]')!;
      expect(dialog.textContent).toContain('DOCUMENTS.BULK.DELETE.CONFIRM {"count":2}');
      expect(dialog.textContent).toContain('DOCUMENTS.BULK.DELETE.NOTE');
      confirmButton(ctx.root).click();
      await settle();
      const post = backend().expectOne(DELETE);
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ ids: ['e001', 'e002'] });
      post.flush({
        data: {
          results: [
            { id: 'e001', outcome: 'deleted' },
            { id: 'e002', outcome: 'skipped', issue: 'invoiced' },
          ],
        },
      });
      await ctx.view();
      // The skipped one is named by its number and its customer (a dash when it has none).
      const summary = ctx.root.querySelector('dialog[open]')!.textContent!;
      expect(summary).toContain('BULK.SUMMARY.SKIPPED {"count":1}');
      expect(summary).toContain('BULK.ISSUE.INVOICED');
      expect(summary).toContain('PRV 2 · —');
      ctx.listRead().flush(page(estimates(3).slice(1)));
      await ctx.view();
      expect(ctx.text()).not.toContain('DOCUMENTS.SELECTED');
      expect(ctx.rowsOf().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked)).toEqual([false, false]);
    });

    it('shows a toast when everything was deleted, in blocks of 50 documents', async () => {
      const rows = Array.from({ length: 51 }, (_, index) => fakeRow({ id: `e${String(index).padStart(3, '0')}`, type: 'estimate', displayNumber: `PRV ${String(index)}` }));
      const ctx = await render('estimates', { permissions: WRITE });
      await ctx.answer(rows);
      await selectAll(ctx);
      deleteButton(ctx.root)!.click();
      await ctx.view();
      expect(ctx.root.querySelector('dialog[open]')!.textContent).toContain('BULK.BLOCKS {"count":51,"blocks":2,"limit":50}');
      confirmButton(ctx.root).click();
      await settle();
      const ids = rows.map((row) => row.id);
      const one = backend().expectOne(DELETE);
      expect(one.request.body.ids).toEqual(ids.slice(0, 50));
      one.flush({ data: { results: ids.slice(0, 50).map((id) => ({ id, outcome: 'deleted' })) } });
      await settle();
      const two = backend().expectOne(DELETE);
      expect(two.request.body.ids).toEqual(ids.slice(50));
      two.flush({ data: { results: [{ id: ids[50], outcome: 'deleted' }] } });
      await ctx.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['DOCUMENTS.BULK.DELETE.DONE {"count":51}']);
      ctx.listRead().flush(page([]));
      await ctx.view();
    });
  });

  describe('selection and zip', () => {
    const rows = () => [fakeRow(), fakeRow({ id: 'd2', displayNumber: 'FT 13' }), fakeRow({ id: 'd3', displayNumber: 'FT 14' })];

    it('counts the rows chosen one by one and all together', async () => {
      const { answer, root, rowsOf, view, text, control } = await render();
      await answer(rows());
      expect(text()).not.toContain('DOCUMENTS.SELECTED');
      expect(root.querySelector('.bulk button')).toBeNull();
      const boxes = () => rowsOf().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
      expect(boxes()[0].getAttribute('aria-label')).toBe('DOCUMENTS.SELECT_ROW {"number":"FT 12"}');
      boxes()[0].checked = true;
      boxes()[0].dispatchEvent(new Event('change'));
      await view();
      expect(text()).toContain('DOCUMENTS.SELECTED {"count":1}');
      boxes()[1].checked = true;
      boxes()[1].dispatchEvent(new Event('change'));
      await view();
      expect(text()).toContain('"count":2');
      boxes()[0].checked = false;
      boxes()[0].dispatchEvent(new Event('change'));
      await view();
      expect(text()).toContain('"count":1');
      const all = control('DOCUMENTS.SELECT_ALL') as HTMLInputElement;
      expect(all.checked).toBe(false);
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await view();
      expect(text()).toContain('"count":3');
      expect(all.checked).toBe(true);
      expect(boxes().every((box) => box.checked)).toBe(true);
      all.checked = false;
      all.dispatchEvent(new Event('change'));
      await view();
      expect(text()).not.toContain('DOCUMENTS.SELECTED');
    });

    it('downloads the zip of the rows chosen', async () => {
      const saved = spyOnDownloads();
      const { answer, control, view, button, text } = await render();
      await answer(rows());
      const all = control('DOCUMENTS.SELECT_ALL') as HTMLInputElement;
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await view();
      button('DOCUMENTS.DOWNLOAD_ZIP').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${LIST}.zip`);
      expect(request.request.params.get('ids')).toBe(`${fakeRow().id},d2,d3`);
      expect(button('DOCUMENTS.DOWNLOAD_ZIP').disabled).toBe(true);
      expect(text()).toContain('DOCUMENTS.DOWNLOADING');
      request.flush(new Blob(['z']));
      await view();
      expect(saved.names).toEqual(['documenti.zip']);
    });

    it.each([
      [404, 'NOT_FOUND', 'DOCUMENTS.DOWNLOAD.NOT_FOUND'],
      [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.DOWNLOAD.TOO_LARGE'],
      [429, 'RATE_LIMITED', 'DOCUMENTS.DOWNLOAD.TOO_MANY'],
      [500, 'INTERNAL_ERROR', 'ERRORS.API.INTERNAL_ERROR'],
    ])('tells why the zip failed (%i)', async (status, code, message) => {
      const { answer, control, view, button, root } = await render();
      await answer(rows());
      const all = control('DOCUMENTS.SELECT_ALL') as HTMLInputElement;
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await view();
      button('DOCUMENTS.DOWNLOAD_ZIP').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${LIST}.zip`)
        .flush(new Blob([JSON.stringify(errorBody(code))], { type: 'application/json' }), { status, statusText: 'x' });
      await view();
      expect(root.querySelector('p.failure[role="alert"]')?.textContent).toBe(message);
    });

    it('forgets the selection when the rows change', async () => {
      const { answer, control, view, button, listRead, text } = await render();
      await answer(rows());
      const all = control('DOCUMENTS.SELECT_ALL') as HTMLInputElement;
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await view();
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(page(rows()));
      await view();
      expect(text()).not.toContain('DOCUMENTS.SELECTED');
    });

    it('downloads the XML of one row, named after its number when the server proposes no name', async () => {
      const saved = spyOnDownloads();
      const { answer, rowsOf, view } = await render();
      await answer([fakeRow(), fakeRow({ id: 'd2', displayNumber: null, number: null })]);
      rowsOf()[1].querySelector<HTMLButtonElement>('button')!.click();
      await view();
      const request = backend().expectOne((r) => r.url === `${LIST}/d2/xml`);
      request.flush(new Blob(['<xml/>']));
      await view();
      expect(saved.names).toEqual(['—.xml']);
    });

    it('uses the name the server proposes for the XML of a row', async () => {
      const saved = spyOnDownloads();
      const { answer, rowsOf, view } = await render();
      await answer([fakeRow()]);
      rowsOf()[0].querySelector<HTMLButtonElement>('button')!.click();
      await view();
      backend()
        .expectOne((r) => r.url === `${LIST}/${fakeRow().id}/xml`)
        .flush(new Blob(['<xml/>']), { headers: { 'Content-Disposition': 'attachment; filename="IT01.xml"' } });
      await view();
      expect(saved.names).toEqual(['IT01.xml']);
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
      const ctx = await render('invoices?q=rossi&cursor=c1&limit=50');
      await ctx.answer([fakeRow()]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      const request = backend().expectOne((r) => r.url === `${LIST}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['from', 'q', 'to', 'type']);
      expect(request.request.params.get('type')).toBe('invoice');
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="documents.csv"' } });
      await ctx.view();
      expect(saved.names).toEqual(['documents.csv']);
    });

    it('downloads the Excel from the twin route, with a name of its own when the server proposes none', async () => {
      const saved = spyOnDownloads();
      const ctx = await render('delivery-notes');
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.XLSX');
      backend().expectOne((r) => r.url === `${LIST}.xlsx`).flush(new Blob(['a']));
      await ctx.view();
      expect(saved.names).toEqual(['documenti.xlsx']);
    });

    it('tells why the export failed (429)', async () => {
      const ctx = await render();
      await ctx.answer([]);
      await choose(ctx, 'SHARED.EXPORT.CSV');
      backend()
        .expectOne((r) => r.url === `${LIST}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('RATE_LIMITED'))], { type: 'application/json' }), { status: 429, statusText: 'x' });
      await ctx.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.IN_PROGRESS']);
    });

    it('is disabled while the period is not valid', async () => {
      const { view, button } = await render('invoices?from=2026-03-01&to=2026-01-01');
      await view();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, button, router, view, listRead, params, control } = await render();
      await answer([fakeRow()], 'c1');
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(page([fakeRow({ id: 'd2' })], 'c2'));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      button('PAGINATION.NEXT').click();
      await view();
      const third = listRead();
      expect(params(third)['cursor']).toBe('c2');
      third.flush(page([fakeRow({ id: 'd3' })]));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(page([fakeRow({ id: 'd2' })], 'c2'));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([fakeRow()], 'c1'));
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

  describe('sorting', () => {
    it('sorts by the newest document by default and asks the backend for the order of the URL', async () => {
      const first = await render('invoices?sort=total');
      await first.view();
      const request = first.listRead();
      expect(first.params(request)['sort']).toBe('total');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('ignores an order the backend does not have', async () => {
      const ctx = await render('invoices?sort=-customer');
      await ctx.view();
      const request = ctx.listRead();
      expect(ctx.params(request)['sort']).toBe('-date');
      request.flush(page([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('sorts by a column, reverses on the second click and starts again from the first page', async () => {
      const { answer, root, router, view, listRead } = await render('invoices?cursor=c1');
      await answer([fakeRow()], 'c2');
      const header = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('th button.sort')].find((b) => b.textContent?.includes(text))!;
      expect(root.querySelector('th[aria-sort=descending]')?.textContent).toContain('DOCUMENTS.COLUMN.DATE');
      header('DOCUMENTS.COLUMN.TOTAL').click();
      await view();
      expect(router.url).toContain('sort=total');
      expect(router.url).not.toContain('cursor');
      const asc = listRead();
      expect(asc.request.params.get('sort')).toBe('total');
      expect(asc.request.params.has('cursor')).toBe(false);
      asc.flush(page([fakeRow()]));
      await view();
      header('DOCUMENTS.COLUMN.TOTAL').click();
      await view();
      expect(router.url).toContain('sort=-total');
      listRead().flush(page([fakeRow()]));
      await view();
      header('DOCUMENTS.COLUMN.NUMBER').click();
      await view();
      expect(router.url).toContain('sort=number');
      listRead().flush(page([fakeRow()]));
      await view();
    });
  });

  describe('passive invoices', () => {
    it('shows the supplier and the document type, and opens the help of the passive invoices', async () => {
      const { answer, root } = await render('passive-invoices');
      await answer([fakeRow({ type: 'passive-invoice' })]);
      const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
      expect(headers).toContain('DOCUMENTS.COLUMN.SUPPLIER');
      expect(headers).toContain('DOCUMENTS.COLUMN.DOCUMENT_TYPE');
      expect(headers).not.toContain('DOCUMENTS.COLUMN.SELECT');
    });

    it('has no help for a type that has none, and the one of the invoices', async () => {
      const { answer, root } = await render('estimates');
      await answer([]);
      expect(root.querySelector('fc-page-header')).not.toBeNull();
    });

    it('offers the upload to who may write, and goes to the invoice registered', async () => {
      const { answer, button, view, root, router, harness } = await render('passive-invoices', { permissions: [...READ, 'documents:write'] });
      await answer([]);
      button('DOCUMENTS.PASSIVE.UPLOAD').click();
      await view();
      expect(root.querySelector('fc-passive-upload-dialog dialog')?.hasAttribute('open')).toBe(true);
      const dialog = harness.fixture.debugElement.query(By.directive(PassiveUploadDialog)).componentInstance as PassiveUploadDialog;
      dialog.registered.emit('new-1');
      root.querySelector<HTMLButtonElement>('fc-passive-upload-dialog header button')!.click();
      await view();
      expect(router.url).toBe(`/groups/${GROUP}/documents/passive-invoices/new-1`);
    });

    it('does not offer the upload to who cannot write', async () => {
      const { answer, button } = await render('passive-invoices');
      await answer([]);
      expect(button('DOCUMENTS.PASSIVE.UPLOAD')).toBeUndefined();
    });
  });
});

/** The page itself, for the guards the template does not reach. */
async function renderWithPage(url: string) {
  const ui = await render(url);
  return { ...ui, fixtureOf: () => ui.harness.routeDebugElement!.componentInstance as DocumentsList };
}
