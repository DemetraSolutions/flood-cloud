import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { equalsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { contactName } from '../group-lookup/lookup.repository.ts';
import { contactNameStages } from './contacts.name-stages.ts';
import { CONTACT_CODE_FIELDS } from './contacts.service.ts';

/** The read of the global search over the contacts of a group. */
export interface ContactsSearchRepository {
  /**
   * The compact read of the global search over the contacts of a verified group (customers, suppliers and the others): the ones not in the trash whose code, tax code, VAT number, card code or e-mail is exactly the text, and the ones whose
   * company name, first name or surname contains it (with two words, in either order), at most six of each, within the time limit of the search. A personal text in the legacy encrypted format is never matched, shown or returned as a name.
   *
   * @param principal The authenticated caller (or any holder of the verified access).
   * @param access Verified access to the group.
   * @param text The searched text, trimmed.
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(principal: ScopeHolder, access: GroupAccess, text: string): Promise<SearchRead>;
}

/** The fields of a contact the search reads: the parts of the name and every field it may be found by (the answer shows only the one that matched). */
const PROJECTION = Object.freeze({ name: 1, surname: 1, companyName: 1, ...Object.fromEntries(CONTACT_CODE_FIELDS.map((field) => [field, 1 as const])) });

/**
 * Builds the search repository of the contacts, over the group database opened from the verified access.
 *
 * @param databases Database accessor.
 */
export function createContactsSearchRepository(databases: Databases): ContactsSearchRepository {
  const title: Document = { $ifNull: [contactName(), ''] };
  const part = (field: string): Document => ({ $ifNull: [`$${field}`, ''] });
  return {
    search: (principal, access, text) => {
      const collection = groupDatabaseFor(principal, access, databases).collection('contacts');
      const names = contactNameStages(text);
      const plan = searchPlan(text, {
        visible: { trash: { $ne: true } },
        exact: { $or: CONTACT_CODE_FIELDS.map((field) => equalsText(field, text)) },
        // The raw fields cut the read down; the computed ones (no personal text in the legacy encrypted format) decide.
        name: names.cut,
        before: [...names.decide],
        title,
        prefixes: [title, part('__first'), part('__last'), part('__company'), { $concat: [part('__last'), ' ', part('__first')] }],
        projection: PROJECTION,
      });
      return runSearchPlan(plan, (pipeline) => collection.aggregate(pipeline, { maxTimeMS: SEARCH_MAX_TIME_MS }).toArray());
    },
  };
}
