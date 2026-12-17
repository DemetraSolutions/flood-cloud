import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../../testing/api';
import { fakeGrant } from '../../../../testing/integrator-grants';
import {
  availableIntegratorsUrl,
  grantsUrl,
  IntegratorGrantsApi,
} from './integrator-grants-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/integrator-grants`;

describe('IntegratorGrantsApi', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
  afterEach(() => backend().verify());

  it('builds the URLs with the group encoded', () => {
    expect(grantsUrl('a/b')).toBe('/v1/groups/a%2Fb/integrator-grants');
    expect(availableIntegratorsUrl('a/b')).toBe('/v1/groups/a%2Fb/available-integrators');
  });

  it('creates a grant', async () => {
    const body = { integratorId: 'i1', permissions: ['tableBills:read'], placeIds: null };
    const created = TestBed.inject(IntegratorGrantsApi).create(GROUP, body);
    await settle();
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(body);
    request.flush({ data: fakeGrant() });
    expect(await created).toEqual(fakeGrant());
  });

  it('updates a grant with a merge patch', async () => {
    const updated = TestBed.inject(IntegratorGrantsApi).update(GROUP, 'g/1', { placeIds: ['p1'] });
    await settle();
    const request = backend().expectOne(`${URL}/g%2F1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ placeIds: ['p1'] });
    request.flush({ data: fakeGrant({ placeIds: ['p1'] }) });
    expect((await updated).placeIds).toEqual(['p1']);
  });

  it('revokes with an empty body, or with the password of who acts on behalf', async () => {
    const api = TestBed.inject(IntegratorGrantsApi);
    const plain = api.revoke(GROUP, 'g1', null);
    await settle();
    let request = backend().expectOne(`${URL}/g1/revoke`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ data: fakeGrant({ status: 'revoked' }) });
    expect((await plain).status).toBe('revoked');

    const withPassword = api.revoke(GROUP, 'g/1', 'Secret-1234');
    await settle();
    request = backend().expectOne(`${URL}/g%2F1/revoke`);
    expect(request.request.body).toEqual({ password: 'Secret-1234' });
    request.flush({ data: fakeGrant({ status: 'revoked' }) });
    await withPassword;
  });

  it('acknowledges a grant with an empty body', async () => {
    const done = TestBed.inject(IntegratorGrantsApi).acknowledge(GROUP, 'g/1');
    await settle();
    const request = backend().expectOne(`${URL}/g%2F1/acknowledgement`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ data: fakeGrant({ acknowledgedAt: '2026-11-18T10:00:00.000Z' }) });
    expect((await done).acknowledgedAt).toBe('2026-11-18T10:00:00.000Z');
  });
});
