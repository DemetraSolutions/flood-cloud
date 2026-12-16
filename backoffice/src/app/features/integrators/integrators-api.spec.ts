import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { fakeIntegrator, fakeKey } from '../../../testing/integrators';
import { integratorUrl, IntegratorsApi } from './integrators-api';

const ID = '6650c0a1b2c3d4e5f6a7b8c9';
const ONE = fakeIntegrator();

function api(): IntegratorsApi {
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  signIn();
  return TestBed.inject(IntegratorsApi);
}

describe('integratorUrl', () => {
  it('encodes the identifier in the URL', () => {
    expect(integratorUrl('a/b')).toBe('/v1/integrators/a%2Fb');
  });
});

describe('IntegratorsApi', () => {
  afterEach(() => backend().verify());

  it('creates with POST /v1/integrators', async () => {
    const service = api();
    const result = service.create({ name: 'X', password: 'p' });
    await settle();
    const request = backend().expectOne(`${API}/v1/integrators`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'X', password: 'p' });
    request.flush({ data: ONE });
    expect(await result).toEqual(ONE);
  });

  it('modifies with PATCH', async () => {
    const service = api();
    const result = service.update(ID, { name: 'Y' });
    await settle();
    const request = backend().expectOne(`${API}/v1/integrators/${ID}`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ name: 'Y' });
    request.flush({ data: ONE });
    expect(await result).toEqual(ONE);
  });

  it('adds a key with POST …/keys', async () => {
    const service = api();
    const key = fakeKey();
    const result = service.addKey(ID, { jwk: {}, expiresAt: 'x', password: 'p' });
    await settle();
    const request = backend().expectOne(`${API}/v1/integrators/${ID}/keys`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ jwk: {}, expiresAt: 'x', password: 'p' });
    request.flush({ data: key });
    expect(await result).toEqual(key);
  });

  it('revokes a key with DELETE, the identifier encoded', async () => {
    const service = api();
    const result = service.revokeKey(ID, 'k/1 x');
    await settle();
    const request = backend().expectOne(`${API}/v1/integrators/${ID}/keys/k%2F1%20x`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toBeNull();
    request.flush({ data: ONE });
    expect(await result).toEqual(ONE);
  });

  it.each(['suspend', 'reactivate', 'revoke'] as const)(
    'changes the status with POST …/%s and the password',
    async (action) => {
      const service = api();
      const result = service.transition(ID, action, 'Secret-1');
      await settle();
      const request = backend().expectOne(`${API}/v1/integrators/${ID}/${action}`);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ password: 'Secret-1' });
      request.flush({ data: ONE });
      expect(await result).toEqual(ONE);
    },
  );
});
