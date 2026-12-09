import type { Document, Filter } from 'mongodb';
import { SORT_KEY, escapeRegExp } from './list.ts';

/** Most records of one type the global search shows. */
export const SEARCH_SHOWN = 5;

/** Most documents one query of the global search reads: the ones shown plus one, to know that there are more. */
export const SEARCH_FETCH = SEARCH_SHOWN + 1;

/** Time limit, in milliseconds, of every query of the global search: a type that goes over it is reported as partial, it never slows the others down. */
export const SEARCH_MAX_TIME_MS = 1500;

/** A projection of a read of the global search: inclusion flags and computed expressions. */
export type SearchProjection = Readonly<Record<string, 1 | Document>>;

/**
 * The documents a type found, in two lists read by two separate queries (so that the exact code can use an index): the ones whose code is exactly the text, and the ones whose name matches it. Each list holds at
 * most {@link SEARCH_FETCH} documents, in the order of the search; the lists may have documents in common.
 */
export interface SearchRead {
  /** The documents whose code is exactly the text, by name. */
  readonly exact: Document[];
  /** The documents whose name matches the text: the ones that start with it first, then the ones that contain it, each by name. */
  readonly named: Document[];
}

/** What a type says of how it is searched. */
export interface SearchSpec {
  /** The documents the caller may see (scope, perimeter, trash): the only way a search is limited to the perimeter. */
  readonly visible: Filter<Document>;
  /** The condition on the codes of the document (exact), or `null` for a type without codes. */
  readonly exact: Filter<Document> | null;
  /** The condition on the names of the document (contains), or `null` when there is nothing to look for by name (the query is then not run). */
  readonly name: Filter<Document> | null;
  /** An expression that gives the text the documents are ordered by (a string, never `null`). */
  readonly title: Document;
  /** Expressions that give the texts a name can start with (strings, never `null`): the ones that start with the text come before the ones that only contain it. */
  readonly prefixes: readonly Document[];
  /** The fields the documents are read with (nothing else leaves the database). */
  readonly projection: SearchProjection;
  /** Stages of the name query between the condition and the order, for a type that computes the fields its name needs (the query of the codes does not run them); they may use `$$` variables only in a database that is not the copies. */
  readonly before?: readonly Document[];
}

/** The two pipelines of a search; each is `null` when the type has nothing to look for that way (no codes, no name condition). */
export interface SearchPlan {
  readonly exact: Document[] | null;
  readonly named: Document[] | null;
}

/**
 * A condition that a field contains a text, literally and without regard to case.
 *
 * @param field The stored field (a dotted path is allowed).
 * @param text The text, any characters.
 */
export function containsText(field: string, text: string): Filter<Document> {
  return { [field]: { $regex: escapeRegExp(text), $options: 'i' } };
}

/**
 * A condition that a computed text contains a text, literally and without regard to case (the name of a document that keeps one per language, which no field holds as such).
 *
 * @param input Expression of the computed text, a string.
 * @param text The text, any characters.
 */
export function containsExpression(input: Document, text: string): Filter<Document> {
  return { $expr: { $regexMatch: { input, regex: { $literal: escapeRegExp(text) }, options: 'i' } } };
}

/**
 * A condition that a field is exactly a text, without regard to case.
 *
 * @param field The stored field (a dotted path is allowed).
 * @param text The text, any characters.
 */
export function equalsText(field: string, text: string): Filter<Document> {
  return { [field]: { $regex: `^${escapeRegExp(text)}$`, $options: 'i' } };
}

/**
 * An expression that gives a stored field as a string, `''` when it is missing or is not a text, so that a text function never fails on what a legacy client wrote. It names only the field (no `$$` variable), so it
 * is accepted on the copies too.
 *
 * @param path The stored field, without the `$`.
 */
export function textField(path: string): Document {
  return { $cond: [{ $eq: [{ $type: `$${path}` }, 'string'] }, `$${path}`, ''] };
}

/**
 * The expression of the key a search orders by: `0` when one of the texts starts with the searched text and `1` when it only contains it, followed by the lower case title, so the order is the prefix, then the
 * name, then (as the pipeline adds it) the `_id`. Every text is a string and the regular expression starts with `^`, so the expression is valid on the copies too.
 *
 * @param text The searched text, any characters.
 * @param title Expression of the title, a string.
 * @param prefixes Expressions of the texts a name can start with, strings; none when the type has no name to compare (everything then ranks as a name that contains the text).
 */
export function rankKey(text: string, title: Document, prefixes: readonly Document[]): Document {
  const regex = `^${escapeRegExp(text)}`;
  const starts = prefixes.map((input) => ({ $regexMatch: { input, regex, options: 'i' } }));
  return { $concat: [starts.length === 0 ? '1' : { $cond: [{ $or: starts }, '0', '1'] }, { $toLower: title }] };
}

/**
 * The pipeline of one query of a search: the condition, the stages the type needs, the key, the order (key, then `_id`), at most {@link SEARCH_FETCH} documents and the projection.
 *
 * @param match The whole condition.
 * @param before Stages between the condition and the key.
 * @param key Expression of the key of the order, a string.
 * @param projection The fields to read.
 */
export function searchPipeline(match: Filter<Document>, before: readonly Document[], key: Document, projection: SearchProjection): Document[] {
  return [{ $match: match }, ...before, { $addFields: { [SORT_KEY]: key } }, { $sort: { [SORT_KEY]: 1, _id: 1 } }, { $limit: SEARCH_FETCH }, { $project: { ...projection } }];
}

/**
 * Builds the pipelines of a search for a type: one for the codes (by name) and one for the names (by rank). Nothing here widens what the type may see: both start from {@link SearchSpec.visible}.
 *
 * @param text The searched text, trimmed.
 * @param spec How the type is searched.
 */
export function searchPlan(text: string, spec: SearchSpec): SearchPlan {
  const query = (condition: Filter<Document>, before: readonly Document[], key: Document): Document[] => searchPipeline({ $and: [spec.visible, condition] }, before, key, spec.projection);
  return {
    exact: spec.exact === null ? null : query(spec.exact, [], { $toLower: spec.title }),
    named: spec.name === null ? null : query(spec.name, spec.before ?? [], rankKey(text, spec.title, spec.prefixes)),
  };
}

/**
 * Runs the pipelines of a search with an executor, in parallel, and keeps the lists apart.
 *
 * @param plan The pipelines.
 * @param run Runs one pipeline with the time limit of the search and returns its documents.
 */
export async function runSearchPlan(plan: SearchPlan, run: (pipeline: Document[]) => Promise<Document[]>): Promise<SearchRead> {
  const none = Promise.resolve<Document[]>([]);
  const [exact, named] = await Promise.all([plan.exact === null ? none : run(plan.exact), plan.named === null ? none : run(plan.named)]);
  return { exact, named };
}
