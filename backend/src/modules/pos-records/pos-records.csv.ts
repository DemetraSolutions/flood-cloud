import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { csvCell } from '../diagnostics/diagnostics.csv.ts';
import { idOf, numberOf, textOf } from '../sales/sales.mapper.ts';

export { CSV_BOM } from '../diagnostics/diagnostics.csv.ts';

/** The columns of the CSV of the closures (step DOC10a), in order: the ones of the legacy file. */
export const CLOSURES_CSV_COLUMNS: readonly string[] = Object.freeze(['ID', 'DATA', 'IMPORTO', 'AZIENDA', 'PUNTO VENDITA', 'DISPOSITIVO', 'UTENTE']);

/** The fields of a closure the file reads. */
export const CLOSURES_CSV_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({ date: 1, companyId: 1, placeId: 1, userId: 1, 'settings.name': 1, amount: 1 });

/** The separator of the file (the Italian Excel), as the other exports. */
const SEPARATOR = ';';

/** `dd-mm-yyyy HH:MM:SS` in the Italian time zone, as the legacy file. */
const ITALY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** An amount as the Italian Excel reads it: two decimals with a comma, no thousands separator. It is made from a number, so it holds nothing a spreadsheet could run (a `-` is a sign). */
const AMOUNT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** The names a batch of closures needs from the rest of the group, by hexadecimal id. */
export interface ClosuresCsvNames {
  readonly companies: ReadonlyMap<string, string>;
  readonly places: ReadonlyMap<string, string>;
  readonly operators: ReadonlyMap<string, string>;
}

/** The ids of the companies and places a batch of closures names. */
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

/** The header line, with its line end. */
export function closuresCsvHeader(): string {
  return `${CLOSURES_CSV_COLUMNS.map(csvCell).join(SEPARATOR)}\r\n`;
}

/** The date of a closure in the Italian time zone, empty when it has none. */
function dateCell(at: unknown): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    return '';
  }
  const part = Object.fromEntries(ITALY.formatToParts(at).map((entry) => [entry.type, entry.value]));
  return `${part['day']!}-${part['month']!}-${part['year']!} ${part['hour']!}:${part['minute']!}:${part['second']!}`;
}

/**
 * The lines of some closures, each with its line end (CRLF) and as many cells as the header. The amount is the one of the day as the printer reported it, rounded to whole cents (a stored value that is not a number is `0,00`). Every text cell goes through `csvCell`
 * (a cell that could be read as a formula gets a leading apostrophe); the amount is made from a number.
 *
 * @param closures The closures, read with {@link CLOSURES_CSV_PROJECTION}.
 * @param names The names of the companies, places and operators they reference.
 */
export function closuresCsvLines(closures: readonly Document[], names: ClosuresCsvNames): string {
  const named = (map: ReadonlyMap<string, string>, raw: unknown): string => {
    const id = idOf(raw);
    return csvCell((id === null ? undefined : map.get(id)) ?? '');
  };
  return closures
    .map((closure) => {
      const cents = Math.round((numberOf(closure['amount']) ?? 0) * 100);
      const settings = closure['settings'] as Document | null | undefined;
      return [
        csvCell(idOf(closure['_id']) ?? ''),
        dateCell(closure['date']),
        AMOUNT.format(cents / 100 + 0),
        named(names.companies, closure['companyId']),
        named(names.places, closure['placeId']),
        csvCell(textOf(typeof settings === 'object' && settings !== null ? settings['name'] : undefined) ?? ''),
        named(names.operators, closure['userId']),
      ].join(SEPARATOR) + '\r\n';
    })
    .join('');
}
