import type { Document, ObjectId } from 'mongodb';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import type { StoreOperator } from '../product-catalog/caller.ts';
import type { DocumentsSourceRepository } from '../documents/documents.source.repository.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import type { WarehouseService } from '../warehouse/warehouse.service.ts';
import type { AdjustmentBody, ManualMovementBody, TransferBody } from '../warehouse/warehouse.schemas.ts';
import { decodeStockCursor, encodeStockCursor } from './store-warehouse.cursor.ts';
import { stockItem, storeMovementDetail, storeMovementRow, storeOperationResult } from './store-warehouse.mapper.ts';
import type { StoreMovementDetail, StoreMovementRow, StoreOperationResult, StoreStockItem } from './store-warehouse.mapper.ts';
import type { StoreWarehouseRepository } from './store-warehouse.repository.ts';
import { STORE_MOVEMENTS_DEFAULT_LIMIT, STORE_STOCK_DEFAULT_LIMIT } from './store-warehouse.schemas.ts';
import type { StoreAdjustmentBody, StoreMovementBody, StoreMovementsQuery, StoreStockQuery, StoreTransferBody } from './store-warehouse.schemas.ts';

/**
 * The warehouse for the server of a point of sale (`doc/Store-API.md`, step MG8): the stock and the movements of **its own** point of sale and the manual load or unload, the correction and the transfer between its own storages. The rules are the ones of the backoffice (it is the
 * same service of the movements, with the key and its operator as the caller): nothing is written here except what that service writes. What a store cannot do stays closed: no cancellation, no inventory, no reset, no supplier, no cost.
 *
 * @module
 */

/** One page of the stock of the point of sale. */
export interface StoreStockPage {
  readonly items: StoreStockItem[];
  readonly page: PageInfo;
}

/** One page of the movements of the point of sale. */
export interface StoreMovementsPage {
  readonly items: StoreMovementRow[];
  readonly page: PageInfo;
}

/** The warehouse of a store. */
export interface StoreWarehouseService {
  /**
   * One page of the stock of the products of the point of sale of the key, by product id: for each product, its entries in the storages of the point of sale (quantity, minimum and maximum), never a cost.
   *
   * @param store The verified store principal: the group, the company and the point of sale come from it.
   * @param access The verified group access.
   * @param query The validated page and filters.
   * @throws {AppError} `VALIDATION_ERROR` on `storageId` `incorrect` for a storage that is not one of the point of sale (the same answer for a storage that does not exist or belongs to another point of sale), and on `cursor`/`format`; `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  listStock(store: StorePrincipal, access: GroupAccess, query: StoreStockQuery): Promise<StoreStockPage>;
  /**
   * One page of the movements of the point of sale of the key (every origin), newest first, without their lines and without a customer.
   *
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format`; `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  listMovements(store: StorePrincipal, access: GroupAccess, query: StoreMovementsQuery): Promise<StoreMovementsPage>;
  /**
   * One movement of the point of sale of the key with its lines (quantities, no price) and, for an operation, the other movements of it.
   *
   * @throws {AppError} `NOT_FOUND` for a movement that does not exist or is of another point of sale or group (the same answer).
   */
  getMovement(store: StorePrincipal, access: GroupAccess, id: ObjectId): Promise<StoreMovementDetail>;
  /**
   * Writes a manual load or unload in a storage of the point of sale of the key, as the service of the backoffice does (origin `manual`, one transaction), with the operator as the author and the key. A load carries no supplier, so the costs of the products are not touched.
   *
   * @param operator The operator the check of the route verified (he holds the write flag of the warehouse).
   * @throws {AppError} As the movements of the backoffice: `VALIDATION_ERROR` on `storageId`, `ruleId` (also a rule that asks for a supplier), `lines.N.productId`, `lines`; `SERVICE_UNAVAILABLE`; `CONFLICT` while the storage is being reset.
   */
  createMovement(store: StorePrincipal, operator: StoreOperator, access: GroupAccess, body: StoreMovementBody, client: ClientContext): Promise<StoreMovementDetail>;
  /**
   * Corrects the stock of a storage of the point of sale to the quantities counted (the difference is computed by the server inside the transaction).
   *
   * @throws {AppError} As {@link WarehouseService.adjust}.
   */
  adjust(store: StorePrincipal, operator: StoreOperator, access: GroupAccess, body: StoreAdjustmentBody, client: ClientContext): Promise<StoreOperationResult>;
  /**
   * Moves quantities between two storages of the point of sale of the key, in one transaction.
   *
   * @throws {AppError} As {@link WarehouseService.transfer}; both storages must be of the point of sale of the key.
   */
  transfer(store: StorePrincipal, operator: StoreOperator, access: GroupAccess, body: StoreTransferBody, client: ClientContext): Promise<StoreOperationResult>;
}

/** Collaborators of {@link createStoreWarehouseService}. */
export interface StoreWarehouseDeps {
  /** The service of the movements of the backoffice, which the store calls with its own caller. */
  readonly warehouse: Pick<WarehouseService, 'list' | 'get' | 'create' | 'adjust' | 'transfer'>;
  readonly repository: StoreWarehouseRepository;
  /** The storages of a point of sale. */
  readonly source: Pick<DocumentsSourceRepository, 'findStorages'>;
  /** Clock in epoch milliseconds: the date of a movement that names none. */
  readonly now: () => number;
}

/**
 * Builds the warehouse of a store.
 *
 * @param deps The service of the movements, the stock reads, the storages and the clock.
 */
export function createStoreWarehouseService(deps: StoreWarehouseDeps): StoreWarehouseService {
  const { warehouse, repository, source } = deps;
  const dateOf = (date: Date | undefined): Date => date ?? new Date(deps.now());

  return {
    listStock: async (store, access, query) => {
      const caller = storeCallerOf(store, null);
      const { all } = await source.findStorages(caller, access, store.placeId);
      if (query.storageId !== undefined && !all.some((storage) => storage.equals(query.storageId!))) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'storageId', issue: 'incorrect' }] });
      }
      const limit = query.limit ?? STORE_STOCK_DEFAULT_LIMIT;
      const after = query.cursor === undefined ? undefined : decodeStockCursor(query.cursor);
      // One more than asked is read, to know whether another page follows.
      const stored: Document[] = await repository.stockPage(caller, access, { placeId: store.placeId, storageId: query.storageId, productId: query.productId, after, limit: limit + 1 });
      const kept = stored.slice(0, limit);
      const wanted = query.storageId === undefined ? all : all.filter((storage) => storage.equals(query.storageId!));
      const items = kept.flatMap((product) => stockItem(product, store.placeId, wanted) ?? []);
      return { items, page: { limit, next: stored.length > limit ? encodeStockCursor(kept[kept.length - 1]!['_id'] as ObjectId) : null } };
    },

    listMovements: async (store, access, query) => {
      const { items, page } = await warehouse.list(storeCallerOf(store, null), access, { ...query, limit: query.limit ?? STORE_MOVEMENTS_DEFAULT_LIMIT });
      return { items: items.map(storeMovementRow), page };
    },

    getMovement: async (store, access, id) => storeMovementDetail((await warehouse.get(storeCallerOf(store, null), access, id)).detail),

    createMovement: async (store, operator, access, body, client) => {
      const written: ManualMovementBody = {
        type: body.type,
        date: dateOf(body.date),
        placeId: store.placeId,
        storageId: body.storageId,
        ruleId: body.ruleId,
        ...(body.note === undefined ? {} : { note: body.note }),
        lines: body.lines.map((line) => ({ productId: line.productId, quantity: line.quantity, ...(line.barcode === undefined ? {} : { barcode: line.barcode }) })),
      };
      return storeMovementDetail((await warehouse.create(storeCallerOf(store, operator), access, written, client)).detail);
    },

    adjust: async (store, operator, access, body, client) => {
      const written: AdjustmentBody = { date: dateOf(body.date), placeId: store.placeId, storageId: body.storageId, ...(body.note === undefined ? {} : { note: body.note }), lines: body.lines };
      return storeOperationResult(await warehouse.adjust(storeCallerOf(store, operator), access, written, client));
    },

    transfer: async (store, operator, access, body, client) => {
      const written: TransferBody = {
        date: dateOf(body.date),
        from: { placeId: store.placeId, storageId: body.from.storageId },
        to: { placeId: store.placeId, storageId: body.to.storageId },
        ...(body.note === undefined ? {} : { note: body.note }),
        lines: body.lines,
      };
      return storeOperationResult(await warehouse.transfer(storeCallerOf(store, operator), access, written, client));
    },
  };
}
