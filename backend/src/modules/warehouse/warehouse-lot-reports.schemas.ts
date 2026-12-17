import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { lotCode } from '../product-lots/product-lots.schemas.ts';
import { WAREHOUSE_MAX_LIMIT, serialNumber, storageNeedsPlace } from './warehouse.schemas.ts';

/** The URL segment of the stock by lot under `/groups/{groupId}` (step LT4); with the suffix `.csv` or `.xlsx` it is the export. */
export const WAREHOUSE_LOTS_STOCK_SEGMENT = 'warehouse/lots/stock';

/** The URL segment of the lots that expire soon under `/groups/{groupId}`. */
export const WAREHOUSE_LOTS_EXPIRING_SEGMENT = 'warehouse/lots/expiring';

/** The URL segment of the serial numbers in stock under `/groups/{groupId}`. */
export const WAREHOUSE_SERIALS_SEGMENT = 'warehouse/serials';

/** The URL segment of the traceability of a lot or of a serial number under `/groups/{groupId}`. */
export const WAREHOUSE_TRACEABILITY_SEGMENT = 'warehouse/traceability';

/** Default size of a page of the reports by lot and by serial number. */
export const LOT_REPORTS_DEFAULT_LIMIT = 50;

/** How far ahead, in days, the date of the lots that expire may be (two years). */
export const EXPIRING_MAX_DAYS = 731;

/** The paging parameters of a page of these reports: `limit` (1 to {@link WAREHOUSE_MAX_LIMIT}) and the opaque `cursor`. */
const paging = { limit: optional(integerString({ min: 1, max: WAREHOUSE_MAX_LIMIT })), cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })) };

const flag = () => optional(enumOf(['true', 'false'] as const));

/** The place, the storage, the product and the category a report is narrowed to; a storage needs its point of sale. */
const where = { placeId: optional(objectId()), storageId: optional(objectId()), productId: optional(objectId()), categoryId: optional(objectId()) };

const lotsStockFilters = { ...where, expiringBefore: optional(isoDate()), expired: flag(), includeZero: flag() };

/** Query of `GET /v1/groups/{groupId}/warehouse/lots/stock`. */
export const lotsStockQuery = refine(object({ ...lotsStockFilters, ...paging }), storageNeedsPlace, 'incorrect');

/** Validated query of the stock by lot. */
export type LotsStockQuery = Infer<typeof lotsStockQuery>;

/** Query of the export of the stock by lot: the filters, no pagination. */
export const lotsStockFiltersQuery = refine(object(lotsStockFilters), storageNeedsPlace, 'incorrect');

/** The filters of the stock by lot after validation. */
export type LotsStockFilters = Infer<typeof lotsStockFiltersQuery>;

const expiringFilters = { ...where, before: isoDate() };

/** Query of `GET /v1/groups/{groupId}/warehouse/lots/expiring`: `before` is required. */
export const lotsExpiringQuery = refine(object({ ...expiringFilters, ...paging }), storageNeedsPlace, 'incorrect');

/** Validated query of the lots that expire. */
export type LotsExpiringQuery = Infer<typeof lotsExpiringQuery>;

/** Query of the export of the lots that expire. */
export const lotsExpiringFiltersQuery = refine(object(expiringFilters), storageNeedsPlace, 'incorrect');

/** The filters of the lots that expire after validation. */
export type LotsExpiringFilters = Infer<typeof lotsExpiringFiltersQuery>;

const serialsFilters = { ...where, number: optional(serialNumber()) };

/** Query of `GET /v1/groups/{groupId}/warehouse/serials`. */
export const serialsQuery = refine(object({ ...serialsFilters, ...paging }), storageNeedsPlace, 'incorrect');

/** Validated query of the serial numbers in stock. */
export type SerialsQuery = Infer<typeof serialsQuery>;

/** Query of the export of the serial numbers in stock. */
export const serialsFiltersQuery = refine(object(serialsFilters), storageNeedsPlace, 'incorrect');

/** The filters of the serial numbers in stock after validation. */
export type SerialsFilters = Infer<typeof serialsFiltersQuery>;

const traceabilityFilters = { productId: optional(objectId()), lotId: optional(objectId()), lotCode: optional(lotCode()), serial: optional(serialNumber()) };

/** Exactly one way to name what is traced: a lot of a product by its id (`productId` and `lotId`), by its code (`productId` and `lotCode`), or a serial number (`serial`, with `productId` to narrow it). Anything else is `incorrect`. */
const oneMode = (value: { readonly productId?: unknown; readonly lotId?: unknown; readonly lotCode?: unknown; readonly serial?: unknown }): string[] => {
  const byId = value.lotId !== undefined;
  const byCode = value.lotCode !== undefined;
  const bySerial = value.serial !== undefined;
  const modes = Number(byId) + Number(byCode) + Number(bySerial);
  return modes === 1 && (bySerial || value.productId !== undefined) ? [] : ['productId'];
};

/** Query of `GET /v1/groups/{groupId}/warehouse/traceability`. */
export const traceabilityQuery = refine(object({ ...traceabilityFilters, ...paging }), oneMode, 'incorrect');

/** Validated query of the traceability. */
export type TraceabilityQuery = Infer<typeof traceabilityQuery>;

/** Query of the export of the traceability: the filters, no pagination. */
export const traceabilityFiltersQuery = refine(object(traceabilityFilters), oneMode, 'incorrect');

/** The filters of the traceability after validation. */
export type TraceabilityFilters = Infer<typeof traceabilityFiltersQuery>;
