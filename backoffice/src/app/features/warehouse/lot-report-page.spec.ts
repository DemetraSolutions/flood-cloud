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
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { DOCUMENT_KINDS } from '../documents/documents.types';
import { LotReportFiltersForm } from './lot-report-filters';
import { LotReportPage } from './lot-report-page';
import { ExpiringLotRow, LotReport, LotStockRow, SerialStockRow, TraceRow } from './lot-reports.types';
import { StockScope } from './stock-scope';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SETUP = fakeSetup();
const PLACE = SETUP.places[0].id;
const STORAGE = SETUP.places[0].storages[0].id;
const PRODUCT = '665f1c2e9b1d4a0012ab3701';
const CATEGORY = '665f1c2e9b1d4a0012ab3801';
const LOT = '665f1c2e9b1d4a0012ab3901';
const BASE = `${API}/v1/groups/${GROUP}/warehouse`;
const URLS: Record<LotReport, string> = {
  'lots-stock': `${BASE}/lots/stock`,
  'lots-expiring': `${BASE}/lots/expiring`,
  serials: `${BASE}/serials`,
  traceability: `${BASE}/traceability`,
};
const SCOPE = `placeId=${PLACE}&storageId=${STORAGE}`;
const TRACE = `productId=${PRODUCT}&lotCode=L1`;
const READ = ['warehouse:read'];

const routes: Route[] = (['lots-stock', 'lots-expiring', 'serials', 'traceability'] as const).map((report) => ({
  path: `groups/:groupId/warehouse/${report}`,
  component: LotReportPage,
  data: { report },
}));
routes.push({ path: 'groups/:groupId/**', children: [] });

const product = { id: PRODUCT, code: 'B1', name: 'Birra chiara' };
const place = { id: PLACE, name: 'Bar Centrale' };
const storage = { id: STORAGE, name: 'Cucina' };
const lot = { id: LOT, code: 'L1', expiry: '2026-12-01' };

const stockRow = (overrides: Partial<LotStockRow> = {}): LotStockRow => ({ product, place, storage, lot, quantity: 12, expired: false, ...overrides });
const expiringRow = (overrides: Partial<ExpiringLotRow> = {}): ExpiringLotRow => ({
  product,
  lot,
  expired: false,
  total: 20,
  storages: [{ place, storage, quantity: 20 }],
  ...overrides,
});
const serialRow = (overrides: Partial<SerialStockRow> = {}): SerialStockRow => ({ product, place, storage, number: 'SN-1', insertDate: '2026-11-05T09:00:00.000Z', ...overrides });
const traceRow = (overrides: Partial<TraceRow> = {}): TraceRow => ({
  movementId: 'm1',
  date: '2026-12-04T10:30:00.000Z',
  type: 'L',
  origin: { kind: 'manual', id: null, number: null },
  place,
  storage,
  product,
  lot,
  quantity: 5,
  ...overrides,
});

const page = <T>(data: T[], next: string | null = null) => ({ data, page: { limit: 50, next } });

interface Options {
  permissions?: string[];
  noApi?: boolean;
}

async function render(report: LotReport, query = '', options: Options = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []), provideRouter(routes, withComponentInputBinding())] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockResolvedValue(SETUP);
  const products = vi.spyOn(TestBed.inject(WarehouseApi), 'products').mockResolvedValue([{ value: PRODUCT, label: 'Birra chiara' }]);
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: CATEGORY, name: 'Bevande' }], page: { limit: 25, next: null } });
  const lookupNames = vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockImplementation(async (_group, kind): Promise<Record<string, string>> => (kind === 'products' ? { [PRODUCT]: 'Birra chiara' } : { [CATEGORY]: 'Bevande' }));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(true) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/${report}${query === '' ? '' : `?${query}`}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === URLS[report]);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const answer = async (body: object) => {
    await view();
    listRead().flush(body);
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const headers = () => [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
  const scope = () => harness.routeDebugElement!.query(By.directive(StockScope)).componentInstance as StockScope;
  const filters = () => harness.routeDebugElement!.query(By.directive(LotReportFiltersForm)).componentInstance as LotReportFiltersForm;
  const paginator = () => harness.routeDebugElement!.query(By.directive(CursorPaginator)).componentInstance as CursorPaginator;
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, headers, scope, filters, paginator, products, lookup, lookupNames };
}

describe('LotReportPage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 9, 12) }));

  afterEach(() => {
    backend().match(() => true);
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('the stock by lot', () => {
    it('asks the first page, 50 at a time, with the filters of the URL', async () => {
      const { view, listRead, params } = await render('lots-stock', `${SCOPE}&productId=${PRODUCT}&categoryId=${CATEGORY}&expiringBefore=2027-02-01&expired=false&includeZero=true`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ placeId: PLACE, storageId: STORAGE, productId: PRODUCT, categoryId: CATEGORY, expiringBefore: '2027-02-01', expired: 'false', includeZero: 'true', limit: '50' });
      list.flush(page([]));
    });

    it('drops the invalid filters and a storage without its point of sale, and takes the page size and cursor', async () => {
      const { view, listRead, params } = await render('lots-stock', `storageId=${STORAGE}&productId=zz&expired=maybe&limit=25&cursor=c1`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ limit: '25', cursor: 'c1' });
      list.flush(page([]));
    });

    it('falls back to 50 for an unknown page size', async () => {
      const { view, listRead, params } = await render('lots-stock', 'limit=7');
      await view();
      const list = listRead();
      expect(params(list)['limit']).toBe('50');
      list.flush(page([]));
    });

    it('shows the lot, its expiry and quantity, with the badge on the expired ones and the lot-less part of the stock', async () => {
      const { answer, headers, rowsOf, root } = await render('lots-stock');
      await answer(page([stockRow({ expired: true }), stockRow({ lot: null, quantity: 3 }), stockRow({ lot: { id: 'l2', code: 'L2', expiry: null }, place: { id: 'x', name: null }, storage: { id: 'y', name: null } })]));
      expect(headers()).toEqual(['PRODUCT', 'PLACE', 'STORAGE', 'LOT', 'EXPIRY', 'QUANTITY', 'STATUS'].map((key) => `WAREHOUSE.LOTS.REPORT.COLUMN.${key}`));
      const [expired, none, undated] = rowsOf().map((tr) => tr.textContent ?? '');
      expect(expired).toContain('Birra chiara');
      expect(expired).toContain('B1');
      expect(expired).toContain('Bar Centrale');
      expect(expired).toContain('Cucina');
      expect(expired).toContain('L1');
      expect(expired).toContain('1 dic 2026');
      expect(expired).toContain('WAREHOUSE.LOTS.REPORT.EXPIRED_BADGE');
      expect(none).toContain('WAREHOUSE.LOTS.REPORT.NO_LOT');
      expect(none).not.toContain('WAREHOUSE.LOTS.REPORT.EXPIRED_BADGE');
      expect(undated).toContain('L2');
      expect(undated).toContain('—');
      expect(root.querySelectorAll('fc-status-badge')).toHaveLength(1);
    });

    it('names a product by its code, or by a dash, and shows the code only beside a name', async () => {
      const { answer, rowsOf } = await render('lots-stock');
      await answer(
        page([
          stockRow({ product: { id: 'a', code: 'XYZ', name: null } }),
          stockRow({ product: { id: 'b', code: null, name: null } }),
          stockRow({ product: { id: 'c', code: null, name: 'Solo nome' } }),
          stockRow({ product: { id: 'd', code: '', name: 'Senza codice' } }),
        ]),
      );
      const names = rowsOf().map((tr) => tr.querySelector('.product')?.textContent);
      expect(names).toEqual(['XYZ', '—', 'Solo nome', 'Senza codice']);
      expect(rowsOf().map((tr) => tr.querySelector('.codes')?.textContent ?? null)).toEqual([null, null, null, null]);
    });

    it('shows a page with no row and a next page as such, and goes on', async () => {
      const { answer, root, paginator, view, listRead, params } = await render('lots-stock');
      await answer(page([], 'c1'));
      expect(root.querySelector('p.hint[role="status"]')?.textContent).toContain('WAREHOUSE.LOTS.REPORT.SHORT_PAGE');
      paginator().nextPage.emit('c1');
      await view();
      expect(params(listRead())['cursor']).toBe('c1');
    });

    it('shows the empty state and the loading state', async () => {
      const { view, root, listRead } = await render('lots-stock');
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      listRead().flush(page([]));
      await view();
      expect(root.textContent).toContain('WAREHOUSE.LOTS.REPORT.EMPTY');
      expect(root.querySelector('p.hint[role="status"]')).toBeNull();
    });

    it('shows a failure with the request identifier and reads again on retry', async () => {
      const { view, root, listRead, button } = await render('lots-stock');
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.LOTS.REPORT.LOAD_ERROR');
      expect(state.textContent).toContain('req-9');
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([stockRow()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('explains a failure that is not the backend one generically', async () => {
      const { view, root } = await render('lots-stock', '', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, view, listRead } = await render('lots-stock');
      await answer(page([stockRow()]));
      button('WAREHOUSE.REFRESH').click();
      await view();
      listRead().flush(page([]));
      await view();
    });

    it('has no link to a movement, and no help topic', async () => {
      const { answer, root } = await render('lots-stock');
      await answer(page([stockRow()]));
      expect(root.querySelector('tbody a')).toBeNull();
      expect(root.querySelector('fc-stock-scope')).not.toBeNull();
    });
  });

  describe('the expiring lots', () => {
    it('looks a month ahead when no day is chosen', async () => {
      const { view, listRead, params, filters } = await render('lots-expiring');
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ before: '2027-01-08', limit: '50' });
      expect(filters().defaultBefore()).toBe('2027-01-08');
      list.flush(page([]));
    });

    it('sends the day chosen', async () => {
      const { view, listRead, params } = await render('lots-expiring', 'before=2027-03-01');
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ before: '2027-03-01', limit: '50' });
      list.flush(page([]));
    });

    it('shows the lot with its total, the storages that hold it and the badge when expired', async () => {
      const { answer, headers, rowsOf } = await render('lots-expiring');
      const unnamed = { place: { id: 'x', name: null }, storage: { id: 'y', name: null }, quantity: 1 };
      await answer(page([expiringRow({ expired: true, storages: [{ place, storage, quantity: 12 }, unnamed] }), expiringRow({ lot: { id: 'l2', code: 'L2', expiry: '2027-01-02' }, total: 0.5, storages: [] })]));
      expect(headers()).toEqual(['PRODUCT', 'LOT', 'EXPIRY', 'TOTAL', 'STORAGES', 'STATUS'].map((key) => `WAREHOUSE.LOTS.REPORT.COLUMN.${key}`));
      const [first, second] = rowsOf().map((tr) => tr.textContent ?? '');
      expect(first).toContain('WAREHOUSE.LOTS.REPORT.STORAGE_ITEM {"place":"Bar Centrale","storage":"Cucina","quantity":"12"}');
      expect(first).toContain('WAREHOUSE.LOTS.REPORT.STORAGE_ITEM {"place":"—","storage":"—","quantity":"1"}');
      expect(first).toContain('WAREHOUSE.LOTS.REPORT.EXPIRED_BADGE');
      expect(second).toContain('L2');
      expect(second).not.toContain('WAREHOUSE.LOTS.REPORT.EXPIRED_BADGE');
    });

    it('asks the changes of the day through the filters and starts from the first page', async () => {
      const { answer, filters, router, view, listRead, params } = await render('lots-expiring', 'cursor=c1');
      await answer(page([expiringRow()]));
      filters().filtersChange.emit({ before: '2027-02-01' });
      await view();
      expect(router.url).toContain('before=2027-02-01');
      expect(router.url).not.toContain('cursor');
      expect(params(listRead())['before']).toBe('2027-02-01');
    });
  });

  describe('the serial numbers', () => {
    it('sends the number and shows each serial number with where and since when', async () => {
      const { view, listRead, params, rowsOf, headers, root } = await render('serials', `number=SN&${SCOPE}`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ number: 'SN', placeId: PLACE, storageId: STORAGE, limit: '50' });
      list.flush(page([serialRow(), serialRow({ number: 'SN-2', insertDate: null, place: { id: 'x', name: null } })]));
      await view();
      expect(headers()).toEqual(['PRODUCT', 'SERIAL', 'PLACE', 'STORAGE', 'SINCE'].map((key) => `WAREHOUSE.LOTS.REPORT.COLUMN.${key}`));
      const [first, second] = rowsOf().map((tr) => tr.textContent ?? '');
      expect(first).toContain('SN-1');
      expect(first).toContain('Bar Centrale');
      expect(first).toContain('2026');
      expect(second).toContain('SN-2');
      expect(root.querySelector('fc-status-badge')).toBeNull();
    });
  });

  describe('the traceability', () => {
    it('asks nothing and says what is needed while the way to search is not there', async () => {
      const { view, root, button } = await render('traceability', `productId=${PRODUCT}`);
      await view();
      backend().expectNone((r) => r.url === URLS.traceability);
      expect(root.querySelector('p.hint[role="status"]')?.textContent).toContain('WAREHOUSE.LOTS.REPORT.TRACEABILITY.MISSING');
      expect(button('SHARED.EXPORT.LABEL').disabled).toBe(true);
      expect(button('WAREHOUSE.REFRESH').disabled).toBe(true);
      expect(root.querySelector('fc-stock-scope')).toBeNull();
      expect(root.querySelector('table')).toBeNull();
    });

    it('asks the lot of a product by its code', async () => {
      const { view, listRead, params } = await render('traceability', TRACE);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ productId: PRODUCT, lotCode: 'L1', limit: '50' });
      list.flush(page([]));
    });

    it('asks a serial number, and drops the scope it does not have', async () => {
      const { view, listRead, params } = await render('traceability', `serial=SN-1&${SCOPE}`);
      await view();
      const list = listRead();
      expect(params(list)).toEqual({ serial: 'SN-1', limit: '50' });
      list.flush(page([]));
    });

    it('shows each movement with its type, origin, lot, serial numbers, storage and signed quantity', async () => {
      const { answer, rowsOf, headers } = await render('traceability', TRACE);
      await answer(
        page([
          traceRow({ type: 'L', quantity: 5, origin: { kind: 'manual', id: null, number: null }, serials: ['S1', 'S2'] }),
          traceRow({ movementId: 'm2', type: 'S', quantity: -2, lot: null, origin: { kind: 'legacy', id: 'x', number: null } }),
          traceRow({ movementId: 'm3', type: null, quantity: 0, date: null, place: { id: 'x', name: null }, storage: { id: 'y', name: null } }),
        ]),
      );
      expect(headers()).toEqual(['DATE', 'TYPE', 'ORIGIN', 'PRODUCT', 'LOT', 'SERIAL', 'STORAGE', 'QUANTITY'].map((key) => `WAREHOUSE.LOTS.REPORT.COLUMN.${key}`));
      const [first, second, third] = rowsOf();
      expect(first.textContent).toContain('WAREHOUSE.TYPE.L');
      expect(first.textContent).toContain('WAREHOUSE.LOTS.REPORT.ORIGIN.MANUAL');
      expect(first.textContent).toContain('S1, S2');
      expect(first.textContent).toContain('Bar Centrale · Cucina');
      expect(first.textContent).toContain('+5');
      expect(second.textContent).toContain('-2');
      expect(second.textContent).toContain('WAREHOUSE.LOTS.REPORT.NO_LOT');
      expect(third.textContent).toContain('WAREHOUSE.TYPE.OTHER');
      expect(third.textContent).toContain('— · —');
      expect(first.querySelector('td:nth-child(2)')?.textContent).toContain('WAREHOUSE.TYPE.L');
    });

    it('links each movement to its page', async () => {
      const { answer, rowsOf } = await render('traceability', TRACE);
      await answer(page([traceRow({ movementId: 'm1' })]));
      expect(rowsOf()[0].querySelector('a')?.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements/m1`);
    });

    it('links the origin to the sale, the document or the inventory that wrote it, as far as the user may open them', async () => {
      const { answer, rowsOf } = await render('traceability', TRACE, { permissions: [...READ, 'sales:read', 'documents:read'] });
      await answer(
        page([
          traceRow({ movementId: 'a', origin: { kind: 'sale', id: 's1', number: '12' } }),
          traceRow({ movementId: 'b', origin: { kind: 'document', id: 'd1', number: 'FA 3' } }),
          traceRow({ movementId: 'c', origin: { kind: 'inventory', id: 'i1', number: null } }),
          traceRow({ movementId: 'd', origin: { kind: 'sale', id: null, number: '13' } }),
          traceRow({ movementId: 'e', origin: { kind: 'manual', id: 'z', number: null } }),
        ]),
      );
      const links = rowsOf().map((tr) => tr.querySelectorAll('a')[1]?.getAttribute('href') ?? null);
      expect(links).toEqual([`/groups/${GROUP}/sales/s1`, `/groups/${GROUP}/documents/${DOCUMENT_KINDS[0].slug}/d1`, `/groups/${GROUP}/warehouse/inventories/i1`, null, null]);
      expect(rowsOf()[0].textContent).toContain('WAREHOUSE.LOTS.REPORT.ORIGIN.SALE 12');
      expect(rowsOf()[3].textContent).toContain('WAREHOUSE.LOTS.REPORT.ORIGIN.SALE 13');
    });

    it('shows the sale and the document as text without the permission to open them', async () => {
      const { answer, rowsOf } = await render('traceability', TRACE);
      await answer(
        page([
          traceRow({ movementId: 'a', origin: { kind: 'sale', id: 's1', number: '12' } }),
          traceRow({ movementId: 'b', origin: { kind: 'document', id: 'd1', number: null } }),
          traceRow({ movementId: 'c', origin: { kind: 'inventory', id: 'i1', number: null } }),
        ]),
      );
      expect(rowsOf().map((tr) => tr.querySelectorAll('a').length)).toEqual([1, 1, 2]);
    });

    it('gives the same movement of two lots two rows', async () => {
      const { answer, rowsOf } = await render('traceability', `serial=SN-1`);
      await answer(page([traceRow({ lot: { id: 'l1', code: 'A', expiry: null } }), traceRow({ lot: { id: 'l2', code: 'B', expiry: null } }), traceRow({ lot: null, serials: ['S9'] })]));
      expect(rowsOf()).toHaveLength(3);
    });
  });

  describe('the scope', () => {
    it('keeps the point of sale and the storage in the URL, and removes the empty ones', async () => {
      const { answer, scope, router, view } = await render('lots-stock');
      await answer(page([]));
      scope().choose.emit({ placeId: PLACE, storageId: STORAGE });
      await view();
      expect(router.url).toContain(`placeId=${PLACE}`);
      expect(router.url).toContain(`storageId=${STORAGE}`);
      backend().match(() => true);
      scope().choose.emit({ placeId: '', storageId: '' });
      await view();
      expect(router.url).not.toContain('placeId');
      expect(router.url).not.toContain('storageId');
    });

    it('shows the scope of the URL in the choice', async () => {
      const { answer, scope } = await render('serials', SCOPE);
      await answer(page([]));
      expect(scope().placeId()).toBe(PLACE);
      expect(scope().storageId()).toBe(STORAGE);
    });
  });

  describe('the filters and the names', () => {
    it('offers the products and the categories to who can read them, and shows the ones chosen by name', async () => {
      const { answer, filters, lookup, lookupNames, root } = await render('lots-stock', `productId=${PRODUCT}&categoryId=${CATEGORY}`, { permissions: [...READ, 'products:read'] });
      await answer(page([]));
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'products', [PRODUCT]);
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'product-categories', [CATEGORY]);
      expect([...root.querySelectorAll<HTMLInputElement>('fc-search-combobox input')].map((input) => input.value)).toEqual(['Birra chiara', 'Bevande']);
      expect(await filters().productSearch()!('bir')).toEqual([{ value: PRODUCT, label: 'Birra chiara' }]);
      expect(await filters().categorySearch()!('bev')).toEqual([{ value: CATEGORY, label: 'Bevande' }]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'product-categories', { q: 'bev', limit: 25 });
    });

    it('searches the products of the group with every kind of product', async () => {
      const { answer, filters, products } = await render('serials', '', { permissions: [...READ, 'products:read'] });
      await answer(page([]));
      await filters().productSearch()!('vino');
      expect(products).toHaveBeenCalledWith(GROUP, 'vino', false);
    });

    it('offers neither without products:read, nor asks for their names', async () => {
      const { answer, root, lookupNames } = await render('lots-stock', `productId=${PRODUCT}&categoryId=${CATEGORY}`);
      await answer(page([]));
      expect(root.querySelector('fc-search-combobox')).toBeNull();
      expect(lookupNames).not.toHaveBeenCalled();
    });

    it('keeps a change of the product in the URL and starts again from the first page', async () => {
      const { answer, filters, router, view, listRead, params } = await render('lots-stock', 'cursor=c1');
      await answer(page([stockRow()]));
      filters().filtersChange.emit({ productId: PRODUCT, expired: null });
      await view();
      expect(router.url).toContain(`productId=${PRODUCT}`);
      expect(router.url).not.toContain('cursor');
      expect(params(listRead())['productId']).toBe(PRODUCT);
    });
  });

  describe('the files', () => {
    it('downloads the whole result with the filters, without the page, as CSV', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render('lots-stock', `${SCOPE}&expired=true&limit=25&cursor=c1`);
      await answer(page([stockRow()]));
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.CSV').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${URLS['lots-stock']}.csv`);
      expect(request.request.params.keys().sort()).toEqual(['expired', 'placeId', 'storageId']);
      request.flush(new Blob(['a;b']), { headers: { 'Content-Disposition': 'attachment; filename="warehouse_lots_stock_2026-12-09.csv"' } });
      await view();
      expect(saved.names).toEqual(['warehouse_lots_stock_2026-12-09.csv']);
    });

    it('downloads the Excel of the expiring lots with the default day, and uses a name of its own', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render('lots-expiring');
      await answer(page([]));
      button('SHARED.EXPORT.LABEL').click();
      await view();
      button('SHARED.EXPORT.XLSX').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${URLS['lots-expiring']}.xlsx`);
      expect(request.request.params.keys()).toEqual(['before']);
      expect(request.request.params.get('before')).toBe('2027-01-08');
      request.flush(new Blob(['a']));
      await view();
      expect(saved.names).toEqual(['warehouse_lots_expiring.xlsx']);
    });

    it('downloads the serial numbers and the traceability, and says why a file failed', async () => {
      const saved = spyOnDownloads();
      const serials = await render('serials', 'number=SN');
      await serials.answer(page([]));
      serials.button('SHARED.EXPORT.LABEL').click();
      await serials.view();
      serials.button('SHARED.EXPORT.CSV').click();
      await serials.view();
      const file = backend().expectOne((r) => r.url === `${URLS.serials}.csv`);
      expect(file.request.params.get('number')).toBe('SN');
      file.flush(new Blob(['a']));
      await serials.view();
      document.body.replaceChildren();
      TestBed.resetTestingModule();
      const trace = await render('traceability', TRACE);
      await trace.answer(page([]));
      trace.button('SHARED.EXPORT.LABEL').click();
      await trace.view();
      trace.button('SHARED.EXPORT.CSV').click();
      await trace.view();
      backend()
        .expectOne((r) => r.url === `${URLS.traceability}.csv`)
        .flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      await trace.view();
      expect(saved.names).toEqual(['warehouse_serials.csv']);
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['SHARED.EXPORT.TOO_MANY_ROWS']);
    });
  });

  describe('pagination', () => {
    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, router, view, listRead, params, paginator } = await render('lots-stock');
      await answer(page([stockRow()], 'c1'));
      expect(paginator().hasPrevious()).toBe(false);
      paginator().nextPage.emit('c1');
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(page([stockRow()], 'c2'));
      await view();
      expect(paginator().hasPrevious()).toBe(true);
      paginator().previousPage.emit();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([stockRow()], 'c1'));
      await view();
      paginator().limitChange.emit(100);
      await view();
      expect(params(listRead())['limit']).toBe('100');
      expect(router.url).toContain('limit=100');
    });
  });
});
