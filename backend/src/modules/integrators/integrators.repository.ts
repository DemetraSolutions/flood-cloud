import { MongoServerError } from 'mongodb';
import type { Collection, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { LIST_MAX_TIME_MS, listPipeline, listSearch, pageOf } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { INTEGRATORS_LIST } from './integrators.list.ts';
import { integratorFromDocument } from './integrators.mapper.ts';
import type { Integrator, IntegratorKey, IntegratorStatus, PlatformManager } from './integrators.types.ts';

/** `E11000`: a document with the same key already exists. */
const DUPLICATE_KEY = 11000;

/** An integrator to insert: the whole document, built by the service. */
export type NewIntegrator = Omit<Integrator, 'id'>;

/** A page of integrators. */
export interface IntegratorPage {
  readonly integrators: readonly Integrator[];
  readonly page: PageInfo;
}

/** The fields of an integrator a change may set (the service builds them, never the client). */
export interface IntegratorChanges {
  readonly name?: string;
  readonly legalName?: string;
  readonly securityContact?: string;
  readonly termsVersion?: string;
  readonly termsAcceptedAt?: Date;
  readonly maxPermissions?: Integrator['maxPermissions'];
  readonly ipAllowlist?: Integrator['ipAllowlist'];
  readonly limits?: Integrator['limits'];
}

/** The outcome of adding a key. */
export type AddKeyResult = { readonly outcome: 'added'; readonly integrator: Integrator } | { readonly outcome: 'full' } | { readonly outcome: 'unavailable' };

/** The lowercase form of a name by which two integrators are told apart. */
export function nameKeyOf(name: string): string {
  return name.normalize('NFKC').toLowerCase();
}

/** Reads and writes `common.integrators`: the platform integrators and their public keys. */
export interface IntegratorsRepository {
  /**
   * Inserts an integrator.
   *
   * @param integrator The integrator, without its id.
   * @returns The integrator as stored.
   * @throws {AppError} `CONFLICT` (`name`/`taken`) when another integrator has the same name, whatever its case.
   */
  insert(integrator: NewIntegrator): Promise<Integrator>;
  /**
   * Finds an integrator by its id, whatever its status.
   *
   * @param id Id of the integrator.
   * @returns The integrator, or `null`.
   */
  findById(id: ObjectId): Promise<Integrator | null>;
  /**
   * Reads a page of the registry.
   *
   * @param params Validated list parameters.
   * @param status Only the integrators in this status, or `null` for all of them.
   */
  list(params: ListParams, status: IntegratorStatus | null): Promise<IntegratorPage>;
  /**
   * Changes an integrator that is not revoked with one conditional write.
   *
   * @param id Id of the integrator.
   * @param changes The fields to set.
   * @param at When, and who: the audit fields.
   * @returns The integrator as it is now, or `null` when it does not exist or is revoked.
   * @throws {AppError} `CONFLICT` (`name`/`taken`) when another integrator has the new name.
   */
  update(id: ObjectId, changes: IntegratorChanges, at: Date, by: PlatformManager): Promise<Integrator | null>;
  /**
   * Adds a key with one conditional write: the integrator must be active or suspended, and at most `maxActive` keys that still work (not revoked, not expired at `at`) are left after the write.
   *
   * @param id Id of the integrator.
   * @param key The key.
   * @param at When, and who: the audit fields.
   * @param maxActive The most keys that work at the same time.
   */
  addKey(id: ObjectId, key: IntegratorKey, at: Date, by: PlatformManager, maxActive: number): Promise<AddKeyResult>;
  /**
   * Revokes a key that was not revoked with one conditional write.
   *
   * @param id Id of the integrator.
   * @param kid The key.
   * @param at When, and who: the audit fields.
   * @returns The integrator as it is now, or `null` when it has no such key that works (or none at all).
   */
  revokeKey(id: ObjectId, kid: string, at: Date, by: PlatformManager): Promise<Integrator | null>;
  /**
   * Moves an integrator from one of the given statuses to another with one conditional write.
   *
   * @param id Id of the integrator.
   * @param from The statuses the move is allowed from.
   * @param to The new status.
   * @param at When, and who: the audit fields.
   * @returns The integrator as it is now, or `null` when it does not exist or is in none of the `from` statuses.
   */
  setStatus(id: ObjectId, from: readonly IntegratorStatus[], to: IntegratorStatus, at: Date, by: PlatformManager): Promise<Integrator | null>;
  /**
   * The names of some integrators, by hexadecimal id.
   *
   * @param ids The integrators (at most a page of grants).
   */
  names(ids: readonly ObjectId[]): Promise<Map<string, string>>;
}

/**
 * Builds the repository of the integrators over the common database.
 *
 * @param databases Database accessor.
 */
export function createIntegratorsRepository(databases: Databases): IntegratorsRepository {
  const integrators = (): Collection<Document> => databases.common().collection('integrators');
  const conflict = (error: unknown): never => {
    throw error instanceof MongoServerError && error.code === DUPLICATE_KEY ? new AppError('CONFLICT', { details: [{ field: 'name', issue: 'taken' }] }) : error;
  };
  return {
    insert: async (integrator) => {
      const result = await integrators()
        .insertOne({ ...integrator, nameKey: nameKeyOf(integrator.name) })
        .catch(conflict);
      return { ...integrator, id: result.insertedId };
    },

    findById: async (id) => {
      const document = await integrators().findOne({ _id: id }, { maxTimeMS: LIST_MAX_TIME_MS });
      return document === null ? null : integratorFromDocument(document);
    },

    list: async (params, status) => {
      const match = { ...(status === null ? {} : { status }), ...listSearch(params, INTEGRATORS_LIST) };
      const documents = await integrators()
        .aggregate(listPipeline(match, params, INTEGRATORS_LIST, { name: 1, legalName: 1, securityContact: 1, termsVersion: 1, termsAcceptedAt: 1, maxPermissions: 1, ipAllowlist: 1, limits: 1, status: 1, keys: 1, createdAt: 1, createdBy: 1, updatedAt: 1, updatedBy: 1, statusChangedAt: 1, statusChangedBy: 1, nameKey: 1 }), { maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      const { items, page } = pageOf(documents, params);
      return { integrators: items.map(integratorFromDocument), page };
    },

    update: async (id, changes, at, by) => {
      const document = await integrators()
        .findOneAndUpdate(
          { _id: id, status: { $ne: 'revoked' } },
          { $set: { ...changes, ...(changes.name === undefined ? {} : { nameKey: nameKeyOf(changes.name) }), updatedAt: at, updatedBy: by } },
          { returnDocument: 'after' },
        )
        .catch(conflict);
      return document === null ? null : integratorFromDocument(document);
    },

    addKey: async (id, key, at, by, maxActive) => {
      const working = { $filter: { input: '$keys', as: 'key', cond: { $and: [{ $eq: ['$$key.revokedAt', null] }, { $gt: ['$$key.expiresAt', at] }] } } };
      const document = await integrators().findOneAndUpdate(
        { _id: id, status: { $in: ['active', 'suspended'] }, $expr: { $lt: [{ $size: working }, maxActive] } },
        { $push: { keys: { ...key } } as Document, $set: { updatedAt: at, updatedBy: by } },
        { returnDocument: 'after' },
      );
      if (document !== null) {
        return { outcome: 'added', integrator: integratorFromDocument(document) };
      }
      const existing = await integrators().findOne({ _id: id, status: { $in: ['active', 'suspended'] } }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS });
      return { outcome: existing === null ? 'unavailable' : 'full' };
    },

    revokeKey: async (id, kid, at, by) => {
      const document = await integrators().findOneAndUpdate(
        { _id: id, keys: { $elemMatch: { kid, revokedAt: null } } },
        { $set: { 'keys.$[key].revokedAt': at, updatedAt: at, updatedBy: by } },
        { arrayFilters: [{ 'key.kid': kid, 'key.revokedAt': null }], returnDocument: 'after' },
      );
      return document === null ? null : integratorFromDocument(document);
    },

    setStatus: async (id, from, to, at, by) => {
      const document = await integrators().findOneAndUpdate({ _id: id, status: { $in: [...from] } }, { $set: { status: to, statusChangedAt: at, statusChangedBy: by, updatedAt: at, updatedBy: by } }, { returnDocument: 'after' });
      return document === null ? null : integratorFromDocument(document);
    },

    names: async (ids) => {
      const found = await integrators().find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray();
      return new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), document['name'] as string]));
    },
  };
}
