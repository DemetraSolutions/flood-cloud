import { randomBytes } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf } from '../../shared/http/list.ts';
import { jwkThumbprint, publicKeyOfJwk } from '../../shared/security/dpop.ts';
import type { DpopJwk } from '../../shared/security/dpop.ts';
import type { PasswordRecheck } from '../../shared/security/password-recheck.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { MAX_ACTIVE_INTEGRATOR_KEYS, MAX_INTEGRATOR_KEY_LIFETIME_DAYS } from '../../db/integrators-schema.ts';
import { auditIntegrator } from './integrators.audit.ts';
import type { IntegratorAccessHook } from './integrators.hooks.ts';
import { INTEGRATORS_LIST } from './integrators.list.ts';
import type { IntegratorChanges, IntegratorPage, IntegratorsRepository } from './integrators.repository.ts';
import type { IntegratorTokensRepository } from './integrator-tokens.repository.ts';
import type { AddIntegratorKeyBody, CreateIntegratorBody, IntegratorsQuery, PatchIntegratorBody } from './integrators.schemas.ts';
import type { Integrator, IntegratorKey, PlatformManager } from './integrators.types.ts';

const DAY_MS = 86_400_000;

/** The management of the platform integrators, for the PSA alone (`integrators:read`, `integrators:manage`). */
export interface IntegratorsService {
  /**
   * Reads a page of the registry.
   *
   * @param principal The authenticated caller (a PSA).
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor that does not fit.
   */
  list(principal: AuthPrincipal, query: IntegratorsQuery): Promise<IntegratorPage>;
  /**
   * Reads one integrator.
   *
   * @throws {AppError} `NOT_FOUND`.
   */
  get(principal: AuthPrincipal, integratorId: ObjectId): Promise<Integrator>;
  /**
   * Creates an integrator and records `integrator.created`. The password of the PSA is asked again; the acceptance of the terms is dated now. The integrator has no key yet.
   *
   * @throws {AppError} `FORBIDDEN` for a wrong password or a caller that is not a PSA; `CONFLICT` (`name`/`taken`) for a name already in use.
   */
  create(principal: AuthPrincipal, body: CreateIntegratorBody, client: ClientContext): Promise<Integrator>;
  /**
   * Changes an integrator that is not revoked (JSON Merge Patch) and records `integrator.updated` with the names of the fields that changed; a request that changes nothing writes nothing.
   *
   * @throws {AppError} `VALIDATION_ERROR` (`password`/`required`) when the request names `maxPermissions` or `ipAllowlist` without the password; `FORBIDDEN` for a wrong password; `NOT_FOUND`; `CONFLICT` for a revoked integrator or a name in use.
   * When a permission is taken from the maximum the access hook runs after the event is recorded.
   */
  update(principal: AuthPrincipal, integratorId: ObjectId, patch: PatchIntegratorBody, client: ClientContext): Promise<Integrator>;
  /**
   * Adds a public key (ES256) and records `integrator.keyAdded`.
   *
   * @throws {AppError} `FORBIDDEN` (password); `NOT_FOUND`; `VALIDATION_ERROR` for a point that is not on the curve (`jwk`/`incorrect`) and for an end that is not in the future (`minimum`) or is more than two years away (`maximum`); `CONFLICT` for a revoked integrator, for a key it already has, and when it already has two keys that work.
   */
  addKey(principal: AuthPrincipal, integratorId: ObjectId, body: AddIntegratorKeyBody, client: ClientContext): Promise<{ readonly integrator: Integrator; readonly key: IntegratorKey }>;
  /**
   * Revokes a key at once (the tokens issued for it are deleted) and records `integrator.keyRevoked`.
   *
   * @throws {AppError} `NOT_FOUND` when the integrator has no such key that still works (unknown, already revoked: the same answer).
   */
  revokeKey(principal: AuthPrincipal, integratorId: ObjectId, kid: string, client: ClientContext): Promise<Integrator>;
  /**
   * Suspends an active integrator: its requests stop at once; the event is recorded, then the tokens are deleted and the access hook runs. A repeat on an integrator already suspended answers 200, runs the hook again and records nothing.
   *
   * @throws {AppError} `FORBIDDEN` (password); `NOT_FOUND`; `CONFLICT` when it is neither active nor suspended already.
   */
  suspend(principal: AuthPrincipal, integratorId: ObjectId, password: string, client: ClientContext): Promise<Integrator>;
  /**
   * Reactivates a suspended integrator and records `integrator.reactivated`. The password is asked again: it gives access back.
   *
   * @throws {AppError} `FORBIDDEN` (password); `NOT_FOUND`; `CONFLICT` when it is neither suspended nor active already (200, nothing recorded, when active).
   */
  reactivate(principal: AuthPrincipal, integratorId: ObjectId, password: string, client: ClientContext): Promise<Integrator>;
  /**
   * Revokes an integrator for good (an active or a suspended one): its tokens are deleted, the access hook runs; records `integrator.revoked`.
   *
   * @throws {AppError} `FORBIDDEN` (password); `NOT_FOUND`. A repeat on a revoked integrator answers 200, runs the hook again and records nothing.
   */
  revoke(principal: AuthPrincipal, integratorId: ObjectId, password: string, client: ClientContext): Promise<Integrator>;
}

/** Collaborators of {@link createIntegratorsService}. */
export interface IntegratorsServiceDeps {
  readonly repository: IntegratorsRepository;
  readonly tokens: Pick<IntegratorTokensRepository, 'deleteOfKey' | 'deleteOfIntegrator'>;
  readonly passwordRecheck: PasswordRecheck;
  readonly hook: IntegratorAccessHook;
  readonly activityLog: ActivityLog;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The fields of an integrator a change may touch, in the order they are recorded. */
const CHANGEABLE = ['name', 'legalName', 'securityContact', 'termsVersion', 'maxPermissions', 'ipAllowlist', 'limits'] as const;

const sameList = (left: readonly string[] | null, right: readonly string[] | null): boolean => (left === null || right === null ? left === right : left.length === right.length && left.every((item) => right.includes(item)));

/**
 * Builds the service of the integrators.
 *
 * @param deps Repository, tokens, password check, access hook, activity log and clock.
 */
export function createIntegratorsService(deps: IntegratorsServiceDeps): IntegratorsService {
  const { repository, tokens, passwordRecheck, hook, activityLog } = deps;
  const date = (): Date => new Date(deps.now());

  /** Only the PSA manages the integrators, whatever the route says: the service is the second lock. */
  const managerOf = (principal: AuthPrincipal): PlatformManager => {
    if (principal.role !== 'PSA') {
      throw new AppError('FORBIDDEN');
    }
    return { userId: principal.userId, role: 'PSA' };
  };

  const find = async (integratorId: ObjectId): Promise<Integrator> => {
    const integrator = await repository.findById(integratorId);
    if (integrator === null) {
      throw new AppError('NOT_FOUND');
    }
    return integrator;
  };

  /** Deletes the tokens and runs the hook of a status that ends access; reactivation has nothing to release. */
  const release = async (integrator: Integrator, to: Integrator['status']): Promise<void> => {
    if (to !== 'active') {
      await tokens.deleteOfIntegrator(integrator.id);
      await (to === 'suspended' ? hook.integratorSuspended(integrator.id) : hook.integratorRevoked(integrator.id));
    }
  };

  /** Moves an integrator to another status after the password check, and tells the others (tokens, hook, event). */
  const moveTo = async (
    principal: AuthPrincipal,
    integratorId: ObjectId,
    password: string,
    client: ClientContext,
    move: { readonly from: readonly Integrator['status'][]; readonly to: Integrator['status']; readonly action: 'integrator.suspended' | 'integrator.reactivated' | 'integrator.revoked' },
  ): Promise<Integrator> => {
    const manager = managerOf(principal);
    await passwordRecheck(principal, password, client);
    const moved = await repository.setStatus(integratorId, move.from, move.to, date(), manager);
    if (moved === null) {
      // Not there (404), or not in a status the move starts from. Already in the target state: answer 200 and run the hook again (a repeat may be the retry of a hook that failed), with no second event.
      const current = await find(integratorId);
      if (current.status !== move.to) {
        throw new AppError('CONFLICT');
      }
      await release(current, move.to);
      return current;
    }
    await auditIntegrator(activityLog, { action: move.action, integrator: moved, actor: actorOf(principal), client });
    await release(moved, move.to);
    return moved;
  };

  return {
    list: async (principal, query) => {
      managerOf(principal);
      return await repository.list(listParamsOf(query, INTEGRATORS_LIST), query.status ?? null);
    },

    get: async (principal, integratorId) => {
      managerOf(principal);
      return await find(integratorId);
    },

    create: async (principal, body, client) => {
      const manager = managerOf(principal);
      await passwordRecheck(principal, body.password, client);
      const now = date();
      const created = await repository.insert({
        name: body.name,
        legalName: body.legalName,
        securityContact: body.securityContact,
        termsVersion: body.termsVersion,
        termsAcceptedAt: now,
        maxPermissions: body.maxPermissions,
        ipAllowlist: body.ipAllowlist ?? null,
        limits: body.limits ?? null,
        status: 'active',
        keys: [],
        createdAt: now,
        createdBy: manager,
        updatedAt: now,
        updatedBy: manager,
        statusChangedAt: null,
        statusChangedBy: null,
      });
      await auditIntegrator(activityLog, { action: 'integrator.created', integrator: created, actor: actorOf(principal), client, extra: { termsVersion: created.termsVersion } });
      return created;
    },

    update: async (principal, integratorId, patch, client) => {
      const manager = managerOf(principal);
      // What the integrator may be given (the maximum, the allowed addresses) is access: the password is asked again whenever the request names either, even to narrow it.
      if (patch.maxPermissions !== undefined || patch.ipAllowlist !== undefined) {
        if (patch.password === undefined) {
          throw new AppError('VALIDATION_ERROR', { details: [{ field: 'password', issue: 'required' }] });
        }
        await passwordRecheck(principal, patch.password, client);
      }
      const current = await find(integratorId);
      if (current.status === 'revoked') {
        throw new AppError('CONFLICT');
      }
      const changed = CHANGEABLE.filter((field) => {
        const value = patch[field];
        const stored = current[field];
        if (value === undefined) {
          return false;
        }
        if (field === 'maxPermissions' || field === 'ipAllowlist') {
          return !sameList(value as readonly string[] | null, stored as readonly string[] | null);
        }
        if (field === 'limits') {
          const next = value as Integrator['limits'];
          const before = current.limits;
          return next === null || before === null ? next !== before : next.perMinute !== before.perMinute || next.perDay !== before.perDay;
        }
        return value !== stored;
      });
      if (changed.length === 0) {
        return current;
      }
      const now = date();
      const changes: IntegratorChanges = { ...Object.fromEntries(changed.map((field) => [field, patch[field]])), ...(changed.includes('termsVersion') ? { termsAcceptedAt: now } : {}) };
      const updated = await repository.update(integratorId, changes, now, manager);
      if (updated === null) {
        // Revoked between the read and the write.
        throw new AppError('CONFLICT');
      }
      await auditIntegrator(activityLog, { action: 'integrator.updated', integrator: updated, actor: actorOf(principal), client, extra: { fields: changed.join(',') } });
      if (patch.maxPermissions !== undefined && current.maxPermissions.some((permission) => !patch.maxPermissions!.includes(permission))) {
        await hook.integratorNarrowed(integratorId);
      }
      return updated;
    },

    addKey: async (principal, integratorId, body, client) => {
      const manager = managerOf(principal);
      await passwordRecheck(principal, body.password, client);
      const now = date();
      const jwk: DpopJwk = { kty: 'EC', crv: 'P-256', x: body.jwk.x, y: body.jwk.y };
      if (publicKeyOfJwk(jwk) === undefined) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'jwk', issue: 'incorrect' }] });
      }
      if (body.expiresAt.getTime() <= now.getTime()) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'expiresAt', issue: 'minimum' }] });
      }
      if (body.expiresAt.getTime() > now.getTime() + MAX_INTEGRATOR_KEY_LIFETIME_DAYS * DAY_MS) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'expiresAt', issue: 'maximum' }] });
      }
      const current = await find(integratorId);
      const thumbprint = jwkThumbprint(jwk);
      if (current.keys.some((key) => key.thumbprint === thumbprint && key.revokedAt === null && key.expiresAt.getTime() > now.getTime())) {
        throw new AppError('CONFLICT', { details: [{ field: 'jwk', issue: 'taken' }] });
      }
      const key: IntegratorKey = { kid: randomBytes(12).toString('base64url'), jwk, thumbprint, createdAt: now, expiresAt: body.expiresAt, revokedAt: null };
      const added = await repository.addKey(integratorId, key, now, manager, MAX_ACTIVE_INTEGRATOR_KEYS);
      if (added.outcome !== 'added') {
        throw new AppError('CONFLICT', added.outcome === 'full' ? { details: [{ field: 'jwk', issue: 'tooMany' }] } : {});
      }
      await auditIntegrator(activityLog, { action: 'integrator.keyAdded', integrator: added.integrator, actor: actorOf(principal), client, extra: { kid: key.kid, keyExpiresAt: key.expiresAt.toISOString() } });
      return { integrator: added.integrator, key };
    },

    revokeKey: async (principal, integratorId, kid, client) => {
      const manager = managerOf(principal);
      const revoked = await repository.revokeKey(integratorId, kid, date(), manager);
      if (revoked === null) {
        throw new AppError('NOT_FOUND');
      }
      // The tokens of the key stop at once (the authentication also looks at the key on every request); here they are removed.
      await tokens.deleteOfKey(integratorId, kid);
      await auditIntegrator(activityLog, { action: 'integrator.keyRevoked', integrator: revoked, actor: actorOf(principal), client, extra: { kid } });
      return revoked;
    },

    suspend: (principal, integratorId, password, client) => moveTo(principal, integratorId, password, client, { from: ['active'], to: 'suspended', action: 'integrator.suspended' }),
    reactivate: (principal, integratorId, password, client) => moveTo(principal, integratorId, password, client, { from: ['suspended'], to: 'active', action: 'integrator.reactivated' }),
    revoke: (principal, integratorId, password, client) => moveTo(principal, integratorId, password, client, { from: ['active', 'suspended'], to: 'revoked', action: 'integrator.revoked' }),
  };
}
