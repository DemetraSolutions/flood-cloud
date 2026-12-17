/** The mode of the QR codes of a place: `static` (one fixed code per table) or `dynamic` (a new code for every bill, made by the till). */
export type TableQrMode = 'static' | 'dynamic';

/** A table with its fixed code. `url` is `null` while the place has no key; the key itself never reaches the backoffice. */
export interface TableQrRow {
  readonly roomId: string;
  readonly roomName: string;
  readonly tableId: string;
  readonly tableName: string;
  readonly url: string | null;
}

/** The state of the key of a place, as the server tells it. */
export interface TableQrKeyState {
  readonly keyState: 'ready' | 'missing';
  readonly createdAt: string | null;
  readonly rotatedAt: string | null;
}

/** What `GET …/table-qr/tables` answers in `data`. */
export interface TableQrData extends TableQrKeyState {
  readonly mode: TableQrMode;
  /** Whether Flood Pay and the payment by QR code are both on at the place. */
  readonly enabled: boolean;
  /** Static mode, and the secret of the key was once delivered to a till: the server advises a rotation. */
  readonly rotationAdvised: boolean;
  readonly tables: readonly TableQrRow[];
}

/** The whole answer of a page of the fixed codes. */
export interface TableQrPage {
  readonly data: TableQrData;
  readonly page: { readonly limit: number; readonly next: string | null };
}

/** The answer of a rotation. */
export interface TableQrRotation extends TableQrKeyState {
  /** Whether the till was told: `false` means it must be restarted or told by hand. */
  readonly storeNotified: boolean;
}

/** The answer of the reprint of one table. */
export interface TableQrRegeneration {
  readonly url: string;
  readonly storeNotified: boolean;
}

/** Page sizes the list offers (the server accepts up to 200). */
export const TABLE_QR_LIMITS: readonly number[] = [25, 50, 100, 200];

/**
 * A name that is safe as a file name: no accents, no path or reserved characters, no spaces.
 *
 * @param text A room or table name.
 */
export function fileSafe(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * The file name of the SVG of a table: `<room>_<table>.svg`, each part sanitized (`sala` and `tavolo` when nothing is left).
 *
 * @param row The table.
 */
export function qrFileName(row: Pick<TableQrRow, 'roomName' | 'tableName'>): string {
  return `${fileSafe(row.roomName) || 'sala'}_${fileSafe(row.tableName) || 'tavolo'}.svg`;
}
