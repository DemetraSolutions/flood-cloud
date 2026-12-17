import { HttpHeaders } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { TrackingApi } from './tracking-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PRODUCT = '665f1c2e9b1d4a0012ab3701';
const BASE = `${API}/v1/groups/${GROUP}/products/${PRODUCT}`;

describe('TrackingApi', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', groupId: GROUP, permissions: ['products:read', 'warehouse:read'] });
  });

  afterEach(() => backend().verify());

  it('names the paths of the reports', () => {
    const api = TestBed.inject(TrackingApi);
    expect(api.url('g/1', 'serials')).toBe('/v1/groups/g%2F1/warehouse/serials');
    expect(api.url(GROUP, 'lots/stock')).toBe(`/v1/groups/${GROUP}/warehouse/lots/stock`);
  });

  it('reads the lots of a product with lots', async () => {
    const read = TestBed.inject(TrackingApi).product(GROUP, PRODUCT);
    backend().expectOne(BASE).flush({ data: { tracking: 'lotExpiry' } });
    await vi.waitFor(() => backend().expectOne(`${BASE}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: '2027-01-01' }] }));
    expect(await read).toEqual({ tracking: 'lotExpiry', lots: [{ id: 'l1', code: 'A', expiry: '2027-01-01' }] });
  });

  it('reads no lots for serial numbers', async () => {
    const read = TestBed.inject(TrackingApi).product(GROUP, PRODUCT);
    backend().expectOne(BASE).flush({ data: { tracking: 'serial' } });
    expect(await read).toEqual({ tracking: 'serial', lots: [] });
  });

  it('treats an unknown or missing tracking as none', async () => {
    const read = TestBed.inject(TrackingApi).product(GROUP, PRODUCT);
    backend().expectOne(BASE).flush({ data: { tracking: 'weird' } });
    expect(await read).toEqual({ tracking: 'none', lots: [] });
  });

  it('downloads a CSV with the name the server proposes', async () => {
    const read = TestBed.inject(TrackingApi).file(GROUP, 'serials', { q: 'a' }, 'csv');
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/serials.csv`);
    expect(request.request.params.get('q')).toBe('a');
    request.flush(new Blob(['a']), { headers: new HttpHeaders({ 'Content-Disposition': 'attachment; filename="serials.csv"' }) });
    expect((await read).fileName).toBe('serials.csv');
  });

  it('downloads the Excel of a report', async () => {
    const read = TestBed.inject(TrackingApi).file(GROUP, 'lots/expiring', {}, 'xlsx');
    backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/lots/expiring.xlsx`).flush(new Blob(['a']));
    expect((await read).fileName).toBeNull();
  });
});
