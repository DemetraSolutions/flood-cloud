import { MongoServerError } from 'mongodb';
import type { Collection, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { LIST_MAX_TIME_MS, listPipeline, pageOf } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { INTEGRATOR_GRANTS_LIST } from './integrators.list.ts';
import { grantFromDocument } from './integrators.mapper.ts';
import type { GrantActor, GrantStatus, IntegratorGrant } from './integrators.types.ts';

/** `E11000`: a document with the same key already exists. */
const DUPLICATE_KEY = 11000;

/** Most active grants one integrator is listed with (`GET /partner/v1/me`): a wide bound, never an unbounded read. */
export const MAX_GRANTS_PER_INTEGRATOR = 200;

/** A grant to insert: the whole document, built by the service. */
export type NewIntegratorGrant = Omit<IntegratorGrant, 'id'>;

/** A page of grants. */
export interface GrantPage {
  readonly grants: readonly IntegratorGrant[];
  readonly page: PageInfo;
}

/** The fields of a grant a change may set. */
export interface GrantChanges {
  readonly permissions?: IntegratorGrant['permissions'];
  readonly placeIds?: IntegratorGrant['placeIds'];
}

/** Reads and writes `common.integratorGrants`: what the groups granted to the integrators. */
export interface IntegratorGrantsRepository {
  /**
   * Inserts a grant.
   *
   * @param grant The grant, without its id.
   * @returns The grant as stored, or `null` when the integrator already has an active grant in the group (the unique partial index).
   */
  insert(grant: NewIntegratorGrant): Promise<IntegratorGrant | null>;
  /**
   * Finds a grant of a group, whatever its status.
   *
   * @param groupId Id of the group (from a verified access).
   * @param grantId Id of the grant.
   * @returns The grant, or `null` when the group has none with this id.
   */
  findInGroup(groupId: ObjectId, grantId: ObjectId): Promise<IntegratorGrant | null>;
  /**
   * Finds the active grant of an integrator in a group: the read of every request of the partner API.
   *
   * @param integratorId Id of the integrator (from the authentication).
   * @param groupId Id of the group.
   * @returns The grant, or `null` when there is none that is active.
   */
  findActive(integratorId: ObjectId, groupId: ObjectId): Promise<IntegratorGrant | null>;
  /**
   * Reads a page of the grants of a group, newest first.
   *
   * @param groupId Id of the group (from a verified access).
   * @param params Validated list parameters.
   * @param status Only the grants in this status, or `null` for all of them.
   * @param pendingOnly Only the grants waiting to be seen by the group administrator (`acknowledgedAt` is `null`; a document without the field is not pending).
   */
  list(groupId: ObjectId, params: ListParams, status: GrantStatus | null, pendingOnly: boolean): Promise<GrantPage>;
  /**
   * Reads the active grants of an integrator, newest first, at most {@link MAX_GRANTS_PER_INTEGRATOR}.
   *
   * @param integratorId Id of the integrator (from the authentication).
   */
  activeOfIntegrator(integratorId: ObjectId): Promise<IntegratorGrant[]>;
  /**
   * Changes an active grant with one conditional write.
   *
   * @param groupId Id of the group (from a verified access).
   * @param grantId Id of the grant.
   * @param changes The fields to set.
   * @param at When, and who: the audit fields.
   * @returns The grant as it is now, or `null` when the group has no active grant with this id.
   */
  update(groupId: ObjectId, grantId: ObjectId, changes: GrantChanges, at: Date, by: GrantActor): Promise<IntegratorGrant | null>;
  /**
   * Revokes an active grant with one conditional write, so it is recorded once.
   *
   * @param groupId Id of the group (from a verified access).
   * @param grantId Id of the grant.
   * @param at When, and who.
   * @returns The grant as it is now, or `null` when the group has none with this id; `changed` is `false` when it was already revoked.
   */
  revoke(groupId: ObjectId, grantId: ObjectId, at: Date, by: GrantActor): Promise<{ readonly grant: IntegratorGrant; readonly changed: boolean } | null>;
  /**
   * Marks a grant as seen by the group administrator with one conditional write (only while `acknowledgedAt` is `null`), whatever the status of the grant.
   *
   * @param groupId Id of the group (from a verified access).
   * @param grantId Id of the grant.
   * @param at When it was seen.
   * @returns The grant as it is now, or `null` when the group has none with this id; `changed` is `false` when it was already seen.
   */
  acknowledge(groupId: ObjectId, grantId: ObjectId, at: Date): Promise<{ readonly grant: IntegratorGrant; readonly changed: boolean } | null>;
}

/**
 * Builds the repository of the grants over the common database.
 *
 * @param databases Database accessor.
 */
export function createIntegratorGrantsRepository(databases: Databases): IntegratorGrantsRepository {
  const grants = (): Collection<Document> => databases.common().collection('integratorGrants');
  return {
    insert: async (grant) => {
      try {
        const result = await grants().insertOne({ ...grant });
        return { ...grant, id: result.insertedId };
      } catch (error) {
        if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
          return null;
        }
        throw error;
      }
    },

    findInGroup: async (groupId, grantId) => {
      const document = await grants().findOne({ _id: grantId, groupId }, { maxTimeMS: LIST_MAX_TIME_MS });
      return document === null ? null : grantFromDocument(document);
    },

    findActive: async (integratorId, groupId) => {
      const document = await grants().findOne({ integratorId, groupId, status: 'active' }, { maxTimeMS: LIST_MAX_TIME_MS });
      return document === null ? null : grantFromDocument(document);
    },

    list: async (groupId, params, status, pendingOnly) => {
      // `$type: 'null'` matches a stored null only, not a missing field: a grant written before the field existed is not pending.
      const match = { groupId, ...(status === null ? {} : { status }), ...(pendingOnly ? { acknowledgedAt: { $type: 'null' } } : {}) };
      const documents = await grants()
        .aggregate(listPipeline(match, params, INTEGRATOR_GRANTS_LIST, { integratorId: 1, groupId: 1, permissions: 1, placeIds: 1, status: 1, grantedBy: 1, grantedAt: 1, updatedAt: 1, updatedBy: 1, revokedAt: 1, revokedBy: 1, acknowledgedAt: 1 }), { maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      const { items, page } = pageOf(documents, params);
      return { grants: items.map(grantFromDocument), page };
    },

    activeOfIntegrator: async (integratorId) =>
      (await grants().find({ integratorId, status: 'active' }, { sort: { grantedAt: -1, _id: -1 }, limit: MAX_GRANTS_PER_INTEGRATOR, maxTimeMS: LIST_MAX_TIME_MS }).toArray()).map(grantFromDocument),

    update: async (groupId, grantId, changes, at, by) => {
      const document = await grants().findOneAndUpdate({ _id: grantId, groupId, status: 'active' }, { $set: { ...changes, updatedAt: at, updatedBy: by, acknowledgedAt: by.onBehalf ? null : at } }, { returnDocument: 'after' });
      return document === null ? null : grantFromDocument(document);
    },

    revoke: async (groupId, grantId, at, by) => {
      const revoked = await grants().findOneAndUpdate({ _id: grantId, groupId, status: 'active' }, { $set: { status: 'revoked', revokedAt: at, revokedBy: by, updatedAt: at, updatedBy: by, acknowledgedAt: by.onBehalf ? null : at } }, { returnDocument: 'after' });
      if (revoked !== null) {
        return { grant: grantFromDocument(revoked), changed: true };
      }
      const existing = await grants().findOne({ _id: grantId, groupId }, { maxTimeMS: LIST_MAX_TIME_MS });
      return existing === null ? null : { grant: grantFromDocument(existing), changed: false };
    },

    acknowledge: async (groupId, grantId, at) => {
      const seen = await grants().findOneAndUpdate({ _id: grantId, groupId, acknowledgedAt: { $type: 'null' } }, { $set: { acknowledgedAt: at } }, { returnDocument: 'after' });
      if (seen !== null) {
        return { grant: grantFromDocument(seen), changed: true };
      }
      const existing = await grants().findOne({ _id: grantId, groupId }, { maxTimeMS: LIST_MAX_TIME_MS });
      return existing === null ? null : { grant: grantFromDocument(existing), changed: false };
    },
  };
}
