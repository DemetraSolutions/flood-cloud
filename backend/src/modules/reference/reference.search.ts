import type { Databases } from '../../db/databases.ts';
import { containsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan, textField } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { groupsScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';

/** The read of the global search over the groups. */
export interface GroupsSearchRepository {
  /**
   * The compact read of the global search over the groups of the caller's perimeter: the ones not in the trash whose name contains the text, at most six (`name` only), within the time limit of the search. Whoever is not the platform
   * never sees a suspended group, whatever his scope holds (the same rule as the list of the groups).
   *
   * @param principal The authenticated caller.
   * @param text The searched text, trimmed.
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(principal: AuthPrincipal, text: string): Promise<SearchRead>;
}

/**
 * Builds the search repository of the groups, over `common.groups`.
 *
 * @param databases Database accessor.
 */
export function createGroupsSearchRepository(databases: Databases): GroupsSearchRepository {
  return {
    search: (principal, text) => {
      const conditions = [{ trash: { $ne: true } }, ...(principal.scope.kind === 'platform' ? [] : [{ status: true }])];
      const plan = searchPlan(text, {
        visible: withScope(groupsScopeFilter(principal.scope), { $and: conditions }),
        exact: null,
        name: containsText('name', text),
        title: textField('name'),
        prefixes: [textField('name')],
        projection: { name: 1 },
      });
      return runSearchPlan(plan, (pipeline) => databases.common().collection('groups').aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
