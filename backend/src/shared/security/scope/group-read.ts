import type { ObjectId } from 'mongodb';
import type { Response } from 'express';
import type { GroupAccessInfo } from './groups.repository.ts';

/**
 * What the authentication of a request read about the group of its credential in `common.groups`, kept for the rest of that one request so that the group access check does not read the same
 * document a second time. It is never a cache: it lives in `res.locals`, so it ends with the request, and it is never shared between requests, instances or callers.
 */
export interface GroupRead {
  /** The group that was read. */
  readonly groupId: ObjectId;
  /** Its state as the repository returned it (the same value `GroupsRepository.findAccess` gives). */
  readonly info: GroupAccessInfo;
}

/** Every read stored by {@link rememberGroupRead}: {@link recallGroupRead} gives back nothing else, so an object placed in `res.locals` any other way is ignored. */
const remembered = new WeakSet<GroupRead>();

/**
 * Stores, for the current request only, what an authentication has just read about the group of its credential.
 *
 * Only an authentication middleware calls it, right after its own read of `common.groups`, with the id it queried: the id of the stored user, store key or API key, never a value of the client.
 *
 * @param res The response of the request (its `locals` hold the read).
 * @param groupId The id that was queried.
 * @param info What the repository returned for it.
 * @throws {Error} If the document returned is not the one of `groupId` (a bug of the caller: nothing is stored).
 */
export function rememberGroupRead(res: Response, groupId: ObjectId, info: GroupAccessInfo): void {
  if (!info.group._id.equals(groupId)) {
    throw new Error('Group read stored for a group other than the one that was read');
  }
  const read: GroupRead = Object.freeze({ groupId, info });
  remembered.add(read);
  res.locals.groupRead = read;
}

/**
 * Gives back what the authentication of this request read about a group, only when it is exactly that group: the id asked for must be equal to the id that was queried and to the `_id` of the
 * stored document. For any other id, and for a request whose authentication read no group (a PSA, a dealer, an MCP token), there is nothing to give back and the caller reads the database as usual.
 *
 * @param res The response of the request.
 * @param groupId The group the caller is about to check.
 * @returns The state read by the authentication, or `undefined` when it must be read again.
 */
export function recallGroupRead(res: Response, groupId: ObjectId): GroupAccessInfo | undefined {
  const read = res.locals.groupRead;
  if (read === undefined || !remembered.has(read)) {
    return undefined;
  }
  return read.groupId.equals(groupId) && read.info.group._id.equals(groupId) ? read.info : undefined;
}
