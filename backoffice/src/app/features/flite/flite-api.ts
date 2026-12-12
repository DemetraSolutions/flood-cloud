import { HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { FliteAccount, VersionedAccount } from './flite.types';

/** URL of the accounts. */
export const FLITE_URL = '/v1/flite/accounts';

/** URL of an account. */
export function fliteItemUrl(accountId: string): string {
  return `${FLITE_URL}/${encodeURIComponent(accountId)}`;
}

function versioned(response: HttpResponse<ApiData<FliteAccount>>): VersionedAccount {
  return {
    item: (response.body as ApiData<FliteAccount>).data,
    etag: response.headers.get('ETag'),
  };
}

/**
 * Reads of one fLite account and writes (`/v1/flite/accounts`); the list and the count are read
 * with `httpResource` in the page. A modification presents the version read in `If-Match`, a
 * creation an `Idempotency-Key`.
 */
@Service()
export class FliteApi {
  private readonly http = inject(HttpClient);

  /** One account with its version. */
  async read(accountId: string): Promise<VersionedAccount> {
    return versioned(
      await firstValueFrom(
        this.http.get<ApiData<FliteAccount>>(fliteItemUrl(accountId), { observe: 'response' }),
      ),
    );
  }

  /**
   * Creates an account (`201`).
   *
   * @param key The `Idempotency-Key` of this submission (the same one on every retry of it).
   */
  async create(body: object, key: string): Promise<VersionedAccount> {
    return versioned(
      await firstValueFrom(
        this.http.post<ApiData<FliteAccount>>(FLITE_URL, body, {
          headers: new HttpHeaders({ 'Idempotency-Key': key }),
          observe: 'response',
        }),
      ),
    );
  }

  /**
   * Changes the given fields of an account.
   *
   * @param etag The version the user read, `null` when the response had none.
   */
  async update(accountId: string, body: object, etag: string | null): Promise<VersionedAccount> {
    return versioned(
      await firstValueFrom(
        this.http.patch<ApiData<FliteAccount>>(fliteItemUrl(accountId), body, {
          headers: etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag }),
          observe: 'response',
        }),
      ),
    );
  }
}
