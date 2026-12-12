import type { ClientSession, Collection, Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { LIST_MAX_TIME_MS, listPipeline, listSearch, pageOf } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { FLITE_LIST } from './flite.list.ts';
import { FLITE_LIST_PROJECTION, FLITE_PROJECTION, fromDocument } from './flite.mapper.ts';
import type { FliteAccount } from './flite.types.ts';

/** Key of the lock document of the fLite accounts in `common.settings`. */
export const FLITE_LOCK_KEY = 'FLITE_ACCOUNTS_LOCK';

/** MongoDB's duplicate key error code. */
const DUPLICATE_KEY = 11000;

/** The e-mail is compared without regard to case: the collation of the checks of uniqueness (the e-mails of the legacy are stored as typed). */
const CASE_INSENSITIVE = Object.freeze({ locale: 'en', strength: 2 } as const);

/** A page of accounts. */
export interface FlitePage {
  readonly accounts: readonly FliteAccount[];
  readonly page: PageInfo;
}

/** Which of the values an account must keep unique already belong to another account. */
export interface TakenValues {
  readonly email: boolean;
  readonly vatNumber: boolean;
}

/**
 * Reads and writes `flite_common.accounts`, the accounts of the fLite app, shared with the legacy fLite server. Every method takes the filter of the perimeter of the caller, which the service computes from the authentication: the
 * repository never builds one from a client value.
 */
export interface FliteRepository {
  /**
   * Reads a page of accounts (the list projection, never the password or the sessions).
   *
   * @param filter The perimeter and the filters of the request, built by the service.
   * @param params Validated list parameters.
   */
  list(filter: Filter<Document>, params: ListParams): Promise<FlitePage>;
  /**
   * Counts the accounts that match, at most `cap + 1` of them (a count is never unbounded).
   *
   * @param filter The perimeter and the filters of the request.
   * @param cap The largest exact count.
   */
  count(filter: Filter<Document>, cap: number): Promise<number>;
  /**
   * Reads an account, only if it is in the perimeter.
   *
   * @param id Id of the account.
   * @param scope The perimeter of the caller.
   * @param session The transaction to read in.
   * @returns The account, or `null` when it does not exist or is out of the perimeter.
   */
  findById(id: ObjectId, scope: Filter<Document>, session?: ClientSession): Promise<FliteAccount | null>;
  /**
   * Tells which of an e-mail address (without regard to case) and a VAT number belong to an account other than the given one.
   *
   * @param values The values to look for (absent: not looked for).
   * @param excludeId An account that may keep its own values (the one being changed).
   * @param session The transaction to read in.
   */
  findTaken(values: { readonly email?: string; readonly vatNumber?: string }, excludeId: ObjectId | null, session: ClientSession): Promise<TakenValues>;
  /**
   * Inserts a new account document.
   *
   * @param document The whole document, in the legacy shape.
   * @param session The transaction.
   * @returns The `_id` it got.
   */
  insert(document: Document, session: ClientSession): Promise<ObjectId>;
  /**
   * Sets fields of an account, only if it is in the perimeter and (when `requires` says so) still has the structure the paths need.
   *
   * @param id Id of the account.
   * @param scope The perimeter of the caller.
   * @param requires Extra conditions on the document (the first company and store exist), never client values.
   * @param set The paths and values to write (`$set` only).
   * @param session The transaction.
   * @returns `false` when no account matched.
   */
  update(id: ObjectId, scope: Filter<Document>, requires: Filter<Document>, set: Readonly<Record<string, unknown>>, session: ClientSession): Promise<boolean>;
  /**
   * Makes sure the lock document of the accounts exists (outside any transaction, so two creations never race to create it inside one).
   */
  ensureLock(now: Date): Promise<void>;
  /**
   * Writes the lock document inside the transaction that checks the uniqueness and writes: two of them at once write the same document, so the database makes one wait and run again on what the other committed.
   *
   * @param session The transaction.
   * @param now Time of the write.
   */
  lock(session: ClientSession, now: Date): Promise<void>;
  /** Runs `work` in a transaction on the common cluster. */
  transaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T>;
}

/**
 * Builds the repository over `flite_common.accounts` (and `common.settings` for the lock).
 *
 * @param databases Database accessor.
 */
export function createFliteRepository(databases: Databases): FliteRepository {
  const accounts = (): Collection<Document> => databases.flite().collection('accounts');
  const withSession = (session: ClientSession | undefined) => (session === undefined ? {} : { session });
  return {
    list: async (filter, params) => {
      const documents = await accounts().aggregate(listPipeline({ $and: [filter, listSearch(params, FLITE_LIST)] }, params, FLITE_LIST, FLITE_LIST_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS }).toArray();
      const { items, page } = pageOf(documents, params);
      return { accounts: items.map(fromDocument), page };
    },

    count: (filter, cap) => accounts().countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS }),

    findById: async (id, scope, session) => {
      const document = await accounts().findOne({ $and: [{ _id: id }, scope] }, { projection: { ...FLITE_PROJECTION }, maxTimeMS: LIST_MAX_TIME_MS, ...withSession(session) });
      return document === null ? null : fromDocument(document);
    },

    findTaken: async (values, excludeId, session) => {
      const other: Filter<Document> = excludeId === null ? {} : { _id: { $ne: excludeId } };
      const exists = async (filter: Filter<Document>): Promise<boolean> =>
        (await accounts().findOne({ $and: [filter, other] }, { projection: { _id: 1 }, collation: { ...CASE_INSENSITIVE }, maxTimeMS: LIST_MAX_TIME_MS, session })) !== null;
      return {
        email: values.email !== undefined && (await exists({ email: values.email })),
        vatNumber: values.vatNumber !== undefined && (await exists({ 'companies.vatNumber': values.vatNumber })),
      };
    },

    insert: async (document, session) => (await accounts().insertOne({ ...document }, { session })).insertedId,

    update: async (id, scope, requires, set, session) => (await accounts().updateOne({ $and: [{ _id: id }, scope, requires] }, { $set: { ...set } }, { session })).matchedCount === 1,

    ensureLock: async (now) => {
      try {
        await databases.common().collection('settings').updateOne({ key: FLITE_LOCK_KEY }, { $setOnInsert: { value: { counter: 0 }, updatedAt: now } }, { upsert: true });
      } catch (error) {
        // Two first creations at once: the other one created the document, which is all that is needed.
        if ((error as { code?: unknown } | null)?.code !== DUPLICATE_KEY) {
          throw error;
        }
      }
    },

    lock: async (session, now) => {
      await databases.common().collection('settings').updateOne({ key: FLITE_LOCK_KEY }, { $inc: { 'value.counter': 1 }, $set: { updatedAt: now } }, { session });
    },

    transaction: (work) => databases.transaction(work),
  };
}
