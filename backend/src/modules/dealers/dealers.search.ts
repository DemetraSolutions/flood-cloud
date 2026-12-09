import type { Databases } from '../../db/databases.ts';
import { containsText, equalsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan, textField } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';

/** The read of the global search over the dealers. */
export interface DealersSearchRepository {
  /**
   * The compact read of the global search over the dealers: the ones whose VAT number is exactly the text, and the ones whose business name contains it, at most six of each (`businessName` and `vatNumber` only), within the time
   * limit of the search. The dealers have no trash and no perimeter: the permission that reads them is the platform's alone.
   *
   * @param text The searched text, trimmed.
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(text: string): Promise<SearchRead>;
}

/**
 * Builds the search repository of the dealers, over `common.dealers`.
 *
 * @param databases Database accessor.
 */
export function createDealersSearchRepository(databases: Databases): DealersSearchRepository {
  return {
    search: (text) => {
      const plan = searchPlan(text, {
        visible: {},
        exact: equalsText('vatNumber', text),
        name: containsText('businessName', text),
        title: textField('businessName'),
        prefixes: [textField('businessName')],
        projection: { businessName: 1, vatNumber: 1 },
      });
      return runSearchPlan(plan, (pipeline) => databases.common().collection('dealers').aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
