import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { fakeGroup } from '../../../testing/groups';
import { ReferenceStore } from '../../core/reference/reference-store';
import { GroupsApi } from './groups-api';

const ID = '665f1c2e9b1d4a0012ab34a1';

afterEach(() => backend().verify());

describe('GroupsApi', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));

  it('patches a group and resolves with the updated one', async () => {
    const group = fakeGroup({ name: 'Nuovo' });
    const result = TestBed.inject(GroupsApi).update(ID, { name: 'Nuovo' });
    await settle();
    const request = backend().expectOne(`${API}/v1/groups/${ID}`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ name: 'Nuovo' });
    request.flush({ data: group });
    expect(await result).toEqual(group);
  });

  it('invalidates the languages of the group in the reference store when they change', async () => {
    const invalidate = vi.spyOn(TestBed.inject(ReferenceStore), 'invalidate');
    const api = TestBed.inject(GroupsApi);
    const renamed = api.update(ID, { name: 'Nuovo' });
    await settle();
    backend().expectOne(`${API}/v1/groups/${ID}`).flush({ data: fakeGroup() });
    await renamed;
    expect(invalidate).not.toHaveBeenCalled();

    const refused = api.update(ID, { languages: ['it'] }).catch(() => 'failed');
    await settle();
    backend()
      .expectOne(`${API}/v1/groups/${ID}`)
      .flush(null, { status: 409, statusText: 'Conflict' });
    expect(await refused).toBe('failed');
    expect(invalidate).not.toHaveBeenCalled();

    const changed = api.update(ID, { languages: ['it', 'en'] });
    await settle();
    backend().expectOne(`${API}/v1/groups/${ID}`).flush({ data: fakeGroup() });
    await changed;
    expect(invalidate.mock.calls).toEqual([[ID, 'languages']]);
  });

  it.each([
    ['suspend', 'POST', '/suspension'],
    ['reactivate', 'DELETE', '/suspension'],
    ['trash', 'POST', '/trash'],
    ['restore', 'POST', '/restore'],
  ] as const)('%s calls %s %s', async (action, method, path) => {
    const done = TestBed.inject(GroupsApi).changeState(ID, action);
    await settle();
    const request = backend().expectOne(`${API}/v1/groups/${ID}${path}`);
    expect(request.request.method).toBe(method);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
  });

  it('encodes the group id in the URL', async () => {
    const done = TestBed.inject(GroupsApi).changeState('a/b', 'trash');
    await settle();
    backend().expectOne(`${API}/v1/groups/a%2Fb/trash`).flush(null);
    await done;
  });
});
