import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import type { ExportFormat } from '../../shared/ui/export-menu/export-file';
import { DocumentDetail } from './documents.types';
import { StockLineBody } from './line-stock.model';
import { PassiveChoices, PassiveCreateData, PassivePreview } from './passive.types';

/** A file the server sent, with the name it proposed (`null` when it proposed none). */
export interface Download {
  readonly blob: Blob;
  readonly fileName: string | null;
}

/** The Logista file of a supplier order, with the lines left out because they have no code. */
export interface LogistaFile extends Download {
  /** Positions (from 1) of the lines without a code. */
  readonly skipped: readonly number[];
}

/** The body of the load of a supplier order into the warehouse. */
export interface StockLoadBody {
  readonly storageId?: string;
  readonly warehouseRuleId?: string;
  /** The lot or the serial numbers of the lines of tracked products (groups with stock tracking). */
  readonly lines?: readonly StockLineBody[];
}

/**
 * The positions an `X-Skipped-Lines` header lists.
 *
 * @param header The value of the header, `null` when absent.
 * @returns The positions (whole numbers from 1), empty when the header has none.
 */
export function skippedLinesOf(header: string | null): number[] {
  return (header ?? '').split(',').map((item) => Number(item.trim())).filter((value) => Number.isInteger(value) && value > 0);
}

/**
 * The name a `Content-Disposition` header proposes.
 *
 * @param header The value of the header, `null` when absent.
 * @returns The name, `null` when the header has none.
 */
export function fileNameOf(header: string | null): string | null {
  const match = /filename="([^"\\/]{1,200})"/.exec(header ?? '');
  return match === null ? null : match[1];
}

/**
 * The downloads and the writes of the documents of a group (`/v1/groups/{groupId}/documents`).
 * The reads of the lists and of the detail are `httpResource` of the pages. A write presents the
 * version of the document it read (`ETag` of the detail) in `If-Match`, and the page reads the
 * document again after it. The anomalies and the errors are not interpreted here: the page does.
 */
@Service()
export class DocumentsApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the documents of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/documents`;
  }

  /**
   * The electronic invoice of a fiscal document (`GET …/{id}/xml`), also with anomalies.
   *
   * @throws ApiError `404` for a document that is not fiscal or not visible, `422` when the XML cannot be built.
   */
  xml(groupId: string, documentId: string): Promise<Download> {
    return this.download(`${this.baseUrl(groupId)}/${encodeURIComponent(documentId)}/xml`);
  }

  /**
   * The original file of a passive invoice (`GET …/{id}/file`).
   *
   * @throws ApiError `404` when there is no file.
   */
  file(groupId: string, documentId: string): Promise<Download> {
    return this.download(`${this.baseUrl(groupId)}/${encodeURIComponent(documentId)}/file`);
  }

  /**
   * The XML of one to 100 documents in a zip archive (`GET …/documents.zip`).
   *
   * @param ids The ids, at most 100.
   * @throws ApiError `404` when none is a fiscal document, `413` over 20 MB, `429` while another export runs.
   */
  zip(groupId: string, ids: readonly string[]): Promise<Download> {
    return this.download(`${this.baseUrl(groupId)}.zip`, { ids: ids.join(',') });
  }

  /**
   * The file of the documents with the filters of the list (`GET …/documents.csv` or `…/documents.xlsx`, the same table).
   *
   * @param groupId The group.
   * @param filters The type and the filters of the list, without the page.
   * @param format `csv` or `xlsx`.
   * @throws ApiError `413` over 20 000 documents, `429` while another export runs.
   */
  listFile(groupId: string, filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return this.download(`${this.baseUrl(groupId)}.${format}`, filters);
  }

  /** Sends the invoice again as it is (`POST …/{id}/resend`). */
  async resend(groupId: string, documentId: string, etag: string | null): Promise<void> {
    await this.post(groupId, documentId, 'resend', etag);
  }

  /** Marks the invoice as handled by hand (`POST …/{id}/manual`). */
  async manual(groupId: string, documentId: string, etag: string | null): Promise<void> {
    await this.post(groupId, documentId, 'manual', etag);
  }

  /** Takes away the "invoiced" mark (`POST …/{id}/invoicing-reset`). */
  async reset(groupId: string, documentId: string, etag: string | null): Promise<void> {
    await this.post(groupId, documentId, 'invoicing-reset', etag);
  }

  /**
   * Deletes a document for good (`DELETE`, `If-Match`).
   *
   * @param passive Whether it is a passive invoice, deleted with its own route.
   */
  async remove(groupId: string, documentId: string, etag: string | null, passive: boolean): Promise<void> {
    const base = passive ? `${this.baseUrl(groupId)}/passive` : this.baseUrl(groupId);
    await firstValueFrom(this.http.delete<void>(`${base}/${encodeURIComponent(documentId)}`, { headers: ifMatch(etag) }));
  }

  /**
   * Reads a passive invoice file and proposes what would be registered; nothing is written
   * (`POST …/passive/preview`, `multipart/form-data`).
   *
   * @throws ApiError `413`, `415`, `422` (with `field: 'file'`), `429`.
   */
  async previewPassive(groupId: string, file: File): Promise<PassivePreview> {
    const body = new FormData();
    body.append('file', file, file.name);
    const response = await firstValueFrom(this.http.post<ApiData<PassivePreview>>(`${this.baseUrl(groupId)}/passive/preview`, body));
    return response.data;
  }

  /**
   * Registers a passive invoice (`POST …/passive`, `multipart/form-data`).
   *
   * @param data The place and the choices of the user (sent as JSON in the field `data`).
   * @param key The `Idempotency-Key` of this submission (the same one on every retry of it).
   * @returns The document registered.
   * @throws ApiError `403` (the supplier has to be created and the user cannot), `409` (duplicate), `413`, `415`, `422`, `429`.
   */
  async createPassive(groupId: string, file: File, data: PassiveCreateData, key: string): Promise<DocumentDetail> {
    const body = new FormData();
    body.append('file', file, file.name);
    body.append('data', JSON.stringify(data));
    const response = await firstValueFrom(
      this.http.post<ApiData<DocumentDetail>>(`${this.baseUrl(groupId)}/passive`, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }),
    );
    return response.data;
  }

  /**
   * Changes the matches and the stock of a passive invoice (`PUT …/passive/{id}`, `If-Match`).
   * The lines not named in `matches` become free again.
   */
  async updatePassive(groupId: string, documentId: string, etag: string | null, choices: PassiveChoices): Promise<void> {
    await firstValueFrom(this.http.put(`${this.baseUrl(groupId)}/passive/${encodeURIComponent(documentId)}`, choices, { headers: ifMatch(etag) }));
  }

  /**
   * Exports a supplier order to the Logista file (`POST …/{id}/logista-export`, no body). The first
   * export marks the order as downloaded, so the page reads it again after it.
   *
   * @returns The file and the positions (from 1) of the lines left out because they have no code.
   * @throws ApiError `409` (not a supplier order), `412`, `422` (no line has a code), `429`.
   */
  async logistaExport(groupId: string, documentId: string): Promise<LogistaFile> {
    const response = await firstValueFrom(
      this.http.post(`${this.baseUrl(groupId)}/${encodeURIComponent(documentId)}/logista-export`, null, { responseType: 'blob', observe: 'response' }),
    );
    return { blob: response.body as Blob, fileName: fileNameOf(response.headers.get('Content-Disposition')), skipped: skippedLinesOf(response.headers.get('X-Skipped-Lines')) };
  }

  /**
   * Loads the goods of a supplier order into the warehouse (`POST …/{id}/stock-load`, `If-Match`).
   *
   * @param body The storage and the rule; what is left out the server chooses.
   * @param key The `Idempotency-Key` (the same one on every retry of the same body).
   * @throws ApiError `403` (module off), `409` (already loaded), `412`, `422`, `429`.
   */
  async stockLoad(groupId: string, documentId: string, etag: string | null, body: StockLoadBody, key: string): Promise<void> {
    const headers = ifMatch(etag).set('Idempotency-Key', key);
    await firstValueFrom(this.http.post(`${this.baseUrl(groupId)}/${encodeURIComponent(documentId)}/stock-load`, body, { headers }));
  }

  private async post(groupId: string, documentId: string, action: string, etag: string | null): Promise<void> {
    await firstValueFrom(this.http.post(`${this.baseUrl(groupId)}/${encodeURIComponent(documentId)}/${action}`, null, { headers: ifMatch(etag) }));
  }

  private async download(url: string, params?: Readonly<Record<string, string>>): Promise<Download> {
    const response = await firstValueFrom(this.http.get(url, { ...(params === undefined ? {} : { params }), responseType: 'blob', observe: 'response' }));
    return { blob: response.body as Blob, fileName: fileNameOf(response.headers.get('Content-Disposition')) };
  }
}

function ifMatch(etag: string | null): HttpHeaders {
  return etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag });
}
