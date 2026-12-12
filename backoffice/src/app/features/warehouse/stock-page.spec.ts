import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { spyOnDownloads } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { fakeSetup } from '../../../testing/warehouse';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { PagePrinter } from './page-printer';
import { StockFiltersForm } from './stock-filters';
import { StockPage } from './stock-page';
import { StockScope } from './stock-scope';
import { StockRow, StockSummary } from './stock.types';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SETUP = fakeSetup();
const PLACE = SETUP.places[0].id;
const STORAGE = SETUP.places[0].storages[0].id;
const CATEGORY = '665f1c2e9b1d4a0012ab3801';
const BASE = `${API}/v1/groups/${GROUP}`;
const STOCK = `${BASE}/warehouse/stock`;
const SUMMARY_URL = `${BASE}/warehouse/stock/summary`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const SCOPE = `?placeId=${PLACE}&storageId=${STORAGE}`;
const READ = ['warehouse:read'];

const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/stock', component: StockPage },
  { path: 'groups/:groupId/warehouse/stock-at-date', children: [] },
  { path: 'groups/:groupId/warehouse/movements-print', children: [] },
];

const SUMMARY: StockSummary = { products: 3, anomalies: 1, quantityLoad: 30.5, quantitySale: 300, value: 91.5, belowMin: 1, negative: 1 };

const row = (overrides: Partial<StockRow> = {}): StockRow => ({
  id: 'p1',
  name: 'Birra chiara',
  code: 'B1',
  barcode: '800123',
  loadUnit: 'cs',
  saleUnit: 'pz',
  ratio: 24,
  min: 5,
  max: 50,
  quantityLoad: 10,
  quantitySale: 240,
  unitCost: 2.5,
  value: 25,
  anomaly: false,
  ...overrides,
});

const page = (data: StockRow[], next: string | null = null) => ({ data, page: { limit: 50, next } });

interface Options {
  permissions?: string[];
  setupFails?: boolean;
  noApi?: boolean;
}

async function render(url = '', options: Options = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []), provideRouter(routes, withComponentInputBinding())] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (options.setupFails === true ? Promise.reject(new Error('boom')) : Promise.resolve(SETUP)));
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: CATEGORY, name: 'Bevande' }], page: { limit: 25, next: null } });
  const lookupNames = vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockResolvedValue({ [CATEGORY]: 'Bevande' });
  const print = vi.spyOn(TestBed.inject(PagePrinter), 'print').mockImplementation(() => undefined);
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/stock${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === STOCK);
  const summaryRead = () => backend().expectOne((r) => r.url === SUMMARY_URL);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const currencies = (code = 'EUR') => backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: code === '' ? [] : [{ code }] }));
  const answer = async (rows: StockRow[], next: string | null = null, summary: StockSummary = SUMMARY) => {
    await view();
    listRead().flush(page(rows, next));
    summaryRead().flush({ data: summary });
    currencies();
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const instance = () => harness.routeDebugElement!.componentInstance as { x?: never };
  const scope = () => harness.routeDebugElement!.query(By.directive(StockScope)).componentInstance as StockScope;
  const filters = () => harness.routeDebugElement!.query(By.directive(StockFiltersForm)).componentInstance as StockFiltersForm;
  const paginator = () => harness.routeDebugElement!.query(By.directive(CursorPaginator)).componentInstance as CursorPaginator;
  return { harness, root, router, view, answer, listRead, summaryRead, params, button, rowsOf, instance, scope, filters, paginator, lookup, lookupNames, print, currencies };
}

describe('StockPage', () => {
  afterEach(() => {
    backend().match(() => true);
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('before a storage is chosen', () => {
    it('asks nothing and says to choose one, with the buttons off', async () => {
      const { view, root, button } = await render();
      await view();
      backend().expectNone((r) => r.url === STOCK);
      backend().expectNone((r) => r.url === SUMMARY_URL);
      expect(root.textContent).toContain('WAREHOUSE.STOCK.CHOOSE_STORAGE');
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      expect(button('WAREHOUSE.STOCK.PRINT').disabled).toBe(true);
      expect(root.querySelector('fc-stock-scope fc-storage-select')).not.toBeNull();
      backend().match(() => true);
    });

    it('keeps both choices in the URL with one navigation, and a new point of sale clears the storage', async () => {
      const { view, scope, router } = await render();
      await view();
      scope().choose.emit({ placeId: PLACE, storageId: STORAGE });
      await view();
      expect(router.url).toContain(`placeId=${PLACE}`);
      expect(router.url).toContain(`storageId=${STORAGE}`);
      backend().match(() => true);
      scope().choose.emit({ placeId: PLACE, storageId: '' });
      await view();
      expect(router.url).toContain(`placeId=${PLACE}`);
      expect(router.url).not.toContain('storageId');
      backend().match(() => true);
      scope().choose.emit({ placeId: '', storageId: '' });
      await view();
      expect(router.url).not.toContain('placeId');
    });

    it('has the export disabled without a storage', async () => {
      const { view, button } = await render();
      await view();
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
    });
  });

  describe('the request', () => {
    it('asks for the page and for the totals with the same filters, 50 at a time', async () => {
      const { view, listRead, summaryRead, params } = await render(SCOPE);
      await view();
      const list = listRead();
      expect(list.request.method).toBe('GET');
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, limit: '50' });
      const summary = summaryRead();
      expect(params(summary)).toEqual({ placeId: PLACE, storageId: STORAGE });
      list.flush(page([]));
      summary.flush({ data: SUMMARY });
      backend().match((r) => r.url === CURRENCIES);
    });

    it('sends the valid filters and drops the others', async () => {
      const { view, listRead, summaryRead, params } = await render(`${SCOPE}&categoryId=${CATEGORY}&quantity=belowMin&valuation=last&q=birra&limit=100&cursor=c1`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, categoryId: CATEGORY, quantity: 'belowMin', valuation: 'last', q: 'birra', limit: '100', cursor: 'c1' });
      expect(params(summaryRead())).toEqual({ placeId: PLACE, storageId: STORAGE, categoryId: CATEGORY, quantity: 'belowMin', valuation: 'last', q: 'birra' });
      list.flush(page([]));
      backend().match((r) => r.url === SUMMARY_URL);
    });

    it('drops an invalid value and an unknown page size', async () => {
      const { view, listRead, params } = await render(`${SCOPE}&quantity=many&limit=7`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, limit: '50' });
      list.flush(page([]));
      backend().match((r) => r.url === SUMMARY_URL);
    });
  });

  describe('the rows and the totals', () => {
    it('shows the quantities in both units, the minimum, the maximum, the cost and the value', async () => {
      const { answer, rowsOf, root } = await render(SCOPE);
      await answer([row()]);
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'WAREHOUSE.STOCK.COLUMN.PRODUCT',
        'WAREHOUSE.STOCK.COLUMN.LOAD',
        'WAREHOUSE.STOCK.COLUMN.SALE',
        'WAREHOUSE.STOCK.COLUMN.MIN',
        'WAREHOUSE.STOCK.COLUMN.MAX',
        'WAREHOUSE.STOCK.COLUMN.COST',
        'WAREHOUSE.STOCK.COLUMN.VALUE',
        'WAREHOUSE.STOCK.COLUMN.STATUS',
      ]);
      const text = rowsOf()[0].textContent ?? '';
      expect(text).toContain('Birra chiara');
      expect(text).toContain('B1 · 800123');
      expect(text).toContain('10 cs');
      expect(text).toContain('240 pz');
      expect(text).toMatch(/2,50/);
      expect(text).toMatch(/25,00/);
      expect(rowsOf()[0].querySelector('fc-status-badge')).toBeNull();
      expect(root.querySelector('.print-only')?.textContent).toContain('"place":"Bar Centrale","storage":"Cucina"');
    });

    it('marks the stock below the minimum, the negative one and the one that is not a number', async () => {
      const { answer, rowsOf } = await render(SCOPE);
      await answer([
        row({ id: 'a', quantityLoad: 2 }),
        row({ id: 'b', quantityLoad: -3 }),
        row({ id: 'c', anomaly: true, quantityLoad: null, quantitySale: null, value: null, loadUnit: null }),
      ]);
      const badges = rowsOf().map((r) => r.querySelector('fc-status-badge')?.textContent?.trim());
      expect(badges).toEqual(['WAREHOUSE.STOCK.ALERT.BELOWMIN', 'WAREHOUSE.STOCK.ALERT.NEGATIVE', 'WAREHOUSE.STOCK.ALERT.ANOMALY']);
      const anomaly = rowsOf()[2];
      expect(anomaly.querySelector('.anomaly')?.textContent).toBe('—');
      expect(anomaly.textContent).toContain('—');
    });

    it('names a product by its code when it has no name, and leaves out the unit and the codes it does not have', async () => {
      const { answer, rowsOf } = await render(SCOPE);
      await answer([
        row({ id: 'a', name: null, code: 'XYZ', barcode: null, loadUnit: null, saleUnit: '' }),
        row({ id: 'b', name: null, code: null, barcode: null }),
      ]);
      expect(rowsOf()[0].querySelector('.product')?.textContent).toBe('XYZ');
      expect(rowsOf()[0].querySelector('.codes')).toBeNull();
      expect(rowsOf()[0].textContent).toContain('10');
      expect(rowsOf()[1].querySelector('.product')?.textContent).toBe('—');
    });

    it('shows no cost and no value when the stock is not valued', async () => {
      const { answer, rowsOf } = await render(`${SCOPE}&valuation=none`);
      await answer([row({ unitCost: null, value: null })]);
      expect(rowsOf()[0].textContent).not.toMatch(/€/);
    });

    it('shows the totals, the ones that need attention marked', async () => {
      const { answer, root } = await render(SCOPE);
      await answer([row()]);
      const totals = root.querySelector('.totals')!;
      expect(totals.querySelectorAll('dt').length).toBe(7);
      expect(totals.querySelectorAll('.alert').length).toBe(3);
      expect(totals.textContent).toContain('91,50');
    });

    it('does not mark the totals that are fine, and shows no value when it is not valued', async () => {
      const { answer, root } = await render(SCOPE);
      await answer([], null, { ...SUMMARY, belowMin: 0, negative: 0, anomalies: 0, value: null });
      expect(root.querySelectorAll('.totals .alert').length).toBe(0);
      expect(root.querySelectorAll('.totals dd')[3].textContent).toBe('—');
    });

    it('says the totals are loading, then that they failed with a retry that asks again', async () => {
      const { view, listRead, summaryRead, root, button } = await render(SCOPE);
      await view();
      expect(root.querySelector('.totals')?.textContent).toContain('WAREHOUSE.STOCK.SUMMARY_LOADING');
      listRead().flush(page([row()]));
      summaryRead().flush(errorBody('STATS_TIMEOUT'), { status: 504, statusText: 'x' });
      await view();
      expect(root.querySelector('.totals [role="alert"]')?.textContent).toContain('WAREHOUSE.STOCK.SUMMARY_ERROR');
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
      button('COMMON.RETRY').click();
      await view();
      summaryRead().flush({ data: SUMMARY });
      await view();
      expect(root.querySelector('.totals dl')).not.toBeNull();
      backend().match((r) => r.url === CURRENCIES);
    });

    it('uses the currency of the group, and euro when it has none', async () => {
      const { view, listRead, summaryRead, currencies, root } = await render(SCOPE);
      await view();
      listRead().flush(page([row()]));
      summaryRead().flush({ data: SUMMARY });
      currencies('USD');
      await view();
      expect(root.querySelector('tbody')?.textContent).toMatch(/US\$|\$|USD/);
    });

    it('falls back to euro when the group lists no currency', async () => {
      const { view, listRead, summaryRead, currencies, root } = await render(SCOPE);
      await view();
      listRead().flush(page([row()]));
      summaryRead().flush({ data: SUMMARY });
      currencies('');
      await view();
      expect(root.querySelector('tbody')?.textContent).toMatch(/€/);
    });

    it('shows the empty state', async () => {
      const { answer, root } = await render(SCOPE);
      await answer([]);
      expect(root.textContent).toContain('WAREHOUSE.STOCK.EMPTY');
      expect(root.textContent).toContain('WAREHOUSE.STOCK.EMPTY_MESSAGE');
    });

    it('shows the loading state while the page is read', async () => {
      const { view, root, listRead, summaryRead } = await render(SCOPE);
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      listRead().flush(page([]));
      summaryRead().flush({ data: SUMMARY });
    });

    it('shows a failure with the request identifier, and reads again on retry', async () => {
      const { view, root, listRead, button, summaryRead } = await render(SCOPE);
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      summaryRead().flush({ data: SUMMARY });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.STOCK.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([row()]));
      summaryRead().flush({ data: SUMMARY });
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('explains a failure that is not the backend one generically', async () => {
      const { view, root } = await render(SCOPE, { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, view, listRead, summaryRead } = await render(SCOPE);
      await answer([row()]);
      button('WAREHOUSE.REFRESH').click();
      await view();
      listRead().flush(page([]));
      summaryRead().flush({ data: SUMMARY });
      await view();
    });
  });

  describe('the filters and the names', () => {
    it('keeps a filter in the URL and starts again from the first page', async () => {
      const { answer, filters, router, view, listRead, summaryRead, params } = await render(`${SCOPE}&cursor=c1`);
      await answer([row()]);
      filters().filtersChange.emit({ quantity: 'negative' });
      await view();
      expect(router.url).toContain('quantity=negative');
      expect(router.url).not.toContain('cursor');
      expect(params(listRead())['quantity']).toBe('negative');
      listRead;
      summaryRead().flush({ data: SUMMARY });
      backend().match((r) => r.url === STOCK);
    });

    it('offers the categories to who can read the products, and shows the one chosen by name', async () => {
      const { answer, lookup, lookupNames, root, filters } = await render(`${SCOPE}&categoryId=${CATEGORY}`, { permissions: [...READ, 'products:read'] });
      await answer([row()]);
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'product-categories', [CATEGORY]);
      expect(root.querySelector<HTMLInputElement>('fc-search-combobox input')?.value).toBe('Bevande');
      const search = filters().categorySearch()!;
      expect(await search('bev')).toEqual([{ value: CATEGORY, label: 'Bevande' }]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'product-categories', { q: 'bev', limit: 25 });
    });

    it('does not offer the categories without products:read', async () => {
      const { answer, root, lookupNames } = await render(`${SCOPE}&categoryId=${CATEGORY}`);
      await answer([row()]);
      expect(root.querySelector('fc-search-combobox')).toBeNull();
      expect(lookupNames).not.toHaveBeenCalled();
    });

    it('does not ask for a category name that is not chosen', async () => {
      const { answer, lookupNames } = await render(SCOPE, { permissions: [...READ, 'products:read'] });
      await answer([row()]);
      expect(lookupNames).not.toHaveBeenCalled();
    });

    it('links to the stock at a date and to the printout with the choice made', async () => {
      const { answer, root } = await render(`${SCOPE}&quantity=negative&q=birra`);
      await answer([row()]);
      const [atDate, printout] = [...root.querySelectorAll<HTMLAnchorElement>('nav.links a')];
      expect(atDate.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/stock-at-date?placeId=${PLACE}&storageId=${STORAGE}&q=birra`);
      expect(printout.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements-print`);
    });

    it('has no names for a storage the setup does not know, and when the setup fails', async () => {
      const { answer, root } = await render(`?placeId=${PLACE}&storageId=665f1c2e9b1d4a0012ab36ff`, { setupFails: true });
      await answer([row()]);
      expect(root.querySelector('.print-only')?.textContent).toContain('"place":"—","storage":"—"');
    });
  });

  describe('the CSV and the printout', () => {
    it('downloads the whole result with the filters of the page and without the page', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`${SCOPE}&quantity=zero&limit=25&cursor=c1`);
      await answer([row()]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${STOCK}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['placeId', 'quantity', 'storageId']);
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="warehouse_stock_2026-12-09.csv"' } });
      await view();
      expect(saved.names).toEqual(['warehouse_stock_2026-12-09.csv']);
    });

    it('uses a name of its own when the server proposes none', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(SCOPE);
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend().expectOne((r) => r.url === `${STOCK}.csv`).flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_stock.csv']);
    });

    it('downloads the Excel from the twin route', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`${SCOPE}&quantity=zero`);
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${STOCK}.xlsx`);
      expect(request.request.params.keys().sort()).toEqual(['placeId', 'quantity', 'storageId']);
      request.flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_stock.xlsx']);
    });

    it.each([
      [413, 'PAYLOAD_TOO_LARGE', 'SHARED.EXPORT.TOO_MANY_ROWS'],
      [429, 'RATE_LIMITED', 'SHARED.EXPORT.IN_PROGRESS'],
    ])('tells why the CSV failed (%i)', async (status, code, message) => {
      const { answer, button, view } = await render(SCOPE);
      await answer([]);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${STOCK}.csv`)
        .flush(new Blob([JSON.stringify(errorBody(code))], { type: 'application/json' }), { status, statusText: 'x' });
      await view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([message]);
    });

    it('opens the print dialog of the browser', async () => {
      const { answer, button, print } = await render(SCOPE);
      await answer([row()]);
      button('WAREHOUSE.STOCK.PRINT').click();
      expect(print).toHaveBeenCalledOnce();
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, router, view, listRead, summaryRead, params, paginator } = await render(SCOPE);
      await answer([row()], 'c1');
      expect(paginator().hasPrevious()).toBe(false);
      paginator().nextPage.emit('c1');
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(page([row({ id: 'p2' })], 'c2'));
      backend().match((r) => r.url === SUMMARY_URL);
      await view();
      expect(paginator().hasPrevious()).toBe(true);
      paginator().nextPage.emit('c2');
      await view();
      listRead().flush(page([row({ id: 'p3' })]));
      await view();
      paginator().previousPage.emit();
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(page([row({ id: 'p2' })], 'c2'));
      await view();
      paginator().previousPage.emit();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([row()], 'c1'));
      await view();
      paginator().limitChange.emit(100);
      await view();
      expect(router.url).toContain('limit=100');
      expect(params(listRead())['limit']).toBe('100');
      backend().match((r) => r.url === STOCK || r.url === SUMMARY_URL);
      summaryRead;
    });
  });
});
