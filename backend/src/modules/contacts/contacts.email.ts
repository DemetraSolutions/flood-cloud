import type { Document } from 'mongodb';
import { clearText } from '../group-lookup/lookup.repository.ts';

/** The first e-mail in clear of a stored list (`$email` or `$companyEmail`): an array that is not one, an empty text and a text in the legacy encrypted format count as no e-mail. */
function firstClearEmail(field: string): Document {
  const list = { $cond: [{ $isArray: field }, field, []] };
  return { $arrayElemAt: [{ $filter: { input: { $map: { input: list, as: 'entry', in: clearText('$$entry') } }, as: 'text', cond: { $ne: ['$$text', null] } } }, 0] };
}

/**
 * An aggregation expression that gives the e-mail a contact row shows: the first e-mail in clear of the person, else the first of the company, else `null`.
 * It is the value the list sorts by, so a text in the legacy encrypted format never reaches a cursor.
 */
export function contactEmail(): Document {
  return { $ifNull: [firstClearEmail('$email'), firstClearEmail('$companyEmail')] };
}
