/** Path segment of the lots under `/v1/groups/{groupId}/products/{productId}`. */
export const LOTS_SEGMENT = 'lots';

/** Most active lots a product can have (the server refuses the next one with `lotLimitReached`). */
export const LOT_LIMIT = 100;

/** Longest code of a lot and longest barcode, as the server accepts them. */
export const LOT_FIELD_LIMITS = Object.freeze({ code: 50, barcode: 64 });

/** The stock of a lot (or the part of the stock without a lot) in one storage. */
export interface LotStock {
  readonly placeId: string;
  readonly storageId: string;
  readonly quantity: number;
}

/** A lot of a product as the server returns it. */
export interface Lot {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD`, `null` for none. */
  readonly expiry: string | null;
  readonly supplierId: string | null;
  /** The barcode printed on the label of the lot, `null` for none. */
  readonly barcode: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  /** Stock by storage: only for a caller who also reads the warehouse. */
  readonly stock?: readonly LotStock[];
}

/** The answer of the list of lots: the lots, the part without a lot (with `warehouse:read` only) and the version of the product. */
export interface LotList {
  readonly lots: readonly Lot[];
  /** `null` when the caller cannot read the warehouse. */
  readonly unassigned: readonly LotStock[] | null;
  /** Version of the product (`If-Match` of the next write). */
  readonly etag: string | null;
}

/** What a write of a lot returns: the lot (none for a deletion) and the new version of the product. */
export interface LotWrite {
  readonly lot: Lot | null;
  readonly etag: string | null;
}

/** The body of a creation or a modification of a lot. */
export interface LotBody {
  readonly code?: string;
  readonly expiry?: string | null;
  readonly supplierId?: string | null;
  readonly barcode?: string | null;
  readonly generateBarcode?: true;
}

/** A matricola in stock, as the list of serials returns it. */
export interface Serial {
  readonly number: string;
  readonly placeId: string;
  readonly storageId: string;
  /** When it entered the stock (ISO 8601), `null` when unknown. */
  readonly since: string | null;
}
