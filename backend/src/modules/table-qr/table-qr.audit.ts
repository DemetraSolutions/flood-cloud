import type { ObjectId } from 'mongodb';
import type { ActivityActor, ActivityLog, MetadataValue } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';

/** The events of the QR codes of the tables. */
export type TableQrAction = 'tableQrKey.created' | 'tableQrKey.rotated' | 'tableQr.tableRegenerated' | 'store.tableQrKey.fetched';

/**
 * Writes the security event of a QR key or of a table: the place is the resource, the key is told by its public identifier `kid`, and the extra metadata of the action is only what the catalog allows (never a secret, a code or a tag).
 *
 * @param activityLog The log.
 * @param event The action, who did it, the group and the place, the request, and the extra metadata (including `kid`).
 */
export async function auditTableQr(
  activityLog: ActivityLog,
  event: { readonly action: TableQrAction; readonly actor: ActivityActor; readonly groupId: ObjectId; readonly placeId: ObjectId; readonly client: ClientContext; readonly metadata: Readonly<Record<string, MetadataValue>> },
): Promise<void> {
  const { client } = event;
  await activityLog.record({
    category: 'security',
    action: event.action,
    outcome: 'success',
    actor: event.actor,
    groupId: event.groupId,
    resource: { type: 'place', id: event.placeId.toHexString() },
    requestId: client.requestId,
    ...(client.ip === null ? {} : { ip: client.ip }),
    metadata: { placeId: event.placeId.toHexString(), ...event.metadata },
  });
}
