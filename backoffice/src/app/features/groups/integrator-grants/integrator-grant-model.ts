import {
  INTEGRATOR_PERMISSIONS,
  IntegratorPermission,
} from '../../integrators/integrator.types';
import { AvailableIntegrator, IntegratorGrant } from './integrator-grant.types';

/** Most places a grant can name (the server accepts 1 to 100). */
export const MAX_GRANT_PLACES = 100;

/** The grant form as the user edits it. */
export interface GrantModel {
  integratorId: string;
  permissions: Record<IntegratorPermission, boolean>;
  /** Every place of the group, also the ones created later. */
  allPlaces: boolean;
  placeIds: string[];
  password: string;
}

/** Form values of a grant, or of a new one: no integrator, no permission, every place. */
export function toGrantModel(grant: IntegratorGrant | null): GrantModel {
  return {
    integratorId: grant?.integratorId ?? '',
    permissions: Object.fromEntries(
      INTEGRATOR_PERMISSIONS.map((permission) => [
        permission,
        grant?.permissions.includes(permission) ?? false,
      ]),
    ) as Record<IntegratorPermission, boolean>,
    allPlaces: grant === null || grant.placeIds === null,
    placeIds: [...(grant?.placeIds ?? [])],
    password: '',
  };
}

/**
 * The permissions a group can choose for an integrator: its maximum. For a grant whose
 * integrator is no longer on offer (suspended since), the ones it already has.
 */
export function allowedPermissions(
  integratorId: string,
  available: readonly AvailableIntegrator[],
  grant: IntegratorGrant | null,
): readonly IntegratorPermission[] {
  const integrator = available.find((candidate) => candidate.id === integratorId);
  const allowed = integrator?.maxPermissions ?? grant?.permissions ?? [];
  return INTEGRATOR_PERMISSIONS.filter((permission) => allowed.includes(permission));
}

/** The permissions ticked among the allowed ones, in the order of the catalog. */
export function chosenGrantPermissions(
  model: GrantModel,
  allowed: readonly IntegratorPermission[],
): IntegratorPermission[] {
  return allowed.filter((permission) => model.permissions[permission]);
}

/** The places of the model: `null` for all of them. */
function placesOf(model: GrantModel): string[] | null {
  return model.allPlaces ? null : [...model.placeIds];
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Body of the creation. The password goes with it only when PSA or a dealer acts on behalf of the
 * customer.
 */
export function buildCreateBody(
  model: GrantModel,
  allowed: readonly IntegratorPermission[],
  onBehalf: boolean,
): Record<string, unknown> {
  return {
    integratorId: model.integratorId,
    permissions: chosenGrantPermissions(model, allowed),
    placeIds: placesOf(model),
    ...(onBehalf ? { password: model.password } : {}),
  };
}

/** Merge patch of a modification: only what differs from the stored grant, plus the password when on behalf. */
export function buildGrantPatch(
  model: GrantModel,
  allowed: readonly IntegratorPermission[],
  grant: IntegratorGrant,
  onBehalf: boolean,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const permissions = chosenGrantPermissions(model, allowed);
  if (!sameSet(permissions, grant.permissions)) {
    patch['permissions'] = permissions;
  }
  const places = placesOf(model);
  const stored = grant.placeIds;
  if (places === null || stored === null ? places !== stored : !sameSet(places, stored)) {
    patch['placeIds'] = places;
  }
  if (Object.keys(patch).length > 0 && onBehalf) {
    patch['password'] = model.password;
  }
  return patch;
}
