import type { ObjectId } from 'mongodb';
import type { GroupAccess } from '../security/scope/group-access.ts';
import { groupAccessFor } from '../security/scope/group-access.ts';
import type { GroupsRepository } from '../security/scope/groups.repository.ts';
import type { ScopeHolder } from '../security/scope/principal.ts';

/**
 * The access to the database of a group for a background job, issued by the same verification the routes use ({@link groupAccessFor}): a job runs with the caller that {@link groupJobCaller} builds, whose scope is its own group alone, so the perimeter check cannot reach another group.
 * The job was created by a request that had already verified the user, the permission and the group; this only turns the group id of its pointer into the access the repositories need.
 *
 * @param groups The group lookup.
 * @param principal The caller of the job (the scope of its group).
 * @param groupId The group of the job.
 * @returns The access, or `null` when the group is missing, suspended or in the trash (the job waits or ends, its caller decides).
 */
export function accessOfJob(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>, principal: ScopeHolder, groupId: ObjectId): Promise<GroupAccess | null> {
  return groupAccessFor(groups, principal, groupId.toHexString());
}

/**
 * The caller a background job acts as: the scope of the one group the job belongs to, exactly what an API key of that group has. A job never holds a user: the author of the job is written in the job (and in the movements it writes) as data, and the group access is
 * verified again against `common.groups` before every run, so a suspended or trashed group stops its jobs.
 *
 * @param groupId The group of the job, read from the job document that was created from a verified access.
 */
export function groupJobCaller(groupId: ObjectId): ScopeHolder {
  return { scope: { kind: 'group', groupId } };
}
