import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest, provideApiTesting } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { McpTokensApi } from './mcp-tokens-api';

const PASSWORD = 'Current-Pass-99'; // gitleaks:allow (fake test value)

beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
afterEach(() => backend().verify());

describe('McpTokensApi', () => {
  it('creates a token and returns the secret from the envelope', async () => {
    const created = {
      id: 't1',
      name: 'Claude',
      prefix: 'fc_mcp_AbCd',
      expiresAt: 'x',
      token: 'tk',
    };
    const done = TestBed.inject(McpTokensApi).create({
      name: 'Claude',
      expiresInDays: 30,
      password: PASSWORD,
    });
    const request = backend().expectOne(`${API}/v1/me/mcp-tokens`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'Claude', expiresInDays: 30, password: PASSWORD });
    request.flush({ data: created }, { status: 201, statusText: 'Created' });
    expect(await done).toEqual(created);
  });

  it('propagates a refusal as an API error', async () => {
    const done = TestBed.inject(McpTokensApi).create({
      name: 'x',
      expiresInDays: 7,
      password: PASSWORD,
    });
    failRequest(backend(), '/v1/me/mcp-tokens', 'FEATURE_DISABLED');
    await expect(done).rejects.toBeInstanceOf(ApiError);
  });

  it('revokes a token by id, encoding it', async () => {
    const done = TestBed.inject(McpTokensApi).revoke('a/b');
    const request = backend().expectOne(`${API}/v1/me/mcp-tokens/a%2Fb`);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeUndefined();
  });
});
