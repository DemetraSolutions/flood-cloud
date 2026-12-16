import type { RequestHandler } from 'express';
import { array, email, integer, integerString, nullable, object, objectId, optional, personName, phone, refine, string, validate, enumOf } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { validateBody } from '../../shared/validation/middleware.ts';
import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { isoInstant } from '../groups/catalogs/kit.ts';
import { instant, line, maybe, multiline } from '../public-orders/public-orders.schemas.ts';
import { PUBLIC_RESERVATION_STATUSES } from './public-reservations.states.ts';

/** Largest body the creation or the change of a reservation may have (`413` above it). */
export const PUBLIC_RESERVATION_BODY_LIMIT = '32kb';

/** Largest body the cancellation of a reservation may have (`413` above it): it has no field at all. */
export const PUBLIC_RESERVATION_CANCEL_BODY_LIMIT = '1kb';

/** Page of the reservations a key reads when it asks for none, and the largest it may ask for. */
export const PUBLIC_RESERVATIONS_DEFAULT_PAGE = 20;
export const PUBLIC_RESERVATIONS_MAX_PAGE = 50;

/** The limits of the texts and the numbers of a reservation. */
export const PUBLIC_RESERVATION_LIMITS = Object.freeze({ reference: 100, note: 2000, noteLine: 300, seats: 999, durationMinutes: 1440, preference: 200, preferences: 20, name: 100 });

const contact = object({
  name: personName(PUBLIC_RESERVATION_LIMITS.name),
  surname: maybe(personName(PUBLIC_RESERVATION_LIMITS.name)),
  telephone: phone(),
  email: maybe(email()),
});

const note = () => multiline(PUBLIC_RESERVATION_LIMITS.note, PUBLIC_RESERVATION_LIMITS.noteLine);
const preferences = () => array(line(PUBLIC_RESERVATION_LIMITS.preference), { max: PUBLIC_RESERVATION_LIMITS.preferences, unique: true });
const durationMinutes = () => integer({ min: 1, max: PUBLIC_RESERVATION_LIMITS.durationMinutes });
const seats = () => integer({ min: 1, max: PUBLIC_RESERVATION_LIMITS.seats });

/**
 * The body of the creation of a reservation, a closed allowlist (any other key is `unknown`; a field sent as `null` is a field left out). What needs the place (the date, the slots, the default duration) is checked by the service, which reports all it finds together.
 */
export const publicReservationBody = object({
  placeId: objectId(),
  reference: line(PUBLIC_RESERVATION_LIMITS.reference),
  dateFrom: instant(),
  durationMinutes: maybe(durationMinutes()),
  seats: seats(),
  contact,
  notes: maybe(note()),
  preferences: maybe(preferences()),
});

/** The validated body of the creation of a reservation. */
export type PublicReservationBody = Infer<typeof publicReservationBody>;

/**
 * The body of the change of a reservation: the date, the duration, the seats, the contact (it replaces the whole contact), the notes and the preferences (`null` clears them), at least one of them. The point of sale, the reference and the state are not
 * changed by an integrator: sending them is `unknown`.
 */
export const patchReservationBody = refine(
  object({
    dateFrom: optional(instant()),
    durationMinutes: optional(durationMinutes()),
    seats: optional(seats()),
    contact: optional(contact),
    notes: optional(nullable(note())),
    preferences: optional(nullable(preferences())),
  }),
  (value) => (Object.keys(value).length === 0 ? [''] : []),
  'required',
);

/** The validated body of the change of a reservation. */
export type PatchReservationBody = Infer<typeof patchReservationBody>;

/** The body of the cancellation: it has no field (an empty body is `{}`). */
export const cancelReservationBody = object({});

const cancelValidator = validateBody(cancelReservationBody);

/** Validates the body of the cancellation, which may be left out altogether. */
export const optionalCancelBody: RequestHandler = (req, res, next) => {
  if (req.body === undefined) {
    res.locals.input = { ...res.locals.input, body: validate(cancelReservationBody, {}, '(body)') };
    next();
    return;
  }
  cancelValidator(req, res, next);
};

/** Path parameter of the routes on one reservation. */
export const publicReservationParams = object({ reservationId: objectId() });

/** Path parameter of the description of the reservation settings of a place. */
export const publicReservationSettingsParams = object({ placeId: objectId() });

/**
 * Query of `GET /public/v1/table-reservations`: the page, the filters (place, state, the period of the date, the reference of the integrator) and `updatedSince` (an ISO 8601 instant). Nothing else.
 */
export const publicReservationsQuery = refine(
  object({
    limit: optional(integerString({ min: 1, max: PUBLIC_RESERVATIONS_MAX_PAGE })),
    cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
    placeId: optional(objectId()),
    status: optional(enumOf(PUBLIC_RESERVATION_STATUSES)),
    from: optional(isoInstant()),
    to: optional(isoInstant()),
    reference: optional(line(PUBLIC_RESERVATION_LIMITS.reference)),
    updatedSince: optional(isoInstant()),
  }),
  (value) => (value.from !== undefined && value.to !== undefined && value.to < value.from ? ['to'] : []),
  'incorrect',
);

/** The validated query of the list of the reservations. */
export type PublicReservationsQuery = Infer<typeof publicReservationsQuery>;
