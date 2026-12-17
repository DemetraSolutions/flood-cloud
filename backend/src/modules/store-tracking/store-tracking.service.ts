import type { Document, ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { romeDay } from '../documents/documents.xml.ts';
import { lotBarcodeOf } from '../product-lots/product-lots.mapper.ts';
import { stockByLot } from '../product-lots/product-lots.stock.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import { consumptionOrder, serialsOf } from '../stock/stock.tracking.ts';
import type { ProductsRepository } from '../products/products.repository.ts';
import type { ProductScanService, ScanResult } from '../products/products.scan.service.ts';
import { lotsOf, trackingOf } from '../products/products.tracking.ts';
import type { StoreLotsQuery, StoreSerialsQuery } from './store-tracking.schemas.ts';

/** The stock of something in one storage of the point of sale of the store key. */
export interface StoreStockSlot {
  readonly storageId: string;
  /** In load units. */
  readonly quantity: number;
}

/** A lot of a product as the server of a point of sale reads it. */
export interface StoreLot {
  readonly id: string;
  readonly code: string;
  /** The expiry date (`YYYY-MM-DD`), `null` for none. */
  readonly expiry: string | null;
  /** The expiry is before today (the day of `Europe/Rome`, as the reports of the lots). The till decides what to do with an expired lot: the cloud never refuses a sale for it. */
  readonly expired: boolean;
  /** The barcode printed on the label of the lot, `null` for none. */
  readonly barcode: string | null;
  /** The stock of the lot in the storages of the point of sale that hold some: empty for a lot that holds none (listed only with `includeEmpty`). */
  readonly stock: readonly StoreStockSlot[];
}

/** The lots of a product for a store, in the order they are consumed, with what belongs to no lot. */
export interface StoreLots {
  readonly lots: readonly StoreLot[];
  /** What belongs to no lot in each storage of the point of sale: the stock of the product less the lots. */
  readonly unassigned: readonly StoreStockSlot[];
}

/** A serial number in stock in the point of sale of the store key. */
export interface StoreSerial {
  readonly number: string;
  readonly storageId: string;
  /** The instant it entered the storage (ISO 8601), `null` when the stored number has no date. */
  readonly insertDate: string | null;
}

/** The reads of lots, serial numbers and scan for the server of a point of sale (step LT6). */
export interface StoreTrackingService {
  /**
   * The lots of a product tracked by lot, FEFO (`lotExpiry`) or oldest first (`lot`), with their stock in the storages of the point of sale of the key and never the stock of another place. The lots with no stock there are left out unless `includeEmpty` is true.
   *
   * @throws {AppError} `NOT_FOUND` for a product that does not exist, is in another group or is not for the place; `VALIDATION_ERROR` (`productId` / `notLotTracked`) for a product that is not tracked by lot.
   */
  lots(store: StorePrincipal, access: GroupAccess, productId: ObjectId, query: StoreLotsQuery): Promise<StoreLots>;
  /**
   * The serial numbers in stock of a product tracked by serial number in the storages of the point of sale of the key, by number, at most 300 (the most a product holds); `number` keeps the one that is equal to it.
   *
   * @throws {AppError} The errors of {@link StoreTrackingService.lots} with `productId` / `notSerialTracked`.
   */
  serials(store: StorePrincipal, access: GroupAccess, productId: ObjectId, query: StoreSerialsQuery): Promise<StoreSerial[]>;
  /**
   * Resolves a scanned code with the scan of the backoffice (product, lot, serial number), for the products of the store catalog and the serial numbers of the point of sale of the key.
   *
   * @throws {AppError} `VALIDATION_ERROR` for a GS1 string that cannot be read (`code` / the GS1 code).
   */
  scan(store: StorePrincipal, access: GroupAccess, code: string): Promise<ScanResult>;
}

/** Collaborators of {@link createStoreTrackingService}. */
export interface StoreTrackingServiceDeps {
  readonly repository: Pick<ProductsRepository, 'findById'>;
  readonly scanner: ProductScanService;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The most serial numbers of one product (the limit of its stock service): the answer is never longer. */
export const MAX_SERIALS = 300;

const slotsOf = (slots: readonly { readonly storageId: string; readonly quantity: number }[]): StoreStockSlot[] => slots.map((slot) => ({ storageId: slot.storageId, quantity: slot.quantity }));

/**
 * Builds the service of the reads of lots, serial numbers and scan of a store key. The product is read with the repository and the visibility of the store catalog (the same `404` as its detail), and only the stock and the serial numbers of the point of sale of the key are ever looked at.
 *
 * @param deps The repository of the products, the scan and the clock.
 */
export function createStoreTrackingService(deps: StoreTrackingServiceDeps): StoreTrackingService {
  const found = async (store: StorePrincipal, access: GroupAccess, productId: ObjectId): Promise<Document> => {
    const document = await deps.repository.findById(storeCallerOf(store, null), access, productId);
    if (document === null) {
      throw new AppError('NOT_FOUND');
    }
    return document;
  };
  const refuse = (issue: 'notLotTracked' | 'notSerialTracked'): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: 'productId', issue }] });

  return {
    lots: async (store, access, productId, query) => {
      const document = await found(store, access, productId);
      const tracking = trackingOf(document);
      if (tracking !== 'lot' && tracking !== 'lotExpiry') {
        throw refuse('notLotTracked');
      }
      const today = romeDay(deps.now());
      const stock = stockByLot(document['quantity'], new Set([store.placeId.toHexString()]));
      const lots = consumptionOrder(lotsOf(document['lots']), tracking).map((lot) => {
        const expiry = lot.expiry === null ? null : lot.expiry.toISOString().slice(0, 10);
        return { id: lot.id.toHexString(), code: lot.code, expiry, expired: expiry !== null && expiry < today, barcode: lotBarcodeOf(document['barcode'], lot.id), stock: slotsOf(stock.lots.get(lot.id.toHexString()) ?? []) };
      });
      return { lots: query.includeEmpty === true ? lots : lots.filter((lot) => lot.stock.length > 0), unassigned: slotsOf(stock.unassigned) };
    },

    serials: async (store, access, productId, query) => {
      const document = await found(store, access, productId);
      if (trackingOf(document) !== 'serial') {
        throw refuse('notSerialTracked');
      }
      return serialsOf(document['serials'])
        .filter((serial) => serial.placeId.equals(store.placeId) && (query.number === undefined || serial.number === query.number))
        .sort((a, b) => (a.number < b.number ? -1 : 1))
        .slice(0, MAX_SERIALS)
        .map((serial) => ({ number: serial.number, storageId: serial.storageId.toHexString(), insertDate: serial.insertDate === null ? null : serial.insertDate.toISOString() }));
    },

    scan: (store, access, code) => deps.scanner.scan(storeCallerOf(store, null), access, code),
  };
}
