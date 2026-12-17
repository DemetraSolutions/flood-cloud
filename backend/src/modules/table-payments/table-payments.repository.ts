import { ObjectId } from 'mongodb';
import type { ClientSession, Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { readPlaceGroupId } from '../../shared/security/scope/group-mirror.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { MAX_PAYMENTS_PER_BILL } from './table-payments.types.ts';
import { ledgerIdOf } from './table-payments.types.ts';
import type { LedgerKey, StoredPayment } from './table-payments.types.ts';

/** The states a payment has while it counts for its bill: the ones the ledger reads. A `rejected` one is read for the id the till may still name. */
export const LEDGER_STATUSES: readonly string[] = Object.freeze(['held', 'confirmed', 'applied', 'rejected']);

/** Most payments of a ledger one read returns: the limit of the bill, plus one to tell that it was reached. */
export const LEDGER_READ_LIMIT = MAX_PAYMENTS_PER_BILL + 1;

/** Where a payment of a table lives: the group and the place, and the integrator that made it. */
export interface PaymentRef {
  readonly id: ObjectId;
  readonly groupId: ObjectId;
  readonly placeId: ObjectId;
  readonly integratorId: ObjectId;
}

/** What {@link TablePaymentRefsRepository.claimProvider} takes. */
export interface ProviderClaim {
  readonly integratorId: ObjectId;
  readonly providerReference: string;
  readonly paymentId: ObjectId;
  readonly groupId: ObjectId;
}

/** The map from the id of a payment to where it lives (`common.tablePaymentRefs`). */
export interface TablePaymentRefsRepository {
  /**
   * Records where a payment lives. Repeating it with the same id changes nothing (a transaction that is repeated by the driver records it again).
   *
   * @param ref The payment, the group, the place and the integrator.
   * @param now The instant.
   */
  record(ref: PaymentRef, now: Date): Promise<void>;
  /**
   * Forgets a payment (a transaction that did not commit).
   *
   * @param id The id of the payment.
   */
  forget(id: ObjectId): Promise<void>;
  /**
   * Where a payment lives, `null` when no payment has that id.
   *
   * @param id The id of the payment.
   */
  find(id: ObjectId): Promise<PaymentRef | null>;
  /**
   * One page of the groups where an integrator has payments (all the integrators when `integratorId` is `null`), in the order of the group id, after the given group: for the release of the holds of an integrator whose access ended. The map keeps no state of the payments, so a group where nothing is held is
   * found too and costs one indexed read of its own to the caller; the page keeps the walk bounded.
   *
   * @param integratorId The integrator, or `null`.
   * @param after The last group of the previous page, `null` for the first.
   * @param limit How many groups at most.
   * @param since Only the payments made at or after this instant count (none: all of them). A hold lives minutes, so the release for every integrator looks only at the recent ones.
   */
  groupsOf(integratorId: ObjectId | null, after: ObjectId | null, limit: number, since?: Date): Promise<ObjectId[]>;
  /**
   * Claims the `providerReference` of a confirmation for a payment, over all the groups: one collection at the provider belongs to one payment of the integrator. Claiming again for the same payment changes nothing.
   *
   * @param claim The integrator, the reference, the payment and its group.
   * @param now The instant.
   * @returns `new` when it was free, `same` when the same payment had it already, `taken` when another payment has it.
   */
  claimProvider(claim: ProviderClaim, now: Date): Promise<'new' | 'same' | 'taken'>;
  /**
   * Gives a claim back (the confirmation it was for did not commit). It frees only the claim of that payment.
   *
   * @param integratorId The integrator.
   * @param providerReference The reference.
   * @param paymentId The payment that holds it.
   */
  releaseProvider(integratorId: ObjectId, providerReference: string, paymentId: ObjectId): Promise<void>;
  /**
   * The group of a place, `null` when the place does not exist or is in the trash (the copy of the place in the common database).
   *
   * @param placeId The place.
   */
  groupOfPlace(placeId: ObjectId): Promise<ObjectId | null>;
}

/**
 * Builds the map of the payments.
 *
 * @param databases Database accessor.
 */
export function createTablePaymentRefsRepository(databases: Databases): TablePaymentRefsRepository {
  const refs = () => databases.common().collection('tablePaymentRefs');
  return {
    record: async (ref, now) => {
      await refs().updateOne({ _id: ref.id }, { $setOnInsert: { groupId: ref.groupId, placeId: ref.placeId, integratorId: ref.integratorId, createdAt: now } }, { upsert: true });
    },
    forget: async (id) => {
      await refs().deleteOne({ _id: id });
    },
    find: async (id) => {
      const found = await bounded(() => refs().findOne({ _id: id }, { projection: { groupId: 1, placeId: 1, integratorId: 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      return found === null ? null : { id, groupId: found['groupId'] as ObjectId, placeId: found['placeId'] as ObjectId, integratorId: found['integratorId'] as ObjectId };
    },
    groupsOf: async (integratorId, after, limit, since) => {
      const found = await bounded(() =>
        refs()
          .aggregate([{ $match: { ...(integratorId === null ? {} : { integratorId }), ...(since === undefined ? {} : { createdAt: { $gte: since } }), ...(after === null ? {} : { groupId: { $gt: after } }) } }, { $group: { _id: '$groupId' } }, { $sort: { _id: 1 } }, { $limit: limit }], { maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found.map((row) => row['_id'] as ObjectId);
    },
    claimProvider: async (claim, now) => {
      const providers = databases.common().collection('tablePaymentProviders');
      try {
        await providers.insertOne({ integratorId: claim.integratorId, providerReference: claim.providerReference, paymentId: claim.paymentId, groupId: claim.groupId, createdAt: now });
        return 'new';
      } catch (error) {
        if (duplicateOf(error) === null) {
          throw error;
        }
      }
      const owner = await providers.findOne({ integratorId: claim.integratorId, providerReference: claim.providerReference }, { projection: { paymentId: 1 } });
      return owner !== null && (owner['paymentId'] as ObjectId).equals(claim.paymentId) ? 'same' : 'taken';
    },
    releaseProvider: async (integratorId, providerReference, paymentId) => {
      await databases.common().collection('tablePaymentProviders').deleteOne({ integratorId, providerReference, paymentId });
    },
    groupOfPlace: (placeId) => readPlaceGroupId(databases, placeId),
  };
}

/** The filter of a page of payments. */
export interface PaymentListFilter {
  readonly integratorId: ObjectId;
  readonly placeId: ObjectId;
  readonly reference?: string;
  /** Only the payments changed at this instant or later. */
  readonly updatedSince?: Date;
}

/** Where a page of payments continues from: after the payment with this change date and this id. */
export interface PaymentListPosition {
  readonly updatedAt: Date;
  readonly id: ObjectId;
}

/** The reads and writes of the payments and of their ledgers, in the database of the group of a verified access. A write that is part of a transaction is given its session. */
export interface TablePaymentsRepository {
  /**
   * Makes sure the ledger of a bill exists (a transaction that touches it afterwards only increments it, so two first writers never race to create it).
   *
   * @param key The place, the table and the bill.
   * @param now The instant.
   */
  ensureLedger(holder: ScopeHolder, access: GroupAccess, key: LedgerKey, now: Date): Promise<void>;
  /**
   * Increments the version of a ledger inside a transaction: the first write of every transaction on the payments of a bill, so two of them can never decide on the same state (the second one conflicts and runs again on what the first committed).
   *
   * @param ledgerId The ledger of the bill.
   * @param now The instant.
   * @param session The session of the transaction.
   */
  bumpLedger(holder: ScopeHolder, access: GroupAccess, ledgerId: string, now: Date, session: ClientSession): Promise<void>;
  /**
   * Makes sure the counter of the holds of an integrator in a place exists (outside the transaction, so the first holds never race to create it).
   *
   * @param integratorId The integrator.
   * @param placeId The place.
   * @param now The instant.
   */
  ensureCap(holder: ScopeHolder, access: GroupAccess, integratorId: ObjectId, placeId: ObjectId, now: Date): Promise<void>;
  /**
   * Increments the counter of the holds of an integrator in a place inside a transaction: every hold takes this lock before it counts, so holds on different tables of the same place are serialized and the cap of the integrator cannot be passed.
   *
   * @param integratorId The integrator.
   * @param placeId The place.
   * @param now The instant.
   * @param session The session of the transaction.
   */
  bumpCap(holder: ScopeHolder, access: GroupAccess, integratorId: ObjectId, placeId: ObjectId, now: Date, session: ClientSession): Promise<void>;
  /**
   * The payments of a bill that count (held, confirmed, applied or rejected), at most {@link LEDGER_READ_LIMIT}.
   *
   * @param ledgerId The ledger of the bill.
   * @param session The session of the transaction, none for a plain read.
   */
  ofLedger(holder: ScopeHolder, access: GroupAccess, ledgerId: string, session?: ClientSession): Promise<StoredPayment[]>;
  /**
   * How many holds of an integrator in a place are alive at this instant.
   *
   * @param integratorId The integrator.
   * @param placeId The place.
   * @param now The instant.
   * @param session The session of the transaction.
   */
  aliveHolds(holder: ScopeHolder, access: GroupAccess, integratorId: ObjectId, placeId: ObjectId, now: Date, session: ClientSession): Promise<number>;
  /**
   * Inserts a new payment inside the transaction that decided it.
   *
   * @throws The duplicate key error of the server when the integrator already used the reference in the place.
   */
  insert(holder: ScopeHolder, access: GroupAccess, payment: StoredPayment, session: ClientSession): Promise<void>;
  /**
   * Changes a payment inside a transaction: `set` names the fields (the status, the dates, the collection, the outcome); `updatedAt` is always written.
   *
   * @param id The payment.
   * @param set The fields to set.
   * @param now The instant.
   * @param session The session of the transaction.
   * @throws The duplicate key error of the server when the provider reference is taken by another payment of the integrator.
   */
  update(holder: ScopeHolder, access: GroupAccess, id: ObjectId, set: Document, now: Date, session: ClientSession): Promise<void>;
  /**
   * A payment of an integrator, `null` when there is none: a payment of another integrator is the same `null`.
   *
   * @param id The payment.
   * @param integratorId The integrator.
   * @param session The session of the transaction, none for a plain read.
   */
  findOne(holder: ScopeHolder, access: GroupAccess, id: ObjectId, integratorId: ObjectId, session?: ClientSession): Promise<StoredPayment | null>;
  /**
   * A page of the payments of an integrator in a place, in the order of the last change (the change date, then the id, oldest first), `limit` of them.
   *
   * @param filter The integrator, the place and the optional filters.
   * @param after The position the page continues after.
   * @param limit How many to read, at least one.
   */
  list(holder: ScopeHolder, access: GroupAccess, filter: PaymentListFilter, after: PaymentListPosition | null, limit: number): Promise<StoredPayment[]>;
  /**
   * Holds still `held` in the group (alive or run out), of one integrator or of all of them, at most `limit`: what the release of the holds of an integrator that lost its access works through.
   *
   * @param integratorId The integrator, or `null` for all.
   * @param limit How many to read.
   */
  heldOf(holder: ScopeHolder, access: GroupAccess, integratorId: ObjectId | null, limit: number, placeId?: ObjectId): Promise<StoredPayment[]>;
  /**
   * A payment of a point of sale whoever made it (what the server of the point of sale reads): `null` when there is none, and the same `null` for a payment of another point of sale.
   *
   * @param id The payment.
   * @param placeId The point of sale of the store key.
   * @param session The session of the transaction, none for a plain read.
   */
  findInPlace(holder: ScopeHolder, access: GroupAccess, id: ObjectId, placeId: ObjectId, session?: ClientSession): Promise<StoredPayment | null>;
  /**
   * The payments of a point of sale among some ids (the ones that exist there; the others are not in the answer).
   *
   * @param placeId The point of sale.
   * @param ids The ids (at most a page of events).
   */
  findManyInPlace(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, ids: readonly ObjectId[]): Promise<StoredPayment[]>;
  /**
   * A page of the payments of a point of sale the till has to deal with: the holds that are alive at `now` and the confirmed payments that have no outcome yet, in the order of their ids, after the given one.
   *
   * @param placeId The point of sale.
   * @param now The instant that tells a hold that is alive from one that ran out.
   * @param after The id the page continues after, `null` for the first.
   * @param limit How many to read, at least one.
   */
  pending(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, now: Date, after: ObjectId | null, limit: number): Promise<StoredPayment[]>;
  /**
   * The ledgers of a point of sale that have a hold that ran out and was not turned into `expired` yet, at most `limit` of them (each once).
   *
   * @param placeId The point of sale.
   * @param now The instant.
   * @param limit How many ledgers at most.
   */
  staleLedgers(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, now: Date, limit: number): Promise<string[]>;
  /**
   * Records that the server of the point of sale read some confirmed payments: the ones among `ids` that are `confirmed` and were not delivered get their `deliveredAt` (and `updatedAt`, so an integrator that reads the changes sees it). The others are left as they are.
   *
   * @param placeId The point of sale.
   * @param ids The payments the store read.
   * @param now The instant.
   */
  markDelivered(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, ids: readonly ObjectId[], now: Date): Promise<void>;
  /**
   * Opens or closes the gate of a point of sale (one document in the group database, so it can be written in the same transaction as a hold): the server of the point of sale declares or withdraws its capability with the gate bound to its key. Creates the gate when it is not there.
   *
   * @param placeId The point of sale.
   * @param gate Whether it takes payments and the store key that says so.
   * @param now The instant.
   */
  setGate(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, gate: { readonly accepting: boolean; readonly keyId: ObjectId }, now: Date): Promise<void>;
  /**
   * Closes the gate of a point of sale (its key ended); nothing is created when there is no gate.
   *
   * @param placeId The point of sale.
   * @param now The instant.
   */
  closeGate(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, now: Date): Promise<void>;
  /**
   * Passes the gate of a point of sale inside the transaction of a hold: a **write** of the gate (its version is incremented) conditioned on it being open and bound to the given key, so a withdrawal that commits meanwhile conflicts with the hold, and the hold, run again, finds the gate closed.
   *
   * @param placeId The point of sale.
   * @param keyId The active store key of the point of sale.
   * @param now The instant.
   * @param session The session of the transaction.
   * @returns `true` when the gate was open for that key.
   */
  passGate(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, keyId: ObjectId, now: Date, session: ClientSession): Promise<boolean>;
}

/** The id of the counter of the holds of an integrator in a place, in the collection of the ledgers (a ledger id starts with a place id and has two bars, this one starts with `integrator`). */
const capIdOf = (integratorId: ObjectId, placeId: ObjectId): string => `integrator|${integratorId.toHexString()}|${placeId.toHexString()}`;

/** The id of the gate of a point of sale, in the collection of the ledgers (`place|<placeId>`: a ledger id starts with a place id and a bar, so the two never meet). */
const gateIdOf = (placeId: ObjectId): string => `place|${placeId.toHexString()}`;

/** The stored document of a payment. */
function documentOf(payment: StoredPayment): Document {
  const { id, ...fields } = payment;
  return { _id: id, ...fields };
}

/** The payment a stored document stands for. */
export function paymentFromDocument(document: Document): StoredPayment {
  const { _id, ...fields } = document;
  return { id: _id as ObjectId, ...(fields as Omit<StoredPayment, 'id'>) };
}

/**
 * Tells which unique index a duplicate key error of a payment is about.
 *
 * @param error What the driver rejected with.
 * @returns `reference` (the integrator already used the reference in the place), `providerReference` (the collection is already the one of another payment), or `null` when the error is not a duplicate key.
 */
export function duplicateOf(error: unknown): 'reference' | 'providerReference' | null {
  const failure = error as { readonly code?: unknown; readonly keyPattern?: unknown } | null;
  if (failure?.code !== 11000) {
    return null;
  }
  const pattern = (failure.keyPattern ?? {}) as Record<string, unknown>;
  return 'providerReference' in pattern ? 'providerReference' : 'reference';
}

/**
 * Builds the repository of the payments of the tables. Every read has a time limit and a bound; the filter of an integrator is part of every read of one payment, so a payment of another integrator is never found.
 *
 * @param databases Database accessor.
 */
export function createTablePaymentsRepository(databases: Databases): TablePaymentsRepository {
  const payments = (holder: ScopeHolder, access: GroupAccess) => groupDatabaseFor(holder, access, databases).collection('table_payments');
  const ledgers = (holder: ScopeHolder, access: GroupAccess) => groupDatabaseFor(holder, access, databases).collection<{ _id: string } & Document>('table_bill_ledgers');
  const read = { maxTimeMS: LIST_MAX_TIME_MS };
  return {
    ensureLedger: async (holder, access, key, now) => {
      await ledgers(holder, access).updateOne({ _id: ledgerIdOf(key) }, { $setOnInsert: { placeId: key.placeId, tableId: key.tableId, billId: key.billId, v: 0, createdAt: now, updatedAt: now } }, { upsert: true });
    },

    ensureCap: async (holder, access, integratorId, placeId, now) => {
      await ledgers(holder, access).updateOne({ _id: capIdOf(integratorId, placeId) }, { $setOnInsert: { v: 0, createdAt: now, updatedAt: now } }, { upsert: true });
    },

    bumpCap: async (holder, access, integratorId, placeId, now, session) => {
      await ledgers(holder, access).updateOne({ _id: capIdOf(integratorId, placeId) }, { $inc: { v: 1 }, $set: { updatedAt: now } }, { session });
    },

    bumpLedger: async (holder, access, ledgerId, now, session) => {
      await ledgers(holder, access).updateOne({ _id: ledgerId }, { $inc: { v: 1 }, $set: { updatedAt: now } }, { session });
    },

    ofLedger: async (holder, access, ledgerId, session) => {
      const found = await bounded(() => payments(holder, access).find({ ledgerId, status: { $in: [...LEDGER_STATUSES] } }, { limit: LEDGER_READ_LIMIT, ...read, ...(session === undefined ? {} : { session }) }).toArray());
      return found.map(paymentFromDocument);
    },

    aliveHolds: (holder, access, integratorId, placeId, now, session) => payments(holder, access).countDocuments({ integratorId, placeId, status: 'held', holdExpiresAt: { $gt: now } }, { limit: MAX_PAYMENTS_PER_BILL, session, ...read }),

    insert: async (holder, access, payment, session) => {
      await payments(holder, access).insertOne(documentOf(payment), { session });
    },

    update: async (holder, access, id, set, now, session) => {
      await payments(holder, access).updateOne({ _id: id }, { $set: { ...set, updatedAt: now } }, { session });
    },

    findOne: async (holder, access, id, integratorId, session) => {
      const found = await bounded(() => payments(holder, access).findOne({ _id: id, integratorId }, { ...read, ...(session === undefined ? {} : { session }) }));
      return found === null ? null : paymentFromDocument(found);
    },

    list: async (holder, access, filter, after, limit) => {
      const clauses: Filter<Document>[] = [{ integratorId: filter.integratorId, placeId: filter.placeId }];
      if (filter.reference !== undefined) {
        clauses.push({ reference: filter.reference });
      }
      if (filter.updatedSince !== undefined) {
        clauses.push({ updatedAt: { $gte: filter.updatedSince } });
      }
      if (after !== null) {
        clauses.push({ $or: [{ updatedAt: { $gt: after.updatedAt } }, { updatedAt: after.updatedAt, _id: { $gt: after.id } }] });
      }
      const found = await bounded(() => payments(holder, access).find({ $and: clauses }, { sort: { updatedAt: 1, _id: 1 }, limit, ...read }).toArray());
      return found.map(paymentFromDocument);
    },

    heldOf: async (holder, access, integratorId, limit, placeId) => {
      const found = await bounded(() => payments(holder, access).find({ status: 'held', ...(integratorId === null ? {} : { integratorId }), ...(placeId === undefined ? {} : { placeId }) }, { limit, ...read }).toArray());
      return found.map(paymentFromDocument);
    },

    findInPlace: async (holder, access, id, placeId, session) => {
      const found = await bounded(() => payments(holder, access).findOne({ _id: id, placeId }, { ...read, ...(session === undefined ? {} : { session }) }));
      return found === null ? null : paymentFromDocument(found);
    },

    findManyInPlace: async (holder, access, placeId, ids) => {
      const found = await bounded(() => payments(holder, access).find({ _id: { $in: [...ids] }, placeId }, { limit: ids.length, ...read }).toArray());
      return found.map(paymentFromDocument);
    },

    pending: async (holder, access, placeId, now, after, limit) => {
      const found = await bounded(() =>
        payments(holder, access)
          .find({ placeId, ...(after === null ? {} : { _id: { $gt: after } }), $or: [{ status: 'held', holdExpiresAt: { $gt: now } }, { status: 'confirmed' }] }, { sort: { _id: 1 }, limit, ...read })
          .toArray(),
      );
      return found.map(paymentFromDocument);
    },

    staleLedgers: async (holder, access, placeId, now, limit) => {
      const found = await bounded(() => payments(holder, access).find({ placeId, status: 'held', holdExpiresAt: { $lte: now } }, { projection: { ledgerId: 1 }, limit, ...read }).toArray());
      return [...new Set(found.map((document) => document['ledgerId'] as string))];
    },

    setGate: async (holder, access, placeId, gate, now) => {
      await ledgers(holder, access).updateOne({ _id: gateIdOf(placeId) }, { $set: { accepting: gate.accepting, keyId: gate.keyId, updatedAt: now }, $inc: { v: 1 }, $setOnInsert: { placeId, createdAt: now } }, { upsert: true });
    },

    closeGate: async (holder, access, placeId, now) => {
      await ledgers(holder, access).updateOne({ _id: gateIdOf(placeId) }, { $set: { accepting: false, updatedAt: now }, $inc: { v: 1 } });
    },

    passGate: async (holder, access, placeId, keyId, now, session) => {
      const done = await ledgers(holder, access).updateOne({ _id: gateIdOf(placeId), accepting: true, keyId }, { $inc: { v: 1 }, $set: { updatedAt: now } }, { session });
      return done.matchedCount === 1;
    },

    markDelivered: async (holder, access, placeId, ids, now) => {
      await payments(holder, access).updateMany({ _id: { $in: [...ids] }, placeId, status: 'confirmed', deliveredAt: null }, { $set: { deliveredAt: now, updatedAt: now } }, { maxTimeMS: LIST_MAX_TIME_MS });
    },
  };
}
