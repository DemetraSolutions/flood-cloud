import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { StockRefusal } from '../stock/stock.tracking.ts';
import type { StockRefusalCode } from '../stock/stock.tracking.ts';
import type { Tracking } from '../products/products.tracking.ts';

/** What the checks of the lots and serial numbers need of a product of a movement. */
export interface TrackedProductView {
  readonly id: ObjectId;
  readonly inStock: boolean;
  readonly tracking?: Tracking | undefined;
}

/** One line to check: its product, where its fields are named in the request (`lines.3.`, or empty), the direction of the stock and what it says of lots and serial numbers. */
export interface TrackedLine {
  readonly productId: ObjectId;
  /** The prefix of the field names of the line in the request (`lines.3.`; empty for a body that is a line itself). */
  readonly prefix: string;
  /** `load` when the line puts stock in (a load, the produced product), `unload` otherwise (an unload, the origin of a transfer). */
  readonly side: 'load' | 'unload';
  readonly quantity: number;
  readonly lots?: readonly unknown[] | undefined;
  readonly newLot?: unknown;
  readonly serials?: readonly string[] | undefined;
}

/** Most allocations (the lots a request names and the lots it creates, added up over its lines) one request may carry (step LT2): every one of them is a record of a movement, and the whole request is written in one transaction. */
export const MAX_ALLOCATIONS = 2000;

/**
 * The refusal of a request that names more lots than {@link MAX_ALLOCATIONS}.
 *
 * @param counts How many lots each line names (or creates).
 * @returns One problem on `lines` (`tooManyAllocations`), none when the total is within the limit.
 */
export function allocationProblems(counts: readonly number[]): ErrorDetail[] {
  return counts.reduce((sum, count) => sum + count, 0) > MAX_ALLOCATIONS ? [{ field: 'lines', issue: 'tooManyAllocations' }] : [];
}

/**
 * The problems of the lots and serial numbers of some lines of a movement, found before anything is written: a field that names lots or serial numbers for a product that is not tracked (or in a group without the feature), a load of a product tracked by lot that names no lot, a
 * product tracked by serial number that names no number, and numbers that are not as many as the quantity (an integer).
 *
 * @param lines The lines to check.
 * @param products The products of the lines, by hexadecimal id (a product that is not there is judged elsewhere).
 * @param enabled Whether the group has the stock tracking (`settings.stockTracking`).
 * @returns The problems, none when the lines are fine; `issue` is `notTracked`, `lotRequired`, `serialsRequired` or `serialQuantity`.
 */
export function trackedProblems(lines: readonly TrackedLine[], products: ReadonlyMap<string, TrackedProductView>, enabled: boolean): ErrorDetail[] {
  const perLine = lines.flatMap((line): ErrorDetail[] => {
    const product = products.get(line.productId.toHexString());
    if (product === undefined) {
      return [];
    }
    const tracking = enabled && product.inStock ? (product.tracking ?? 'none') : 'none';
    const named = [line.lots === undefined ? null : 'lots', line.newLot === undefined ? null : 'newLot', line.serials === undefined ? null : 'serials'].filter((field): field is string => field !== null);
    const at = (field: string, issue: string): ErrorDetail[] => [{ field: `${line.prefix}${field}`, issue }];
    if (tracking === 'none') {
      return named.length > 0 ? at(named[0]!, 'notTracked') : [];
    }
    if (tracking === 'serial') {
      if (line.lots !== undefined || line.newLot !== undefined) {
        return at(line.lots === undefined ? 'newLot' : 'lots', 'notTracked');
      }
      if (line.serials === undefined) {
        return at('serials', 'serialsRequired');
      }
      return Number.isInteger(line.quantity) && line.serials.length === line.quantity ? [] : at('serials', 'serialQuantity');
    }
    if (line.serials !== undefined) {
      return at('serials', 'notTracked');
    }
    return line.side === 'load' && line.lots === undefined && line.newLot === undefined ? at('lots', 'lotRequired') : [];
  });
  return [...perLine, ...allocationProblems(lines.map((line) => (line.lots?.length ?? 0) + (line.newLot === undefined ? 0 : 1)))];
}

/** The field of a line each refusal of the stock is about. */
const REFUSAL_FIELDS: Readonly<Record<StockRefusalCode, string>> = Object.freeze({
  notTracked: 'lots',
  lotUnknown: 'lots',
  lotInsufficient: 'lots',
  lotCodeTaken: 'newLot',
  lotLimitReached: 'newLot',
  expiryRequired: 'newLot',
  serialQuantity: 'serials',
  serialInStock: 'serials',
  serialNotInStock: 'serials',
  serialLimitReached: 'serials',
});

/** The refusals that are a conflict with the state of the stock (`409`); the others are a request that cannot be done as it is (`422`). */
const CONFLICTS: ReadonlySet<StockRefusalCode> = new Set(['lotInsufficient', 'lotCodeTaken', 'serialInStock', 'serialNotInStock']);

/**
 * The error a refusal of the stock service becomes in the answer: `409 CONFLICT` for a lot code already taken, a lot without enough stock and a serial number that is in stock or is not, `422 VALIDATION_ERROR` for the others, with the field of the line the product has.
 *
 * @param refusal The refusal the stock service raised.
 * @param prefixOf The prefix of the field names of the line of a product in the request (`lines.3.`), by hexadecimal id; a product that is on no line (a component) has none.
 */
export function refusalError(refusal: StockRefusal, prefixOf: (productId: string) => string): AppError {
  const details = [{ field: `${prefixOf(refusal.productId)}${REFUSAL_FIELDS[refusal.code]}`, issue: refusal.code }];
  return new AppError(CONFLICTS.has(refusal.code) ? 'CONFLICT' : 'VALIDATION_ERROR', { details });
}

/**
 * Runs a write of the stock and turns its refusals into the errors of the answer.
 *
 * @param write What writes.
 * @param prefixOf See {@link refusalError}.
 */
export async function refusing<T>(write: () => Promise<T>, prefixOf: (productId: string) => string): Promise<T> {
  try {
    return await write();
  } catch (error) {
    throw error instanceof StockRefusal ? refusalError(error, prefixOf) : error;
  }
}
