import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { spyOnDownloads } from '../../../testing/documents';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { DeferredInvoicesPage } from './deferred-invoices-page';
import { CandidateGroup, CandidateOrphans, CandidatesResult, DeferredSource } from './deferred-invoices.types';
import { signal } from '@angular/core';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const CONTACT = '665f1c2e9b1d4a0012ab3a01';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/deferred-invoices/candidates`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['documents:read'];
const WRITE = [...READ, 'documents:write', 'sales:write'];
const plain = (text: string) => text.replace(/ /g, ' ');

const routes: Route[] = [{ path: 'groups/:groupId/tools/deferred-invoices', component: DeferredInvoicesPage }];

function group(n: number, over: Partial<CandidateGroup> = {}): CandidateGroup {
  return {
    company: { id: COMPANY, name: 'Azienda Uno' },
    customer: { id: `665f1c2e9b1d4a0012ab5${String(n).padStart(3, '0')}`, name: `Cliente ${String(n)}`, type: 'company' },
    count: 3,
    total: 36.6,
    unpaid: 58.8,
    placeIds: [BAR],
    firstDate: '2026-11-01T00:00:00.000Z',
    lastDate: '2026-11-27T10:00:00.000Z',
    ids: [`s${String(n)}a`, `s${String(n)}b`, `s${String(n)}c`],
    truncated: false,
    ...over,
  };
}

const orphan = (over: Partial<CandidateOrphans> = {}): CandidateOrphans => ({
  company: { id: COMPANY, name: 'Azienda Uno' },
  count: 2,
  total: 12,
  unpaid: 10,
  ids: ['o1', 'o2'],
  truncated: false,
  assignable: true,
  ...over,
});

const result = (groups: CandidateGroup[], over: Partial<CandidatesResult> = {}): { data: CandidatesResult } => ({
  data: { source: 'receipts', from: '2026-11-05T00:00:00.000Z', to: '2026-12-05T00:00:00.000Z', groups, withoutCustomer: [], page: { limit: 20, next: null }, ...over },
});

interface Options {
  permissions?: string[];
  noApi?: boolean;
  contacts?: { id: string; name: string }[];
  placesPending?: boolean;
}

async function render(url = '', options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  mockReferencePages(((_group, kind) =>
    options.placesPending === true ? new Promise(() => undefined) : Promise.resolve({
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
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: options.contacts ?? [{ id: CONTACT, name: 'Mario Rossi' }], page: { limit: 25, next: null } });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/tools/deferred-invoices${url}`);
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
  const answer = async (body: { data: CandidatesResult }) => {
    await view();
    backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
    listRead().flush(body);
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr:not(.sources)')];
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const text = () => plain(root.textContent ?? '');
  /** Answers the requests still open (the ones a newer request replaced are gone). */
  const flushOpen = (body: { data: CandidatesResult }) => backend().match((r) => r.url === LIST).filter((r) => !r.cancelled).forEach((r) => r.flush(body));
  const check = async (box: HTMLInputElement, on = true) => {
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')];
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, control, text, lookup, check, boxes, flushOpen };
}

describe('DeferredInvoicesPage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows the loading state while the candidates are read', async () => {
      const { view, root, listRead } = await render();
      await view();
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(root.querySelector('table')).toBeNull();
      listRead().flush(result([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('shows the empty state', async () => {
      const { answer, text } = await render();
      await answer(result([]));
      expect(text()).toContain('DEFERRED_INVOICES.EMPTY');
      expect(text()).toContain('DEFERRED_INVOICES.EMPTY_MESSAGE');
    });

    it('shows the error with the request identifier and reads again on retry', async () => {
      const { view, root, listRead, button, rowsOf } = await render();
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('DEFERRED_INVOICES.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(result([group(1)]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf()).toHaveLength(1);
    });

    it('says the read is too slow when the server is', async () => {
      const { view, root, listRead } = await render();
      await view();
      listRead().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('DEFERRED_INVOICES.TOO_SLOW');
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, listRead, view } = await render();
      await answer(result([group(1)]));
      button('DOCUMENTS.REFRESH').click();
      await view();
      listRead().flush(result([]));
      await view();
    });

    it.each([
      ['?from=2026-03-01&to=2026-01-01', 'DEFERRED_INVOICES.PERIOD.ORDER'],
      ['?from=2025-01-01&to=2026-06-01', 'DEFERRED_INVOICES.PERIOD.TOO_LONG'],
    ])('does not ask while the period is wrong (%s), and says so', async (url, message) => {
      const { view, root, text } = await render(url);
      await view();
      backend().expectNone((r) => r.url === LIST);
      expect(text()).toContain(message);
      expect(text()).toContain('DEFERRED_INVOICES.PERIOD.INVALID');
      expect(root.querySelector('fc-error-state')).toBeNull();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('the request', () => {
    it('asks for the receipts of the last 30 days, the last day made exclusive, 20 groups at a time', async () => {
      const { view, listRead, params } = await render();
      await view();
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({ source: 'receipts', from: '2026-11-05', to: '2026-12-05', limit: '20' });
      request.flush(result([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('sends the valid filters and the cursor, and drops the invalid and the unknown ones', async () => {
      const { view, listRead, params } = await render(
        `?source=charges&from=2026-11-01&to=2026-11-30&companyId=${COMPANY}&placeId=${BAR}&contactId=${CONTACT}&limit=50&cursor=c1&extra=1&stray=x`,
      );
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ source: 'charges', from: '2026-11-01', to: '2026-12-01', companyId: COMPANY, placeId: BAR, contactId: CONTACT, limit: '50', cursor: 'c1' });
      request.flush(result([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('falls back to the receipts, to 20 groups and drops an invalid value', async () => {
      const { view, listRead, params } = await render('?source=other&companyId=x&limit=7');
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ source: 'receipts', from: '2026-11-05', to: '2026-12-05', limit: '20' });
      request.flush(result([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('puts a filter the user changes in the address and starts from the first page', async () => {
      const { answer, router, view, listRead, params, control, flushOpen } = await render('?cursor=c1', { permissions: [...READ, 'companies:read'] });
      await answer(result([]));
      const company = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      company.value = COMPANY_2;
      company.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain(`companyId=${COMPANY_2}`);
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['companyId']).toBe(COMPANY_2);
      request.flush(result([]));
      await view();
      expect([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((o) => o.textContent?.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Pub Nord']);
      flushOpen(result([]));
    });

    it('removes a filter with the empty choice and changes the days', async () => {
      const { answer, router, view, control, flushOpen } = await render(`?placeId=${BAR}`);
      await answer(result([]));
      const place = control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
      place.value = '';
      place.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).not.toContain('placeId');
      flushOpen(result([]));
      await view();
      const from = control('DOCUMENTS.FILTER.FROM');
      expect(from.value).toBe('2026-11-05');
      from.value = '2026-11-10';
      from.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).toContain('from=2026-11-10');
      flushOpen(result([]));
      await view();
      const to = control('DOCUMENTS.FILTER.TO');
      to.value = '2026-11-20';
      to.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).toContain('to=2026-11-20');
      flushOpen(result([]));
    });

    it('does not submit the filter form to the server', async () => {
      const { answer, root } = await render();
      await answer(result([]));
      const event = new Event('submit', { cancelable: true });
      root.querySelector('form')!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('does not offer the companies or the customers without the permissions', async () => {
      const { answer, root } = await render();
      await answer(result([]));
      expect(root.querySelector('fc-search-combobox')).toBeNull();
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'DOCUMENTS.FILTER.COMPANY')).toBe(false);
    });

    it('searches the customers and shows the name of the one in the address', async () => {
      const { root, lookup, view, router, listRead, flushOpen } = await render(`?contactId=${CONTACT}`, { permissions: [...READ, 'products:read', 'companies:read'] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(result([]));
      await view();
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('Mario Rossi');
      expect(lookup).toHaveBeenCalledWith(GROUP, 'customers', { ids: [CONTACT], limit: 100 });
      root.querySelector<HTMLInputElement>('input[role="combobox"]')!.click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'customers', { q: '', limit: 25 });
      root.querySelector<HTMLElement>('li[role="option"]')!.click();
      await view();
      expect(router.url).toContain(`contactId=${CONTACT}`);
      flushOpen(result([]));
      root.querySelector<HTMLButtonElement>('button[aria-label="DOCUMENTS.FILTER.CLEAR_CONTACT"]')!.click();
      await view();
      expect(router.url).not.toContain('contactId');
      flushOpen(result([]));
    });

    it('does not name a customer the lookup does not know', async () => {
      const { root, view, listRead } = await render(`?contactId=${CONTACT}`, { permissions: [...READ, 'products:read'], contacts: [] });
      await view();
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      listRead().flush(result([]));
      await view();
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('');
    });
  });

  describe('before the first answer', () => {
    it('has no groups, no sources without a customer, no next page and no store names', async () => {
      const { view, harness, listRead } = await render('', { placesPending: true });
      await view();
      const page = harness.routeDebugElement!.componentInstance as unknown as { groups(): unknown[]; orphans(): unknown[]; nextCursor(): unknown; placeNames(): unknown };
      expect([page.groups(), page.orphans(), page.nextCursor(), page.placeNames()]).toEqual([[], [], null, {}]);
      listRead().flush(result([]));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('the tabs', () => {
    it('shows the three tabs with the one of the address active', async () => {
      const { answer, root } = await render('?source=deliveries');
      await answer(result([]));
      const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
      expect(tabs.map((t) => t.textContent?.trim())).toEqual(['DEFERRED_INVOICES.TAB.RECEIPTS', 'DEFERRED_INVOICES.TAB.DELIVERIES', 'DEFERRED_INVOICES.TAB.CHARGES']);
      expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
      expect(root.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe('deferred-tab-deliveries');
      expect(root.textContent).toContain('DEFERRED_INVOICES.SOURCE_HINT.DELIVERIES');
    });

    it('changes the tab in the address, keeps the filters and starts from the first page', async () => {
      const { answer, root, router, view, listRead, params } = await render(`?companyId=${COMPANY}&cursor=c1`);
      await answer(result([]));
      root.querySelector<HTMLElement>('#deferred-tab-charges')!.click();
      await view();
      expect(router.url).toContain('source=charges');
      expect(router.url).toContain(`companyId=${COMPANY}`);
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['source']).toBe('charges');
      request.flush(result([]));
    });
  });

  describe('the groups', () => {
    it('shows company, customer, count, total, unpaid, stores and dates of each group', async () => {
      const { answer, rowsOf, root } = await render();
      await answer(result([group(1), group(2, { customer: { id: 'k2', name: null, type: null }, company: { id: COMPANY_2, name: null }, placeIds: [BAR, 'unknownplace1234'], unpaid: null })]));
      const rows = rowsOf();
      expect(rows).toHaveLength(2);
      const cells = [...rows[0].children].map((c) => plain(c.textContent ?? '').replace(/\s+/g, ' ').trim());
      expect(cells.slice(0, 2)).toEqual(['Azienda Uno', 'Cliente 1']);
      expect(cells.slice(2, 5)).toEqual(['3', '36,60 €', '58,80 €']);
      expect(cells[5]).toBe('Bar Centrale');
      expect(cells[6]).toMatch(/^DEFERRED_INVOICES\.DATES \{"from":"[^"]+","to":"[^"]+"\}$/);
      const second = [...rows[1].children].map((c) => plain(c.textContent ?? '').trim());
      expect(second[0]).toBe('—');
      expect(second[1]).toBe('DEFERRED_INVOICES.NO_NAME');
      expect(second[4]).toBe('—');
      expect(second[5]).toBe('Bar Centrale, …nplace1234'.replace('…nplace1234', '…ce1234'));
      expect([...root.querySelectorAll('thead th')].map((h) => h.textContent?.trim())).toContain('DEFERRED_INVOICES.COLUMN.UNPAID');
    });

    it('shows a dash for the stores when the group has none', async () => {
      const { answer, rowsOf } = await render();
      await answer(result([group(1, { placeIds: [] })]));
      expect(plain(rowsOf()[0].children[5].textContent ?? '').trim()).toBe('—');
    });

    it('has no unpaid column for the delivery notes', async () => {
      const { answer, root, rowsOf } = await render('?source=deliveries');
      await answer(result([group(1, { unpaid: null })]));
      expect([...root.querySelectorAll('thead th')].map((h) => h.textContent?.trim())).not.toContain('DEFERRED_INVOICES.COLUMN.UNPAID');
      expect(rowsOf()[0].children).toHaveLength(7);
    });

    it('warns about a group of more than 100 sources, in the badge and in the list', async () => {
      const { answer, root, view, button } = await render();
      await answer(result([group(1, { count: 130, truncated: true })]));
      expect(root.querySelector('fc-status-badge')?.textContent).toContain('DEFERRED_INVOICES.TRUNCATED_BADGE');
      button('DEFERRED_INVOICES.SHOW_SOURCES').click();
      await view();
      expect(root.querySelector('.notice')?.textContent).toContain('DEFERRED_INVOICES.TRUNCATED {"max":100,"count":130}');
    });

    it('expands the sources with a link to each sale, and collapses them again', async () => {
      const { answer, root, view, button } = await render();
      await answer(result([group(1)]));
      const toggle = button('DEFERRED_INVOICES.SHOW_SOURCES');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.getAttribute('aria-label')).toBe('DEFERRED_INVOICES.SOURCES_LABEL {"company":"Azienda Uno","customer":"Cliente 1"}');
      toggle.click();
      await view();
      const links = [...root.querySelectorAll<HTMLAnchorElement>('.sources a')];
      expect(links.map((a) => a.getAttribute('href'))).toEqual([`/groups/${GROUP}/sales/s1a`, `/groups/${GROUP}/sales/s1b`, `/groups/${GROUP}/sales/s1c`]);
      expect(links[0].textContent).toBe('DEFERRED_INVOICES.OPEN_SALE {"id":"…s1a"}');
      expect(root.querySelector('.notice')).toBeNull();
      expect(button('DEFERRED_INVOICES.HIDE_SOURCES').getAttribute('aria-expanded')).toBe('true');
      button('DEFERRED_INVOICES.HIDE_SOURCES').click();
      await view();
      expect(root.querySelector('.sources')).toBeNull();
    });

    it('links the delivery notes to their pages', async () => {
      const { answer, root, view, button } = await render('?source=deliveries');
      await answer(result([group(1, { unpaid: null })]));
      button('DEFERRED_INVOICES.SHOW_SOURCES').click();
      await view();
      const link = root.querySelector<HTMLAnchorElement>('.sources a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/delivery-notes/s1a`);
      expect(link.textContent).toBe('DEFERRED_INVOICES.OPEN_DELIVERY {"id":"…s1a"}');
    });

    it('pages by cursor, goes back and changes the page size', async () => {
      const { answer, button, view, listRead, params, router, root } = await render();
      await answer(result([group(1)], { page: { limit: 20, next: 'c2' } }));
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c2');
      const next = listRead();
      expect(params(next)['cursor']).toBe('c2');
      next.flush(result([group(2)]));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(result([group(1)], { page: { limit: 20, next: 'c2' } }));
      await view();
      const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
      size.value = '50';
      size.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain('limit=50');
      const resized = listRead();
      expect(params(resized)['limit']).toBe('50');
      resized.flush(result([]));
    });
  });

  describe('the sources without a customer', () => {
    it('declares them apart and explains how to invoice the sales, with the list to open', async () => {
      const { answer, root } = await render('?source=charges', { permissions: [...READ, 'sales:read'] });
      await answer(result([], { withoutCustomer: [orphan(), orphan({ company: { id: COMPANY_2, name: null }, unpaid: null })] }));
      const panel = root.querySelector('.orphans')!;
      expect(panel.querySelector('h2')?.textContent).toBe('DEFERRED_INVOICES.ORPHANS.TITLE');
      expect(panel.textContent).toContain('DEFERRED_INVOICES.ORPHANS.SALES');
      expect(plain(panel.textContent ?? '')).toContain('DEFERRED_INVOICES.ORPHANS.LINE {"count":2,"total":"12,00 €"}');
      expect(plain(panel.textContent ?? '')).toContain('DEFERRED_INVOICES.ORPHANS.UNPAID {"unpaid":"10,00 €"}');
      const items = panel.querySelectorAll('li');
      expect(items[1].textContent).toContain('—');
      expect(items[1].textContent).not.toContain('ORPHANS.UNPAID');
      const link = items[0].querySelector<HTMLAnchorElement>('a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/charges?invoiceable=true&from=2026-11-05&to=2026-12-04`);
    });

    it('links the receipts list for the receipts', async () => {
      const { answer, root } = await render('', { permissions: [...READ, 'sales:read'] });
      await answer(result([group(1)], { withoutCustomer: [orphan()] }));
      expect(root.querySelector<HTMLAnchorElement>('.orphans a')?.getAttribute('href')).toContain(`/groups/${GROUP}/documents/receipts?invoiceable=true`);
    });

    it('does not offer the list without the permission to read the sales', async () => {
      const { answer, root } = await render();
      await answer(result([], { withoutCustomer: [orphan()] }));
      expect(root.querySelector('.orphans a')).toBeNull();
    });

    it('says a delivery note without a customer is an anomaly and cannot be invoiced', async () => {
      const { answer, root } = await render('?source=deliveries', { permissions: [...READ, 'sales:read'] });
      await answer(result([], { withoutCustomer: [orphan({ assignable: false, unpaid: null })] }));
      expect(root.querySelector('.orphans')?.textContent).toContain('DEFERRED_INVOICES.ORPHANS.DELIVERIES');
      expect(root.querySelector('.orphans a')).toBeNull();
    });

    it('has no panel when there are none', async () => {
      const { answer, root } = await render();
      await answer(result([group(1)]));
      expect(root.querySelector('.orphans')).toBeNull();
    });
  });

  describe('permissions', () => {
    it('lets who only reads see the groups, without selection or editor', async () => {
      const { answer, root, boxes } = await render();
      await answer(result([group(1)]));
      expect(boxes()).toHaveLength(0);
      expect(root.querySelector('.bulk')).toBeNull();
      expect(root.querySelector('tbody a[href*="new"]')).toBeNull();
    });

    it.each([['documents:write'], ['sales:write']])('needs the invoices and the sales both: %s alone is not enough', async (permission) => {
      const { answer, boxes } = await render('', { permissions: [...READ, permission] });
      await answer(result([group(1)]));
      expect(boxes()).toHaveLength(0);
    });

    it('opens one group in the editor with its sources', async () => {
      const { answer, root } = await render('', { permissions: WRITE });
      await answer(result([group(1)]));
      expect(root.querySelector<HTMLAnchorElement>('tbody a')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=s1a,s1b,s1c`);
    });

    it('opens the delivery notes in the editor with deliveryIds', async () => {
      const { answer, root } = await render('?source=deliveries', { permissions: WRITE });
      await answer(result([group(1, { unpaid: null })]));
      expect(root.querySelector<HTMLAnchorElement>('tbody a')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?deliveryIds=s1a,s1b,s1c`);
    });
  });

  describe('the export', () => {
    const exportAs = async (ctx: Awaited<ReturnType<typeof render>>, format: 'CSV' | 'XLSX') => {
      ctx.button('SHARED.EXPORT.LABEL').click();
      await ctx.view();
      ctx.button(`SHARED.EXPORT.${format}`).click();
      await ctx.view();
    };

    it('downloads the open tab with the filters of the list and without the page', async () => {
      const saved = spyOnDownloads();
      const ctx = await render('?source=deliveries&companyId=' + COMPANY + '&limit=10&cursor=c1');
      await ctx.answer(result([group(1)], { source: 'deliveries' }));
      await exportAs(ctx, 'CSV');
      const request = backend().expectOne((r) => r.url === `${LIST}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['companyId', 'from', 'source', 'to']);
      expect(request.request.params.get('source')).toBe('deliveries');
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="fatture-differite-deliveries_2026-11-05_2026-12-04.csv"' } });
      await ctx.view();
      expect(saved.names).toEqual(['fatture-differite-deliveries_2026-11-05_2026-12-04.csv']);
    });

    it('downloads the Excel from the twin route, with a name of its own when the server proposes none', async () => {
      const saved = spyOnDownloads();
      const ctx = await render();
      await ctx.answer(result([group(1)]));
      await exportAs(ctx, 'XLSX');
      backend().expectOne((r) => r.url === `${LIST}.xlsx`).flush(new Blob(['a']));
      await ctx.view();
      expect(saved.names).toEqual(['fatture-differite-receipts.xlsx']);
    });

    it('tells that there are too many rows', async () => {
      const ctx = await render();
      await ctx.answer(result([group(1)]));
      await exportAs(ctx, 'CSV');
      backend()
        .expectOne((r) => r.url === `${LIST}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      await ctx.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.TOO_MANY_ROWS']);
    });

    it('is disabled while the period is not valid', async () => {
      const ctx = await render('?from=2026-11-10&to=2026-11-01');
      await ctx.view();
      expect(ctx.button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('the creation', () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => group(i + 1));

    it('selects groups, counts them and enables the creation only with a selection', async () => {
      const { answer, boxes, check, root, button } = await render('', { permissions: WRITE });
      await answer(result(many(3)));
      expect(button('DEFERRED_INVOICES.CREATE {"count":0}').disabled).toBe(true);
      expect(root.querySelector('.bulk [role="status"]')?.textContent).toBe('DEFERRED_INVOICES.SELECTED {"count":0,"max":20}');
      await check(boxes()[0]);
      await check(boxes()[1]);
      expect(root.querySelector('.bulk [role="status"]')?.textContent).toBe('DEFERRED_INVOICES.SELECTED {"count":2,"max":20}');
      expect(button('DEFERRED_INVOICES.CREATE {"count":2}').disabled).toBe(false);
      expect(boxes()[0].getAttribute('aria-label')).toBe('DEFERRED_INVOICES.SELECT_ROW {"company":"Azienda Uno","customer":"Cliente 1"}');
      await check(boxes()[0], false);
      expect(root.querySelector('.bulk [role="status"]')?.textContent).toContain('"count":1');
    });

    it('selects at most 20 groups and blocks the others', async () => {
      const { answer, boxes, root, view } = await render('?limit=50', { permissions: WRITE });
      await answer(result(many(25)));
      const all = root.querySelector<HTMLInputElement>('.bulk input[type="checkbox"]')!;
      all.checked = true;
      all.dispatchEvent(new Event('change'));
      await view();
      expect(boxes().filter((box) => box.checked)).toHaveLength(20);
      expect(boxes().filter((box) => box.disabled)).toHaveLength(5);
      expect(all.checked).toBe(true);
      all.checked = false;
      all.dispatchEvent(new Event('change'));
      await view();
      expect(boxes().filter((box) => box.checked)).toHaveLength(0);
      expect(boxes().filter((box) => box.disabled)).toHaveLength(0);
    });

    it('asks the confirmation for the groups selected and creates one invoice for each', async () => {
      const { answer, boxes, check, root, button, view, listRead } = await render('', { permissions: WRITE });
      await answer(result(many(2)));
      await check(boxes()[1]);
      button('DEFERRED_INVOICES.CREATE {"count":1}').click();
      await view();
      expect(root.querySelector('fc-deferred-create-dialog')).not.toBeNull();
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.MESSAGE {"count":1}');
      button('DEFERRED_INVOICES.DIALOG.CONFIRM {"count":1}').click();
      await view();
      const post = backend().expectOne((r) => r.method === 'POST' && r.url === `${BASE}/deferred-invoices`);
      expect(post.request.body).toEqual({ source: 'receipts', groups: [{ companyId: COMPANY, contactId: many(2)[1].customer.id, ids: ['s2a', 's2b', 's2c'] }] });
      post.flush({
        data: {
          source: 'receipts',
          results: [{ index: 0, companyId: COMPANY, contactId: many(2)[1].customer.id, status: 'created', invoice: { id: 'inv1', number: 1, displayNumber: '1', documentType: 'TD24', date: '2026-12-04T10:00:00.000Z', total: 36.6 }, error: null }],
          summary: { requested: 1, created: 1, existing: 0, failed: 0 },
        },
      });
      await view();
      // The candidates are read again at once, and the selection is gone with the old list.
      listRead().flush(result([group(1)]));
      await view();
      expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.SUMMARY');
      expect(boxes().filter((box) => box.checked)).toHaveLength(0);
      button('DEFERRED_INVOICES.DIALOG.CLOSE').click();
      await view();
      expect(root.querySelector('fc-deferred-create-dialog')).toBeNull();
    });

    it('closes the confirmation without creating when the user goes back', async () => {
      const { answer, boxes, check, root, button, view } = await render('', { permissions: WRITE });
      await answer(result(many(1)));
      await check(boxes()[0]);
      button('DEFERRED_INVOICES.CREATE {"count":1}').click();
      await view();
      button('DOCUMENTS.ACTION.GO_BACK').click();
      await view();
      expect(root.querySelector('fc-deferred-create-dialog')).toBeNull();
      expect(boxes()[0].checked).toBe(true);
    });
  });
});
