import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { RoomsLogApi } from './rooms-log-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

describe('RoomsLogApi', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['roomsLog:read'] });
  });

  afterEach(() => backend().verify());

  it('builds the path of the log of a group, encoding the id', () => {
    const api = TestBed.inject(RoomsLogApi);
    expect(api.baseUrl(GROUP)).toBe(`/v1/groups/${GROUP}/rooms-log`);
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/rooms-log');
  });

  it('downloads the CSV with the filters, as a file', async () => {
    const done = TestBed.inject(RoomsLogApi).export(GROUP, {
      from: '2026-12-08T23:00:00.000Z',
      to: '2026-12-09T23:00:00.000Z',
      operation: 'price_change',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const request = backend().expectOne(
      (r) => r.url === `${API}/v1/groups/${GROUP}/rooms-log/export`,
    );
    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');
    expect(request.request.params.keys().sort()).toEqual(['from', 'operation', 'to']);
    const file = new Blob(['a;b']);
    request.flush(file);
    await expect(done).resolves.toBe(file);
  });
});
