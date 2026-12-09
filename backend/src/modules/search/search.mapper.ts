import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { CONTACT_CODE_FIELDS } from '../contacts/contacts.service.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import { familyOf } from '../products/products.mapper.ts';
import type { SearchItem, SearchMatch } from './search.types.ts';

/** A stored value as a trimmed non-empty text, or `null` when it is missing, is not a text or is blank. */
function textOf(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return text === '' ? null : text;
}

/** The hexadecimal id of a document read from the database. */
export function idOf(document: Document): string {
  return (document['_id'] as ObjectId).toHexString();
}

/** The group of a document of the copies or of the users, as hexadecimal text; `null` for a user of the platform (no group). */
function groupOf(document: Document): string | null {
  return document['groupId'] instanceof ObjectId ? document['groupId'].toHexString() : null;
}

/** The title of an item: the first of the texts that is not blank, and in the end the id, so it is never empty. */
function titleOf(document: Document, ...candidates: unknown[]): string {
  return candidates.map(textOf).find((text) => text !== null) ?? idOf(document);
}

/**
 * A product as an item: the localized name the database computed, else the code; the code as the secondary text; the family, which decides the page of its link.
 *
 * @param document The product, read with the projection of the search.
 * @param match How it was found.
 */
export function productItem(document: Document, match: SearchMatch): SearchItem {
  return { id: idOf(document), title: titleOf(document, document['__title'], document['code']), subtitle: textOf(document['code']), match, family: familyOf(document) };
}

/** The values a contact has at a stored path, which may be a text, a list of texts or a list of objects that have the next part of the path. */
function valuesAt(source: Document, path: string): unknown[] {
  const [head, ...rest] = path.split('.') as [string, ...string[]];
  const value: unknown = source[head];
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return rest.length === 0 ? list : list.flatMap((item) => (typeof item === 'object' && item !== null && !Array.isArray(item) ? valuesAt(item as Document, rest.join('.')) : []));
}

/** The first code, tax code, VAT number, card code or e-mail of a contact, in clear, that is the searched text (without regard to case): what the search found it by. */
function matchedCode(document: Document, text: string): string | null {
  const wanted = text.toLowerCase();
  for (const field of CONTACT_CODE_FIELDS) {
    const found = valuesAt(document, field)
      .map(clearText)
      .find((value) => value !== '' && value.toLowerCase() === wanted);
    if (found !== undefined) {
      return found;
    }
  }
  return null;
}

/**
 * A contact as an item: the company name, else first name and surname (never a personal text in the legacy encrypted format); as the secondary text the code, tax code, VAT number, card code or e-mail the text matched, else its code
 * or its VAT number.
 *
 * @param document The contact, read with the projection of the search.
 * @param match How it was found.
 * @param text The searched text.
 */
export function contactItem(document: Document, match: SearchMatch, text: string): SearchItem {
  const name = displayNameOf(clearText(document['companyName']), clearText(document['name']), clearText(document['surname']));
  const subtitle = (match === 'code' ? matchedCode(document, text) : null) ?? textOf(clearText(document['contactCode'])) ?? textOf(clearText(document['companyCode']));
  return { id: idOf(document), title: titleOf(document, name, subtitle), subtitle, match };
}

/**
 * A loyalty card as an item: the code as the title, the display name of its holder as the secondary text.
 *
 * @param document The card, read with the projection of the search.
 * @param match How it was found.
 * @param holder The display name of the contact that has the code, `null` when there is none or it has no name in clear.
 */
export function cardItem(document: Document, match: SearchMatch, holder: string | null): SearchItem {
  return { id: idOf(document), title: titleOf(document, document['code']), subtitle: holder, match };
}

/**
 * A company as an item: the name, else the VAT number; the VAT number as the secondary text. The group is added for what is found across groups.
 *
 * @param document The company, read with the projection of the search.
 * @param match How it was found.
 * @param across Whether the company comes from the search across groups.
 */
export function companyItem(document: Document, match: SearchMatch, across: boolean): SearchItem {
  return { id: idOf(document), ...(across ? { groupId: groupOf(document) } : {}), title: titleOf(document, document['name'], document['code']), subtitle: textOf(document['code']), match };
}

/**
 * A place as an item: the name, else the city; the city as the secondary text. The group is added for what is found across groups.
 *
 * @param document The place, read with the projection of the search.
 * @param match How it was found.
 * @param across Whether the place comes from the search across groups.
 */
export function placeItem(document: Document, match: SearchMatch, across: boolean): SearchItem {
  return { id: idOf(document), ...(across ? { groupId: groupOf(document) } : {}), title: titleOf(document, document['name'], document['city']), subtitle: textOf(document['city']), match };
}

/**
 * A user as an item: first name and surname, else the user name; the user name as the secondary text. The group is added for what is found across groups (`null` for a user of the platform).
 *
 * @param document The user, read with the projection of the search.
 * @param match How it was found.
 * @param across Whether the user comes from the search across groups.
 */
export function userItem(document: Document, match: SearchMatch, across: boolean): SearchItem {
  const name = [textOf(document['name']), textOf(document['surname'])].filter((part) => part !== null).join(' ');
  return { id: idOf(document), ...(across ? { groupId: groupOf(document) } : {}), title: titleOf(document, name, document['userName']), subtitle: textOf(document['userName']), match };
}

/**
 * A group as an item: its name, with no secondary text.
 *
 * @param document The group, read with the projection of the search.
 * @param match How it was found.
 */
export function groupItem(document: Document, match: SearchMatch): SearchItem {
  return { id: idOf(document), title: titleOf(document, document['name']), subtitle: null, match };
}

/**
 * A dealer as an item: the business name, else the VAT number; the VAT number as the secondary text.
 *
 * @param document The dealer, read with the projection of the search.
 * @param match How it was found.
 */
export function dealerItem(document: Document, match: SearchMatch): SearchItem {
  return { id: idOf(document), title: titleOf(document, document['businessName'], document['vatNumber']), subtitle: textOf(document['vatNumber']), match };
}
