import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { spyOnDownloads } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { fakeMovementDetail, fakeMovementLine, fakeSetup } from '../../../testing/warehouse';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { MovementsPrint } from './movements-print';
import { StockApi } from './stock-api';
import { PagePrinter } from './page-printer';
import { PrintFilters } from './print-filters';
import { WarehouseApi } from './warehouse-api';
import { MovementDetail } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SETUP = fakeSetup();
const PLACE = SETUP.places[0].id;
const SUPPLIER = '665f1c2e9b1d4a0012ab34f1';
const PRODUCT = '665f1c2e9b1d4a0012ab3701';
const BASE = `${API}/v1/groups/${GROUP}`;
const LINES = `${BASE}/warehouse/movements/lines`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const PERIOD = '?from=2026-12-01&to=2026-12-03';
const READ = ['warehouse:read'];

const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/movements-print', component: MovementsPrint },
  { path: 'groups/:groupId/warehouse/movements', children: [] },
  { path: 'groups/:groupId/warehouse/stock', children: [] },
];

const page = (data: MovementDetail[], next: string | null = null) => ({ data, page: { limit: 50, next } });
const instant = (day: string) => new Date(`${day}T00:00:00`).toISOString();

interface Options {
  permissions?: string[];
  noApi?: boolean;
}

async function render(url = '', options: Options = {}) {
  TestBed.configureTestingModule({
    providers: [...provideApiTesting(), ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []), provideRouter(routes, withComponentInputBinding())],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockResolvedValue(SETUP);
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: SUPPLIER, name: 'Fornitore Uno' }], page: { limit: 25, next: null } });
  const lookupNames = vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockImplementation((_group, kind) => Promise.resolve<Record<string, string>>(kind === 'suppliers' ? { [SUPPLIER]: 'Fornitore Uno' } : { [PRODUCT]: 'Birra chiara' }));
  const print = vi.spyOn(TestBed.inject(PagePrinter), 'print').mockImplementation(() => undefined);
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/movements-print${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === LINES);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const currencies = (code = 'EUR') => backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: code === '' ? [] : [{ code }] }));
  const answer = async (data: MovementDetail[], next: string | null = null) => {
    await view();
    listRead().flush(page(data, next));
    currencies();
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const instance = () => harness.routeDebugElement!.componentInstance as { loadMore(): Promise<void> };
  const filters = () => harness.routeDebugElement!.query(By.directive(PrintFilters)).componentInstance as PrintFilters;
  return { harness, root, router, view, answer, listRead, params, button, instance, filters, lookup, lookupNames, print, currencies };
}

describe('MovementsPrint', () => {
  afterEach(() => {
    backend().match(() => true);
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('the period', () => {
    it('asks nothing and says to choose the period while a day is missing', async () => {
      const { view, root, button } = await render('?from=2026-12-01');
      await view();
      backend().expectNone((r) => r.url === LINES);
      expect(root.textContent).toContain('WAREHOUSE.PRINT.CHOOSE_PERIOD');
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      expect(button('WAREHOUSE.STOCK.PRINT').disabled).toBe(true);
    });

    it.each([
      ['?from=2026-12-05&to=2026-12-01', 'WAREHOUSE.PRINT.PERIOD_ORDER'],
      ['?from=2025-01-01&to=2026-12-01', 'WAREHOUSE.PRINT.PERIOD_LONG'],
    ])('does not ask for %s and says what is wrong', async (url, message) => {
      const { view, root } = await render(url);
      await view();
      backend().expectNone((r) => r.url === LINES);
      expect(root.textContent).toContain(message);
      expect(root.querySelector('.movement')).toBeNull();
    });

    it('has the export disabled and reads no more movements without a valid period', async () => {
      const { view, instance, button } = await render();
      await view();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      await instance().loadMore();
      backend().expectNone((r) => r.url === LINES);
    });
  });

  describe('the request', () => {
    it('asks for the period as instants, the last day made exclusive, 50 movements at a time', async () => {
      const { view, listRead, params } = await render(PERIOD);
      await view();
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({ dateFrom: instant('2026-12-01'), dateTo: instant('2026-12-04'), limit: '50' });
      request.flush(page([]));
    });

    it('sends the valid filters and drops the others', async () => {
      const { view, listRead, params } = await render(`${PERIOD}&type=DT&ruleId=load&placeId=${PLACE}&storageId=${SETUP.places[0].storages[0].id}&supplierId=${SUPPLIER}&productId=${PRODUCT}&origin=manual&companyId=x&type2=1`);
      await view();
      const request = listRead();
      expect(params(request)).toMatchObject({ type: 'DT', ruleId: 'load', placeId: PLACE, supplierId: SUPPLIER, productId: PRODUCT, origin: 'manual' });
      expect(params(request)['companyId']).toBeUndefined();
      request.flush(page([]));
    });

    it('keeps a change of the filters in the URL', async () => {
      const { answer, filters, router, view, listRead, params } = await render(PERIOD);
      await answer([fakeMovementDetail()]);
      filters().filtersChange.emit({ origin: 'sale' });
      await view();
      expect(router.url).toContain('origin=sale');
      expect(params(listRead())['origin']).toBe('sale');
    });
  });

  describe('the printout', () => {
    it('applies a date typed in the filters, and ignores the native events that rise from the inputs', async () => {
      const { answer, root, router, view, listRead, params } = await render(PERIOD);
      await answer([fakeMovementDetail()]);
      const date = root.querySelector<HTMLInputElement>('input[type="date"]')!;
      date.value = '2026-12-02';
      date.dispatchEvent(new Event('input', { bubbles: true }));
      date.dispatchEvent(new Event('change', { bubbles: true }));
      await view();
      expect(router.url).not.toContain('isTrusted');
      expect(router.url).toContain('from=2026-12-02');
      expect(new Date(params(listRead())['dateFrom']!).getDate()).toBe(2);
    });


    it('shows the kind of operation instead of the synthetic rule', async () => {
      const { answer, root } = await render(PERIOD);
      await answer([fakeMovementDetail({ rule: { id: 'x', name: 'Default P', type: 'L', quantity: '+' }, operation: { id: 'o1', kind: 'production' } })]);
      expect(root.querySelector('.movement h2')?.textContent).toContain('WAREHOUSE.OPERATION_RULE.PRODUCTION');
      expect(root.querySelector('.movement h2')?.textContent).not.toContain('Default P');
    });

    it('shows each movement with its header, where it is, its document and its lines', async () => {
      const { answer, root } = await render(PERIOD);
      await answer([fakeMovementDetail({ note: 'Merce arrivata di sera' })]);
      const movement = root.querySelector('.movement')!;
      expect(movement.querySelector('h2')?.textContent).toContain('Carico da fornitore');
      expect(movement.querySelector('fc-status-badge')?.textContent?.trim()).toBe('WAREHOUSE.TYPE.L');
      expect(movement.textContent).toContain('WAREHOUSE.ORIGIN.MANUAL');
      expect(movement.textContent).toContain('Bar Centrale · Cucina');
      expect(movement.textContent).toContain('DDT 123');
      expect(movement.textContent).toContain('Merce arrivata di sera');
      expect(movement.querySelector('caption')?.textContent).toContain('WAREHOUSE.PRINT.LINES_OF');
      const cells = [...movement.querySelectorAll('tbody tr')[0].children].map((cell) => cell.textContent?.trim());
      expect(cells[0]).toBe('P1');
      expect(cells[1]).toBe('Birra chiara');
      expect(cells[2]).toBe('10 pz');
      expect(cells[3]).toMatch(/2,00/);
      expect(cells[4]).toBe('10%');
      expect(cells[5]).toMatch(/1,80/);
      expect(cells[6]).toMatch(/18,00/);
      expect(cells[6]).not.toMatch(/10,00/);
      expect(root.querySelector('.print-only')?.textContent).toContain('WAREHOUSE.PRINT.PRINT_HEADER');
      expect(root.textContent).toContain('WAREHOUSE.PRINT.END');
    });

    it('marks a canceled movement, shows a dash for what is missing and the discounts that are there', async () => {
      const { answer, root } = await render(PERIOD);
      await answer([
        fakeMovementDetail({
          canceled: true,
          note: null,
          documentType: null,
          documentNumber: null,
          documentDate: null,
          placeId: null,
          storageId: null,
          rule: null,
          lines: [
            fakeMovementLine({ code: 'X1', discount1: null, discount2: 0, discount3: null, quantity: null, price: null, product: { id: null, code: null, name: null, type: null, measureLoad: null } , name: null }),
            fakeMovementLine({ discount1: 10, discount2: 5, discount3: 2.5, code: null }),
            fakeMovementLine({ code: null, product: { id: 'x', code: null, name: 'Senza codice', type: null, measureLoad: 'kg' } }),
          ],
        }),
      ]);
      const movement = root.querySelector('.movement')!;
      expect(movement.textContent).toContain('WAREHOUSE.STATUS.CANCELED');
      expect(movement.querySelector('.where')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('— · —');
      const rows = [...movement.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent?.trim()));
      expect(rows[0]).toEqual(['X1', '—', '—', '—', '—', expect.stringMatching(/1,80/), expect.stringMatching(/18,00/)]);
      expect(rows[1][0]).toBe('P1');
      expect(rows[1][4]).toBe('10% + 5% + 2,5%');
      expect(rows[2][0]).toBe('—');
      expect(movement.querySelectorAll('.where')).toHaveLength(1);
    });

    it('has nothing to show before the first page is read, and uses euro when the group lists no currency', async () => {
      const { view, root, listRead, currencies, harness } = await render(PERIOD);
      await view();
      expect((harness.routeDebugElement!.componentInstance as unknown as { movements(): unknown[] }).movements()).toEqual([]);
      listRead().flush(page([fakeMovementDetail()]));
      currencies('');
      await view();
      expect(root.querySelector('tbody')?.textContent).toMatch(/€/);
    });

    it('shows the empty state and the loading state', async () => {
      const { view, root, listRead } = await render(PERIOD);
      await view();
      expect(root.textContent).toContain('WAREHOUSE.PRINT.LOADING');
      listRead().flush(page([]));
      backend().match((r) => r.url === CURRENCIES);
      await view();
      expect(root.textContent).toContain('WAREHOUSE.PRINT.EMPTY');
    });

    it('shows a failure with the request identifier and reads again on retry', async () => {
      const { view, root, listRead, button } = await render(PERIOD);
      await view();
      listRead().flush(errorBody('VALIDATION_ERROR', [{ field: 'dateTo', issue: 'range' }]), { status: 422, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.PRINT.LOAD_ERROR');
      expect(state.textContent).toContain('req-9');
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([fakeMovementDetail()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelectorAll('.movement')).toHaveLength(1);
    });

    it('explains a failure that is not the backend one generically', async () => {
      const { view, root } = await render(PERIOD, { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again from the first page with the refresh button', async () => {
      const { answer, button, view, listRead } = await render(PERIOD);
      await answer([fakeMovementDetail()]);
      button('WAREHOUSE.REFRESH').click();
      await view();
      listRead().flush(page([]));
      await view();
    });
  });

  describe('more movements', () => {
    it('adds the next page to the printout until there is no more, then says it is the end', async () => {
      const { answer, button, view, listRead, params, root } = await render(PERIOD);
      await answer([fakeMovementDetail({ id: 'm1' })], 'c1');
      expect(root.textContent).not.toContain('WAREHOUSE.PRINT.END');
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      expect(params(second)['dateFrom']).toBe(instant('2026-12-01'));
      second.flush(page([fakeMovementDetail({ id: 'm2' })], 'c2'));
      await view();
      expect(root.querySelectorAll('.movement')).toHaveLength(2);
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      expect(params(listRead())['cursor']).toBe('c2');
      backend().match((r) => r.url === LINES)[0];
    });

    it('finishes the printout with the last page', async () => {
      const { answer, button, view, listRead, root } = await render(PERIOD);
      await answer([fakeMovementDetail({ id: 'm1' })], 'c1');
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      listRead().flush(page([fakeMovementDetail({ id: 'm2' })]));
      await view();
      expect(root.querySelectorAll('.movement')).toHaveLength(2);
      expect(root.querySelector('.more')).toBeNull();
      expect(root.textContent).toContain('WAREHOUSE.PRINT.END');
    });

    it('does not read two pages at once', async () => {
      const { answer, instance, view, listRead } = await render(PERIOD);
      await answer([fakeMovementDetail()], 'c1');
      const first = instance().loadMore();
      await instance().loadMore();
      await view();
      listRead().flush(page([]));
      await first;
    });

    it('says a page could not be read and keeps what was already there, ready to try again', async () => {
      const { answer, button, view, listRead, root } = await render(PERIOD);
      await answer([fakeMovementDetail()], 'c1');
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      listRead().flush(errorBody('RATE_LIMITED'), { status: 429, statusText: 'x' });
      await view();
      expect(root.querySelector('p.failure[role="alert"]')?.textContent).toBe('ERRORS.API.RATE_LIMITED');
      expect(root.querySelectorAll('.movement')).toHaveLength(1);
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      listRead().flush(page([fakeMovementDetail({ id: 'm2' })]));
      await view();
      expect(root.querySelector('p.failure')).toBeNull();
      expect(root.querySelectorAll('.movement')).toHaveLength(2);
    });

    it('says a failure that is not the backend one generically', async () => {
      const { answer, instance, view, listRead, root } = await render(PERIOD);
      await answer([fakeMovementDetail()], 'c1');
      vi.spyOn(TestBed.inject(StockApi), 'lines').mockRejectedValueOnce(new Error('boom'));
      await instance().loadMore();
      await view();
      expect(root.querySelector('p.failure[role="alert"]')).not.toBeNull();
    });

    it('starts again from the first page when the filters change', async () => {
      const { answer, filters, view, listRead, button, root } = await render(PERIOD);
      await answer([fakeMovementDetail({ id: 'm1' })], 'c1');
      button('WAREHOUSE.PRINT.LOAD_MORE').click();
      await view();
      listRead().flush(page([fakeMovementDetail({ id: 'm2' })]));
      await view();
      expect(root.querySelectorAll('.movement')).toHaveLength(2);
      filters().filtersChange.emit({ type: 'D' });
      await view();
      listRead().flush(page([fakeMovementDetail({ id: 'm3' })], 'c9'));
      await view();
      expect(root.querySelectorAll('.movement')).toHaveLength(1);
      expect(root.querySelector('.more')).not.toBeNull();
    });
  });

  describe('the names of the filters', () => {
    it('shows the supplier and the product chosen by name to who can read the products', async () => {
      const { answer, root, lookupNames, lookup, filters } = await render(`${PERIOD}&supplierId=${SUPPLIER}&productId=${PRODUCT}`, { permissions: [...READ, 'products:read'] });
      await answer([]);
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'suppliers', [SUPPLIER]);
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'products', [PRODUCT]);
      const [suppliers, products] = [...root.querySelectorAll<HTMLInputElement>('fc-search-combobox input')];
      expect(suppliers.value).toBe('Fornitore Uno');
      expect(products.value).toBe('Birra chiara');
      expect(await filters().supplierSearch()!('for')).toEqual([{ value: SUPPLIER, label: 'Fornitore Uno' }]);
      expect(await filters().productSearch()!('bir')).toEqual([{ value: SUPPLIER, label: 'Fornitore Uno' }]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: 'for', limit: 25 });
      expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { q: 'bir', limit: 25 });
    });

    it('does not offer them without products:read', async () => {
      const { answer, root, lookupNames } = await render(`${PERIOD}&supplierId=${SUPPLIER}&productId=${PRODUCT}`);
      await answer([]);
      expect(root.querySelector('fc-search-combobox')).toBeNull();
      expect(lookupNames).not.toHaveBeenCalled();
    });

    it('does not ask for names that are not chosen', async () => {
      const { answer, lookupNames } = await render(PERIOD, { permissions: [...READ, 'products:read'] });
      await answer([]);
      expect(lookupNames).not.toHaveBeenCalled();
    });

    it('gives the filters the points of sale and the rules of the setup', async () => {
      const { answer, filters } = await render(PERIOD);
      await answer([]);
      expect(filters().places()).toEqual(SETUP.places);
      expect(filters().rules()).toEqual(SETUP.rules);
    });
  });

  describe('the CSV, the printout and the links', () => {
    it('downloads the whole period with the filters, without the page', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`${PERIOD}&type=L`);
      await answer([fakeMovementDetail()], 'c1');
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${LINES}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['dateFrom', 'dateTo', 'type']);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="warehouse_movements_2026-12-09.csv"' } });
      await view();
      expect(saved.names).toEqual(['warehouse_movements_2026-12-09.csv']);
    });

    it('uses a name of its own when the server proposes none, and says why a CSV failed', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(PERIOD);
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend().expectOne((r) => r.url === `${LINES}.csv`).flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_movements.csv']);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${LINES}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      await view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.TOO_MANY_ROWS']);
    });

    it('downloads the Excel from the twin route', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(PERIOD);
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${LINES}.xlsx`);
      expect(request.request.params.keys().sort()).toEqual(['dateFrom', 'dateTo']);
      request.flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_movements.xlsx']);
    });

    it('opens the print dialog of the browser', async () => {
      const { answer, button, print } = await render(PERIOD);
      await answer([fakeMovementDetail()]);
      button('WAREHOUSE.STOCK.PRINT').click();
      expect(print).toHaveBeenCalledOnce();
    });

    it('links to the list of the movements and to the stock', async () => {
      const { answer, root } = await render(PERIOD);
      await answer([]);
      const links = [...root.querySelectorAll<HTMLAnchorElement>('nav.links a')].map((a) => a.getAttribute('href'));
      expect(links).toEqual([`/groups/${GROUP}/warehouse/movements`, `/groups/${GROUP}/warehouse/stock`]);
    });
  });
});
