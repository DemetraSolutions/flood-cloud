import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';
import type { TablePaymentsRepository } from './table-payments.repository.ts';
import { createPaymentTransactions } from './table-payments.tx.ts';
import type { PaymentTransactions } from './table-payments.tx.ts';

/** Collaborators of {@link createHeldReleaser}. */
export interface HeldReleaserDeps {
  readonly databases: Databases;
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  readonly payments: TablePaymentsRepository;
  readonly announcer: Pick<StoreEventsService, 'announce'>;
  readonly eventIndexes: KeyIndexGuard;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** The transactions of the group; defaults to the real ones over `databases` (tests give their own). */
  readonly transactions?: PaymentTransactions;
}

/** Releases the holds of an integrator (or of all of them) in a group, and in one point of sale only when `placeId` is given. */
export type HeldReleaser = (groupId: ObjectId, integratorId: ObjectId | null, placeId?: ObjectId) => Promise<void>;

/** How many holds one read of the release returns. */
const BATCH = 50;

/**
 * Builds the release of the holds still `held` of an integrator (all of them when `integratorId` is `null`) in a group, or in one point of sale of it: what happens when the access of an integrator ends, or when the server of a point of sale withdraws its capability. Each hold is released in a transaction of its own that locks the ledger, writes the event `tablePayment.released` and rings the bell after the commit.
 * Idempotent: it works on what is still `held`; a group that is gone is skipped.
 *
 * @param deps The collaborators.
 * @returns The release; it throws `SERVICE_UNAVAILABLE` when the indexes of the events are not there.
 */
export function createHeldReleaser(deps: HeldReleaserDeps): HeldReleaser {
  const transactions = deps.transactions ?? createPaymentTransactions(deps.databases, deps.announcer);
  const { payments } = deps;
  return async (groupId, integratorId, placeId) => {
    const holder = { scope: { kind: 'group' as const, groupId } };
    const access = await groupAccessFor(deps.groups, holder, groupId.toHexString());
    if (access === null) {
      return;
    }
    if (!(await deps.eventIndexes.ensure(holder, access))) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    for (let held = await payments.heldOf(holder, access, integratorId, BATCH, placeId); held.length > 0; held = await payments.heldOf(holder, access, integratorId, BATCH, placeId)) {
      for (const payment of held) {
        const nowMs = deps.now();
        const now = new Date(nowMs);
        const done = await transactions.run(holder, access, payment.placeId, nowMs, async (session, record) => {
          await payments.bumpLedger(holder, access, payment.ledgerId, now, session);
          const current = await payments.findOne(holder, access, payment.id, payment.integratorId, session);
          if (current !== null && current.status === 'held') {
            await payments.update(holder, access, payment.id, { status: 'released' }, now, session);
            await record('tablePayment.released', payment.id);
          }
        });
        await transactions.tell(access, payment.placeId, done.seq);
      }
    }
  };
}
