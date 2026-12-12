import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Download, fileNameOf } from '../../../features/documents/documents-api';

/** The format of a file offered by the export menu. */
export type ExportFormat = 'csv' | 'xlsx';

/** One entry of the export menu: what it says and how to get the file. */
export interface ExportChoice {
  /** Stable identifier of the entry. */
  readonly id: string;
  /** Dictionary key of the text of the entry. */
  readonly label: string;
  /** Name of the file when the server proposes none. */
  readonly fallbackName: string;
  /** Asks the server for the file. */
  readonly request: () => Promise<Download>;
}

/**
 * Downloads a file with a `GET` and reads the name the server proposes.
 *
 * @param http The HTTP client.
 * @param url Address of the file.
 * @param params Query parameters (filters of the page, never `limit` or `cursor`).
 * @returns The file and its proposed name (`null` when none).
 * @throws ApiError When the request fails (`409`/`413` too many rows, `422`, `429`…).
 */
export async function getFile(
  http: HttpClient,
  url: string,
  params?: Readonly<Record<string, string>>,
): Promise<Download> {
  const response = await firstValueFrom(
    http.get(url, { ...(params === undefined ? {} : { params }), responseType: 'blob', observe: 'response' }),
  );
  return { blob: response.body as Blob, fileName: fileNameOf(response.headers.get('Content-Disposition')) };
}

/**
 * The two entries "CSV" and "Excel (XLSX)" of a report that has a twin route for each format.
 *
 * @param request Asks the server for the file in a format.
 * @param baseName Name of the files without the extension, used when the server proposes none.
 * @returns The entries, CSV first.
 */
export function formatChoices(
  request: (format: ExportFormat) => Promise<Download>,
  baseName: string,
): ExportChoice[] {
  return [
    { id: 'csv', label: 'SHARED.EXPORT.CSV', fallbackName: `${baseName}.csv`, request: () => request('csv') },
    { id: 'xlsx', label: 'SHARED.EXPORT.XLSX', fallbackName: `${baseName}.xlsx`, request: () => request('xlsx') },
  ];
}
