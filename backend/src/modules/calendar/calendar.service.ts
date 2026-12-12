import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { CALENDAR_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { DEFAULT_TIMEZONE } from '../../shared/legacy-write/defaults.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { placeInScope } from '../../shared/security/scope/scope-filters.ts';
import { textsOf } from '../product-catalog/texts.ts';
import { entityVersion } from '../product-catalog/entity.service.ts';
import { idOf, idsOf } from '../products/products.mapper.ts';
import { productPlacesOf } from '../products/products.availability.ts';
import { readShiftTime } from '../users/shift-time.ts';
import type { ShiftTime } from '../users/shift-time.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { ALLOWED_STEPS, computeAvailability, intersectIntervals, roundUp } from './calendar.availability.ts';
import type { Availability, BookedAppointment } from './calendar.availability.ts';
import { DEFAULT_BACKGROUND, DEFAULT_TEXT, STACKABLE_BACKGROUND, colorOr, customerIdOf, customerOf, dateOf, eventView, isAppointment, staffIdsOf, storedEvent, storedService } from './calendar.document.ts';
import type { CustomerView, EventContext, EventView, NewService } from './calendar.document.ts';
import { MAX_EVENTS, MAX_PAGE_CUSTOMERS } from './calendar.repository.ts';
import type { CalendarRepository } from './calendar.repository.ts';
import { openingOf, shiftWindows } from './calendar.schedule.ts';
import { MAX_EVENT_DAYS, MAX_MONTHS_AHEAD } from './calendar.schemas.ts';
import type { AvailabilityBody, CreateAppointmentBody, CreateEventBody, EventsQuery, OptionsQuery, PatchAppointmentBody, PatchEventBody } from './calendar.schemas.ts';
import { addDays, addMonths, dayBounds, dayKey, daysBetween, formatMinutes, isValidTimeZone, parseDay, parseMinutes, relativeMinutes, skippedMinutes, wallOf, wallToUtc } from './calendar.time.ts';
import type { WallDay } from './calendar.time.ts';

/** An event or booking with its version (the `ETag` of the response, the `If-Match` of the next write). */
export interface EventResult {
  readonly entity: EventView;
  readonly version: string;
}

/** A page of the calendar of a place. */
export interface EventsPage {
  readonly events: readonly EventView[];
  /** `true` when the range holds more events than were returned. */
  readonly truncated: boolean;
}

/** An operator that can do a service. */
export interface StaffOption {
  readonly id: string;
  readonly name: string;
}

/** A service that can be booked in a place. */
export interface ServiceOption {
  readonly productId: string;
  readonly name: string;
  readonly durationMinutes: number;
  readonly max: number | null;
  readonly backgroundColor: string | null;
  readonly textColor: string | null;
  readonly staff: readonly StaffOption[];
}

/** What a booking screen needs to know of a place. */
export interface CalendarOptions {
  readonly placeId: string;
  readonly timeZone: string;
  readonly appointment: {
    readonly stepMinutes: number | null;
    readonly type: 'single' | 'multiple';
    readonly maxContemporary: number | null;
    readonly maxDaily: number | null;
    readonly staffChoice: boolean;
    readonly staffChoiceRequired: boolean;
  };
  readonly services: readonly ServiceOption[];
}

/** The answer of an availability request. */
export interface AvailabilityResult {
  /** The start times, `HH:mm` in the time zone of the place. */
  readonly slots: readonly string[];
  readonly stepMinutes: number | null;
  readonly totalMinutes: number;
  readonly reason?: Availability['reason'];
}

/** The operations of the calendar of a group. */
export interface CalendarService {
  /** The events and bookings of a place that overlap a range (at most 62 days), by start. @throws {AppError} `NOT_FOUND` for a place that does not exist or is out of the perimeter. */
  list(principal: AuthPrincipal, access: GroupAccess, query: EventsQuery): Promise<EventsPage>;
  /** One event or booking. @throws {AppError} `NOT_FOUND`. */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<EventResult>;
  /** The settings of the appointments of a place and what can be booked there. @throws {AppError} `NOT_FOUND`. */
  options(principal: AuthPrincipal, access: GroupAccess, query: OptionsQuery): Promise<CalendarOptions>;
  /** The start times a booking can take in a day. @throws {AppError} `NOT_FOUND`; `VALIDATION_ERROR` for a date (also one more than `MAX_MONTHS_AHEAD` months ahead), a service, an operator or a customer that is not valid. */
  availability(principal: AuthPrincipal, access: GroupAccess, body: AvailabilityBody): Promise<AvailabilityResult>;
  /** Books a customer in, checking again in a transaction that the time is still free. @throws {AppError} `NOT_FOUND`; `VALIDATION_ERROR` (also `date` more than `MAX_MONTHS_AHEAD` months ahead); `CONFLICT` (`time`/`taken`) when the time is no longer free. */
  createAppointment(principal: AuthPrincipal, access: GroupAccess, body: CreateAppointmentBody, client: ClientContext): Promise<EventResult>;
  /** Changes or moves a booking; a change of time, services, operators or `stackable` is checked again, the booking itself excluded; a new `date` cannot be more than `MAX_MONTHS_AHEAD` months ahead. @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED`; `CONFLICT`; `VALIDATION_ERROR`. */
  updateAppointment(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, body: PatchAppointmentBody, client: ClientContext): Promise<EventResult>;
  /** Creates a generic event of a place. @throws {AppError} `NOT_FOUND`; `VALIDATION_ERROR` when it starts more than `MAX_MONTHS_AHEAD` months ahead. */
  createEvent(principal: AuthPrincipal, access: GroupAccess, body: CreateEventBody, client: ClientContext): Promise<EventResult>;
  /** Changes a generic event (not a booking). @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED`; `CONFLICT`; `VALIDATION_ERROR` when the end would not be after the start, or a new start is more than `MAX_MONTHS_AHEAD` months ahead. */
  updateEvent(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, body: PatchEventBody, client: ClientContext): Promise<EventResult>;
  /** Deletes an event or a booking of the perimeter, if it is still the version the caller read. @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED` for another version; `CONFLICT` when it changed between the read and the deletion. */
  remove(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<void>;
}

/** Collaborators of {@link createCalendarService}. */
export interface CalendarServiceDeps {
  readonly databases: Databases;
  readonly repository: CalendarRepository;
  /** Builds a repository over the accessor of a transaction. */
  readonly bind: (databases: Databases) => CalendarRepository;
  /** Reads the language of the caller (the names of the services are written in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Creates the supporting indexes of the group once per process. */
  readonly indexes: { ensure(principal: AuthPrincipal, access: GroupAccess): Promise<unknown> };
  readonly activityLog: ActivityLog;
  /** Secret key of the versions (`VERSION_HMAC_KEY`). */
  readonly versionKey: Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  readonly newId?: () => ObjectId;
}

/** The point of sale as the calendar uses it. */
interface PlaceSetup {
  readonly id: ObjectId;
  readonly companyId: ObjectId;
  readonly timeZone: string;
  readonly openingTime: unknown;
  readonly step: number | null;
  readonly type: 'single' | 'multiple';
  readonly maxContemporary: number | null;
  readonly maxDaily: number | null;
  readonly staffChoice: boolean;
  readonly staffChoiceRequired: boolean;
}

/** A service of a request: kept as it was (a move), or a product to look up. */
interface ServiceRequest {
  readonly productId: ObjectId;
  readonly staffId: ObjectId | null;
  readonly kept?: { readonly name: string; readonly max: number | null; readonly minutes: number; readonly backgroundColor: string; readonly textColor: string };
}

/** What a computation of the availability asks. */
interface Question {
  readonly placeId: ObjectId;
  readonly day: WallDay;
  readonly services: readonly ServiceRequest[];
  readonly customerId: ObjectId | null;
  readonly stackable: boolean;
  readonly excludeId: ObjectId | null;
  readonly language: string;
  /** Whether the day is one the request chose, and so must be within the months that can be booked (a booking that stays on its day is not asked again). */
  readonly chosenDay: boolean;
  /** A start that is not on the grid of the step but must be judged too: the time of a booking that stays where it is. */
  readonly extraStart?: number;
}

/** A service of a request, with what it needs of the product and the operator. */
interface ResolvedService {
  readonly productId: ObjectId;
  readonly name: string;
  readonly max: number | null;
  readonly minutes: number;
  readonly backgroundColor: string | null;
  readonly textColor: string | null;
  readonly staff: { readonly id: ObjectId; readonly name: string } | null;
}

/** The answer of a computation: the availability and everything the write needs. */
interface Resolved {
  readonly place: PlaceSetup;
  readonly services: readonly ResolvedService[];
  readonly customer: CustomerView | null;
  readonly availability: Availability;
}

const STAFF_PROJECTION_ROLES = new Set(['SA', 'CA', 'PA']);

const invalid = (field: string, issue: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue }] });

/** The minutes of a service duration stored as `HH:mm`, `null` for anything else or for none. */
function durationOf(text: unknown): number | null {
  const match = typeof text === 'string' ? /^(\d{1,2}):([0-5]\d)$/.exec(text.trim()) : null;
  const minutes = match === null ? 0 : Number(match[1]) * 60 + Number(match[2]);
  return minutes > 0 ? minutes : null;
}

/** A positive integer a legacy field holds as a number or as the text of one, `null` for none or anything else. */
function countOf(value: unknown): number | null {
  const number = typeof value === 'string' && /^\d{1,6}$/.test(value.trim()) ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number > 0 ? number : null;
}

/** The fields of a request that differ from what the document holds (a field the request leaves out, or sets to what it already is, is not a change). */
function changesOf(current: Document, wanted: Document): Document {
  const set: Document = {};
  for (const [key, value] of Object.entries(wanted)) {
    const stored: unknown = current[key];
    const same = value instanceof Date ? stored instanceof Date && stored.getTime() === value.getTime() : value === stored;
    if (value !== undefined && !same) {
      set[key] = value;
    }
  }
  return set;
}

/** The name of a user as the legacy shows it. */
function nameOfUser(user: Document): string {
  const full = [user['name'], user['surname']].filter((part): part is string => typeof part === 'string' && part.trim() !== '').join(' ');
  return full !== '' ? full : typeof user['userName'] === 'string' ? user['userName'] : '';
}

/** The name of a product in the language of the caller, or in the first one it has. */
function productName(product: Document, language: string): string {
  const texts = textsOf(product['name']);
  return texts[language] ?? Object.values(texts)[0] ?? '';
}

/** The colors of the key of a product, `null` when it has none of its own (the legacy default is black). */
function productColor(product: Document, key: 'text' | 'background'): string | null {
  const colors = product['colors'] as Document | undefined;
  const value = (colors?.['pos'] as Document | undefined)?.[key];
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) && value !== '#000000' ? value : null;
}

/** Whether a user may do a service in a place: an active administrator of the group, of the company of the place or of the place, who has the service. */
function isOperator(user: Document, place: PlaceSetup, productId: string): boolean {
  if (user['status'] !== true || user['trash'] === true || !STAFF_PROJECTION_ROLES.has(user['role'] as string) || !idsOf(user['servicesId']).includes(productId)) {
    return false;
  }
  if (user['role'] === 'SA') {
    return true;
  }
  if (user['role'] === 'CA') {
    return idOf(user['companyId']) === place.companyId.toHexString();
  }
  const placeHex = place.id.toHexString();
  return idOf(user['placeId']) === placeHex || idsOf(user['placesId']).includes(placeHex);
}

/**
 * Builds the service of the calendar: the places' configuration, the services and the operators are read from the database (never from the client), the availability is the pure algorithm of `calendar.availability.ts`, and a booking is written in a
 * transaction that locks the place and the operators for the days it touches and decides again on the committed state.
 *
 * @param deps The repositories and the collaborators.
 */
export function createCalendarService(deps: CalendarServiceDeps): CalendarService {
  const { repository, activityLog, versionKey } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const versionOf = (document: Document): string => entityVersion(document, CALENDAR_OWNED_FIELDS, versionKey);

  /** The place of a request, read from the copy of the group: unknown, in the trash or out of the perimeter is the same `404`. */
  const placeOf = async (repo: CalendarRepository, principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId): Promise<PlaceSetup> => {
    const place = await repo.place(principal, access, placeId);
    if (place === null || place['trash'] === true || !(place['companyId'] instanceof ObjectId) || !placeInScope(principal.scope, placeId, place['companyId'])) {
      throw new AppError('NOT_FOUND');
    }
    const appointment = (place['appointment'] ?? {}) as Document;
    const step = typeof appointment['step'] === 'number' && Number.isFinite(appointment['step']) ? appointment['step'] / 60_000 : null;
    return {
      id: placeId,
      companyId: place['companyId'],
      timeZone: isValidTimeZone(place['timezone']) ? place['timezone'] : DEFAULT_TIMEZONE,
      openingTime: place['openingTime'],
      step: step !== null && ALLOWED_STEPS.includes(step) ? step : null,
      type: appointment['type'] === 'multiple' ? 'multiple' : 'single',
      maxContemporary: countOf(appointment['maxContemporary']),
      maxDaily: countOf(appointment['maxDaily']),
      staffChoice: appointment['staffChoice'] === true,
      staffChoiceRequired: appointment['staffChoiceRequired'] === true,
    };
  };

  /** Whether the caller may see how to reach a customer (telephone, e-mail): only with `contacts:read`. The name is part of the booking and is always shown. */
  const contactData = (principal: AuthPrincipal): boolean => hasPermission(principal, 'contacts:read');

  const languageOf = async (principal: AuthPrincipal): Promise<string> => (await deps.users.findById(principal.userId))?.user.language ?? 'it';

  /** The customers and operator names a page of documents needs. */
  const contextOf = async (repo: CalendarRepository, principal: AuthPrincipal, access: GroupAccess, documents: readonly Document[]): Promise<EventContext> => {
    const customerIds = [...new Set(documents.map(customerIdOf).filter((id): id is string => id !== null))].slice(0, MAX_PAGE_CUSTOMERS).map((id) => ObjectId.createFromHexString(id));
    const staffIds = [...new Set(documents.flatMap(staffIdsOf))].slice(0, MAX_PAGE_CUSTOMERS).map((id) => ObjectId.createFromHexString(id));
    const [customers, staff] = await Promise.all([customerIds.length === 0 ? [] : repo.customers(principal, access, customerIds), staffIds.length === 0 ? [] : repo.staff(principal, access, staffIds)]);
    return {
      customers: new Map(customers.map((contact) => [(contact['_id'] as ObjectId).toHexString(), customerOf(contact, contactData(principal))])),
      staffNames: new Map(staff.map((user) => [(user['_id'] as ObjectId).toHexString(), nameOfUser(user)])),
    };
  };

  /** The view and the version of a document that can be placed on a calendar (one {@link found} returned, or one written here). */
  const resultOf = (document: Document, context: EventContext): EventResult => ({ entity: eventView(document, context)!, version: versionOf(document) });

  /**
   * Reads one stored event, in the perimeter. A document of the legacy that cannot be placed on a calendar (no readable dates or place) is not there as far as the API goes, for the reads and for the writes alike: it is never changed or deleted
   * through a route that could not show it (nor log what it did to it).
   */
  const found = async (repo: CalendarRepository, principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<{ document: Document; place: PlaceSetup }> => {
    const document = await repo.event(principal, access, id);
    const placeId = document === null ? null : idOf(document['placeId']);
    if (document === null || placeId === null || dateOf(document['start']) === null || dateOf(document['end']) === null) {
      throw new AppError('NOT_FOUND');
    }
    return { document, place: await placeOf(repo, principal, access, ObjectId.createFromHexString(placeId)) };
  };

  const record = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, id: ObjectId, action: DataAction, before: Document | undefined, after: Document | undefined) => {
    // The log keeps what a person would need to find the entry, never the personal data: no title, description or customer.
    const loggable = (document: Document | undefined) =>
      document === undefined
        ? undefined
        : { placeId: idOf(document['placeId']), start: dateOf(document['start'])!.toISOString(), end: dateOf(document['end'])!.toISOString(), kind: isAppointment(document) ? 'appointment' : 'event', services: Array.isArray(document['services']) ? (document['services'] as unknown[]).length : 0, stackable: document['stackable'] === true, paid: document['paid'] === true };
    return recordDataChange(activityLog, { actor: actorOf(principal), groupId: access.groupId, resource: { type: 'calendarEvent', id: id.toHexString() }, action, before: loggable(before), after: loggable(after), requestId: client.requestId, ...(client.ip === null ? {} : { ip: client.ip }) });
  };

  /** Moment `updateDate` takes: now, but always after the one that was read (the version and the compare-and-set depend on it changing). */
  const nextUpdateDate = (read: unknown): Date => {
    const clock = new Date(deps.now());
    return read instanceof Date && read.getTime() >= clock.getTime() ? new Date(read.getTime() + 1) : clock;
  };

  /** The last day of a place that can be written: {@link MAX_MONTHS_AHEAD} months after its today. */
  const lastDayOf = (place: PlaceSetup): WallDay => addMonths(wallOf(place.timeZone, deps.now()).day, MAX_MONTHS_AHEAD);

  /** Refuses a day a request chose beyond the last one. */
  const withinMonths = (place: PlaceSetup, day: WallDay): void => {
    if (daysBetween(lastDayOf(place), day) > 0) {
      throw invalid('date', 'incorrect');
    }
  };

  /** Refuses a start of an event a request chose after the end of the last day. */
  const startWithinMonths = (place: PlaceSetup, start: Date): void => {
    if (start.getTime() >= dayBounds(place.timeZone, lastDayOf(place)).end) {
      throw invalid('start', 'incorrect');
    }
  };

  /** Everything a computation of the availability needs of the database, and the answer of the algorithm. */
  const resolve = async (repo: CalendarRepository, principal: AuthPrincipal, access: GroupAccess, question: Question): Promise<Resolved> => {
    const place = await placeOf(repo, principal, access, question.placeId);
    if (question.chosenDay) {
      withinMonths(place, question.day);
    }
    const issues: ErrorDetail[] = [];
    question.services.forEach((service, index) => {
      if (service.kept === undefined && service.staffId !== null && !place.staffChoice) {
        issues.push({ field: `services.${String(index)}.staffId`, issue: 'notAllowed' });
      }
      if (service.kept === undefined && service.staffId === null && place.staffChoice && place.staffChoiceRequired) {
        issues.push({ field: `services.${String(index)}.staffId`, issue: 'required' });
      }
    });
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
    const customerDocuments = question.customerId === null ? [] : await repo.customers(principal, access, [question.customerId]);
    const contact = customerDocuments[0];
    if (question.customerId !== null && (contact === undefined || contact['trash'] === true)) {
      throw invalid('customerId', 'incorrect');
    }
    const custom = new Map<string, number>();
    for (const entry of Array.isArray(contact?.['services']) ? (contact['services'] as unknown[]) : []) {
      const own = typeof entry === 'object' && entry !== null ? (entry as Document) : {};
      const id = idOf(own['id']);
      const minutes = durationOf(own['time']);
      if (id !== null && minutes !== null) {
        custom.set(id, minutes);
      }
    }
    const lookups = question.services.filter((service) => service.kept === undefined).map((service) => service.productId);
    const products = new Map((lookups.length === 0 ? [] : await repo.services(principal, access, lookups)).map((product) => [(product['_id'] as ObjectId).toHexString(), product]));
    const staffIds = [...new Map(question.services.flatMap((service) => (service.staffId === null ? [] : [[service.staffId.toHexString(), service.staffId] as const]))).values()];
    const users = new Map((staffIds.length === 0 ? [] : await repo.staff(principal, access, staffIds)).map((user) => [(user['_id'] as ObjectId).toHexString(), user]));
    const shifts = new Map<string, ShiftTime>([...users].map(([id, user]) => [id, readShiftTime(user['shiftTime'], [])]));

    const services: ResolvedService[] = question.services.map((service, index) => {
      const hex = service.productId.toHexString();
      const user = service.staffId === null ? undefined : users.get(service.staffId.toHexString());
      if (service.staffId !== null && service.kept === undefined && (user === undefined || !isOperator(user, place, hex))) {
        throw invalid(`services.${String(index)}.staffId`, 'incorrect');
      }
      const staff = service.staffId === null ? null : { id: service.staffId, name: user === undefined ? '' : nameOfUser(user) };
      if (service.kept !== undefined) {
        return { productId: service.productId, name: service.kept.name, max: service.kept.max, minutes: service.kept.minutes, backgroundColor: service.kept.backgroundColor, textColor: service.kept.textColor, staff };
      }
      const product = products.get(hex);
      const places = product === undefined ? null : productPlacesOf(product['placesAvailability']).entries;
      const minutes = product === undefined ? null : (custom.get(hex) ?? durationOf(product['time']));
      if (product === undefined || minutes === null || (places !== null && places.length > 0 && !places.some((entry) => entry.placeId === place.id.toHexString()))) {
        throw invalid(`services.${String(index)}.productId`, 'incorrect');
      }
      return { productId: service.productId, name: productName(product, question.language), max: countOf(product['max']), minutes, backgroundColor: productColor(product, 'background'), textColor: productColor(product, 'text'), staff };
    });

    const { timeZone } = place;
    const bounds = dayBounds(timeZone, question.day);
    const from = new Date(bounds.start);
    const to = new Date(bounds.end);
    const [placeBookings, staffBookings] = await Promise.all([repo.bookings(principal, access, place.id, from, to), staffIds.length === 0 ? [] : repo.staffBookings(principal, access, place.id, staffIds, from, to)]);
    const minutesOf = (value: unknown): number => relativeMinutes(timeZone, question.day, (value as Date).getTime());
    const booked: BookedAppointment[] = [
      // Only a booking of this place can be left out: the id comes from the client, and the busy hours of an operator in another place (maybe out of the caller's perimeter) are never lifted by naming a booking there.
      ...placeBookings.filter((document) => question.excludeId === null || !(document['_id'] as ObjectId).equals(question.excludeId)).map((document) => ({ document, samePlace: true })),
      ...staffBookings.map((document) => ({ document, samePlace: false })),
    ]
      .flatMap(({ document, samePlace }) => {
        // The query matches only documents whose dates are dates; `services` is an array in every document but a broken one of the legacy (an object with a key `0` or `staffSelected` matches too), which is read as one entry.
        const start = dateOf(document['start'])!;
        const end = dateOf(document['end'])!;
        const own = ([document['services']].flat() as unknown[]).flatMap((raw) => {
          const service = raw as Document | null;
          const productId = idOf(service?.['_id']);
          return productId === null ? [] : [{ productId, staffId: idOf(service!['staffSelected']), start: minutesOf(dateOf(service!['start']) ?? start), end: minutesOf(dateOf(service!['end']) ?? end) }];
        });
        return [{ samePlace, stackable: document['stackable'] === true, start: minutesOf(start), end: minutesOf(end), services: own }];
      });

    const opening = openingOf(place.openingTime, question.day);
    const nowWall = wallOf(timeZone, deps.now());
    const ahead = daysBetween(nowWall.day, question.day);
    const availability = computeAvailability({
      stepMinutes: place.step,
      type: place.type,
      maxContemporary: place.maxContemporary,
      maxDaily: place.maxDaily,
      opening,
      services: services.map((service) => {
        const shift = service.staff === null ? undefined : shifts.get(service.staff.id.toHexString());
        const own = shift === undefined ? null : shiftWindows(shift, timeZone, question.day);
        return { productId: service.productId.toHexString(), staffId: service.staff === null ? null : service.staff.id.toHexString(), durationMinutes: service.minutes, max: service.max, windows: own === null ? opening : intersectIntervals(opening, own) };
      }),
      booked,
      extraStarts: question.extraStart === undefined ? [] : [question.extraStart],
      stackable: question.stackable,
      skipped: skippedMinutes(timeZone, question.day),
      notBefore: ahead < 0 ? 1440 : ahead === 0 ? nowWall.minutes : null,
    });
    return { place, services, customer: contact === undefined ? null : customerOf(contact, contactData(principal)), availability };
  };

  /** The days (and their operators) a booking that starts on `day` can touch: the day and the next one. */
  const lockKeys = (placeId: ObjectId, day: WallDay, staff: readonly ObjectId[]): string[] => {
    const days = [dayKey(day), dayKey(addDays(day, 1))];
    return days.flatMap((text) => [`${placeId.toHexString()}:${text}`, ...staff.map((id) => `staff:${id.toHexString()}:${text}`)]).sort();
  };

  const staffOf = (services: ReadonlyArray<{ readonly staffId: ObjectId | null }>): ObjectId[] => [...new Map(services.flatMap((service) => (service.staffId === null ? [] : [[service.staffId.toHexString(), service.staffId] as const]))).values()];

  /** The services of a booking placed one after the other from `startMinutes` of `day`, each rounded up to the step. */
  const placed = (resolved: Resolved, day: WallDay, startMinutes: number): NewService[] => {
    let offset = startMinutes;
    return resolved.services.map((service) => {
      const minutes = roundUp(service.minutes, resolved.place.step!);
      const start = new Date(wallToUtc(resolved.place.timeZone, day, offset).utc);
      offset += minutes;
      const end = new Date(wallToUtc(resolved.place.timeZone, day, offset).utc);
      return { productId: service.productId, name: service.name, max: service.max, start, end, staff: service.staff, backgroundColor: '', textColor: '' };
    });
  };

  /** The day and the time of the body, as a day of the place and wall minutes. */
  const dayOf = (date: string): WallDay => {
    const day = parseDay(date);
    if (day === null) {
      throw invalid('date', 'format');
    }
    return day;
  };

  const availableAt = (resolved: Resolved, minutes: number): void => {
    if (!resolved.availability.slots.includes(minutes)) {
      throw new AppError('CONFLICT', { details: [{ field: 'time', issue: 'taken' }] });
    }
  };

  return {
    list: async (principal, access, query) => {
      const place = await placeOf(repository, principal, access, query.placeId);
      const documents = await repository.events(principal, access, place.id, query.from, query.to, MAX_EVENTS);
      const page = documents.slice(0, MAX_EVENTS);
      const context = await contextOf(repository, principal, access, page);
      return { events: page.map((document) => eventView(document, context)!), truncated: documents.length > MAX_EVENTS };
    },

    get: async (principal, access, id) => {
      const { document } = await found(repository, principal, access, id);
      return resultOf(document, await contextOf(repository, principal, access, [document]));
    },

    options: async (principal, access, query) => {
      const place = await placeOf(repository, principal, access, query.placeId);
      const language = await languageOf(principal);
      const [products, users] = await Promise.all([repository.services(principal, access, null), repository.staffOfPlace(principal, access, place.id, place.companyId)]);
      const placeHex = place.id.toHexString();
      const services = products.flatMap((product): ServiceOption[] => {
        const minutes = durationOf(product['time']);
        const places = productPlacesOf(product['placesAvailability']).entries;
        if (minutes === null || (places.length > 0 && !places.some((entry) => entry.placeId === placeHex))) {
          return [];
        }
        const hex = (product['_id'] as ObjectId).toHexString();
        return [{ productId: hex, name: productName(product, language), durationMinutes: minutes, max: countOf(product['max']), backgroundColor: productColor(product, 'background'), textColor: productColor(product, 'text'), staff: users.filter((user) => isOperator(user, place, hex)).map((user) => ({ id: (user['_id'] as ObjectId).toHexString(), name: nameOfUser(user) })) }];
      });
      return { placeId: placeHex, timeZone: place.timeZone, appointment: { stepMinutes: place.step, type: place.type, maxContemporary: place.maxContemporary, maxDaily: place.maxDaily, staffChoice: place.staffChoice, staffChoiceRequired: place.staffChoiceRequired }, services };
    },

    availability: async (principal, access, body) => {
      const resolved = await resolve(repository, principal, access, {
        placeId: body.placeId,
        day: dayOf(body.date),
        services: body.services.map((service) => ({ productId: service.productId, staffId: service.staffId ?? null })),
        customerId: body.customerId ?? null,
        stackable: body.stackable === true,
        excludeId: body.excludeEventId ?? null,
        language: await languageOf(principal),
        chosenDay: true,
      });
      const { availability } = resolved;
      return { slots: availability.slots.map(formatMinutes), stepMinutes: availability.stepMinutes, totalMinutes: availability.totalMinutes, ...(availability.reason === undefined ? {} : { reason: availability.reason }) };
    },

    createAppointment: async (principal, access, body, client) => {
      await deps.indexes.ensure(principal, access);
      const day = dayOf(body.date);
      const minutes = parseMinutes(body.time)!;
      const language = await languageOf(principal);
      const services = body.services.map((service) => ({ productId: service.productId, staffId: service.staffId ?? null }));
      const question: Question = { placeId: body.placeId, day, services, customerId: body.customerId ?? null, stackable: body.stackable === true, excludeId: null, language, chosenDay: true };
      // Fails early, and before any lock document is written, for whatever cannot be booked: a place that is not reachable, a service, an operator or a customer that is not valid, a time that is not free. The locks are then only ever made for real places, real
      // operators and days that have that slot (their ids and the date come from the client); the transaction decides again on the committed state.
      availableAt(await resolve(repository, principal, access, question), minutes);
      const keys = lockKeys(body.placeId, day, staffOf(services));
      await repository.ensureLocks(principal, access, keys, new Date(deps.now()));
      const id = newId();
      const { document, context } = await inGroupTransaction(principal, access, deps.databases, async (session) => {
        const bound = deps.bind(sessionDatabases(deps.databases, session, access.groupId));
        await bound.touchLocks(principal, access, keys, new Date(deps.now()));
        const resolved = await resolve(bound, principal, access, question);
        availableAt(resolved, minutes);
        const stackable = body.stackable === true;
        const background = body.colors?.background ?? (stackable ? STACKABLE_BACKGROUND : DEFAULT_BACKGROUND);
        const text = body.colors?.text ?? DEFAULT_TEXT;
        const parts = placed(resolved, day, minutes).map((part, index) => ({ ...part, backgroundColor: resolved.services[index]!.backgroundColor ?? background, textColor: resolved.services[index]!.textColor ?? text }));
        const customer = resolved.customer;
        const title = body.title ?? `Appuntamento${customer === null ? '' : ` ${`${customer.surname} ${customer.name}`.trim()}`}`.trim();
        const stored = storedEvent({
          id,
          companyId: resolved.place.companyId,
          placeId: resolved.place.id,
          customerId: body.customerId ?? null,
          title,
          description: body.description ?? '',
          start: parts[0]!.start,
          end: parts[parts.length - 1]!.end,
          backgroundColor: background,
          textColor: text,
          stackable,
          paid: body.paid === true,
          services: parts,
          now: new Date(deps.now()),
        });
        await bound.insert(principal, access, stored);
        return { document: stored, context: { customers: new Map(customer === null ? [] : [[customer.id, customer]]), staffNames: new Map(resolved.services.flatMap((service) => (service.staff === null ? [] : [[service.staff.id.toHexString(), service.staff.name] as const]))) } };
      });
      await record(principal, access, client, id, 'calendarEvent.created', undefined, document);
      return resultOf(document, context);
    },

    updateAppointment: async (principal, access, id, expected, body, client) => {
      await deps.indexes.ensure(principal, access);
      const { document: current, place } = await found(repository, principal, access, id);
      if (!isAppointment(current)) {
        throw new AppError('NOT_FOUND');
      }
      if (versionOf(current) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      const readDate: unknown = current['updateDate'];
      const set = changesOf(current, { title: body.title, description: body.description, paid: body.paid, backgroundColor: body.colors?.background, textColor: body.colors?.text });
      const storedStart = dateOf(current['start'])!;
      const wall = wallOf(place.timeZone, storedStart.getTime());
      const day = body.date === undefined ? wall.day : dayOf(body.date);
      const minutes = body.time === undefined ? wall.minutes : parseMinutes(body.time)!;
      // A booking that is already beyond the months that can be booked keeps its day while its other fields (and its time) change; it cannot be moved to another day out there.
      const chosenDay = daysBetween(wall.day, day) !== 0;
      const customerId = body.customerId === undefined ? (customerIdOf(current) === null ? null : ObjectId.createFromHexString(customerIdOf(current)!)) : body.customerId;
      const stackable = body.stackable ?? current['stackable'] === true;
      const storedServices = (Array.isArray(current['services']) ? (current['services'] as unknown[]) : []).flatMap((raw) => {
        const service = (raw ?? {}) as Document;
        const productId = idOf(service['_id']);
        const staffId = idOf(service['staffSelected']);
        const start = dateOf(service['start']);
        const end = dateOf(service['end']);
        return productId === null || start === null || end === null
          ? []
          : [{ productId: ObjectId.createFromHexString(productId), staffId: staffId === null ? null : ObjectId.createFromHexString(staffId), kept: { name: typeof service['name'] === 'string' ? service['name'] : '', max: countOf(service['max']), minutes: Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 60_000)), backgroundColor: colorOr(service['backgroundColor'], colorOr(current['backgroundColor'], DEFAULT_BACKGROUND)), textColor: colorOr(service['textColor'], colorOr(current['textColor'], DEFAULT_TEXT)) } }];
      });
      const requested: ServiceRequest[] = body.services === undefined ? storedServices : body.services.map((service) => ({ productId: service.productId, staffId: service.staffId ?? null }));
      const signature = (list: ReadonlyArray<{ productId: ObjectId; staffId: ObjectId | null }>): string => list.map((service) => `${service.productId.toHexString()}/${service.staffId?.toHexString() ?? ''}`).join(',');
      const sameCustomer = (customerIdOf(current) ?? null) === (customerId === null ? null : customerId.toHexString());
      const moved = wallToUtc(place.timeZone, day, minutes).utc !== storedStart.getTime();
      const scheduleChanged = moved || signature(requested) !== signature(storedServices) || stackable !== (current['stackable'] === true);
      if (!sameCustomer) {
        set['customerId'] = customerId;
      }
      let context: EventContext;
      let next: Document;
      const updateDate = nextUpdateDate(readDate);
      if (!scheduleChanged) {
        if (!sameCustomer && customerId !== null) {
          const [contact] = await repository.customers(principal, access, [customerId]);
          if (contact === undefined || contact['trash'] === true) {
            throw invalid('customerId', 'incorrect');
          }
        }
        if (Object.keys(set).length === 0) {
          return resultOf(current, await contextOf(repository, principal, access, [current]));
        }
        if (!(await repository.update(principal, access, id, { ...set, updateDate }, readDate))) {
          throw new AppError('CONFLICT');
        }
        next = { ...current, ...set, updateDate };
        context = await contextOf(repository, principal, access, [next]);
      } else {
        // A booking of the legacy that has no services cannot be placed on the calendar again until it is given some.
        if (requested.length === 0) {
          throw invalid('services', 'required');
        }
        const keys = lockKeys(place.id, day, staffOf(requested));
        // The days the booking leaves are locked too: another booking may be going into them.
        const before = lockKeys(place.id, wall.day, staffOf(storedServices));
        const all = [...new Set([...keys, ...before])].sort();
        const language = await languageOf(principal);
        const question: Question = { placeId: place.id, day, services: requested, customerId, stackable, excludeId: id, language, chosenDay, ...(moved ? {} : { extraStart: minutes }) };
        // As for a new booking: nothing is locked (no lock document is written) for a request that cannot be saved.
        availableAt(await resolve(repository, principal, access, question), minutes);
        await repository.ensureLocks(principal, access, all, new Date(deps.now()));
        const done = await inGroupTransaction(principal, access, deps.databases, async (session) => {
          const bound = deps.bind(sessionDatabases(deps.databases, session, access.groupId));
          await bound.touchLocks(principal, access, all, new Date(deps.now()));
          const resolved = await resolve(bound, principal, access, question);
          availableAt(resolved, minutes);
          const background = (set['backgroundColor'] as string | undefined) ?? colorOr(current['backgroundColor'], DEFAULT_BACKGROUND);
          const text = (set['textColor'] as string | undefined) ?? colorOr(current['textColor'], DEFAULT_TEXT);
          const parts = placed(resolved, day, minutes).map((part, index) => ({ ...part, backgroundColor: resolved.services[index]!.backgroundColor ?? background, textColor: resolved.services[index]!.textColor ?? text }));
          const change: Document = { ...set, start: parts[0]!.start, end: parts[parts.length - 1]!.end, services: parts.map(storedService), stackable, updateDate };
          if (!(await bound.update(principal, access, id, change, readDate))) {
            throw new AppError('CONFLICT');
          }
          return { change, resolved };
        });
        next = { ...current, ...done.change };
        const customer = done.resolved.customer;
        context = { customers: new Map(customer === null ? [] : [[customer.id, customer]]), staffNames: new Map(done.resolved.services.flatMap((service) => (service.staff === null ? [] : [[service.staff.id.toHexString(), service.staff.name] as const]))) };
      }
      await record(principal, access, client, id, 'calendarEvent.updated', current, next);
      return resultOf(next, context);
    },

    createEvent: async (principal, access, body, client) => {
      await deps.indexes.ensure(principal, access);
      const place = await placeOf(repository, principal, access, body.placeId);
      startWithinMonths(place, body.start);
      const id = newId();
      const document = storedEvent({
        id,
        companyId: place.companyId,
        placeId: place.id,
        customerId: null,
        title: body.title,
        description: body.description ?? '',
        start: body.start,
        end: body.end,
        backgroundColor: body.colors?.background ?? DEFAULT_BACKGROUND,
        textColor: body.colors?.text ?? DEFAULT_TEXT,
        stackable: false,
        paid: false,
        services: [],
        now: new Date(deps.now()),
      });
      await repository.insert(principal, access, document);
      await record(principal, access, client, id, 'calendarEvent.created', undefined, document);
      return resultOf(document, { customers: new Map(), staffNames: new Map() });
    },

    updateEvent: async (principal, access, id, expected, body, client) => {
      const { document: current, place } = await found(repository, principal, access, id);
      if (isAppointment(current)) {
        throw new AppError('NOT_FOUND');
      }
      if (versionOf(current) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      // An event that already starts beyond the months that can be written keeps its start while its other fields change.
      if (body.start !== undefined && body.start.getTime() !== dateOf(current['start'])!.getTime()) {
        startWithinMonths(place, body.start);
      }
      const start = body.start ?? dateOf(current['start'])!;
      const end = body.end ?? dateOf(current['end'])!;
      // The limits of the creation, on the event as it would be: a change of one of the two dates alone cannot make it longer than a new one may be. An event of the legacy that is already longer keeps its dates while its other fields change.
      const redated = body.start !== undefined || body.end !== undefined;
      if (end.getTime() <= start.getTime() || (redated && end.getTime() - start.getTime() > MAX_EVENT_DAYS * 86_400_000)) {
        throw invalid('end', 'incorrect');
      }
      const set = changesOf(current, { title: body.title, description: body.description, start: body.start, end: body.end, backgroundColor: body.colors?.background, textColor: body.colors?.text });
      const context: EventContext = { customers: new Map(), staffNames: new Map() };
      if (Object.keys(set).length === 0) {
        return resultOf(current, context);
      }
      const readDate: unknown = current['updateDate'];
      const updateDate = nextUpdateDate(readDate);
      if (!(await repository.update(principal, access, id, { ...set, updateDate }, readDate))) {
        throw new AppError('CONFLICT');
      }
      const next = { ...current, ...set, updateDate };
      await record(principal, access, client, id, 'calendarEvent.updated', current, next);
      return resultOf(next, context);
    },

    remove: async (principal, access, id, expected, client) => {
      const { document } = await found(repository, principal, access, id);
      if (versionOf(document) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      // As for a change: a document that another request changed (or deleted) after it was read here is not deleted.
      if (!(await repository.remove(principal, access, id, document['updateDate']))) {
        throw new AppError('CONFLICT');
      }
      await record(principal, access, client, id, 'calendarEvent.deleted', document, undefined);
    },
  };
}
