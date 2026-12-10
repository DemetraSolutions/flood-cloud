import { isDeepStrictEqual } from 'node:util';
import type { Collection, Db, ObjectId } from 'mongodb';
import type { Databases } from '../../../db/databases.ts';
import { groupDatabaseFor } from './group-access.ts';
import type { GroupAccess } from './group-access.ts';
import type { ScopeHolder } from './principal.ts';

/** The `codeName` of the answers of the server that say an index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/**
 * Whether the failure of a `createIndex` only says that the index is there already or is being built.
 *
 * @param error What `createIndex` rejected with.
 * @returns `true` for the three `codeName` that are not a failure.
 */
export function isIndexAlreadyThere(error: unknown): boolean {
  const codeName = (error as { readonly codeName?: unknown } | null)?.codeName;
  return typeof codeName === 'string' && ALREADY_THERE.includes(codeName);
}

/**
 * The fields of the log of a failed index operation: the group, the name and the code of the error, never the text of the server's message.
 *
 * @param error What the driver rejected with (anything, `null` included).
 * @param groupId The group.
 * @returns The fields.
 */
export function indexFailureFields(error: unknown, groupId: ObjectId): { readonly groupId: string; readonly errorName: string; readonly errorCode: number | null } {
  const failure = error as { readonly name?: unknown; readonly code?: unknown } | null;
  return { groupId: groupId.toHexString(), errorName: String(failure?.name), errorCode: typeof failure?.code === 'number' ? failure.code : null };
}

/** Whether a partial filter is `{ 'floodCloud.key': { $type: 'string' } }`, with the type as the name or as the number (2) the server may give back. */
const isKeyFilter = (filter: unknown): boolean => [{ 'floodCloud.key': { $type: 'string' } }, { 'floodCloud.key': { $type: 2 } }].some((expected) => isDeepStrictEqual(filter, expected));

/**
 * Whether the unique index of `floodCloud.key` is really there as it must be on a collection: the given name, on the key `{ 'floodCloud.key': 1 }`, unique and partial on the text keys (an index with the right name that is something else, left by
 * someone else, would not make a write idempotent). It logs nothing, and rejects when the listing of the indexes does.
 *
 * @param collection The collection of the group database (the caller opens it, by its literal name).
 * @param name The name of the index.
 * @returns `true` only when `listIndexes` shows the index as it must be.
 */
export async function hasUniqueKeyIndex(collection: Pick<Collection, 'listIndexes'>, name: string): Promise<boolean> {
  const found = (await collection.listIndexes().toArray()).find((index) => index['name'] === name);
  return found?.['unique'] === true && isDeepStrictEqual(found['key'], { 'floodCloud.key': 1 }) && isKeyFilter(found['partialFilterExpression']);
}

/** Makes sure a group has the indexes a write depends on, and tells whether they are there. */
export interface KeyIndexGuard {
  /**
   * Creates the indexes if this process has not checked the group yet (once per group and process; a failure is tried again only after the pause of the guard). It **never rejects**, and tells whether the indexes are there. It must
   * run outside a transaction: an index is not created inside one.
   *
   * @param principal The caller, whose perimeter the access is checked against.
   * @param access A verified group access.
   * @returns `true` when the indexes are there, `false` when they could not be created or checked.
   */
  ensure(principal: ScopeHolder, access: GroupAccess): Promise<boolean>;
}

/** What {@link createKeyIndexGuard} needs. */
export interface KeyIndexGuardOptions {
  /** Database accessor (never one bound to a transaction). */
  readonly databases: Databases;
  /** Creates and checks the indexes in the database of the group: `true` when they are there. */
  readonly create: (db: Db, groupId: ObjectId) => Promise<boolean>;
  /** Reports a failure `create` did not absorb (or the database of the group that could not be opened): it must log without the text of the server's message, and must not throw. */
  readonly failed: (error: unknown, groupId: ObjectId) => void;
  /** Time before a creation that did not succeed is tried again. */
  readonly retryMs: number;
  /** Clock in epoch milliseconds (tests move it). */
  readonly now: () => number;
}

/**
 * Builds a guard that runs `create` once per group and process and remembers its answer: the mechanism the unique indexes of the writes of the stores share (sales, closures and shifts, state of the tables, orders of the integrations, table
 * reservations). Unlike {@link createGroupIndexGuard} it answers whether the indexes are there, because a write goes on only when they are.
 *
 * Whatever fails (the opening of the database of the group, a rejection of `create`) is given to `failed`, answers `false` and is tried again after `retryMs`. **A rejected promise is never kept**: it would refuse every write of the group until a
 * restart, and a read that does not wait for the guard would leave it unhandled.
 *
 * @param options The database accessor, the creation, the report of a failure, the pause and the clock.
 * @returns The guard.
 */
export function createKeyIndexGuard(options: KeyIndexGuardOptions): KeyIndexGuard {
  const { databases, create, failed, retryMs, now } = options;
  const checked = new Map<string, { done: Promise<boolean>; retryAt: number | null }>();
  const attempt = async (principal: ScopeHolder, access: GroupAccess): Promise<boolean> => create(groupDatabaseFor(principal, access, databases), access.groupId);
  return {
    ensure: (principal, access) => {
      const key = access.groupId.toHexString();
      const known = checked.get(key);
      if (known !== undefined && (known.retryAt === null || now() < known.retryAt)) {
        return known.done;
      }
      const entry: { done: Promise<boolean>; retryAt: number | null } = { done: Promise.resolve(false), retryAt: null };
      entry.done = attempt(principal, access).then(
        (created) => {
          entry.retryAt = created ? null : now() + retryMs;
          return created;
        },
        (error: unknown) => {
          failed(error, access.groupId);
          entry.retryAt = now() + retryMs;
          return false;
        },
      );
      checked.set(key, entry);
      return entry.done;
    },
  };
}
