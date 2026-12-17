import { HIDDEN_CHARACTERS, enumOf, object, objectId, optional, string, transform } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { scanQuery } from '../products/products.scan.schemas.ts';

const NO_HIDDEN = new RegExp(`^[^${HIDDEN_CHARACTERS.source.slice(1, -1)}]+$`);

/** A flag in a query string: the text `true` or `false`. */
const flag = () => transform(enumOf(['true', 'false']), (value) => value === 'true', 'enum');

/** Path parameters of the routes on the lots and the serial numbers of one product (the builder has already checked that it is an id). */
export const storeTrackingParams = object({ productId: objectId() }, { allowUnknown: true });

/** Query of `GET /v1/store-context/catalog/products/{productId}/lots`: `includeEmpty=true` also lists the lots with no stock in the storages of the place. Nothing else. */
export const storeLotsQuery = object({ includeEmpty: optional(flag()) });

/** The validated query of the lots of a product for a store. */
export type StoreLotsQuery = Infer<typeof storeLotsQuery>;

/** Query of `GET /v1/store-context/catalog/products/{productId}/serials`: `number`, the exact serial number to look for (Unicode normal form C, 1 to 64 characters, no control character). Nothing else. */
export const storeSerialsQuery = object({ number: optional(string({ min: 1, max: 64, trim: true, pattern: NO_HIDDEN })) });

/** The validated query of the serial numbers of a product for a store. */
export type StoreSerialsQuery = Infer<typeof storeSerialsQuery>;

/** Query of `GET /v1/store-context/catalog/scan`: the same `code` as the scan of the backoffice (`GET /v1/groups/{groupId}/products/scan`). */
export const storeScanQuery = scanQuery;

/** The validated query of the scan of a store. */
export type StoreScanQuery = Infer<typeof storeScanQuery>;
