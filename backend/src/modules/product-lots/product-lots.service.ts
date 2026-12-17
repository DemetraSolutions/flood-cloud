import { Int32, ObjectId } from 'mongodb';
import { lotLeavesOf } from '../stock/stock.tracking.ts';
import type { Document } from 'mongodb';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { isRecord, recordsOf } from '../groups/catalogs/kit.ts';
import { serialsOf } from '../stock/stock.tracking.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import { placesOf, serialViews, stockByLot } from './product-lots.stock.ts';
import type { SerialView, StockSlot } from './product-lots.stock.ts';
import { isEditableProduct } from '../products/products.availability.ts';
import { isLotBarcodeRow } from '../products/products.barcodes.ts';
import type { ProductLinks } from '../products/products.links.ts';
import type { ProductsRepository } from '../products/products.repository.ts';
import { productVersion } from '../products/products.service.ts';
import { MAX_LOTS, lotHasStock, lotsOf, trackingOf } from '../products/products.tracking.ts';
import { generateLotBarcode, lotView, lotViews } from './product-lots.mapper.ts';
import type { LotView } from './product-lots.mapper.ts';
import type { CreateLotBody, PatchLotBody } from './product-lots.schemas.ts';

/** How many generated barcodes are tried at most for one lot before the request is refused. */
export const MAX_BARCODE_ATTEMPTS = 5;

/** The lots of a product with the version of the product (the `ETag` of the read, the `If-Match` of the next write). */
export interface LotsResult {
  readonly items: readonly LotView[];
  readonly version: string;
  /** What belongs to no lot in each storage (LT2); only for a caller with `warehouse:read`, in the points of sale of his perimeter. */
  readonly unassigned?: readonly StockSlot[];
}

/** One lot with the new version of its product. */
export interface LotResult {
  readonly lot: LotView;
  readonly version: string;
}

/** The master data of the lots of a product (D-42, step LT1): the stock by lot belongs to the stock service (step LT2). */
export interface ProductLotsService {
  /**
   * Every lot of a product (at most {@link MAX_LOTS}), the soonest expiry first. Reads need no state of the product: a product in the trash or without tracking answers too. A caller with `warehouse:read` also gets the stock of each lot by storage and what belongs to no lot (LT2),
   * limited to the points of sale of his perimeter.
   *
   * @throws {AppError} `FEATURE_DISABLED` when the group lacks `warehouse`; `NOT_FOUND` for a product of another group, or one a company or place administrator does not reach.
   */
  list(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId): Promise<LotsResult>;
  /**
   * The serial numbers in stock of a product, sorted by number, in the points of sale of the perimeter of the caller (LT2). Needs `warehouse:read` (the route requires it).
   *
   * @throws {AppError} `FEATURE_DISABLED` when the group lacks `warehouse`; `NOT_FOUND` for a product of another group, or one a company or place administrator does not reach.
   */
  serials(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId): Promise<readonly SerialView[]>;
  /**
   * Adds a lot, with its barcode when one is given or asked for, in one conditional write of the product.
   *
   * @param expected The version of the product the client read (`If-Match`).
   * @throws {AppError} `FEATURE_DISABLED`; `NOT_FOUND`; `FORBIDDEN` for a product that is not wholly the caller's; `CONFLICT` (`trashed` for a product in the trash, `notLotTracked` for one that does not track lots, `lotCodeTaken`, `barcodeTaken`, `barcodeGenerationFailed`); `PRECONDITION_FAILED` when the product changed since it was read (also
   * for the request that loses the race with another write); `VALIDATION_ERROR` (`expiry` `required` for a product with expiry dates, `supplierId` `incorrect`, `lots` `lotLimitReached`).
   */
  create(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId, expected: string, body: CreateLotBody, client: ClientContext): Promise<LotResult>;
  /**
   * Changes a lot: its code, expiry, supplier and barcode (a text sets or replaces it, `null` removes it, `generateBarcode` makes a new one). A request that changes nothing writes and records nothing.
   *
   * @throws {AppError} The errors of {@link ProductLotsService.create}; `NOT_FOUND` also for a lot the product does not have.
   */
  update(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId, lotId: ObjectId, expected: string, body: PatchLotBody, client: ClientContext): Promise<LotResult>;
  /**
   * Removes a lot and its barcode.
   *
   * @returns The new version of the product.
   * @throws {AppError} The errors of {@link ProductLotsService.create}; `CONFLICT` `lotHasStock` while any storage holds a quantity of the lot other than zero.
   */
  remove(principal: AuthPrincipal, access: GroupAccess, productId: ObjectId, lotId: ObjectId, expected: string, client: ClientContext): Promise<string>;
}

/** Collaborators of {@link createProductLotsService}. */
export interface ProductLotsServiceDeps {
  readonly repository: Pick<ProductsRepository, 'findById' | 'update' | 'usingValues'>;
  /** The points of sale of the perimeter of the caller (the stock by lot is shown only where he reaches); without it no stock is shown. */
  readonly directory?: Pick<GroupDirectoryRepository, 'findPlaces'>;
  /** The check of a supplier: a contact of the group that is a supplier and is not in the trash, as the load of the warehouse requires. */
  readonly links: ProductLinks;
  readonly activityLog: ActivityLog;
  /** Secret key of the versions (`VERSION_HMAC_KEY`). */
  readonly versionKey: Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of the lots. */
  readonly newId?: () => ObjectId;
  /** Generator of the internal barcodes of the lots; {@link generateLotBarcode} by default. */
  readonly newBarcode?: () => string;
}

const field = (name: string, issue: string): ErrorDetail => ({ field: name, issue });
const conflict = (name: string, issue: string): AppError => new AppError('CONFLICT', { details: [field(name, issue)] });
const invalid = (name: string, issue: string): AppError => new AppError('VALIDATION_ERROR', { details: [field(name, issue)] });

/** The stored list as a list (anything else is none). */
const listOf = (raw: unknown): unknown[] => (Array.isArray(raw) ? (raw as unknown[]) : []);

/** Whether an element of the stored `lots` is the lot with the id. */
const isLot = (item: unknown, lotId: ObjectId): boolean => isRecord(item) && item['_id'] instanceof ObjectId && item['_id'].equals(lotId);

/**
 * Builds the service of the lots of a product. A lot is written with the product: the list `lots` and the row of `barcode` that carries its `lotId` change in one update that requires the product to be as it was read (its date, its
 * lots and its barcodes), so two requests that read the same product cannot both succeed: the second one is `412` and the lot cap and the uniqueness of the codes hold without a lock.
 *
 * @param deps The repository and the collaborators.
 */
export function createProductLotsService(deps: ProductLotsServiceDeps): ProductLotsService {
  const { repository, links, activityLog, versionKey } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const newBarcode = deps.newBarcode ?? (() => generateLotBarcode());

  const requireWarehouse = (access: GroupAccess): void => {
    if (!access.features.warehouse) {
      throw new AppError('FEATURE_DISABLED');
    }
  };
  const found = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Document> => {
    requireWarehouse(access);
    const document = await repository.findById(principal, access, id);
    if (document === null) {
      throw new AppError('NOT_FOUND');
    }
    return document;
  };
  /** The product of a write: wholly the caller's, out of the trash, at the version the client read, and tracked by lots. */
  const foundForWrite = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string): Promise<Document> => {
    const stored = await found(principal, access, id);
    if (!isEditableProduct(principal, stored['placesAvailability'])) {
      throw new AppError('FORBIDDEN');
    }
    if (stored['trash'] === true) {
      throw conflict('trashed', 'incorrect');
    }
    if (productVersion(stored, versionKey) !== expected) {
      throw new AppError('PRECONDITION_FAILED');
    }
    if (!['lot', 'lotExpiry'].includes(trackingOf(stored))) {
      throw conflict('tracking', 'notLotTracked');
    }
    return stored;
  };
  /** The points of sale (hexadecimal ids) of the stock and serial numbers of a product that the caller reaches. */
  const reachable = async (principal: AuthPrincipal, access: GroupAccess, stored: Document, serials = serialsOf(stored['serials'])): Promise<Set<string>> =>
    new Set((await deps.directory!.findPlaces(principal, access, placesOf(stored['quantity'], serials))).map((place) => place.id.toHexString()));
  /** The date of a change: strictly after the date read, so that two changes within the same millisecond still have different versions. */
  const dateAfter = (read: unknown): Date => {
    const clock = new Date(deps.now());
    return read instanceof Date && read.getTime() >= clock.getTime() ? new Date(read.getTime() + 1) : clock;
  };
  const sameCode = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

  /** The barcode values of the other products of the group (not in the trash) among some, and of this product among the rows that are not the lot's own. */
  const takenAmong = async (principal: AuthPrincipal, access: GroupAccess, stored: Document, values: readonly string[], ownLot: ObjectId | null): Promise<Set<string>> => {
    const own = recordsOf(stored['barcode']).filter((row) => !(isLotBarcodeRow(row) && ownLot !== null && (row['lotId'] as ObjectId).equals(ownLot))).flatMap((row) => (typeof row['value'] === 'string' ? [row['value']] : []));
    const others = await repository.usingValues(principal, access, stored['_id'] as ObjectId, { code: null, plu: null, barcodes: values });
    const used = others.flatMap((other) => recordsOf(other['barcode']).flatMap((row) => (typeof row['value'] === 'string' ? [row['value']] : [])));
    return new Set([...own, ...used].filter((value) => values.includes(value)));
  };
  /** A barcode a request gives: refused with `barcodeTaken` when any product of the group, this one included, already uses it. */
  const assertFreeBarcode = async (principal: AuthPrincipal, access: GroupAccess, stored: Document, value: string, ownLot: ObjectId | null): Promise<void> => {
    if ((await takenAmong(principal, access, stored, [value], ownLot)).size > 0) {
      throw conflict('barcode', 'barcodeTaken');
    }
  };
  /** A generated barcode: the first of {@link MAX_BARCODE_ATTEMPTS} random values the group does not use (one read for all of them). */
  const freshBarcode = async (principal: AuthPrincipal, access: GroupAccess, stored: Document, ownLot: ObjectId | null): Promise<string> => {
    const candidates = Array.from({ length: MAX_BARCODE_ATTEMPTS }, () => newBarcode());
    const taken = await takenAmong(principal, access, stored, candidates, ownLot);
    const free = candidates.find((candidate) => !taken.has(candidate));
    if (free === undefined) {
      throw conflict('barcode', 'barcodeGenerationFailed');
    }
    return free;
  };
  const assertSupplier = async (principal: AuthPrincipal, access: GroupAccess, supplierId: string): Promise<void> => {
    if ((await links.invalid(principal, access, 'suppliers', [supplierId])).length > 0) {
      throw invalid('supplierId', 'incorrect');
    }
  };
  const assertExpiry = (stored: Document, expiry: Date | null): void => {
    if (trackingOf(stored) === 'lotExpiry' && expiry === null) {
      throw invalid('expiry', 'required');
    }
  };
  /** Writes the new lots and barcodes of a product, only if it is still as it was read. */
  const write = async (principal: AuthPrincipal, access: GroupAccess, stored: Document, next: { readonly lots: unknown[]; readonly barcode: unknown[] | undefined; readonly stockLeaves?: readonly string[] }): Promise<{ readonly document: Document; readonly version: string }> => {
    const id = stored['_id'] as ObjectId;
    const updateDate = dateAfter(stored['updateDate']);
    const set: Document = { lots: next.lots, ...(next.barcode === undefined ? {} : { barcode: next.barcode }) };
    // A deletion also guards the whole stock as read and removes the leaves of the lot (zeros included) in the same update: a stock move that comes between the read and the write makes it `412`.
    const leaves = next.stockLeaves ?? [];
    const readValues = Object.fromEntries([...Object.keys(set), ...(next.stockLeaves === undefined ? [] : ['quantity'])].map((path) => [path, stored[path]]));
    // The change of the lots and of the row of the barcode is one update guarded by the date, the places, the lots and the barcodes read: a competing write makes it `412`, whatever it was.
    if ((await repository.update(principal, access, id, { set, unset: Object.fromEntries(leaves.map((path) => [path, ''])), updateDate, readPlaces: stored['placesAvailability'], readValues }, stored['updateDate'])) === 'conflict') {
      throw new AppError('PRECONDITION_FAILED');
    }
    const document: Document = { ...stored, ...set, updateDate };
    return { document, version: productVersion(document, versionKey) };
  };
  /**
   * After a barcode was written, asks again whether another product has the same value now (two products may pick one value in the same instant: there is no unique index). If so the change just made is undone
   * with an update that applies only if the product still is as it was written, and the request is `409`.
   */
  const confirmFree = async (principal: AuthPrincipal, access: GroupAccess, before: Document, written: Document, value: string | null): Promise<void> => {
    if (value === null) {
      return;
    }
    const id = before['_id'] as ObjectId;
    const others = await repository.usingValues(principal, access, id, { code: null, plu: null, barcodes: [value] });
    if (!others.some((other) => recordsOf(other['barcode']).some((row) => row['value'] === value))) {
      return;
    }
    const back: Document = { lots: before['lots'] ?? [], barcode: before['barcode'] ?? [] };
    await repository.update(principal, access, id, { set: back, unset: {}, updateDate: dateAfter(written['updateDate']), readPlaces: written['placesAvailability'], readValues: { lots: written['lots'], barcode: written['barcode'] } }, written['updateDate']);
    throw conflict('barcode', 'barcodeTaken');
  };
  const record = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, productId: ObjectId, lotId: ObjectId, action: 'product.lotCreated' | 'product.lotUpdated' | 'product.lotDeleted') =>
    recordDataChange(activityLog, {
      actor: actorOf(principal),
      groupId: access.groupId,
      resource: { type: 'product', id: productId.toHexString() },
      action,
      before: undefined,
      after: undefined,
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
      metadata: { lotId: lotId.toHexString() },
    });
  /** The barcode rows of a product with the lot's row set to a value (`null` removes it). */
  const withLotRow = (barcode: unknown, lotId: ObjectId, value: string | null): unknown[] => {
    const rows = listOf(barcode);
    const own = rows.findIndex((item) => isLotBarcodeRow(item) && (item['lotId'] as ObjectId).equals(lotId));
    if (value === null) {
      return rows.filter((_, index) => index !== own);
    }
    return own === -1 ? [...rows, { value, qtLoad: new Int32(1), qtSale: new Int32(1), lotId }] : rows.map((item, index) => (index === own ? { ...(item as Document), value } : item));
  };

  return {
    list: async (principal, access, productId) => {
      const stored = await found(principal, access, productId);
      const items = lotViews(stored);
      const version = productVersion(stored, versionKey);
      if (deps.directory === undefined || !hasPermission(principal, 'warehouse:read')) {
        return { items, version };
      }
      const allowed = await reachable(principal, access, stored);
      const stock = stockByLot(stored['quantity'], allowed);
      return { items: items.map((item) => ({ ...item, stock: stock.lots.get(item.id) ?? [] })), version, unassigned: stock.unassigned };
    },

    serials: async (principal, access, productId) => {
      const stored = await found(principal, access, productId);
      const serials = serialsOf(stored['serials']);
      return serialViews(serials, await reachable(principal, access, stored, serials));
    },

    create: async (principal, access, productId, expected, body, client) => {
      const stored = await foundForWrite(principal, access, productId, expected);
      const lots = listOf(stored['lots']);
      if (lots.length >= MAX_LOTS) {
        throw invalid('lots', 'lotLimitReached');
      }
      if (lotsOf(lots).some((lot) => sameCode(lot.code, body.code))) {
        throw conflict('code', 'lotCodeTaken');
      }
      const expiry = body.expiry ?? null;
      assertExpiry(stored, expiry);
      if (body.supplierId !== undefined && body.supplierId !== null) {
        await assertSupplier(principal, access, body.supplierId);
      }
      let barcode: string | null = null;
      if (typeof body.barcode === 'string') {
        await assertFreeBarcode(principal, access, stored, body.barcode, null);
        barcode = body.barcode;
      } else if (body.generateBarcode === true) {
        barcode = await freshBarcode(principal, access, stored, null);
      }
      const id = newId();
      const now = dateAfter(stored['updateDate']);
      const lot: Document = { _id: id, code: body.code, expiry, supplierId: body.supplierId === undefined || body.supplierId === null ? null : ObjectId.createFromHexString(body.supplierId), insertDate: now, updateDate: now };
      const written = await write(principal, access, stored, { lots: [...lots, lot], barcode: barcode === null ? undefined : withLotRow(stored['barcode'], id, barcode) });
      await confirmFree(principal, access, stored, written.document, barcode);
      await record(principal, access, client, productId, id, 'product.lotCreated');
      return { lot: lotView(lotsOf([lot])[0]!, written.document['barcode']), version: written.version };
    },

    update: async (principal, access, productId, lotId, expected, body, client) => {
      const stored = await foundForWrite(principal, access, productId, expected);
      const lots = listOf(stored['lots']);
      const current = lotsOf(lots).find((lot) => lot.id.equals(lotId));
      if (current === undefined) {
        throw new AppError('NOT_FOUND');
      }
      if (body.code !== undefined && !sameCode(current.code, body.code) && lotsOf(lots).some((lot) => sameCode(lot.code, body.code!))) {
        throw conflict('code', 'lotCodeTaken');
      }
      const expiry = body.expiry === undefined ? current.expiry : body.expiry;
      assertExpiry(stored, expiry);
      const supplier = body.supplierId === undefined ? current.supplierId : body.supplierId === null ? null : ObjectId.createFromHexString(body.supplierId);
      if (body.supplierId !== undefined && body.supplierId !== null && !(current.supplierId?.toHexString() === body.supplierId)) {
        await assertSupplier(principal, access, body.supplierId);
      }
      const currentBarcode = lotView(current, stored['barcode']).barcode;
      let barcode = currentBarcode;
      if (body.barcode === null) {
        barcode = null;
      } else if (typeof body.barcode === 'string' && body.barcode !== currentBarcode) {
        await assertFreeBarcode(principal, access, stored, body.barcode, lotId);
        barcode = body.barcode;
      } else if (body.generateBarcode === true) {
        barcode = await freshBarcode(principal, access, stored, lotId);
      }
      const code = body.code ?? current.code;
      const unchanged = code === current.code && expiry?.getTime() === current.expiry?.getTime() && supplier?.toHexString() === current.supplierId?.toHexString() && barcode === currentBarcode;
      if (unchanged) {
        return { lot: lotView(current, stored['barcode']), version: productVersion(stored, versionKey) };
      }
      const now = dateAfter(stored['updateDate']);
      const next = lots.map((item) => (isLot(item, lotId) ? { ...(item as Document), code, expiry, supplierId: supplier, updateDate: now } : item));
      const written = await write(principal, access, stored, { lots: next, barcode: barcode === currentBarcode ? undefined : withLotRow(stored['barcode'], lotId, barcode) });
      await confirmFree(principal, access, stored, written.document, barcode === currentBarcode ? null : barcode);
      await record(principal, access, client, productId, lotId, 'product.lotUpdated');
      return { lot: lotView(lotsOf(next).find((lot) => lot.id.equals(lotId))!, written.document['barcode']), version: written.version };
    },

    remove: async (principal, access, productId, lotId, expected, client) => {
      const stored = await foundForWrite(principal, access, productId, expected);
      const lots = listOf(stored['lots']);
      if (!lotsOf(lots).some((lot) => lot.id.equals(lotId))) {
        throw new AppError('NOT_FOUND');
      }
      if (lotHasStock(stored['quantity'], lotId)) {
        throw conflict('lot', 'lotHasStock');
      }
      const written = await write(principal, access, stored, { lots: lots.filter((item) => !isLot(item, lotId)), barcode: withLotRow(stored['barcode'], lotId, null), stockLeaves: lotLeavesOf(stored['quantity'], lotId) });
      await record(principal, access, client, productId, lotId, 'product.lotDeleted');
      return written.version;
    },
  };
}
