import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { PRODUCT_SEARCH_LIMIT, WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BASE = `${API}/v1/groups/${GROUP}/warehouse`;

describe('WarehouseApi', () => {
  let api: WarehouseApi;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['warehouse:read', 'warehouse:write'] });
    api = TestBed.inject(WarehouseApi);
  });

  afterEach(() => backend().verify());

  it('builds the paths, encoding the group', () => {
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/warehouse');
    expect(api.movementsUrl(GROUP)).toBe(`/v1/groups/${GROUP}/warehouse/movements`);
  });

  describe('cancel', () => {
    it('posts the cancellation with If-Match', async () => {
      const done = api.cancel(GROUP, 'm/1', '"v1"');
      const request = backend().expectOne(`${BASE}/movements/m%2F1/cancellation`);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('If-Match')).toBe('"v1"');
      request.flush({ data: { id: 'm/1' } });
      expect((await done).id).toBe('m/1');
    });

    it('sends no If-Match without a version', async () => {
      const done = api.cancel(GROUP, 'm1', null);
      const request = backend().expectOne(`${BASE}/movements/m1/cancellation`);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush({ data: { id: 'm1' } });
      await done;
    });
  });

  describe('writes', () => {
    it('creates a movement with the Idempotency-Key', async () => {
      const done = api.createMovement(GROUP, { a: 1 }, 'key-1');
      const request = backend().expectOne(`${BASE}/movements`);
      expect(request.request.body).toEqual({ a: 1 });
      expect(request.request.headers.get('Idempotency-Key')).toBe('key-1');
      request.flush({ data: { id: 'm1' } });
      expect((await done).id).toBe('m1');
    });

    it('creates an operation on its path', async () => {
      const done = api.createOperation(GROUP, 'transfers', { b: 2 }, 'key-2');
      const request = backend().expectOne(`${BASE}/transfers`);
      expect(request.request.headers.get('Idempotency-Key')).toBe('key-2');
      request.flush({ data: { operation: null, movements: [], unchanged: true } });
      expect((await done).unchanged).toBe(true);
    });
  });

  describe('products', () => {
    const page = {
      data: [
        { id: 'a', code: 'A1', name: 'Alfa', stock: { composite: false } },
        { id: 'b', code: '', name: 'Beta', stock: { composite: true } },
        { id: 'c', code: null, name: null, stock: { composite: true } },
        { id: 'd', code: 'D', name: 'Delta', stock: null },
        { id: 'e', code: 'E', name: null, stock: { composite: false } },
      ],
      page: { nextCursor: null },
    };

    it('lists the warehouse products with the search text', async () => {
      const done = api.products(GROUP, 'al', false);
      const request = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/products`);
      expect(request.request.params.get('q')).toBe('al');
      expect(request.request.params.get('limit')).toBe(String(PRODUCT_SEARCH_LIMIT));
      request.flush(page);
      expect(await done).toEqual([
        { value: 'a', label: 'Alfa (A1)' },
        { value: 'b', label: 'Beta' },
        { value: 'c', label: 'c' },
        { value: 'e', label: 'e (E)' },
      ]);
    });

    it('keeps only composite products, and sends no q for an empty text', async () => {
      const done = api.products(GROUP, '', true);
      const request = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/products`);
      expect(request.request.params.has('q')).toBe(false);
      request.flush(page);
      expect((await done).map((o) => o.value)).toEqual(['b', 'c']);
    });
  });

  describe('productInfo', () => {
    const COSTS = { last: 1, average: 2, weightedAverage: 3, lastSupplierId: null, bySupplier: {} };

    it('reads the stock and the costs, with the sale price the search listed', async () => {
      const search = api.products(GROUP, 'al', false);
      backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/products`).flush({ data: [{ id: 'p1', code: null, name: 'Alfa', stock: { composite: false }, price: 4.5 }, { id: 'p2', code: null, name: 'Beta', stock: { composite: false } }], page: { nextCursor: null } });
      await search;
      const stock = { pl: { st: { quantity: 3, min: null, max: null, location: null } } };
      const done = api.productInfo(GROUP, 'p1');
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p1`).flush({ data: { stock, costs: COSTS } });
      expect(await done).toEqual({ stock, costs: COSTS, price: 4.5 });
      const other = api.productInfo(GROUP, 'p2');
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p2`).flush({ data: { stock: {} } });
      expect(await other).toEqual({ stock: {}, costs: null, price: null });
    });

    it('has no price for a product the search did not list, and empty stock and costs when the group has no warehouse', async () => {
      const done = api.productInfo(GROUP, 'p9');
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p9`).flush({ data: {} });
      expect(await done).toEqual({ stock: {}, costs: null, price: null });
    });
  });

  describe('components', () => {
    it('reads the bill of materials, empty when there is none', async () => {
      const done = api.components(GROUP, 'p1');
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p1`).flush({ data: { components: [{ productId: 'x', quantity: 2, waste: 5 }] } });
      expect(await done).toEqual([{ productId: 'x', quantity: 2, waste: 5 }]);
      const none = api.components(GROUP, 'p2');
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p2`).flush({ data: {} });
      expect(await none).toEqual([]);
    });
  });

  describe('previewLoad', () => {
    it('posts the file as a form and answers the preview', async () => {
      const done = api.previewLoad(GROUP, new File(['<xml/>'], 'fattura.xml', { type: 'text/xml' }));
      const request = backend().expectOne(`${BASE}/load-previews`);
      expect(request.request.method).toBe('POST');
      expect((request.request.body as FormData).get('file')).toBeInstanceOf(File);
      request.flush({ data: { type: 'L', lines: [] } });
      expect(await done).toEqual({ type: 'L', lines: [] });
    });
  });

  describe('setup', () => {
    it('reads the rules and the points of sale', async () => {
      const done = api.setup(GROUP);
      const request = backend().expectOne(`${BASE}/setup`);
      expect(request.request.method).toBe('GET');
      request.flush({ data: { rules: [], places: [] } });
      expect(await done).toEqual({ rules: [], places: [] });
    });

    it('fails when the setup cannot be read, and reads again the next time', async () => {
      const first = api.setup(GROUP);
      backend().expectOne(`${BASE}/setup`).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'FORBIDDEN' });
      await expect(first).rejects.toBeDefined();
      await settle();
      const retry = api.setup(GROUP);
      backend().expectOne(`${BASE}/setup`).flush({ data: { rules: [], places: [] } });
      expect(await retry).toEqual({ rules: [], places: [] });
    });
  });
});
