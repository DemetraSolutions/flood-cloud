import { isDay, parseDecimal } from './editor/editor-model';
import { isLotTracked, ProductTracking, serialsIssue, serialsOf } from './lot-serials';

/** The choice of the lot of a line that asks for a new lot. */
export const NEW_LOT = '__new';

/** Longest code of a lot (the server refuses more). */
export const MAX_LOT_CODE = 50;

/** A line of a document whose goods go into the warehouse and whose product is tracked. */
export interface StockLine {
  /** The position of the line in the document (`index` of the request). */
  readonly index: number;
  /** What the line is called. */
  readonly name: string;
  /** The quantity of the line. */
  readonly quantity: number;
  /** How the product is tracked, and its lots. */
  readonly tracking: ProductTracking;
  /** The goods leave the warehouse (a credit note of a supplier): a lot may be left out (the warehouse chooses) and a new lot makes no sense. */
  readonly unload?: boolean;
}

/** What the user typed for a line: the lot (an existing one or a new one) or the serial numbers. */
export interface StockEntry {
  /** The id of the lot chosen, {@link NEW_LOT} for a new one, `''` for none. */
  readonly choice: string;
  /** The quantity that goes to the lot chosen. */
  readonly quantity: string;
  /** The code of a new lot. */
  readonly code: string;
  /** The expiry (`YYYY-MM-DD`) of a new lot. */
  readonly expiry: string;
  /** The serial numbers, one for each piece. */
  readonly serials: readonly string[];
}

/** The entries of the lines, by position of the line in the document. */
export type StockEntries = Readonly<Record<number, StockEntry>>;

/** A line of the body of a load, as the server reads it. */
export interface StockLineBody {
  readonly index: number;
  readonly lots?: readonly { readonly lotId: string; readonly quantity: number }[];
  readonly newLot?: { readonly code: string; readonly expiry?: string };
  readonly serials?: readonly string[];
}

/**
 * The entry a line starts with: no lot chosen and the whole quantity.
 *
 * @param line The line.
 */
export function emptyEntry(line: StockLine): StockEntry {
  return { choice: '', quantity: String(line.quantity), code: '', expiry: '', serials: [] };
}

/**
 * What is missing or wrong in the entry of a line, as the name of an issue of the editor messages
 * (`lotRequired`, `serialsRequired`, `serialQuantity`, `required`, `incorrect`, `maxLength`, `tooMany`,
 * `expiryRequired`, `format`); `undefined` when it can be sent.
 *
 * @param line The line.
 * @param entry What the user typed for it.
 */
export function entryIssue(line: StockLine, entry: StockEntry): string | undefined {
  if (!isLotTracked(line.tracking.tracking)) {
    const serials = serialsOf(entry.serials);
    if (serials.length === 0) {
      return 'serialsRequired';
    }
    const issue = serialsIssue(serials);
    if (issue !== undefined) {
      return issue;
    }
    return serials.length === line.quantity ? undefined : 'serialQuantity';
  }
  if (entry.choice === '') {
    return line.unload === true ? undefined : 'lotRequired';
  }
  if (entry.choice === NEW_LOT) {
    const code = entry.code.trim();
    if (code === '') {
      return 'required';
    }
    if (code.length > MAX_LOT_CODE) {
      return 'maxLength';
    }
    if (entry.expiry === '') {
      return line.tracking.tracking === 'lotExpiry' ? 'expiryRequired' : undefined;
    }
    return isDay(entry.expiry) ? undefined : 'format';
  }
  const quantity = parseDecimal(entry.quantity);
  return quantity === null || quantity <= 0 ? 'incorrect' : undefined;
}

/**
 * The first problem of the entries of the lines, by position of the line.
 *
 * @param lines The tracked lines.
 * @param entries What the user typed.
 * @returns The issue of every line that cannot be sent; empty when all can.
 */
export function entryIssues(lines: readonly StockLine[], entries: StockEntries): Readonly<Record<number, string>> {
  const issues: Record<number, string> = {};
  for (const line of lines) {
    const issue = entryIssue(line, entries[line.index] ?? emptyEntry(line));
    if (issue !== undefined) {
      issues[line.index] = issue;
    }
  }
  return issues;
}

/**
 * The lines of the body of a load: one for each tracked line, with the lot or the serial numbers.
 * Call it only when {@link entryIssues} is empty.
 *
 * @param lines The tracked lines.
 * @param entries What the user typed.
 */
export function stockLinesBody(lines: readonly StockLine[], entries: StockEntries): StockLineBody[] {
  return lines.flatMap((line) => {
    const entry = entries[line.index] ?? emptyEntry(line);
    if (isLotTracked(line.tracking.tracking) && entry.choice === '') {
      return [];
    }
    return [bodyOf(line, entry)];
  });
}

function bodyOf(line: StockLine, entry: StockEntry): StockLineBody {
  if (!isLotTracked(line.tracking.tracking)) {
    return { index: line.index, serials: serialsOf(entry.serials) };
  }
  if (entry.choice === NEW_LOT) {
    return { index: line.index, newLot: { code: entry.code.trim(), ...(entry.expiry === '' ? {} : { expiry: entry.expiry }) } };
  }
  return { index: line.index, lots: [{ lotId: entry.choice, quantity: parseDecimal(entry.quantity) as number }] };
}

/**
 * The position in the list of tracked lines of the line a server detail names (`lines.P.…`, with
 * the `data.` prefix of the registration of a passive invoice).
 *
 * @param field The `field` of an error detail.
 * @param sent The lines that were sent, in the order of the request.
 * @returns The `index` of the line, `null` when the detail names no line of the request.
 */
export function lineOfField(field: string, sent: readonly { readonly index: number }[]): number | null {
  const match = /^(?:data\.)?lines\.(\d+)\./.exec(field);
  return match === null ? null : (sent[Number(match[1])]?.index ?? null);
}

/**
 * The lines of a passive invoice whose goods are loaded (or unloaded) and whose matched product is tracked.
 *
 * @param lines The lines as the file (or the registered invoice) has them.
 * @param choices The product each line is matched to, by position of the line.
 * @param read How each product is tracked (`undefined` while it is not read).
 * @param unload The invoice is a credit note of the supplier: the goods leave the warehouse.
 */
export function passiveStockLines(
  lines: readonly { readonly index: number; readonly description: string; readonly quantity: number }[],
  choices: Readonly<Record<number, { readonly productId: string }>>,
  read: ReadonlyMap<string, ProductTracking> | undefined,
  unload: boolean,
): StockLine[] {
  return lines.flatMap((line) => {
    const productId = choices[line.index]?.productId;
    const info = productId === undefined ? undefined : read?.get(productId);
    return info === undefined || info.tracking === 'none' ? [] : [{ index: line.index, name: line.description === '' ? '—' : line.description, quantity: line.quantity, tracking: info, unload }];
  });
}
