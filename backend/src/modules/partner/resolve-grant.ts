import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import { frozenSet } from '../../shared/security/frozen.ts';
import type { IntegratorCaller, IntegratorPrincipal } from '../../shared/security/scope/principal.ts';
import type { GrantPlaces } from '../integrators/integrator-places.ts';
import type { IntegratorGrantsRepository } from '../integrators/integrator-grants.repository.ts';
import type { IntegratorsRepository } from '../integrators/integrators.repository.ts';
import type { PartnerGroups } from './partner.repository.ts';

/** Bucket of the requests of an integrator in one group, per minute. */
export const PARTNER_GROUP_BUCKET = 'partner:group';

/** What a route of the partner API asks the resolver for. */
export interface GrantRequest {
  /** The group the request is about (resolved by the route from its own path or resource, never from the principal). */
  readonly groupId: ObjectId;
  /** The place the request is about, when it is about one. */
  readonly placeId?: ObjectId;
  /** The permission the route needs. */
  /** The permission the grant must give, or a set of them of which any one is accepted (the grant is then checked once). */
  readonly permission: IntegratorPermission | readonly IntegratorPermission[];
}

/** Resolves what an authenticated integrator may do in one group, for one request. */
export type GrantResolver = (principal: IntegratorPrincipal, request: GrantRequest) => Promise<IntegratorCaller>;

/** Collaborators of {@link createGrantResolver}. */
export interface GrantResolverDeps {
  readonly integrators: Pick<IntegratorsRepository, 'findById'>;
  readonly grants: Pick<IntegratorGrantsRepository, 'findActive'>;
  readonly groups: PartnerGroups;
  readonly places: Pick<GrantPlaces, 'live'>;
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  /** Requests per minute of an integrator in one group (`RATE_LIMIT_PARTNER_GROUP_PER_MINUTE`). */
  readonly perGroupPerMinute: number;
}

/**
 * Builds the resolver of the grants, the one door from an integrator to the data of a group. Every call reads the database again (the integrator, the grant, the group, the places): nothing is cached, so a grant revoked, an integrator suspended, a
 * permission taken from its maximum, a group suspended or a place sent to the trash stops working at the very next request. The order is part of the contract:
 * 1. A permission that is not in the maximum of the integrator is `403 FORBIDDEN`, before any lookup: it is a fact about the integrator, not about the data of anybody, so it tells nothing about a group.
 * 2. Everything else that is missing is the same `404 NOT_FOUND`: no grant, a grant that does not carry the permission, an integrator that is no longer active, a group that is suspended or does not exist, a place that is not in the grant or not in the group.
 * 3. The requests of the integrator in the group are counted (`429` over the limit).
 * The caller it returns has the one group, the places of the grant that still exist (`null` when the grant covers them all) and the permissions both the integrator and the grant carry.
 *
 * @param deps Repositories, readers and counters.
 * @returns The resolver.
 */
export function createGrantResolver(deps: GrantResolverDeps): GrantResolver {
  return async (principal, request) => {
    const accepted: readonly IntegratorPermission[] = typeof request.permission === 'string' ? [request.permission] : request.permission;
    if (!accepted.some((permission) => principal.maxPermissions.has(permission))) {
      throw new AppError('FORBIDDEN');
    }
    const integrator = await deps.integrators.findById(principal.integratorId);
    if (integrator === null || integrator.status !== 'active') {
      throw new AppError('NOT_FOUND');
    }
    if (!accepted.some((permission) => integrator.maxPermissions.includes(permission))) {
      throw new AppError('FORBIDDEN');
    }
    const grant = await deps.grants.findActive(principal.integratorId, request.groupId);
    if (grant === null || !accepted.some((permission) => grant.permissions.includes(permission)) || !(await deps.groups.usable([request.groupId])).has(request.groupId.toHexString())) {
      throw new AppError('NOT_FOUND');
    }
    let placeIds: readonly ObjectId[] | null = null;
    if (grant.placeIds !== null) {
      placeIds = (await deps.places.live(request.groupId, grant.placeIds)).map((place) => place.id);
    }
    if (request.placeId !== undefined) {
      const wanted = request.placeId;
      const inScope = placeIds === null ? (await deps.places.live(request.groupId, [wanted])).length === 1 : placeIds.some((id) => id.equals(wanted));
      if (!inScope) {
        throw new AppError('NOT_FOUND');
      }
    }
    const count = await deps.rateLimiter.consume(PARTNER_GROUP_BUCKET, `${principal.integratorId.toHexString()}:${request.groupId.toHexString()}`, deps.perGroupPerMinute);
    if (!count.allowed) {
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(count.resetSeconds) } });
    }
    const permissions = frozenSet(grant.permissions.filter((permission) => integrator.maxPermissions.includes(permission)));
    return Object.freeze({ integratorId: principal.integratorId, groupId: request.groupId, grantId: grant.id, placeIds: placeIds === null ? null : Object.freeze([...placeIds]), permissions });
  };
}
