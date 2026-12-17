import { addDays, isDay } from '../documents/documents-query';
import { OBJECT_ID } from '../documents/documents.types';
import { LotReportPath } from './tracking-api';

/** The four reports of the lots and serial numbers (`doc/API.md`, passo LT4), by the segment of their page. */
export const LOT_REPORTS = ['lots-stock', 'lots-expiring', 'serials', 'traceability'] as const;

/** One of the four reports. */
export type LotReport = (typeof LOT_REPORTS)[number];

/** The path of the server route of each report. */
export const LOT_REPORT_PATHS: Readonly<Record<LotReport, LotReportPath>> = {
  'lots-stock': 'lots/stock',
  'lots-expiring': 'lots/expiring',
  serials: 'serials',
  traceability: 'traceability',
};

/** Page sizes the reports offer (the server takes at most 200). */
export const LOT_REPORT_PAGE_SIZES = [25, 50, 100, 200] as const;

/** Days from today the "expiring" report looks ahead when no date is chosen. */
export const DEFAULT_EXPIRING_DAYS = 30;

/** Longest text a lot code, a serial number or a lot filter takes. */
const MAX_TEXT = 64;

/** A product as the reports name it. */
export interface ReportProduct {
  readonly id: string;
  readonly code: string | null;
  readonly name: string | null;
}

/** A point of sale or a storage as the reports name it. */
export interface ReportNamed {
  readonly id: string;
  readonly name: string | null;
}

/** A lot as the reports name it. */
export interface ReportLot {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD` or `null`. */
  readonly expiry: string | null;
}

/** A row of the stock by lot: `lot` is `null` for the part of the stock that belongs to no lot. */
export interface LotStockRow {
  readonly product: ReportProduct;
  readonly place: ReportNamed;
  readonly storage: ReportNamed;
  readonly lot: ReportLot | null;
  readonly quantity: number;
  readonly expired: boolean;
}

/** A row of the expiring lots: the lot with its total and the storages that hold it. */
export interface ExpiringLotRow {
  readonly product: ReportProduct;
  readonly lot: ReportLot;
  readonly expired: boolean;
  readonly total: number;
  readonly storages: readonly { readonly place: ReportNamed; readonly storage: ReportNamed; readonly quantity: number }[];
}

/** A serial number in stock. */
export interface SerialStockRow {
  readonly product: ReportProduct;
  readonly place: ReportNamed;
  readonly storage: ReportNamed;
  readonly number: string;
  readonly insertDate: string | null;
}

/** What produced a movement of the traceability report. */
export interface TraceOrigin {
  readonly kind: 'sale' | 'document' | 'manual' | 'inventory' | 'legacy';
  readonly id: string | null;
  readonly number: string | null;
}

/** A record of a movement that moved the lot or the serial number searched for. */
export interface TraceRow {
  readonly movementId: string;
  readonly date: string | null;
  readonly type: string | null;
  readonly origin: TraceOrigin;
  readonly place: ReportNamed;
  readonly storage: ReportNamed;
  readonly product: ReportProduct;
  readonly lot: ReportLot | null;
  readonly quantity: number;
  readonly serials?: readonly string[];
}

/** The filters of a report as they are in the URL and in the request: text by name. */
export type LotReportFilters = Readonly<Record<string, string>>;

/** The names of the filters of each report. */
export const LOT_REPORT_FILTER_NAMES: Readonly<Record<LotReport, readonly string[]>> = {
  'lots-stock': ['placeId', 'storageId', 'productId', 'categoryId', 'expiringBefore', 'expired', 'includeZero'],
  'lots-expiring': ['before', 'placeId', 'storageId', 'productId', 'categoryId'],
  serials: ['placeId', 'storageId', 'productId', 'categoryId', 'number'],
  traceability: ['productId', 'lotId', 'lotCode', 'serial'],
};

const text = (value: string): boolean => value.length >= 1 && value.length <= MAX_TEXT;

const VALID: Readonly<Record<string, (value: string) => boolean>> = {
  placeId: (value) => OBJECT_ID.test(value),
  storageId: (value) => OBJECT_ID.test(value),
  productId: (value) => OBJECT_ID.test(value),
  categoryId: (value) => OBJECT_ID.test(value),
  lotId: (value) => OBJECT_ID.test(value),
  expiringBefore: isDay,
  before: isDay,
  expired: (value) => value === 'true' || value === 'false',
  includeZero: (value) => value === 'true',
  lotCode: (value) => text(value) && value === value.trim(),
  serial: (value) => text(value) && value === value.trim(),
  number: (value) => text(value) && value === value.trim(),
};

/**
 * The filters of a report that have a valid value (the others are dropped, never sent: the server answers `422`).
 *
 * @param report Which report.
 * @param raw The query parameters of the URL.
 */
export function validLotReportFilters(report: LotReport, raw: Readonly<Record<string, string | undefined>>): LotReportFilters {
  const result: Record<string, string> = {};
  for (const name of LOT_REPORT_FILTER_NAMES[report]) {
    const value = raw[name];
    if (value !== undefined && VALID[name](value)) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * The day a report looks up to when none is chosen: a month from today (the server takes at most two years).
 *
 * @param today Today's day, `YYYY-MM-DD`.
 */
export function defaultExpiringBefore(today: string): string {
  return addDays(today, DEFAULT_EXPIRING_DAYS);
}

/**
 * The query of a report, once everything it needs is there.
 *
 * - the storage needs the point of sale;
 * - the expiring lots need the day they look up to (the default when none is chosen);
 * - the traceability asks for exactly one way: a product with a lot (id or code), or a serial number (the product is optional).
 *
 * @param report Which report.
 * @param filters The valid filters.
 * @param today Today's day, for the default of the expiring lots.
 * @returns The query, `null` while something required is missing (nothing is asked).
 */
export function lotReportRequest(report: LotReport, filters: LotReportFilters, today: string): Record<string, string> | null {
  const query: Record<string, string> = { ...filters };
  if (query['storageId'] !== undefined && query['placeId'] === undefined) {
    delete query['storageId'];
  }
  if (report === 'lots-expiring') {
    query['before'] ??= defaultExpiringBefore(today);
    return query;
  }
  if (report !== 'traceability') {
    return query;
  }
  const byLot = query['productId'] !== undefined && (query['lotId'] !== undefined) !== (query['lotCode'] !== undefined);
  const bySerial = query['serial'] !== undefined && query['lotId'] === undefined && query['lotCode'] === undefined;
  return byLot && query['serial'] === undefined ? query : bySerial ? query : null;
}
