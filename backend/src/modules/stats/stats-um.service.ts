import type { ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import { safeEqual } from '../../shared/security/compare.ts';
import type { RateLimitRule } from '../../shared/security/rate-limit/rate-limit.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { SessionsRepository } from '../sessions/sessions.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { StatsUmBody } from './stats.schemas.ts';

/** What `PUT /v1/me/stats-um` answers with. */
export interface StatsUmGrant {
  /** End of the elevation, ISO 8601. */
  readonly expiresAt: string;
}

/** The UM modality of the statistics (decision 7 of `doc/Tasks.md` 9-duodecies): an elevation of the session of the user, granted with his PIN, that makes the statistics include the sales of type `sType`. */
export interface StatsUmService {
  /**
   * Checks the PIN of the user against the one stored (constant time) and, if it is right, turns the elevation on for the session of the request until the configured time has passed. A wrong PIN, and a user with no PIN, get the same answer. The attempts are
   * limited by the route (a counter of its own, per minute), and the wrong ones by a daily counter of the user: once it is full the PIN is not even compared until the end of the day (UTC), and the wrong PIN that fills it raises the alert
   * `stats.umLocked`. Every outcome is in the activity log with the user as actor and nothing of the PIN.
   *
   * @param principal The authenticated user.
   * @param sessionId The session of the request.
   * @param input The PIN, validated (3 to 6 digits).
   * @param client Request context.
   * @returns When the elevation ends.
   * @throws {AppError} `UM_PIN_INVALID` for a wrong PIN or none set; `RATE_LIMITED` (with `Retry-After`) when the wrong PINs of the day are used up; `UNAUTHENTICATED` if the session ended in the meantime.
   */
  enable(principal: AuthPrincipal, sessionId: ObjectId, input: StatsUmBody, client: ClientContext): Promise<StatsUmGrant>;
  /**
   * Turns the elevation off for the session of the request (also when it was off: the answer is the same).
   *
   * @param principal The authenticated user.
   * @param sessionId The session of the request.
   * @param client Request context.
   * @throws {AppError} `UNAUTHENTICATED` if the session ended in the meantime.
   */
  disable(principal: AuthPrincipal, sessionId: ObjectId, client: ClientContext): Promise<void>;
}

/** Dependencies of {@link createStatsUmService}. */
export interface StatsUmDeps {
  readonly users: Pick<UsersRepository, 'findPin'>;
  readonly sessions: Pick<SessionsRepository, 'setStatsUm'>;
  readonly activityLog: ActivityLog;
  /** The shared counters of the platform. */
  readonly rateLimiter: Pick<RateLimiter, 'peek' | 'consume'>;
  /** The daily limit of the wrong PINs of a user (`statsUmFailuresPerUserDaily`). */
  readonly failureRule: RateLimitRule;
  /** Minutes the elevation lasts (`STATS_UM_TTL_MINUTES`). */
  readonly ttlMinutes: number;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the service of the UM modality.
 *
 * @param deps Users, sessions, activity log, the counter of the wrong PINs, duration and clock.
 */
export function createStatsUmService(deps: StatsUmDeps): StatsUmService {
  const { users, sessions, activityLog, rateLimiter, failureRule } = deps;
  const record = (principal: AuthPrincipal, client: ClientContext, action: 'stats.umEnabled' | 'stats.umDenied' | 'stats.umDisabled' | 'stats.umLocked', outcome: 'success' | 'denied', metadata: Record<string, string> = {}): Promise<void> =>
    activityLog.record({
      category: 'security',
      action,
      outcome,
      actor: actorOf(principal),
      ...(principal.groupId === null ? {} : { groupId: principal.groupId }),
      resource: { type: 'user', id: principal.userId.toHexString() },
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
      ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
    });
  return {
    enable: async (principal, sessionId, { pin }, client) => {
      const subject = principal.userId.toHexString();
      const { bucket, limit, windowSeconds } = failureRule;
      // A user whose wrong PINs of the day are used up is not even compared: no answer tells whether a guess is right until the window ends.
      const lock = await rateLimiter.peek(bucket, subject, limit, windowSeconds);
      if (!lock.allowed) {
        throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(lock.resetSeconds) } });
      }
      const stored = await users.findPin(principal.userId);
      // Both sides go through the same hash-then-compare, so a PIN of another length, a missing one and a wrong one cost the same and answer the same.
      const matches = safeEqual(pin, stored ?? '');
      if (stored === null || !matches) {
        await record(principal, client, 'stats.umDenied', 'denied');
        const failures = await rateLimiter.consume(bucket, subject, limit, windowSeconds);
        if (failures.allowed && failures.remaining === 0) {
          // Only the wrong PIN that used up the day (not one that raced past it): the alert says until when the modality is locked.
          await record(principal, client, 'stats.umLocked', 'denied', { lockedUntil: new Date(deps.now() + failures.resetSeconds * 1000).toISOString() });
        }
        throw new AppError('UM_PIN_INVALID');
      }
      const until = new Date(deps.now() + deps.ttlMinutes * 60_000);
      if (!(await sessions.setStatsUm(principal.userId, sessionId, until))) {
        throw new AppError('UNAUTHENTICATED');
      }
      await record(principal, client, 'stats.umEnabled', 'success', { expiresAt: until.toISOString() });
      return { expiresAt: until.toISOString() };
    },

    disable: async (principal, sessionId, client) => {
      if (!(await sessions.setStatsUm(principal.userId, sessionId, null))) {
        throw new AppError('UNAUTHENTICATED');
      }
      await record(principal, client, 'stats.umDisabled', 'success');
    },
  };
}
