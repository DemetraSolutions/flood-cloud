import type { Collection, Document, Filter, ObjectId } from 'mongodb';
import { GROUPS_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import type { PublicApiLimits } from '../../shared/security/public-api-limits.ts';
import { API_KEY_SET_PROJECTION, BUILT_IN_PUBLIC_API_LIMITS, GROUP_PROJECTION, fromLegacy, readIntegrationKey } from './group.mapper.ts';
import { PROVIDERS } from './group.types.ts';
import type { LegacyGroupDocument, LegacyGroupUpdate, MappedGroup, Provider } from './group.types.ts';

/** The result of {@link ManagedGroupsRepository.updateOwned}. */
/** `flagsChanged`: a feature flag of `requireFlags` no longer has the value the update was decided on (nothing was changed). `raced`: a guard of the keys of the update (written only if absent, still present, still off) no longer holds because of a request made since the group was read (nothing was changed). */
export type GroupUpdateOutcome = 'updated' | 'notFound' | 'malformed' | 'raced' | 'flagsChanged';

/** Reads and updates the shared legacy `common.groups` collection, translating it to the domain model. The state used to authorize access lives in the scope repositories. */
export interface ManagedGroupsRepository {
  /**
   * Reads a group by id with the fields the domain maps and nothing else (no API key, host or integration key is loaded: whether a key is set is computed by the database).
   *
   * @param id Id of the group.
   * @returns The group and its anomalies, or `null` when it does not exist.
   */
  findById(id: ObjectId): Promise<MappedGroup | null>;
  /**
   * Applies an update built by `toLegacyUpdate` (`$set`, and `$unset` for the date of the trash when a group is restored). The update is refused if it touches a field the backend does not own, and it is not
   * applied when a container it writes into (`settings`, `settings.stats`, `settings.integrations`, a provider) holds something that is
   * not an object, which would make the database fail: the group is left as it is.
   *
   * @param id Id of the group.
   * @param update `$set` update.
   * Paths in `update.requireAbsent` are added to the filter as "no key stored there": the generated integration keys are thereby written by the first request only, in the same atomic update as the rest.
   * Paths in `update.requirePresent` must hold a key and paths in `update.requireOff` must not be on: an integration is thereby never left on without a key by two concurrent requests.
   *
   * @returns `updated`, `notFound` when the group does not exist, `malformed` when a container of the document is not an object, `raced` when a guard of the keys (written only if absent, still present, still off) no longer holds.
   * @throws {Error} If the update contains a field outside the owned fields.
   */
  updateOwned(id: ObjectId, update: LegacyGroupUpdate): Promise<GroupUpdateOutcome>;
  /**
   * Reads the key of one integration of a group, in clear, with a projection on that single field: the only read of a key in the backend, behind a permission of its own.
   *
   * @param id Id of the group.
   * @param provider The integration.
   * @returns The key, `null` when the integration has no valid key; `undefined` when the group does not exist.
   */
  findIntegrationKey(id: ObjectId, provider: Provider): Promise<string | null | undefined>;
}

/** The containers a dotted path is written into: `a.b.c` needs `a` and `a.b`. */
function containersOf(paths: readonly string[]): string[] {
  const containers = new Set<string>();
  for (const path of paths) {
    const segments = path.split('.');
    for (let length = 1; length < segments.length; length += 1) {
      containers.add(segments.slice(0, length).join('.'));
    }
  }
  return [...containers];
}

/**
 * Builds the groups repository over `common.groups`. The only code that knows the legacy document shape of a group.
 *
 * @param databases Database accessor.
 * @param publicApiDefaults The platform defaults of the limits of a public API key, which a group without limits of its own shows.
 */
export function createManagedGroupsRepository(databases: Databases, publicApiDefaults: PublicApiLimits = BUILT_IN_PUBLIC_API_LIMITS): ManagedGroupsRepository {
  const groups = (): Collection<Document> => databases.common().collection('groups');
  const owned = new Set(GROUPS_OWNED_FIELDS);
  return {
    findById: async (id) => {
      // An aggregation, not a `find`, so that whether each integration key is set is computed in the database and the keys themselves are never loaded.
      const [document] = await groups()
        .aggregate([{ $match: { _id: id } }, { $project: { ...GROUP_PROJECTION, ...API_KEY_SET_PROJECTION } }], { maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      return document === undefined ? null : fromLegacy(document as LegacyGroupDocument, publicApiDefaults);
    },

    updateOwned: async (id, update) => {
      const operators = Object.keys(update).filter((key) => key !== '$set' && key !== '$unset' && key !== 'requireAbsent' && key !== 'requirePresent' && key !== 'requireOff' && key !== 'requireFlags');
      if (operators.length > 0) {
        throw new Error('Refusing an update with operators other than $set');
      }
      const fields = [...Object.keys(update.$set), ...Object.keys(update.$unset ?? {})];
      const foreign = [...fields, ...(update.requireAbsent ?? []), ...(update.requirePresent ?? []), ...(update.requireOff ?? []), ...Object.keys(update.requireFlags ?? {})].filter((field) => !owned.has(field));
      if (foreign.length > 0) {
        throw new Error(`Refusing to write fields the backend does not own: ${foreign.join(', ')}`);
      }
      const intact: Filter<Document>[] = containersOf(fields).map((path) => ({ $or: [{ [path]: { $exists: false } }, { [path]: { $type: 'object' } }] }));
      // A key is "absent" when it is not a non-empty text: the same rule that decides `apiKeySet`.
      const absent: Filter<Document>[] = (update.requireAbsent ?? []).map((path) => ({ [path]: { $not: { $type: 'string', $ne: '' } } }));
      const present: Filter<Document>[] = (update.requirePresent ?? []).map((path) => ({ [path]: { $type: 'string', $ne: '' } }));
      const off: Filter<Document>[] = (update.requireOff ?? []).map((path) => ({ [path]: { $ne: true } }));
      const guards = [...absent, ...present, ...off];
      const flags: Filter<Document>[] = Object.entries(update.requireFlags ?? {}).map(([path, value]) => ({ [path]: value ? true : { $ne: true } }));
      const only = (conditions: Filter<Document>[]): Filter<Document> => (conditions.length === 0 ? { _id: id } : { _id: id, $and: conditions });
      const result = await groups().updateOne(only([...intact, ...guards, ...flags]), { $set: { ...update.$set }, ...(update.$unset === undefined ? {} : { $unset: { ...update.$unset } }) });
      if (result.matchedCount === 1) {
        return 'updated';
      }
      if ((await groups().countDocuments({ _id: id }, { limit: 1 })) === 0) {
        return 'notFound';
      }
      // The containers are fine and the group exists: the update was refused only by the guard of a key written meanwhile.
      if (flags.length > 0 && (await groups().countDocuments(only([...intact, ...guards]), { limit: 1 })) === 1) {
        return 'flagsChanged';
      }
      return guards.length > 0 && (await groups().countDocuments(only(intact), { limit: 1 })) === 1 ? 'raced' : 'malformed';
    },

    findIntegrationKey: async (id, provider) => {
      if (!(PROVIDERS as readonly string[]).includes(provider)) {
        throw new Error(`Refusing to read the key of "${provider}": not in the list of providers`);
      }
      const document = await groups().findOne({ _id: id }, { projection: { _id: 0, [`settings.integrations.${provider}.apiKey`]: 1 }, maxTimeMS: LIST_MAX_TIME_MS });
      return document === null ? undefined : readIntegrationKey(document, provider);
    },
  };
}
