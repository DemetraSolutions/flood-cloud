import { ObjectId } from 'mongodb';
import { listQueryShape } from '../../shared/http/list.ts';
import { array, boolean, email, enumOf, isoDate, nullable, object, objectId, optional, personName, phone, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { FLITE_LIST } from './flite.list.ts';
import { FLITE_SECTORS } from './flite.types.ts';

/** Body limit of the writes of the fLite accounts: a few hundred bytes of text. */
export const FLITE_BODY_LIMIT = '16kb';

/** Shortest and longest password: the legacy policy (8 characters, one upper case letter, one lower case letter, one digit and one special character) with an upper bound, because the hash is computed on every request. */
export const FLITE_PASSWORD_MIN = 8;
export const FLITE_PASSWORD_MAX = 128;

/** The earliest and the latest day a subscription may end: a date that is not a mistake (never 1970, never the year 3000). */
const EARLIEST_EXPIRATION = Date.UTC(2000, 0, 1);
const LATEST_EXPIRATION = Date.UTC(2100, 11, 31, 23, 59, 59, 999);

/** The password policy of the fLite app: the password is saved as typed (it is not trimmed or normalized, the legacy hashes it as received). */
export const fliteSecret = (): Schema<string, false> =>
  refine(
    string({ min: FLITE_PASSWORD_MIN, max: FLITE_PASSWORD_MAX, normalize: false }),
    (value) => (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value) && value.isWellFormed() ? [] : ['']),
    'pattern',
  );

/** The end of a subscription: an ISO date or date-time between 2000 and 2100, never `null`. */
const expiration = (): Schema<Date, false> =>
  refine(
    refine(isoDate(), (value) => (value.getTime() < EARLIEST_EXPIRATION ? [''] : []), 'minimum'),
    (value) => (value.getTime() > LATEST_EXPIRATION ? [''] : []),
    'maximum',
  );

/** The 11 digits of an Italian VAT number. */
const vatNumber = (): Schema<string, false> => string({ min: 11, max: 11, trim: true, pattern: /^\d{11}$/ });

/** A fiscal code: at most 16 letters and digits. */
const fiscalCode = (): Schema<string, false> => string({ min: 1, max: 16, trim: true, pattern: /^[A-Za-z0-9]{1,16}$/ });

/** The province code: two upper case letters; that it is a province of the country is checked by the service. */
const province = (): Schema<string, false> => string({ min: 2, max: 2, pattern: /^[A-Z]{2}$/, normalize: false });

/** The postcode: letters, digits, spaces and dashes. */
const zipCode = (): Schema<string, false> => string({ min: 3, max: 10, trim: true, pattern: /^[A-Za-z0-9 -]+$/ });

/** The sectors of a store: one or more of the closed list, no repeats. */
const sectors = (): Schema<Array<(typeof FLITE_SECTORS)[number]>, false> => array(enumOf(FLITE_SECTORS), { min: 1, max: FLITE_SECTORS.length, unique: true });

/** The fields of the company: every one is written on creation, any subset on a change. */
const companyShape = {
  companyName: personName(200),
  vatNumber: vatNumber(),
  fiscalCode: fiscalCode(),
  address: personName(200),
  zipCode: zipCode(),
  city: personName(100),
  province: province(),
};

/** The fields of the store: the contact data are optional on creation (and removed with `null`). */
const storeShape = {
  name: personName(200),
  address: personName(200),
  zipCode: zipCode(),
  city: personName(100),
  province: province(),
  sectors: sectors(),
};

/** Makes every key of a shape optional. */
const partial = <S extends Record<string, Schema<unknown, false>>>(shape: S) => Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, optional(schema)])) as { [K in keyof S]: Schema<Infer<S[K]>, true> };

/**
 * Body of the creation (`POST /v1/flite/accounts`): the account, its company and its store. The status, the demo flag, the end of the subscription and the identifiers are decided by the server. `dealerId` is the PSA's alone
 * (a dealer that sends it is refused by the service).
 */
export const createFliteAccountBody = object({
  name: personName(100),
  surname: personName(100),
  email: email(),
  password: fliteSecret(),
  dealerId: optional(nullable(objectId())),
  company: object(companyShape),
  store: object({ ...storeShape, email: optional(nullable(email())), phone: optional(nullable(phone())) }),
});

/** Validated body of the creation of an fLite account. */
export type CreateFliteAccountBody = Infer<typeof createFliteAccountBody>;

/**
 * Body of the modification (`PATCH /v1/flite/accounts/{accountId}`, JSON Merge Patch): any subset of the listed fields; the company and the store are changed field by field. `demo` and `dealerId` are the PSA's alone (a dealer that
 * sends them is refused by the service); `dealerId` `null` removes the dealer. The end of the subscription cannot be removed.
 */
export const patchFliteAccountBody = object({
  status: optional(boolean()),
  name: optional(personName(100)),
  surname: optional(personName(100)),
  email: optional(email()),
  password: optional(fliteSecret()),
  subscriptionExpiration: optional(expiration()),
  demo: optional(boolean()),
  dealerId: optional(nullable(objectId())),
  company: optional(object(partial(companyShape))),
  store: optional(object({ ...partial(storeShape), email: optional(nullable(email())), phone: optional(nullable(phone())) })),
});

/** Validated body of the modification of an fLite account. */
export type PatchFliteAccountBody = Infer<typeof patchFliteAccountBody>;

/** Path parameters of the routes on one account. */
export const fliteAccountParams = object({ accountId: objectId() });

/** A dealer of the query: the id of a dealer, or `none` for the accounts with no dealer. */
const dealerRef = (): Schema<ObjectId | 'none', false> =>
  transform(string({ min: 1, max: 24, normalize: false }), (value): ObjectId | 'none' | undefined => (value === 'none' ? 'none' : /^[0-9a-fA-F]{24}$/.test(value) ? ObjectId.createFromHexString(value) : undefined), 'format');

const trueFalse = () => optional(enumOf(['true', 'false'] as const));

/** The filters of the list and of the count. */
const filters = {
  dealerId: optional(dealerRef()),
  status: optional(enumOf(['active', 'disabled'] as const)),
  demo: trueFalse(),
  expired: trueFalse(),
};

/** Query of `GET /v1/flite/accounts`: the standard list parameters and the filters `dealerId` (`none` for the accounts with no dealer; the PSA's alone), `status`, `demo` and `expired`. */
export const fliteAccountsQuery = object({ ...listQueryShape(FLITE_LIST), ...filters });

/** Validated query of the list of the fLite accounts. */
export type FliteAccountsQuery = Infer<typeof fliteAccountsQuery>;

/** Query of `GET /v1/flite/accounts/count`: the search `q` and the same filters as the list, no pagination or sort. */
export const fliteAccountsCountQuery = object({ q: listQueryShape(FLITE_LIST).q, ...filters });

/** Validated query of the count of the fLite accounts. */
export type FliteAccountsCountQuery = Infer<typeof fliteAccountsCountQuery>;
