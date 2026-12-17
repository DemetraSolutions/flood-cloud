import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { TableQrKeyState, TableQrRegeneration, TableQrRotation } from './table-qr.types';

/**
 * Writes on the QR codes of the tables of a place: making the key, replacing it and reprinting one
 * table. The answers never hold the key or its identifier, and the password of a rotation is only
 * handed to the request.
 */
@Service()
export class TableQrApi {
  private readonly http = inject(HttpClient);

  /** URL of the QR codes of a place. */
  url(groupId: string, placeId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/places/${encodeURIComponent(placeId)}/table-qr`;
  }

  /** Makes the key of the place when it has none (idempotent). */
  async createKey(groupId: string, placeId: string): Promise<TableQrKeyState> {
    const response = await firstValueFrom(
      this.http.post<ApiData<TableQrKeyState>>(`${this.url(groupId, placeId)}/key`, null),
    );
    return response.data;
  }

  /** Replaces the key: every printed fixed code and every open variable one stops working. */
  async rotateKey(groupId: string, placeId: string, password: string): Promise<TableQrRotation> {
    const response = await firstValueFrom(
      this.http.post<ApiData<TableQrRotation>>(`${this.url(groupId, placeId)}/key/rotation`, {
        password,
      }),
    );
    return response.data;
  }

  /** Makes a new fixed code for one table: the printed one stops working. */
  async regenerate(
    groupId: string,
    placeId: string,
    tableId: string,
  ): Promise<TableQrRegeneration> {
    const response = await firstValueFrom(
      this.http.post<ApiData<TableQrRegeneration>>(
        `${this.url(groupId, placeId)}/tables/${encodeURIComponent(tableId)}/regeneration`,
        null,
      ),
    );
    return response.data;
  }
}
