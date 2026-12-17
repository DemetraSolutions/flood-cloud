import type { ObjectId } from 'mongodb';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { HeldReleaser } from './table-payments.release.ts';
import type { TablePaymentsRepository } from './table-payments.repository.ts';

/** Collaborators of {@link createPlaceGateCloser}. */
export interface PlaceGateCloserDeps {
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  readonly payments: Pick<TablePaymentsRepository, 'closeGate'>;
  readonly release: HeldReleaser;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** What happens to the payments of a point of sale when its store key ends (revoked, replaced or the place leaves): never rejects. */
export type PlaceGateCloser = (groupId: ObjectId, placeId: ObjectId) => Promise<void>;

/**
 * Builds the closing of the payments of a point of sale whose store key ended: the gate that decides the holds is closed (so no hold passes it, whatever the key that declared the capability), and the holds of the place still `held` are released with their events. The payments that were
 * confirmed are not touched: the money is collected and the next server of the place reads them. Best effort, as the closing of the streams: a failure is logged (the name of the error only) and never rejects, because the revocation is already committed and the bound capability does not count for any other key anyway.
 *
 * @param deps The collaborators.
 */
export function createPlaceGateCloser(deps: PlaceGateCloserDeps): PlaceGateCloser {
  return async (groupId, placeId) => {
    try {
      const holder = { scope: { kind: 'group' as const, groupId } };
      const access = await groupAccessFor(deps.groups, holder, groupId.toHexString());
      if (access === null) {
        return;
      }
      await deps.payments.closeGate(holder, access, placeId, new Date(deps.now()));
      await deps.release(groupId, null, placeId);
    } catch (error) {
      deps.logger.error('the payments of a point of sale whose store key ended could not be closed', { placeId: placeId.toHexString(), errorName: String((error as { readonly name?: unknown } | null)?.name) });
    }
  };
}
