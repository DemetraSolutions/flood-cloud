import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { containsText, equalsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan, textField } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { withScope } from '../../shared/security/scope/scope-filters.ts';
import { normalizeUsername } from '../../shared/security/username.ts';

/** The read of the global search over the users. */
export interface UsersSearchRepository {
  /**
   * The compact read of the global search over the users inside a perimeter: the ones not in the trash whose user name is exactly the text (normalized as the login does), and the ones whose user name, first name, surname or e-mail
   * contains it, at most six of each (user name, names and group only), within the time limit of the search. The PIN, the password and the picture are never read.
   *
   * @param scopeFilter The users the caller sees (`usersScopeFilter`, in the group for the search of one group), computed by the caller from his own scope.
   * @param text The searched text, trimmed.
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(scopeFilter: Filter<Document>, text: string): Promise<SearchRead>;
}

/**
 * Builds the search repository of the users, over `common.users`.
 *
 * @param databases Database accessor.
 */
export function createUsersSearchRepository(databases: Databases): UsersSearchRepository {
  const fullName: Document = { $trim: { input: { $concat: [textField('name'), ' ', textField('surname')] } } };
  const title: Document = { $cond: [{ $eq: [fullName, ''] }, textField('userName'), fullName] };
  return {
    search: (scopeFilter, text) => {
      const plan = searchPlan(text, {
        visible: withScope(scopeFilter, { trash: { $ne: true } }),
        exact: equalsText('userName', normalizeUsername(text)),
        name: { $or: [containsText('userName', text), containsText('name', text), containsText('surname', text), containsText('email', text)] },
        title,
        prefixes: [textField('userName'), textField('name'), textField('surname'), fullName],
        projection: { userName: 1, name: 1, surname: 1, groupId: 1 },
      });
      return runSearchPlan(plan, (pipeline) => databases.common().collection('users').aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
