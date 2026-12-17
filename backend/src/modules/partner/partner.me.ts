import type { RequestHandler } from 'express';
import { sendData } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GrantPlaces } from '../integrators/integrator-places.ts';
import type { IntegratorGrantsRepository } from '../integrators/integrator-grants.repository.ts';
import type { IntegratorsRepository } from '../integrators/integrators.repository.ts';
import type { PartnerGroups } from './partner.repository.ts';

/** Collaborators of {@link createPartnerMe}. */
export interface PartnerMeDeps {
  readonly integrators: Pick<IntegratorsRepository, 'findById'>;
  readonly grants: Pick<IntegratorGrantsRepository, 'activeOfIntegrator'>;
  readonly groups: PartnerGroups;
  readonly places: Pick<GrantPlaces, 'live'>;
}

/**
 * Builds the handler of `GET /partner/v1/me`: who the integrator is (its name) and what it may reach, group by group: the name of the group, the places it covers (`null` for all of them, the ones in the trash left out) and the permissions that really apply
 * (the maximum of the integrator intersected with the grant). Only active grants of groups that are usable are listed. Nothing else: no ids of the platform, no keys, no limits, no contact data. Everything is read again on every request.
 *
 * @param deps Repositories and readers.
 * @returns The handler.
 */
export function createPartnerMe(deps: PartnerMeDeps): RequestHandler {
  return async (_req, res) => {
    const principal = res.locals.integrator!;
    const integrator = await deps.integrators.findById(principal.integratorId);
    if (integrator === null || integrator.status !== 'active') {
      throw new AppError('UNAUTHENTICATED');
    }
    const grants = await deps.grants.activeOfIntegrator(principal.integratorId);
    const names = await deps.groups.usable(grants.map((grant) => grant.groupId));
    const groups = [];
    for (const grant of grants) {
      const groupName = names.get(grant.groupId.toHexString());
      if (groupName !== undefined) {
        const places = grant.placeIds === null ? null : (await deps.places.live(grant.groupId, grant.placeIds)).map((place) => ({ id: place.id.toHexString(), name: place.name }));
        groups.push({ groupId: grant.groupId.toHexString(), groupName, places, permissions: grant.permissions.filter((permission) => integrator.maxPermissions.includes(permission)) });
      }
    }
    sendData(res, { name: integrator.name, grants: groups });
  };
}
