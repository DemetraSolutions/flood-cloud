import { Int32, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { createStockRepository, storageKeyOf } from './stock.repository.ts';
import type { StockOrigin, StockRepository, StockRow, StockSetup } from './stock.repository.ts';
import type { StockIndexGuard } from './stock.indexes.ts';
import { collectCatalogIds, resolveStockLines, roundStock } from './stock.resolve.ts';
import type { StockAnomaly, StockLine, StockProduct, StockResolution } from './stock.resolve.ts';

/** Most lines (and modular selections) one call takes: more is a programming error, never an anomaly. */
export const MAX_STOCK_LINES = 500;

/** Most products one call reads from the database to resolve its lines. Above it nothing is moved and `tooManyProducts` is reported. */
export const MAX_CATALOG_PRODUCTS = 2000;

/** How many ids one read of products takes. */
const READ_BATCH = 500;

/** The state a caller wants the stock of an origin to be in: the lines that unload the stock (a sale) and the ones that load it (a return), all in the point of sale of the company. */
export interface StockTarget {
  readonly companyId: ObjectId;
  /** The point of sale that moves its stock. */
  readonly placeId: ObjectId;
  /** The date of the movements this reconciliation writes. */
  readonly date: Date;
  /** The lines that take stock out (sold, consumed, discharged). */
  readonly unload: readonly StockLine[];
  /** The lines that put stock in (returned, loaded). */
  readonly load: readonly StockLine[];
  /** The storage the movements go to or come from, already checked by the caller to be a storage of the point of sale; absent: the storage of the cash desks of the point of sale. */
  readonly storageId?: ObjectId;
  /** The id of the warehouse rule the movements of the type of that rule are written with, already checked by the caller to be a rule of the group; absent (or for a movement of the other type): the rule of the cash desks. */
  readonly ruleId?: string;
  /** The supplier the loaded goods come from, already checked by the caller to be a contact of the group: written in the movements as the legacy does; absent: `null`. */
  readonly supplierId?: ObjectId;
  /** The document the movements are for (its type, date and printed number): copied into them as the legacy does; absent for an origin that is not a document. A manual movement may carry only some of the three (`null` for what it does not have). */
  readonly reference?: { readonly type: string; readonly date: Date | null; readonly number: string | null };
  /** The free note of the movements (a manual movement); absent: `''`. */
  readonly note?: string;
  /** What a manual movement says of each of its products (hexadecimal id): price, tax, discounts, barcode read and supplier list, written in the record of the product instead of its cost; absent for a product (a component of a bill, for example) that has none. */
  readonly details?: ReadonlyMap<string, StockRecordDetail>;
  /** Fields of the movements this backend adds that the legacy has no place for (the customer of an unload, the link of a reversal...): written in the `floodCloud` container of every movement of the reconciliation, which the legacy neither reads nor rewrites. */
  readonly floodCloud?: Readonly<Record<string, unknown>>;
  /** Where the lines that load the stock go when it is not the storage of the lines that unload it (a transfer, a production): another storage, of the same company, of the same or of another point of sale. Needs `storageId`. Absent: the same storage. */
  readonly loadTo?: { readonly placeId: ObjectId; readonly storageId: ObjectId };
  /** The `type` the movements are written with instead of `L` and `D` (`LC` and `DC` of a correction, `LT` and `DT` of a transfer, `LP` and `DP` of a production). */
  readonly types?: StockMovementTypes;
  /** The rules the movements are written with, by the direction of the movement, instead of a rule of the group (an operation that has rules of its own, in the legacy shape); trusted as the caller wrote them. */
  readonly syntheticRules?: Readonly<Partial<Record<'L' | 'D', Readonly<Record<string, unknown>>>>>;
  /** Fields added to the record of a product (hexadecimal id), after the ones the stock writes: the `correctionValue` of a correction. */
  readonly recordExtras?: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
}

/** The `type` of the movements of an operation, by the direction of the stock. */
export interface StockMovementTypes {
  readonly L: string;
  readonly D: string;
}

/** What a manual movement says of a product of its lines: the legacy fields of a record besides the quantity, as the user entered them. */
export interface StockRecordDetail {
  /** The value of the barcode that was read (its `qtLoad` is already in the quantity of the movement); `null` for none. */
  readonly barcode: string | null;
  /** The supplier price list the line comes from; `null` for none. */
  readonly listId: string | null;
  /** The code of the product for the supplier; `null`: the code of the product. */
  readonly supplierCode: string | null;
  /** The name of the product for the supplier; `null` for none. */
  readonly supplierName: string | null;
  /** The unit price, before the discounts. */
  readonly price: number;
  /** The tax rate, in percent. */
  readonly tax: number;
  readonly discount1: number;
  readonly discount2: number;
  readonly discount3: number;
  /** The price after the three discounts, calculated by the caller. */
  readonly discountedPrice: number;
}

/** Who asks for the movements, written in them as the legacy does not know it. */
export interface StockActor {
  /** The operator or user; `null` when none is known. */
  readonly userId: ObjectId | null;
  /** The store key of the server of the point of sale that asked, when it did. */
  readonly storeKeyId?: ObjectId;
}

/** How the reversal of an origin is written when the origin must not depend on the rules of the cash desks (a manual movement being cancelled): with a copy of the rule of the movement it reverses, its type and sign inverted. */
export interface StockReversal {
  /** The rule of the movement being reversed, as stored in it (the type and the sign of the copy are set from the movement that is written). */
  readonly rule: Readonly<Record<string, unknown>>;
  /** The `floodCloud` container of the reversal movements (the link to the movement they reverse). */
  readonly floodCloud: Readonly<Record<string, unknown>>;
  /** The rule of the reversal movements of each direction (`L`: the reversal that loads, a copy of the rule of an unload being reversed), when the movements being reversed have more than one rule (an operation); absent: `rule` for both. */
  readonly rules?: Readonly<Partial<Record<'L' | 'D', Readonly<Record<string, unknown>>>>>;
  /** The `type` of the reversal movements, by direction (the reversal of a transfer is a transfer); absent: `L` and `D`. */
  readonly types?: StockMovementTypes;
}

/** What a reconciliation did. */
export interface StockOutcome {
  /** The movements that were written (none when the origin was already in the wanted state). */
  readonly movementIds: ObjectId[];
  /** What was found wrong and gone around; never an error, the caller decides what to show. */
  readonly anomalies: StockAnomaly[];
}

/** The single entry point of everything that moves the warehouse. */
export interface StockService {
  /** Makes sure the group has the unique index of the origins. It runs outside a transaction: a caller that holds one open (`nested`) calls it before opening it. */
  ensureIndex(principal: ScopeHolder, access: GroupAccess): Promise<void>;
  /**
   * Brings the warehouse of an origin to the state of `target` by writing only the difference between what the origin has moved and what it should have moved: the first application is a reconciliation from nothing, a modification applies the
   * difference, a reversal is a reconciliation towards nothing (`null`), and repeating a reconciliation writes nothing. The movements and the changes of the stock are written in one transaction on the cluster of the group (the one of the caller
   * when `nested`). Nothing comes from a client: the products, the storage, the rules and the feature are read from the database.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param origin What asks for the movements.
   * @param target The wanted state, or `null` to reverse everything the origin moved.
   * @param actor Who asks.
   * @param baseline What the origin has already moved without a movement of its own (a sale the legacy wrote: step VS4a); it is added to the state read from the movements, so only the difference to `target` is written. Absent for nothing.
   * @param reversal Only with a `null` target: the rule and the `floodCloud` the reversal movements are written with, instead of the rule of the cash desks (so a reversal never depends on them); absent: the rule of the cash desks.
   * @returns The movements written and the anomalies.
   * @throws {RangeError} When `target` has more than {@link MAX_STOCK_LINES} lines, a quantity that is not a positive number or an id that is not an id (a bug of the caller).
   */
  reconcileOrigin(principal: ScopeHolder, access: GroupAccess, origin: StockOrigin, target: StockTarget | null, actor: StockActor, baseline?: readonly StockRow[], reversal?: StockReversal): Promise<StockOutcome>;
  /**
   * What the legacy moved for a sale, to adopt it (the movements with its `saleId` and no `origin`): the baseline to save with the sale and to pass to {@link StockService.reconcileOrigin}. Read only, in the transaction of the caller when `nested`.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param saleId The sale.
   * @returns The signed quantities by storage and product, in load units; none for a sale that moved nothing.
   */
  legacyBaseline(principal: ScopeHolder, access: GroupAccess, saleId: ObjectId): Promise<StockRow[]>;
  /**
   * What the legacy moved for a document (the movements with its `documentId` and no `origin`: the unload the legacy wrote for a delivery note it saved), recomputed at every call: the baseline to pass to {@link StockService.reconcileOrigin} when a document of the
   * legacy is changed or deleted by this backend, so its unload is neither repeated nor left behind. Read only, in the transaction of the caller when `nested`.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param documentId The document.
   * @returns The signed quantities by storage and product; none for a document the legacy moved nothing for.
   */
  legacyDocumentBaseline(principal: ScopeHolder, access: GroupAccess, documentId: ObjectId): Promise<StockRow[]>;
  /**
   * Whether the warehouse holds any movement of a document (a movement with its `documentId`): a supplier order whose goods were loaded cannot be deleted. Read only, in the transaction of the caller when `nested`.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param documentId The document.
   * @returns `true` when there is at least one movement.
   */
  hasDocumentMovements(principal: ScopeHolder, access: GroupAccess, documentId: ObjectId): Promise<boolean>;
  /**
   * Rewrites the stock of a storage, for one block of its products, to what the movements that remain say (step MG6, the reset of a storage): the only write of a stock that is not an increment. In one transaction (the caller's when `nested`) it reads the next block of the
   * products that keep a stock in the storage (`_id` after `after`, at most `limit`, never more than `MAX_RESET_BLOCK` of the stock repository), sums the movements of the storage that remain for each of them and sets the stock to that sum (`0` when none remains); the rest of the leaf (`min`, `max`,
   * `location`) and the costs are never touched. A sale or a document that moves one of the products at the same time conflicts with the write, so the block runs again and the sum is always the one of the movements that exist when it commits.
   *
   * @param principal The caller (a job: the group scope of the group).
   * @param access The verified group access.
   * @param storage The storage.
   * @param after The last product of the previous block, `null` for the first.
   * @param limit How many products the block takes.
   * @returns The last product of the block (`null` when there was none) and how many it had: fewer than `limit` means the storage is done.
   */
  resetStorageStock(principal: ScopeHolder, access: GroupAccess, storage: { readonly placeId: ObjectId; readonly storageId: ObjectId }, after: ObjectId | null, limit: number): Promise<{ readonly last: ObjectId | null; readonly count: number }>;
  /**
   * Whether the group has the warehouse module on (`settings.warehouse`) and its rules in the legacy shape. Read only (no transaction is opened; with `nested` the read is part of the one of the caller).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   */
  setup(principal: ScopeHolder, access: GroupAccess): Promise<StockSetup>;
}

/** Collaborators of {@link createStockService}. */
export interface StockServiceDeps {
  /** The database accessor: the real one, or (with `nested`) the one bound to the transaction of the caller. */
  readonly databases: Databases;
  /** Whether `databases` is already the accessor of an open transaction (`sessionDatabases`): the work then joins it instead of opening another one (a sale reconciles its warehouse inside its own transaction). */
  readonly nested?: boolean;
  /** Makes sure the group has the unique index of the origins before its first movement is written. */
  readonly indexes: StockIndexGuard;
  /** Builds the repository over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => StockRepository;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of the movements. */
  readonly newId?: () => ObjectId;
}

/** How a movement of the cash desks is found in the rules of the group: its type, and the flag and the sign it must have. */
const RULE_SHAPES = Object.freeze({
  D: { flag: 'cashD', sign: '-' },
  L: { flag: 'cashL', sign: '+' },
} as const);

/**
 * The warehouse rule the cash desks use for a type of movement: the last rule of the type that has the cash flag (as the legacy does), only if its sign is the one that moves the stock the right way.
 *
 * @param rules The rules of the group.
 * @param type `D` for an unload, `L` for a load.
 * @returns The rule, or `null` when there is none or its sign is wrong.
 */
export function cashWarehouseRule(rules: readonly Readonly<Record<string, unknown>>[], type: 'L' | 'D'): Readonly<Record<string, unknown>> | null {
  const shape = RULE_SHAPES[type];
  const found = rules.filter((rule) => rule['type'] === type && rule[shape.flag] === true).at(-1);
  return found !== undefined && found['quantity'] === shape.sign ? found : null;
}

/** Checks the lines of a target: the bounds and the shape that a caller must have already guaranteed. */
function assertTarget(target: StockTarget): void {
  const all = [...target.unload, ...target.load];
  if (all.length + all.reduce((sum, line) => sum + (line.modularSelections?.length ?? 0), 0) > MAX_STOCK_LINES) {
    throw new RangeError(`A reconciliation takes at most ${String(MAX_STOCK_LINES)} lines`);
  }
  const valid = (id: string, quantity: number): boolean => /^[0-9a-f]{24}$/.test(id) && Number.isFinite(quantity) && quantity > 0;
  for (const line of all) {
    if (!valid(line.productId, line.quantity) || !(line.modularSelections ?? []).every((selection) => valid(selection.productId, selection.quantity))) {
      throw new RangeError('A line of the stock needs a product id and a positive quantity');
    }
  }
}

/** The key of a quantity of an origin: the point of sale, the storage and the product. */
const keyOf = (placeId: ObjectId, storageId: ObjectId, productId: ObjectId): string => `${placeId.toHexString()}|${storageId.toHexString()}|${productId.toHexString()}`;

/**
 * Builds the service of the warehouse movements: the one place that turns what happened (a sale, a return, a document, a manual correction) into movements of the `warehouse` collection and changes of the stock of the products, in the shape
 * the legacy reads (and can reverse), with the origin and a sequence number that make the writes idempotent.
 *
 * @param deps The collaborators.
 */
export function createStockService(deps: StockServiceDeps): StockService {
  const newId = deps.newId ?? (() => new ObjectId());
  const repositoryOver = deps.repositoryOver ?? ((databases: Databases) => createStockRepository(databases));
  /** Runs `work` in a transaction on the cluster of the group, over a repository that makes every read and write part of it (the driver may repeat `work`, so it keeps nothing between attempts but its result). */
  const inTransaction = <T>(principal: ScopeHolder, access: GroupAccess, work: (repository: StockRepository) => Promise<T>): Promise<T> =>
    deps.nested === true ? work(repositoryOver(deps.databases)) : inGroupTransaction(principal, access, deps.databases, (session) => work(repositoryOver(sessionDatabases(deps.databases, session, access.groupId))));

  /** Reads the products the lines need, level by level, and resolves them: every pass resolves again and reads what the previous one found missing, until nothing new is missing. */
  const resolveFromDatabase = async (repository: StockRepository, principal: ScopeHolder, access: GroupAccess, target: StockTarget): Promise<{ readonly unload: StockResolution; readonly load: StockResolution; readonly catalog: Map<string, StockProduct> } | 'tooMany'> => {
    const catalog = new Map<string, StockProduct>();
    const asked = new Set<string>();
    for (;;) {
      const unload = resolveStockLines(target.unload, 'unload', catalog);
      const load = resolveStockLines(target.load, 'load', catalog);
      const wanted = collectCatalogIds([...unload.anomalies, ...load.anomalies]).filter((id) => !asked.has(id));
      if (wanted.length === 0) {
        return { unload, load, catalog };
      }
      if (asked.size + wanted.length > MAX_CATALOG_PRODUCTS) {
        return 'tooMany';
      }
      for (let start = 0; start < wanted.length; start += READ_BATCH) {
        const batch = wanted.slice(start, start + READ_BATCH);
        for (const product of await repository.findProducts(principal, access, batch.map((id) => ObjectId.createFromHexString(id)))) {
          catalog.set(product._id.toHexString(), product);
        }
        batch.forEach((id) => asked.add(id));
      }
    }
  };

  /**
   * The state `target` wants, by storage and product, with the products it was resolved on. `null` when the target cannot be placed (the point of sale has no storage of the cash desks, or the lines need too many products): nothing is
   * moved then and the anomaly says why. A group without the warehouse wants nothing, which reverses what the origin moved before.
   */
  const desiredState = async (repository: StockRepository, principal: ScopeHolder, access: GroupAccess, target: StockTarget, setup: StockSetup, anomalies: StockAnomaly[]): Promise<{ readonly desired: Map<string, StockRow>; readonly catalog: Map<string, StockProduct> } | null> => {
    const desired = new Map<string, StockRow>();
    const catalog = new Map<string, StockProduct>();
    if (!setup.enabled || target.unload.length + target.load.length === 0) {
      return { desired, catalog };
    }
    const cash = target.storageId === undefined ? await repository.readCashStorages(principal, access, target.placeId) : [target.storageId];
    const storageId = cash.at(-1);
    if (storageId === undefined) {
      anomalies.push({ code: 'noCashStorage' });
      return null;
    }
    if (cash.length > 1) {
      anomalies.push({ code: 'multipleCashStorages' });
    }
    const resolved = await resolveFromDatabase(repository, principal, access, target);
    if (resolved === 'tooMany') {
      anomalies.push({ code: 'tooManyProducts' });
      return null;
    }
    anomalies.push(...resolved.unload.anomalies, ...resolved.load.anomalies);
    // The change of each product in each storage: the lines that unload and the lines that load go to the same storage, unless the target says where the load goes.
    const net = new Map<string, { readonly placeId: ObjectId; readonly storageId: ObjectId; readonly productId: ObjectId; value: number }>();
    const loadAt = target.loadTo ?? { placeId: target.placeId, storageId };
    for (const [at, deltas] of [[{ placeId: target.placeId, storageId }, resolved.unload.deltas], [loadAt, resolved.load.deltas]] as const) {
      for (const [productId, delta] of deltas) {
        const id = ObjectId.createFromHexString(productId);
        const key = keyOf(at.placeId, at.storageId, id);
        const known = net.get(key);
        if (known === undefined) {
          net.set(key, { placeId: at.placeId, storageId: at.storageId, productId: id, value: delta });
        } else {
          known.value += delta;
        }
      }
    }
    for (const [key, entry] of net) {
      const value = roundStock(entry.value);
      if (!Number.isFinite(value)) {
        // A stock is never turned into `Infinity` or `NaN` for ever: the product is left alone and the anomaly says so.
        anomalies.push({ code: 'invalidQuantity', productId: entry.productId.toHexString() });
      } else if (value !== 0) {
        desired.set(key, { placeId: entry.placeId, storageId: entry.storageId, productId: entry.productId, companyId: target.companyId, value });
      }
    }
    return { desired, catalog: resolved.catalog };
  };

  /**
   * The snapshot of a product a record of a movement keeps, and its cost. The snapshot is only what the legacy reads from a saved movement: `_id` and `type` for its reversal, `code`, `name` and `measureLoad` for the detail of the movement
   * (never the whole product the legacy copied, to keep the movements small).
   */
  const recordOf = (product: StockProduct | undefined, productId: ObjectId, value: number, detail?: StockRecordDetail, extras?: Readonly<Record<string, unknown>>): Document => {
    const price = product !== undefined && typeof product.weightedAveragePrice === 'number' && Number.isFinite(product.weightedAveragePrice) ? product.weightedAveragePrice : 0;
    const productCode = typeof product?.code === 'string' ? product.code : '';
    if (detail !== undefined) {
      const { price: unit, tax, discount1, discount2, discount3, discountedPrice } = detail;
      const loaded = detail.barcode === null ? undefined : product?.barcode.find((entry) => entry.value === detail.barcode)?.qtLoad;
      return {
        product: product === undefined ? { _id: productId } : { _id: productId, code: product.code, name: product.name, type: product.type, measureLoad: product.measureLoad },
        barcode: detail.barcode,
        listId: detail.listId,
        code: detail.supplierCode ?? productCode,
        name: detail.supplierName,
        quantity: Math.abs(value),
        price: unit,
        tax,
        discount1,
        discount2,
        discount3,
        discountedPrice,
        value,
        // How many load units one unit of the line is: the quantity of the record already has it in (the cost of the line is the price of one unit of the line, so the cost of a load is read from it).
        qtLoad: typeof loaded === 'number' && Number.isFinite(loaded) && loaded > 0 ? loaded : 1,
        ...extras,
      };
    }
    return {
      product:
        product === undefined
          ? { _id: productId }
          : { _id: productId, code: product.code, name: product.name, type: product.type, measureLoad: product.measureLoad },
      barcode: null,
      listId: null,
      code: productCode,
      name: null,
      quantity: Math.abs(value),
      price,
      discount1: 0,
      discount2: 0,
      discount3: 0,
      discountedPrice: price,
      value,
      ...extras,
    };
  };

  /** The differences between the wanted state and the current one, by storage and product, rounded; a zero is nothing to do. */
  const differencesOf = (desired: ReadonlyMap<string, StockRow>, current: ReadonlyMap<string, StockRow>): StockRow[] => {
    const differences: StockRow[] = [];
    for (const key of new Set([...desired.keys(), ...current.keys()])) {
      const wanted = desired.get(key);
      const value = roundStock((wanted?.value ?? 0) - (current.get(key)?.value ?? 0));
      if (value !== 0) {
        differences.push({ ...(wanted ?? current.get(key)!), value });
      }
    }
    return differences;
  };

  /** Writes the movements that make the differences real: one unload and one load for each storage, the stock changed in the same transaction. */
  const writeMovements = async (
    repository: StockRepository,
    principal: ScopeHolder,
    access: GroupAccess,
    input: { readonly origin: StockOrigin; readonly actor: StockActor; readonly date: Date; readonly rules: StockSetup['rules']; readonly ruleId: string | undefined; readonly reference: StockTarget['reference']; readonly supplierId: ObjectId | undefined; readonly note: string | undefined; readonly details: StockTarget['details']; readonly floodCloud: StockTarget['floodCloud']; readonly types: StockMovementTypes | undefined; readonly synthetic: StockTarget['syntheticRules']; readonly extras: StockTarget['recordExtras']; readonly reversal: StockReversal | undefined; readonly products: Map<string, StockProduct>; readonly differences: readonly StockRow[] },
    anomalies: StockAnomaly[],
  ): Promise<ObjectId[]> => {
    const { origin, actor, products, differences } = input;
    const unknown = differences.map((row) => row.productId).filter((id) => !products.has(id.toHexString()));
    for (let start = 0; start < unknown.length; start += READ_BATCH) {
      for (const product of await repository.findProducts(principal, access, unknown.slice(start, start + READ_BATCH))) {
        products.set(product._id.toHexString(), product);
      }
    }
    let seq = await repository.countMovements(principal, access, origin);
    const storages = new Map<string, StockRow[]>();
    for (const row of differences) {
      const key = `${row.placeId.toHexString()}|${row.storageId.toHexString()}`;
      storages.set(key, [...(storages.get(key) ?? []), row]);
    }
    const movementIds: ObjectId[] = [];
    for (const all of storages.values()) {
      for (const type of ['D', 'L'] as const) {
        const rows = all.filter((row) => (type === 'D') === (row.value < 0));
        const chosen = input.ruleId === undefined ? undefined : input.rules.find((candidate) => candidate['id'] === input.ruleId && candidate['type'] === type);
        const synthetic = input.synthetic?.[type];
        const rule =
          rows.length === 0
            ? null
            : input.reversal !== undefined
              ? { ...(input.reversal.rules?.[type] ?? input.reversal.rule), type, quantity: RULE_SHAPES[type].sign }
              : synthetic !== undefined
                ? synthetic
                : chosen === undefined
                  ? cashWarehouseRule(input.rules, type)
                  : chosen['quantity'] === RULE_SHAPES[type].sign
                    ? chosen
                    : null;
        if (rows.length > 0 && rule === null) {
          anomalies.push({ code: 'ruleMissing', type });
        }
        const records: Document[] = [];
        const moved = rule === null ? [] : rows;
        // One write for the stock of all the products of the movement; the ones that are not there come back, each to become its own anomaly.
        const missing = await repository.addToStock(principal, access, moved.map((row) => ({ productId: row.productId, placeId: row.placeId, storageId: row.storageId, delta: row.value })));
        for (const row of moved) {
          if (!missing.has(row.productId.toHexString())) {
            records.push(recordOf(products.get(row.productId.toHexString()), row.productId, row.value, input.details?.get(row.productId.toHexString()), input.extras?.get(row.productId.toHexString())));
          } else {
            anomalies.push({ code: 'productMissing', productId: row.productId.toHexString() });
          }
        }
        if (rule !== null && records.length > 0) {
          const id = newId();
          const now = new Date(deps.now());
          const { placeId, storageId, companyId } = rows[0]!;
          await repository.insertMovement(principal, access, {
            _id: id,
            type: input.types?.[type] ?? type,
            rule: { ...rule },
            date: input.date,
            companyId,
            placeId,
            storageId,
            saleId: origin.kind === 'sale' ? origin.id : null,
            ...(origin.kind === 'document' ? { documentId: origin.id } : {}),
            supplierId: input.supplierId ?? null,
            documentType: input.reference?.type ?? '',
            documentDate: input.reference?.date ?? null,
            documentNumber: input.reference?.number ?? null,
            note: input.note ?? '',
            records,
            insertDate: now,
            updateDate: now,
            origin: { kind: origin.kind, id: origin.id, seq: new Int32(seq) },
            userId: actor.userId,
            ...(actor.storeKeyId === undefined ? {} : { storeKeyId: actor.storeKeyId }),
            ...((input.reversal?.floodCloud ?? input.floodCloud) === undefined ? {} : { floodCloud: { ...(input.reversal?.floodCloud ?? input.floodCloud) } }),
          });
          seq += 1;
          movementIds.push(id);
        }
      }
    }
    return movementIds;
  };

  /**
   * The baseline of an origin the legacy wrote, as far as it still describes the warehouse: the rows of a storage that has a completed reset are replaced by what the legacy movements of the origin in that storage are now (after the reset: none, or the ones written after it), so that cancelling a sale or a document after a reset never gives back what the reset deleted. With no baseline, or none in a reset storage, it is the baseline itself (one indexed read at most).
   */
  const adoptedBaseline = async (repository: StockRepository, principal: ScopeHolder, access: GroupAccess, origin: StockOrigin, baseline: readonly StockRow[]): Promise<readonly StockRow[]> => {
    if (baseline.length === 0) {
      return baseline;
    }
    const reset = await repository.resetStorages(principal, access, [...new Map(baseline.map((row) => [storageKeyOf(row), { placeId: row.placeId, storageId: row.storageId }])).values()]);
    if (reset.size === 0) {
      return baseline;
    }
    const now = await repository.legacyState(principal, access, origin.kind === 'document' ? { documentId: origin.id } : { saleId: origin.id });
    return [...baseline.filter((row) => !reset.has(storageKeyOf(row))), ...now.filter((row) => reset.has(storageKeyOf(row)))];
  };

  const reconcile = async (repository: StockRepository, principal: ScopeHolder, access: GroupAccess, origin: StockOrigin, target: StockTarget | null, actor: StockActor, baseline: readonly StockRow[], reversal: StockReversal | undefined): Promise<StockOutcome> => {
    const anomalies: StockAnomaly[] = [];
    let setup: StockSetup | undefined;
    let wanted: { readonly desired: Map<string, StockRow>; readonly catalog: Map<string, StockProduct> } | null = { desired: new Map(), catalog: new Map() };
    if (target !== null) {
      setup = await repository.readSetup(principal, access);
      wanted = await desiredState(repository, principal, access, target, setup, anomalies);
    }
    let movementIds: ObjectId[] = [];
    if (wanted !== null) {
      const current = new Map<string, StockRow>();
      for (const row of [...(await repository.currentState(principal, access, origin)), ...(await adoptedBaseline(repository, principal, access, origin, baseline))]) {
        const key = keyOf(row.placeId, row.storageId, row.productId);
        const known = current.get(key);
        current.set(key, known === undefined ? row : { ...known, value: roundStock(known.value + row.value) });
      }
      const differences = differencesOf(wanted.desired, current);
      if (differences.length > 0) {
        // A manual write on a storage that is being reset is refused, inside the transaction that would write it. A sale or a document is never refused: the reset recomputes the stock from the movements that remain, so what they write stays coherent.
        if (origin.kind === 'manual' && (await repository.hasActiveStorageReset(principal, access, [...new Map(differences.map((row) => [storageKeyOf(row), { placeId: row.placeId, storageId: row.storageId }])).values()]))) {
          throw new AppError('CONFLICT', { details: [{ field: 'storageId', issue: 'resetInProgress' }] });
        }
        setup ??= await repository.readSetup(principal, access);
        movementIds = await writeMovements(repository, principal, access, { origin, actor, date: target?.date ?? new Date(deps.now()), rules: setup.rules, ruleId: target?.ruleId, reference: target?.reference, supplierId: target?.supplierId, note: target?.note, details: target?.details, floodCloud: target?.floodCloud, types: target?.types ?? reversal?.types, synthetic: target?.syntheticRules, extras: target?.recordExtras, reversal, products: wanted.catalog, differences }, anomalies);
      }
    }
    const seen = new Set<string>();
    return {
      movementIds,
      anomalies: anomalies.filter((anomaly) => {
        const key = 'productId' in anomaly ? `${anomaly.code}:${anomaly.productId}` : anomaly.code === 'ruleMissing' ? `ruleMissing:${anomaly.type}` : anomaly.code;
        return !seen.has(key) && seen.add(key);
      }),
    };
  };

  return {
    ensureIndex: (principal, access) => deps.indexes.ensure(principal, access),

    setup: (principal, access) => repositoryOver(deps.databases).readSetup(principal, access),

    resetStorageStock: (principal, access, storage, after, limit) => inTransaction(principal, access, (repository) => repository.recomputeStorageStock(principal, access, storage.placeId, storage.storageId, after, limit)),

    legacyBaseline: (principal, access, saleId) => inTransaction(principal, access, (repository) => repository.legacyState(principal, access, { saleId })),

    legacyDocumentBaseline: (principal, access, documentId) => inTransaction(principal, access, (repository) => repository.legacyState(principal, access, { documentId })),

    hasDocumentMovements: (principal, access, documentId) => inTransaction(principal, access, (repository) => repository.hasDocumentMovements(principal, access, documentId)),

    reconcileOrigin: async (principal, access, origin, target, actor, baseline = [], reversal) => {
      if (target !== null) {
        assertTarget(target);
      }
      if (deps.nested !== true) {
        await deps.indexes.ensure(principal, access);
      }
      return inTransaction(principal, access, (repository) => reconcile(repository, principal, access, origin, target, actor, baseline, reversal));
    },
  };
}
