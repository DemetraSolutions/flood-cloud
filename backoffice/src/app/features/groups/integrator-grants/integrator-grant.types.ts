import { IntegratorActor, IntegratorPermission } from '../../integrators/integrator.types';

/** Who did something on a grant, and whether Flood or a dealer acted on behalf of the customer. */
export interface GrantActor extends IntegratorActor {
  readonly onBehalf: boolean;
}

/** Statuses of a grant: a revoked one stays in the history. */
export const GRANT_STATUSES = ['active', 'revoked'] as const;
/** The status of a grant. */
export type GrantStatus = (typeof GRANT_STATUSES)[number];

/** Whether a value of the URL or a select is a status of a grant. */
export function isGrantStatus(value: unknown): value is GrantStatus {
  return (GRANT_STATUSES as readonly unknown[]).includes(value);
}

/** What a group granted to an integrator (`/v1/groups/{groupId}/integrator-grants`). */
export interface IntegratorGrant {
  readonly id: string;
  readonly integratorId: string;
  readonly integratorName: string;
  readonly permissions: readonly IntegratorPermission[];
  /** The places the grant is limited to; `null` means every place of the group, also future ones. */
  readonly placeIds: readonly string[] | null;
  readonly status: GrantStatus;
  readonly grantedBy: GrantActor;
  readonly grantedAt: string;
  readonly updatedAt: string;
  readonly updatedBy: GrantActor;
  readonly revokedAt: string | null;
  readonly revokedBy: GrantActor | null;
  /** When the administrator of the group saw a change made on its behalf; `null` when not yet. */
  readonly acknowledgedAt: string | null;
}

/** An integrator a group can choose (`available-integrators`): never keys, contact or limits. */
export interface AvailableIntegrator {
  readonly id: string;
  readonly name: string;
  readonly legalName: string;
  readonly maxPermissions: readonly IntegratorPermission[];
  readonly termsVersion: string;
}

/** The roles that act on behalf of a group: they must give their password and the SA is told. */
export function actsOnBehalf(role: string | undefined): boolean {
  return role === 'PSA' || role === 'D';
}

/**
 * Whether a grant was created, changed or revoked on behalf of the customer and the
 * administrator of the group has not seen it yet.
 */
export function awaitsAcknowledgement(grant: IntegratorGrant): boolean {
  return (
    grant.acknowledgedAt === null &&
    (grant.grantedBy.onBehalf || grant.updatedBy.onBehalf || grant.revokedBy?.onBehalf === true)
  );
}
