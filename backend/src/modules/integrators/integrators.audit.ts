import type { ActivityActor, ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { Integrator, IntegratorGrant } from './integrators.types.ts';

/** The events of the registry of the integrators, written without a group (only the PSA reads them). */
export type IntegratorAction = 'integrator.created' | 'integrator.updated' | 'integrator.suspended' | 'integrator.reactivated' | 'integrator.revoked' | 'integrator.keyAdded' | 'integrator.keyRevoked';

/**
 * Writes the security event of an integrator: the integrator is recorded by its id and its name, a key by its public identifier `kid` and its end, never a key, an assertion or a token.
 *
 * @param activityLog The log.
 * @param event The action, the integrator, who did it, the request and the extra metadata of the action.
 */
export async function auditIntegrator(
  activityLog: ActivityLog,
  event: { readonly action: IntegratorAction; readonly integrator: Pick<Integrator, 'id' | 'name'>; readonly actor: ActivityActor; readonly client: ClientContext; readonly extra?: Readonly<Record<string, string | number | boolean>> },
): Promise<void> {
  const { client } = event;
  await activityLog.record({
    category: 'security',
    action: event.action,
    outcome: 'success',
    actor: event.actor,
    resource: { type: 'integrator', id: event.integrator.id.toHexString() },
    requestId: client.requestId,
    ...(client.ip === null ? {} : { ip: client.ip }),
    metadata: { name: event.integrator.name, ...event.extra },
  });
}

/**
 * Writes the security event of a grant of a group, with the group: its administrators and the PSA read it. It says whether the PSA or a dealer acted for the group.
 *
 * @param activityLog The log.
 * @param event The action, the grant as it is after the action, the name of the integrator, who did it, the request and, for an update, the names of the changed fields.
 */
export async function auditGrant(
  activityLog: ActivityLog,
  event: {
    readonly action: 'integratorGrant.created' | 'integratorGrant.updated' | 'integratorGrant.revoked' | 'integratorGrant.acknowledged';
    readonly grant: IntegratorGrant;
    readonly integratorName: string;
    readonly actor: ActivityActor;
    readonly client: ClientContext;
    readonly onBehalf: boolean;
    readonly fields?: readonly string[];
  },
): Promise<void> {
  const { client, grant } = event;
  await activityLog.record({
    category: 'security',
    action: event.action,
    outcome: 'success',
    actor: event.actor,
    groupId: grant.groupId,
    resource: { type: 'integratorGrant', id: grant.id.toHexString() },
    requestId: client.requestId,
    ...(client.ip === null ? {} : { ip: client.ip }),
    metadata:
      event.action === 'integratorGrant.acknowledged'
        ? { integratorId: grant.integratorId.toHexString(), integratorName: event.integratorName }
        : event.action === 'integratorGrant.revoked'
          ? { integratorId: grant.integratorId.toHexString(), integratorName: event.integratorName, onBehalf: event.onBehalf }
          : {
            integratorId: grant.integratorId.toHexString(),
            integratorName: event.integratorName,
            permissions: grant.permissions.join(','),
            placeCount: grant.placeIds === null ? 0 : grant.placeIds.length,
            onBehalf: event.onBehalf,
            ...(event.fields === undefined ? {} : { fields: event.fields.join(',') }),
          },
  });
}
