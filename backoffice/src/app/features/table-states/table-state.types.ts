import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The states of a table (`table.status` of the open check), as the API sends them. */
export const TABLE_STATUSES = [
  'FREE',
  'BUSY',
  'PREBUSY',
  'RESERVED',
  'PREBILLING_REQUEST',
  'PREBILLING',
  'WAITING',
  'WAITING_PAYMENT',
  'ENDMEAL',
  'LOCKED_PRODUCTS',
  'PAID',
] as const;

/** A state of a table. */
export type TableStatus = (typeof TABLE_STATUSES)[number];

/** Tone of the badge of each state: the label always carries the meaning, the tone only helps. */
export const STATUS_TONES: Readonly<Record<TableStatus, BadgeTone>> = {
  FREE: 'success',
  BUSY: 'info',
  PREBUSY: 'info',
  RESERVED: 'neutral',
  PREBILLING_REQUEST: 'warning',
  PREBILLING: 'warning',
  WAITING: 'neutral',
  WAITING_PAYMENT: 'warning',
  ENDMEAL: 'neutral',
  LOCKED_PRODUCTS: 'danger',
  PAID: 'success',
};

/** Orders the list accepts: by table name or by total, ascending or descending. */
export const TABLE_STATE_SORTS = ['name', '-name', 'total', '-total'] as const;

/** An order of the list. */
export type TableStateSort = (typeof TABLE_STATE_SORTS)[number];

/** Order of the list when the URL names none. */
export const DEFAULT_SORT: TableStateSort = 'name';

/** Page sizes offered by the list (the API takes 1 to 100). */
export const TABLE_STATE_PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page size of the list when the URL names none. */
export const DEFAULT_LIMIT = 50;

/**
 * Days without a save from the point of sale after which an open check is shown as "stuck"
 * (`doc/Tasks.md` §9-quindecies decision 15): the check is only flagged, never deleted by itself.
 */
export const STALE_AFTER_DAYS = 2;

/** Milliseconds in a day. */
export const DAY_MS = 86_400_000;

/** A row of the list (`GET …/table-states`). */
export interface TableStateRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly placeName: string | null;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly tableId: string | null;
  readonly tableName: string | null;
  readonly configuredSeats: number | null;
  readonly covers: number;
  readonly status: TableStatus | null;
  readonly total: number;
  readonly openedAt: string | null;
  readonly updatedAt: string | null;
  readonly subtablesCount: number;
}

/** The name of a product or a variant: one text, or one text per language. */
export type LocalizedName = string | Readonly<Record<string, string>> | null;

/** A variant of a line (`plus`, `minus` or `info`). */
export interface TableStateVariant {
  readonly name: LocalizedName;
  readonly qt: number | null;
  readonly price: number | null;
}

/** Whether a line was sent to the production centers. */
export type SendState = 'sent' | 'notSent' | 'locked';

/** A line of the detail of a check. */
export interface TableStateLine {
  readonly code: string | null;
  readonly name: LocalizedName;
  readonly qt: number | null;
  readonly price: number | null;
  readonly exit: number | null;
  readonly sendState: SendState;
  readonly variants: {
    readonly plus: readonly TableStateVariant[];
    readonly minus: readonly TableStateVariant[];
    readonly info: readonly TableStateVariant[];
  };
}

/** The detail of a check (`GET …/table-states/{tableStateId}`). */
export interface TableStateDetail extends TableStateRow {
  readonly note: string | null;
  readonly operator: { readonly id: string | null; readonly name: string | null } | null;
  readonly customerName: string | null;
  readonly consumed: number;
  readonly service: number;
  readonly lines: readonly TableStateLine[];
  readonly linesCount: number;
}

/** The totals of the filtered checks (`GET …/table-states/summary`). */
export interface TableStateSummary {
  readonly covers: number;
  readonly total: number;
}

/** The parts of a place the table states pages read: its time zone and its rooms. */
export interface PlaceLookup {
  readonly openingHours?: { readonly timezone?: string | null } | null;
  readonly rooms?: {
    readonly items?: readonly { readonly id?: unknown; readonly name?: unknown }[];
  } | null;
}

/**
 * Whether a value is a state of a table.
 *
 * @param value Value of the URL or of the API.
 */
export function isTableStatus(value: unknown): value is TableStatus {
  return (TABLE_STATUSES as readonly unknown[]).includes(value);
}

/**
 * Whether a value is an order of the list.
 *
 * @param value Value of the URL.
 */
export function isTableStateSort(value: unknown): value is TableStateSort {
  return (TABLE_STATE_SORTS as readonly unknown[]).includes(value);
}

/**
 * Dictionary key of the label of a state.
 *
 * @param status The state, `null` when the stored value is unknown.
 */
export function statusKey(status: TableStatus | null): string {
  return `TABLE_STATES.STATUS.${status ?? 'UNKNOWN'}`;
}

/**
 * Tone of the badge of a state.
 *
 * @param status The state, `null` when the stored value is unknown.
 */
export function statusTone(status: TableStatus | null): BadgeTone {
  return status === null ? 'neutral' : STATUS_TONES[status];
}

/**
 * Milliseconds elapsed from an instant to now.
 *
 * @param since ISO 8601 instant, `null` when the API does not know it.
 * @param nowMs Current time in epoch milliseconds.
 * @returns The elapsed time (never negative), `null` when `since` is missing or not a date.
 */
export function elapsedMs(since: string | null, nowMs: number): number | null {
  const time = since === null ? Number.NaN : Date.parse(since);
  return Number.isNaN(time) ? null : Math.max(0, nowMs - time);
}

/**
 * Whole days a check has gone without a save from the point of sale, when that is long enough
 * to flag it (more than {@link STALE_AFTER_DAYS}).
 *
 * @param updatedAt Last save of the check (ISO 8601), `null` when unknown.
 * @param nowMs Current time in epoch milliseconds.
 * @returns `null` when the check is fresh; `-1` when its last save is unknown or unreadable;
 * the number of whole days otherwise.
 */
export function staleDays(updatedAt: string | null, nowMs: number): number | null {
  const elapsed = elapsedMs(updatedAt, nowMs);
  if (elapsed === null) {
    return -1;
  }
  return elapsed > STALE_AFTER_DAYS * DAY_MS ? Math.floor(elapsed / DAY_MS) : null;
}

/**
 * The text of a product or a variant in the language of the user: that language, else Italian,
 * else the first one the check has.
 *
 * @param name The name as the API sends it.
 * @param language Language of the user.
 * @returns The text, `null` when there is none.
 */
export function localizedName(name: LocalizedName, language: string | null): string | null {
  if (typeof name === 'string') {
    return name === '' ? null : name;
  }
  if (name === null) {
    return null;
  }
  const texts = Object.entries(name).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
  );
  const wanted = [language, 'it'].find(
    (code) => code !== null && texts.some(([key]) => key === code),
  );
  return texts.find(([key]) => key === wanted)?.[1] ?? texts[0]?.[1] ?? null;
}
