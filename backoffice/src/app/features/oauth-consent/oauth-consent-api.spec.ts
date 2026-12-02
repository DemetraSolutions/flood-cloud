import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { OAuthConsentApi } from './oauth-consent-api';

const ID = `fc_mrq_${'A'.repeat(43)}`;
const PASSWORD = 'Current-Pass-99'; // gitleaks:allow (fake test value)

beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
afterEach(() => backend().verify());

describe('OAuthConsentApi', () => {
  it('approves with the password in the body and returns the redirect URL from the envelope', async () => {
    const done = TestBed.inject(OAuthConsentApi).decide(ID, {
      decision: 'approve',
      password: PASSWORD,
    });
    const request = backend().expectOne(`${API}/v1/oauth/consent/${ID}`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ decision: 'approve', password: PASSWORD });
    request.flush({ data: { redirectUrl: 'https://claude.ai/cb?code=x' } });
    expect(await done).toEqual({ redirectUrl: 'https://claude.ai/cb?code=x' });
  });

  it('denies without a password and propagates a refusal as an API error', async () => {
    const done = TestBed.inject(OAuthConsentApi).decide(ID, { decision: 'deny' });
    const request = backend().expectOne(`${API}/v1/oauth/consent/${ID}`);
    expect(request.request.body).toEqual({ decision: 'deny' });
    request.flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'NOT_FOUND' });
    await expect(done).rejects.toBeInstanceOf(ApiError);
  });
});
