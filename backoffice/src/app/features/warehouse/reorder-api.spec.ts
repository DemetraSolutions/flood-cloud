import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { ReorderApi } from './reorder-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BASE = `${API}/v1/groups/${GROUP}/warehouse/reorder-proposals`;

describe('ReorderApi', () => {
  let api: ReorderApi;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['warehouse:read', 'documents:write'] });
    api = TestBed.inject(ReorderApi);
  });

  afterEach(() => backend().verify());

  it('reads the proposals with the query', async () => {
    const done = api.proposals(GROUP, { placeId: 'p1', storageId: 's1', limit: 50 });
    const request = backend().expectOne((r) => r.url === BASE);
    expect(request.request.params.get('placeId')).toBe('p1');
    expect(request.request.params.get('limit')).toBe('50');
    request.flush({ data: [], page: { limit: 50, next: null } });
    expect((await done).data).toEqual([]);
  });

  it('makes an order with the Idempotency-Key', async () => {
    const done = api.createOrder(GROUP, { supplierId: 's1' }, 'k1');
    const request = backend().expectOne(`${BASE}/orders`);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('k1');
    request.flush({ data: { id: 'd1', number: 7 } }, { status: 201, statusText: 'Created' });
    expect(await done).toEqual({ id: 'd1', number: 7 });
  });
});
