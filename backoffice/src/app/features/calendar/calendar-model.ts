import { DEFAULT_BACKGROUND, DEFAULT_TEXT, STACKABLE_BACKGROUND } from './calendar-colors';
import { DateString, dateOf, timeOf, zonedToInstant } from './calendar-time';
import {
  CalendarEvent,
  CalendarOptions,
  CreateAppointmentBody,
  CreateEventBody,
  PatchAppointmentBody,
  PatchEventBody,
  ServiceSelection,
} from './calendar.types';

/**
 * The models of the forms of the calendar and the bodies they send: what the user edits, what
 * differs from what the server has, and the bodies of the API (`doc/API.md`).
 * @module
 */

/** A service of the form: the product and the operator, `''` for no operator. */
export interface ServiceRow {
  readonly productId: string;
  readonly staffId: string;
}

/** The fields of the appointment form that Signal Forms binds. */
export interface AppointmentFields {
  title: string;
  description: string;
  background: string;
  text: string;
  stackable: boolean;
  paid: boolean;
  date: DateString;
}

/** Everything the appointment form edits. */
export interface AppointmentDraft {
  readonly fields: AppointmentFields;
  /** Start time `HH:mm`, `''` while none is chosen. */
  readonly time: string;
  readonly rows: readonly ServiceRow[];
  /** The customer, `null` for none. */
  readonly customerId: string | null;
}

/**
 * The empty appointment form.
 *
 * @param date The day the form opens on.
 */
export function newAppointmentDraft(date: DateString): AppointmentDraft {
  return {
    fields: {
      title: '',
      description: '',
      background: DEFAULT_BACKGROUND,
      text: DEFAULT_TEXT,
      stackable: false,
      paid: false,
      date,
    },
    time: '',
    rows: [],
    customerId: null,
  };
}

/**
 * The form of an appointment that exists.
 *
 * @param event The appointment.
 * @param timeZone Zone of the point of sale.
 */
export function appointmentDraftOf(event: CalendarEvent, timeZone: string): AppointmentDraft {
  const start = Date.parse(event.start);
  return {
    fields: {
      title: event.title,
      description: event.description,
      background: event.backgroundColor,
      text: event.textColor,
      stackable: event.stackable,
      paid: event.paid,
      date: dateOf(start, timeZone),
    },
    time: timeOf(start, timeZone),
    rows: event.services.map((service) => ({
      productId: service.productId,
      staffId: service.staff?.id ?? '',
    })),
    customerId: event.customer?.id ?? null,
  };
}

/**
 * The services of a body: the operator only when the point of sale lets the user choose one and
 * one was chosen.
 *
 * @param rows The services of the form.
 * @param staffChoice Whether the point of sale lets the user choose the operator.
 */
export function selectionsOf(rows: readonly ServiceRow[], staffChoice: boolean): ServiceSelection[] {
  return rows.map((row) =>
    staffChoice && row.staffId !== ''
      ? { productId: row.productId, staffId: row.staffId }
      : { productId: row.productId },
  );
}

/**
 * The background a color picker proposes when "stackable" is switched: the one of the other kind
 * of appointment, unless the user already chose a color of their own.
 *
 * @param background The background now.
 * @param stackable The new value of "stackable".
 */
export function backgroundForStackable(background: string, stackable: boolean): string {
  const [from, to] = stackable
    ? [DEFAULT_BACKGROUND, STACKABLE_BACKGROUND]
    : [STACKABLE_BACKGROUND, DEFAULT_BACKGROUND];
  return background.toLowerCase() === from.toLowerCase() ? to : background;
}

/**
 * The minutes the chosen services last.
 *
 * @param rows The services of the form.
 * @param options Settings and services of the point of sale.
 */
export function totalMinutes(rows: readonly ServiceRow[], options: CalendarOptions): number {
  return rows.reduce(
    (sum, row) =>
      sum + (options.services.find((service) => service.productId === row.productId)?.durationMinutes ?? 0),
    0,
  );
}

/**
 * The body that books a new appointment.
 *
 * @param placeId The point of sale.
 * @param draft The form.
 * @param staffChoice Whether the operator is sent.
 */
export function createAppointmentBody(
  placeId: string,
  draft: AppointmentDraft,
  staffChoice: boolean,
): CreateAppointmentBody {
  const { fields } = draft;
  return {
    placeId,
    date: fields.date,
    time: draft.time,
    services: selectionsOf(draft.rows, staffChoice),
    ...(draft.customerId === null ? {} : { customerId: draft.customerId }),
    ...(fields.title.trim() === '' ? {} : { title: fields.title.trim() }),
    ...(fields.description === '' ? {} : { description: fields.description }),
    colors: { background: fields.background, text: fields.text },
    stackable: fields.stackable,
    paid: fields.paid,
  };
}

/** Whether two lists of services are the same, in the same order. */
function sameRows(a: readonly ServiceRow[], b: readonly ServiceRow[]): boolean {
  return a.length === b.length && a.every((row, i) => row.productId === b[i]!.productId && row.staffId === b[i]!.staffId);
}

/**
 * Whether the form moved the appointment on the calendar (the day, the services or their
 * operators, "stackable"): the time of the appointment must then be chosen again among the free ones.
 *
 * @param original The appointment as it is.
 * @param fields The fields of the form.
 * @param rows The services of the form.
 */
export function schedulingMoved(
  original: AppointmentDraft,
  fields: AppointmentFields,
  rows: readonly ServiceRow[],
): boolean {
  return (
    original.fields.date !== fields.date ||
    original.fields.stackable !== fields.stackable ||
    !sameRows(original.rows, rows)
  );
}

/**
 * The body that modifies an appointment: only what differs from the original.
 *
 * @param original The appointment as it is.
 * @param draft The form.
 * @param staffChoice Whether the operator is sent.
 */
export function patchAppointmentBody(
  original: AppointmentDraft,
  draft: AppointmentDraft,
  staffChoice: boolean,
): PatchAppointmentBody {
  const a = original.fields;
  const b = draft.fields;
  return {
    ...(a.date !== b.date ? { date: b.date } : {}),
    ...(a.date !== b.date || original.time !== draft.time ? { time: draft.time } : {}),
    ...(sameRows(original.rows, draft.rows) ? {} : { services: selectionsOf(draft.rows, staffChoice) }),
    ...(original.customerId === draft.customerId ? {} : { customerId: draft.customerId }),
    ...(a.title !== b.title.trim() ? { title: b.title.trim() } : {}),
    ...(a.description !== b.description ? { description: b.description } : {}),
    ...(a.background !== b.background || a.text !== b.text
      ? { colors: { background: b.background, text: b.text } }
      : {}),
    ...(a.stackable !== b.stackable ? { stackable: b.stackable } : {}),
    ...(a.paid !== b.paid ? { paid: b.paid } : {}),
  };
}

/** The fields of the form of a generic event. */
export interface EventFields {
  title: string;
  description: string;
  background: string;
  text: string;
  startDate: DateString;
  startTime: string;
  endDate: DateString;
  endTime: string;
}

/**
 * The empty form of a generic event: it starts at the given time and lasts an hour.
 *
 * @param date The day.
 * @param time Start time `HH:mm`.
 * @param timeZone Zone of the point of sale.
 */
export function newEventFields(date: DateString, time: string, timeZone: string): EventFields {
  const end = zonedToInstant(date, time, timeZone) + 3_600_000;
  return {
    title: '',
    description: '',
    background: DEFAULT_BACKGROUND,
    text: DEFAULT_TEXT,
    startDate: date,
    startTime: time,
    endDate: dateOf(end, timeZone),
    endTime: timeOf(end, timeZone),
  };
}

/**
 * The form of a generic event that exists.
 *
 * @param event The event.
 * @param timeZone Zone of the point of sale.
 */
export function eventFieldsOf(event: CalendarEvent, timeZone: string): EventFields {
  const start = Date.parse(event.start);
  const end = Date.parse(event.end);
  return {
    title: event.title,
    description: event.description,
    background: event.backgroundColor,
    text: event.textColor,
    startDate: dateOf(start, timeZone),
    startTime: timeOf(start, timeZone),
    endDate: dateOf(end, timeZone),
    endTime: timeOf(end, timeZone),
  };
}

/**
 * The ISO instants of the start and the end of an event form.
 *
 * @param fields The form.
 * @param timeZone Zone of the point of sale.
 */
export function eventInstants(
  fields: EventFields,
  timeZone: string,
): { start: number; end: number } {
  return {
    start: zonedToInstant(fields.startDate, fields.startTime, timeZone),
    end: zonedToInstant(fields.endDate, fields.endTime, timeZone),
  };
}

/**
 * The body that creates a generic event.
 *
 * @param placeId The point of sale.
 * @param fields The form.
 * @param timeZone Zone of the point of sale.
 */
export function createEventBody(placeId: string, fields: EventFields, timeZone: string): CreateEventBody {
  const { start, end } = eventInstants(fields, timeZone);
  return {
    placeId,
    title: fields.title.trim(),
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    ...(fields.description === '' ? {} : { description: fields.description }),
    colors: { background: fields.background, text: fields.text },
  };
}

/**
 * The body that modifies a generic event: only what differs from the original.
 *
 * @param original The event as it is.
 * @param fields The form.
 * @param timeZone Zone of the point of sale.
 */
export function patchEventBody(original: EventFields, fields: EventFields, timeZone: string): PatchEventBody {
  const before = eventInstants(original, timeZone);
  const after = eventInstants(fields, timeZone);
  return {
    ...(original.title !== fields.title.trim() ? { title: fields.title.trim() } : {}),
    ...(before.start !== after.start ? { start: new Date(after.start).toISOString() } : {}),
    ...(before.end !== after.end ? { end: new Date(after.end).toISOString() } : {}),
    ...(original.description !== fields.description ? { description: fields.description } : {}),
    ...(original.background !== fields.background || original.text !== fields.text
      ? { colors: { background: fields.background, text: fields.text } }
      : {}),
  };
}
