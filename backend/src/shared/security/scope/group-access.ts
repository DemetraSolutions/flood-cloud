import { ObjectId } from 'mongodb';
import type { Db } from 'mongodb';
import type { Request, RequestHandler, Response } from 'express';
import type { ClusterId } from '../../../config.ts';
import type { Databases } from '../../../db/databases.ts';
import { featuresOf } from '../../../modules/groups/features.ts';
import type { FeatureFlags } from '../../../modules/groups/features.ts';
import { AppError } from '../../http/errors.ts';
import { hasPermission } from '../rbac/policy.ts';
import type { PermissionDecisionHook } from '../rbac/require-permission.ts';
import { recallGroupRead } from './group-read.ts';
import type { GroupsRepository } from './groups.repository.ts';
import type { AuthPrincipal, ScopeHolder } from './principal.ts';

/** A group the caller was verified to reach. Only {@link requireGroupAccess}, {@link requireGroupAccesses}, {@link requireStoreGroupAccess}, {@link requireApiKeyGroupAccess} and {@link groupAccessFor} (for the integrations port alone) create one. */
export interface GroupAccess {
  readonly groupId: ObjectId;
  /** Cluster that holds the group's operational database, resolved from `groups.dataCluster`. */
  readonly clusterId: ClusterId;
  /** True when the caller is PSA or D, whose access to a group is audited. */
  readonly crossGroup: boolean;
  /** The features of the group, read in the same query as its state; a route that declares a `feature` is refused when it is off. */
  readonly features: FeatureFlags;
}

const GROUP_ID_PATTERN = /^[0-9a-f]{24}$/;

/** Every access issued by {@link requireGroupAccess}, {@link requireGroupAccesses}, {@link requireStoreGroupAccess}, {@link requireApiKeyGroupAccess} and {@link groupAccessFor}; {@link groupDatabaseFor} accepts nothing else. */
const issued = new WeakSet<GroupAccess>();

/** The outcome of the perimeter check: who may reach which group, before the cluster is known. */
interface Perimeter {
  readonly groupId: ObjectId;
  readonly crossGroup: boolean;
}

/** Checks a raw group id against the caller's perimeter; `null` when malformed or outside it. */
function checkPerimeter(principal: ScopeHolder, rawGroupId: string): Perimeter | null {
  if (typeof rawGroupId !== 'string' || !GROUP_ID_PATTERN.test(rawGroupId)) {
    return null;
  }
  const { scope } = principal;
  let crossGroup: boolean;
  switch (scope.kind) {
    case 'platform':
      crossGroup = true;
      break;
    case 'dealer':
      if (!scope.groupIds.has(rawGroupId)) {
        return null;
      }
      crossGroup = true;
      break;
    case 'group':
    case 'companies':
    case 'places':
    case 'store':
      if (scope.groupId.toHexString() !== rawGroupId) {
        return null;
      }
      crossGroup = false;
      break;
    case 'none':
      return null;
  }
  return { groupId: ObjectId.createFromHexString(rawGroupId), crossGroup };
}

/** Issues a verified access for a perimeter, the cluster and the features of the group. */
function issueGroupAccess(perimeter: Perimeter, clusterId: ClusterId, features: FeatureFlags): GroupAccess {
  const access: GroupAccess = Object.freeze({ ...perimeter, clusterId, features });
  issued.add(access);
  return access;
}

/** A PSA or D access to a group, as reported to the audit. */
export interface CrossGroupAccessEvent {
  readonly principal: AuthPrincipal;
  readonly groupId: ObjectId;
  readonly req: Request;
  /** Whether the permission check passed: a denied request (403) is an attempt, not an access. */
  readonly granted: boolean;
}

/** Called for every PSA or D request to a group, after the permission check; step 2C connects it to the activity log. */
export type CrossGroupAccessHandler = (event: CrossGroupAccessEvent) => void | Promise<void>;

/** What a group route needs from the application. */
export interface GroupAccessDeps {
  /** Group existence and state. */
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  /** Audit callback for PSA and D. */
  readonly onCrossGroupAccess: CrossGroupAccessHandler;
}

/**
 * Verifies a raw group id against the principal's scope and against `common.groups`, and issues the access to it: the one step both {@link requireGroupAccess} (the group of the
 * path) and {@link requireGroupAccesses} (the groups of a body) go through, so a group is never reached by a rule of its own. Not exported: an access is issued only by those two middleware, by {@link requireStoreGroupAccess} and {@link requireApiKeyGroupAccess} (for the routes only a store or a public key may call) and by {@link groupAccessFor} (for the integrations port, which receives a group id the route already verified).
 *
 * @param groups Group lookup.
 * @param principal The caller.
 * @param rawGroupId The id as the client sent it (any string).
 * @param res The response of the request, when the caller is a middleware of a single group: the state of the group the authentication of this same request has just read is then used instead of a
 * second read, only when it is the state of exactly this group (`recallGroupRead`); every rule below applies to it unchanged. Without it, and for any other group, the group is read here.
 * @returns The access, or `null` when the id is malformed, outside the perimeter, missing, or the group is suspended or trashed and the caller is not a PSA.
 */
async function resolveGroupAccess(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>, principal: ScopeHolder, rawGroupId: string, res?: Response): Promise<GroupAccess | null> {
  const perimeter = checkPerimeter(principal, rawGroupId);
  if (perimeter === null) {
    return null;
  }
  const recalled = res === undefined ? undefined : recallGroupRead(res, perimeter.groupId);
  const found = recalled === undefined ? await groups.findAccess(perimeter.groupId) : recalled;
  if (found === null || (found.availability === 'unavailable' && principal.scope.kind !== 'platform')) {
    return null;
  }
  // The cluster is resolved only now: a suspended or trashed group is already a uniform 404 for non-PSA,
  // whatever its (possibly broken) dataCluster says.
  return issueGroupAccess(perimeter, groups.resolveCluster(found.group), featuresOf(found.group.settings));
}

/**
 * Middleware for routes with a `:groupId` path parameter (the route builder mounts it for routes
 * declaring `group: true`). It verifies the group against the principal's scope and against
 * `common.groups`: a group that does not exist is `404` for everybody; a suspended or trashed
 * group is reachable only by PSA and `404` for everybody else. A group declared on a cluster that is not
 * configured fails with `UnknownClusterError` (`503`). The result, which carries the group's cluster and
 * features, goes in `res.locals.groupAccess`.
 *
 * @param groups Group lookup.
 * @param callerOf Where the caller is: the backoffice user in `res.locals.auth` by default; the route builder passes the store principal of `res.locals.store` for the requests authenticated with a store key.
 * @returns The handler: `401 UNAUTHENTICATED` without a caller, `404 NOT_FOUND` otherwise when not reachable.
 */
export function requireGroupAccess(
  groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>,
  callerOf: (res: Response) => ScopeHolder | undefined = (res) => res.locals.auth,
): RequestHandler {
  return async (req, res, next) => {
    const principal = callerOf(res);
    if (principal === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    const access = await resolveGroupAccess(groups, principal, req.params['groupId'] as string, res);
    if (access === null) {
      throw new AppError('NOT_FOUND');
    }
    res.locals.groupAccess = access;
    next();
  };
}

/**
 * The same verification as {@link requireGroupAccess}, for a caller that is not a route: a port of the core that receives the group id as data (the integrations module gives the id of the path and the
 * principal it authenticated) and must redo the perimeter itself. Same rules: a malformed id, one outside the perimeter, a missing group, and a suspended or trashed one for a caller that is not a PSA are all `null`.
 * The access it issues is a real one ({@link groupDatabaseFor} accepts it). It does not report the access of a PSA or a dealer to the audit: the route that called the port has already done it.
 *
 * @param groups Group lookup.
 * @param principal The authenticated caller.
 * @param rawGroupId The id as the client sent it (any string).
 * @returns The access, or `null` when the group is not reachable.
 * @throws {UnknownClusterError} If the cluster declared by the group is not configured.
 */
export function groupAccessFor(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>, principal: ScopeHolder, rawGroupId: string): Promise<GroupAccess | null> {
  return resolveGroupAccess(groups, principal, rawGroupId);
}

/**
 * Middleware of the routes only the server of a point of sale calls (`auth: { kind: 'store' }`), which have no `:groupId`: it issues the access to the one group the store key belongs to
 * (the group of the principal, never a value of the client), checked against `common.groups` like the group of a path. The result goes in `res.locals.groupAccess`.
 *
 * @param groups Group lookup.
 * @returns The handler: `401 UNAUTHENTICATED` without a store principal, `404 NOT_FOUND` when the group is no longer reachable (it disappeared since the key was authenticated).
 */
export function requireStoreGroupAccess(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>): RequestHandler {
  return async (_req, res, next) => {
    const store = res.locals.store;
    if (store === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    const access = await resolveGroupAccess(groups, store, store.groupId.toHexString(), res);
    if (access === null) {
      throw new AppError('NOT_FOUND');
    }
    res.locals.groupAccess = access;
    next();
  };
}

/**
 * Middleware of the routes of the public surface that read the group database (`auth: { kind: 'apiKey', group: true }`), which have no `:groupId`: it issues the access to the one group the API key belongs to (the group
 * of the principal, which the authentication verified, never a value of the client), checked against `common.groups` like the group of a path. The result goes in `res.locals.groupAccess`.
 *
 * @param groups Group lookup.
 * @returns The handler: `401 UNAUTHENTICATED` without an API key principal, `404 NOT_FOUND` when the group is no longer reachable.
 */
export function requireApiKeyGroupAccess(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>): RequestHandler {
  return async (_req, res, next) => {
    const key = res.locals.apiKey;
    if (key === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    const access = await resolveGroupAccess(groups, { scope: { kind: 'group', groupId: key.groupId } }, key.groupId.toHexString(), res);
    if (access === null) {
      throw new AppError('NOT_FOUND');
    }
    res.locals.groupAccess = access;
    next();
  };
}

/**
 * Middleware of a platform route that acts on several groups named in the body (the bulk restore of the groups from the trash): every id is verified like the group of a path
 * (perimeter, existence, state: a suspended or trashed group is reachable by a PSA only), and the accesses go in `res.locals.groupAccesses` by hexadecimal id, `null` for a group the
 * caller cannot reach (which the service reports as not found, never telling it from one that does not exist). It must run after the body is validated and after the permission check
 * of the route. Every access it issues to a PSA or a dealer is reported to the audit, like the one of a `:groupId` route (the permission is already granted).
 *
 * @param groups Group lookup.
 * @param idsOf Reads the validated ids of the request (at most a hundred: one lookup each).
 * @param onCrossGroupAccess Audit callback, called for every access issued to a PSA or a dealer.
 * @returns The handler: `401 UNAUTHENTICATED` without a caller.
 */
export function requireGroupAccesses(groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>, idsOf: (res: Response) => readonly ObjectId[], onCrossGroupAccess: CrossGroupAccessHandler): RequestHandler {
  return async (req, res, next) => {
    const principal = res.locals.auth;
    if (principal === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    const accesses = new Map<string, GroupAccess | null>();
    for (const id of idsOf(res)) {
      const hex = id.toHexString();
      if (!accesses.has(hex)) {
        const access = await resolveGroupAccess(groups, principal, hex);
        accesses.set(hex, access);
        if (access?.crossGroup === true) {
          await onCrossGroupAccess({ principal, groupId: access.groupId, req, granted: true });
        }
      }
    }
    res.locals.groupAccesses = accesses;
    next();
  };
}

/**
 * Builds the permission-decision hook that reports PSA and D requests to the audit callback. If the
 * callback fails the request fails too (no unaudited cross-group access).
 *
 * @param onCrossGroupAccess Audit callback.
 */
export function reportCrossGroupAccess(onCrossGroupAccess: CrossGroupAccessHandler): PermissionDecisionHook {
  return async (principal, granted, req, res) => {
    const access = res.locals.groupAccess;
    if (access?.crossGroup === true) {
      await onCrossGroupAccess({ principal, groupId: access.groupId, req, granted });
    }
  };
}

/**
 * Checks that an access was issued by {@link requireGroupAccess}, {@link requireGroupAccesses} or {@link requireStoreGroupAccess} and belongs to the principal.
 *
 * @param principal The authenticated caller.
 * @param access A group access.
 * @throws {Error} If the access was not issued by {@link requireGroupAccess}, {@link requireGroupAccesses} or {@link requireStoreGroupAccess} or does not belong to the principal.
 */
export function assertVerifiedGroupAccess(principal: ScopeHolder, access: GroupAccess): void {
  if (!issued.has(access) || checkPerimeter(principal, access.groupId.toHexString()) === null) {
    throw new Error('Group database requested without a verified group access');
  }
}

/**
 * Opens the database of a group. The only inputs are a principal and an access issued by
 * {@link requireGroupAccess}, {@link requireGroupAccesses} or {@link requireStoreGroupAccess}; the access is checked again against the
 * principal, and the database is opened on the cluster the access carries.
 *
 * @param principal The authenticated caller.
 * @param access A verified group access.
 * @param databases Database accessor.
 * @returns The group's database.
 * @throws {Error} If the access was not issued by {@link requireGroupAccess}, {@link requireGroupAccesses} or {@link requireStoreGroupAccess} or does not belong to the principal.
 * @throws {UnknownClusterError} If the access's cluster is not configured.
 */
export function groupDatabaseFor(principal: ScopeHolder, access: GroupAccess, databases: Databases): Db {
  assertVerifiedGroupAccess(principal, access);
  return databases.group(access.groupId, access.clusterId);
}

/** The accesses issued to create a group, with the user they were issued to: {@link groupCreationDatabase} accepts nothing else. */
const creations = new WeakMap<GroupAccess, ObjectId>();

/**
 * Issues the access to a group that does not exist yet, for the onboarding of a new customer (`doc/Tasks.md` area 8). The id is generated here (never taken from the
 * client), the group is on the cluster of the common database (D-25: the transaction that creates it spans the common and the group database, so there is no choice of cluster),
 * and only a caller who holds `groups:create` gets one. It is **not** an access {@link groupDatabaseFor} accepts: it opens the group database only through
 * {@link groupCreationDatabase}, for the user it was issued to, so it can never be used to write into a group that exists.
 *
 * @param principal The authenticated caller.
 * @param databases Database accessor (for the cluster of the common database).
 * @returns The access, with a new group id.
 * @throws {Error} If the caller does not hold `groups:create` (a bug: the route has already required it).
 */
export function issueGroupCreationAccess(principal: AuthPrincipal, databases: Pick<Databases, 'commonCluster'>): GroupAccess {
  if (!hasPermission(principal, 'groups:create')) {
    throw new Error('Group creation access requested without the permission to create groups');
  }
  const access: GroupAccess = Object.freeze({ groupId: new ObjectId(), clusterId: databases.commonCluster, crossGroup: true, features: featuresOf(undefined) });
  creations.set(access, principal.userId);
  return access;
}

/**
 * Checks that an access is a creation access issued to this caller (see {@link issueGroupCreationAccess}): every write that depends on the new group
 * (its database, its administrator) asks for it first, so none can be aimed at a group that exists.
 *
 * @param principal The authenticated caller the access was issued to.
 * @param access The creation access.
 * @throws {Error} If the access is not a creation access or was issued to another user.
 */
export function assertGroupCreationAccess(principal: AuthPrincipal, access: GroupAccess): void {
  const owner = creations.get(access);
  if (owner === undefined || !owner.equals(principal.userId)) {
    throw new Error('Group database requested without a group creation access');
  }
}

/**
 * Opens the database of a group being created, with an access from {@link issueGroupCreationAccess}.
 *
 * @param principal The authenticated caller the access was issued to.
 * @param access The creation access.
 * @param databases Database accessor.
 * @returns The group's database, on the cluster of the common database.
 * @throws {Error} If the access is not a creation access, was issued to another user, or is not on the cluster of the common database.
 */
export function groupCreationDatabase(principal: AuthPrincipal, access: GroupAccess, databases: Databases): Db {
  assertGroupCreationAccess(principal, access);
  if (access.clusterId !== databases.commonCluster) {
    throw new Error('Group database requested without a group creation access');
  }
  return databases.group(access.groupId, access.clusterId);
}
