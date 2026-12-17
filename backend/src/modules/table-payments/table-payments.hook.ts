import type { ObjectId } from 'mongodb';
import type { Logger } from '../../shared/logging/logger.ts';
import type { IntegratorAccessHook } from '../integrators/integrators.hooks.ts';
import type { TablePaymentRefsRepository } from './table-payments.repository.ts';
import type { HeldReleaser } from './table-payments.release.ts';
import { GRACE_MS, HOLD_MS } from './table-payments.types.ts';

/** Extra time on top of the life of a hold and its grace, for the clocks of the instances and the writes in flight: 5 minutes. */
const WINDOW_MARGIN_MS = 5 * 60_000;

/** How far back the release for every integrator looks: a hold, the grace after it and a margin. A payment made earlier cannot be held any more. */
export const RELEASE_WINDOW_MS = HOLD_MS + GRACE_MS + WINDOW_MARGIN_MS;

/** How many groups one page of the walk over the groups of the map has. */
const GROUPS_PER_PAGE = 100;

/** Collaborators of {@link createTablePaymentsAccessHook}. */
export interface TablePaymentsAccessHookDeps {
  readonly refs: Pick<TablePaymentRefsRepository, 'groupsOf'>;
  readonly release: HeldReleaser;
  /** Where a group that could not be released is reported (the name of the error only, never its message). */
  readonly logger: Pick<Logger, 'error'>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * The hook of the platform integrators that releases the payment holds: when an integrator is suspended, revoked or narrowed, or a group revokes or narrows its grant, or the PSA switches the partner API off, the holds that integrator opened (in the group, or in every group) are released at once with their events, so no table stays blocked by an
 * integrator that can no longer finish what it began. The payments that were **confirmed** are not touched: the money was collected, and they reach the till all the same. A narrowing releases every hold of the integrator in the group, not only the ones that depend on what was taken away: the integrator makes them again if it may.
 * When the release walks over many groups, a group that fails is logged (the group and the name of the error) and the walk goes on with the others; at the end an `AggregateError` tells the caller that some groups were not released (the access was already saved: the hook is idempotent and can be run again).
 * Every operation is idempotent (it releases what is still `held`), as the hook must be.
 *
 * @param deps The map of the payments (to find the groups) and the release of the holds.
 * @returns The hook.
 */
export function createTablePaymentsAccessHook(deps: TablePaymentsAccessHookDeps): IntegratorAccessHook {
  /** Every group where the integrator (or any integrator, for `null`) has payments, a page at a time. */
  const everywhere = async (integratorId: ObjectId | null): Promise<void> => {
    const failures: unknown[] = [];
    // For one integrator every group it ever paid in; for all of them (the kill switch) only the groups with payments made within the life of a hold and its grace.
    const since = integratorId === null ? new Date(deps.now() - RELEASE_WINDOW_MS) : undefined;
    let after: ObjectId | null = null;
    for (let page = await deps.refs.groupsOf(integratorId, after, GROUPS_PER_PAGE, since); page.length > 0; page = await deps.refs.groupsOf(integratorId, after, GROUPS_PER_PAGE, since)) {
      for (const groupId of page) {
        try {
          await deps.release(groupId, integratorId);
        } catch (error) {
          failures.push(error);
          deps.logger.error('the payment holds of a group could not be released', { groupId: groupId.toHexString(), errorName: error instanceof Error ? error.name : typeof error });
        }
      }
      after = page[page.length - 1]!;
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, 'the payment holds of some groups could not be released');
    }
  };
  return {
    integratorSuspended: everywhere,
    integratorRevoked: everywhere,
    integratorNarrowed: everywhere,
    grantRevoked: (grant) => deps.release(grant.groupId, grant.integratorId),
    grantNarrowed: (grant) => deps.release(grant.groupId, grant.integratorId),
    partnerApiDisabled: () => everywhere(null),
  };
}
