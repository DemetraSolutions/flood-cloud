import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { StorePrincipal } from '../../shared/security/scope/principal.ts';
import { storeCallerOf } from '../store-catalog/store-catalog.service.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { StoreEventsRepository } from '../store-events/store-events.repository.ts';
import { TABLE_PAYMENTS_CAPABILITY } from '../table-bills/table-bills.projection.ts';
import { isStale } from '../table-payments/table-payments.ledger.ts';
import { toStorePaymentView } from '../table-payments/table-payments.mapper.ts';
import type { StorePaymentView } from '../table-payments/table-payments.mapper.ts';
import { planOutcome } from '../table-payments/table-payments.plan.ts';
import type { HeldReleaser } from '../table-payments/table-payments.release.ts';
import type { TablePaymentsRepository } from '../table-payments/table-payments.repository.ts';
import type { Settler } from '../table-payments/table-payments.settle.ts';
import type { PaymentTransactions } from '../table-payments/table-payments.tx.ts';
import { MAX_LEDGERS_EXPIRED_PER_READ } from '../table-payments/table-payments.types.ts';
import type { StoredPayment } from '../table-payments/table-payments.types.ts';
import { STORE_TABLE_PAYMENTS_MAX_LIMIT } from './store-table-payments.schemas.ts';
import type { OutcomeBody, PendingPaymentsQuery } from './store-table-payments.schemas.ts';

/** What a store key needs to call the service: its principal and the verified access to its group. */
export interface StoreTablePaymentsContext {
  readonly store: StorePrincipal;
  readonly access: GroupAccess;
}

/** A page of the pending payments: the items and where the next page starts, `null` on the last one. */
export interface StorePaymentsPage {
  readonly items: readonly StorePaymentView[];
  readonly next: ObjectId | null;
}

/** The payments of the tables for the server of a point of sale (`doc/Tasks.md` 9-quattuorvicies.3-octies): its capability, the payments it has to deal with and the outcome it reports. */
export interface StoreTablePaymentsService {
  /**
   * Whether the server of the point of sale declared that it takes payments of tables.
   *
   * @param ctx The store key and the verified access.
   */
  capability(ctx: StoreTablePaymentsContext): Promise<{ readonly enabled: boolean }>;
  /**
   * Declares or withdraws the capability (idempotent). Withdrawing it releases at once the holds of the point of sale that are still `held`, with their events; the confirmed payments are not touched. Withdrawing again releases what was held in between.
   *
   * @param ctx The store key and the verified access.
   * @param enabled `true` to declare, `false` to withdraw.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the indexes of the events are not there (the capability is withdrawn all the same: repeating the call releases the holds).
   */
  setCapability(ctx: StoreTablePaymentsContext, enabled: boolean): Promise<{ readonly enabled: boolean }>;
  /**
   * One payment of the point of sale of the key. A hold that ran out is turned into `expired` (with its event) before the answer, and the first read of a confirmed payment records its delivery.
   *
   * @param ctx The store key and the verified access.
   * @param id The payment.
   * @throws {AppError} `NOT_FOUND` for a payment that does not exist, or is of another point of sale or group.
   */
  get(ctx: StoreTablePaymentsContext, id: ObjectId): Promise<StorePaymentView>;
  /**
   * A page of the payments the till has to deal with: the holds that are alive and the confirmed payments without an outcome, in the order of their ids. The holds that ran out are turned into `expired` first (at most {@link MAX_LEDGERS_EXPIRED_PER_READ} ledgers a read); the confirmed payments of the page are marked as delivered.
   *
   * @param ctx The store key and the verified access.
   * @param query The validated query.
   */
  listPending(ctx: StoreTablePaymentsContext, query: PendingPaymentsQuery): Promise<StorePaymentsPage>;
  /**
   * Reports what the till did with a confirmed payment, in the transaction of the ledger of its bill. Only a `confirmed` payment takes an outcome; the same outcome again changes nothing; `applied` counts the amount and the tip as paid, `rejected` gives the amount and the lines back.
   *
   * @param ctx The store key and the verified access.
   * @param id The payment.
   * @param body The validated outcome.
   * @throws {AppError} `NOT_FOUND`, `CONFLICT` (`status`: `outcomeAlreadySet` for a different outcome, `notConfirmed` for a payment that was never collected), `SERVICE_UNAVAILABLE`.
   */
  setOutcome(ctx: StoreTablePaymentsContext, id: ObjectId, body: OutcomeBody): Promise<StorePaymentView>;
}

/** Collaborators of {@link createStoreTablePaymentsService}. */
export interface StoreTablePaymentsServiceDeps {
  readonly payments: TablePaymentsRepository;
  /** The channel of the point of sale: where the capability is declared and read. */
  readonly events: Pick<StoreEventsRepository, 'presences' | 'setCapability'>;
  /** The lazy expiry of the holds, the one of the partner surface. */
  readonly settler: Settler;
  readonly transactions: PaymentTransactions;
  /** Releases the holds of a point of sale (`createHeldReleaser`). */
  readonly release: HeldReleaser;
  /** The guard of the indexes of the store events. */
  readonly eventIndexes: KeyIndexGuard;
  /** The guard of the indexes of the payments: the reads ask for it too (best effort, its answer is not needed), so the indexes of the reads are there even before the first hold. */
  readonly paymentIndexes: KeyIndexGuard;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the service of the payments of the tables for the server of a point of sale. The point of sale and the group are the ones of the store key, never of the request; every read of a payment is bound to the point of sale, so a payment of another one is the same `404`.
 * Nothing is recorded in the activity log: the payment keeps its own outcome and dates, as the payments of the integrators do, and the capability is a declaration of the server like its presence.
 *
 * @param deps The collaborators.
 */
export function createStoreTablePaymentsService(deps: StoreTablePaymentsServiceDeps): StoreTablePaymentsService {
  const { payments, events, settler, transactions } = deps;
  const callerOf = (ctx: StoreTablePaymentsContext) => storeCallerOf(ctx.store, null);

  const read = async (ctx: StoreTablePaymentsContext, id: ObjectId): Promise<StoredPayment> => {
    const found = await payments.findInPlace(callerOf(ctx), ctx.access, id, ctx.store.placeId);
    if (found === null) {
      throw new AppError('NOT_FOUND');
    }
    return found;
  };

  /** Marks the confirmed payments among some as delivered (the first read of them is their delivery). */
  const deliver = async (ctx: StoreTablePaymentsContext, items: readonly StoredPayment[]): Promise<void> => {
    const confirmed = items.filter((payment) => payment.status === 'confirmed' && !(payment.deliveredAt instanceof Date));
    if (confirmed.length > 0) {
      // The record of a delivery never fails a read: the payment is given all the same and the next read records it.
      try {
        await payments.markDelivered(callerOf(ctx), ctx.access, ctx.store.placeId, confirmed.map((payment) => payment.id), new Date(deps.now()));
      } catch (error) {
        deps.logger.error('the delivery of a payment of a table could not be recorded', { errorName: String((error as { readonly name?: unknown } | null)?.name) });
      }
    }
  };

  return {
    capability: async (ctx) => {
      const presence = (await events.presences([ctx.store.placeId]))[0];
      // Declared by the key that calls: a declaration of a key that ended is not this key's.
      return { enabled: presence?.capabilities.includes(TABLE_PAYMENTS_CAPABILITY) === true && presence.capabilityKeyId?.equals(ctx.store.keyId) === true };
    },

    setCapability: async (ctx, enabled) => {
      const { groupId } = ctx.access;
      const { placeId, keyId } = ctx.store;
      // The gate first (in the group database, where the holds are decided), then the channel that the bill reads: a hold is decided by the gate, so once it is closed no new hold passes it.
      await payments.setGate(callerOf(ctx), ctx.access, placeId, { accepting: enabled, keyId }, new Date(deps.now()));
      await events.setCapability(groupId, placeId, TABLE_PAYMENTS_CAPABILITY, enabled, keyId);
      if (!enabled) {
        // Withdrawn first (no new hold is accepted), released after; it is repeated by the next call if it fails.
        await deps.release(ctx.access.groupId, null, ctx.store.placeId);
      }
      return { enabled };
    },

    get: async (ctx, id) => {
      await deps.paymentIndexes.ensure(callerOf(ctx), ctx.access);
      let payment = await read(ctx, id);
      if (isStale(payment, deps.now())) {
        await settler.expireLedger(callerOf(ctx), ctx.access, ctx.store.placeId, payment.ledgerId);
        payment = await read(ctx, id);
      }
      await deliver(ctx, [payment]);
      return toStorePaymentView(payment, deps.now());
    },

    listPending: async (ctx, query) => {
      const holder = callerOf(ctx);
      const { placeId } = ctx.store;
      await deps.paymentIndexes.ensure(holder, ctx.access);
      for (const ledgerId of await payments.staleLedgers(holder, ctx.access, placeId, new Date(deps.now()), MAX_LEDGERS_EXPIRED_PER_READ)) {
        await settler.expireLedger(holder, ctx.access, placeId, ledgerId);
      }
      const limit = query.limit ?? STORE_TABLE_PAYMENTS_MAX_LIMIT;
      const nowMs = deps.now();
      const found = await payments.pending(holder, ctx.access, placeId, new Date(nowMs), query.cursor ?? null, limit + 1);
      const page = found.slice(0, limit);
      await deliver(ctx, page);
      return { items: page.map((payment) => toStorePaymentView(payment, nowMs)), next: found.length > limit ? page[page.length - 1]!.id : null };
    },

    setOutcome: async (ctx, id, body) => {
      const holder = callerOf(ctx);
      const { placeId } = ctx.store;
      await deps.paymentIndexes.ensure(holder, ctx.access);
      if (!(await deps.eventIndexes.ensure(holder, ctx.access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const nowMs = deps.now();
      const now = new Date(nowMs);
      const done = await transactions.run(holder, ctx.access, placeId, nowMs, async (session, record) => {
        const found = await payments.findInPlace(holder, ctx.access, id, placeId, session);
        if (found === null) {
          throw new AppError('NOT_FOUND');
        }
        await payments.bumpLedger(holder, ctx.access, found.ledgerId, now, session);
        const settled = await settler.settle(holder, ctx.access, session, record, await settler.ledgerOf(holder, ctx.access, found.ledgerId, session), nowMs);
        // A payment that does not count (released, expired) is not among the payments of the ledger: the one read first is the one decided on.
        const self = settled.find((payment) => payment.id.equals(id)) ?? found;
        const reason = body.reason ?? null;
        const plan = planOutcome(self, { status: body.status, reason });
        if (plan.kind === 'refused') {
          return { refusal: plan.refusal };
        }
        if (plan.kind === 'repeat') {
          return { payment: self };
        }
        const outcome = { status: body.status, reason, at: now };
        await payments.update(holder, ctx.access, id, { status: body.status, outcome }, now, session);
        return { payment: { ...self, status: body.status, outcome, updatedAt: now } };
      });
      await transactions.tell(ctx.access, placeId, done.seq);
      if ('refusal' in done.decision) {
        throw new AppError('CONFLICT', { details: [{ field: done.decision.refusal.field, issue: done.decision.refusal.issue }] });
      }
      return toStorePaymentView(done.decision.payment, nowMs);
    },
  };
}
