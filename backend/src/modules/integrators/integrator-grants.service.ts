import type { ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { listParamsOf } from '../../shared/http/list.ts';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import type { PasswordRecheck } from '../../shared/security/password-recheck.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { auditGrant } from './integrators.audit.ts';
import type { IntegratorAccessHook } from './integrators.hooks.ts';
import { INTEGRATOR_GRANTS_LIST, INTEGRATORS_LIST } from './integrators.list.ts';
import type { GrantPlaces } from './integrator-places.ts';
import type { GrantPage, IntegratorGrantsRepository } from './integrator-grants.repository.ts';
import type { IntegratorPage, IntegratorsRepository } from './integrators.repository.ts';
import type { AvailableIntegratorsQuery, CreateGrantBody, GrantsQuery, PatchGrantBody, RevokeGrantBody } from './integrators.schemas.ts';
import type { GrantActor, IntegratorGrant } from './integrators.types.ts';

/** A page of the grants of a group with the name of each integrator. */
export interface GrantPageWithNames extends GrantPage {
  /** Name of each integrator by hexadecimal id (an integrator that no longer exists has none). */
  readonly names: ReadonlyMap<string, string>;
}

/** A grant with the name of its integrator. */
export interface NamedGrant {
  readonly grant: IntegratorGrant;
  readonly integratorName: string;
}

/**
 * What a group grants to the platform integrators. The group administrator (`SA`) acts for his own group; the PSA and the dealers act on behalf of a group they reach, with their password asked again and `onBehalf: true`
 * in the grant and in the event, which the group sees. A company or place administrator, an employee and a store key never reach it.
 */
export interface IntegratorGrantsService {
  /**
   * Reads a page of the grants of the group.
   *
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor that does not fit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: GrantsQuery): Promise<GrantPageWithNames>;
  /**
   * Reads a page of the integrators the group may choose: the active ones, with what they may be granted at most.
   */
  available(principal: AuthPrincipal, access: GroupAccess, query: AvailableIntegratorsQuery): Promise<IntegratorPage>;
  /**
   * Creates a grant and records `integratorGrant.created`.
   *
   * @throws {AppError} `FORBIDDEN` for a role that may not grant and for a wrong password; `VALIDATION_ERROR` for a missing password of the PSA or a dealer (`password`/`required`), an integrator that does not exist or is not active
   * (`integratorId`/`incorrect`), a permission above the maximum of the integrator (`permissions.N`/`notAllowed`) and a place that is not a place of the group, is in the trash or is named twice (`placeIds.N`/`incorrect`);
   * `CONFLICT` (`integratorId`/`taken`) when the integrator already has an active grant in the group.
   */
  create(principal: AuthPrincipal, access: GroupAccess, body: CreateGrantBody, client: ClientContext): Promise<NamedGrant>;
  /**
   * Changes an active grant and records `integratorGrant.updated` with the names of the fields that changed, and runs the access hook when a permission or a place was taken away; a request that changes nothing writes nothing.
   *
   * @throws {AppError} The errors of {@link IntegratorGrantsService.create} that apply; `NOT_FOUND` when the group has no such grant; `CONFLICT` when it is revoked.
   */
  update(principal: AuthPrincipal, access: GroupAccess, grantId: ObjectId, body: PatchGrantBody, client: ClientContext): Promise<NamedGrant>;
  /**
   * Revokes a grant at once, records `integratorGrant.revoked`, then runs the access hook (the holds of that grant are released). Idempotent: a grant that is already revoked is returned as it is, nothing is recorded again, and the hook runs again.
   *
   * @throws {AppError} `FORBIDDEN`, `VALIDATION_ERROR` (password) and `NOT_FOUND` as above.
   */
  revoke(principal: AuthPrincipal, access: GroupAccess, grantId: ObjectId, body: RevokeGrantBody, client: ClientContext): Promise<NamedGrant>;
  /**
   * The group administrator confirms he saw a grant made, changed or revoked on his behalf. Idempotent: a grant already seen is returned as it is and nothing is recorded; `integratorGrant.acknowledged` is written only when it changed.
   * Active and revoked grants alike.
   *
   * @throws {AppError} `FORBIDDEN` for any role but `SA` (the PSA and the dealers cannot acknowledge for the customer); `NOT_FOUND` when the group has no such grant.
   */
  acknowledge(principal: AuthPrincipal, access: GroupAccess, grantId: ObjectId, client: ClientContext): Promise<NamedGrant>;
}

/** Collaborators of {@link createIntegratorGrantsService}. */
export interface IntegratorGrantsServiceDeps {
  readonly grants: IntegratorGrantsRepository;
  readonly integrators: Pick<IntegratorsRepository, 'findById' | 'list' | 'names'>;
  readonly places: Pick<GrantPlaces, 'missing'>;
  readonly passwordRecheck: PasswordRecheck;
  readonly hook: IntegratorAccessHook;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const sameMembers = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((member) => right.includes(member));

const sameIds = (left: readonly ObjectId[] | null, right: readonly ObjectId[] | null): boolean =>
  left === null || right === null ? left === right : left.length === right.length && left.every((id) => right.some((other) => other.equals(id)));

/** Whether a change took something away: a permission, or a place (or the whole group became some places). */
const narrowed = (before: IntegratorGrant, after: IntegratorGrant): boolean =>
  before.permissions.some((permission) => !after.permissions.includes(permission)) ||
  (after.placeIds !== null && (before.placeIds === null || before.placeIds.some((id) => !after.placeIds!.some((other) => other.equals(id)))));

/**
 * Builds the service of the grants.
 *
 * @param deps Repositories, the reader of the places, the password check, the access hook, the activity log and the clock.
 */
export function createIntegratorGrantsService(deps: IntegratorGrantsServiceDeps): IntegratorGrantsService {
  const { grants, integrators, places, passwordRecheck, hook, activityLog } = deps;
  const date = (): Date => new Date(deps.now());

  /**
   * Who acts: the group administrator for his own group, the PSA and a dealer on behalf of the group, with the password asked again (here, before anything else is read, so the time does not tell the refusals apart). Any other role is refused.
   */
  const actorOfCall = async (principal: AuthPrincipal, password: string | undefined, client: ClientContext): Promise<GrantActor> => {
    if (principal.role === 'SA') {
      return { userId: principal.userId, role: 'SA', onBehalf: false };
    }
    if (principal.role !== 'PSA' && principal.role !== 'D') {
      throw new AppError('FORBIDDEN');
    }
    if (password === undefined) {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'password', issue: 'required' }] });
    }
    await passwordRecheck(principal, password, client);
    return { userId: principal.userId, role: principal.role, onBehalf: true };
  };

  /** A grant can only hold what the integrator may be given at most, and only places of the group outside the trash, each named once. */
  const checkContent = async (principal: AuthPrincipal, access: GroupAccess, max: readonly IntegratorPermission[], permissions: readonly IntegratorPermission[] | undefined, placeIds: readonly ObjectId[] | null | undefined): Promise<void> => {
    const details: ErrorDetail[] = [];
    permissions?.forEach((permission, index) => {
      if (!max.includes(permission)) {
        details.push({ field: `permissions.${String(index)}`, issue: 'notAllowed' });
      }
    });
    if (placeIds !== undefined && placeIds !== null) {
      const seen = new Set<string>();
      const missing = await places.missing(principal, access, placeIds);
      placeIds.forEach((id, index) => {
        const hex = id.toHexString();
        if (missing.has(index) || seen.has(hex)) {
          details.push({ field: `placeIds.${String(index)}`, issue: 'incorrect' });
        }
        seen.add(hex);
      });
    }
    if (details.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details });
    }
  };

  const named = async (grant: IntegratorGrant): Promise<NamedGrant> => ({ grant, integratorName: (await integrators.names([grant.integratorId])).get(grant.integratorId.toHexString()) ?? '' });

  const find = async (access: GroupAccess, grantId: ObjectId): Promise<IntegratorGrant> => {
    const grant = await grants.findInGroup(access.groupId, grantId);
    if (grant === null) {
      throw new AppError('NOT_FOUND');
    }
    return grant;
  };

  return {
    list: async (_principal, access, query) => {
      const page = await grants.list(access.groupId, listParamsOf(query, INTEGRATOR_GRANTS_LIST), query.status ?? null, query.pendingAcknowledgement === 'true');
      return { ...page, names: await integrators.names(page.grants.map((grant) => grant.integratorId)) };
    },

    available: (_principal, _access, query) => integrators.list(listParamsOf(query, INTEGRATORS_LIST), 'active'),

    create: async (principal, access, body, client) => {
      const by = await actorOfCall(principal, body.password, client);
      const integrator = await integrators.findById(body.integratorId);
      if (integrator === null || integrator.status !== 'active') {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'integratorId', issue: 'incorrect' }] });
      }
      const placeIds = body.placeIds ?? null;
      await checkContent(principal, access, integrator.maxPermissions, body.permissions, placeIds);
      const now = date();
      const created = await grants.insert({ integratorId: integrator.id, groupId: access.groupId, permissions: body.permissions, placeIds, status: 'active', grantedBy: by, grantedAt: now, updatedAt: now, updatedBy: by, revokedAt: null, revokedBy: null, acknowledgedAt: by.onBehalf ? null : now });
      if (created === null) {
        throw new AppError('CONFLICT', { details: [{ field: 'integratorId', issue: 'taken' }] });
      }
      await auditGrant(activityLog, { action: 'integratorGrant.created', grant: created, integratorName: integrator.name, actor: actorOf(principal), client, onBehalf: by.onBehalf });
      return { grant: created, integratorName: integrator.name };
    },

    update: async (principal, access, grantId, body, client) => {
      const by = await actorOfCall(principal, body.password, client);
      const current = await find(access, grantId);
      if (current.status !== 'active') {
        throw new AppError('CONFLICT');
      }
      const integrator = await integrators.findById(current.integratorId);
      // An integrator that is gone is a grant that cannot be widened: the maximum of nobody is nothing.
      await checkContent(principal, access, integrator?.maxPermissions ?? [], body.permissions, body.placeIds);
      const fields = [
        ...(body.permissions !== undefined && !sameMembers(body.permissions, current.permissions) ? ['permissions'] : []),
        ...(body.placeIds !== undefined && !sameIds(body.placeIds, current.placeIds) ? ['placeIds'] : []),
      ];
      if (fields.length === 0) {
        return named(current);
      }
      const updated = await grants.update(access.groupId, grantId, { ...(fields.includes('permissions') ? { permissions: body.permissions! } : {}), ...(fields.includes('placeIds') ? { placeIds: body.placeIds! } : {}) }, date(), by);
      if (updated === null) {
        // Revoked between the read and the write.
        throw new AppError('CONFLICT');
      }
      const result = await named(updated);
      await auditGrant(activityLog, { action: 'integratorGrant.updated', grant: updated, integratorName: result.integratorName, actor: actorOf(principal), client, onBehalf: by.onBehalf, fields });
      if (narrowed(current, updated)) {
        await hook.grantNarrowed(updated);
      }
      return result;
    },

    revoke: async (principal, access, grantId, body, client) => {
      const by = await actorOfCall(principal, body.password, client);
      const revoked = await grants.revoke(access.groupId, grantId, date(), by);
      if (revoked === null) {
        throw new AppError('NOT_FOUND');
      }
      const result = await named(revoked.grant);
      if (revoked.changed) {
        await auditGrant(activityLog, { action: 'integratorGrant.revoked', grant: revoked.grant, integratorName: result.integratorName, actor: actorOf(principal), client, onBehalf: by.onBehalf });
      }
      // The hook runs again for a grant that was already revoked (the retry of a hook that failed); it is idempotent, and no second event is recorded.
      await hook.grantRevoked(revoked.grant);
      return result;
    },

    acknowledge: async (principal, access, grantId, client) => {
      if (principal.role !== 'SA') {
        throw new AppError('FORBIDDEN');
      }
      const seen = await grants.acknowledge(access.groupId, grantId, date());
      if (seen === null) {
        throw new AppError('NOT_FOUND');
      }
      const result = await named(seen.grant);
      if (seen.changed) {
        await auditGrant(activityLog, { action: 'integratorGrant.acknowledged', grant: seen.grant, integratorName: result.integratorName, actor: actorOf(principal), client, onBehalf: false });
      }
      return result;
    },
  };
}
