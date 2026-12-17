import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../../core/api/api.types';
import { IntegratorGrant } from './integrator-grant.types';

/** URL of the grants of a group. */
export function grantsUrl(groupId: string): string {
  return `/v1/groups/${encodeURIComponent(groupId)}/integrator-grants`;
}

/** URL of the integrators a group can choose. */
export function availableIntegratorsUrl(groupId: string): string {
  return `/v1/groups/${encodeURIComponent(groupId)}/available-integrators`;
}

/**
 * Writes on the grants of a group; the lists are read with `httpResource` by the components. The
 * password of PSA and dealers (who act on behalf of the customer) goes in the body and is never
 * kept.
 */
@Service()
export class IntegratorGrantsApi {
  private readonly http = inject(HttpClient);

  /** Grants an integrator access (`201`). */
  async create(groupId: string, body: object): Promise<IntegratorGrant> {
    return (await firstValueFrom(this.http.post<ApiData<IntegratorGrant>>(grantsUrl(groupId), body)))
      .data;
  }

  /** Changes the permissions and/or the places of a grant. */
  async update(groupId: string, grantId: string, body: object): Promise<IntegratorGrant> {
    return (
      await firstValueFrom(
        this.http.patch<ApiData<IntegratorGrant>>(
          `${grantsUrl(groupId)}/${encodeURIComponent(grantId)}`,
          body,
        ),
      )
    ).data;
  }

  /** Revokes a grant at once; the body is `{ password }` for PSA and dealers, empty otherwise. */
  async revoke(groupId: string, grantId: string, password: string | null): Promise<IntegratorGrant> {
    return (
      await firstValueFrom(
        this.http.post<ApiData<IntegratorGrant>>(
          `${grantsUrl(groupId)}/${encodeURIComponent(grantId)}/revoke`,
          password === null ? {} : { password },
        ),
      )
    ).data;
  }

  /** The administrator of the group (SA) confirms it saw a change made on its behalf. */
  async acknowledge(groupId: string, grantId: string): Promise<IntegratorGrant> {
    return (
      await firstValueFrom(
        this.http.post<ApiData<IntegratorGrant>>(
          `${grantsUrl(groupId)}/${encodeURIComponent(grantId)}/acknowledgement`,
          {},
        ),
      )
    ).data;
  }
}
