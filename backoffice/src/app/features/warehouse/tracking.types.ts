import { isDay } from '../documents/documents-query';
import { parseDecimal } from '../documents/editor/editor-model';
import { MAX_SERIALS } from '../../shared/util/serials';

/** How the stock of a product is tracked (`tracking` of the product, `doc/API.md`, D-42). */
export const TRACKINGS = ['none', 'lot', 'lotExpiry', 'serial'] as const;

/** Tracking of a product. */
export type Tracking = (typeof TRACKINGS)[number];

/** Most lots a line of a movement names, and most lots a product has. */
export const MAX_LOTS = 100;

/** Longest lot code. */
export const MAX_LOT_CODE = 50;

/**
 * Whether a value from the server is a tracking.
 *
 * @param value Anything.
 */
export function isTracking(value: unknown): value is Tracking {
  return typeof value === 'string' && (TRACKINGS as readonly string[]).includes(value);
}

/**
 * Whether the goods of a product go to a lot (`lot` and `lotExpiry`).
 *
 * @param tracking The tracking of the product.
 */
export function isLotTracking(tracking: Tracking): boolean {
  return tracking === 'lot' || tracking === 'lotExpiry';
}

/** The stock of a lot (or the part with no lot) in one storage. */
export interface LotStock {
  readonly placeId: string;
  readonly storageId: string;
  readonly quantity: number;
}

/** A lot of a product as `GET …/products/{id}/lots` lists it. */
export interface ProductLot {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD` or `null`. */
  readonly expiry: string | null;
  /** Only for who holds `warehouse:read`: the storages where the lot has some stock. */
  readonly stock?: readonly LotStock[];
}

/** What the forms of the warehouse know of a product that is tracked: its tracking and, for a product with lots, the lots. */
export interface ProductTrackingInfo {
  readonly tracking: Tracking;
  readonly lots: readonly ProductLot[];
}

/** A lot named in a line with the quantity (the text typed). */
export interface LotShare {
  readonly lotId: string;
  readonly quantity: string;
}

/** A lot a line creates, with the quantity (the text typed). */
export interface NewLotShare {
  readonly code: string;
  /** `YYYY-MM-DD` or empty. */
  readonly expiry: string;
  readonly quantity: string;
}

/**
 * How a line says which lot the goods are of: `auto` lets the warehouse choose (unloads and corrections by total), `existing`
 * names lots of the product, `new` creates one (loads).
 */
export type TrackedMode = 'auto' | 'existing' | 'new';

/** The kind of movement a line belongs to (it changes what the lot choice means). */
export type TrackedKind = 'load' | 'unload' | 'adjust' | 'transfer' | 'production';

/** What a line of a movement carries for a tracked product: the lots or the serial numbers. */
export interface TrackedPart {
  readonly tracking: Tracking;
  readonly mode: TrackedMode;
  readonly lots: readonly LotShare[];
  /** Lots a correction creates from the count, or the lot a load creates (one). */
  readonly newLots: readonly NewLotShare[];
  /** The quantity counted with no lot (corrections only), the text typed. */
  readonly unassigned: string;
  readonly serials: readonly string[];
}

/** A line of a product that is not tracked. */
export const NO_TRACKED: TrackedPart = { tracking: 'none', mode: 'auto', lots: [], newLots: [], unassigned: '', serials: [] };

/**
 * The way a line starts with, once the tracking of its product is known: a load names (or creates) a lot, the others leave
 * the choice to the warehouse.
 *
 * @param kind The kind of movement.
 * @param tracking The tracking of the product.
 */
export function initialPart(kind: TrackedKind, tracking: Tracking): TrackedPart {
  if (tracking === 'none') {
    return NO_TRACKED;
  }
  return { ...NO_TRACKED, tracking, mode: isLotTracking(tracking) && (kind === 'load' || kind === 'production') ? 'existing' : 'auto' };
}

/**
 * Whether the quantity of a line comes from its lots or serial numbers instead of being typed (the user never types it twice).
 *
 * @param part What the line carries.
 */
export function isDerived(part: TrackedPart): boolean {
  return part.tracking === 'serial' || (isLotTracking(part.tracking) && part.mode === 'existing');
}

function sum(texts: readonly string[]): number {
  return Math.round(texts.reduce((total, text) => total + (parseDecimal(text) ?? 0), 0) * 1e6) / 1e6;
}

/**
 * The quantity a line gets from its lots or serial numbers.
 *
 * @param part What the line carries (see {@link isDerived}).
 */
export function derivedQuantity(part: TrackedPart): number {
  if (part.tracking === 'serial') {
    return part.serials.length;
  }
  return sum([...part.lots.map((lot) => lot.quantity), ...part.newLots.map((lot) => lot.quantity), part.unassigned]);
}

/** The problems a lot, a serial number or a quantity of a line can have. */
export type TrackedIssue = 'lotRequired' | 'serialsRequired' | 'lotIncorrect' | 'quantityIncorrect' | 'lotDuplicate' | 'codeRequired' | 'codeTooLong' | 'codeDuplicate' | 'expiryRequired' | 'expiryIncorrect' | 'tooMany' | 'countRequired';

function quantityOk(text: string, zero: boolean): boolean {
  const value = parseDecimal(text);
  return value !== null && (zero ? value >= 0 : value > 0) && /^\d+([.,]\d{1,6})?$/.test(text.trim());
}

/**
 * What is wrong with the lots or the serial numbers of a line, `undefined` when it can be sent.
 *
 * @param part What the line carries.
 * @param kind The kind of movement.
 */
export function trackedIssue(part: TrackedPart, kind: TrackedKind): TrackedIssue | undefined {
  if (part.tracking === 'none') {
    return undefined;
  }
  if (part.tracking === 'serial') {
    if (part.serials.length === 0 && kind !== 'adjust') {
      return 'serialsRequired';
    }
    return part.serials.length > MAX_SERIALS ? 'tooMany' : undefined;
  }
  const counting = kind === 'adjust';
  if (part.mode === 'auto') {
    return undefined;
  }
  const entries = part.lots.length + part.newLots.length + (part.unassigned.trim() === '' ? 0 : 1);
  if (entries === 0) {
    return counting ? 'countRequired' : 'lotRequired';
  }
  if (part.lots.length + part.newLots.length > MAX_LOTS) {
    return 'tooMany';
  }
  const ids = part.lots.map((lot) => lot.lotId);
  if (part.lots.some((lot) => lot.lotId === '')) {
    return 'lotIncorrect';
  }
  if (new Set(ids).size !== ids.length) {
    return 'lotDuplicate';
  }
  if (part.lots.some((lot) => !quantityOk(lot.quantity, counting))) {
    return 'quantityIncorrect';
  }
  const codes = part.newLots.map((lot) => lot.code.trim().normalize('NFC').toLowerCase());
  if (codes.some((code) => code === '')) {
    return 'codeRequired';
  }
  if (part.newLots.some((lot) => lot.code.trim().length > MAX_LOT_CODE)) {
    return 'codeTooLong';
  }
  if (new Set(codes).size !== codes.length) {
    return 'codeDuplicate';
  }
  if (part.tracking === 'lotExpiry' && part.newLots.some((lot) => lot.expiry.trim() === '')) {
    return 'expiryRequired';
  }
  if (part.newLots.some((lot) => lot.expiry.trim() !== '' && !isDay(lot.expiry.trim()))) {
    return 'expiryIncorrect';
  }
  // A new lot of a load has its quantity in the line; the counts of a correction are typed with the lot.
  if (part.mode === 'existing' && (part.newLots.some((lot) => !quantityOk(lot.quantity, counting)) || (part.unassigned.trim() !== '' && !quantityOk(part.unassigned, true)))) {
    return 'quantityIncorrect';
  }
  return undefined;
}

/**
 * The lots and serial numbers of a line as the request carries them.
 *
 * @param part What the line carries.
 * @param kind The kind of movement: a correction sends the counts, the others the quantities.
 */
export function trackedBody(part: TrackedPart, kind: TrackedKind): Record<string, unknown> {
  if (part.tracking === 'none') {
    return {};
  }
  if (part.tracking === 'serial') {
    return { serials: [...part.serials] };
  }
  if (part.mode === 'auto') {
    return {};
  }
  const number = (text: string): number => parseDecimal(text) ?? 0;
  const created = (lot: NewLotShare): { code: string; expiry?: string } => ({ code: lot.code.trim().normalize('NFC'), ...(lot.expiry.trim() === '' ? {} : { expiry: lot.expiry.trim() }) });
  if (kind === 'adjust') {
    return {
      ...(part.lots.length === 0 ? {} : { lots: part.lots.map((lot) => ({ lotId: lot.lotId, countedQuantity: number(lot.quantity) })) }),
      ...(part.newLots.length === 0 ? {} : { newLots: part.newLots.map((lot) => ({ ...created(lot), countedQuantity: number(lot.quantity) })) }),
      ...(part.unassigned.trim() === '' ? {} : { unassignedCounted: number(part.unassigned) }),
    };
  }
  if (part.mode === 'new') {
    return part.newLots.length === 0 ? {} : { newLot: created(part.newLots[0]) };
  }
  return { lots: part.lots.map((lot) => ({ lotId: lot.lotId, quantity: number(lot.quantity) })) };
}

/** The reasons the tracked refusals of the warehouse come with (`doc/API.md`, passo LT2): each has a text of its own. */
export const TRACKED_ISSUES: readonly string[] = [
  'lotRequired',
  'serialsRequired',
  'lotInsufficient',
  'lotCodeTaken',
  'serialInStock',
  'serialNotInStock',
  'notTracked',
  'lotUnknown',
  'serialQuantity',
  'tooManyAllocations',
  'lotLimitReached',
  'serialLimitReached',
  'expiryRequired',
  'countMismatch',
  'notAllowed',
];
