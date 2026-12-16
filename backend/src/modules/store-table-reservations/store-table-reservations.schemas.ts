import { array, boolean, enumOf, integer, integerString, isoDate, nullable, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { TABLE_RESERVATION_STATUSES, periodOrdered } from '../table-reservations/table-reservations.schemas.ts';

/** Largest body the write of a reservation may have (`413` above it): a reservation is a few hundred bytes of text, and 64 KB leaves room for fifty tables and fifty preferences. */
export const TABLE_RESERVATION_BODY_LIMIT = '64kb';

/** Most reservations a page of the reading of a point of sale holds. */
export const STORE_TABLE_RESERVATIONS_MAX_LIMIT = 100;

/** The shape of the `timestampId` the point of sale generates: letters, digits and `_.:-`, up to 64 characters, and never only dots (`.` and `..` are path segments, not identities). */
export const TIMESTAMP_ID_PATTERN = /^(?!\.+$)[A-Za-z0-9_.:-]{1,64}$/;

/** The id of a table as the rooms of a place have it: lower case letters and digits. */
const TABLE_ID_PATTERN = /^[a-z0-9]{1,40}$/;

/** The `timestampId` of the path. */
export const timestampIdSchema = string({ min: 1, max: 64, pattern: TIMESTAMP_ID_PATTERN, normalize: false });

/** The path parameters of the routes of a reservation. */
export const timestampIdParams = object({ timestampId: timestampIdSchema });

/** Query of the reading: the page size, where the previous page ended and an optional period on the date of the reservation (both ends included). The order is fixed (by `_id`). */
export const storeTableReservationsQuery = refine(
  object({ limit: optional(integerString({ min: 1, max: STORE_TABLE_RESERVATIONS_MAX_LIMIT })), cursor: optional(objectId()), from: optional(isoDate()), to: optional(isoDate()) }),
  periodOrdered,
  'incorrect',
);

/** The validated query of the reading. */
export type StoreTableReservationsQuery = Infer<typeof storeTableReservationsQuery>;

/** A text of the contact: at most 200 characters (an empty one is the same as none). */
const contactText = optional(string({ max: 200 }));

/**
 * The body of the write of a reservation: a closed list of fields, so `_id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `received`, `timestampId`, the two dates, `provider`, `reference` and anything else is `unknown` (`422`). The point of sale, the group and the
 * identity come from the key and the path; the booking providers are out of scope. Every optional field that is absent is removed from the stored reservation (a write replaces what this backend owns). The two fields that are not data of the reservation are `cloudId`
 * (the `id` the cloud gave a reservation of the public API: the first write of the store links its `timestampId` to that reservation instead of creating another one) and `version` (the version of the reservation of the public API the store read: mandatory to write one, `409` when
 * the integrator changed it since).
 */
export const putTableReservationBody = object({
  dateFrom: isoDate(),
  seats: integer({ min: 0, max: 9999 }),
  status: enumOf(TABLE_RESERVATION_STATUSES),
  duration: optional(integer({ min: 0, max: 86_400_000 })),
  tableIds: optional(array(string({ min: 1, max: 40, pattern: TABLE_ID_PATTERN, normalize: false }), { max: 50, unique: true })),
  contact: optional(object({ name: contactText, surname: contactText, aggregatedName: contactText, telephone: contactText, email: contactText })),
  customerId: optional(nullable(objectId())),
  notes: optional(string({ max: 2000 })),
  preferences: optional(array(object({ name: string({ min: 1, max: 200 }), active: boolean() }), { max: 50 })),
  cloudId: optional(objectId()),
  version: optional(integer({ min: 1, max: 2_147_483_647 })),
});

/** The validated body of the write of a reservation. */
export type PutTableReservationBody = Infer<typeof putTableReservationBody>;
