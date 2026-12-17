import { randomBytes } from 'node:crypto';
import type { ClientSession, ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { settleItem, trashEach } from '../../shared/trash/trash.ts';
import type { TrashItemOutcome, TrashManyResultItem } from '../../shared/trash/trash.ts';
import { auditSessionsRevoked } from '../sessions/session-audit.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';
import { auditMcpTokensRevoked } from '../mcp-tokens/mcp-tokens.audit.ts';
import type { McpTokensRepository } from '../mcp-tokens/mcp-tokens.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { changesOf, forbiddenFields, providersNeedingKey, withGeneratedKeys, withoutKeys } from './group-changes.ts';
import { changeSnapshot, toLegacyUpdate, toResponse } from './group.mapper.ts';
import type { Group, GroupChanges, GroupResponse, IntegrationKeyResponse, Provider } from './group.types.ts';
import type { ManagedGroupsRepository } from './groups.repository.ts';
import type { StockTrackingGuard } from './groups.stock-tracking.ts';
import type { PatchGroupBody } from './groups.schemas.ts';

/** Users handled in one transaction when the sessions of a whole group are ended: a group of thousands is walked in batches, never loaded whole. */
export const REVOCATION_BATCH_SIZE = 500;

/** A new integration key: 256 random bits from the CSPRNG as 43 URL-safe characters, which satisfy the pattern of the keys of the integrations. */
export const generateIntegrationKey = (): string => randomBytes(32).toString('base64url');

/** The management of a group: its detail, its modification and its state (suspension, trash). */
export interface GroupsService {
  /**
   * Reads the group of a verified access. A PSA also sees the cluster of the group.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @throws {AppError} `NOT_FOUND` if the group disappeared since the access was checked.
   */
  get(principal: AuthPrincipal, access: GroupAccess): Promise<GroupResponse>;
  /**
   * Modifies a group (JSON Merge Patch) and records `group.updated` with the field changes. Which fields a role may send is
   * fixed by D-13; a request that changes nothing writes nothing.
   *
   * For every integration the request names, if after the change it is on and has no key, the server generates one in the same update: a key
   * that is stored is never regenerated on its own (to get a new one the request removes the current one with `apiKey: null` and the integration stays or becomes on), and a key sent by the client is kept as it is.
   * A generated key replaces a missing one only if the document still has none when it is written (a filter of the update, not a read before it): of two concurrent requests the first writes its key and the second
   * finds it, re-reads the group and leaves it alone, so the key the first answered about is the one that stays. The key is never in the answer or in the activity log, which only says it changed.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param patch Validated body.
   * @param client Request context.
   * @throws {AppError} `VALIDATION_ERROR` for an empty body; `FORBIDDEN` (with a `notAllowed` detail per field) for a field the role may not send;
   * `NOT_FOUND`; `CONFLICT` with `stockTrackingNeedsWarehouse` (the stock tracking on without `warehouse`, or `warehouse` off while it is on), `stockTrackingNeedsStoreKeys` (a place of the group, not in the trash, has no active store key: its ids follow as `noStoreKey` details, at most 50) or `stockTrackingInUse` (a product still tracks lots or serial numbers) when `stockTracking` is switched wrongly; `CONFLICT` when the stored document cannot take the change (a `settings` or `publicApi` container that is not an object) or when keys keep being written by others while the request is applied. A dealer who changes a value of `publicApi` (the PSA's alone) gets `FORBIDDEN` with a `publicApi.<name>` `notAllowed` detail.
   */
  update(principal: AuthPrincipal, access: GroupAccess, patch: PatchGroupBody, client: ClientContext): Promise<GroupResponse>;
  /**
   * Reads, in clear, the key of an integration of a group (the PSA and the dealers, in their perimeter: the permission and the scope are checked by the route). Every read is recorded as `group.integrationKeyRead`
   * with the provider and never the key; the event is written before the key is returned, so a key is never given without a trace.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param provider The integration.
   * @param client Request context.
   * @throws {AppError} `NOT_FOUND` if the group disappeared since the access was checked.
   */
  readIntegrationKey(principal: AuthPrincipal, access: GroupAccess, provider: Provider, client: ClientContext): Promise<IntegrationKeyResponse>;
  /**
   * Suspends a group: it is refused to everybody but the PSA, every session of its users is revoked and their legacy tokens emptied (D-11),
   * before the write (so a failure leaves the group active and the action can be repeated) and again after it (for a concurrent login).
   *
   * @throws {AppError} `NOT_FOUND`; `CONFLICT` when the group is already suspended.
   */
  suspend(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<GroupResponse>;
  /**
   * Reactivates a suspended group. The sessions revoked by the suspension stay revoked, and any session of its users still open (left by a
   * failed revocation or opened in a race with the suspension) is ended before the group is reactivated.
   *
   * @throws {AppError} `NOT_FOUND`; `CONFLICT` when the group is not suspended.
   */
  reactivate(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<void>;
  /**
   * Moves a group to the trash, with the same revocation as a suspension. A group is never deleted for good.
   *
   * @throws {AppError} `NOT_FOUND`; `CONFLICT` when the group is already in the trash.
   */
  trash(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<GroupResponse>;
  /**
   * Moves several groups to the trash, each exactly as {@link GroupsService.trash} does (same revocation of sessions and keys, same activity entry). A group the caller cannot reach (`null`
   * access) is `notFound`; a refusal skips the item and never aborts the others.
   *
   * @param ids 1 to 100 groups; repeated ids are processed once.
   * @param accesses The verified access of each id, `null` for a group the caller cannot reach (read by the route).
   * @returns One result per distinct id, in order: `trashed`, or `skipped` with `notFound` or `alreadyTrashed`.
   */
  trashMany(principal: AuthPrincipal, ids: readonly ObjectId[], accesses: ReadonlyMap<string, GroupAccess | null>, client: ClientContext): Promise<{ readonly results: readonly TrashManyResultItem[] }>;
  /**
   * Takes a group out of the trash, ending first any session of its users still open, as the reactivation does.
   *
   * @throws {AppError} `NOT_FOUND`; `CONFLICT` when the group is not in the trash.
   */
  restore(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<GroupResponse>;
  /**
   * Takes a group out of the trash for a bulk operation: exactly {@link GroupsService.restore}, with its refusal returned as the issue instead of thrown. Groups are never deleted, so
   * there is no counterpart for the deletion.
   *
   * @returns `{ done: true }`, or the issue: `notFound` or `notTrashed`.
   */
  restoreFromTrash(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<TrashItemOutcome>;
}

/** Collaborators of {@link createGroupsService}. */
export interface GroupsServiceDeps {
  readonly groups: ManagedGroupsRepository;
  readonly users: Pick<UsersRepository, 'findIdsOfGroup' | 'clearLegacyTokensOfMany'>;
  readonly sessions: Pick<SessionsRepository, 'revokeAllOfUsers'>;
  /** The MCP tokens of the users of the group are revoked with their sessions, in the same batches. */
  readonly mcpTokens: Pick<McpTokensRepository, 'revokeAllOfUsers'>;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** The reads behind the switch of the stock tracking (D-42): the places without a store key and the products that still track lots or serial numbers. */
  readonly stockTracking: StockTrackingGuard;
  /** Runs the work in a transaction on the common cluster, where users and sessions live. */
  readonly transaction: <T>(work: (session: ClientSession) => Promise<T>) => Promise<T>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the integration keys; defaults to {@link generateIntegrationKey}. Injected by the tests that need to know the key. */
  readonly generateKey?: () => string;
}

/** Who sees, in the detail of a group, the settings of its public API: the PSA and the dealers (the group administrator does not manage the keys). */
const seesPublicApi = (principal: AuthPrincipal): boolean => principal.role === 'PSA' || principal.role === 'D';

/** What ending the sessions of a group revoked: sessions and MCP tokens. */
interface Revoked {
  sessions: number;
  mcpTokens: number;
}

type StateAction = 'group.suspended' | 'group.reactivated' | 'group.trashed' | 'group.restored';

/**
 * Builds the group management service.
 *
 * @param deps Repositories, activity log, logger, transaction runner and clock.
 */
export function createGroupsService(deps: GroupsServiceDeps): GroupsService {
  const { groups, users, sessions, mcpTokens, activityLog, logger, transaction, stockTracking } = deps;
  const generateKey = deps.generateKey ?? generateIntegrationKey;
  const date = (): Date => new Date(deps.now());

  const load = async (id: ObjectId): Promise<Group> => {
    const mapped = await groups.findById(id);
    if (mapped === null) {
      throw new AppError('NOT_FOUND');
    }
    if (mapped.anomalies.length > 0) {
      logger.warn('group anomalies', { groupId: id.toHexString(), anomalies: mapped.anomalies });
    }
    return mapped.group;
  };

  /** Writes the changes; `true` when a generated key lost the race (nothing was written), see {@link ManagedGroupsRepository.updateOwned}. */
  const write = async (id: ObjectId, changes: GroupChanges, now: Date, keysIfAbsent: readonly Provider[] = [], requireFlags?: Readonly<Record<string, boolean>>): Promise<boolean> => {
    const outcome = await groups.updateOwned(id, { ...toLegacyUpdate(changes, now, keysIfAbsent), ...(requireFlags === undefined ? {} : { requireFlags }) });
    if (outcome === 'flagsChanged') {
      throw new AppError('PRECONDITION_FAILED');
    }
    if (outcome === 'notFound') {
      throw new AppError('NOT_FOUND');
    }
    if (outcome === 'malformed') {
      throw new AppError('CONFLICT');
    }
    return outcome === 'raced';
  };

  const respond = async (principal: AuthPrincipal, id: ObjectId): Promise<GroupResponse> => toResponse(await load(id), principal.role === 'PSA', seesPublicApi(principal));

  /**
   * Ends the sessions of every user of the group and revokes their MCP tokens and, when asked, empties their legacy tokens (D-11), a batch per transaction;
   * the number of sessions and of MCP tokens revoked.
   */
  const endSessions = async (groupId: ObjectId, reason: string, now: Date, clearTokens: boolean): Promise<Revoked> => {
    const revoked = { sessions: 0, mcpTokens: 0 };
    let after: ObjectId | null = null;
    for (;;) {
      const ids: ObjectId[] = await users.findIdsOfGroup(groupId, after, REVOCATION_BATCH_SIZE);
      if (ids.length === 0) {
        return revoked;
      }
      const batch = await transaction(async (session) => {
        const count = await sessions.revokeAllOfUsers(ids, reason, now, session);
        const revokedTokens = await mcpTokens.revokeAllOfUsers(ids, reason, now, session);
        if (clearTokens) {
          await users.clearLegacyTokensOfMany(ids, session);
        }
        return { sessions: count, mcpTokens: revokedTokens };
      });
      revoked.sessions += batch.sessions;
      revoked.mcpTokens += batch.mcpTokens;
      after = ids[ids.length - 1]!;
    }
  };

  const securityEvent = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: StateAction) =>
    activityLog.record({
      category: 'security',
      action,
      outcome: 'success',
      actor: actorOf(principal),
      groupId: access.groupId,
      resource: { type: 'group', id: access.groupId.toHexString() },
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
    });

  const dataEvent = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: 'group.trashed' | 'group.restored', trashed: boolean) =>
    recordDataChange(activityLog, {
      actor: actorOf(principal),
      groupId: access.groupId,
      resource: { type: 'group', id: access.groupId.toHexString() },
      action,
      before: { trashed: !trashed },
      after: { trashed },
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
    });

  /**
   * A state change that must find the group in the opposite state (else `CONFLICT`). Every change first ends the sessions of the users of the group:
   * - suspension and trash (`revokes`) end them and empty the legacy tokens before the write, so that a failure half-way leaves the group as it
   *   was and the PSA can repeat the action, and once more after it, for a login that passed its check just before the write;
   * - reactivation and restore end, before the write, the sessions still open while the group was unavailable: none is legitimate (login, refresh
   *   and every request refuse such a group), so only a session left by a failed revocation or by that race can be there, and it must not come back
   *   to life with the group. The legacy tokens are left to the legacy here.
   */
  const changeState = async (
    principal: AuthPrincipal,
    access: GroupAccess,
    client: ClientContext,
    change: {
      readonly changes: GroupChanges;
      readonly applies: (group: Group) => boolean;
      readonly action: StateAction;
      /** The data event of the change, for the actions that are also writes to the trash flag. */
      readonly data?: { readonly action: 'group.trashed' | 'group.restored'; readonly trashed: boolean };
      /** Reason code of the sessions ended by the change. */
      readonly revocation: string;
      /** Whether the change makes the group unavailable (suspension, trash). */
      readonly revokes: boolean;
    },
  ): Promise<void> => {
    const before = await load(access.groupId);
    if (!change.applies(before)) {
      throw new AppError('CONFLICT');
    }
    const now = date();
    const revoked = await endSessions(access.groupId, change.revocation, now, change.revokes);
    await write(access.groupId, change.changes, now);
    if (change.revokes) {
      const again = await endSessions(access.groupId, change.revocation, now, true);
      revoked.sessions += again.sessions;
      revoked.mcpTokens += again.mcpTokens;
    }
    await securityEvent(principal, access, client, change.action);
    if (change.data !== undefined) {
      await dataEvent(principal, access, client, change.data.action, change.data.trashed);
    }
    if (revoked.sessions > 0) {
      await auditSessionsRevoked(activityLog, { actor: actorOf(principal), groupId: access.groupId, reason: change.revocation, client });
    }
    if (revoked.mcpTokens > 0) {
      await auditMcpTokensRevoked(activityLog, { actor: actorOf(principal), groupId: access.groupId, resource: { type: 'group', id: access.groupId }, reason: change.revocation, count: revoked.mcpTokens, client });
    }
  };

  /**
   * The rules of the switch of the stock tracking (D-42, decision 1), checked when the request changes `stockTracking` or `warehouse` and before anything is written. Turning it on needs `warehouse` and an active store key in every
   * place of the group that is not in the trash; turning it off needs no product that still tracks lots or serial numbers; `warehouse` cannot go off while it is on. Later revocations of a store key are not watched. Returns the flags the write must be conditional on (`undefined` when neither flag changes).
   */
  const guardStockTracking = async (principal: AuthPrincipal, access: GroupAccess, before: Group, changes: GroupChanges): Promise<Readonly<Record<string, boolean>> | undefined> => {
    const switched = changes.features?.stockTracking;
    const warehouseChanged = changes.features?.warehouse !== undefined;
    if (switched === undefined && !warehouseChanged) {
      return undefined;
    }
    const warehouse = changes.features?.warehouse ?? before.features.warehouse;
    const tracking = switched ?? before.features.stockTracking;
    if (tracking && !warehouse) {
      throw new AppError('CONFLICT', { details: [{ field: 'features.stockTracking', issue: 'stockTrackingNeedsWarehouse' }] });
    }
    if (switched === true) {
      const { placeIds, tooMany } = await stockTracking.placesWithoutKey(principal, access);
      if (tooMany || placeIds.length > 0) {
        throw new AppError('CONFLICT', { details: [{ field: 'features.stockTracking', issue: 'stockTrackingNeedsStoreKeys' }, ...placeIds.map((id) => ({ field: `places.${id.toHexString()}`, issue: 'noStoreKey' }))] });
      }
    }
    if (switched === false && (await stockTracking.hasTrackedProducts(principal, access))) {
      throw new AppError('CONFLICT', { details: [{ field: 'features.stockTracking', issue: 'stockTrackingInUse' }] });
    }
    // The write applies only if both flags still are what this decision was made on.
    return { 'settings.stockTracking': before.features.stockTracking, 'settings.warehouse': before.features.warehouse };
  };

  const service: GroupsService = {
    get: (principal, access) => respond(principal, access.groupId),

    update: async (principal, access, patch, client) => {
      if (Object.keys(patch).length === 0) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: '(body)', issue: 'required' }] });
      }
      const refused = forbiddenFields(principal.role, patch);
      if (refused.length > 0) {
        throw new AppError('FORBIDDEN', { details: refused.map((field) => ({ field, issue: 'notAllowed' })) });
      }
      // At most two attempts: when a generated key finds one written meanwhile, the second attempt leaves the keys of those integrations alone and reads the group again, with the key of the winner in it.
      let body = patch;
      for (let attempt = 1; ; attempt += 1) {
        const before = await load(access.groupId);
        const needing = providersNeedingKey(before, body);
        const guarded = needing.filter((provider) => !before.integrations[provider].apiKeySet);
        const changes = changesOf(before, withGeneratedKeys(body, needing, generateKey));
        // Reserved field: the switch and the limits of the public API are the PSA's. A dealer may send the values the group already has, never a different one.
        if (principal.role !== 'PSA' && changes.publicApi !== undefined) {
          throw new AppError('FORBIDDEN', { details: Object.keys(changes.publicApi).map((name) => ({ field: `publicApi.${name}`, issue: 'notAllowed' })) });
        }
        if (Object.keys(changes).length === 0) {
          return toResponse(before, principal.role === 'PSA', seesPublicApi(principal));
        }
        const guardedFlags = await guardStockTracking(principal, access, before, changes);
        if (await write(access.groupId, changes, date(), guarded, guardedFlags)) {
          if (attempt === 2) {
            throw new AppError('CONFLICT');
          }
          body = withoutKeys(body, guarded);
          continue;
        }
        if (changes.features?.stockTracking === true) {
          // The write applied: the indexes the reports of lots and serial numbers read the products with are started, never awaited (idempotent).
          stockTracking.ensureIndexes(principal, access);
        }
        const after = await load(access.groupId);
        await recordDataChange(activityLog, {
          actor: actorOf(principal),
          groupId: access.groupId,
          resource: { type: 'group', id: access.groupId.toHexString() },
          action: 'group.updated',
          before: changeSnapshot(before),
          after: changeSnapshot(after, (Object.entries(changes.integrations ?? {}) as Array<[Provider, { apiKey?: string | null }]>).filter(([, state]) => state.apiKey !== undefined).map(([provider]) => provider)),
          requestId: client.requestId,
          ...(client.ip === null ? {} : { ip: client.ip }),
        });
        return toResponse(after, principal.role === 'PSA', seesPublicApi(principal));
      }
    },

    readIntegrationKey: async (principal, access, provider, client) => {
      const apiKey = await groups.findIntegrationKey(access.groupId, provider);
      if (apiKey === undefined) {
        throw new AppError('NOT_FOUND');
      }
      await activityLog.record({
        category: 'security',
        action: 'group.integrationKeyRead',
        outcome: 'success',
        actor: actorOf(principal),
        groupId: access.groupId,
        resource: { type: 'group', id: access.groupId.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        // The provider only: the key is never in the log.
        metadata: { provider },
      });
      return { provider, apiKey };
    },

    suspend: async (principal, access, client) => {
      await changeState(principal, access, client, { changes: { status: 'suspended' }, applies: (group) => group.status === 'active', action: 'group.suspended', revocation: 'groupSuspended', revokes: true });
      return respond(principal, access.groupId);
    },

    reactivate: (principal, access, client) =>
      changeState(principal, access, client, { changes: { status: 'active' }, applies: (group) => group.status === 'suspended', action: 'group.reactivated', revocation: 'groupSuspended', revokes: false }),

    trash: async (principal, access, client) => {
      await changeState(principal, access, client, { changes: { trashed: true }, applies: (group) => !group.trashed, action: 'group.trashed', data: { action: 'group.trashed', trashed: true }, revocation: 'groupTrashed', revokes: true });
      return respond(principal, access.groupId);
    },

    restore: async (principal, access, client) => {
      await changeState(principal, access, client, { changes: { trashed: false }, applies: (group) => group.trashed, action: 'group.restored', data: { action: 'group.restored', trashed: false }, revocation: 'groupTrashed', revokes: false });
      return respond(principal, access.groupId);
    },

    trashMany: (principal, ids, accesses, client) =>
      trashEach(ids, async (id) => {
        const access = accesses.get(id.toHexString()) ?? null;
        if (access === null) {
          throw new AppError('NOT_FOUND');
        }
        await service.trash(principal, access, client);
      }),

    restoreFromTrash: (principal, access, client) => settleItem(() => service.restore(principal, access, client)),
  };
  return service;
}
