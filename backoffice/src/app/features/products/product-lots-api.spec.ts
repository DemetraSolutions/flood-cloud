import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { ProductLotsApi } from './product-lots-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PRODUCT = '665f1c2e9b1d4a0012ab34c1';
const LOT = '665f1c2e9b1d4a0012ab34d1';
const URL = `${API}/v1/groups/${GROUP}/products/${PRODUCT}/lots`;
const RECORD = { id: LOT, code: 'L1', expiry: null, supplierId: null, barcode: null, createdAt: null, updatedAt: null };

function api(): ProductLotsApi {
  TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
  return TestBed.inject(ProductLotsApi);
}

afterEach(() => backend().verify());

describe('ProductLotsApi', () => {
  it('builds the URL of the lots of a product', () => {
    expect(api().baseUrl('a/b', 'c d')).toBe('/v1/groups/a%2Fb/products/c%20d/lots');
  });

  it('reads the lots with the part without a lot and the version', async () => {
    const reading = api().list(GROUP, PRODUCT);
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('GET');
    request.flush(
      { data: [RECORD], unassigned: [{ placeId: 'p', storageId: 's', quantity: 3 }] },
      { headers: { ETag: '"v1"' } },
    );
    expect(await reading).toEqual({
      lots: [RECORD],
      unassigned: [{ placeId: 'p', storageId: 's', quantity: 3 }],
      etag: '"v1"',
    });
  });

  it('reads the lots of a caller who cannot read the warehouse: no part without a lot, no version needed', async () => {
    const reading = api().list(GROUP, PRODUCT);
    backend().expectOne(URL).flush({ data: [] });
    expect(await reading).toEqual({ lots: [], unassigned: null, etag: null });
  });

  it('creates a lot with the version and an Idempotency-Key', async () => {
    const creating = api().create(GROUP, PRODUCT, { code: 'L1', generateBarcode: true }, '"v1"', 'key-1');
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    expect(request.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(request.request.body).toEqual({ code: 'L1', generateBarcode: true });
    request.flush({ data: RECORD }, { status: 201, statusText: 'Created', headers: { ETag: '"v2"' } });
    expect(await creating).toEqual({ lot: RECORD, etag: '"v2"' });
  });

  it('sends no If-Match when the version is not known', async () => {
    const creating = api().create(GROUP, PRODUCT, { code: 'L1' }, null, 'key-1');
    const request = backend().expectOne(URL);
    expect(request.request.headers.has('If-Match')).toBe(false);
    request.flush({ data: RECORD }, { status: 201, statusText: 'Created' });
    expect((await creating).etag).toBeNull();
  });

  it('changes a lot with the version', async () => {
    const updating = api().update(GROUP, PRODUCT, LOT, { barcode: null }, '"v2"');
    const request = backend().expectOne(`${URL}/${LOT}`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.headers.get('If-Match')).toBe('"v2"');
    expect(request.request.body).toEqual({ barcode: null });
    request.flush({ data: RECORD }, { headers: { ETag: '"v3"' } });
    expect(await updating).toEqual({ lot: RECORD, etag: '"v3"' });
  });

  it('deletes a lot and returns the new version', async () => {
    const removing = api().remove(GROUP, PRODUCT, LOT, '"v3"');
    const request = backend().expectOne(`${URL}/${LOT}`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.headers.get('If-Match')).toBe('"v3"');
    request.flush(null, { status: 204, statusText: 'No Content', headers: { ETag: '"v4"' } });
    expect(await removing).toEqual({ lot: null, etag: '"v4"' });
  });
});
