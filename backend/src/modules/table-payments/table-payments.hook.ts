import type { ObjectId } from 'mongodb';
import type { IntegratorAccessHook } from '../integrators/integrators.hooks.ts';
import type { TablePaymentRefsRepository } from './table-payments.repository.ts';
import type { HeldReleaser } from './table-payments.release.ts';

/** How many groups one page of the walk over the groups of the map has. */
const GROUPS_PER_PAGE = 100;

/** Collaborators of {@link createTablePaymentsAccessHook}. */
export interface TablePaymentsAccessHookDeps {
  readonly refs: Pick<TablePaymentRefsRepository, 'groupsOf'>;
  readonly release: HeldReleaser;
}

/**
 * The hook of the platform integrators that releases the payment holds: when an integrator is suspended, revoked or narrowed, or a group revokes or narrows its grant, or the PSA switches the partner API off, the holds that integrator opened (in the group, or in every group) are released at once with their events, so no table stays blocked by an
 * integrator that can no longer finish what it began. The payments that were **confirmed** are not touched: the money was collected, and they reach the till all the same. A narrowing releases every hold of the integrator in the group, not only the ones that depend on what was taken away: the integrator makes them again if it may.
 * Every operation is idempotent (it releases what is still `held`), as the hook must be.
 *
 * @param deps The map of the payments (to find the groups) and the release of the holds.
 * @returns The hook.
 */
export function createTablePaymentsAccessHook(deps: TablePaymentsAccessHookDeps): IntegratorAccessHook {
  /** Every group where the integrator (or any integrator, for `null`) has payments, a page at a time. */
  const everywhere = async (integratorId: ObjectId | null): Promise<void> => {
    let after: ObjectId | null = null;
    for (let page = await deps.refs.groupsOf(integratorId, after, GROUPS_PER_PAGE); page.length > 0; page = await deps.refs.groupsOf(integratorId, after, GROUPS_PER_PAGE)) {
      for (const groupId of page) {
        await deps.release(groupId, integratorId);
      }
      after = page[page.length - 1]!;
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
