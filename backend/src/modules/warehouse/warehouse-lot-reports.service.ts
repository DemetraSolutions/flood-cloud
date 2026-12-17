import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { decodeCursorObject, malformedCursor } from '../../shared/http/list.ts';
import type { ExportRow } from '../../shared/export/export-table.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { romeDay } from '../documents/documents.xml.ts';
import type { ProductTrackingIndexGuard } from '../products/products.indexes.ts';
import { lotsOf } from '../products/products.tracking.ts';
import { decodeSalesCursor, encodeSalesCursor } from '../sales/sales.cursor.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { LOTS_EXPIRING_COLUMNS, LOTS_STOCK_COLUMNS, SERIALS_COLUMNS, TRACEABILITY_COLUMNS, expiringExportRow, lotStockExportRow, serialExportRow, traceabilityExportRow } from './warehouse-lot-reports.csv.ts';
import { lotMovementsCondition, serialMovementsCondition } from './warehouse-lot-reports.repository.ts';
import type { LotReportsRepository, TrackedProductsRequest } from './warehouse-lot-reports.repository.ts';
import { expiryDayOf, isExpired, lotEntriesOf, placesOf, serialEntriesOf } from './warehouse-lot-reports.rows.ts';
import type { LotStockEntry, SerialEntry } from './warehouse-lot-reports.rows.ts';
import { EXPIRING_MAX_DAYS, LOT_REPORTS_DEFAULT_LIMIT } from './warehouse-lot-reports.schemas.ts';
import type { LotsExpiringFilters, LotsExpiringQuery, LotsStockFilters, LotsStockQuery, SerialsFilters, SerialsQuery, TraceabilityFilters, TraceabilityQuery } from './warehouse-lot-reports.schemas.ts';
import type { ReportExport, ReportPage } from './warehouse-reports.service.ts';
import { MAX_REPORT_EXPORT_ROWS, REPORT_EXPORT_BATCH } from './warehouse-reports.service.ts';
import type { WarehouseReportsRepository } from './warehouse-reports.repository.ts';
import { movementsPerimeter } from './warehouse.filters.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';
import { idOf } from './warehouse.mapper.ts';

/** How many products one block of a report reads. */
export const LOT_REPORT_BLOCK = 200;

/** Most products one page of a report of lots or of serial numbers scans: a page that scans more stops, and the cursor goes on from there (the page may be short, or empty, and still have a `next`). */
export const MAX_SCANNED_PRODUCTS = 2000;

/** Most products the report of the lots that expire reads (it is sorted by expiry, so it reads them all): more is `413`, narrow the filters or the date. */
export const MAX_EXPIRING_PRODUCTS = 5000;

/** Most pages of an export of the stock by lot or of the serial numbers that are read: more is `413`. */
export const MAX_EXPORT_PAGES = 100;

/** The most rows of a product the cursor can skip: it skips all of them. */
const SKIP_ALL = 1_000_000;

/** A product of a row. */
export interface ReportProductView {
  readonly id: string;
  readonly code: string | null;
  readonly name: string | null;
}

/** A point of sale or a storage of a row, with its name (`null` when the copy has none). */
export interface NamedRef {
  readonly id: string;
  readonly name: string | null;
}

/** A lot of a row. */
export interface LotView {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD`, `null` for none. */
  readonly expiry: string | null;
}

/** A row of the stock by lot; `lot` is `null` for the part of the stock with no lot. */
export interface LotStockRow {
  readonly product: ReportProductView;
  readonly place: NamedRef;
  readonly storage: NamedRef;
  readonly lot: LotView | null;
  readonly quantity: number;
  readonly expired: boolean;
}

/** A lot that expires, with its stock in each storage and its total. */
export interface ExpiringRow {
  readonly product: ReportProductView;
  readonly lot: LotView;
  readonly expired: boolean;
  readonly total: number;
  readonly storages: readonly { readonly place: NamedRef; readonly storage: NamedRef; readonly quantity: number }[];
}

/** A serial number in stock. */
export interface SerialRow {
  readonly product: ReportProductView;
  readonly place: NamedRef;
  readonly storage: NamedRef;
  readonly number: string;
  readonly insertDate: string | null;
}

/** A movement of a lot or of a serial number. */
export interface TraceabilityRow {
  readonly movementId: string;
  /** ISO 8601 date and time (a movement with no valid date is never read). */
  readonly date: string;
  /** The type of the movement as stored: `L` (load), `D` (unload) and, for the kinds of the warehouse, `LC`, `DC`, `LT`, `DT`, `LP`, `DP`. */
  readonly type: string | null;
  readonly origin: { readonly kind: 'sale' | 'document' | 'manual' | 'inventory' | 'legacy'; readonly id: string | null; readonly number: string | null };
  readonly place: NamedRef | null;
  readonly storage: NamedRef | null;
  readonly product: ReportProductView;
  readonly lot: LotView | null;
  /** The signed change of the stock, in the unit of load. */
  readonly quantity: number | null;
  /** The serial number traced (only when the report is by serial number). */
  readonly serials: string[];
}

/** The reports by lot and by serial number of the warehouse (step LT4). */
export interface LotReportsService {
  /**
   * One page of the stock by lot of the tracked products, with the part with no lot of each storage when it is not zero.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`placeId` or `storageId` `incorrect`; `cursor`/`format`); `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  lotsStock(principal: AuthPrincipal, access: GroupAccess, query: LotsStockQuery): Promise<ReportPage<LotStockRow>>;
  /**
   * The same rows as a table for the CSV or the XLSX.
   *
   * @throws {AppError} As {@link LotReportsService.lotsStock}; `PAYLOAD_TOO_LARGE` above the limit of an export.
   */
  lotsStockExport(principal: AuthPrincipal, access: GroupAccess, filters: LotsStockFilters): Promise<ReportExport>;
  /**
   * One page of the lots that expire on or before a date and still have stock, the soonest first.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`before` `incorrect`: more than two years ahead; `cursor`/`format`); `PAYLOAD_TOO_LARGE` when the filters select more than {@link MAX_EXPIRING_PRODUCTS} products or more lots than an export holds.
   */
  lotsExpiring(principal: AuthPrincipal, access: GroupAccess, query: LotsExpiringQuery): Promise<ReportPage<ExpiringRow>>;
  /**
   * The same lots as a table.
   *
   * @throws {AppError} As {@link LotReportsService.lotsExpiring}.
   */
  lotsExpiringExport(principal: AuthPrincipal, access: GroupAccess, filters: LotsExpiringFilters): Promise<ReportExport>;
  /**
   * One page of the serial numbers in stock, by product and number.
   *
   * @throws {AppError} As {@link LotReportsService.lotsStock}.
   */
  serials(principal: AuthPrincipal, access: GroupAccess, query: SerialsQuery): Promise<ReportPage<SerialRow>>;
  /**
   * The same serial numbers as a table.
   *
   * @throws {AppError} As {@link LotReportsService.lotsStockExport}.
   */
  serialsExport(principal: AuthPrincipal, access: GroupAccess, filters: SerialsFilters): Promise<ReportExport>;
  /**
   * One page of the movements that carried a lot or a serial number, newest first. A lot named by its code is found among the **current** lots of the product (a code the product no longer has finds nothing); one named by its id is found for as long as the movements exist.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`); `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  traceability(principal: AuthPrincipal, access: GroupAccess, query: TraceabilityQuery): Promise<ReportPage<TraceabilityRow>>;
  /**
   * The same movements as a table: a row for each record traced.
   *
   * @throws {AppError} As {@link LotReportsService.traceability}; `PAYLOAD_TOO_LARGE` above the limit of an export.
   */
  traceabilityExport(principal: AuthPrincipal, access: GroupAccess, filters: TraceabilityFilters): Promise<ReportExport>;
}

/** Collaborators of {@link createLotReportsService}. */
export interface LotReportsDeps {
  readonly repository: LotReportsRepository;
  /** The points of sale of the group inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The user, for his language (the names of the products are shown in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** The names of the points of sale and of the storages. */
  readonly names: Pick<WarehouseReportsRepository, 'placeNames' | 'storageNames'>;
  /** Creates the indexes of the movements the traceability reads. */
  readonly indexes: WarehouseIndexGuard;
  /** Creates the indexes of the products the reports read (`lots.expiry`, `serials.number`, `tracking`). */
  readonly productIndexes: ProductTrackingIndexGuard;
  /** The clock, in epoch milliseconds. */
  readonly now: () => number;
  /** Limits of the reports (tests lower them). */
  readonly limits?: { readonly maxExportRows?: number; readonly batchRows?: number; readonly block?: number; readonly maxScanned?: number; readonly maxExpiringProducts?: number; readonly maxExportPages?: number };
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });

const DEFAULT_LANGUAGE = 'it';

const DAY_MS = 86_400_000;

/** Where a page of the stock by lot or of the serial numbers goes on from: the product, and how many of its rows were given already. */
interface Position {
  readonly from: ObjectId | null;
  readonly skip: number;
}

/** What a scan found: the rows (each with the position of its product and its place among the rows of the product), and where to go on when it stopped before the end. */
interface Scan<T> {
  readonly rows: readonly { readonly entry: T; readonly productId: ObjectId; readonly index: number }[];
  readonly resume: Position | null;
}

const encodePosition = (productId: ObjectId, skip: number): string => Buffer.from(JSON.stringify({ ver: 1, p: productId.toHexString(), n: skip })).toString('base64url');

/** Opens a cursor of the stock by lot or of the serial numbers. @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format`. */
function decodePosition(raw: string): Position {
  const cursor = decodeCursorObject(raw);
  const { ver, p, n } = cursor;
  if (Object.keys(cursor).sort().join() !== 'n,p,ver' || ver !== 1 || typeof p !== 'string' || !/^[0-9a-f]{24}$/.test(p) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > SKIP_ALL) {
    throw malformedCursor();
  }
  return { from: ObjectId.createFromHexString(p), skip: n };
}

/** The cursor of the lots that expire: the day, the product and the lot of the last row of the page. */
function decodeExpiringCursor(raw: string): string {
  const cursor = decodeCursorObject(raw);
  if (Object.keys(cursor).sort().join() !== 'k,ver' || cursor['ver'] !== 1 || typeof cursor['k'] !== 'string' || cursor['k'].length > 200) {
    throw malformedCursor();
  }
  return cursor['k'];
}

const productView = (product: { readonly id: ObjectId; readonly code: string | null; readonly name: string | null }): ReportProductView => ({ id: product.id.toHexString(), code: product.code, name: product.name });

const lotView = (lot: { readonly id: ObjectId; readonly code: string; readonly expiry: Date | null }): LotView => ({ id: lot.id.toHexString(), code: lot.code, expiry: expiryDayOf(lot.expiry) });

/**
 * Builds the service of the reports by lot and by serial number. It only reads: the perimeter of the caller (companies of a company administrator, points of sale of a place administrator) is decided here from the authentication, and a point of sale or a storage of a request is judged against it
 * (what is outside gives no rows, as a product that is not there).
 *
 * @param deps The collaborators.
 */
export function createLotReportsService(deps: LotReportsDeps): LotReportsService {
  const { repository, directory, users, names, indexes, productIndexes } = deps;
  const maxExportRows = deps.limits?.maxExportRows ?? MAX_REPORT_EXPORT_ROWS;
  const batchRows = deps.limits?.batchRows ?? REPORT_EXPORT_BATCH;
  const block = deps.limits?.block ?? LOT_REPORT_BLOCK;
  const maxScanned = deps.limits?.maxScanned ?? MAX_SCANNED_PRODUCTS;
  const maxExpiringProducts = deps.limits?.maxExpiringProducts ?? MAX_EXPIRING_PRODUCTS;
  const maxExportPages = deps.limits?.maxExportPages ?? MAX_EXPORT_PAGES;

  const languageOf = async (principal: AuthPrincipal): Promise<string> => (await users.findById(principal.userId))?.user.language ?? DEFAULT_LANGUAGE;

  const tooLarge = (what: string): AppError => new AppError('PAYLOAD_TOO_LARGE', { message: `The report has more than ${String(what)}: narrow the filters` });

  /** The points of sale of a set of ids the caller may see, remembered for the rest of the request. */
  const perimeterOf = (principal: AuthPrincipal, access: GroupAccess): { readonly load: (ids: readonly ObjectId[]) => Promise<void>; readonly allowed: (placeId: string) => boolean } => {
    const seen = new Set<string>();
    const allowed = new Set<string>();
    return {
      load: async (ids) => {
        const unknown = ids.filter((id) => !seen.has(id.toHexString()));
        for (const id of unknown) {
          seen.add(id.toHexString());
        }
        for (const place of unknown.length === 0 ? [] : await directory.findPlaces(principal, access, unknown)) {
          allowed.add(place.id.toHexString());
        }
      },
      allowed: (placeId) => allowed.has(placeId),
    };
  };

  /** The names of the points of sale and of the storages of some rows, read once. */
  const namer = (principal: AuthPrincipal, access: GroupAccess) => {
    const places = new Map<string, string>();
    const storages = new Map<string, string>();
    const readPlaces = new Set<string>();
    return async (refs: readonly { readonly placeId: ObjectId | null; readonly storageId: ObjectId | null }[]): Promise<{ readonly place: (id: ObjectId | null) => NamedRef | null; readonly storage: (id: ObjectId | null) => NamedRef | null }> => {
      const wanted = [...new Map(refs.flatMap((ref) => (ref.placeId === null ? [] : [[ref.placeId.toHexString(), ref.placeId] as const]))).values()].filter((id) => !readPlaces.has(id.toHexString()));
      for (const [id, name] of await names.placeNames(principal, access, wanted)) {
        places.set(id, name);
      }
      for (const id of wanted) {
        readPlaces.add(id.toHexString());
        for (const [storage, name] of await names.storageNames(principal, access, id)) {
          storages.set(storage, name);
        }
      }
      return {
        place: (id) => (id === null ? null : { id: id.toHexString(), name: places.get(id.toHexString()) ?? null }),
        storage: (id) => (id === null ? null : { id: id.toHexString(), name: storages.get(id.toHexString()) ?? null }),
      };
    };
  };

  /**
   * Reads blocks of tracked products from a position and turns each into rows until `want` rows are found, the products are over, or `maxScanned` products were scanned.
   */
  const scan = async <T>(
    principal: AuthPrincipal,
    access: GroupAccess,
    base: Omit<TrackedProductsRequest, 'from' | 'limit'>,
    entriesOf: (document: Document, allowed: (placeId: string) => boolean) => T[],
    start: Position,
    want: number,
    scanLimit: number,
  ): Promise<Scan<T>> => {
    const perimeter = perimeterOf(principal, access);
    const rows: { entry: T; productId: ObjectId; index: number }[] = [];
    let from = start.from;
    let skip = start.skip;
    let scanned = 0;
    for (;;) {
      const documents = await repository.products(principal, access, { ...base, from, limit: block + 1 });
      const current = documents.slice(0, block);
      await perimeter.load(current.flatMap((document) => placesOf(document)));
      for (const document of current) {
        const productId = document['_id'] as ObjectId;
        const entries = entriesOf(document, perimeter.allowed);
        const first = start.from !== null && productId.equals(start.from) && scanned === 0 ? skip : 0;
        for (let index = first; index < entries.length; index += 1) {
          rows.push({ entry: entries[index]!, productId, index });
          if (rows.length >= want) {
            return { rows, resume: null };
          }
        }
        scanned += 1;
        if (scanned >= scanLimit && (document !== documents[documents.length - 1] || documents.length > block)) {
          return { rows, resume: { from: productId, skip: SKIP_ALL } };
        }
      }
      if (documents.length <= block) {
        return { rows, resume: null };
      }
      from = documents[block]!['_id'] as ObjectId;
      skip = 0;
    }
  };

  /** One page of rows of a scan: the `limit` first rows and the cursor of the next page (also when the scan stopped at its limit). */
  const pageOfScan = <T, R>(found: Scan<T>, limit: number, view: (entries: readonly T[]) => Promise<R[]>): Promise<ReportPage<R>> => {
    const kept = found.rows.slice(0, limit);
    const last = kept[limit - 1];
    const next = found.rows.length > limit ? encodePosition(last!.productId, last!.index + 1) : found.resume === null ? null : encodePosition(found.resume.from!, found.resume.skip);
    return view(kept.map((row) => row.entry)).then((items) => ({ items, page: { limit, next } }));
  };

  /** Reads every page of a report, one after the other, as an export does: the rows of each page, at most `maxExportRows` rows and `maxExportPages` pages. */
  const pagesOf = async function* <R>(fetch: (limit: number, cursor: string | undefined) => Promise<ReportPage<R>>, label: string): AsyncGenerator<R[]> {
    let cursor: string | undefined;
    let emitted = 0;
    let pages = 0;
    while (true) {
      if (pages >= maxExportPages) {
        throw tooLarge(label);
      }
      const { items, page } = await fetch(Math.min(batchRows, maxExportRows - emitted + 1), cursor);
      emitted += items.length;
      if (emitted > maxExportRows) {
        throw tooLarge(`${String(maxExportRows)} rows`);
      }
      yield items;
      if (page.next === null) {
        return;
      }
      cursor = page.next;
      pages += 1;
    }
  };

  /** Prepares an export of a report that is read page by page: reads the whole report once to refuse one that is too large before the first byte, then reads it again as the file is written. */
  const exportOf = async <R>(name: string, columns: ReportExport['sheet']['columns'], fetch: (limit: number, cursor: string | undefined) => Promise<ReportPage<R>>, rowOf: (row: R) => ExportRow[]): Promise<ReportExport> => {
    let total = 0;
    for await (const items of pagesOf(fetch, `${String(maxExportPages)} pages`)) {
      total += items.length;
    }
    return {
      total,
      sheet: {
        name,
        columns,
        batches: async function* () {
          for await (const items of pagesOf(fetch, `${String(maxExportPages)} pages`)) {
            yield items.flatMap((item) => rowOf(item));
          }
        },
      },
    };
  };

  const boolOf = (raw: 'true' | 'false' | undefined): boolean | undefined => (raw === undefined ? undefined : raw === 'true');

  const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

  const lotsStockPage = async (principal: AuthPrincipal, access: GroupAccess, filters: LotsStockFilters, limit: number, cursor: string | undefined): Promise<ReportPage<LotStockRow>> => {
    void productIndexes.ensure(principal, access);
    const language = await languageOf(principal);
    const today = romeDay(deps.now());
    const expired = boolOf(filters.expired);
    const expiringBefore = filters.expiringBefore === undefined ? undefined : dayOf(filters.expiringBefore);
    // The lots that expire (or expired) are found by their date; `expired` needs the day after `today` to be exclusive on the index too.
    const upTo = expiringBefore !== undefined ? filters.expiringBefore : expired === true ? new Date(`${today}T00:00:00.000Z`) : undefined;
    const found = await scan(
      principal,
      access,
      { trackings: ['lot', 'lotExpiry'], fields: 'lots', language, categoryId: filters.categoryId, productId: filters.productId, placeId: filters.placeId, storageId: filters.storageId, expiryUpTo: upTo },
      (document, allowed) => lotEntriesOf(document, { allowed, placeId: filters.placeId, storageId: filters.storageId, expiringBefore, expired, includeZero: boolOf(filters.includeZero), today }),
      cursor === undefined ? { from: null, skip: 0 } : decodePosition(cursor),
      limit + 1,
      maxScanned,
    );
    const lookup = namer(principal, access);
    return pageOfScan(found, limit, async (entries: readonly LotStockEntry[]) => {
      const resolved = await lookup(entries);
      return entries.map((entry) => ({
        product: productView(entry.product),
        place: resolved.place(entry.placeId)!,
        storage: resolved.storage(entry.storageId)!,
        lot: entry.lot === null ? null : lotView(entry.lot),
        quantity: entry.quantity,
        expired: entry.lot !== null && isExpired(entry.lot.expiry, today),
      }));
    });
  };

  const serialsPage = async (principal: AuthPrincipal, access: GroupAccess, filters: SerialsFilters, limit: number, cursor: string | undefined): Promise<ReportPage<SerialRow>> => {
    void productIndexes.ensure(principal, access);
    const language = await languageOf(principal);
    const found = await scan(
      principal,
      access,
      { trackings: ['serial'], fields: 'serials', language, categoryId: filters.categoryId, productId: filters.productId, serial: filters.number },
      (document, allowed) => serialEntriesOf(document, { allowed, placeId: filters.placeId, storageId: filters.storageId, number: filters.number }),
      cursor === undefined ? { from: null, skip: 0 } : decodePosition(cursor),
      limit + 1,
      maxScanned,
    );
    const lookup = namer(principal, access);
    return pageOfScan(found, limit, async (entries: readonly SerialEntry[]) => {
      const resolved = await lookup(entries);
      return entries.map((entry) => ({ product: productView(entry.product), place: resolved.place(entry.placeId)!, storage: resolved.storage(entry.storageId)!, number: entry.number, insertDate: entry.insertDate === null ? null : entry.insertDate.toISOString() }));
    });
  };

  /** Every lot that expires on or before a date and has stock, sorted by expiry, product and lot. */
  const expiringRows = async (principal: AuthPrincipal, access: GroupAccess, filters: LotsExpiringFilters): Promise<ExpiringRow[]> => {
    if (filters.before.getTime() > deps.now() + EXPIRING_MAX_DAYS * DAY_MS) {
      throw invalid([{ field: 'before', issue: 'incorrect' }]);
    }
    void productIndexes.ensure(principal, access);
    const language = await languageOf(principal);
    const today = romeDay(deps.now());
    const found = await scan(
      principal,
      access,
      { trackings: ['lot', 'lotExpiry'], fields: 'lots', language, categoryId: filters.categoryId, productId: filters.productId, placeId: filters.placeId, storageId: filters.storageId, expiryUpTo: filters.before },
      (document, allowed) => lotEntriesOf(document, { allowed, placeId: filters.placeId, storageId: filters.storageId, expiringBefore: dayOf(filters.before), today }).filter((entry) => entry.quantity > 0),
      { from: null, skip: 0 },
      maxExportRows + 1,
      maxExpiringProducts,
    );
    if (found.resume !== null) {
      throw tooLarge(`${String(maxExpiringProducts)} products`);
    }
    if (found.rows.length > maxExportRows) {
      throw tooLarge(`${String(maxExportRows)} lots`);
    }
    const lookup = await namer(principal, access)(found.rows.map((row) => row.entry));
    const grouped = new Map<string, { entry: LotStockEntry; storages: { place: NamedRef; storage: NamedRef; quantity: number }[]; total: number }>();
    for (const { entry } of found.rows) {
      const key = `${entry.product.id.toHexString()}|${entry.lot!.id.toHexString()}`;
      const group = grouped.get(key) ?? { entry, storages: [], total: 0 };
      group.storages.push({ place: lookup.place(entry.placeId)!, storage: lookup.storage(entry.storageId)!, quantity: entry.quantity });
      group.total = Math.round((group.total + entry.quantity) * 1e6) / 1e6;
      grouped.set(key, group);
    }
    return [...grouped.values()]
      .map(({ entry, storages, total }) => ({ product: productView(entry.product), lot: lotView(entry.lot!), expired: isExpired(entry.lot!.expiry, today), total, storages }))
      .sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  };

  /** The sort key of a lot that expires: the day (a lot with no expiry cannot be here), the name of the product, then the ids. */
  const keyOf = (row: ExpiringRow): string => `${row.lot.expiry!}|${(row.product.name ?? '').toLowerCase()}|${row.product.id}|${row.lot.code.toLowerCase()}|${row.lot.id}`;

  const expiringPage = async (principal: AuthPrincipal, access: GroupAccess, filters: LotsExpiringFilters, limit: number, cursor: string | undefined): Promise<ReportPage<ExpiringRow>> => {
    const after = cursor === undefined ? null : decodeExpiringCursor(cursor);
    const rows = await expiringRows(principal, access, filters);
    const remaining = after === null ? rows : rows.filter((row) => keyOf(row) > after);
    const items = remaining.slice(0, limit);
    return { items, page: { limit, next: remaining.length > limit ? Buffer.from(JSON.stringify({ ver: 1, k: keyOf(items[limit - 1]!) })).toString('base64url') : null } };
  };

  /** The movements of a lot or of a serial number, newest first, and the condition that selects the records traced. */
  const traced = async (principal: AuthPrincipal, access: GroupAccess, filters: TraceabilityFilters): Promise<{ readonly conditions: Filter<Document>[]; readonly record: (record: Document) => boolean; readonly serial: string | null } | null> => {
    if (filters.serial !== undefined) {
      const serial = filters.serial;
      const productId = filters.productId;
      return {
        conditions: serialMovementsCondition(serial),
        record: (record) => Array.isArray(record['serials']) && (record['serials'] as unknown[]).includes(serial) && (productId === undefined || idOf((record['product'] as Document | undefined)?.['_id']) === productId.toHexString()),
        serial,
      };
    }
    let lotId = filters.lotId;
    if (lotId === undefined) {
      const product = await repository.lotsOf(principal, access, filters.productId!);
      const code = filters.lotCode!.normalize('NFC').toLowerCase();
      lotId = product === undefined ? undefined : lotsOf(product['lots']).find((lot) => lot.code.normalize('NFC').toLowerCase() === code)?.id;
      if (lotId === undefined) {
        return null;
      }
    }
    const wanted = lotId.toHexString();
    const productHex = filters.productId!.toHexString();
    return { conditions: lotMovementsCondition(lotId), record: (record) => idOf((record['lot'] as Document | undefined)?.['id']) === wanted && idOf((record['product'] as Document | undefined)?.['_id']) === productHex, serial: null };
  };

  const traceabilityPage = async (principal: AuthPrincipal, access: GroupAccess, filters: TraceabilityFilters, limit: number, cursor: string | undefined): Promise<ReportPage<TraceabilityRow>> => {
    void indexes.ensure(principal, access);
    const after = cursor === undefined ? null : decodeSalesCursor(cursor);
    const target = await traced(principal, access, filters);
    if (target === null) {
      return { items: [], page: { limit, next: null } };
    }
    const condition: Filter<Document> = {
      $and: [
        movementsPerimeter(principal.scope),
        ...target.conditions,
        { date: { $type: 'date' } },
        ...(after === null ? [] : [{ $or: [{ date: { $lt: after.date } }, { date: after.date, _id: { $lt: after.id } }] }]),
      ],
    };
    const stored = await repository.movements(principal, access, condition, limit + 1);
    const kept = stored.slice(0, limit);
    const lookup = await namer(principal, access)(kept.map((movement) => ({ placeId: movement['placeId'] instanceof ObjectId ? movement['placeId'] : null, storageId: movement['storageId'] instanceof ObjectId ? movement['storageId'] : null })));
    const items = kept.flatMap((movement) => traceRows(movement, target.record, target.serial, lookup));
    const last = kept[kept.length - 1];
    return { items, page: { limit, next: stored.length > limit ? encodeSalesCursor({ date: last!['date'] as Date, id: last!['_id'] as ObjectId }) : null } };
  };

  return {
    lotsStock: (principal, access, query) => lotsStockPage(principal, access, query, query.limit ?? LOT_REPORTS_DEFAULT_LIMIT, query.cursor),

    lotsStockExport: (principal, access, filters) => exportOf('Giacenze per lotto', LOTS_STOCK_COLUMNS, (limit, cursor) => lotsStockPage(principal, access, filters, limit, cursor), (row) => [lotStockExportRow(row)]),

    lotsExpiring: (principal, access, query) => expiringPage(principal, access, query, query.limit ?? LOT_REPORTS_DEFAULT_LIMIT, query.cursor),

    lotsExpiringExport: async (principal, access, filters) => {
      const rows = await expiringRows(principal, access, filters);
      const flat = rows.flatMap((row) => expiringExportRow(row));
      return {
        total: rows.length,
        sheet: {
          name: 'Lotti in scadenza',
          columns: LOTS_EXPIRING_COLUMNS,
          batches: async function* () {
            for (let at = 0; at < flat.length; at += batchRows) {
              yield flat.slice(at, at + batchRows);
            }
          },
        },
      };
    },

    serials: (principal, access, query) => serialsPage(principal, access, query, query.limit ?? LOT_REPORTS_DEFAULT_LIMIT, query.cursor),

    serialsExport: (principal, access, filters) => exportOf('Matricole', SERIALS_COLUMNS, (limit, cursor) => serialsPage(principal, access, filters, limit, cursor), (row) => [serialExportRow(row)]),

    traceability: (principal, access, query) => traceabilityPage(principal, access, query, query.limit ?? LOT_REPORTS_DEFAULT_LIMIT, query.cursor),

    traceabilityExport: (principal, access, filters) => exportOf('Tracciabilita', TRACEABILITY_COLUMNS, (limit, cursor) => traceabilityPage(principal, access, filters, limit, cursor), (row) => [traceabilityExportRow(row)]),
  };
}

/**
 * The rows of a movement that trace a lot or a serial number: one for each record that carries it.
 *
 * @param movement The stored movement, read with the projection of the traceability.
 * @param matches Whether a record is the one traced.
 * @param serial The serial number traced, `null` when the report is by lot.
 * @param lookup The names of the point of sale and of the storage.
 */
function traceRows(movement: Document, matches: (record: Document) => boolean, serial: string | null, lookup: { readonly place: (id: ObjectId | null) => NamedRef | null; readonly storage: (id: ObjectId | null) => NamedRef | null }): TraceabilityRow[] {
  const records = Array.isArray(movement['records']) ? (movement['records'] as Document[]).filter((record) => typeof record === 'object' && record !== null && matches(record)) : [];
  const inventory = idOf((movement['floodCloud'] as Document | undefined)?.['inventory'] === undefined ? undefined : ((movement['floodCloud'] as Document)['inventory'] as Document)['id']);
  const saleId = idOf(movement['saleId']);
  const documentId = idOf(movement['documentId']);
  const kind = (movement['origin'] as Document | undefined)?.['kind'];
  const origin: TraceabilityRow['origin'] =
    inventory !== null ? { kind: 'inventory', id: inventory, number: null } : kind === 'sale' ? { kind: 'sale', id: saleId, number: null } : kind === 'document' ? { kind: 'document', id: documentId, number: typeof movement['documentNumber'] === 'string' ? movement['documentNumber'] : null } : kind === 'manual' ? { kind: 'manual', id: null, number: null } : { kind: 'legacy', id: null, number: null };
  const lotOf = (record: Document): LotView | null => {
    const lot = record['lot'] as Document | undefined;
    const id = idOf(lot?.['id']);
    return id === null ? null : { id, code: typeof lot?.['code'] === 'string' ? lot['code'] : '', expiry: lot?.['expiry'] instanceof Date ? dayOf(lot['expiry']) : null };
  };
  const dayOf = (date: Date): string => date.toISOString().slice(0, 10);
  return records.map((record) => {
    // A record that is traced names its product (`matches` looked at it).
    const product = record['product'] as Document;
    const name = product['name'];
    return {
      movementId: idOf(movement['_id'])!,
      date: (movement['date'] as Date).toISOString(),
      type: typeof movement['type'] === 'string' ? movement['type'] : null,
      origin,
      place: lookup.place(movement['placeId'] instanceof ObjectId ? movement['placeId'] : null),
      storage: lookup.storage(movement['storageId'] instanceof ObjectId ? movement['storageId'] : null),
      product: { id: idOf(product['_id'])!, code: typeof product['code'] === 'string' ? product['code'] : null, name: typeof name === 'string' ? name : null },
      lot: lotOf(record),
      quantity: typeof record['value'] === 'number' && Number.isFinite(record['value']) ? record['value'] : null,
      serials: serial === null ? [] : [serial],
    };
  });
}
