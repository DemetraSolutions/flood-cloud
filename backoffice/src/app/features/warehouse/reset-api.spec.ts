import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { fakeResetJob } from '../../../testing/warehouse-reset';
import { ResetApi } from './reset-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/warehouse/storage-resets`;

describe('ResetApi', () => {
  afterEach(() => backend().verify());

  function api(): ResetApi {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', groupId: GROUP });
    return TestBed.inject(ResetApi);
  }

  it('asks for a reset with the idempotency key', async () => {
    const reset = api();
    const body = { placeId: 'p', storageId: 's', storageName: 'Cucina' };
    const done = reset.create(GROUP, body, 'key-1');
    await settle();
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(request.request.body).toEqual(body);
    request.flush({ data: fakeResetJob() }, { status: 202, statusText: 'Accepted' });
    expect((await done).id).toBe(fakeResetJob().id);
  });

  it('reads one job', async () => {
    const reset = api();
    const done = reset.get(GROUP, 'a/b');
    await settle();
    backend().expectOne(`${URL}/a%2Fb`).flush({ data: fakeResetJob({ state: 'completed' }) });
    expect((await done).state).toBe('completed');
  });
});
