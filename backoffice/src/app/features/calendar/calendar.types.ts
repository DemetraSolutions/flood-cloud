import { DateString, isDateString } from './calendar-time';

/**
 * Types of the calendar API (`/v1/groups/{groupId}/calendar`, `doc/API.md` section "Calendario e
 * appuntamenti") and the constants and parsers of the page state kept in the URL.
 * @module
 */

/** The views of the calendar. */
export const CALENDAR_VIEWS = ['day', 'week', 'month', 'year', 'staff'] as const;

/** A view of the calendar. */
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** The view the page opens with when the user has chosen none. */
export const DEFAULT_VIEW: CalendarView = 'week';

/**
 * Reads the `view` query parameter.
 *
 * @param value The parameter.
 * @returns The view, `null` when it is missing or unknown.
 */
export function parseView(value: unknown): CalendarView | null {
  return (CALENDAR_VIEWS as readonly unknown[]).includes(value) ? (value as CalendarView) : null;
}

/**
 * Reads the `date` query parameter.
 *
 * @param value The parameter.
 * @returns The day, `null` when it is missing or not a real `YYYY-MM-DD` day.
 */
export function parseDay(value: unknown): DateString | null {
  return isDateString(value) ? value : null;
}

/** The `localStorage` key of the last view a user chose. */
export function viewStorageKey(userId: string | undefined): string {
  return `fc.calendarView.${userId ?? 'anonymous'}`;
}

/** A customer of an appointment, as the API gives it. */
export interface CalendarCustomer {
  readonly id: string;
  readonly name: string;
  readonly surname: string;
  readonly telephone: string;
  readonly email: string;
}

/** An operator (a person of the staff of the point of sale). */
export interface CalendarStaff {
  readonly id: string;
  readonly name: string;
}

/** A service of an appointment, with its own start and end. */
export interface CalendarService {
  readonly productId: string;
  readonly name: string;
  readonly start: string;
  readonly end: string;
  readonly durationMinutes: number;
  /** The operator, `null` when none was assigned. */
  readonly staff: CalendarStaff | null;
  readonly backgroundColor: string;
  readonly textColor: string;
}

/** Whether an item is an appointment of a customer or a generic event. */
export type CalendarKind = 'appointment' | 'event';

/** An appointment or a generic event of the calendar. */
export interface CalendarEvent {
  readonly id: string;
  readonly kind: CalendarKind;
  readonly placeId: string;
  readonly title: string;
  readonly description: string;
  /** ISO 8601 UTC. */
  readonly start: string;
  /** ISO 8601 UTC. */
  readonly end: string;
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly stackable: boolean;
  readonly paid: boolean;
  /** The customer, `null` when there is none. */
  readonly customer: CalendarCustomer | null;
  readonly services: readonly CalendarService[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Answer of the list of events. */
export interface CalendarEvents {
  /** `true` when the interval has more than 500 items and only the first are listed. */
  readonly truncated: boolean;
  readonly events: readonly CalendarEvent[];
}

/** The booking settings of a point of sale. */
export interface CalendarSettings {
  /** The step of the start times in minutes, `null` when not set. */
  readonly stepMinutes: number | null;
  readonly type: string;
  readonly maxContemporary: number | null;
  readonly maxDaily: number | null;
  readonly staffChoice: boolean;
  readonly staffChoiceRequired: boolean;
}

/** A bookable service of a point of sale. */
export interface CalendarOptionService {
  readonly productId: string;
  readonly name: string;
  readonly durationMinutes: number;
  /** How many of this service one appointment may have, `null` for no limit. */
  readonly max: number | null;
  readonly backgroundColor: string;
  readonly textColor: string;
  /** The operators that can do it. */
  readonly staff: readonly CalendarStaff[];
}

/** Settings, services and operators of a point of sale (`GET calendar/options`). */
export interface CalendarOptions {
  readonly placeId: string;
  /** IANA time zone of the point of sale. */
  readonly timeZone: string;
  readonly appointment: CalendarSettings;
  readonly services: readonly CalendarOptionService[];
}

/** Why a day has no free start time. */
export const AVAILABILITY_REASONS = [
  'stepMissing',
  'closed',
  'staffOff',
  'maxDailyReached',
  'past',
  'full',
] as const;

/** A reason of {@link AVAILABILITY_REASONS}. */
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number];

/** Answer of `POST calendar/availability`. */
export interface Availability {
  /** Free start times, `HH:mm` of the point of sale. */
  readonly slots: readonly string[];
  readonly stepMinutes: number | null;
  readonly totalMinutes: number;
  /** Why there are no slots; present only when `slots` is empty. */
  readonly reason?: AvailabilityReason;
}

/** A service of a request: the product and, when the point of sale lets the user choose, the operator. */
export interface ServiceSelection {
  readonly productId: string;
  readonly staffId?: string;
}

/** Body of `POST calendar/availability`. */
export interface AvailabilityRequest {
  readonly placeId: string;
  readonly date: DateString;
  readonly services: readonly ServiceSelection[];
  readonly customerId?: string;
  readonly stackable?: boolean;
  readonly excludeEventId?: string;
}

/** Colors of a body. */
export interface ColorsBody {
  readonly background: string;
  readonly text: string;
}

/** Body of `POST calendar/appointments`. */
export interface CreateAppointmentBody {
  readonly placeId: string;
  readonly date: DateString;
  readonly time: string;
  readonly services: readonly ServiceSelection[];
  readonly customerId?: string;
  readonly title?: string;
  readonly description?: string;
  readonly colors?: ColorsBody;
  readonly stackable?: boolean;
  readonly paid?: boolean;
}

/** Body of `PATCH calendar/appointments/{id}`: only what changes. */
export interface PatchAppointmentBody {
  readonly date?: DateString;
  readonly time?: string;
  readonly services?: readonly ServiceSelection[];
  /** `null` removes the customer. */
  readonly customerId?: string | null;
  readonly title?: string;
  readonly description?: string;
  readonly colors?: ColorsBody;
  readonly stackable?: boolean;
  readonly paid?: boolean;
}

/** Body of `POST calendar/events`. */
export interface CreateEventBody {
  readonly placeId: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly description?: string;
  readonly colors?: ColorsBody;
}

/** Body of `PATCH calendar/events/{id}`: only what changes. */
export interface PatchEventBody {
  readonly title?: string;
  readonly start?: string;
  readonly end?: string;
  readonly description?: string;
  readonly colors?: ColorsBody;
}

/** An item of the calendar with the version the server gave it (`ETag`, for `If-Match`). */
export interface VersionedEvent {
  readonly item: CalendarEvent;
  readonly etag: string | null;
}
