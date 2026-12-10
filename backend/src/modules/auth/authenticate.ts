import type { RequestHandler } from 'express';
import type { ActivityActor, ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { isRole } from '../../shared/security/rbac/permissions.ts';
import { safeEqual } from '../../shared/security/compare.ts';
import { expectedHtu, invalidDpopProof, verifyDpopProof } from '../../shared/security/dpop.ts';
import type { DpopEventReason, DpopRejectedAudit } from '../../shared/security/dpop-audit.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { hashSecret, parseSecret } from '../../shared/security/secrets.ts';
import { rememberGroupRead } from '../../shared/security/scope/group-read.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import { buildPrincipal } from '../../shared/security/scope/principal.ts';
import type { ComputeScopeDeps } from '../../shared/security/scope/scope.ts';
import type { CredentialsRepository } from '../users/credentials.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { auditSessionsRevoked } from '../sessions/session-audit.ts';
import { isUmActive } from '../../shared/security/um-elevation.ts';
import { LAST_USED_RESOLUTION_MS } from '../sessions/sessions.repository.ts';
import type { Session, SessionsRepository } from '../sessions/sessions.repository.ts';
import { checkAccount } from './account-state.ts';

const DPOP_SCHEME = /^DPoP (\S+)$/i;

/** The outcome of a read that ran next to others: its value, or the failure it ended with, kept until its turn comes. */
type Settled<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

/** Waits for a read without letting its failure reject: the failure is returned, to be thrown by {@link unwrap} only when the checks that come before it have passed. */
function settled<T>(read: Promise<T>): Promise<Settled<T>> {
  return read.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );
}

/** The value of a settled read, or its failure thrown unchanged (so the central handler treats it exactly as if the read had been awaited in place). */
function unwrap<T>(outcome: Settled<T>): T {
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

/** Collaborators of {@link createAuthenticate}. */
export interface AuthenticateDeps {
  readonly sessions: SessionsRepository;
  readonly users: UsersRepository;
  /** Tells whether the user still has to replace a provisional password. */
  readonly credentials: Pick<CredentialsRepository, 'isPasswordChangeRequired'>;
  readonly groups: GroupsRepository;
  /** Dealer groups and company places, for the scope computed on every request. */
  readonly scope: ComputeScopeDeps;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Records the refused proofs (`auth.dpopRejected`, capped per user except `keyMismatch`). */
  readonly dpopAudit: DpopRejectedAudit;
  /** `API_PUBLIC_BASE_URL`: the proof must name the public URL of the request (`htu`), never rebuilt from the request headers. */
  readonly apiPublicBaseUrl: string;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the authentication of the users of the `/v1` surface (`doc/Security-Model.md` section 4, D-33): `Authorization: DPoP fc_at_…` plus the `DPoP` proof of possession of the key the session is bound to.
 *
 * The checks, in this order, none of which says to the client which one failed:
 * 1. The scheme must be `DPoP` with a token (`Bearer` is refused, no downgrade): else `401 UNAUTHENTICATED`, with no lookup.
 * 2. The proof (`htm`, `htu` built from `apiPublicBaseUrl`, `iat` against the clock, `ath` of the presented token): if it is not valid the answer is `401 INVALID_DPOP_PROOF`, whatever the token is. When
 *    the token belongs to an active session the refusal is also recorded (`auth.dpopRejected`, source `api`, capped per user).
 * 3. The token must be the current access token of a session that is not revoked, else `401 UNAUTHENTICATED`.
 * 4. A session without `jkt` (created before D-33) is revoked on the spot (`dpopUnbound`): `401 UNAUTHENTICATED`.
 * 5. The key of the proof must be the one of the session (constant-time comparison): else the whole family is revoked (`dpopKeyMismatch`), the answer is `401 UNAUTHENTICATED`:
 *    a valid token with a valid proof of another key is a theft. The `auth.dpopRejected` (`keyMismatch`, uncapped) and `auth.sessionsRevoked` events are written only by the request that actually revoked the
 *    session, so concurrent mismatching requests produce exactly one of each.
 * 6. The user and his group are checked (`checkAccount`); a denial revokes the session and answers `401 UNAUTHENTICATED`, also when the token is expired.
 * 7. An expired token is `401 TOKEN_EXPIRED`, so it is only ever said to a valid proof bound to the session of an account still in good standing.
 *
 * Then, on every request, the user and his group are read (once: the state of the group read here is also the one the group access check of the same request uses, see `rememberGroupRead`); the account check,
 * the principal and the provisional password flag are read together and examined in the order above, so no outcome changes: a disabled or trashed user, a role that may not use the backoffice, a suspended or trashed group revoke the session at once
 * (`401 UNAUTHENTICATED`). Permissions and scope are recomputed from the stored user on every request and stored, with the session id, in `res.locals`; a user who still has to replace a provisional
 * password gets `res.locals.passwordChangeRequired`, which the route builder turns into `403 PASSWORD_CHANGE_REQUIRED` on every route not declared to allow it. `lastUsedAt` is refreshed at most once a minute, off
 * the response path: a failure is logged and never fails the request.
 *
 * @param deps Repositories, activity log, logger, proof audit, public base URL and clock.
 * @returns The middleware to pass to `mountRoutes` for `/v1`.
 */
export function createAuthenticate(deps: AuthenticateDeps): RequestHandler {
  const { sessions, users, credentials, groups, scope, activityLog, logger, dpopAudit, apiPublicBaseUrl } = deps;
  return async (req, res, next) => {
    const presented = DPOP_SCHEME.exec(req.get('authorization') ?? '')?.[1];
    if (presented === undefined) {
      throw new AppError('UNAUTHENTICATED');
    }
    const client = clientContextOf(req, res);
    const token = parseSecret(presented, 'fc_at_');
    const proof = verifyDpopProof(req.get('dpop'), {
      method: req.method,
      htu: expectedHtu(apiPublicBaseUrl, req.originalUrl),
      nowSeconds: Math.floor(deps.now() / 1000),
      accessToken: presented,
    });
    const found = token === null ? null : await sessions.findByAccessHash(hashSecret(token));
    const session = found !== null && found.revokedAt === null ? found : null;
    /** The user of a session for the events: the actor (with the role when it is a real one) and his group. */
    const ownerOf = async (owned: Session) => {
      const owner = await users.findAuthRecord(owned.userId);
      const groupId = owner?.stored.groupId ?? undefined;
      const actor: ActivityActor = { kind: 'user', id: owned.userId, ...(isRole(owner?.user.role) ? { role: owner.user.role } : {}) };
      return { actor, groupId };
    };
    const rejected = async (owned: Session, reason: DpopEventReason): Promise<void> => {
      const { actor, groupId } = await ownerOf(owned);
      await dpopAudit({ userId: owned.userId, actor, ...(groupId === undefined ? {} : { groupId }), sessionId: owned.id, reason, source: 'api', context: client });
    };
    if (!proof.ok) {
      if (session !== null) {
        await rejected(session, proof.reason);
      }
      throw invalidDpopProof();
    }
    if (session === null) {
      throw new AppError('UNAUTHENTICATED');
    }
    const now = new Date(deps.now());
    if (session.jkt === null || !safeEqual(proof.proof.jkt, session.jkt)) {
      const reason = session.jkt === null ? 'dpopUnbound' : 'dpopKeyMismatch';
      // Only the request that actually revokes writes the events: concurrent mismatching requests produce exactly one.
      if (await sessions.revoke(session.id, reason, now)) {
        const { groupId } = await ownerOf(session);
        await auditSessionsRevoked(activityLog, { actor: { kind: 'system' }, ...(groupId === undefined ? {} : { groupId }), reason, sessionId: session.id, client });
        if (session.jkt !== null) {
          await rejected(session, 'keyMismatch');
        }
      }
      throw new AppError('UNAUTHENTICATED');
    }
    const record = await users.findAuthRecord(session.userId);
    // The group of a SA, CA or PA is read once: the state read here is kept for the group access check of this request (`rememberGroupRead`: it is given back for this exact group id only).
    const groupOfUser: Pick<GroupsRepository, 'findAvailability'> = {
      findAvailability: async (groupId) => {
        const info = await groups.findAccess(groupId);
        if (info === null) {
          return null;
        }
        rememberGroupRead(res, groupId, info);
        return info.availability;
      },
    };
    // The three reads depend on the stored user alone and write nothing, so they run together; their outcomes are then examined in the order of the sequence they replace (account, expiry, principal,
    // provisional password). A failure of the last two is held back until the account and the expiry have had their say: a denied account is `401` and revokes, whatever else failed.
    const [denial, built, mustChange] = await Promise.all([
      checkAccount(record?.user ?? null, groupOfUser),
      record === null ? null : settled(buildPrincipal(record.stored, scope)),
      settled(credentials.isPasswordChangeRequired(session.userId)),
    ]);
    if (denial !== null) {
      if (await sessions.revoke(session.id, denial, now)) {
        await auditSessionsRevoked(activityLog, {
          actor: { kind: 'system' },
          ...(record?.stored.groupId == null ? {} : { groupId: record.stored.groupId }),
          reason: denial,
          sessionId: session.id,
          client,
        });
      }
      throw new AppError('UNAUTHENTICATED');
    }
    if (session.accessExpiresAt.getTime() <= now.getTime()) {
      throw new AppError('TOKEN_EXPIRED');
    }
    // An allowed account has a stored user, so the principal was attempted.
    const { principal, anomalies } = unwrap(built!);
    if (anomalies.length > 0) {
      logger.warn('scope anomaly', { userId: session.userId.toHexString(), anomalies });
    }
    const passwordChangeRequired = unwrap(mustChange);
    res.locals.auth = principal;
    res.locals.sessionId = session.id;
    if (isUmActive(session.statsUmUntil, now.getTime())) {
      res.locals.statsUmUntil = session.statsUmUntil;
    }
    if (passwordChangeRequired) {
      res.locals.passwordChangeRequired = true;
    }
    if (now.getTime() - session.lastUsedAt.getTime() >= LAST_USED_RESOLUTION_MS) {
      sessions.touch(session.id, now).catch((error: unknown) => {
        logger.error('updating the last use of a session failed', { error });
      });
    }
    next();
  };
}

const STORE_KEY_BEARER = /^Bearer fc_sk_/i;

/**
 * Builds the authentication of a surface that accepts two kinds of credential, told apart by the scheme and the prefix of the secret and nothing else: `Bearer fc_sk_` goes to the store key
 * authentication (which ignores any `DPoP` header: DPoP is for users only), every other value to the user authentication (which answers `401` to anything that is not `DPoP fc_at_…` with a valid proof: a `Bearer`
 * access token, an `fc_pk_` API key and a refresh token included). Never "try one, then the other":
 * the prefix decides, so a credential of one kind is never checked against the data of the other.
 *
 * @param user The authentication of a backoffice user (`createAuthenticate`).
 * @param store The authentication of a store key (`createAuthenticateStore`).
 * @returns The middleware to mount on `/v1`.
 */
export function createCredentialDispatcher(user: RequestHandler, store: RequestHandler): RequestHandler {
  return (req, res, next) => (STORE_KEY_BEARER.test(req.get('authorization') ?? '') ? store : user)(req, res, next);
}
