import type { ClientSession, ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { StoreEventType } from '../store-events/store-events.document.ts';
import { isStale } from './table-payments.ledger.ts';
import type { TablePaymentsRepository } from './table-payments.repository.ts';
import type { PaymentTransactions } from './table-payments.tx.ts';
import { MAX_PAYMENTS_PER_BILL } from './table-payments.types.ts';
import type { StoredPayment } from './table-payments.types.ts';

/** Collaborators of {@link createSettler}. */
export interface SettlerDeps {
  readonly payments: TablePaymentsRepository;
  readonly transactions: PaymentTransactions;
  /** The guard of the indexes of the store events: the holds are turned into `expired` only when they are there. */
  readonly eventIndexes: KeyIndexGuard;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The lazy expiry of the holds of the ledgers (no job runs): shared by the partner surface and by the surface of the store. */
export interface Settler {
  /**
   * Turns the holds that ran out into `expired`, each with the event `tablePayment.released`, inside a transaction that has the ledger locked.
   *
   * @param holder The holder of the verified access.
   * @param access The verified access.
   * @param session The session of the transaction.
   * @param record The recorder of the events of the transaction.
   * @param current The payments of the ledger as the transaction read them.
   * @param nowMs The current instant.
   * @returns The payments as they are after.
   */
  settle(holder: ScopeHolder, access: GroupAccess, session: ClientSession, record: (type: StoreEventType, id: ObjectId) => Promise<void>, current: readonly StoredPayment[], nowMs: number): Promise<StoredPayment[]>;
  /**
   * The payments of a ledger inside a transaction or outside it.
   *
   * @param holder The holder of the verified access.
   * @param access The verified access.
   * @param ledgerId The ledger.
   * @param session The session of the transaction, none for a plain read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the ledger holds more payments than the limit (it cannot happen: the state is not trusted and nothing is decided on it).
   */
  ledgerOf(holder: ScopeHolder, access: GroupAccess, ledgerId: string, session?: ClientSession): Promise<StoredPayment[]>;
  /**
   * Turns the holds of a ledger that ran out into `expired` (in a transaction of its own), when the indexes of the events allow it; when they do not, nothing is written and the reads show the holds as run out all the same.
   *
   * @param holder The holder of the verified access.
   * @param access The verified access.
   * @param placeId The place of the ledger.
   * @param ledgerId The ledger.
   */
  expireLedger(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, ledgerId: string): Promise<void>;
}

/**
 * Builds the lazy expiry of the holds.
 *
 * @param deps The collaborators.
 */
export function createSettler(deps: SettlerDeps): Settler {
  const { payments, transactions } = deps;

  const settle: Settler['settle'] = async (holder, access, session, record, current, nowMs) => {
    const now = new Date(nowMs);
    const settled: StoredPayment[] = [];
    for (const payment of current) {
      if (isStale(payment, nowMs)) {
        await payments.update(holder, access, payment.id, { status: 'expired' }, now, session);
        await record('tablePayment.released', payment.id);
        settled.push({ ...payment, status: 'expired', updatedAt: now });
      } else {
        settled.push(payment);
      }
    }
    return settled;
  };

  const ledgerOf: Settler['ledgerOf'] = async (holder, access, ledgerId, session) => {
    const found = await payments.ofLedger(holder, access, ledgerId, session);
    if (found.length > MAX_PAYMENTS_PER_BILL) {
      deps.logger.error('the ledger of a bill of a table holds more payments than the limit', { ledgerId });
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    return found;
  };

  const expireLedger: Settler['expireLedger'] = async (holder, access, placeId, ledgerId) => {
    if (!(await deps.eventIndexes.ensure(holder, access))) {
      return;
    }
    const nowMs = deps.now();
    const done = await transactions.run(holder, access, placeId, nowMs, async (session, record) => {
      await payments.bumpLedger(holder, access, ledgerId, new Date(nowMs), session);
      await settle(holder, access, session, record, await ledgerOf(holder, access, ledgerId, session), nowMs);
    });
    await transactions.tell(access, placeId, done.seq);
  };

  return { settle, ledgerOf, expireLedger };
}
