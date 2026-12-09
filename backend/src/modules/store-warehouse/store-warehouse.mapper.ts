import type { Document, ObjectId } from 'mongodb';
import type { MovementDetail, MovementLine, MovementRow } from '../warehouse/warehouse.mapper.ts';
import type { OperationResult } from '../warehouse/warehouse.operations.ts';
import { stockKey } from './store-warehouse.repository.ts';

/**
 * What the server of a point of sale sees of the warehouse (`doc/Store-API.md`, step MG8): quantities and ids, never a purchase price, a cost or anything about the supplier but its id.
 *
 * @module
 */

/** The stock of a product in one storage of the point of sale, in the unit of load. A number that is not a finite one (a historical anomaly) is `null`, never added to anything. */
export interface StoreStockEntry {
  readonly storageId: string;
  readonly quantity: number | null;
  /** The minimum stock; `null` when none is set. */
  readonly min: number | null;
  /** The maximum stock; `null` when none is set. */
  readonly max: number | null;
}

/** A product with its stock in the storages of the point of sale that have an entry for it. A storage with no entry holds none of the product (the stock is zero). */
export interface StoreStockItem {
  readonly productId: string;
  readonly storages: StoreStockEntry[];
}

/** A movement of the list as the store sees it: the row of the backoffice without the customer. */
export type StoreMovementRow = Omit<MovementRow, 'customerId'>;

/** A line of a movement as the store sees it: the product, the barcode and the quantities; no price, tax, discount or supplier list. */
export interface StoreMovementLine {
  readonly product: MovementLine['product'];
  readonly barcode: string | null;
  readonly quantity: number | null;
  /** The signed change of the stock, in the unit of load. */
  readonly value: number | null;
}

/** A movement with its lines as the store sees it. */
export type StoreMovementDetail = Omit<MovementDetail, 'customerId' | 'lines' | 'siblings' | 'author' | 'totalAmount'> & { readonly author: { readonly userId: string | null; readonly storeKeyId: string | null }; readonly lines: StoreMovementLine[]; readonly siblings?: StoreMovementRow[] };

/** What a write of an operation answers to a store. */
export interface StoreOperationResult {
  readonly operation: OperationResult['operation'];
  readonly movements: StoreMovementDetail[];
  readonly unchanged: boolean;
}

/** A stored number that is finite, `null` otherwise. */
const finiteOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null);

/**
 * The stock of a product in the storages of a point of sale: the storages it has an entry in, among the ones the point of sale has (an entry of a storage the point of sale no longer has is never shown), in the order of the storages of the point of sale.
 *
 * @param product A stored product with the `quantity` of the point of sale.
 * @param placeId The point of sale.
 * @param storageIds The storages of the point of sale.
 * @returns The item, `null` when the product has no entry in any of them.
 */
export function stockItem(product: Document, placeId: ObjectId, storageIds: readonly ObjectId[]): StoreStockItem | null {
  const quantity = product['quantity'] as Document | undefined;
  const place = (quantity?.[stockKey(placeId)] ?? {}) as Document;
  const storages = storageIds.flatMap((storageId): StoreStockEntry[] => {
    const entry: unknown = place[stockKey(storageId)];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return [];
    }
    const stored = entry as Document;
    return [{ storageId: storageId.toHexString(), quantity: finiteOf(stored['value']), min: finiteOf(stored['min']), max: finiteOf(stored['max']) }];
  });
  return storages.length === 0 ? null : { productId: (product['_id'] as ObjectId).toHexString(), storages };
}

/**
 * A movement of the list for a store.
 *
 * @param row The row of the backoffice.
 */
export function storeMovementRow(row: MovementRow): StoreMovementRow {
  const { customerId: _customerId, ...kept } = row;
  return kept;
}

/**
 * A movement with its lines for a store: no price, tax, discount, supplier list or supplier article code and name, no customer; the supplier is its id.
 *
 * @param detail The detail of the backoffice.
 */
export function storeMovementDetail(detail: MovementDetail): StoreMovementDetail {
  const { customerId: _customerId, totalAmount: _totalAmount, lines, siblings, author, ...kept } = detail;
  return {
    ...kept,
    // Never the name of the user: a store sees who wrote a movement by its ids only.
    author: { userId: author.userId, storeKeyId: author.storeKeyId },
    lines: lines.map((line) => ({ product: line.product, barcode: line.barcode, quantity: line.quantity, value: line.value })),
    ...(siblings === undefined ? {} : { siblings: siblings.map(storeMovementRow) }),
  };
}

/**
 * What an operation wrote, for a store.
 *
 * @param result The result of the service of the warehouse.
 */
export function storeOperationResult(result: OperationResult): StoreOperationResult {
  return { operation: result.operation, movements: result.movements.map(storeMovementDetail), unchanged: result.unchanged };
}
