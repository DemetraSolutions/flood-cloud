import { hasWholeCeiling, isAlwaysGranted } from './effective-permissions.ts';
import type { ReadOnlySet } from '../frozen.ts';
import type { ObjectId } from 'mongodb';
import type { AuthPrincipal, UserScopeView } from '../scope/principal.ts';
import { CORE_MODULES, DATA_ONLY_FLAGS, EMPTY_MATRIX, WHOLE_CEILING_EXCLUDED_MODULES, defaultMatrix, flagsOf, matricesEqual } from './permission-matrix.ts';
import type { PermissionMatrix } from './permission-matrix.ts';
import type { Permission } from './permissions.ts';
import { ceilingOf, hasPermission, manageableRoles } from './policy.ts';

/**
 * A user as seen by the anti-escalation rules: identity, perimeter, the stored permission matrix
 * (the unit of what may be granted) and the effective permissions it produces.
 */
export interface UserChangeView extends UserScopeView {
  /** Normalized legacy matrix, non-core modules and `status` included. */
  readonly matrix: PermissionMatrix;
  /** Effective permissions of the user (role ceiling intersected with the matrix). */
  readonly permissions: ReadOnlySet<Permission>;
}

/** A rule broken by a user creation or change. */
export type UserChangeViolation = 'selfChange' | 'roleNotManageable' | 'outOfScope' | 'permissionNotHeld' | 'cannotManagePermissions';

const sameId = (a: ObjectId, b: ObjectId): boolean => a.equals(b);

/** The permissions of the modules the PSA and the dealers never exercise (see {@link WHOLE_CEILING_EXCLUDED_MODULES}), though they administer the users that do: the CRM. */
const EXCLUDED_PERMISSIONS: ReadonlySet<Permission> = new Set(WHOLE_CEILING_EXCLUDED_MODULES.flatMap((name) => [...CORE_MODULES[name]!.read, ...CORE_MODULES[name]!.write]));

/**
 * Whether an actor may lock out (disable, trash, delete, reset the password of) a user who holds a permission: he holds it ({@link hasPermission}), or he is a PSA or a dealer (the whole ceiling, D-10) and the permission belongs to a module outside their ceiling.
 * Without the second case nobody could disable, trash or delete a group administrator that has the CRM: the platform administrators set up the users, they do not read the customers.
 */
function mayRemove(actor: AuthPrincipal, permission: Permission): boolean {
  return hasPermission(actor, permission) || (hasWholeCeiling(actor.role) && EXCLUDED_PERMISSIONS.has(permission));
}

/**
 * Whether an actor may give a permission to a user. He holds it ({@link hasPermission}); or he is a PSA or a dealer and the permission belongs to a module outside their ceiling (the CRM), and then only with the creation of a group administrator (`creatingSa`: the role default, which includes
 * `crm.r` and `crm.w`). They may never give the CRM to a company or place administrator, nor add it to a user that exists.
 */
function mayGrant(actor: AuthPrincipal, permission: Permission, creatingSa: boolean): boolean {
  return hasPermission(actor, permission) || (creatingSa && hasWholeCeiling(actor.role) && EXCLUDED_PERMISSIONS.has(permission));
}

/** Whether a flag of the matrix may be turned on by an actor: the flags he holds, and for the PSA and the dealers (who hold no flag of the CRM) only `crm.r` and `crm.w` of a group administrator being created. */
function mayTurnOn(actor: AuthPrincipal, module: string, flag: 'r' | 'w', creatingSa: boolean): boolean {
  if (hasWholeCeiling(actor.role) && WHOLE_CEILING_EXCLUDED_MODULES.includes(module)) {
    return creatingSa;
  }
  return actorHolds(actor, module, flag);
}

const isSubset = (ids: readonly ObjectId[], allowed: readonly ObjectId[]): boolean =>
  ids.length > 0 && ids.every((id) => allowed.some((candidate) => sameId(id, candidate)));

/**
 * Whether a target sits inside the actor's perimeter (the rank is checked elsewhere). A CA manages
 * CA through their companies, and PA and E through their places (the legacy company of a PA is ignored).
 */
function insidePerimeter(actor: AuthPrincipal, target: UserScopeView): boolean {
  const { scope } = actor;
  switch (scope.kind) {
    case 'platform':
      return true;
    case 'dealer':
      return target.groupId !== null && scope.groupIds.has(target.groupId.toHexString());
    case 'group':
      return target.groupId !== null && sameId(target.groupId, scope.groupId);
    case 'companies':
      return (
        target.groupId !== null &&
        sameId(target.groupId, scope.groupId) &&
        (target.role === 'CA' ? isSubset(target.companyIds, scope.companyIds) : isSubset(target.placeIds, scope.placeIds))
      );
    case 'places':
      return target.groupId !== null && sameId(target.groupId, scope.groupId) && isSubset(target.placeIds, scope.placeIds);
    case 'none':
      return false;
  }
}

/** Rank problem, or else perimeter problem, of one target. */
function targetProblems(actor: AuthPrincipal, target: UserScopeView): UserChangeViolation[] {
  if (!manageableRoles(actor.role).includes(target.role)) {
    return ['roleNotManageable'];
  }
  return insidePerimeter(actor, target) ? [] : ['outOfScope'];
}

/**
 * Tells whether an actor may manage another user: the target is not the actor, its role is one
 * the actor's role manages, and it sits inside the actor's perimeter (a CA needs every company of a
 * CA target, and every place of a PA or E target, to be his own, and the target must have some).
 *
 * @param actor The authenticated caller.
 * @param target The user to manage.
 * @returns `true` when the actor may manage the target.
 */
export function canManageUser(actor: AuthPrincipal, target: UserScopeView): boolean {
  return !sameId(actor.userId, target.userId) && targetProblems(actor, target).length === 0;
}

/**
 * Whether the actor holds everything the target can do: every effective permission of the target
 * (the always-granted ones apart) is held by the actor, and, when the target manages other users'
 * permissions, so does the actor. Required before the actor can lock a user out or remove him
 * (reset his password, disable, trash or delete him): nobody can take down an account stronger than his own.
 *
 * @param actor The authenticated caller.
 * @param target The user as stored.
 * @returns `true` when the actor holds at least what the target holds.
 */
export function holdsEverythingOf(actor: AuthPrincipal, target: UserChangeView): boolean {
  const permissionsHeld = [...target.permissions].every((permission) => isAlwaysGranted(permission) || mayRemove(actor, permission));
  return permissionsHeld && (!target.matrix.status || actor.canManagePermissions);
}

/**
 * Whether the actor holds a flag of a module. PSA and D: every flag (D-10). Core modules: the corresponding effective
 * permissions the actor's role can have (`r` the read ones, `w` the write ones; at least one).
 * Other modules: the actor's own raw flag.
 */
function actorHolds(actor: AuthPrincipal, module: string, flag: 'r' | 'w'): boolean {
  // D-10: the PSA and the dealers hold every flag of the legacy matrix, the operational modules included.
  if (hasWholeCeiling(actor.role)) {
    return true;
  }
  if (!Object.hasOwn(CORE_MODULES, module)) {
    return flagsOf(actor.matrix, module)[flag];
  }
  const core = CORE_MODULES[module]!;
  // The `logs` module has no write permission at all: `needed` is empty and nobody hands the flag out.
  // Only what the actor's role can have counts: the `dealers:*` permissions ride on `groups` but belong to the PSA alone.
  const needed = (flag === 'r' ? core.read : core.write).filter((permission) => ceilingOf(actor.role).has(permission));
  if (DATA_ONLY_FLAGS.has(`${module}.${flag}`)) {
    // A flag of a core module that no permission follows (`stats.w`) is handed out by whoever holds it himself, like a flag of a module kept as data.
    return flagsOf(actor.matrix, module)[flag];
  }
  return needed.length > 0 && needed.every((permission) => hasPermission(actor, permission));
}

/** Names of the modules of two matrices. */
function moduleNames(...matrices: PermissionMatrix[]): string[] {
  return [...new Set(matrices.flatMap((matrix) => Object.keys(matrix.modules)))];
}

/**
 * The matrix a new user gets when nobody chose one: the default of the role limited to the flags the
 * actor holds, with `status` off. It is what a creator without `canManagePermissions` is allowed to give.
 *
 * @param actor The authenticated creator.
 * @param role Role of the new user.
 */
export function inheritedMatrix(actor: AuthPrincipal, role: UserScopeView['role']): PermissionMatrix {
  const base = defaultMatrix(role);
  const modules: Record<string, { r: boolean; w: boolean }> = Object.create(null) as Record<string, { r: boolean; w: boolean }>;
  for (const name of moduleNames(base)) {
    const flags = flagsOf(base, name);
    modules[name] = { r: flags.r && mayTurnOn(actor, name, 'r', role === 'SA'), w: flags.w && mayTurnOn(actor, name, 'w', role === 'SA') };
  }
  return { status: false, modules };
}

/**
 * Checks the creation (`before` is `null`) or the change of a user against the anti-escalation
 * rules and lists every violation.
 *
 * - Nobody changes himself (`selfChange`).
 * - Both the old and the new state must be manageable by the actor (rank and perimeter), so a user
 *   can neither be moved out of the actor's perimeter nor promoted beyond his rank.
 * - Effective permissions newly granted must be held by the actor (`permissionNotHeld`); the
 *   sessions of the user himself are not compared.
 * - Every matrix flag that turns on (core or not) must be held by the actor (`permissionNotHeld`);
 *   turning on `status` requires the actor to hold it (`cannotManagePermissions`).
 * - Changing the stored matrix (non-core modules and `status` included) requires
 *   `canManagePermissions`. A new user created by an actor without it gets the default matrix of the
 *   role limited to the actor's flags, and any other matrix is `cannotManagePermissions`.
 *
 * Constraint for the user area (area 3): the matrix is written only with targeted `$set` of
 * `permissions.<module>.r|w` and `permissions.status`, with modules from an allowlist, keeping the
 * rest of `permissions` (`apps.cash.*` included); `/v1` rejects with 422 any change to `apps`.
 *
 * @param actor The authenticated caller.
 * @param before The user as stored, or `null` for a creation.
 * @param after The user as it would be after the operation.
 * @returns The violations, empty when the operation is allowed.
 */
export function checkUserChange(actor: AuthPrincipal, before: UserChangeView | null, after: UserChangeView): UserChangeViolation[] {
  const violations = new Set<UserChangeViolation>();
  if (before !== null && sameId(before.userId, actor.userId)) {
    violations.add('selfChange');
  }
  for (const view of before === null ? [after] : [before, after]) {
    for (const problem of targetProblems(actor, view)) {
      violations.add(problem);
    }
  }

  const previous = before?.permissions;
  const granted = [...after.permissions].filter((permission) => !isAlwaysGranted(permission) && previous?.has(permission) !== true);
  const creatingSa = before === null && after.role === 'SA';
  if (granted.some((permission) => !mayGrant(actor, permission, creatingSa))) {
    violations.add('permissionNotHeld');
  }

  const beforeMatrix = before?.matrix ?? EMPTY_MATRIX;
  for (const name of moduleNames(beforeMatrix, after.matrix)) {
    for (const flag of ['r', 'w'] as const) {
      if (flagsOf(after.matrix, name)[flag] && !flagsOf(beforeMatrix, name)[flag] && !mayTurnOn(actor, name, flag, creatingSa)) {
        violations.add('permissionNotHeld');
      }
    }
  }
  if (after.matrix.status && !beforeMatrix.status && !actor.canManagePermissions) {
    violations.add('cannotManagePermissions');
  }
  if (!actor.canManagePermissions) {
    const allowed = before === null ? inheritedMatrix(actor, after.role) : before.matrix;
    if (!matricesEqual(allowed, after.matrix)) {
      violations.add('cannotManagePermissions');
    }
  }
  return [...violations];
}
