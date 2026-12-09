import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The states of an inventory session (`doc/API.md`, "Sessioni di inventario"). */
export const INVENTORY_STATES = ['open', 'confirming', 'confirmed', 'canceled', 'failed'] as const;

/** State of an inventory session. */
export type InventoryState = (typeof INVENTORY_STATES)[number];

/** What the confirmation does with the products that were not counted: `keep` leaves their stock, `zero` sets it to zero. */
export const UNCOUNTED_CHOICES = ['keep', 'zero'] as const;

/** Choice for the products not counted. */
export type UncountedChoice = (typeof UNCOUNTED_CHOICES)[number];

/** Most counts the server takes in one request. */
export const MAX_COUNTS_PER_REQUEST = 500;

/** Most categories a session may be limited to. */
export const MAX_INVENTORY_CATEGORIES = 100;

/** A text the catalog keeps in several languages, or a plain one. */
export type InventoryName = string | Readonly<Record<string, string>> | null;

/** The progress of a session. */
export interface InventoryProgress {
  /** `null` when the count of the perimeter took too long. */
  readonly perimeter: number | null;
  /** The products counted; `null` in the list (only the detail counts them live). */
  readonly counted: number | null;
  /** The products whose count is not the stock; `null` in the list for a session that was not confirmed. */
  readonly withDifference: number | null;
  /** What the products that go up are worth at the weighted average cost (after the confirmation, the value frozen with it); `null` when the session is canceled or failed, or was confirmed before the figures were frozen. */
  readonly increaseValue: number | null;
  readonly decreaseValue: number | null;
}

/** What the confirmation has done so far (present from the confirmation on). */
export interface InventoryConfirmation {
  readonly uncounted: UncountedChoice;
  readonly requestedBy: string | null;
  readonly requestedAt: string | null;
  readonly phase: 'counts' | 'uncounted' | 'done';
  readonly blocks: number;
  readonly movements: number;
  readonly differences: number;
  /** The products left out (stock that is not a number, or out of the perimeter). */
  readonly skipped: number;
  readonly finishedAt: string | null;
  /** Failed attempts in a row of the background work. */
  readonly failures: number;
  readonly error: { readonly code: string } | null;
}

/** An inventory session, in the list and in the detail (`GET …/warehouse/inventories[/{id}]`). */
export interface InventorySession {
  readonly id: string;
  readonly placeId: string;
  readonly storageId: string;
  readonly companyId: string;
  readonly name: string;
  readonly categoryIds: readonly string[];
  readonly blind: boolean;
  readonly note: string | null;
  readonly state: InventoryState;
  readonly createdAt: string | null;
  readonly createdBy: string | null;
  readonly updatedAt: string | null;
  readonly progress: InventoryProgress;
  readonly confirmation: InventoryConfirmation | null;
  /** The movements the confirmation wrote (the first 200 ids) and how many there are. */
  readonly movements: { readonly count: number; readonly ids: readonly string[] };
  readonly canceledAt: string | null;
  readonly canceledBy: string | null;
}

/** A session with the tag a later write carries in `If-Match`. */
export interface VersionedSession {
  readonly session: InventorySession;
  readonly etag: string | null;
}

/** What a confirmation answers: the session and whether it is over (`200`) or goes on in the background (`202`). */
export interface ConfirmationOutcome extends VersionedSession {
  readonly finished: boolean;
}

/** A product of the perimeter as a line of the count. */
export interface InventoryLine {
  readonly productId: string;
  readonly code: string | null;
  readonly name: InventoryName;
  readonly measureLoad: string | null;
  readonly countedQuantity: number | null;
  readonly countedAt: string | null;
  readonly countedBy: string | null;
  /**
   * The stock now: absent in a blind count, `null` when it is not a number. In a confirmed session it is the stock
   * expected when it was confirmed (frozen), `null` for a product not counted or a session confirmed before it was frozen.
   */
  readonly currentStock?: number | null;
  /** Only in a confirmed session (also a blind one): the difference applied, frozen; `null` when there is none to show. */
  readonly difference?: number | null;
}

/** A counted product whose count is not the stock. */
export interface InventoryDifference {
  readonly productId: string;
  readonly code: string | null;
  readonly name: InventoryName;
  readonly measureLoad: string | null;
  readonly countedQuantity: number;
  readonly countedAt: string | null;
  readonly countedBy: string | null;
  /** `null` when the stock is not a number (the product is left out of the confirmation) or, in a confirmed session, when it was confirmed before the figures were frozen. */
  readonly currentStock: number | null;
  readonly difference: number | null;
  readonly value: number | null;
}

/** One count to save: `null` takes the count away. */
export interface CountEntry {
  readonly productId: string;
  readonly countedQuantity: number | null;
}

/** What `PUT …/counts` answers. */
export interface SavedCounts {
  readonly saved: number;
  readonly removed: number;
}

/** The filter of the lines of the count by whether a count was entered. */
export const COUNT_FILTERS = ['all', 'counted', 'uncounted'] as const;

/** Filter of the lines of the count. */
export type CountFilter = (typeof COUNT_FILTERS)[number];

const STATES: ReadonlySet<string> = new Set(INVENTORY_STATES);

/**
 * Whether a text is an inventory state.
 *
 * @param value Any text.
 */
export function isInventoryState(value: string): value is InventoryState {
  return STATES.has(value);
}

/**
 * Dictionary key of the label of a state.
 *
 * @param state State of a session.
 */
export function stateKey(state: InventoryState): string {
  return `WAREHOUSE.INVENTORY.STATE.${state.toUpperCase()}`;
}

/**
 * Tone of the badge of a state; the label says the same in words.
 *
 * @param state State of a session.
 */
export function stateTone(state: InventoryState): BadgeTone {
  switch (state) {
    case 'open':
      return 'info';
    case 'confirming':
      return 'warning';
    case 'confirmed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'canceled':
      return 'neutral';
  }
}

/**
 * Whether a session still changes by itself (the corrections are being written): the page reads it again at intervals.
 *
 * @param state State of a session.
 */
export function isWorking(state: InventoryState): boolean {
  return state === 'confirming';
}

/**
 * The name of a product of a line: the one in the language, else the first one the catalog has.
 *
 * @param name The name as the server gives it.
 * @param language Language of the user, `null` while unknown.
 * @returns The name, `null` when there is none.
 */
export function productName(name: InventoryName, language: string | null): string | null {
  if (typeof name === 'string' || name === null) {
    return name;
  }
  return (language !== null ? name[language] : undefined) ?? Object.values(name)[0] ?? null;
}

/**
 * Path of an inventory page of a group.
 *
 * @param groupId The group.
 * @param tail Segments after `inventories`.
 */
export function inventoryRoute(groupId: string, ...tail: string[]): string[] {
  return ['/groups', groupId, 'warehouse', 'inventories', ...tail];
}

/**
 * The quantity typed for a count: a non-negative number with at most six decimals (a comma is a decimal point). Empty
 * text takes the count away.
 *
 * @param text What the user typed.
 * @returns `undefined` for a text that is not acceptable, `null` for empty text (no count), else the number.
 */
export function parseCount(text: string): number | null | undefined {
  const value = text.trim().replace(',', '.');
  if (value === '') {
    return null;
  }
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(value)) {
    return undefined;
  }
  return Number(value);
}

/**
 * Cuts a list into blocks of at most `size` elements.
 *
 * @param items The list.
 * @param size Size of a block, at least 1.
 */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let from = 0; from < items.length; from += size) {
    result.push(items.slice(from, from + size));
  }
  return result;
}
