import { isDay } from '../stats/stats-period';
import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/**
 * The states of a table reservation the API names (`refused` of the booking services is read as
 * `rejected`). Any other text the services sent is returned as it is and shown as it is.
 */
export const RESERVATION_STATUSES = [
  'confirmed',
  'unconfirmed',
  'rejected',
  'arrived',
  'notArrived',
  'deleted',
  'ended',
  'waitingCard',
  'tableReady',
  'onQueue',
  'waitingList',
] as const;

/** A state the backoffice knows. */
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Tone of the badge of each known state: the label always carries the meaning, the tone only helps. */
export const STATUS_TONES: Readonly<Record<ReservationStatus, BadgeTone>> = {
  confirmed: 'success',
  unconfirmed: 'warning',
  rejected: 'danger',
  arrived: 'success',
  notArrived: 'danger',
  deleted: 'neutral',
  ended: 'neutral',
  waitingCard: 'warning',
  tableReady: 'info',
  onQueue: 'info',
  waitingList: 'warning',
};

/** The booking sources the backoffice names; any other one is shown as the text the API sent. */
export const KNOWN_PROVIDERS = [
  'manually',
  'flood',
  'plateform',
  'cooperto',
  'google',
  'pienissimo',
] as const;

/** The source of a reservation entered by hand at the point of sale (not shown in the list). */
export const MANUAL_PROVIDER = 'manually';

/** Orders the list accepts: by date or by seats, ascending or descending. */
export const RESERVATION_SORTS = ['date', '-date', 'seats', '-seats'] as const;

/** An order of the list. */
export type ReservationSort = (typeof RESERVATION_SORTS)[number];

/** Order of the list when the URL names none: the latest reservations first. */
export const DEFAULT_SORT: ReservationSort = '-date';

/** Page sizes offered by the list (the API takes 1 to 100). */
export const RESERVATION_PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page size of the list when the URL names none. */
export const DEFAULT_LIMIT = 50;

/** Longest note shown in a cell of the list; the detail shows the whole text. */
export const NOTE_PREVIEW_LENGTH = 60;

/** Where a reservation comes from, when the server tells it: only the public API (`origin=public`). */
export const RESERVATION_ORIGINS = ['public'] as const;

/** An origin of a reservation. */
export type ReservationOrigin = (typeof RESERVATION_ORIGINS)[number];

/** Who canceled a reservation of the public API. */
export type ReservationCanceledBy = 'integrator' | 'store';

/** A table of a reservation. */
export interface ReservationTable {
  readonly id: string;
  readonly name: string | null;
  readonly roomName: string | null;
}

/** A row of the list (`GET …/table-reservations`). */
export interface TableReservationRow {
  readonly id: string;
  readonly placeId: string | null;
  readonly placeName: string | null;
  /** Start of the reservation (ISO 8601). */
  readonly date: string | null;
  readonly durationMinutes: number | null;
  readonly seats: number | null;
  /** A known state, or the text the booking service sent. */
  readonly status: string | null;
  readonly provider: string | null;
  readonly tables: readonly ReservationTable[];
  readonly customerName: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  /** `public` for a reservation of the public API, `null` for any other. */
  readonly origin: ReservationOrigin | null;
  /** Whether the point of sale confirmed the event of the reservation; `null` unless public. */
  readonly delivered: boolean | null;
}

/** The detail of a reservation (`GET …/table-reservations/{reservationId}`). */
export interface TableReservationDetail extends TableReservationRow {
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly email: string | null;
  /** The contact (CRM) the reservation is bound to, as 24 hexadecimal characters. */
  readonly customerId: string | null;
  readonly preferences: readonly string[];
  readonly reference: string | null;
  readonly received: boolean;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  /** Time zone of the place, when the API knows it (absent otherwise). */
  readonly placeTimeZone?: string | null;
  readonly canceledBy: ReservationCanceledBy | null;
}

/** The totals of the filtered reservations (`GET …/table-reservations/summary`). */
export interface TableReservationSummary {
  readonly count: number;
  readonly seats: number;
}

/**
 * Whether a value is a state the backoffice knows.
 *
 * @param value A state of the API or a value of the URL.
 */
export function isKnownStatus(value: unknown): value is ReservationStatus {
  return (RESERVATION_STATUSES as readonly unknown[]).includes(value);
}

/**
 * Whether a value is an order of the list.
 *
 * @param value Value of the URL.
 */
export function isReservationSort(value: unknown): value is ReservationSort {
  return (RESERVATION_SORTS as readonly unknown[]).includes(value);
}

/**
 * Whether a value is an origin of a reservation.
 *
 * @param value Value of the URL.
 */
export function isReservationOrigin(value: unknown): value is ReservationOrigin {
  return (RESERVATION_ORIGINS as readonly unknown[]).includes(value);
}

/**
 * Dictionary key of the label of who canceled a reservation.
 *
 * @param by Who canceled it.
 */
export function canceledByKey(by: ReservationCanceledBy): string {
  return `TABLE_RESERVATIONS.CANCELED_BY.${by}`;
}

/**
 * Dictionary key of the label of a known state.
 *
 * @param status A known state.
 */
export function statusKey(status: ReservationStatus): string {
  return `TABLE_RESERVATIONS.STATUS.${status}`;
}

/**
 * Tone of the badge of a state: neutral for a state that is not known.
 *
 * @param status The state, `null` when the reservation has none.
 */
export function statusTone(status: string | null): BadgeTone {
  return isKnownStatus(status) ? STATUS_TONES[status] : 'neutral';
}

/**
 * Whether a source is one the backoffice names.
 *
 * @param value A source of the API.
 */
export function isKnownProvider(value: unknown): value is (typeof KNOWN_PROVIDERS)[number] {
  return (KNOWN_PROVIDERS as readonly unknown[]).includes(value);
}

/**
 * A text cut to a length, with an ellipsis when something was left out.
 *
 * @param text The text, `null` when there is none.
 * @param length Longest result before the ellipsis.
 * @returns The text, `null` when there is none.
 */
export function preview(text: string | null, length: number): string | null {
  if (text === null) {
    return null;
  }
  return text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;
}

/** The first instant of the local day `YYYY-MM-DD`, shifted by `days` (`null` when it is not a day). */
function dayStart(day: string, days: number): Date | null {
  if (!isDay(day)) {
    return null;
  }
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date + days);
}

/**
 * The local day of an instant as `YYYY-MM-DD`.
 *
 * @param now The instant.
 */
export function dayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The days of the filter, as the URL holds them (`''` for none). */
export interface DayFilter {
  readonly from: string;
  readonly to: string;
}

/**
 * A day of the URL when it is a real calendar day.
 *
 * @param value The parameter of the URL.
 * @returns The day (`YYYY-MM-DD`), `''` when it is missing or not a day.
 */
export function validDay(value: string | undefined): string {
  return value !== undefined && isDay(value) ? value : '';
}

/**
 * The days the list shows: the valid ones of the URL, or today when the URL names none.
 *
 * @param from The `from` parameter of the URL.
 * @param to The `to` parameter of the URL.
 * @param now The current time (tests give it).
 */
export function effectiveDays(
  from: string | undefined,
  to: string | undefined,
  now: Date = new Date(),
): DayFilter {
  const first = validDay(from);
  const last = validDay(to);
  if (first === '' && last === '') {
    const today = dayOf(now);
    return { from: today, to: today };
  }
  return { from: first, to: last };
}

/**
 * The instants the API wants for a range of days, in the time zone of the browser: the start of
 * the first day and the last millisecond of the last day (both ends are included by the API).
 * A day that is not set leaves that end open.
 *
 * @param days The days of the filter, already valid.
 */
export function dayInstants(days: DayFilter): { from?: string; to?: string } {
  const first = dayStart(days.from, 0);
  const last = dayStart(days.to, 1);
  return {
    ...(first === null ? {} : { from: first.toISOString() }),
    ...(last === null ? {} : { to: new Date(last.getTime() - 1).toISOString() }),
  };
}
