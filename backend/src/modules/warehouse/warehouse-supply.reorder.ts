import type { Document, ObjectId } from 'mongodb';
import type { ListConfig } from '../../shared/http/list.ts';
import { QUANTITY_DECIMALS } from '../documents/documents.limits.ts';
import { idOf } from './warehouse.mapper.ts';
import { plainBarcodeRows } from '../products/products.barcodes.ts';
import { suppliersOf } from '../products/products.mapper.ts';
import type { SupplierView } from '../products/products.mapper.ts';
import { stockPath, titleExpression } from './warehouse-reports.expressions.ts';

/**
 * The proposal of what to reorder (`doc/Tasks.md` step MG7): the products of a storage whose stock is below their minimum, with the quantity to order and the supplier to order it from. The expressions the database evaluates and the functions that read their result.
 *
 * @module
 */

/** The sort key of a product that has no supplier: after every supplier (an id is made of digits and the letters `a` to `f`), so the products with none come last, as a group of their own. */
export const NO_SUPPLIER_KEY = '~';

/** The suppliers of a product as an aggregation expression: the stored list, or an empty one when it is not a list. */
const SUPPLIERS: Document = { $cond: [{ $isArray: '$suppliers' }, '$suppliers', []] };

/** The supplier a product is ordered from, as an aggregation expression: the favourite one, else the first. */
const PREFERRED: Document = { $ifNull: [{ $first: { $filter: { input: SUPPLIERS, cond: { $eq: ['$$this.favorite', true] } } } }, { $first: SUPPLIERS }] };

/** The id of the supplier a product is ordered from, as lower case text, or {@link NO_SUPPLIER_KEY}: the entries without an id count as none. */
export const supplierKeyExpression: Document = {
  $let: { vars: { id: { $toString: { $ifNull: [{ $getField: { field: 'id', input: PREFERRED } }, null] } } }, in: { $cond: [{ $eq: ['$$id', null] }, NO_SUPPLIER_KEY, { $toLower: '$$id' }] } },
};

/**
 * The list of the proposals: ordered by supplier, then by name in the language of the caller (then by id), as one key `<supplier>|<name>`; the products with no supplier last.
 *
 * @param language The language the names are ordered in.
 */
export function reorderListConfig(language: string): ListConfig {
  return { sorts: { supplier: { field: 'name', kind: 'string', expression: { $concat: [supplierKeyExpression, '|', titleExpression(language)] } } }, defaultSort: 'supplier', searchFields: [] };
}

/** The condition that keeps the products whose preferred supplier is this one. */
export const preferredSupplierCondition = (supplierId: ObjectId): Document => ({ $expr: { $eq: [supplierKeyExpression, supplierId.toHexString()] } });

/** The fields a proposal reads: the codes, the unit of load, the stock of the storage, the suppliers and the title. */
export function reorderProjection(placeId: ObjectId, storageId: ObjectId, language: string): Record<string, 1 | Document> {
  const path = stockPath(placeId, storageId);
  return {
    code: 1,
    'barcode.value': 1,
    'barcode.lotId': 1,
    measureLoad: 1,
    [`${path}.value`]: 1,
    [`${path}.min`]: 1,
    [`${path}.max`]: 1,
    suppliers: 1,
    title: titleExpression(language),
  };
}

/** The supplier of a proposal: who to order from, with the code and the name the supplier gives the article and the price and discounts of its price list. */
export interface ProposedSupplier {
  readonly contactId: string;
  /** The name of the contact; `null` when the contact is not found or has none. */
  readonly name: string | null;
  /** The code of the article for the supplier. */
  readonly code: string | null;
  /** The name of the article for the supplier. */
  readonly articleName: string | null;
  /** The price of the last price list of the supplier for the product, in the unit of load; `null` when it has none. */
  readonly price: number | null;
  readonly discount1: number | null;
  readonly discount2: number | null;
  readonly discount3: number | null;
}

/** A product to reorder. */
export interface ReorderRow {
  readonly productId: string;
  readonly code: string | null;
  readonly name: string | null;
  readonly barcode: string | null;
  readonly measureLoad: string | null;
  readonly stock: number;
  readonly min: number;
  readonly max: number | null;
  /** What to order, in the unit of load: up to the maximum when there is one above the minimum, else up to the minimum; never negative. */
  readonly quantity: number;
  /** The supplier to order from (the favourite one, else the first); `null` for a product with none, which the client shows as a group of its own. */
  readonly supplier: ProposedSupplier | null;
}

/** A finite number, `null` otherwise. */
const finite = (raw: unknown): number | null => (typeof raw === 'number' && Number.isFinite(raw) ? raw : null);

/** A number rounded to the decimals the stock keeps (the difference of two stocks must not show the error of the binary arithmetic). */
const rounded = (value: number): number => Math.round(value * 10 ** QUANTITY_DECIMALS) / 10 ** QUANTITY_DECIMALS;

/**
 * The quantity to order: up to the maximum when there is one above the minimum, else up to the minimum; never negative.
 *
 * @param stock The stock, in the unit of load.
 * @param min The minimum stock.
 * @param max The maximum stock, `null` when none is set.
 */
export function reorderQuantity(stock: number, min: number, max: number | null): number {
  const target = max !== null && max > min ? max : min;
  return Math.max(0, rounded(target - stock));
}

/** The supplier a product is ordered from, in the order the database used: the favourite one, else the first; the ones without an id do not count. */
export function preferredSupplierOf(raw: unknown): SupplierView | null {
  const all = suppliersOf(raw);
  return all.find((supplier) => supplier.favorite) ?? all[0] ?? null;
}

/** The ids of the suppliers the products of a page are ordered from, as `ObjectId`s are made by the caller: hexadecimal text. */
export function supplierIdsOf(products: readonly Document[]): string[] {
  return [...new Set(products.flatMap((product) => preferredSupplierOf(product['suppliers'])?.contactId ?? []))];
}

/**
 * A product the stock of a storage is below its minimum, as a proposal.
 *
 * @param product The stored product read with {@link reorderProjection}.
 * @param placeId The point of sale.
 * @param storageId The storage.
 * @param names The name of each supplier contact, by hexadecimal id.
 * @returns The row; `null` when the stock or the minimum is not a number (the condition of the query kept it out already).
 */
export function reorderRow(product: Document, placeId: ObjectId, storageId: ObjectId, names: ReadonlyMap<string, string>): ReorderRow | null {
  const entry = ((product['quantity'] as Document | undefined)?.[`__${placeId.toHexString()}`] as Document | undefined)?.[`__${storageId.toHexString()}`] as Document | undefined;
  const stock = finite(entry?.['value']);
  const min = finite(entry?.['min']);
  if (stock === null || min === null) {
    return null;
  }
  const max = finite(entry?.['max']);
  const supplier = preferredSupplierOf(product['suppliers']);
  const list = supplier?.priceLists.at(-1);
  // The first barcode of the product itself: the barcode of a lot (D-42) is not it.
  const first = (plainBarcodeRows(product['barcode'])[0] as Document | undefined)?.['value'];
  return {
    productId: idOf(product['_id'])!,
    code: typeof product['code'] === 'string' && product['code'] !== '' ? product['code'] : null,
    name: typeof product['title'] === 'string' && product['title'] !== '' ? product['title'] : null,
    barcode: typeof first === 'string' && first !== '' ? first : null,
    measureLoad: typeof product['measureLoad'] === 'string' && product['measureLoad'] !== '' ? product['measureLoad'] : null,
    stock,
    min,
    max,
    quantity: reorderQuantity(stock, min, max),
    supplier:
      supplier === null || supplier.contactId === null
        ? null
        : { contactId: supplier.contactId, name: names.get(supplier.contactId) ?? null, code: supplier.code, articleName: supplier.name, price: list?.price ?? null, discount1: list?.discount1 ?? null, discount2: list?.discount2 ?? null, discount3: list?.discount3 ?? null },
  };
}
