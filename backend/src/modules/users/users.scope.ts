import type { Document, Filter, ObjectId } from 'mongodb';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { usersScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';
import { GROUP_ROLES } from './users.schemas.ts';

/** The roles of the users a group holds in `common.users`: the group roles, and no role at all (a user without a `role` counts as an employee, as in the legacy). */
export const GROUP_ROLE_FILTER: ReadonlyArray<string | null> = Object.freeze([...GROUP_ROLES, null]);

/**
 * The users of a group the caller sees: the perimeter of his role and scope, in the group and of a group role. The scope of the list of the users of a group and of its search.
 *
 * @param principal The authenticated caller.
 * @param groupId The verified group.
 */
export function groupUsersScope(principal: AuthPrincipal, groupId: ObjectId): Filter<Document> {
  return withScope(usersScopeFilter(principal), { groupId, role: { $in: [...GROUP_ROLE_FILTER] } });
}
