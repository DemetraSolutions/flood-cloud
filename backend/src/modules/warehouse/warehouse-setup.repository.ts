import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror, readWarehousePlaces } from '../../shared/security/scope/group-mirror.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { UserScope } from '../../shared/security/scope/scope.ts';
import { companiesScopeFilter, placesScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';

/** The reads the setup of the warehouse and the author of a movement need. */
export interface WarehouseSetupRepository {
  /**
   * The points of sale of the group inside the perimeter of the caller, not in the trash, by name, with their storages (stored documents, only the fields of the setup).
   *
   * @param limit How many at most.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findPlaces(principal: ScopeHolder, access: GroupAccess, limit: number): Promise<Document[]>;
  /**
   * The names of some companies of the perimeter of the caller (a company outside it, in the trash or of another group is simply missing).
   *
   * @param ids The companies of the places read.
   * @returns The names by hexadecimal id.
   */
  companyNames(principal: ScopeHolder & { readonly scope: UserScope }, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The name a user is shown with: the first name and the surname (never the username); `null` when the user does not exist, has none, or **does not belong to the group of the access** (a user of another group, a platform administrator or a dealer is never named). Of the user only these two fields are read.
   *
   * @param access The verified group access: only the users of this group are named.
   * @param userId The author of a movement.
   */
  authorName(access: GroupAccess, userId: ObjectId): Promise<string | null>;
  /**
   * The same read as {@link WarehouseSetupRepository.authorName} for a whole page, in **one** query (never one per row): the names of the users of the group of the access among `userIds`; a user who does not exist, has no name, or is not of the group is simply missing.
   *
   * @param access The verified group access: only the users of this group are named.
   * @param userIds The authors to name (at most a page).
   * @returns The names by hexadecimal user id.
   */
  authorNames(access: GroupAccess, userIds: readonly ObjectId[]): Promise<Map<string, string>>;
}

/**
 * Builds the repository of the setup over the copies of the group (`common.places`, `common.companies`) and `common.users`.
 *
 * @param databases Database accessor.
 */
export function createWarehouseSetupRepository(databases: Databases): WarehouseSetupRepository {
  const repository: WarehouseSetupRepository = {
    findPlaces: (principal, access, limit) => readWarehousePlaces(principal, access, databases, placesScopeFilter(principal.scope), limit),

    companyNames: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const companies = await groupMirror(principal, access, databases, 'companies').find(withScope(companiesScopeFilter(principal.scope), { _id: { $in: [...ids] }, trash: { $ne: true } }), { projection: { name: 1 }, limit: ids.length });
      return new Map(companies.map((company) => [company._id.toHexString(), typeof company['name'] === 'string' ? company['name'] : '']));
    },

    authorNames: async (access, userIds) => {
      const names = new Map<string, string>();
      if (userIds.length === 0) {
        return names;
      }
      const users = await bounded(() => databases.common().collection('users').find({ _id: { $in: [...userIds] }, groupId: access.groupId }, { projection: { name: 1, surname: 1 }, limit: userIds.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
      for (const user of users) {
        const person = `${text(user['name'])} ${text(user['surname'])}`.trim();
        if (person !== '') {
          names.set(user._id.toHexString(), person);
        }
      }
      return names;
    },

    authorName: async (access, userId) => (await repository.authorNames(access, [userId])).get(userId.toHexString()) ?? null,
  };
  return repository;
}
