import type { Document } from 'mongodb';
import { decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import { listOf, numberOf, objectOf, textOf } from '../sales/sales.mapper.ts';
import { dateCell, namedCell } from './pos-records.csv.ts';
import type { ClosuresCsvNames } from './pos-records.csv.ts';
import { SHIFT_DETAIL_PROJECTION, moneyOf, movementTypeOf, shiftRow } from './pos-records.mapper.ts';
import { CASH_DENOMINATIONS } from './pos-records.kinds.ts';

/**
 * The tables of the export of the cash shifts (the "distinte" of the cash drawer): the shifts, with the pieces counted for each denomination, and their cash movements. Both are made from the same stored shifts, read in the same batches, so the CSV of
 * either table and the two worksheets of the XLSX show the same shifts.
 *
 * @module
 */

/** The fields the export reads: the ones of the detail of a shift (the movements whole, the cash counted by denomination). */
export const SHIFT_EXPORT_PROJECTION: Readonly<Record<string, 1>> = SHIFT_DETAIL_PROJECTION;

/** The name of the worksheet of the shifts. */
export const SHIFTS_SHEET = 'Distinte';

/** The name of the worksheet of the cash movements. */
export const MOVEMENTS_SHEET = 'Movimenti';

const MONEY = decimalFormat(2);

/** The columns of the table of the shifts: the figures of the drawer, where and who, then how many pieces of each denomination were counted at the end (`Taglio 500,00` … `Taglio 0,01`). */
export const SHIFTS_COLUMNS: readonly ExportColumn[] = Object.freeze([
  { header: 'ID' },
  { header: 'Data inizio' },
  { header: 'Data fine' },
  { header: 'Cassa iniziale', format: MONEY },
  { header: 'Cassa attuale', format: MONEY },
  { header: 'Cassa finale', format: MONEY },
  { header: 'Uscite', format: MONEY },
  { header: 'Entrate', format: MONEY },
  { header: 'Azienda' },
  { header: 'Punto vendita' },
  { header: 'Dispositivo' },
  { header: 'Utente' },
  ...CASH_DENOMINATIONS.map((key) => ({ header: `Taglio ${MONEY(Number(key))}`, format: decimalFormat(0) })),
]);

/** The columns of the table of the cash movements: the shift each belongs to, then the movement. */
export const MOVEMENTS_COLUMNS: readonly ExportColumn[] = Object.freeze([
  { header: 'ID distinta' },
  { header: 'Data inizio distinta' },
  { header: 'Punto vendita' },
  { header: 'Utente' },
  { header: 'Data movimento' },
  { header: 'Descrizione' },
  { header: 'Tipo' },
  { header: 'Importo', format: MONEY },
]);

/** What the type of a movement is called in the file (anything but an entry or an exit is "Altro"). */
const TYPE_TEXT = { entry: 'Entrata', exit: 'Uscita', other: 'Altro' } as const;

/**
 * The rows of the table of the shifts. The pieces counted of a denomination are a number (`0` when the till wrote none for it), or empty for every denomination when the shift has no count (it is not closed).
 *
 * @param shifts The shifts, read with {@link SHIFT_EXPORT_PROJECTION}.
 * @param names The names of the companies, places and operators they reference.
 */
export function shiftsRows(shifts: readonly Document[], names: ClosuresCsvNames): ExportRow[] {
  return shifts.map((shift) => {
    const row = shiftRow(shift, names.operators);
    const counted = objectOf(shift['cashDetails']);
    return [
      row.id,
      dateCell(shift['start']),
      dateCell(shift['end']),
      row.startCashFound,
      row.cashFound,
      row.endCashFound,
      row.exits,
      row.entries,
      namedCell(names.companies, shift['companyId']),
      namedCell(names.places, shift['placeId']),
      row.cashDesk?.name ?? '',
      row.operator?.name ?? '',
      ...CASH_DENOMINATIONS.map((key) => (counted === null ? '' : Math.max(0, Math.round(numberOf(counted[key]) ?? 0)))),
    ];
  });
}

/**
 * The rows of the table of the cash movements of some shifts, a row for each movement, shift after shift (the order of the shifts and, inside each, the one the till wrote). A movement with a type the till does not write is "Altro"; a shift with no movement gives no row.
 *
 * @param shifts The shifts, read with {@link SHIFT_EXPORT_PROJECTION}.
 * @param names The names of the places and operators they reference.
 */
export function shiftMovementsRows(shifts: readonly Document[], names: ClosuresCsvNames): ExportRow[] {
  return shifts.flatMap((shift) => {
    const row = shiftRow(shift, names.operators);
    return listOf(shift['details']).map((entry): ExportRow => {
      const movement = objectOf(entry);
      return [
        row.id,
        dateCell(shift['start']),
        namedCell(names.places, shift['placeId']),
        row.operator?.name ?? '',
        dateCell(movement?.['date']),
        textOf(movement?.['description'], 200) ?? '',
        TYPE_TEXT[movementTypeOf(movement?.['type']) ?? 'other'],
        moneyOf(movement?.['value']),
      ];
    });
  });
}
