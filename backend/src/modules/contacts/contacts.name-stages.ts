import type { Document, Filter } from 'mongodb';
import { clearText } from '../group-lookup/lookup.repository.ts';
import { contactNameSearch } from './contacts.service.ts';

/** The name fields the match of the names reads once the personal texts in clear have been computed. */
const COMPUTED_NAME_FIELDS = Object.freeze({ first: '__first', last: '__last', company: '__company' });

/** How to find the contacts whose name contains a text, without ever matching a personal text in the legacy encrypted format. */
export interface ContactNameStages {
  /** The filter on the stored fields: it cuts the read down (a ciphertext may still pass it). */
  readonly cut: Filter<Document>;
  /** The stages that decide: the personal texts in clear are computed (`__first`, `__last`, `__company`) and the names are matched again on them. */
  readonly decide: readonly Document[];
}

/**
 * The two steps that find the contacts by name: the text, literal and without regard to case, is contained in the first name, the surname or the company name (with two words, the first name and the surname in either order too). The
 * match is decided on the texts in clear, so a text that is still encrypted (`<hex>$<hex>`) is never matched by its ciphertext.
 *
 * @param text The searched text, trimmed.
 */
export function contactNameStages(text: string): ContactNameStages {
  return {
    cut: contactNameSearch(text),
    decide: [{ $addFields: { __first: clearText('$name'), __last: clearText('$surname'), __company: clearText('$companyName') } }, { $match: contactNameSearch(text, COMPUTED_NAME_FIELDS) }],
  };
}
