import type { Db, ObjectId } from 'mongodb';
import type { Logger } from '../../logging/logger.ts';
import type { Databases } from '../../../db/databases.ts';
import { groupDatabaseFor } from './group-access.ts';
import type { GroupAccess } from './group-access.ts';
import type { ScopeHolder } from './principal.ts';

/** The shortest time before a failed creation of indexes is tried again by a guard (a failure is not repeated on every request): 10 minutes. */
export const GROUP_INDEX_RETRY_MS = 10 * 60 * 1000;

/** Makes sure a group database has some indexes, the first time this process needs them. */
export interface GroupIndexGuard {
  /**
   * Starts the creation of the indexes if this process has not checked the group yet (once per group and process; a failure is tried again only after the retry interval). The caller does not wait for it: the promise never rejects (the
   * function that creates the indexes reports its failure by returning `false` and logging it), so it can be ignored, and tests wait for it.
   *
   * @param principal The caller, whose perimeter the access is checked against.
   * @param access A verified group access.
   */
  ensure(principal: ScopeHolder, access: GroupAccess): Promise<void>;
}

/**
 * Builds a guard that runs `create` once per group and process: the mechanism of the index of the purchases of a customer (step V1) and of the indexes of the statistics (step ST4), which create their indexes at run time on a database of the
 * legacy and never make the request that asked for them wait.
 *
 * @param databases Database accessor.
 * @param create Creates the indexes in the database of the group; `true` when they are there (made now, before or being built), `false` after logging the failure. It must not throw.
 * @param retryMs Time before a creation that returned `false` is tried again.
 * @param now Clock in epoch milliseconds (tests move it).
 * @param logger Where a creation that rejects is reported (the error name and code, never the message of the driver); it is tried again after `retryMs`.
 * @returns The guard.
 */
export function createGroupIndexGuard(databases: Databases, create: (db: Db, groupId: ObjectId) => Promise<boolean>, retryMs: number = GROUP_INDEX_RETRY_MS, now: () => number = Date.now, logger?: Logger): GroupIndexGuard {
  const checked = new Map<string, { readonly done: Promise<void>; retryAt: number | null }>();
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<void>; retryAt: number | null } = { done: Promise.resolve(), retryAt: null };
      entry.done = create(groupDatabaseFor(principal, access, databases), access.groupId).then(
        (created) => {
          entry.retryAt = created ? null : now() + retryMs;
        },
        (error: unknown) => {
          // The promise never rejects: a failure is logged and tried again later, never silent.
          logger?.error('the creation of the indexes of a group failed', { groupId: key, errorName: String((error as { name?: unknown }).name) });
          entry.retryAt = now() + retryMs;
        },
      );
      checked.set(key, entry);
      return entry.done;
    },
  };
}
