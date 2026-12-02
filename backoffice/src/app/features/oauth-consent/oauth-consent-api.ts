import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { ConsentDecision, ConsentResult } from './oauth-consent.types';

/** Writes of the OAuth consent page. The pending request is read by the page with `httpResource`. */
@Service()
export class OAuthConsentApi {
  private readonly http = inject(HttpClient);

  /**
   * Approves (with the password) or denies a pending authorization request.
   *
   * @param request Id of the pending request.
   * @param decision The decision; the password is present only to approve.
   * @returns The URL the browser must go back to; it carries a secret code, so it is never logged or stored.
   * @throws ApiError `403` (wrong password, role, or `FEATURE_DISABLED`), `404`, `409` (too many apps), `422`, `429`.
   */
  async decide(request: string, decision: ConsentDecision): Promise<ConsentResult> {
    const response = await firstValueFrom(
      this.http.post<ApiData<ConsentResult>>(
        `/v1/oauth/consent/${encodeURIComponent(request)}`,
        decision,
      ),
    );
    return response.data;
  }
}
