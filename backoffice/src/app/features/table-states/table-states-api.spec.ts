import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { TableStatesApi } from './table-states-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLACE = '665f1c2e9b1d4a0012ab34b3';

describe('TableStatesApi', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['tableStates:read', 'tableStates:clear'] });
  });

  afterEach(() => backend().verify());

  it('builds the path of the checks of a group, encoding the id', () => {
    const api = TestBed.inject(TableStatesApi);
    expect(api.baseUrl(GROUP)).toBe(`/v1/groups/${GROUP}/table-states`);
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/table-states');
  });

  it('deletes the checks of one place with the explicit confirmation', async () => {
    const done = TestBed.inject(TableStatesApi).clear(GROUP, PLACE);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const request = backend().expectOne(
      (r) => r.url === `${API}/v1/groups/${GROUP}/places/${PLACE}/table-states`,
    );
    expect(request.request.method).toBe('DELETE');
    expect(request.request.params.get('confirm')).toBe('true');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });
});
