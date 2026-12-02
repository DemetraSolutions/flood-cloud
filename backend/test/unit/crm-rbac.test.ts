import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { effectivePermissions } from '../../src/shared/security/rbac/effective-permissions.ts';
import { CORE_MODULES, DATA_ONLY_FLAGS, LEGACY_MODULES, OPTIONAL_MODULES, WHOLE_CEILING_EXCLUDED_MODULES, defaultMatrix, flagsOf, normalizeMatrix } from '../../src/shared/security/rbac/permission-matrix.ts';
import type { Permission, Role } from '../../src/shared/security/rbac/permissions.ts';
import { ROLES } from '../../src/shared/security/rbac/permissions.ts';
import { ROLE_CEILING, hasPermission } from '../../src/shared/security/rbac/policy.ts';
import { checkUserChange, holdsEverythingOf, inheritedMatrix } from '../../src/shared/security/rbac/user-management.ts';
import type { UserChangeView } from '../../src/shared/security/rbac/user-management.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const g1 = fixtureId('group', 1);
const c1 = fixtureId('company', 1);
const p1 = fixtureId('place', 1);

const withCrm = (role: Role, crm: unknown, rest: Record<string, unknown> = {}): Record<string, unknown> => {
  const matrix = defaultMatrix(role);
  const legacy: Record<string, unknown> = { status: false };
  for (const [name, flags] of Object.entries(matrix.modules)) {
    legacy[name] = { r: flags.r, w: flags.w };
  }
  const { crm: _own, ...others } = legacy;
  return { ...others, ...(crm === undefined ? {} : { crm }), ...rest };
};
const has = (role: Role, legacy: unknown, permission: Permission): boolean => effectivePermissions(role, legacy).permissions.has(permission);

let counter = 5000;
const view = (role: Role, legacy: unknown): UserChangeView => ({
  userId: fixtureId('user', counter++),
  role,
  groupId: g1,
  companyIds: [c1],
  placeIds: [p1],
  matrix: normalizeMatrix(legacy),
  permissions: effectivePermissions(role, legacy).permissions,
});

describe('the crm permission module: the ceilings', () => {
  it('puts crm:read in the ceiling of SA, CA and PA, crm:tag in the same three and crm:export and crm:manage in the one of SA alone: PSA, D and E have none', () => {
    for (const role of ROLES) {
      assert.equal(ROLE_CEILING[role].has('crm:read'), role === 'SA' || role === 'CA' || role === 'PA', role);
      assert.equal(ROLE_CEILING[role].has('crm:tag'), role === 'SA' || role === 'CA' || role === 'PA', role);
      assert.equal(ROLE_CEILING[role].has('crm:export'), role === 'SA', role);
      assert.equal(ROLE_CEILING[role].has('crm:manage'), role === 'SA', role);
    }
  });

  it('is the 14th module of the matrix, a core one that grants crm:read and crm:export with r and crm:manage and crm:tag with w', () => {
    assert.equal(LEGACY_MODULES.length, 14);
    assert.equal(LEGACY_MODULES.at(-1), 'crm');
    assert.deepEqual(CORE_MODULES['crm'], { read: ['crm:read', 'crm:export'], write: ['crm:manage', 'crm:tag'] });
    assert.ok(!DATA_ONLY_FLAGS.has('crm.w'));
    assert.deepEqual([...OPTIONAL_MODULES], ['crm']);
    assert.deepEqual([...WHOLE_CEILING_EXCLUDED_MODULES], ['crm']);
  });

  it('has the default r and w for the group administrator and nothing for any other role', () => {
    assert.deepEqual(
      ROLES.map((role) => [role, flagsOf(defaultMatrix(role), 'crm')]),
      [['PSA', { r: false, w: false }], ['D', { r: false, w: false }], ['SA', { r: true, w: true }], ['CA', { r: false, w: false }], ['PA', { r: false, w: false }], ['E', { r: false, w: false }]],
    );
  });
});

describe('the crm permission module: what a matrix grants', () => {
  it('grants crm:read and, to the group administrator only, crm:export, with crm.r', () => {
    for (const role of ['SA', 'CA', 'PA'] as const) {
      const legacy = withCrm(role, { r: true, w: false });
      assert.equal(has(role, legacy, 'crm:read'), true, role);
      assert.equal(has(role, legacy, 'crm:export'), role === 'SA', role);
    }
  });

  it('grants nothing when the module is absent (a user stored before it existed), false or malformed: there is no implicit default', () => {
    for (const role of ['SA', 'CA', 'PA'] as const) {
      for (const crm of [undefined, { r: false, w: false }, { w: true }, { r: 'true' }, { r: 1 }, null, 'r', []]) {
        const legacy = withCrm(role, crm);
        assert.equal(has(role, legacy, 'crm:read'), false, `${role} ${JSON.stringify(crm)}`);
        assert.equal(has(role, legacy, 'crm:export'), false, `${role} ${JSON.stringify(crm)}`);
      }
    }
  });

  it('grants crm:tag with crm.w to SA, CA and PA and crm:manage to the SA only, never crm:read: the routes ask for crm:read as well', () => {
    for (const role of ['SA', 'CA', 'PA'] as const) {
      const legacy = withCrm(role, { r: false, w: true });
      assert.equal(has(role, legacy, 'crm:read'), false, role);
      assert.equal(has(role, legacy, 'crm:tag'), true, role);
      assert.equal(has(role, legacy, 'crm:manage'), role === 'SA', role);
      assert.equal(has(role, withCrm(role, { r: true, w: false }), 'crm:tag'), false, role);
    }
  });

  it('never gives the PSA, a dealer or an employee the module, whatever the matrix says: the whole ceiling of the first two does not contain it', () => {
    for (const role of ['PSA', 'D', 'E'] as const) {
      const legacy = withCrm(role, { r: true, w: true });
      assert.equal(has(role, legacy, 'crm:read'), false, role);
      assert.equal(has(role, legacy, 'crm:export'), false, role);
      assert.equal(has(role, legacy, 'crm:manage'), false, role);
      assert.equal(has(role, legacy, 'crm:tag'), false, role);
    }
  });
});

describe('the crm permission module: handing it out (grant only what you hold)', () => {
  /** A principal whose permissions are what its matrix grants (as the authentication builds it). */
  const holding = (role: Role, crm: unknown): ReturnType<typeof principalOf> => {
    const legacy = withCrm(role, crm);
    return principalOf(role, { groupId: g1, ...(role === 'SA' ? {} : { companyIds: [c1], placeIds: [p1] }), matrix: normalizeMatrix(legacy), permissions: effectivePermissions(role, legacy).permissions });
  };
  const sa = holding('SA', { r: true, w: false });
  const saWithout = principalOf('SA', { groupId: g1, permissions: new Set([...ROLE_CEILING.SA].filter((permission) => permission !== 'crm:read' && permission !== 'crm:export' && permission !== 'crm:manage' && permission !== 'crm:tag')), matrix: normalizeMatrix(withCrm('SA', undefined)) });
  const ca = principalOf('CA', { groupId: g1, companyIds: [c1], placeIds: [p1], matrix: normalizeMatrix(withCrm('CA', { r: true, w: false })) });
  const caWithout = principalOf('CA', { groupId: g1, companyIds: [c1], placeIds: [p1], permissions: new Set([...ROLE_CEILING.CA].filter((permission) => permission !== 'crm:read')) });

  it('lets a group administrator with crm.r give crm.r to a company or place administrator, and no other holder of crm.r than the ones it holds', () => {
    assert.deepEqual(checkUserChange(sa, null, view('CA', withCrm('CA', { r: true, w: false }))), []);
    assert.deepEqual(checkUserChange(sa, null, view('PA', withCrm('PA', { r: true, w: false }))), []);
  });

  it('refuses a group administrator without crm.r (absent or off) the grant of crm.r', () => {
    assert.deepEqual(checkUserChange(saWithout, null, view('CA', withCrm('CA', { r: true, w: false }))), ['permissionNotHeld']);
    assert.deepEqual(checkUserChange(saWithout, null, view('PA', withCrm('PA', { r: true, w: false }))), ['permissionNotHeld']);
  });

  it('lets a company administrator with crm.r give it to a place administrator, and refuses one without', () => {
    assert.deepEqual(checkUserChange(ca, null, view('PA', withCrm('PA', { r: true, w: false }))), []);
    assert.deepEqual(checkUserChange(caWithout, null, view('PA', withCrm('PA', { r: true, w: false }))), ['permissionNotHeld']);
  });

  it('gives crm.w only to whoever holds the permissions it grants: never the holder of crm.r alone, and a company administrator with crm.w gives it to a place administrator, who gets crm:tag only', () => {
    assert.deepEqual(checkUserChange(sa, null, view('PA', withCrm('PA', { r: true, w: true }))), ['permissionNotHeld']);
    const holder = holding('SA', { r: true, w: true });
    assert.deepEqual(checkUserChange(holder, null, view('PA', withCrm('PA', { r: true, w: true }))), []);
    assert.deepEqual(checkUserChange(holder, null, view('CA', withCrm('CA', { r: true, w: true }))), []);
    const caWithTag = holding('CA', { r: true, w: true });
    const ca = holding('CA', { r: true, w: false });
    const given = view('PA', withCrm('PA', { r: true, w: true }));
    assert.deepEqual(checkUserChange(caWithTag, null, given), []);
    assert.deepEqual([given.permissions.has('crm:tag'), given.permissions.has('crm:manage')], [true, false]);
    assert.deepEqual(checkUserChange(ca, null, given), ['permissionNotHeld'], 'a company administrator with crm.r alone does not hold crm:tag');
    assert.deepEqual(checkUserChange(principalOf('PSA'), null, view('SA', withCrm('SA', { r: true, w: true }))), [], 'the PSA creates a group administrator with crm.r and crm.w, the role default');
  });

  it('gives a new user created with the role default only the flags the creator holds, so crm.r comes down only from a creator who holds it', () => {
    const noManage = (actor: typeof sa) => ({ ...actor, canManagePermissions: false });
    assert.deepEqual(flagsOf(inheritedMatrix(noManage(sa), 'SA'), 'crm'), { r: true, w: false }, 'crm.w comes down only from a creator who holds it');
    assert.deepEqual(flagsOf(inheritedMatrix(noManage(holding('SA', { r: true, w: true })), 'SA'), 'crm'), { r: true, w: true });
    assert.deepEqual(flagsOf(inheritedMatrix(noManage(saWithout), 'SA'), 'crm'), { r: false, w: false });
    assert.deepEqual(flagsOf(inheritedMatrix(noManage(sa), 'CA'), 'crm'), { r: false, w: false });
  });

  it('does not let a user without permissions management change a matrix that has crm in it', () => {
    const noManage = { ...sa, canManagePermissions: false };
    assert.ok(checkUserChange(noManage, null, view('CA', withCrm('CA', { r: true, w: false }))).includes('cannotManagePermissions'));
  });

  it('checks the ceiling and the permission together: hasPermission is false for a role that has the permission set but not in its ceiling', () => {
    const forged = principalOf('PSA', { permissions: new Set<Permission>(['crm:read', 'crm:export']) });
    assert.equal(hasPermission(forged, 'crm:read'), false);
    assert.equal(hasPermission(sa, 'crm:export'), true);
    assert.equal(hasPermission(ca, 'crm:export'), false);
  });
});

describe('the crm permission module: the PSA and the dealers set up the users that have it, without having it', () => {
  it('lets the PSA and a dealer create a group administrator with the default matrix (crm.r and crm.w on), the first one of a group included', () => {
    for (const actor of [principalOf('PSA'), principalOf('D', { dealerGroupIds: [g1] })]) {
      assert.deepEqual(checkUserChange(actor, null, view('SA', withCrm('SA', { r: true, w: true }))), [], actor.role);
      assert.deepEqual(flagsOf(inheritedMatrix({ ...actor, canManagePermissions: false }, 'SA'), 'crm'), { r: true, w: true }, actor.role);
    }
  });

  it('lets them lock out (disable, trash, delete, reset the password of) a group administrator who has the CRM, and a group administrator without it lock out none who has it', () => {
    const target = view('SA', withCrm('SA', { r: true, w: false }));
    assert.equal(holdsEverythingOf(principalOf('PSA'), target), true);
    assert.equal(holdsEverythingOf(principalOf('D', { dealerGroupIds: [g1] }), target), true);
    assert.equal(holdsEverythingOf(principalOf('SA', { groupId: g1, permissions: new Set([...ROLE_CEILING.SA].filter((permission) => permission !== 'crm:read' && permission !== 'crm:export')) }), target), false);
    assert.equal(holdsEverythingOf(principalOf('SA', { groupId: g1 }), target), true);
  });
});

describe('the crm permission module: what the PSA and the dealers may not do', () => {
  const platform = [principalOf('PSA'), principalOf('D', { dealerGroupIds: [g1] })];

  it('refuses them to give crm.r or crm.w to a company or place administrator, at creation or later, and to add the module to a user that exists, a group administrator included', () => {
    for (const actor of platform) {
      for (const role of ['CA', 'PA'] as const) {
        assert.deepEqual(checkUserChange(actor, null, view(role, withCrm(role, { r: true, w: false }))), ['permissionNotHeld'], `${actor.role} creates ${role}`);
        assert.deepEqual(checkUserChange(actor, view(role, withCrm(role, undefined)), view(role, withCrm(role, { r: true, w: false }))), ['permissionNotHeld'], `${actor.role} changes ${role}`);
        assert.deepEqual(checkUserChange(actor, null, view(role, withCrm(role, { r: false, w: true }))), ['permissionNotHeld'], `${actor.role} creates ${role} with crm.w`);
      }
      assert.deepEqual(checkUserChange(actor, view('SA', withCrm('SA', { r: true, w: false })), view('SA', withCrm('SA', { r: true, w: true }))), ['permissionNotHeld'], `${actor.role} turns crm.w on for an SA that exists`);
      assert.deepEqual(checkUserChange(actor, view('SA', withCrm('SA', undefined)), view('SA', withCrm('SA', { r: true, w: false }))), ['permissionNotHeld'], `${actor.role} changes an SA`);
      assert.deepEqual(checkUserChange(actor, view('CA', withCrm('CA', undefined)), view('SA', withCrm('SA', { r: true, w: false }))), ['permissionNotHeld'], `${actor.role} promotes to SA`);
    }
  });

  it('lets them create a group administrator with the role default (crm.r and crm.w) and take the module away from a user that has it', () => {
    for (const actor of platform) {
      assert.deepEqual(checkUserChange(actor, null, view('SA', withCrm('SA', { r: true, w: true }))), []);
      assert.deepEqual(checkUserChange(actor, view('SA', withCrm('SA', { r: true, w: true })), view('SA', withCrm('SA', { r: false, w: false }))), []);
      assert.deepEqual(checkUserChange(actor, view('PA', withCrm('PA', { r: true, w: false })), view('PA', withCrm('PA', undefined))), []);
    }
  });
});
