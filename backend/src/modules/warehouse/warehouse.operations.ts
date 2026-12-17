import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { stockActorOf } from './warehouse.caller.ts';
import type { WarehouseCaller } from './warehouse.caller.ts';
import { MAX_CATALOG_PRODUCTS } from '../stock/stock.service.ts';
import type { StockActor, StockMovementTypes, StockOutcome, StockRecordDetail, StockTarget } from '../stock/stock.service.ts';
import { SOFT_ANOMALIES, collectCatalogIds, resolveStockLines, roundStock } from '../stock/stock.resolve.ts';
import { storageKeyOf } from '../stock/stock.repository.ts';
import { UNASSIGNED } from '../stock/stock.tracking.ts';
import type { TrackedProduct } from '../stock/stock.tracking.ts';
import { allocationProblems, refusing, trackedProblems } from './warehouse.tracking.ts';
import type { TrackedLine } from './warehouse.tracking.ts';
import type { StockLine, StockProduct } from '../stock/stock.resolve.ts';
import type { Databases } from '../../db/databases.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { MovementDetail } from './warehouse.mapper.ts';
import type { WarehouseProduct, WarehouseRepository } from './warehouse.repository.ts';
import type { AdjustmentBody, AdjustmentLine, ProductionBody, StorageRef, TransferBody } from './warehouse.schemas.ts';
import type { WarehouseDeps } from './warehouse.service.ts';

/** The three operations a request writes in one transaction, each one an origin of its own with the movements linked by `floodCloud.operation`. */
export type OperationKind = 'adjustment' | 'transfer' | 'production';

/** The letter of the legacy for each kind (`LC`/`DC`, `LT`/`DT`, `LP`/`DP`): the `type` of its movements and the name of its rule. */
const KIND_LETTERS: Readonly<Record<OperationKind, 'C' | 'T' | 'P'>> = Object.freeze({ adjustment: 'C', transfer: 'T', production: 'P' });

/**
 * The `type` of the movements of an operation by the direction of the stock: a load and an unload of a correction are `LC` and `DC`, of a transfer `LT` and `DT`, of a production `LP` and `DP`.
 *
 * @param kind The kind of operation.
 */
export function movementTypesOf(kind: OperationKind): StockMovementTypes {
  const letter = KIND_LETTERS[kind];
  return { L: `L${letter}`, D: `D${letter}` };
}

/**
 * The rule the movements of an operation are written with, in the shape the legacy backoffice gives them (`Default C`, `Default T` or `Default P`, no id, not tied to the cash desks), so the legacy reads and can reverse them. It never depends on the rules of the group.
 *
 * @param kind The kind of operation.
 * @param type `L` for the movement that loads, `D` for the one that unloads.
 */
export function syntheticRuleOf(kind: OperationKind, type: 'L' | 'D'): Document {
  const sign = type === 'L' ? '+' : '-';
  return { cashD: false, cashL: false, counterpart: '', default: true, id: '', name: `Default ${KIND_LETTERS[kind]}`, priceType: '', quantity: sign, subtype: '', type, useLoadUnit: false, value: sign };
}

/** What a request that writes an operation answers: the operation and the movements it wrote (with their lines), or none when there was nothing to write. */
export interface OperationResult {
  /** The operation; `null` when nothing was written. */
  readonly operation: { readonly id: string; readonly kind: OperationKind } | null;
  /** The movements, in the order they were written. */
  readonly movements: MovementDetail[];
  /** `true` when there was nothing to write (a correction whose counted quantities are the stock): no movement, nothing changed. */
  readonly unchanged: boolean;
}

/** The business rules of the operations. */
export interface WarehouseOperations {
  /**
   * Corrects the stock of a storage to the quantities counted: reads the stock inside the transaction and writes the difference of each product (positive in a `LC` movement, negative in a `DC` one); a product with no difference is ignored. A sale that moves one
   * of the products at the same time makes the transaction repeat, so the difference is always the one against the stock that is written over.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param client The client of the request, for the activity log.
   * @throws {AppError} `VALIDATION_ERROR`: `placeId`, `storageId` `incorrect`; `lines.N.productId` `incorrect` (not a product of the group) or `notAllowed` (a service, or a product not kept in stock) or `invalidStock` (its stock is not a number);
   * `lines` `incorrect` when the stock could not move one of the products; `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  adjust(principal: WarehouseCaller, access: GroupAccess, body: AdjustmentBody, client: ClientContext): Promise<OperationResult>;
  /**
   * Moves quantities from a storage to another one of the same company: a `DT` movement on the origin and a `LT` one on the destination, in one transaction.
   *
   * @throws {AppError} `VALIDATION_ERROR`: `from.placeId`, `from.storageId`, `to.placeId`, `to.storageId` `incorrect` (not found, outside the perimeter, or the two points of sale are of different companies: `to.placeId`), `lines.N.productId` `incorrect` or `notAllowed`, `lines` `incorrect`.
   */
  transfer(principal: WarehouseCaller, access: GroupAccess, body: TransferBody, client: ClientContext): Promise<OperationResult>;
  /**
   * Makes a product of its components: a `LP` movement of the finished product and a `DP` one of the components (quantity of the bill times the waste, nested bills included), in one transaction. The finished product is loaded with the cost of its components (the sum of
   * their weighted average costs for one unit) and the costs of the products are not changed.
   *
   * @throws {AppError} `VALIDATION_ERROR`: as for a transfer, and `productId` `incorrect` (not a product of the group, or its bill could not be read) or `notAllowed` (a service, a product not kept in stock, or with no components); `lines` `incorrect`.
   */
  produce(principal: WarehouseCaller, access: GroupAccess, body: ProductionBody, client: ClientContext): Promise<OperationResult>;
}

/** What the operations need of the service that holds the movements. */
export interface OperationHelpers {
  readonly deps: WarehouseDeps;
  /** The company of a point of sale of the perimeter of the caller that has the storage (`incorrect` on `<prefix>placeId` or `<prefix>storageId` otherwise). */
  readonly storageOf: (principal: WarehouseCaller, access: GroupAccess, ref: StorageRef, prefix: string) => Promise<ObjectId>;
  /** One movement in the perimeter of the caller, as the detail shows it. */
  readonly read: (reader: WarehouseRepository, principal: WarehouseCaller, access: GroupAccess, id: ObjectId) => Promise<{ readonly stored: Document; readonly detail: MovementDetail }>;
  /** Records the operation in the activity log (never raises). */
  readonly record: (principal: WarehouseCaller, access: GroupAccess, client: ClientContext, detail: MovementDetail, extra: Readonly<Record<string, string | number>>) => Promise<void>;
  readonly newId: () => ObjectId;
}

/** Version written in the `floodCloud` container of the movements this module writes. */
const FLOOD_CLOUD_VERSION = 1;

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details: [...details] });

/** The quantity of a line, in the unit of load. */
const lineOf = (productId: ObjectId, quantity: number, tracked: Pick<StockLine, 'lots' | 'newLot' | 'serials'> = {}): StockLine => ({ productId: productId.toHexString(), quantity, unit: 'load', ...tracked });

/** The `floodCloud` container of the movements of an operation. */
const containerOf = (origin: ObjectId, kind: OperationKind): Document => ({ v: FLOOD_CLOUD_VERSION, operation: { id: origin, kind } });

/** An operation is never written in part: nothing written, a product or a component the stock could not move, or a feature turned off in the meantime, undoes it all. The soft anomalies (the data was gone around and the goods moved) do not. */
function assertWritten(outcome: StockOutcome, movements: number): void {
  if (outcome.movementIds.length !== movements || outcome.anomalies.some((anomaly) => !SOFT_ANOMALIES.includes(anomaly.code))) {
    throw invalid([{ field: 'lines', issue: 'incorrect' }]);
  }
}

/** A line of a correction: the quantity counted of a product or, for a product that is tracked, what was counted in each lot or the serial numbers counted (see {@link AdjustmentLine}); at least one of the fields. */
export type CorrectionLine = { readonly productId: ObjectId } & Partial<Omit<AdjustmentLine, 'productId'>>;

/** What {@link writeCorrection} corrects: the quantities counted of some products of a storage. */
export interface CorrectionInput {
  /** The id of the origin of the movements (a new one for each correction). */
  readonly origin: ObjectId;
  /** The company of the point of sale. */
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly storageId: ObjectId;
  /** The date of the movements. */
  readonly date: Date;
  readonly note?: string;
  /** At most the lines the stock takes in one call (`MAX_STOCK_LINES`), one for each product, all already judged as products kept in stock. */
  readonly lines: readonly CorrectionLine[];
  /** Extra keys of the `floodCloud` container of the movements (the link to an inventory session, for example); never `v` or `operation`. */
  readonly floodCloud?: Readonly<Record<string, unknown>>;
  /** What to do with a product whose stock is not a finite number (a historical `NaN`): `reject` makes the whole correction a `422` (`invalidStock` on the line), `skip` leaves the product out and names it in the outcome. */
  readonly invalidStock: 'reject' | 'skip';
}

/** What {@link writeCorrection} wrote. */
export interface CorrectionOutcome {
  /** The movements written (`LC` and `DC`, none when every difference was zero), in the order they were written. */
  readonly movementIds: ObjectId[];
  /** The products left out because their stock is not a number (only with `invalidStock: 'skip'`). */
  readonly skipped: ObjectId[];
  /** How many products had a difference. */
  readonly differences: number;
}

/**
 * The correction of a storage inside the transaction of the caller: reads the stock of the products in the transaction, writes the difference of each against the counted quantity (positive in a `LC` movement, negative in a `DC` one) through the stock service and
 * ignores a product with no difference. A sale that moves one of the products at the same time makes the transaction repeat, so the difference is always the one against the stock that is written over. It is the primitive of the correction (`adjust`) and of the
 * confirmation of an inventory (step MG5), so both write exactly the same movements.
 *
 * @param deps The collaborators of the warehouse.
 * @param dbs The database accessor bound to the transaction (`sessionDatabases`).
 * @param principal The caller (the group scope of a job, for the confirmation of an inventory).
 * @param access The verified group access.
 * @param input What to correct.
 * @param actor Who asks (the author of the movements).
 * @throws {AppError} `VALIDATION_ERROR`: `lines.N.productId` `invalidStock` (with `invalidStock: 'reject'`), `lines` `incorrect` when the stock could not move one of the products; `CONFLICT` when the storage is being reset.
 */
export async function writeCorrection(deps: WarehouseDeps, dbs: Databases, principal: ScopeHolder, access: GroupAccess, input: CorrectionInput, actor: StockActor): Promise<CorrectionOutcome> {
  const ids = input.lines.map((line) => line.productId);
  const stocks = await deps.repositoryOver(dbs).readStocks(principal, access, ids, input.placeId, input.storageId);
  const problems: ErrorDetail[] = [];
  const skipped: ObjectId[] = [];
  const load: StockLine[] = [];
  const unload: StockLine[] = [];
  const extras = new Map<string, Readonly<Record<string, unknown>>>();
  const isTracked = (line: CorrectionLine): boolean => line.lots !== undefined || line.newLots !== undefined || line.unassignedCounted !== undefined || line.serials !== undefined;
  const trackedIds = input.lines.filter(isTracked).map((line) => line.productId);
  const storage: StorageRef = { placeId: input.placeId, storageId: input.storageId };
  const views = trackedIds.length === 0 ? new Map<string, TrackedProduct>() : await deps.stockOver(dbs).trackedStocks(principal, access, trackedIds, storage);
  const enabled = trackedIds.length === 0 ? false : (await deps.stock.setup(principal, access)).stockTracking === true;
  problems.push(...allocationProblems(input.lines.map((line) => (line.lots?.length ?? 0) + (line.newLots?.length ?? 0))));
  input.lines.forEach((line, index) => {
    const at = (field: string, issue: string): void => void problems.push({ field: `lines.${String(index)}.${field}`, issue });
    const current = stocks.get(line.productId.toHexString()) ?? 0;
    if (!Number.isFinite(current)) {
      if (input.invalidStock === 'skip') {
        skipped.push(line.productId);
      } else {
        problems.push({ field: `lines.${String(index)}.productId`, issue: 'invalidStock' });
      }
      return;
    }
    if (!isTracked(line)) {
      const difference = roundStock(line.countedQuantity! - current);
      if (difference !== 0) {
        (difference > 0 ? load : unload).push(lineOf(line.productId, Math.abs(difference)));
        extras.set(line.productId.toHexString(), { correctionValue: line.countedQuantity });
      }
      return;
    }
    const view = views.get(line.productId.toHexString());
    if (!enabled || view === undefined || view.tracking === 'none') {
      at(line.serials !== undefined ? 'serials' : line.lots !== undefined ? 'lots' : line.newLots !== undefined ? 'newLots' : 'unassignedCounted', 'notTracked');
      return;
    }
    const tracking = view.tracking;
    const level = view.levels.get(storageKeyOf(storage))!;
    const productId = line.productId.toHexString();
    const unloads: { lotId: string; quantity: number }[] = [];
    const loads: { lotId: string; quantity: number }[] = [];
    const creations: { code: string; expiry: Date | null; quantity: number }[] = [];
    let serialsOut: string[] = [];
    let serialsIn: string[] = [];
    if (tracking === 'serial') {
      if (line.lots !== undefined || line.newLots !== undefined || line.unassignedCounted !== undefined) {
        at(line.lots !== undefined ? 'lots' : line.newLots !== undefined ? 'newLots' : 'unassignedCounted', 'notTracked');
        return;
      }
      const stored = new Set(view.serials.filter((serial) => serial.placeId.equals(input.placeId) && serial.storageId.equals(input.storageId)).map((serial) => serial.number));
      const counted = new Set(line.serials);
      serialsIn = [...counted].filter((serial) => !stored.has(serial));
      serialsOut = [...stored].filter((serial) => !counted.has(serial));
    } else {
      if (line.serials !== undefined) {
        at('serials', 'notTracked');
        return;
      }
      const known = new Set(view.lots.map((lot) => lot.id.toHexString()));
      const place = (lotId: string, counted: number, held: number): void => {
        const difference = roundStock(counted - held);
        if (difference !== 0) {
          (difference > 0 ? loads : unloads).push({ lotId, quantity: Math.abs(difference) });
        }
      };
      (line.lots ?? []).forEach((lot, lotIndex) => {
        const hex = lot.lotId.toHexString();
        if (known.has(hex)) {
          place(hex, lot.countedQuantity, level.lots.get(hex) ?? 0);
        } else {
          at(`lots.${String(lotIndex)}.lotId`, 'lotUnknown');
        }
      });
      if (line.unassignedCounted !== undefined) {
        place(UNASSIGNED, line.unassignedCounted, roundStock(level.value - [...level.lots.values()].reduce((sum, quantity) => sum + quantity, 0)));
      }
      for (const created of line.newLots ?? []) {
        creations.push({ code: created.code, expiry: created.expiry ?? null, quantity: created.countedQuantity });
      }
    }
    const gained = roundStock(loads.reduce((sum, lot) => sum + lot.quantity, 0) + creations.reduce((sum, lot) => sum + lot.quantity, 0) + serialsIn.length);
    const lost = roundStock(unloads.reduce((sum, lot) => sum + lot.quantity, 0) + serialsOut.length);
    const total = roundStock(current + gained - lost);
    if (line.countedQuantity !== undefined && roundStock(line.countedQuantity) !== total) {
      at('countedQuantity', 'incorrect');
      return;
    }
    const base = { productId, unit: 'load' as const };
    if (lost > 0) {
      unload.push({ ...base, quantity: lost, ...(tracking === 'serial' ? { serials: serialsOut } : { lots: unloads }) });
    }
    if (tracking === 'serial') {
      if (serialsIn.length > 0) {
        load.push({ ...base, quantity: serialsIn.length, serials: serialsIn });
      }
    } else {
      if (loads.length > 0) {
        load.push({ ...base, quantity: roundStock(loads.reduce((sum, lot) => sum + lot.quantity, 0)), lots: loads });
      }
      for (const created of creations) {
        load.push({ ...base, quantity: created.quantity, newLot: { code: created.code, expiry: created.expiry } });
      }
    }
    if (gained > 0 || lost > 0) {
      extras.set(productId, { correctionValue: total });
    }
  });
  if (problems.length > 0) {
    throw invalid(problems);
  }
  if (load.length + unload.length === 0) {
    return { movementIds: [], skipped, differences: 0 };
  }
  const target: StockTarget = {
    companyId: input.companyId,
    placeId: input.placeId,
    storageId: input.storageId,
    date: input.date,
    load,
    unload,
    ...(input.note === undefined ? {} : { note: input.note }),
    types: movementTypesOf('adjustment'),
    syntheticRules: { L: syntheticRuleOf('adjustment', 'L'), D: syntheticRuleOf('adjustment', 'D') },
    recordExtras: extras,
    floodCloud: { ...input.floodCloud, ...containerOf(input.origin, 'adjustment') },
  };
  const prefixOf = (productId: string): string => `lines.${String(input.lines.findIndex((line) => line.productId.toHexString() === productId))}.`;
  const outcome = await refusing(() => deps.stockOver(dbs).reconcileOrigin(principal, access, { kind: 'manual', id: input.origin }, target, actor), prefixOf);
  assertWritten(outcome, (load.length > 0 ? 1 : 0) + (unload.length > 0 ? 1 : 0));
  return { movementIds: outcome.movementIds, skipped, differences: new Set([...load, ...unload].map((line) => line.productId)).size };
}

/**
 * Builds the operations over the collaborators of the service of the warehouse.
 *
 * @param helpers The collaborators and the checks the service shares with the operations.
 */
export function createWarehouseOperations(helpers: OperationHelpers): WarehouseOperations {
  const { deps, storageOf, read, record, newId } = helpers;
  const { databases, repository, stock } = deps;

  /** The products of the lines, judged: each exists, is not in the trash and is kept in stock (a bill of materials is moved by its own production, never by the product that has it). */
  const assertStocked = async (principal: WarehouseCaller, access: GroupAccess, ids: readonly ObjectId[], field: (index: number) => string): Promise<ReadonlyMap<string, WarehouseProduct>> => {
    const products = new Map((await repository.findProducts(principal, access, ids)).map((product) => [product.id.toHexString(), product]));
    const problems: ErrorDetail[] = ids.flatMap((id, index) => {
      const product = products.get(id.toHexString());
      return product === undefined ? [{ field: field(index), issue: 'incorrect' }] : product.type === 'service' || !product.inStock ? [{ field: field(index), issue: 'notAllowed' }] : [];
    });
    if (problems.length > 0) {
      throw invalid(problems);
    }
    return products;
  };

  /** The lots and serial numbers of some lines, judged before anything is written (`notTracked`, `lotRequired`, `serialsRequired`, `serialQuantity`). */
  const assertTracked = async (principal: WarehouseCaller, access: GroupAccess, lines: readonly TrackedLine[], products: ReadonlyMap<string, WarehouseProduct>): Promise<void> => {
    if (!lines.some((line) => line.lots !== undefined || line.newLot !== undefined || line.serials !== undefined || (products.get(line.productId.toHexString())?.tracking ?? 'none') !== 'none')) {
      return;
    }
    const problems = trackedProblems(lines, products, (await stock.setup(principal, access)).stockTracking === true);
    if (problems.length > 0) {
      throw invalid(problems);
    }
  };

  /** The two storages of a transfer or a production, judged, and the company they share (a stock never leaves its company). */
  const storagesOf = async (principal: WarehouseCaller, access: GroupAccess, from: StorageRef, to: StorageRef): Promise<ObjectId> => {
    const company = await storageOf(principal, access, from, 'from.');
    if (!(await storageOf(principal, access, to, 'to.')).equals(company)) {
      throw invalid([{ field: 'to.placeId', issue: 'incorrect' }]);
    }
    return company;
  };

  /** The answer of an operation that wrote movements: the movements as the detail shows them, and the entry of the activity log. */
  const finish = async (principal: WarehouseCaller, access: GroupAccess, client: ClientContext, origin: ObjectId, kind: OperationKind, ids: readonly ObjectId[]): Promise<OperationResult> => {
    const movements: MovementDetail[] = [];
    for (const id of ids) {
      movements.push((await read(repository, principal, access, id)).detail);
    }
    await record(principal, access, client, movements[0]!, { operationKind: kind, operationId: origin.toHexString(), movements: movements.length, lines: movements.reduce((sum, movement) => sum + movement.lines.length, 0) });
    return { operation: { id: origin.toHexString(), kind }, movements, unchanged: false };
  };

  /** The products a bill of materials needs, read level by level inside the transaction, and the quantities of its leaves for `quantity` units: the bill of a product that is kept in stock is expanded as if it were not (the stock moves only itself). */
  const expand = async (reader: WarehouseRepository, principal: WarehouseCaller, access: GroupAccess, productId: ObjectId, quantity: number): Promise<{ readonly deltas: ReadonlyMap<string, number>; readonly catalog: ReadonlyMap<string, StockProduct> }> => {
    const catalog = new Map<string, StockProduct>();
    const asked = new Set<string>();
    const id = productId.toHexString();
    for (;;) {
      const view = new Map(catalog);
      const finished = catalog.get(id);
      if (finished !== undefined) {
        view.set(id, { ...finished, availability: { ...finished.availability, warehouse: false } });
      }
      const resolution = resolveStockLines([{ productId: id, quantity, unit: 'sale' }], 'unload', view);
      const wanted = collectCatalogIds(resolution.anomalies).filter((candidate) => !asked.has(candidate));
      if (wanted.length === 0) {
        if (resolution.anomalies.length > 0) {
          throw invalid([{ field: 'productId', issue: 'incorrect' }]);
        }
        if (resolution.deltas.size === 0) {
          throw invalid([{ field: 'productId', issue: 'notAllowed' }]);
        }
        return { deltas: resolution.deltas, catalog };
      }
      if (asked.size + wanted.length > MAX_CATALOG_PRODUCTS) {
        throw invalid([{ field: 'productId', issue: 'incorrect' }]);
      }
      for (const product of await reader.findCatalog(principal, access, wanted.map((candidate) => ObjectId.createFromHexString(candidate)))) {
        catalog.set(product._id.toHexString(), product);
      }
      wanted.forEach((candidate) => asked.add(candidate));
    }
  };

  return {
    adjust: async (principal, access, body, client) => {
      await stock.ensureIndex(principal, access);
      const companyId = await storageOf(principal, access, body, '');
      const ids = body.lines.map((line) => line.productId);
      const products = await assertStocked(principal, access, ids, (index) => `lines.${String(index)}.productId`);
      // A product kept by serial number is corrected by the numbers counted, never by a total alone (the numbers that are not counted would stay in stock): only the confirmation of an inventory (MG5) corrects the totals.
      const uncounted = body.lines.flatMap((line, index) => (line.serials === undefined && line.lots === undefined && line.newLots === undefined && line.unassignedCounted === undefined && products.get(line.productId.toHexString())?.tracking === 'serial' ? [{ field: `lines.${String(index)}.serials`, issue: 'serialsRequired' }] : []));
      if (uncounted.length > 0 && (await stock.setup(principal, access)).stockTracking === true) {
        throw invalid(uncounted);
      }
      const origin = newId();
      const written = await inGroupTransaction(principal, access, databases, async (session) => {
        const { movementIds } = await writeCorrection(deps, sessionDatabases(databases, session, access.groupId), principal, access, { origin, companyId, placeId: body.placeId, storageId: body.storageId, date: body.date, ...(body.note === undefined ? {} : { note: body.note }), lines: body.lines, invalidStock: 'reject' }, stockActorOf(principal));
        return movementIds;
      });
      return written.length === 0 ? { operation: null, movements: [], unchanged: true } : finish(principal, access, client, origin, 'adjustment', written);
    },

    transfer: async (principal, access, body, client) => {
      await stock.ensureIndex(principal, access);
      const companyId = await storagesOf(principal, access, body.from, body.to);
      const products = await assertStocked(principal, access, body.lines.map((line) => line.productId), (index) => `lines.${String(index)}.productId`);
      await assertTracked(principal, access, body.lines.map((line, index) => ({ productId: line.productId, prefix: `lines.${String(index)}.`, side: 'unload', quantity: line.quantity, lots: line.lots, serials: line.serials })), products);
      // The load mirrors the unload, lot by lot and number by number: it names nothing of its own.
      const lines = body.lines.map((line) => lineOf(line.productId, line.quantity));
      const unloaded = body.lines.map((line) => lineOf(line.productId, line.quantity, { ...(line.lots === undefined ? {} : { lots: line.lots.map((lot) => ({ lotId: lot.lotId.toHexString(), quantity: lot.quantity })) }), ...(line.serials === undefined ? {} : { serials: line.serials }) }));
      const origin = newId();
      const target: StockTarget = {
        companyId,
        placeId: body.from.placeId,
        storageId: body.from.storageId,
        loadTo: body.to,
        date: body.date,
        unload: unloaded,
        load: lines,
        mirrorLots: true,
        ...(body.note === undefined ? {} : { note: body.note }),
        types: movementTypesOf('transfer'),
        syntheticRules: { L: syntheticRuleOf('transfer', 'L'), D: syntheticRuleOf('transfer', 'D') },
        floodCloud: containerOf(origin, 'transfer'),
      };
      const written = await inGroupTransaction(principal, access, databases, async (session) => {
        const outcome = await refusing(() => deps.stockOver(sessionDatabases(databases, session, access.groupId)).reconcileOrigin(principal, access, { kind: 'manual', id: origin }, target, stockActorOf(principal)), (productId) => `lines.${String(body.lines.findIndex((line) => line.productId.toHexString() === productId))}.`);
        assertWritten(outcome, 2);
        return outcome.movementIds;
      });
      return finish(principal, access, client, origin, 'transfer', written);
    },

    produce: async (principal, access, body, client) => {
      await stock.ensureIndex(principal, access);
      const companyId = await storagesOf(principal, access, body.from, body.to);
      const [product] = await repository.findProducts(principal, access, [body.productId]);
      if (product === undefined) {
        throw invalid([{ field: 'productId', issue: 'incorrect' }]);
      }
      if (product.type === 'service' || !product.inStock || !product.hasBundle) {
        throw invalid([{ field: 'productId', issue: 'notAllowed' }]);
      }
      await assertTracked(principal, access, [{ productId: body.productId, prefix: '', side: 'load', quantity: body.quantity, lots: body.lots, newLot: body.newLot, serials: body.serials }], new Map([[body.productId.toHexString(), product]]));
      const origin = newId();
      const written = await inGroupTransaction(principal, access, databases, async (session) => {
        const dbs = sessionDatabases(databases, session, access.groupId);
        const { deltas, catalog } = await expand(deps.repositoryOver(dbs), principal, access, body.productId, body.quantity);
        // The cost of one unit of the finished product: what its components cost, at their weighted average cost (a cost that is not a number is nothing).
        let cost = 0;
        for (const [componentId, delta] of deltas) {
          const price = catalog.get(componentId)?.weightedAveragePrice;
          cost += -delta * (typeof price === 'number' && Number.isFinite(price) ? price : 0);
        }
        const unitCost = Math.round((cost / body.quantity) * 1e8) / 1e8;
        const detail: StockRecordDetail = { barcode: null, listId: null, supplierCode: null, supplierName: null, price: unitCost, tax: 0, discount1: 0, discount2: 0, discount3: 0, discountedPrice: unitCost };
        const target: StockTarget = {
          companyId,
          placeId: body.from.placeId,
          storageId: body.from.storageId,
          loadTo: body.to,
          date: body.date,
          unload: [...deltas].map(([componentId, delta]) => ({ productId: componentId, quantity: -delta, unit: 'load' as const })),
          load: [lineOf(body.productId, body.quantity, { ...(body.lots === undefined ? {} : { lots: body.lots.map((lot) => ({ lotId: lot.lotId.toHexString(), quantity: lot.quantity })) }), ...(body.newLot === undefined ? {} : { newLot: { code: body.newLot.code, expiry: body.newLot.expiry ?? null } }), ...(body.serials === undefined ? {} : { serials: body.serials }) })],
          ...(body.note === undefined ? {} : { note: body.note }),
          details: new Map([[body.productId.toHexString(), detail]]),
          types: movementTypesOf('production'),
          syntheticRules: { L: syntheticRuleOf('production', 'L'), D: syntheticRuleOf('production', 'D') },
          floodCloud: containerOf(origin, 'production'),
        };
        const outcome = await refusing(() => deps.stockOver(dbs).reconcileOrigin(principal, access, { kind: 'manual', id: origin }, target, stockActorOf(principal)), () => '');
        assertWritten(outcome, 2);
        return outcome.movementIds;
      });
      return finish(principal, access, client, origin, 'production', written);
    },
  };
}
