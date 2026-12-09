import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { InventoryApi } from './inventory-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BASE = `${API}/v1/groups/${GROUP}/warehouse/inventories`;

describe('InventoryApi', () => {
  let api: InventoryApi;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['warehouse:read', 'warehouse:write'] });
    api = TestBed.inject(InventoryApi);
  });

  afterEach(() => backend().verify());

  it('builds the path, encoding the group', () => {
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/warehouse/inventories');
  });

  it('reads the currency of the group, EUR when it has none', async () => {
    const done = api.currency(GROUP);
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [{ code: 'CHF' }] });
    expect(await done).toBe('CHF');
    const empty = api.currency(GROUP);
    backend().expectOne(`${API}/v1/groups/${GROUP}/lookup/currencies`).flush({ data: [] });
    expect(await empty).toBe('EUR');
  });

  it('lists the sessions with the query', async () => {
    const done = api.list(GROUP, { limit: 25, state: 'open' });
    const request = backend().expectOne((r) => r.url === BASE);
    expect(request.request.params.get('state')).toBe('open');
    expect(request.request.params.get('limit')).toBe('25');
    request.flush({ data: [], page: { limit: 25, next: null } });
    expect((await done).data).toEqual([]);
  });

  it('reads a session with its version', async () => {
    const done = api.detail(GROUP, 'i/1');
    const request = backend().expectOne(`${BASE}/i%2F1`);
    request.flush({ data: { id: 'i/1' } }, { headers: { ETag: 'W/"v1"' } });
    expect(await done).toEqual({ session: { id: 'i/1' }, etag: 'W/"v1"' });
  });

  it('opens a session with the Idempotency-Key', async () => {
    const done = api.create(GROUP, { name: 'x' }, 'k1');
    const request = backend().expectOne(BASE);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('k1');
    request.flush({ data: { id: 'i1' } }, { status: 201, statusText: 'Created' });
    expect((await done).id).toBe('i1');
  });

  it('reads the lines and the differences', async () => {
    const lines = api.lines(GROUP, 'i1', { counted: 'false', q: 'bir' });
    const lineRequest = backend().expectOne((r) => r.url === `${BASE}/i1/lines`);
    expect(lineRequest.request.params.get('q')).toBe('bir');
    lineRequest.flush({ data: [], page: { limit: 50, next: null } });
    await lines;
    const differences = api.differences(GROUP, 'i1', { limit: 50 });
    backend().expectOne((r) => r.url === `${BASE}/i1/differences`).flush({ data: [], page: { limit: 50, next: null } });
    await differences;
  });

  it('saves a block of counts', async () => {
    const done = api.saveCounts(GROUP, 'i1', [{ productId: 'p1', countedQuantity: 3 }]);
    const request = backend().expectOne(`${BASE}/i1/counts`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ counts: [{ productId: 'p1', countedQuantity: 3 }] });
    request.flush({ data: { saved: 1, removed: 0 } });
    expect(await done).toEqual({ saved: 1, removed: 0 });
  });

  it('confirms with If-Match and the Idempotency-Key, 200 is finished and 202 is not', async () => {
    const done = api.confirm(GROUP, 'i1', 'zero', 'W/"v1"', 'k1');
    const request = backend().expectOne(`${BASE}/i1/confirmation`);
    expect(request.request.body).toEqual({ uncounted: 'zero' });
    expect(request.request.headers.get('If-Match')).toBe('W/"v1"');
    expect(request.request.headers.get('Idempotency-Key')).toBe('k1');
    request.flush({ data: { id: 'i1' } }, { headers: { ETag: 'W/"v2"' } });
    expect(await done).toEqual({ session: { id: 'i1' }, etag: 'W/"v2"', finished: true });

    const later = api.confirm(GROUP, 'i1', 'keep', null, 'k2');
    const second = backend().expectOne(`${BASE}/i1/confirmation`);
    expect(second.request.headers.has('If-Match')).toBe(false);
    second.flush({ data: { id: 'i1' } }, { status: 202, statusText: 'Accepted' });
    expect((await later).finished).toBe(false);
  });

  it('cancels a session', async () => {
    const done = api.cancel(GROUP, 'i1');
    const request = backend().expectOne(`${BASE}/i1/cancellation`);
    expect(request.request.method).toBe('POST');
    request.flush({ data: { id: 'i1' } });
    expect(await done).toEqual({ session: { id: 'i1' }, etag: null });
  });
});
