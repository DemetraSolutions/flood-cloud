import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { fakeFliteAccount } from '../../../testing/flite';
import { FliteApi, fliteItemUrl } from './flite-api';

const ACCOUNT = fakeFliteAccount();
const URL = `${API}/v1/flite/accounts`;

describe('FliteApi', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
  afterEach(() => backend().verify());

  it('builds the URL of an account with the id escaped', () => {
    expect(fliteItemUrl('a/b')).toBe('/v1/flite/accounts/a%2Fb');
  });

  it('reads an account with its version', async () => {
    const result = TestBed.inject(FliteApi).read(ACCOUNT.id);
    const req = backend().expectOne(`${URL}/${ACCOUNT.id}`);
    expect(req.request.method).toBe('GET');
    req.flush({ data: ACCOUNT }, { headers: { ETag: '"v1"' } });
    expect(await result).toEqual({ item: ACCOUNT, etag: '"v1"' });
  });

  it('creates an account with the idempotency key', async () => {
    const result = TestBed.inject(FliteApi).create({ name: 'Mario' }, 'key-1');
    const req = backend().expectOne(URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(req.request.body).toEqual({ name: 'Mario' });
    req.flush({ data: ACCOUNT }, { status: 201, statusText: 'Created' });
    expect(await result).toEqual({ item: ACCOUNT, etag: null });
  });

  it('changes an account with the version read, or without when there is none', async () => {
    const api = TestBed.inject(FliteApi);
    const first = api.update(ACCOUNT.id, { status: false }, '"v1"');
    const req = backend().expectOne(`${URL}/${ACCOUNT.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.headers.get('If-Match')).toBe('"v1"');
    req.flush({ data: ACCOUNT }, { headers: { ETag: '"v2"' } });
    expect((await first).etag).toBe('"v2"');
    const second = api.update(ACCOUNT.id, { status: true }, null);
    const bare = backend().expectOne(`${URL}/${ACCOUNT.id}`);
    expect(bare.request.headers.has('If-Match')).toBe(false);
    bare.flush({ data: ACCOUNT });
    await second;
  });
});
