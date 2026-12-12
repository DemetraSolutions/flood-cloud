import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { clearList, clearText } from '../contacts/contacts.document.ts';
import { idOf } from '../products/products.mapper.ts';

/**
 * The stored shape of the `calendar` collection and what the API shows of it. The collection is shared with the legacy `ms-calendar-service`, whose backoffice and point of sale read the same documents, so a document written here has the legacy shape
 * (`services` always an array, `description` always a text, the services with their own colors and the operator also in `staffAggregation`, which the legacy appointment view reads without checking) and a document written there is read here tolerantly.
 */

/** The `__custom__` of a booking. A generic event has `null`. */
export const CUSTOM_APPOINTMENT = 'custom-appointment';

/** Background of a booking, and of a stackable one (the legacy colors). */
export const DEFAULT_BACKGROUND = '#0D47A1';
/** Background of a stackable booking. */
export const STACKABLE_BACKGROUND = '#FF6F00';
/** Text color of a booking. */
export const DEFAULT_TEXT = '#FFFFFF';

const COLOR = /^#[0-9a-fA-F]{6}$/;

/** The compact data of a customer of a booking. */
export interface CustomerView {
  readonly id: string;
  readonly name: string;
  readonly surname: string;
  /** The first telephone, `null` when there is none or the reader does not hold `contacts:read`. */
  readonly telephone: string | null;
  /** The first e-mail, `null` when there is none or the reader does not hold `contacts:read`. */
  readonly email: string | null;
}

/** A service of a booking as the API shows it. */
export interface ServiceView {
  readonly productId: string;
  readonly name: string;
  readonly start: string;
  readonly end: string;
  readonly durationMinutes: number;
  readonly staff: { readonly id: string; readonly name: string | null } | null;
  readonly backgroundColor: string;
  readonly textColor: string;
}

/** An event or a booking of the calendar as the API shows it. */
export interface EventView {
  readonly id: string;
  /** `appointment` for a booking (with services), `event` for a generic event. */
  readonly kind: 'appointment' | 'event';
  readonly placeId: string;
  readonly title: string;
  readonly description: string;
  readonly start: string;
  readonly end: string;
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly stackable: boolean;
  readonly paid: boolean;
  readonly customer: CustomerView | null;
  readonly services: readonly ServiceView[];
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** What a view needs besides the document: the customers and the names of the operators the stored documents may lack. */
export interface EventContext {
  readonly customers: ReadonlyMap<string, CustomerView>;
  readonly staffNames: ReadonlyMap<string, string>;
}

/**
 * A text copied into a stored document from somewhere else (the name of a product or of an operator, the name of a customer in the automatic title), without `<` and `>`: the legacy backoffice writes the texts of an event into the page as HTML, and
 * those sources are not checked for markup. The two characters are dropped rather than the booking refused: who books cannot fix the name of a product.
 *
 * @param text The text to copy.
 * @returns The text without the two characters.
 */
export function withoutMarkup(text: string): string {
  return text.replace(/[<>]/g, '');
}

/** A date a stored field holds (a `Date`, or the text of one), `null` for anything else. */
export function dateOf(value: unknown): Date | null {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return date !== null && !Number.isNaN(date.getTime()) ? date : null;
}

/** A hexadecimal color, or `fallback`. */
export function colorOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && COLOR.test(value) ? value : fallback;
}

/** The text of a stored field, empty for anything else. */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Whether a stored document is a booking (it says so, or it has services). */
export function isAppointment(document: Document): boolean {
  return document['__custom__'] === CUSTOM_APPOINTMENT || (Array.isArray(document['services']) && (document['services'] as unknown[]).length > 0);
}

/** The id of the customer a stored booking names (`ObjectId` or text), `null` for none. */
export function customerIdOf(document: Document): string | null {
  return idOf(document['customerId']);
}

/** The ids of the operators the services of a stored document name. */
export function staffIdsOf(document: Document): string[] {
  const services = Array.isArray(document['services']) ? (document['services'] as unknown[]) : [];
  return [...new Set(services.flatMap((service) => (typeof service === 'object' && service !== null ? [idOf((service as Document)['staffSelected'])] : [])).filter((id): id is string => id !== null))];
}

/**
 * The compact customer of a stored contact: name and surname (a company's name when the person has none) and, for a reader who may see the contacts, the first telephone and the first e-mail.
 *
 * @param contact The stored contact, with `name`, `surname`, `companyName`, `telephone` and `email`.
 * @param contactData Whether the reader holds `contacts:read`: without it `telephone` and `email` are `null`, whatever the contact has.
 */
export function customerOf(contact: Document, contactData: boolean): CustomerView {
  const name = clearText(contact['name']);
  const surname = clearText(contact['surname']);
  return {
    id: (contact['_id'] as ObjectId).toHexString(),
    name: name === '' && surname === '' ? clearText(contact['companyName']) : name,
    surname,
    telephone: contactData ? (clearList(contact['telephone'])[0] ?? null) : null,
    email: contactData ? (clearList(contact['email'])[0] ?? null) : null,
  };
}

/** The services of a stored document as the API shows them (a service that is not an object, or without dates, is left out). */
function servicesOf(document: Document, context: EventContext): ServiceView[] {
  const stored = Array.isArray(document['services']) ? (document['services'] as unknown[]) : [];
  return stored.flatMap((raw) => {
    const service = typeof raw === 'object' && raw !== null ? (raw as Document) : null;
    const productId = service === null ? null : idOf(service['_id']);
    const start = service === null ? null : dateOf(service['start']);
    const end = service === null ? null : dateOf(service['end']);
    if (service === null || productId === null || start === null || end === null) {
      return [];
    }
    const staffId = idOf(service['staffSelected']);
    const aggregated = (Array.isArray(service['staffAggregation']) ? (service['staffAggregation'] as unknown[]) : []).find((entry) => typeof entry === 'object' && entry !== null && idOf((entry as Document)['_id']) === staffId) as Document | undefined;
    const staffName = staffId === null ? null : (context.staffNames.get(staffId) ?? (typeof aggregated?.['name'] === 'string' ? aggregated['name'] : null));
    return [
      {
        productId,
        name: textOf(service['name']),
        start: start.toISOString(),
        end: end.toISOString(),
        durationMinutes: Math.round((end.getTime() - start.getTime()) / 60_000),
        staff: staffId === null ? null : { id: staffId, name: staffName },
        backgroundColor: colorOr(service['backgroundColor'], colorOr(document['backgroundColor'], DEFAULT_BACKGROUND)),
        textColor: colorOr(service['textColor'], colorOr(document['textColor'], DEFAULT_TEXT)),
      },
    ];
  });
}

/**
 * A stored event or booking as the API shows it, read tolerantly (a field of the wrong type is empty, the colors fall back to the legacy ones).
 *
 * @param document The stored document.
 * @param context The customers and operator names looked up for the page.
 * @returns The view, or `null` when the document has no readable `start` and `end` (it cannot be placed on a calendar).
 */
export function eventView(document: Document, context: EventContext): EventView | null {
  const start = dateOf(document['start']);
  const end = dateOf(document['end']);
  const placeId = idOf(document['placeId']);
  if (start === null || end === null || placeId === null) {
    return null;
  }
  const customerId = customerIdOf(document);
  const stackable = document['stackable'] === true;
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    kind: isAppointment(document) ? 'appointment' : 'event',
    placeId,
    title: textOf(document['title']),
    description: textOf(document['description']),
    start: start.toISOString(),
    end: end.toISOString(),
    backgroundColor: colorOr(document['backgroundColor'], stackable ? STACKABLE_BACKGROUND : DEFAULT_BACKGROUND),
    textColor: colorOr(document['textColor'], DEFAULT_TEXT),
    stackable,
    paid: document['paid'] === true,
    customer: customerId === null ? null : (context.customers.get(customerId) ?? null),
    services: servicesOf(document, context),
    createdAt: dateOf(document['insertDate'])?.toISOString() ?? null,
    updatedAt: dateOf(document['updateDate'])?.toISOString() ?? null,
  };
}

/** A service of a booking being written. */
export interface NewService {
  readonly productId: ObjectId;
  readonly name: string;
  /** The most uses of the service at the same time, `null` for unlimited. */
  readonly max: number | null;
  readonly start: Date;
  readonly end: Date;
  readonly staff: { readonly id: ObjectId; readonly name: string } | null;
  readonly backgroundColor: string;
  readonly textColor: string;
}

/**
 * A service in the shape the legacy writes (and its views read): `_id` the product, `max`, `time` in milliseconds, the dates, the operator in `staffSelected` and, since the legacy appointment view looks the operator up there without checking,
 * `staffAggregation` with the operator alone (never his shifts). The two names are copies and are written {@link withoutMarkup}.
 *
 * @param service The service.
 */
export function storedService(service: NewService): Document {
  return {
    _id: service.productId,
    name: withoutMarkup(service.name),
    max: service.max,
    time: service.end.getTime() - service.start.getTime(),
    start: service.start,
    end: service.end,
    staffSelected: service.staff === null ? null : service.staff.id,
    staffAggregation: service.staff === null ? [] : [{ _id: service.staff.id.toHexString(), name: withoutMarkup(service.staff.name) }],
    quantity: null,
    backgroundColor: service.backgroundColor,
    textColor: service.textColor,
  };
}

/** The fields of a stored event or booking that a caller chooses. */
export interface NewEvent {
  readonly id: ObjectId;
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly customerId: ObjectId | null;
  readonly title: string;
  readonly description: string;
  readonly start: Date;
  readonly end: Date;
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly stackable: boolean;
  readonly paid: boolean;
  /** The services of a booking, empty for a generic event. */
  readonly services: readonly NewService[];
  readonly now: Date;
}

/**
 * A whole document in the legacy shape. A booking has `__custom__: 'custom-appointment'` and its services; a generic event has `__custom__: null` and `services: []` (the legacy views map over it unconditionally). `channel` is `null`: it is the
 * legacy's mark of a booking made on the web or in the app, and this is the backoffice. The title is written {@link withoutMarkup} (the automatic one holds the name of the customer; one of a request has been validated already).
 *
 * @param event What to write.
 */
export function storedEvent(event: NewEvent): Document {
  return {
    _id: event.id,
    companyId: event.companyId,
    placeId: event.placeId,
    customerId: event.customerId,
    title: withoutMarkup(event.title).trim(),
    description: event.description,
    start: event.start,
    end: event.end,
    backgroundColor: event.backgroundColor,
    textColor: event.textColor,
    stackable: event.stackable,
    paid: event.paid,
    channel: null,
    __custom__: event.services.length > 0 ? CUSTOM_APPOINTMENT : null,
    services: event.services.map(storedService),
    insertDate: event.now,
    updateDate: event.now,
  };
}
