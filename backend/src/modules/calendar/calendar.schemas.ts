import { array, boolean, isoDate, nullable, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { atLeastOne } from '../product-catalog/entity.schemas.ts';

/** Largest range of a list of events: 62 days. */
export const MAX_RANGE_DAYS = 62;

/** The most services one booking can have. */
export const MAX_BOOKING_SERVICES = 10;

/** The longest generic event: a year. */
export const MAX_EVENT_DAYS = 366;

/**
 * How far ahead the calendar can be written: the day of a booking (`date`, also of an availability request) and the start of a generic event are at most this many calendar months after today, today being the day of the place in its time zone.
 * Beyond it the request is a `422` with `incorrect` on `date` or `start`. A stored document that is already further ahead can still be read, deleted and changed in its other fields.
 */
export const MAX_MONTHS_AHEAD = 24;

/** Largest body of a write of the calendar. */
export const CALENDAR_BODY_LIMIT = '16kb';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
/**
 * The title: one line without control characters and without `<` and `>`. The legacy backoffice, which reads the same documents, writes the title and the description of an event into the page as HTML (`innerHTML`): markup must never reach the
 * collection through this API. A value with one of the two characters is a `422` with `pattern`, as for a control character.
 */
const TITLE = /^[^\u0000-\u001F\u007F<>]*$/;
/** Text of several lines, without control characters other than the line breaks and, as for {@link TITLE}, without `<` and `>`. */
const TEXT = /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F<>]*$/;

const dayText = () => string({ min: 10, max: 10, pattern: DAY });
const timeText = () => string({ min: 5, max: 5, pattern: TIME });
const color = () => string({ min: 7, max: 7, pattern: COLOR });
const title = () => string({ max: 200, trim: true, pattern: TITLE });
const description = () => string({ max: 2000, trim: true, pattern: TEXT });
const colors = () => object({ background: optional(color()), text: optional(color()) });

/** The services of a booking in the order they are done, each with the operator when the place lets the customer choose. */
const bookingServices = () =>
  array(object({ productId: objectId(), staffId: optional(nullable(objectId())) }), { min: 1, max: MAX_BOOKING_SERVICES });

/** Path parameter of the routes on one event. */
export const eventParams = object({ eventId: objectId() }, { allowUnknown: true });

/** Query of the list of events of a place: `placeId`, `from` and `to` (an instant or a date), at most 62 days. */
export const eventsQuery = refine(
  object({ placeId: objectId(), from: isoDate(), to: isoDate() }),
  (value) => (value.to.getTime() > value.from.getTime() && value.to.getTime() - value.from.getTime() <= MAX_RANGE_DAYS * 86_400_000 ? [] : ['to']),
  'incorrect',
);

/** The validated query of the list of events. */
export type EventsQuery = Infer<typeof eventsQuery>;

/** Query of the options of a place. */
export const optionsQuery = object({ placeId: objectId() });

/** The validated query of the options. */
export type OptionsQuery = Infer<typeof optionsQuery>;

/** Body of `POST …/calendar/availability`. */
export const availabilityBody = object({
  placeId: objectId(),
  date: dayText(),
  services: bookingServices(),
  customerId: optional(nullable(objectId())),
  stackable: optional(boolean()),
  excludeEventId: optional(objectId()),
});

/** The validated body of an availability request. */
export type AvailabilityBody = Infer<typeof availabilityBody>;

/** Body of `POST …/calendar/appointments`. */
export const createAppointmentBody = object({
  placeId: objectId(),
  date: dayText(),
  time: timeText(),
  services: bookingServices(),
  customerId: optional(nullable(objectId())),
  title: optional(title()),
  description: optional(description()),
  colors: optional(colors()),
  stackable: optional(boolean()),
  paid: optional(boolean()),
});

/** The validated body of the creation of an appointment. */
export type CreateAppointmentBody = Infer<typeof createAppointmentBody>;

/** Body of `PATCH …/calendar/appointments/{eventId}`: any of the fields, at least one; `date` and `time` move the booking, `services` replaces the list. */
export const patchAppointmentBody = atLeastOne(
  object({
    date: optional(dayText()),
    time: optional(timeText()),
    services: optional(bookingServices()),
    customerId: optional(nullable(objectId())),
    title: optional(title()),
    description: optional(description()),
    colors: optional(colors()),
    stackable: optional(boolean()),
    paid: optional(boolean()),
  }),
);

/** The validated body of the modification of an appointment. */
export type PatchAppointmentBody = Infer<typeof patchAppointmentBody>;

/** The end of an event must be after its start, and the event at most a year long. */
const eventSpan = (value: { start?: Date | undefined; end?: Date | undefined }): string[] =>
  value.start !== undefined && value.end !== undefined && (value.end.getTime() <= value.start.getTime() || value.end.getTime() - value.start.getTime() > MAX_EVENT_DAYS * 86_400_000) ? ['end'] : [];

/** Body of `POST …/calendar/events` (a generic event of a place). */
export const createEventBody = refine(
  object({ placeId: objectId(), title: title(), start: isoDate(), end: isoDate(), description: optional(description()), colors: optional(colors()) }),
  eventSpan,
  'incorrect',
);

/** The validated body of the creation of an event. */
export type CreateEventBody = Infer<typeof createEventBody>;

/** Body of `PATCH …/calendar/events/{eventId}`: any of the fields, at least one; the place cannot be changed. */
export const patchEventBody = refine(
  atLeastOne(object({ title: optional(title()), start: optional(isoDate()), end: optional(isoDate()), description: optional(description()), colors: optional(colors()) })),
  eventSpan,
  'incorrect',
);

/** The validated body of the modification of an event. */
export type PatchEventBody = Infer<typeof patchEventBody>;
