/** The supplier a proposal is ordered from, with what the supplier calls the article and its price list's price. */
export interface ProposedSupplier {
  readonly contactId: string;
  readonly name: string | null;
  readonly code: string | null;
  readonly articleName: string | null;
  /** Price in the unit of load, `null` when the price list has none. */
  readonly price: number | null;
  readonly discount1: number | null;
  readonly discount2: number | null;
  readonly discount3: number | null;
}

/** A product below its minimum stock (`GET …/warehouse/reorder-proposals`). */
export interface ReorderRow {
  readonly productId: string;
  readonly code: string | null;
  readonly name: string | null;
  readonly barcode: string | null;
  readonly measureLoad: string | null;
  readonly stock: number;
  readonly min: number;
  readonly max: number | null;
  /** What to order, in the unit of load. */
  readonly quantity: number;
  /** `null` for a product with no supplier. */
  readonly supplier: ProposedSupplier | null;
}

/** The rows of one supplier on a page (the ones with no supplier come together, last). */
export interface ReorderGroup {
  /** The contact id of the supplier, `null` for the products with none. */
  readonly supplierId: string | null;
  readonly name: string | null;
  readonly rows: readonly ReorderRow[];
}

/**
 * The order the server made (`POST …/reorder-proposals/orders`: `201`, or `200` when the same request is sent again), as
 * far as the page needs it. It is the document created, which is read at `…/documents/{id}`.
 */
export interface CreatedOrder {
  readonly id: string;
  readonly number: number | null;
  /** The number as it is printed (with the section), `null` when the order has none. */
  readonly displayNumber: string | null;
}

/** Most decimals of a quantity, and its largest value, as the documents accept them. */
const QUANTITY = /^\d{1,9}(\.\d{1,6})?$/;

/**
 * Groups consecutive rows by supplier, keeping the order the server gave (suppliers by name, the products with none last).
 *
 * @param rows The rows of a page.
 */
export function groupBySupplier(rows: readonly ReorderRow[]): ReorderGroup[] {
  const groups: { supplierId: string | null; name: string | null; rows: ReorderRow[] }[] = [];
  for (const row of rows) {
    const supplierId = row.supplier?.contactId ?? null;
    const last = groups.at(-1);
    if (last !== undefined && last.supplierId === supplierId) {
      last.rows.push(row);
    } else {
      groups.push({ supplierId, name: row.supplier?.name ?? null, rows: [row] });
    }
  }
  return groups;
}

/**
 * The quantity typed for an order line: more than zero, six decimals at most (a comma is a decimal point).
 *
 * @param text What the user typed.
 * @returns The number, `undefined` when it is not an acceptable quantity.
 */
export function parseOrderQuantity(text: string): number | undefined {
  const value = text.trim().replace(',', '.');
  if (!QUANTITY.test(value)) {
    return undefined;
  }
  const quantity = Number(value);
  return quantity > 0 ? quantity : undefined;
}

/**
 * The text of a quantity in a field (a comma for the decimals).
 *
 * @param quantity A number.
 */
export function quantityText(quantity: number): string {
  return String(quantity).replace('.', ',');
}
