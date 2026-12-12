import { csvHeaderOf, csvLinesOf } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { DeviceRowView } from './diagnostics.mapper.ts';

/** The columns of the table, in order: the ones of the legacy file, then the store key of the place. All of them are text (dates are texts in the Italian time zone). */
export const CSV_COLUMNS: readonly ExportColumn[] = Object.freeze(
  ['GRUPPO', 'AZIENDA', 'P.IVA', 'PUNTO VENDITA', 'DISPOSITIVO', 'TIPO', 'VERSIONE FLOOD', 'SERVER', 'SISTEMA', 'VERSIONE', 'MODELLO', 'ULT. DOWNLOAD', 'ULT. SESSIONE', 'CHIAVE NEGOZIO', 'ULT. USO CHIAVE', 'VERSIONE APP NEGOZIO'].map((header) => ({ header })),
);

export { CSV_BOM } from '../../shared/http/csv.ts';

/** `dd-mm-yyyy HH:MM:SS` in the Italian time zone, as the legacy file; empty for a missing date. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function dateCell(iso: string | null): string {
  if (iso === null) {
    return '';
  }
  const part = Object.fromEntries(ITALY.formatToParts(new Date(iso)).map((entry) => [entry.type, entry.value]));
  return `${part['day']!}-${part['month']!}-${part['year']!} ${part['hour']!}:${part['minute']!}:${part['second']!}`;
}

/** The header line of the CSV, with its line end. */
export function csvHeader(): string {
  return csvHeaderOf(CSV_COLUMNS);
}

/**
 * The rows of the table of the diagnostics. The VAT code of a company that is only digits gets the `_` prefix of the legacy file, so that Excel keeps its leading zeros (the same value is in the CSV and in the XLSX: there is one table).
 *
 * @param rows The rows of the diagnostics.
 */
export function deviceRows(rows: readonly DeviceRowView[]): ExportRow[] {
  return rows.map((row) => {
    const code = row.companyCode ?? '';
    return [
      row.groupName,
      row.companyName ?? '',
      /^\d+$/.test(code) ? `_${code}` : code,
      row.placeName,
      row.deviceName,
      row.deviceType ?? '',
      row.appVersion ?? '',
      row.server ? 'Sì' : 'No',
      row.platform ?? '',
      row.platformVersion ?? '',
      row.model ?? '',
      dateCell(row.lastDataDownload),
      dateCell(row.lastSession),
      row.storeKey.status === 'active' ? 'Attiva' : 'Nessuna',
      dateCell(row.storeKey.lastSeenAt),
      row.storeKey.appVersion ?? '',
    ];
  });
}

/**
 * The CSV lines of some rows, each with its line end (CRLF).
 *
 * @param rows The rows of the diagnostics.
 */
export function csvLines(rows: readonly DeviceRowView[]): string {
  return csvLinesOf(CSV_COLUMNS, deviceRows(rows));
}
