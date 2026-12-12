import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { csvHeaderOf, csvLinesOf, decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import { idOf, numberOf, textOf } from '../sales/sales.mapper.ts';

/** The columns of the CSV of the closures (step DOC10a), in order: the ones of the legacy file. */
export const CLOSURES_CSV_COLUMNS: readonly string[] = Object.freeze(['ID', 'DATA', 'IMPORTO', 'AZIENDA', 'PUNTO VENDITA', 'DISPOSITIVO', 'UTENTE']);

/** The fields of a closure the file reads. */
export const CLOSURES_CSV_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ date: 1, companyId: 1, placeId: 1, userId: 1, 'settings.name': 1, amount: 1 });

/** `dd-mm-yyyy HH:MM:SS` in the Italian time zone, as the legacy file. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** The names a batch of closures needs from the rest of the group, by hexadecimal id. */
export interface ClosuresCsvNames {
  readonly companies: ReadonlyMap<string, string>;
  readonly places: ReadonlyMap<string, string>;
  readonly operators: ReadonlyMap<string, string>;
}

/** The ids of the companies and places a batch of records (closures, shifts) names. */
export function closuresReferencedIds(closures: readonly Document[]): { readonly companies: ObjectId[]; readonly places: ObjectId[] } {
  const unique = (field: string): ObjectId[] => {
    const found = new Map<string, ObjectId>();
    for (const closure of closures) {
      const id = idOf(closure[field]);
      if (id !== null) {
        found.set(id, ObjectId.createFromHexString(id));
      }
    }
    return [...found.values()];
  };
  return { companies: unique('companyId'), places: unique('placeId') };
}

/** The date of a record in the Italian time zone (`dd-mm-yyyy HH:MM:SS`), empty when it has none. */
export function dateCell(at: unknown): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    return '';
  }
  const part = Object.fromEntries(ITALY.formatToParts(at).map((entry) => [entry.type, entry.value]));
  return `${part['day']!}-${part['month']!}-${part['year']!} ${part['hour']!}:${part['minute']!}:${part['second']!}`;
}

/** The name of a company, place or operator of a stored id, empty when it is not known. */
export function namedCell(map: ReadonlyMap<string, string>, raw: unknown): string {
  const id = idOf(raw);
  return (id === null ? undefined : map.get(id)) ?? '';
}

/** The columns of the table of the closures: the ones of the legacy file; the amount is a number, written in the CSV with two decimals and a comma. */
export const CLOSURES_COLUMNS: readonly ExportColumn[] = Object.freeze(CLOSURES_CSV_COLUMNS.map((header) => (header === 'IMPORTO' ? { header, format: decimalFormat(2) } : { header })));

/**
 * The rows of some closures, as many cells as columns. The amount is the one of the day as the printer reported it, rounded to whole cents (a stored value that is not a number is `0`).
 *
 * @param closures The closures, read with {@link CLOSURES_CSV_PROJECTION}.
 * @param names The names of the companies, places and operators they reference.
 */
export function closuresRows(closures: readonly Document[], names: ClosuresCsvNames): ExportRow[] {
  return closures.map((closure) => {
    const cents = Math.round((numberOf(closure['amount']) ?? 0) * 100);
    const settings = closure['settings'] as Document | null | undefined;
    return [
      idOf(closure['_id']) ?? '',
      dateCell(closure['date']),
      cents / 100 + 0,
      namedCell(names.companies, closure['companyId']),
      namedCell(names.places, closure['placeId']),
      textOf(typeof settings === 'object' && settings !== null ? settings['name'] : undefined) ?? '',
      namedCell(names.operators, closure['userId']),
    ];
  });
}

/** The header line of the CSV, with its line end. */
export function closuresCsvHeader(): string {
  return csvHeaderOf(CLOSURES_COLUMNS);
}

/** The lines of some closures, each with its line end (CRLF): {@link closuresRows} written as CSV. */
export function closuresCsvLines(closures: readonly Document[], names: ClosuresCsvNames): string {
  return csvLinesOf(CLOSURES_COLUMNS, closuresRows(closures, names));
}
