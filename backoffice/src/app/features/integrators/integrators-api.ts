import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { Integrator, IntegratorKey } from './integrator.types';

/** URL of the registry of the platform integrators (platform administrators only). */
export const INTEGRATORS_URL = '/v1/integrators';

/** URL of one integrator. */
export function integratorUrl(integratorId: string): string {
  return `${INTEGRATORS_URL}/${encodeURIComponent(integratorId)}`;
}

/** The three changes of status of an integrator. */
export type IntegratorTransition = 'suspend' | 'reactivate' | 'revoke';

/**
 * Writes on the registry of the integrators (`/v1/integrators`); the list and the record are
 * read with `httpResource` by the pages. The operations that give or take away access carry the
 * current password of the user in the body: it is passed on and never kept.
 */
@Service()
export class IntegratorsApi {
  private readonly http = inject(HttpClient);

  /** Creates an integrator (`201`), without keys. */
  async create(body: object): Promise<Integrator> {
    return (await firstValueFrom(this.http.post<ApiData<Integrator>>(INTEGRATORS_URL, body))).data;
  }

  /** Changes the given fields of an integrator (JSON Merge Patch). */
  async update(integratorId: string, body: object): Promise<Integrator> {
    return (
      await firstValueFrom(this.http.patch<ApiData<Integrator>>(integratorUrl(integratorId), body))
    ).data;
  }

  /** Adds a public key (`201`); the server chooses its `kid`. */
  async addKey(integratorId: string, body: object): Promise<IntegratorKey> {
    return (
      await firstValueFrom(
        this.http.post<ApiData<IntegratorKey>>(`${integratorUrl(integratorId)}/keys`, body),
      )
    ).data;
  }

  /** Revokes a key at once (no password: it takes access away). */
  async revokeKey(integratorId: string, kid: string): Promise<Integrator> {
    return (
      await firstValueFrom(
        this.http.delete<ApiData<Integrator>>(
          `${integratorUrl(integratorId)}/keys/${encodeURIComponent(kid)}`,
        ),
      )
    ).data;
  }

  /** Suspends, reactivates or revokes (for good) an integrator. */
  async transition(
    integratorId: string,
    action: IntegratorTransition,
    password: string,
  ): Promise<Integrator> {
    return (
      await firstValueFrom(
        this.http.post<ApiData<Integrator>>(`${integratorUrl(integratorId)}/${action}`, {
          password,
        }),
      )
    ).data;
  }
}
