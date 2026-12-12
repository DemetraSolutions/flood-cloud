import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import { decodeSalesCursor, encodeSalesCursor } from '../sales/sales.cursor.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import { MOVEMENT_LINES_CSV_COLUMNS, STOCK_AT_DATE_CSV_COLUMNS, STOCK_CSV_COLUMNS, movementLinesRows, stockAtDateRows, stockRows } from './warehouse-reports.csv.ts';
import type { ExportSheet } from '../../shared/export/export-table.ts';
import type { StockPlace } from './warehouse-reports.csv.ts';
import { productsListConfig } from './warehouse-reports.expressions.ts';
import { printedMovement, stockAtDateRow, stockRow, totalMoney, totalQuantity } from './warehouse-reports.mapper.ts';
import type { StockAtDateRow, StockRow } from './warehouse-reports.mapper.ts';
import type { ProductsRequest, WarehouseReportsRepository } from './warehouse-reports.repository.ts';
import { MOVEMENT_LINES_DEFAULT_LIMIT } from './warehouse-reports.schemas.ts';
import type { MovementLinesFilters, MovementLinesQuery, StockAtDateFilters, StockAtDateQuery, StockFilters, StockQuery } from './warehouse-reports.schemas.ts';
import { movementsFilter, movementsPerimeter } from './warehouse.filters.ts';
import type { MovementDetail } from './warehouse.mapper.ts';
import type { WarehouseIndexGuard } from './warehouse.indexes.ts';

/** Most products or movements one CSV export holds; more is `413`. */
export const MAX_REPORT_EXPORT_ROWS = 20_000;

/** How many products or movements one batch of an export reads. */
export const REPORT_EXPORT_BATCH = 200;

/** One page of a report with its pagination. */
export interface ReportPage<T> {
  readonly items: T[];
  readonly page: PageInfo;
}

/** A page of the stock at a date, with whether the history it is computed from is whole. */
export interface StockAtDatePage extends ReportPage<StockAtDateRow> {
  /** `false` when the storage was reset after the date asked for: the movements before the reset no longer exist, so the figures of the page do not describe that date. */
  readonly complete: boolean;
  /** When the last completed reset of the storage ended, only when `complete` is `false`; `null` otherwise. */
  readonly resetAt: Date | null;
}

/** The totals of the stock of the products a filter selects. `value` is `null` when the stock is not valued (`valuation=none`). */
export interface StockSummary {
  /** How many products the filters select. */
  readonly products: number;
  /** How many of them have a stock that is not a number; they are in no other figure. */
  readonly anomalies: number;
  /** The stock in the unit of load (units of different products added up). */
  readonly quantityLoad: number;
  /** The stock in the unit of sale. */
  readonly quantitySale: number;
  /** The stock at the unit cost of the valuation, two decimals. */
  readonly value: number | null;
  /** How many products are below their minimum for the storage. */
  readonly belowMin: number;
  /** How many products have a negative stock. */
  readonly negative: number;
}

/** An export that passed its checks: how many rows it holds and its table (typed columns and the batches of rows, which read the database as they are consumed), the same for the CSV and the XLSX. */
export interface ReportExport {
  readonly total: number;
  readonly sheet: ExportSheet;
}

/** The reports of the warehouse: the stock of the products, the stock at a date and the movements with their lines. */
export interface WarehouseReportsService {
  /**
   * One page of the current stock of the products kept in the warehouse in a storage of a point of sale, valued at the cost asked for, ordered by name (then id).
   *
   * @throws {AppError} `VALIDATION_ERROR` (`placeId` or `storageId` `incorrect`: not found, in the trash, outside the perimeter of the caller or not of the point of sale: the same answer; `cursor`/`format`); `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  stock(principal: AuthPrincipal, access: GroupAccess, query: StockQuery): Promise<ReportPage<StockRow>>;
  /**
   * The totals of the same stock (one aggregation with a time limit).
   *
   * @throws {AppError} As {@link WarehouseReportsService.stock}.
   */
  stockSummary(principal: AuthPrincipal, access: GroupAccess, filters: StockFilters): Promise<StockSummary>;
  /**
   * The CSV export of the same stock: every product the filters select, read batch by batch.
   *
   * @throws {AppError} As {@link WarehouseReportsService.stock}; `PAYLOAD_TOO_LARGE` when more than {@link MAX_REPORT_EXPORT_ROWS} products are selected.
   */
  stockExport(principal: AuthPrincipal, access: GroupAccess, filters: StockFilters): Promise<ReportExport>;
  /**
   * One page of the stock of a storage at a date: for each product of the page, the sum of the movements of the storage up to the date and its weighted average cost; the work of a page is the one of the movements of its own products.
   *
   * @throws {AppError} As {@link WarehouseReportsService.stock}.
   */
  stockAtDate(principal: AuthPrincipal, access: GroupAccess, query: StockAtDateQuery): Promise<StockAtDatePage>;
  /**
   * The CSV export of the stock at a date.
   *
   * @throws {AppError} As {@link WarehouseReportsService.stockExport}.
   */
  stockAtDateExport(principal: AuthPrincipal, access: GroupAccess, filters: StockAtDateFilters): Promise<ReportExport>;
  /**
   * One page of the movements of a period with their lines, newest first, in the perimeter of the caller.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`cursor`/`format`); `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  movementLines(principal: AuthPrincipal, access: GroupAccess, query: MovementLinesQuery): Promise<ReportPage<MovementDetail>>;
  /**
   * The CSV export of the same movements: a line for each line of each movement.
   *
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when more than {@link MAX_REPORT_EXPORT_ROWS} movements match; `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  movementLinesExport(principal: AuthPrincipal, access: GroupAccess, filters: MovementLinesFilters): Promise<ReportExport>;
}

/** Collaborators of {@link createWarehouseReportsService}. */
export interface WarehouseReportsDeps {
  readonly repository: WarehouseReportsRepository;
  /** The points of sale of the group inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The company and the storages of the group. */
  readonly source: Pick<DocumentsSourceRepository, 'findCompany' | 'findStorages'>;
  /** The user, for his language (the names of the products are shown, searched and ordered in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** The end of the last completed reset of a storage (`null` when it never had one): a stock at a date before it is not complete. */
  readonly lastReset: (principal: AuthPrincipal, access: GroupAccess, storage: { readonly placeId: ObjectId; readonly storageId: ObjectId }) => Promise<Date | null>;
  /** Creates the indexes of the movements the reads of the reports use. */
  readonly indexes: WarehouseIndexGuard;
  /** Limits of the exports (tests lower them). */
  readonly limits?: { readonly maxExportRows?: number; readonly batchRows?: number };
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });

/** The language used when the user has none stored: the names fall back to the first language a product has. */
const DEFAULT_LANGUAGE = 'it';

/**
 * Builds the service of the reports of the warehouse. It only reads: the perimeter of the caller (companies of a company administrator, points of sale of a place administrator) is decided here from the authentication, and the point of sale and the storage of a request
 * are judged against it before anything is read.
 *
 * @param deps The collaborators.
 */
export function createWarehouseReportsService(deps: WarehouseReportsDeps): WarehouseReportsService {
  const { repository, directory, source, users, indexes } = deps;
  const maxExportRows = deps.limits?.maxExportRows ?? MAX_REPORT_EXPORT_ROWS;
  const batchRows = deps.limits?.batchRows ?? REPORT_EXPORT_BATCH;

  const languageOf = async (principal: AuthPrincipal): Promise<string> => (await users.findById(principal.userId))?.user.language ?? DEFAULT_LANGUAGE;

  /** The point of sale and the storage of a request, judged against the perimeter of the caller (`incorrect` on `placeId` or `storageId` otherwise: not found, of another group, in the trash, outside the perimeter or of another point of sale give the same answer). */
  const locate = async (principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, storageId: ObjectId): Promise<void> => {
    const [place] = await directory.findPlaces(principal, access, [placeId]);
    if (place === undefined || place.companyId === null || (await source.findCompany(principal, access, place.companyId)) === null) {
      throw invalid([{ field: 'placeId', issue: 'incorrect' }]);
    }
    if (!(await source.findStorages(principal, access, placeId)).all.some((storage) => storage.equals(storageId))) {
      throw invalid([{ field: 'storageId', issue: 'incorrect' }]);
    }
  };

  /** The page asked for (limit and cursor of the request, ordered by name) as the lists read it. */
  const pageParams = (query: { readonly limit?: number | undefined; readonly cursor?: string | undefined }, language: string): ListParams =>
    listParamsOf({ sort: 'name', ...(query.limit === undefined ? {} : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }, productsListConfig(language));

  /** The products request of a stock report. */
  const requestOf = (filters: Pick<StockFilters, 'placeId' | 'storageId' | 'categoryId' | 'q'> & { readonly quantity?: StockFilters['quantity'] }, language: string): ProductsRequest => ({
    placeId: filters.placeId,
    storageId: filters.storageId,
    filters: { categoryId: filters.categoryId, q: filters.q, quantity: filters.quantity },
    language,
  });

  /** The names an export shows for the point of sale and the storage (empty when the copy has no name for it). */
  const placeOf = async (principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, storageId: ObjectId): Promise<StockPlace> => ({
    place: (await repository.placeNames(principal, access, [placeId])).get(placeId.toHexString()) ?? '',
    storage: (await repository.storageNames(principal, access, placeId)).get(storageId.toHexString()) ?? '',
  });

  /** The products of a report page by page, as an export reads them: one page of the batch size after the other. */
  const productPages = async function* (principal: AuthPrincipal, access: GroupAccess, request: ProductsRequest): AsyncGenerator<Document[]> {
    const config = productsListConfig(request.language);
    let emitted = 0;
    let cursor: string | undefined;
    for (;;) {
      // The count was made before: products added since then must not make the file larger than the limit.
      const params = listParamsOf({ limit: Math.min(batchRows, maxExportRows - emitted), sort: 'name', ...(cursor === undefined ? {} : { cursor }) }, config);
      const { items, page } = pageOf(await repository.productsPage(principal, access, request, params), params);
      if (items.length > 0) {
        yield items;
        emitted += items.length;
      }
      if (page.next === null || emitted >= maxExportRows) {
        return;
      }
      cursor = page.next;
    }
  };

  /** Refuses an export of more than the limit, without counting the rest. */
  const assertExportable = (total: number, what: string): void => {
    if (total > maxExportRows) {
      throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExportRows)} ${what}: narrow the filters` });
    }
  };

  /** The stock at a date of the products of a page, one aggregation for the whole page. */
  const atDateRows = async (principal: AuthPrincipal, access: GroupAccess, filters: Pick<StockAtDateFilters, 'placeId' | 'storageId' | 'date'>, products: readonly Document[]): Promise<StockAtDateRow[]> => {
    const moved = await repository.moved(principal, access, { placeId: filters.placeId, storageId: filters.storageId, date: filters.date, productIds: products.map((product) => (product['_id'] as ObjectId).toHexString()) }, movementsPerimeter(principal.scope));
    return products.map((product) => stockAtDateRow(product, moved.get((product['_id'] as ObjectId).toHexString())));
  };

  return {
    stock: async (principal, access, query) => {
      await locate(principal, access, query.placeId, query.storageId);
      const language = await languageOf(principal);
      const params = pageParams(query, language);
      const { items, page } = pageOf(await repository.productsPage(principal, access, requestOf(query, language), params), params);
      const valuation = query.valuation ?? 'weighted';
      return { items: items.map((product) => stockRow(product, query.placeId, query.storageId, valuation)), page: page };
    },

    stockSummary: async (principal, access, filters) => {
      await locate(principal, access, filters.placeId, filters.storageId);
      const valuation = filters.valuation ?? 'weighted';
      const totals = await repository.totals(principal, access, requestOf(filters, await languageOf(principal)), valuation === 'none' ? 'weighted' : valuation);
      return {
        products: totals.products,
        anomalies: totals.anomalies,
        quantityLoad: totalQuantity(totals.quantityLoad),
        quantitySale: totalQuantity(totals.quantitySale),
        value: valuation === 'none' ? null : totalMoney(totals.value),
        belowMin: totals.belowMin,
        negative: totals.negative,
      };
    },

    stockExport: async (principal, access, filters) => {
      await locate(principal, access, filters.placeId, filters.storageId);
      const language = await languageOf(principal);
      const request = requestOf(filters, language);
      const total = await repository.countProducts(principal, access, request, maxExportRows);
      assertExportable(total, 'products');
      const where = await placeOf(principal, access, filters.placeId, filters.storageId);
      const valuation = filters.valuation ?? 'weighted';
      return {
        total,
        sheet: {
          name: 'Giacenze',
          columns: STOCK_CSV_COLUMNS,
          batches: async function* () {
            for await (const products of productPages(principal, access, request)) {
              yield stockRows(
                products.map((product) => stockRow(product, filters.placeId, filters.storageId, valuation)),
                where,
              );
            }
          },
        },
      };
    },

    stockAtDate: async (principal, access, query) => {
      await locate(principal, access, query.placeId, query.storageId);
      void indexes.ensure(principal, access);
      const language = await languageOf(principal);
      const params = pageParams(query, language);
      const { items, page } = pageOf(await repository.productsPage(principal, access, requestOf(query, language), params), params);
      const reset = await deps.lastReset(principal, access, { placeId: query.placeId, storageId: query.storageId });
      const complete = reset === null || reset.getTime() <= query.date.getTime();
      return { items: await atDateRows(principal, access, query, items), page, complete, resetAt: complete ? null : reset };
    },

    stockAtDateExport: async (principal, access, filters) => {
      await locate(principal, access, filters.placeId, filters.storageId);
      void indexes.ensure(principal, access);
      const language = await languageOf(principal);
      const request = requestOf(filters, language);
      const total = await repository.countProducts(principal, access, request, maxExportRows);
      assertExportable(total, 'products');
      const where = await placeOf(principal, access, filters.placeId, filters.storageId);
      return {
        total,
        sheet: {
          name: 'Giacenze alla data',
          columns: STOCK_AT_DATE_CSV_COLUMNS,
          batches: async function* () {
            for await (const products of productPages(principal, access, request)) {
              yield stockAtDateRows(await atDateRows(principal, access, filters, products), where, filters.date.toISOString());
            }
          },
        },
      };
    },

    movementLines: async (principal, access, query) => {
      void indexes.ensure(principal, access);
      const limit = query.limit ?? MOVEMENT_LINES_DEFAULT_LIMIT;
      const after = query.cursor === undefined ? null : decodeSalesCursor(query.cursor);
      // One more than asked is read, to know whether another page follows.
      const stored = await repository.movements(principal, access, movementsFilter(principal.scope, query, after), limit + 1);
      const kept = stored.slice(0, limit);
      const final = kept[kept.length - 1];
      return { items: kept.map((movement) => printedMovement(movement, query.productId)), page: { limit, next: stored.length > limit ? encodeSalesCursor({ date: final!['date'] as Date, id: final!['_id'] as ObjectId }) : null } };
    },

    movementLinesExport: async (principal, access, filters) => {
      void indexes.ensure(principal, access);
      const total = await repository.countMovements(principal, access, movementsFilter(principal.scope, filters, null), maxExportRows);
      assertExportable(total, 'movements');
      const language = await languageOf(principal);
      return {
        total,
        sheet: {
          name: 'Movimenti',
          columns: MOVEMENT_LINES_CSV_COLUMNS,
          batches: async function* () {
            // The count was made before: movements added since then must not make the file larger than the limit.
            let emitted = 0;
            let after: SalesCursor | null = null;
            // The names of the storages, read once for each point of sale the file names.
            const storages = new Map<string, string>();
            const read = new Set<string>();
            for (;;) {
              const size = Math.min(batchRows, maxExportRows - emitted);
              const stored: Document[] = await repository.movements(principal, access, movementsFilter(principal.scope, filters, after), size + 1);
              const kept = stored.slice(0, size);
              if (kept.length === 0) {
                return;
              }
              const places = await repository.placeNames(principal, access, [
                ...new Map(kept.flatMap((movement) => (movement['placeId'] instanceof ObjectId ? [[movement['placeId'].toHexString(), movement['placeId']] as const] : []))).values(),
              ]);
              for (const movement of kept) {
                const placeId = movement['placeId'];
                const key = placeId instanceof ObjectId ? placeId.toHexString() : typeof placeId === 'string' ? placeId : '';
                if (key !== '' && ObjectId.isValid(key) && !read.has(key)) {
                  read.add(key);
                  (await repository.storageNames(principal, access, new ObjectId(key))).forEach((name, id) => storages.set(id, name));
                }
              }
              yield movementLinesRows(
                kept.map((movement) => printedMovement(movement, filters.productId)),
                places,
                storages,
                language,
              );
              emitted += kept.length;
              const last = kept[kept.length - 1]!;
              if (stored.length <= size || emitted >= maxExportRows) {
                return;
              }
              after = { date: last['date'] as Date, id: last['_id'] as ObjectId };
            }
          },
        },
      };
    },
  };
}
