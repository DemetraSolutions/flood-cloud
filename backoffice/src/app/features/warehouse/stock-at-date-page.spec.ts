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
import { StockAtDatePage } from './stock-at-date-page';
import { StockScope } from './stock-scope';
import { StockAtDateAnswer as AtDateAnswer, StockAtDateRow } from './stock.types';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SETUP = fakeSetup();
const PLACE = SETUP.places[0].id;
const STORAGE = SETUP.places[0].storages[0].id;
const CATEGORY = '665f1c2e9b1d4a0012ab3801';
const BASE = `${API}/v1/groups/${GROUP}`;
const AT_DATE = `${BASE}/warehouse/stock-at-date`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const SCOPE = `?placeId=${PLACE}&storageId=${STORAGE}`;
const READ = ['warehouse:read'];

const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/stock-at-date', component: StockAtDatePage },
  { path: 'groups/:groupId/warehouse/stock', children: [] },
];

const row = (overrides: Partial<StockAtDateRow> = {}): StockAtDateRow => ({
  id: 'p1',
  name: 'Birra chiara',
  code: 'B1',
  barcode: '800123',
  loadUnit: 'cs',
  saleUnit: 'pz',
  ratio: 24,
  quantityLoad: 10,
  quantitySale: 240,
  unitCost: 2.5,
  value: 25,
  ...overrides,
});

const answerOf = (data: StockAtDateRow[], next: string | null = null, complete = true, resetAt: string | null = null): AtDateAnswer => ({ data, page: { limit: 50, next }, complete, resetAt });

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
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: CATEGORY, name: 'Bevande' }], page: { limit: 25, next: null } });
  vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockResolvedValue({ [CATEGORY]: 'Bevande' });
  const print = vi.spyOn(TestBed.inject(PagePrinter), 'print').mockImplementation(() => undefined);
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/stock-at-date${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === AT_DATE);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const currencies = (code = 'EUR') => backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: code === '' ? [] : [{ code }] }));
  const answer = async (body: AtDateAnswer) => {
    await view();
    listRead().flush(body);
    currencies();
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const instance = () => harness.routeDebugElement!.componentInstance as { x?: never };
  const scope = () => harness.routeDebugElement!.query(By.directive(StockScope)).componentInstance as StockScope;
  const filters = () => harness.routeDebugElement!.query(By.directive(StockFiltersForm)).componentInstance as StockFiltersForm;
  const paginator = () => harness.routeDebugElement!.query(By.directive(CursorPaginator)).componentInstance as CursorPaginator;
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, instance, scope, filters, paginator, lookup, print, currencies };
}

describe('StockAtDatePage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 9, 12) }));

  afterEach(() => {
    backend().match(() => true);
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('before a storage is chosen', () => {
    it('asks nothing, says to choose one and keeps the buttons off', async () => {
      const { view, root, button } = await render();
      await view();
      backend().expectNone((r) => r.url === AT_DATE);
      expect(root.textContent).toContain('WAREHOUSE.STOCK.CHOOSE_STORAGE');
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
    });

    it('keeps both choices in the URL, and removes the empty ones', async () => {
      const { view, scope, router } = await render();
      await view();
      scope().choose.emit({ placeId: PLACE, storageId: STORAGE });
      await view();
      expect(router.url).toContain(`placeId=${PLACE}`);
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
    it('asks for today by default, 50 at a time', async () => {
      const { view, listRead, params } = await render(SCOPE);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, date: '2026-12-09', limit: '50' });
      list.flush(answerOf([]));
    });

    it('sends the date and the filters of the URL, and drops an impossible date', async () => {
      const { view, listRead, params } = await render(`${SCOPE}&date=2026-03-31&categoryId=${CATEGORY}&q=birra&limit=25&cursor=c1`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, date: '2026-03-31', categoryId: CATEGORY, q: 'birra', limit: '25', cursor: 'c1' });
      list.flush(answerOf([]));
    });

    it('falls back to today for an impossible date and to 50 for an unknown page size', async () => {
      const { view, listRead, params } = await render(`${SCOPE}&date=2026-02-30&limit=7`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, date: '2026-12-09', limit: '50' });
      list.flush(answerOf([]));
    });
  });

  describe('the rows', () => {
    it('shows the quantities in both units, the cost and the value of the day', async () => {
      const { answer, rowsOf, root } = await render(SCOPE);
      await answer(answerOf([row()]));
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'WAREHOUSE.STOCK.COLUMN.PRODUCT',
        'WAREHOUSE.STOCK.COLUMN.LOAD',
        'WAREHOUSE.STOCK.COLUMN.SALE',
        'WAREHOUSE.STOCK.COLUMN.COST',
        'WAREHOUSE.STOCK.COLUMN.VALUE',
      ]);
      const text = rowsOf()[0].textContent ?? '';
      expect(text).toContain('Birra chiara');
      expect(text).toContain('B1 · 800123');
      expect(text).toContain('10 cs');
      expect(text).toContain('240 pz');
      expect(text).toMatch(/25,00/);
      expect(root.querySelector('.print-only')?.textContent).toContain('"place":"Bar Centrale","storage":"Cucina"');
      expect(root.querySelector('.incomplete')).toBeNull();
    });

    it('names a product by its code, or by a dash, and leaves out the unit it does not have', async () => {
      const { answer, rowsOf } = await render(SCOPE);
      await answer(answerOf([row({ id: 'a', name: null, code: 'XYZ', barcode: null, loadUnit: null, saleUnit: '' }), row({ id: 'b', name: null, code: null })]));
      expect(rowsOf()[0].querySelector('.product')?.textContent).toBe('XYZ');
      expect(rowsOf()[0].querySelector('.codes')).toBeNull();
      expect(rowsOf()[1].querySelector('.product')?.textContent).toBe('—');
    });

    it('warns, in a notice that cannot be missed, when the storage was reset after the date', async () => {
      const { answer, root } = await render(`${SCOPE}&date=2026-03-31`);
      await answer(answerOf([row()], null, false, '2026-06-01T08:00:00.000Z'));
      const notice = root.querySelector('.incomplete')!;
      expect(notice.getAttribute('role')).toBe('alert');
      expect(notice.textContent).toContain('WAREHOUSE.AT_DATE.INCOMPLETE_TITLE');
      expect(notice.textContent).toContain('"date":"31 mar 2026"');
      expect(notice.textContent).toMatch(/"resetAt":"[^"]*2026/);
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    });

    it('shows the empty state and the loading state', async () => {
      const { view, root, listRead } = await render(SCOPE);
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      listRead().flush(answerOf([]));
      backend().match((r) => r.url === CURRENCIES);
      await view();
      expect(root.textContent).toContain('WAREHOUSE.STOCK.EMPTY');
    });

    it('shows a failure with the request identifier and reads again on retry', async () => {
      const { view, root, listRead, button } = await render(SCOPE);
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.AT_DATE.LOAD_ERROR');
      expect(state.textContent).toContain('req-9');
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(answerOf([row()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('explains a failure that is not the backend one generically', async () => {
      const { view, root } = await render(SCOPE, { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, view, listRead } = await render(SCOPE);
      await answer(answerOf([row()]));
      button('WAREHOUSE.REFRESH').click();
      await view();
      listRead().flush(answerOf([]));
      await view();
    });

    it('uses the currency of the group, and euro when it has none', async () => {
      const first = await render(SCOPE);
      await first.view();
      first.listRead().flush(answerOf([row()]));
      first.currencies('USD');
      await first.view();
      expect(first.root.querySelector('tbody')?.textContent).toMatch(/US\$|\$|USD/);
      document.body.replaceChildren();
      TestBed.resetTestingModule();
      const second = await render(SCOPE);
      await second.view();
      second.listRead().flush(answerOf([row()]));
      second.currencies('');
      await second.view();
      expect(second.root.querySelector('tbody')?.textContent).toMatch(/€/);
    });
  });

  describe('the filters', () => {
    it('keeps a change of the date in the URL and starts again from the first page', async () => {
      const { answer, filters, router, view, listRead, params } = await render(`${SCOPE}&cursor=c1`);
      await answer(answerOf([row()]));
      filters().filtersChange.emit({ date: '2026-01-31' });
      await view();
      expect(router.url).toContain('date=2026-01-31');
      expect(router.url).not.toContain('cursor');
      expect(params(listRead())['date']).toBe('2026-01-31');
    });

    it('offers the categories to who can read the products, and shows the one chosen by name', async () => {
      const { answer, lookup, root, filters } = await render(`${SCOPE}&categoryId=${CATEGORY}`, { permissions: [...READ, 'products:read'] });
      await answer(answerOf([row()]));
      expect(root.querySelector<HTMLInputElement>('fc-search-combobox input')?.value).toBe('Bevande');
      expect(await filters().categorySearch()!('bev')).toEqual([{ value: CATEGORY, label: 'Bevande' }]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'product-categories', { q: 'bev', limit: 25 });
    });

    it('does not offer the categories without products:read, nor ask for names it does not need', async () => {
      const { answer, root } = await render(`${SCOPE}&categoryId=${CATEGORY}`);
      await answer(answerOf([row()]));
      expect(root.querySelector('fc-search-combobox')).toBeNull();
    });

    it('links back to the current stock with the choice made', async () => {
      const { answer, root } = await render(`${SCOPE}&q=birra`);
      await answer(answerOf([row()]));
      expect(root.querySelector<HTMLAnchorElement>('nav.links a')?.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/stock?placeId=${PLACE}&storageId=${STORAGE}&q=birra`);
    });
  });

  describe('the CSV and the printout', () => {
    it('downloads the whole result with the filters and the date, without the page', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`${SCOPE}&date=2026-03-31&limit=25&cursor=c1`);
      await answer(answerOf([row()]));
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${AT_DATE}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['date', 'placeId', 'storageId']);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="warehouse_stock_at_date_2026-03-31.csv"' } });
      await view();
      expect(saved.names).toEqual(['warehouse_stock_at_date_2026-03-31.csv']);
    });

    it('uses a name of its own when the server proposes none, and says why a CSV failed', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(SCOPE);
      await answer(answerOf([]));
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend().expectOne((r) => r.url === `${AT_DATE}.csv`).flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_stock_at_date.csv']);
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${AT_DATE}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      await view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.TOO_MANY_ROWS']);
    });

    it('downloads the Excel from the twin route', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render(`${SCOPE}&date=2026-03-31`);
      await answer(answerOf([]));
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${AT_DATE}.xlsx`);
      expect(request.request.params.keys().sort()).toEqual(['date', 'placeId', 'storageId']);
      request.flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_stock_at_date.xlsx']);
    });

    it('opens the print dialog of the browser', async () => {
      const { answer, button, print } = await render(SCOPE);
      await answer(answerOf([row()]));
      button('WAREHOUSE.STOCK.PRINT').click();
      expect(print).toHaveBeenCalledOnce();
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, router, view, listRead, params, paginator } = await render(SCOPE);
      await answer(answerOf([row()], 'c1'));
      expect(paginator().hasPrevious()).toBe(false);
      paginator().nextPage.emit('c1');
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(answerOf([row({ id: 'p2' })], 'c2'));
      await view();
      expect(paginator().hasPrevious()).toBe(true);
      paginator().nextPage.emit('c2');
      await view();
      listRead().flush(answerOf([row({ id: 'p3' })]));
      await view();
      paginator().previousPage.emit();
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(answerOf([row({ id: 'p2' })], 'c2'));
      await view();
      paginator().previousPage.emit();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(answerOf([row()], 'c1'));
      await view();
      paginator().limitChange.emit(100);
      await view();
      expect(params(listRead())['limit']).toBe('100');
      backend().match((r) => r.url === AT_DATE);
    });
  });
});
