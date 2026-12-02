import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { McpGrantsApi } from './mcp-grants-api';

beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
afterEach(() => backend().verify());

describe('McpGrantsApi', () => {
  it('revokes a grant by id, encoding it', async () => {
    const done = TestBed.inject(McpGrantsApi).revoke('a/b');
    const request = backend().expectOne(`${API}/v1/me/mcp-oauth-grants/a%2Fb`);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeUndefined();
  });
});
