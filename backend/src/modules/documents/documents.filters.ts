import type { Document, Filter, ObjectId } from 'mongodb';
import { escapeRegExp } from '../../shared/http/list.ts';
import type { Scope } from '../../shared/security/scope/scope.ts';
import { ERROR_SEND_STATUSES } from '../error-documents/error-documents.repository.ts';
import { either, salesPerimeter } from '../sales/sales.filters.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import { FISCAL_TYPES, DOCUMENT_TYPES } from './documents.schemas.ts';
import type { DocumentsFilters } from './documents.schemas.ts';

/** The fields of the copy of the customer a search text is looked for in: the names of a person and of a company, the VAT number and the tax codes, and the number a supplier gave a passive invoice (a text; in the other types the number is numeric, which a text search never matches). */
const SEARCH_FIELDS: readonly string[] = Object.freeze(['counterpart.name', 'counterpart.surname', 'counterpart.companyName', 'counterpart.companyCode', 'counterpart.companyCode2', 'counterpart.code', 'number']);

/** Most words of a search text that count: each must be found in some field. */
const MAX_SEARCH_WORDS = 5;

/** Whether a type of document is fiscal (it has an electronic invoice and a state of sending). */
export const isFiscalType = (type: unknown): boolean => (FISCAL_TYPES as readonly unknown[]).includes(type);

/** The documents a caller may read are only the ones of the types this step handles. */
export const HANDLED_TYPES: Filter<Document> = { type: { $in: [...DOCUMENT_TYPES] } };

/** The condition of a search text: every word (at most {@link MAX_SEARCH_WORDS}) is found, as plain text and whatever the case, in one of the fields of the customer. */
function searchCondition(text: string): Filter<Document> {
  const words = text.split(/\s+/).filter((word) => word !== '').slice(0, MAX_SEARCH_WORDS);
  return { $and: words.map((word) => ({ $or: SEARCH_FIELDS.map((field) => ({ [field]: { $regex: escapeRegExp(word), $options: 'i' } })) })) };
}

/**
 * The conditions a document must meet to be listed: the type and the filters of the request, each one only narrowing. A document with no valid date is never read (the table is ordered by date).
 *
 * @param filters The validated filters.
 * @param errorIds For `sendState=error`, the documents of the group with an error in the send queue (read from it before); `null` otherwise.
 * @returns The conditions, to be combined with the perimeter of the caller.
 */
export function documentsConditions(filters: DocumentsFilters, errorIds: readonly ObjectId[] | null): Filter<Document>[] {
  const conditions: Filter<Document>[] = [{ type: filters.type }, { date: { $type: 'date', ...(filters.from === undefined ? {} : { $gte: filters.from }), ...(filters.to === undefined ? {} : { $lt: filters.to }) } }];
  if (filters.companyId !== undefined) {
    conditions.push({ companyId: either(filters.companyId) });
  }
  if (filters.placeId !== undefined) {
    conditions.push({ placeId: either(filters.placeId) });
  }
  if (filters.userId !== undefined) {
    conditions.push({ userId: either(filters.userId) });
  }
  if (filters.contactId !== undefined) {
    conditions.push({ 'counterpart._id': either(filters.contactId) });
  }
  if (filters.q !== undefined) {
    conditions.push(searchCondition(filters.q));
  }
  if (filters.prefixSuffix !== undefined) {
    // No sectional is `''` and, in the oldest documents, a missing field.
    conditions.push({ prefixSuffix: filters.prefixSuffix === '' ? { $in: ['', null] } : filters.prefixSuffix });
  }
  if (filters.number !== undefined) {
    conditions.push({ number: { $in: [filters.number, String(filters.number)] } });
  }
  if (filters.totalMin !== undefined || filters.totalMax !== undefined) {
    conditions.push({ total: { ...(filters.totalMin === undefined ? {} : { $gte: filters.totalMin }), ...(filters.totalMax === undefined ? {} : { $lte: filters.totalMax }) } });
  }
  if (filters.documentType !== undefined) {
    conditions.push({ 'fattura_elettronica.tipo': filters.documentType });
  }
  if (filters.sendStatus !== undefined) {
    conditions.push({ sendStatus: filters.sendStatus });
  }
  if (filters.sendState !== undefined) {
    // The legacy page of the errors: the state of sending is one of the failures, or the queue holds an error for the document.
    conditions.push({ $or: [{ sendStatus: { $in: [...ERROR_SEND_STATUSES] } }, { _id: { $in: [...(errorIds ?? [])] } }] });
  }
  if (filters.invoiced !== undefined) {
    conditions.push({ status: filters.invoiced === 'true' ? 'invoiced' : { $ne: 'invoiced' } });
  }
  if (filters.orderStatus !== undefined) {
    conditions.push({ status: { $in: [filters.orderStatus, String(filters.orderStatus)] } });
  }
  if (filters.hasCreditNote !== undefined) {
    conditions.push({ toDocumentId: { $exists: true, $nin: [null, ''] } });
  }
  return conditions;
}

/**
 * The whole condition of a read: the perimeter of the caller (decided by the server from the authentication, the same as the sales: the whole group for a group administrator, a dealer and the platform administrator, the companies of a company administrator, the places of
 * a place administrator), the filters of the request, which can only narrow it, and, for a page after the first, the position after the cursor (older, or the same instant with a smaller id).
 *
 * @param scope Scope of the caller.
 * @param filters The validated filters.
 * @param errorIds As in {@link documentsConditions}.
 * @param after Where the page continues from, `null` for the first page.
 */
export function documentsFilter(scope: Scope, filters: DocumentsFilters, errorIds: readonly ObjectId[] | null, after: SalesCursor | null): Filter<Document> {
  const conditions = [salesPerimeter(scope), ...documentsConditions(filters, errorIds)];
  if (after !== null) {
    conditions.push({ $or: [{ date: { $lt: after.date } }, { date: after.date, _id: { $lt: after.id } }] });
  }
  return { $and: conditions };
}
