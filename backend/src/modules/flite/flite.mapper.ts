import type { Document, ObjectId } from 'mongodb';
import { dealerIdOf } from './flite.scope.ts';
import type { FliteAccount, FliteCompany, FliteStore } from './flite.types.ts';

/**
 * What is read of an account document: an inclusion list of leaves. Never `password`, `sessions` or anything else the fLite app keeps in the document: they are not read, so they cannot leave. The company and the store are projected
 * leaf by leaf (`companies.<leaf>`, `companies.stores.<leaf>`), which MongoDB applies to every element of the arrays.
 */
export const FLITE_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  _id: 1,
  dealerId: 1,
  email: 1,
  name: 1,
  surname: 1,
  status: 1,
  demo: 1,
  subscriptionExpiration: 1,
  createdAt: 1,
  updateDate: 1,
  updatedAt: 1,
  ...Object.fromEntries(['id', 'companyName', 'vatNumber', 'fiscalCode', 'address', 'zipCode', 'city', 'provinceId'].map((leaf) => [`companies.${leaf}`, 1 as const])),
  ...Object.fromEntries(['id', 'name', 'address', 'zipCode', 'city', 'provinceId', 'email', 'phone', 'sectors'].map((leaf) => [`companies.stores.${leaf}`, 1 as const])),
});

/** What the list reads of an account: the identity and the first company and store, with the leaves the list shows. */
export const FLITE_LIST_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  _id: 1,
  dealerId: 1,
  email: 1,
  name: 1,
  surname: 1,
  status: 1,
  demo: 1,
  subscriptionExpiration: 1,
  createdAt: 1,
  'companies.companyName': 1,
  'companies.vatNumber': 1,
  'companies.stores.name': 1,
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A text of the document, `null` when it is not a non-empty text. */
function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** A date of the document: a `Date`, or the ISO text the app writes; `null` for anything else. */
export function dateOf(value: unknown): Date | null {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return date !== null && !Number.isNaN(date.getTime()) ? date : null;
}

/** The first element of a stored list, when it is a document. */
function firstOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return Array.isArray(value) && isRecord(value[0]) ? value[0] : null;
}

function companyOf(raw: Readonly<Record<string, unknown>>): FliteCompany {
  return {
    id: textOf(raw['id']),
    companyName: textOf(raw['companyName']),
    vatNumber: textOf(raw['vatNumber']),
    fiscalCode: textOf(raw['fiscalCode']),
    address: textOf(raw['address']),
    zipCode: textOf(raw['zipCode']),
    city: textOf(raw['city']),
    province: textOf(raw['provinceId']),
  };
}

function storeOf(raw: Readonly<Record<string, unknown>>): FliteStore {
  return {
    id: textOf(raw['id']),
    name: textOf(raw['name']),
    address: textOf(raw['address']),
    zipCode: textOf(raw['zipCode']),
    city: textOf(raw['city']),
    province: textOf(raw['provinceId']),
    email: textOf(raw['email']),
    phone: textOf(raw['phone']),
    sectors: Array.isArray(raw['sectors']) ? (raw['sectors'] as unknown[]).filter((sector): sector is string => typeof sector === 'string') : [],
  };
}

/**
 * Reads an account document tolerantly: a missing field is `null` (a flag is `false`), a date written as text is read as a date, a `dealerId` written as text is read as an id, and only the first company and its first store count (the
 * legacy uses nothing else). The document is the projection {@link FLITE_PROJECTION} or {@link FLITE_LIST_PROJECTION}.
 *
 * @param document The stored document.
 */
export function fromDocument(document: Document): FliteAccount {
  const company = firstOf(document['companies']);
  const store = company === null ? null : firstOf(company['stores']);
  return {
    id: document['_id'] as ObjectId,
    dealerId: dealerIdOf(document['dealerId']),
    email: typeof document['email'] === 'string' ? document['email'] : '',
    name: textOf(document['name']),
    surname: textOf(document['surname']),
    status: document['status'] === true,
    demo: document['demo'] === true,
    subscriptionExpiration: dateOf(document['subscriptionExpiration']),
    createdAt: dateOf(document['createdAt']),
    // The backoffice stamps `updateDate`, the creation and the fLite app `updatedAt`: the first that reads as a date.
    updatedAt: dateOf(document['updateDate']) ?? dateOf(document['updatedAt']),
    company: company === null ? null : companyOf(company),
    store: store === null ? null : storeOf(store),
  };
}

/** The dealer of an account as the API shows it: its id and name, or `null` when the account has none. */
export interface FliteDealerView {
  readonly id: string;
  readonly name: string;
}

/** An account of the list as the API shows it. */
export interface FliteListItem {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly surname: string | null;
  readonly companyName: string | null;
  readonly vatNumber: string | null;
  readonly storeName: string | null;
  readonly subscriptionExpiration: string | null;
  readonly status: boolean;
  readonly demo: boolean;
  /** The subscription ended before now. */
  readonly expired: boolean;
  readonly dealer: FliteDealerView | null;
  readonly createdAt: string | null;
}

/** An account in full as the API shows it. */
export interface FliteDetail {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly surname: string | null;
  readonly status: boolean;
  readonly demo: boolean;
  readonly expired: boolean;
  readonly subscriptionExpiration: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly dealer: FliteDealerView | null;
  readonly company: FliteCompany | null;
  readonly store: FliteStore | null;
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

/** Whether the subscription of an account ended before an instant (an account with no valid end date has not expired). */
export const isExpired = (account: Pick<FliteAccount, 'subscriptionExpiration'>, now: Date): boolean => account.subscriptionExpiration !== null && account.subscriptionExpiration.getTime() < now.getTime();

/**
 * The dealer of an account for a response: the id and the name, or the id as the name when the dealer is not known any more.
 *
 * @param account The account.
 * @param names The names of the dealers by hexadecimal id.
 */
export function dealerViewOf(account: Pick<FliteAccount, 'dealerId'>, names: ReadonlyMap<string, string>): FliteDealerView | null {
  if (account.dealerId === null) {
    return null;
  }
  const id = account.dealerId.toHexString();
  return { id, name: names.get(id) ?? id };
}

/**
 * The list form of an account: an explicit allowlist, dates in ISO 8601.
 *
 * @param account The account.
 * @param names The names of the dealers by hexadecimal id.
 * @param now The instant that decides `expired`.
 */
export function toListItem(account: FliteAccount, names: ReadonlyMap<string, string>, now: Date): FliteListItem {
  return {
    id: account.id.toHexString(),
    email: account.email,
    name: account.name,
    surname: account.surname,
    companyName: account.company?.companyName ?? null,
    vatNumber: account.company?.vatNumber ?? null,
    storeName: account.store?.name ?? null,
    subscriptionExpiration: iso(account.subscriptionExpiration),
    status: account.status,
    demo: account.demo,
    expired: isExpired(account, now),
    dealer: dealerViewOf(account, names),
    createdAt: iso(account.createdAt),
  };
}

/**
 * The full form of an account: an explicit allowlist, dates in ISO 8601.
 *
 * @param account The account.
 * @param names The names of the dealers by hexadecimal id.
 * @param now The instant that decides `expired`.
 */
export function toDetail(account: FliteAccount, names: ReadonlyMap<string, string>, now: Date): FliteDetail {
  return {
    id: account.id.toHexString(),
    email: account.email,
    name: account.name,
    surname: account.surname,
    status: account.status,
    demo: account.demo,
    expired: isExpired(account, now),
    subscriptionExpiration: iso(account.subscriptionExpiration),
    createdAt: iso(account.createdAt),
    updatedAt: iso(account.updatedAt),
    dealer: dealerViewOf(account, names),
    company: account.company,
    store: account.store,
  };
}
