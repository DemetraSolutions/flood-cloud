import { decimalFormat } from '../../shared/export/export-table.ts';
import type { ExportColumn, ExportRow } from '../../shared/export/export-table.ts';
import type { ExpiringRow, LotStockRow, SerialRow, TraceabilityRow } from './warehouse-lot-reports.service.ts';

/** A quantity of the CSV: up to six decimals with a comma. */
const QUANTITY = decimalFormat(0, 6);

const text = (header: string): ExportColumn => ({ header });
const quantityColumn = (header: string): ExportColumn => ({ header, format: QUANTITY });

const yesNo = (value: boolean): string => (value ? 'SI' : 'NO');

/** The columns of the table of the stock by lot. */
export const LOTS_STOCK_COLUMNS: readonly ExportColumn[] = Object.freeze([text('CODICE'), text('NOME'), text('PUNTO VENDITA'), text('DEPOSITO'), text('LOTTO'), text('SCADENZA'), quantityColumn('QUANTITA'), text('SCADUTO')]);

/** The columns of the table of the lots that expire: a row for each storage of a lot. */
export const LOTS_EXPIRING_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('SCADENZA'),
  text('CODICE'),
  text('NOME'),
  text('LOTTO'),
  text('PUNTO VENDITA'),
  text('DEPOSITO'),
  quantityColumn('QUANTITA'),
  quantityColumn('TOTALE LOTTO'),
  text('SCADUTO'),
]);

/** The columns of the table of the serial numbers in stock. */
export const SERIALS_COLUMNS: readonly ExportColumn[] = Object.freeze([text('CODICE'), text('NOME'), text('PUNTO VENDITA'), text('DEPOSITO'), text('MATRICOLA'), text('DATA CARICO')]);

/** The columns of the table of the traceability. */
export const TRACEABILITY_COLUMNS: readonly ExportColumn[] = Object.freeze([
  text('DATA'),
  text('TIPO'),
  text('ORIGINE'),
  text('NUMERO'),
  text('PUNTO VENDITA'),
  text('DEPOSITO'),
  text('CODICE'),
  text('NOME'),
  text('LOTTO'),
  text('SCADENZA'),
  quantityColumn('QUANTITA'),
  text('MATRICOLA'),
]);

/** The row of the table of the stock by lot (the part with no lot has no lot, no expiry and is never expired). */
export const lotStockExportRow = (row: LotStockRow): ExportRow => [
  row.product.code ?? '',
  row.product.name ?? '',
  row.place.name ?? '',
  row.storage.name ?? '',
  row.lot?.code ?? '',
  row.lot?.expiry ?? '',
  row.quantity,
  yesNo(row.expired),
];

/** The rows of the table of a lot that expires: one for each storage it is in. */
export const expiringExportRow = (row: ExpiringRow): ExportRow[] =>
  row.storages.map((storage) => [row.lot.expiry ?? '', row.product.code ?? '', row.product.name ?? '', row.lot.code, storage.place.name ?? '', storage.storage.name ?? '', storage.quantity, row.total, yesNo(row.expired)]);

/** The row of the table of the serial numbers. */
export const serialExportRow = (row: SerialRow): ExportRow => [row.product.code ?? '', row.product.name ?? '', row.place.name ?? '', row.storage.name ?? '', row.number, row.insertDate ?? ''];

/** The row of the table of the traceability. */
export const traceabilityExportRow = (row: TraceabilityRow): ExportRow => [
  row.date,
  row.type ?? '',
  row.origin.kind,
  row.origin.number ?? '',
  row.place?.name ?? '',
  row.storage?.name ?? '',
  row.product.code ?? '',
  row.product.name ?? '',
  row.lot?.code ?? '',
  row.lot?.expiry ?? '',
  row.quantity ?? '',
  row.serials.join(' '),
];
