import { ApiError } from '../../core/api/api-error';

/** Sectors a store of an fLite account can belong to (the closed list of the backend). */
export const FLITE_SECTORS = [
  'Retail',
  'Beauty & Wellness',
  'Food & Beverage',
  'Servizi',
  'Altro',
] as const;

/** A sector of a store. */
export type FliteSector = (typeof FLITE_SECTORS)[number];

/** Country whose provinces the company and the store addresses use. */
export const FLITE_COUNTRY = 'IT';

/** Path segment of the accounts without a dealer (the `dealerId` filter). */
export const NO_DEALER = 'none';

/** The dealer of an account. */
export interface FliteDealerRef {
  readonly id: string;
  readonly name: string;
}

/** A row of `GET /v1/flite/accounts`; a missing field of an old account is `null`. */
export interface FliteListItem {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly surname: string | null;
  readonly companyName: string | null;
  readonly vatNumber: string | null;
  readonly storeName: string | null;
  readonly subscriptionExpiration: string | null;
  readonly status: boolean;
  readonly demo: boolean;
  readonly expired: boolean;
  readonly dealer: FliteDealerRef | null;
  readonly createdAt: string | null;
}

/** The company of an account. */
export interface FliteCompany {
  readonly id: string | null;
  readonly companyName: string | null;
  readonly vatNumber: string | null;
  readonly fiscalCode: string | null;
  readonly address: string | null;
  readonly zipCode: string | null;
  readonly city: string | null;
  readonly province: string | null;
}

/** The store of an account. */
export interface FliteStore {
  readonly id: string | null;
  readonly name: string | null;
  readonly address: string | null;
  readonly zipCode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly sectors: readonly string[];
}

/** `GET /v1/flite/accounts/{accountId}`. */
export interface FliteAccount {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly surname: string | null;
  readonly status: boolean;
  readonly demo: boolean;
  readonly expired: boolean;
  readonly subscriptionExpiration: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly dealer: FliteDealerRef | null;
  /** `null` for an account that has no company. */
  readonly company: FliteCompany | null;
  /** `null` for an account that has no store. */
  readonly store: FliteStore | null;
}

/** `GET /v1/flite/accounts/count`. */
export interface FliteCount {
  readonly total: number;
  /** Whether there are more accounts than the count goes up to. */
  readonly capped: boolean;
}

/** An account with its version (`ETag`). */
export interface VersionedAccount {
  readonly item: FliteAccount;
  readonly etag: string | null;
}

/** Columns the list can be sorted by. */
export const FLITE_SORT_KEYS = [
  'email',
  'surname',
  'companyName',
  'subscriptionExpiration',
  'createdAt',
] as const;

/** A column the list is sorted by. */
export type FliteSortKey = (typeof FLITE_SORT_KEYS)[number];

/** Whether a value is a sort key. */
export function isSortKey(value: unknown): value is FliteSortKey {
  return FLITE_SORT_KEYS.some((key) => key === value);
}

/** Values of the `status` filter. */
export const STATUS_FILTERS = ['active', 'disabled'] as const;

/** Values of the `demo` and `expired` filters. */
export const BOOLEAN_FILTERS = ['true', 'false'] as const;

/** Whether a value is one of the allowed ones. */
export function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((allowed) => allowed === value);
}

const OBJECT_ID = /^[0-9a-f]{24}$/;

/** Whether a value is a valid `dealerId` filter: a dealer id or `none`. */
export function isDealerFilter(value: unknown): value is string {
  return typeof value === 'string' && (value === NO_DEALER || OBJECT_ID.test(value));
}

/** Whole form model: texts are `''` when empty. */
export interface FliteModel {
  active: boolean;
  demo: boolean;
  /** `YYYY-MM-DD`. */
  expiration: string;
  /** `''` for no dealer. */
  dealerId: string;
  companyName: string;
  vatNumber: string;
  fiscalCode: string;
  companyAddress: string;
  companyZip: string;
  companyCity: string;
  companyProvince: string;
  storeName: string;
  storeAddress: string;
  storeZip: string;
  storeCity: string;
  storeProvince: string;
  storePhone: string;
  storeEmail: string;
  sectors: string[];
  name: string;
  surname: string;
  email: string;
  emailRepeat: string;
  password: string;
}

/** The text fields of the model (the ones the generic rules apply to). */
export type FliteTextKey = Exclude<keyof FliteModel, 'active' | 'demo' | 'sectors'>;

/** A new account: nothing filled in. */
export function emptyModel(): FliteModel {
  return {
    active: true,
    demo: false,
    expiration: '',
    dealerId: '',
    companyName: '',
    vatNumber: '',
    fiscalCode: '',
    companyAddress: '',
    companyZip: '',
    companyCity: '',
    companyProvince: '',
    storeName: '',
    storeAddress: '',
    storeZip: '',
    storeCity: '',
    storeProvince: '',
    storePhone: '',
    storeEmail: '',
    sectors: [],
    name: '',
    surname: '',
    email: '',
    emailRepeat: '',
    password: '',
  };
}

/**
 * The form model of an account.
 *
 * @param account The saved account, `null` for a new one.
 */
export function toModel(account: FliteAccount | null): FliteModel {
  if (account === null) {
    return emptyModel();
  }
  const { company, store } = account;
  return {
    active: account.status,
    demo: account.demo,
    expiration: account.subscriptionExpiration?.slice(0, 10) ?? '',
    dealerId: account.dealer?.id ?? '',
    companyName: company?.companyName ?? '',
    vatNumber: company?.vatNumber ?? '',
    fiscalCode: company?.fiscalCode ?? '',
    companyAddress: company?.address ?? '',
    companyZip: company?.zipCode ?? '',
    companyCity: company?.city ?? '',
    companyProvince: company?.province ?? '',
    storeName: store?.name ?? '',
    storeAddress: store?.address ?? '',
    storeZip: store?.zipCode ?? '',
    storeCity: store?.city ?? '',
    storeProvince: store?.province ?? '',
    storePhone: store?.phone ?? '',
    storeEmail: store?.email ?? '',
    sectors: [...(store?.sectors ?? [])],
    name: account.name ?? '',
    surname: account.surname ?? '',
    email: account.email ?? '',
    emailRepeat: '',
    password: '',
  };
}

/** Longest text of each field (the limits of the backend). */
export const MAX_LENGTH: Readonly<Partial<Record<FliteTextKey, number>>> = {
  name: 100,
  surname: 100,
  email: 254,
  companyName: 200,
  companyAddress: 200,
  companyCity: 100,
  storeName: 200,
  storeAddress: 200,
  storeCity: 100,
  storeEmail: 254,
  storePhone: 32,
  fiscalCode: 16,
};

/** Fields every account has to have: required on creation, and on a change while the account has them. */
export const REQUIRED_KEYS: readonly FliteTextKey[] = [
  'name',
  'surname',
  'email',
  'companyName',
  'vatNumber',
  'fiscalCode',
  'companyAddress',
  'companyZip',
  'companyCity',
  'companyProvince',
  'storeName',
  'storeAddress',
  'storeZip',
  'storeCity',
  'storeProvince',
];

/** Smallest length of the password and the largest (the policy of the fLite app). */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const PHONE = /^[0-9 +\-()]*$/;
const ZIP = /^[A-Za-z0-9 -]{3,10}$/;
const VAT = /^\d{11}$/;
const FISCAL_CODE = /^[A-Za-z0-9]{1,16}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The issue of the password against the policy (8 to 128 characters with an upper case letter, a
 * lower case letter, a digit and a special character).
 *
 * @returns The issue name, or `undefined` when the password is fine or empty.
 */
export function passwordIssue(value: string): 'tooShort' | 'tooLong' | 'pattern' | undefined {
  if (value === '') {
    return undefined;
  }
  if (value.length < PASSWORD_MIN) {
    return 'tooShort';
  }
  if (value.length > PASSWORD_MAX) {
    return 'tooLong';
  }
  const strong =
    /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value);
  return strong ? undefined : 'pattern';
}

/**
 * The issue of a text field on its own (format and length), the same rules as the backend.
 *
 * @param key The field.
 * @param value What the user wrote.
 * @returns The issue name, or `undefined` when the value is empty or fine.
 */
export function textIssue(key: FliteTextKey, value: string): string | undefined {
  const text = value.trim();
  if (text === '') {
    return undefined;
  }
  const max = MAX_LENGTH[key];
  if (max !== undefined && text.length > max) {
    return 'maxLength';
  }
  switch (key) {
    case 'vatNumber':
      return VAT.test(text) ? undefined : 'pattern';
    case 'fiscalCode':
      return FISCAL_CODE.test(text) ? undefined : 'pattern';
    case 'companyZip':
    case 'storeZip':
      return ZIP.test(text) ? undefined : 'pattern';
    case 'storePhone':
      return PHONE.test(text) ? undefined : 'pattern';
    case 'email':
    case 'storeEmail':
      return EMAIL.test(text) ? undefined : 'format';
    case 'password':
      return passwordIssue(value);
    default:
      return undefined;
  }
}

/** The end of a subscription as the backend wants it: the end of the day, UTC. */
export function expirationIso(day: string): string {
  return `${day}T23:59:59.999Z`;
}

/** The text of a field, trimmed. */
function text(value: string): string {
  return value.trim();
}

/** `null` when blank (to remove an optional contact), the trimmed text otherwise. */
function textOrNull(value: string): string | null {
  return value.trim() === '' ? null : value.trim();
}

/**
 * Body of the creation.
 *
 * @param model The filled form.
 * @param isPsa Whether the user is a platform administrator (a dealer never sends `dealerId`).
 */
export function createBody(model: FliteModel, isPsa: boolean): Record<string, unknown> {
  const store: Record<string, unknown> = {
    name: text(model.storeName),
    address: text(model.storeAddress),
    zipCode: text(model.storeZip),
    city: text(model.storeCity),
    province: model.storeProvince,
    sectors: [...model.sectors],
  };
  if (textOrNull(model.storeEmail) !== null) {
    store['email'] = text(model.storeEmail).toLowerCase();
  }
  if (textOrNull(model.storePhone) !== null) {
    store['phone'] = text(model.storePhone);
  }
  const body: Record<string, unknown> = {
    name: text(model.name),
    surname: text(model.surname),
    email: text(model.email).toLowerCase(),
    password: model.password,
    company: {
      companyName: text(model.companyName),
      vatNumber: text(model.vatNumber),
      fiscalCode: text(model.fiscalCode).toUpperCase(),
      address: text(model.companyAddress),
      zipCode: text(model.companyZip),
      city: text(model.companyCity),
      province: model.companyProvince,
    },
    store,
  };
  if (isPsa && model.dealerId !== '') {
    body['dealerId'] = model.dealerId;
  }
  return body;
}

/** A field of a group of the patch: the key in the model, in the backend object and how to read it. */
type Mapping = readonly [key: FliteTextKey, field: string, read: (value: string) => unknown];

const COMPANY_FIELDS: readonly Mapping[] = [
  ['companyName', 'companyName', text],
  ['vatNumber', 'vatNumber', text],
  ['fiscalCode', 'fiscalCode', (value) => text(value).toUpperCase()],
  ['companyAddress', 'address', text],
  ['companyZip', 'zipCode', text],
  ['companyCity', 'city', text],
  ['companyProvince', 'province', (value) => value],
];

const STORE_FIELDS: readonly Mapping[] = [
  ['storeName', 'name', text],
  ['storeAddress', 'address', text],
  ['storeZip', 'zipCode', text],
  ['storeCity', 'city', text],
  ['storeProvince', 'province', (value) => value],
  ['storeEmail', 'email', (value) => textOrNull(value)?.toLowerCase() ?? null],
  ['storePhone', 'phone', textOrNull],
];

function changedOf(
  fields: readonly Mapping[],
  model: FliteModel,
  base: FliteModel,
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, field, read] of fields) {
    if (text(model[key]) !== text(base[key])) {
      changed[field] = read(model[key]);
    }
  }
  return changed;
}

/** Whether two lists have the same sectors (in any order). */
function sameSectors(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((sector) => b.includes(sector));
}

/**
 * Body of a modification: only what differs from the saved account.
 *
 * @param model The form.
 * @param base The saved account as a model.
 * @param isPsa Whether the user is a platform administrator (`demo` and `dealerId` are theirs alone).
 */
export function patchBody(
  model: FliteModel,
  base: FliteModel,
  isPsa: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (model.active !== base.active) {
    body['status'] = model.active;
  }
  if (isPsa && model.demo !== base.demo) {
    body['demo'] = model.demo;
  }
  if (isPsa && model.dealerId !== base.dealerId) {
    body['dealerId'] = model.dealerId === '' ? null : model.dealerId;
  }
  if (model.expiration !== base.expiration && model.expiration !== '') {
    body['subscriptionExpiration'] = expirationIso(model.expiration);
  }
  if (text(model.name) !== text(base.name)) {
    body['name'] = text(model.name);
  }
  if (text(model.surname) !== text(base.surname)) {
    body['surname'] = text(model.surname);
  }
  if (text(model.email).toLowerCase() !== text(base.email).toLowerCase()) {
    body['email'] = text(model.email).toLowerCase();
  }
  if (model.password !== '') {
    body['password'] = model.password;
  }
  const company = changedOf(COMPANY_FIELDS, model, base);
  if (Object.keys(company).length > 0) {
    body['company'] = company;
  }
  const store = changedOf(STORE_FIELDS, model, base);
  if (!sameSectors(model.sectors, base.sectors)) {
    store['sectors'] = [...model.sectors];
  }
  if (Object.keys(store).length > 0) {
    body['store'] = store;
  }
  return body;
}

/** Form field of each name the backend puts in `details[].field` (a group alone stands for its first field). */
const BACKEND_FIELDS: Readonly<Record<string, keyof FliteModel>> = {
  name: 'name',
  surname: 'surname',
  email: 'email',
  password: 'password',
  dealerId: 'dealerId',
  status: 'active',
  demo: 'demo',
  subscriptionExpiration: 'expiration',
  company: 'companyName',
  'company.companyName': 'companyName',
  'company.vatNumber': 'vatNumber',
  'company.fiscalCode': 'fiscalCode',
  'company.address': 'companyAddress',
  'company.zipCode': 'companyZip',
  'company.city': 'companyCity',
  'company.province': 'companyProvince',
  store: 'storeName',
  'store.name': 'storeName',
  'store.address': 'storeAddress',
  'store.zipCode': 'storeZip',
  'store.city': 'storeCity',
  'store.province': 'storeProvince',
  'store.email': 'storeEmail',
  'store.phone': 'storePhone',
  'store.sectors': 'sectors',
};

/**
 * The form field a backend field name belongs to.
 *
 * @returns The key of the model, `undefined` for a name the form does not have.
 */
export function formFieldOf(field: string): keyof FliteModel | undefined {
  return Object.hasOwn(BACKEND_FIELDS, field) ? BACKEND_FIELDS[field] : undefined;
}

/** The error with its details renamed to the fields of the form (an unknown name is kept as it is). */
export function toFormErrors(error: ApiError): ApiError {
  return new ApiError({
    status: error.status,
    code: error.code,
    message: error.message,
    requestId: error.requestId,
    details: error.details.map((detail) => ({
      field: formFieldOf(detail.field) ?? detail.field,
      issue: detail.issue,
    })),
  });
}

/** Whether the failure is the `503` of a server with no way to store passwords. */
export function isPasswordUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503 && error.code === 'FLITE_PASSWORD_UNAVAILABLE';
}
