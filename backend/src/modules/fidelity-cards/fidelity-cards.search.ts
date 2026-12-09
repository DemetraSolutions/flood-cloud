import type { Databases } from '../../db/databases.ts';
import { equalsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan, textField } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/** The read of the global search over the loyalty cards of a group. */
export interface CardsSearchRepository {
  /**
   * The compact read of the global search over the loyalty cards of a verified group: the cards whose code is exactly the text, and (when the codes of the cards of the contacts whose name matches the text are given) the cards that have
   * one of those codes, at most six of each, with their `code` only, within the time limit of the search.
   *
   * @param principal The authenticated caller (or any holder of the verified access).
   * @param access Verified access to the group.
   * @param text The searched text, trimmed.
   * @param holderCodes The codes of the cards of the contacts whose name contains the text, as the list of cards finds them (none when no contact matches).
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(principal: ScopeHolder, access: GroupAccess, text: string, holderCodes: readonly string[]): Promise<SearchRead>;
}

/**
 * Builds the search repository of the loyalty cards, over the group database opened from the verified access.
 *
 * @param databases Database accessor.
 */
export function createCardsSearchRepository(databases: Databases): CardsSearchRepository {
  return {
    search: (principal, access, text, holderCodes) => {
      const collection = groupDatabaseFor(principal, access, databases).collection('fidelity_cards');
      const plan = searchPlan(text, { visible: {}, exact: equalsText('code', text), name: holderCodes.length === 0 ? null : { code: { $in: [...holderCodes] } }, title: textField('code'), prefixes: [], projection: { code: 1 } });
      return runSearchPlan(plan, (pipeline) => collection.aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
