import type { Collection, Db, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { GROUP_INDEX_RETRY_MS, createGroupIndexGuard } from '../../shared/security/scope/group-index-guard.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/** The unique index of the names of the tags of a group, without regard to case (`nameLower` is the normalized name). */
export const CRM_TAGS_NAME_INDEX = Object.freeze({ key: Object.freeze({ nameLower: 1 as const }), options: Object.freeze({ name: 'nameLower_1', unique: true }) });

/** The unique index of the names of the saved segments of a group, without regard to case. */
export const CRM_SEGMENTS_NAME_INDEX = Object.freeze({ key: Object.freeze({ nameLower: 1 as const }), options: Object.freeze({ name: 'nameLower_1', unique: true }) });

/** The unique index that makes a tag on a customer exist at most once (and the manual and the earned writers meet on it). */
export const CRM_CUSTOMER_TAGS_PAIR_INDEX = Object.freeze({ key: Object.freeze({ customerId: 1 as const, tagId: 1 as const }), options: Object.freeze({ name: 'customerId_1_tagId_1', unique: true }) });

/** The index the statistics service reads the stored tags with (`tagId` in the ids it was sent), and the one the deletion of a tag removes its assignments with. */
export const CRM_CUSTOMER_TAGS_TAG_INDEX = Object.freeze({ key: Object.freeze({ tagId: 1 as const }), options: Object.freeze({ name: 'tagId_1' }) });

/** The `codeName` of the answers that say the index is, or is being, there already: they are not a failure. */
const ALREADY_THERE: readonly string[] = ['IndexBuildAlreadyInProgress', 'IndexOptionsConflict', 'IndexKeySpecsConflict'];

/** Creates one index: `true` when it is there (made now, before or being built), `false` after logging the failure (the name and the code of the error, never the text of the server's message). */
async function createOne(collection: Collection<Document>, spec: { readonly key: Readonly<Record<string, 1>>; readonly options: { readonly name: string; readonly unique?: true } }, groupId: ObjectId, logger: Logger): Promise<boolean> {
  try {
    await collection.createIndex({ ...spec.key }, { ...spec.options });
    return true;
  } catch (error) {
    const failure = error as { readonly name?: unknown; readonly code?: unknown; readonly codeName?: unknown };
    const fields = { groupId: groupId.toHexString(), index: spec.options.name, errorName: String(failure.name), errorCode: typeof failure.code === 'number' ? failure.code : null };
    if (typeof failure.codeName === 'string' && ALREADY_THERE.includes(failure.codeName)) {
      logger.info('an index of the CRM tags exists already or is being built', fields);
      return true;
    }
    logger.error('an index of the CRM tags could not be created', fields);
    return false;
  }
}

/**
 * Creates the indexes of the collections of the CRM tags in a group database (the unique names of tags and segments, the unique pair customer and tag, and the index by tag), never failing: it logs how it went. Every index is always tried.
 *
 * @param db The group database.
 * @param groupId The group, for the log.
 * @param logger Where the outcome is reported.
 * @returns `true` when all are there, `false` when one could not be created (the guard tries again later).
 */
export async function createCrmIndexes(db: Db, groupId: ObjectId, logger: Logger): Promise<boolean> {
  // Literal collection names: the collection registry check requires them.
  const tags = await createOne(db.collection('crm_tags'), CRM_TAGS_NAME_INDEX, groupId, logger);
  const segments = await createOne(db.collection('crm_segments'), CRM_SEGMENTS_NAME_INDEX, groupId, logger);
  const pair = await createOne(db.collection('crm_customer_tags'), CRM_CUSTOMER_TAGS_PAIR_INDEX, groupId, logger);
  const byTag = await createOne(db.collection('crm_customer_tags'), CRM_CUSTOMER_TAGS_TAG_INDEX, groupId, logger);
  return tags && segments && pair && byTag;
}

/** Makes sure a group has the indexes of the CRM tags before this process writes its first tag, segment or assignment, and says whether they are there. */
export interface CrmIndexGuard {
  /**
   * Starts the creation of the indexes if this process has not checked the group yet (once per group and process; a failure is tried again only after the retry interval) and waits for it. It never rejects.
   *
   * @param principal The caller, whose perimeter the access is checked against.
   * @param access A verified group access.
   * @returns `true` when the unique indexes are there; `false` when their creation failed (a writer refuses the write: a unique pair or name that is not enforced would let duplicates in).
   */
  ensure(principal: ScopeHolder, access: GroupAccess): Promise<boolean>;
}

/**
 * Builds the guard of the indexes: once per group and process; a failure is tried again after {@link GROUP_INDEX_RETRY_MS}. Its promise never rejects, and its answer says whether the indexes are there, so a write refuses to go on without them.
 *
 * @param databases Database accessor.
 * @param logger Where the outcome is reported.
 * @param now Clock in epoch milliseconds (tests move it).
 */
export function createCrmIndexGuard(databases: Databases, logger: Logger, now: () => number = Date.now): CrmIndexGuard {
  const outcomes = new Map<string, boolean>();
  const inner = createGroupIndexGuard(
    databases,
    async (db, groupId) => {
      const created = await createCrmIndexes(db, groupId, logger);
      outcomes.set(groupId.toHexString(), created);
      return created;
    },
    GROUP_INDEX_RETRY_MS,
    now,
  );
  return {
    ensure: async (principal, access) => {
      await inner.ensure(principal, access);
      return outcomes.get(access.groupId.toHexString()) === true;
    },
  };
}
