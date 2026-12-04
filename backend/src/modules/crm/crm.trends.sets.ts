/**
 * The tags and the segments an AI client may have counted (step ST23c): which definitions go in the answer, what the backend says of each of them and which ones are sent to the statistics service.
 *
 * Nothing written by a person goes out. The name of a definition leaves only when it is one of the suggested library (the code of the template is stored with the definition) AND it still has the name of the library; then the text is the one of the constant of the code, never the stored one.
 * The description never leaves. The rule of a definition leaves as the closed catalog normalizes it ({@link checkFilter}): a rule that does not pass the check is never sent to the service and never copied, the definition is `unavailable`.
 *
 * @module
 */
import type { Document } from 'mongodb';
import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { checkFilter } from './crm.conditions.ts';
import type { CrmFilter } from './crm.conditions.ts';
import { segmentTraitsOf, segmentViewOf, tagViewOf, taggingOf, taintedIdsOf } from './crm.documents.ts';
import type { Tagging } from './crm.documents.ts';
import { SEGMENT_LIBRARY, TAG_LIBRARY } from './crm.library.ts';
import type { SelectedSet } from './crm.trends.output.ts';

/** Most tags and most segments one answer counts (the statistics service takes no more). */
export const TRENDS_MAX_TAGS = 20;
export const TRENDS_MAX_SEGMENTS = 10;

/** What a reader may use, and the profiling window of the group. */
export interface SetFlags {
  /** `contacts:read`: without it nothing that depends on contact data is counted. */
  readonly contactData: boolean;
  /** `stats:read`: without it a segment on the margin is not counted. */
  readonly margin: boolean;
  /** The profiling window of the group, in months: a rule with a longer window is not valid. */
  readonly profilingMonths: number;
}

/** A segment as it is sent to the statistics service. */
export interface SegmentToSend {
  readonly id: string;
  readonly filter: CrmFilter;
  readonly usesContactData: boolean;
  readonly usesMargin: boolean;
}

/** The definitions chosen for an answer. */
export interface ChosenSets {
  /** In the order they go out, with what the backend says of each. */
  readonly selected: readonly SelectedSet[];
  /** There are more definitions in the group than the ones chosen. */
  readonly more: boolean;
}

/** The tags chosen, and the ones to send (the service counts only these). */
export interface ChosenTags extends ChosenSets {
  readonly tagging: Tagging;
}

/** The segments chosen, the ones to send, and the tags they cite (also sent: a segment may ask whether a customer has a tag). */
export interface ChosenSegments extends ChosenSets {
  readonly segments: readonly SegmentToSend[];
  readonly tagging: Tagging;
}

const hexOf = (document: Document): string => (document['_id'] as ObjectId).toHexString();

/**
 * The documents an answer counts: the ones the client named, in the order he named them (an id that is not a definition of the group is `incorrect`, whatever the reason: it is another group's, deleted, or no definition at all), or else the first ones in order of creation.
 *
 * @param documents Every stored definition of the group.
 * @param ids The ids asked for, if any.
 * @param limit Most definitions an answer counts.
 * @throws {AppError} `VALIDATION_ERROR` (`ids.<n>`: `incorrect`).
 */
function choose(documents: readonly Document[], ids: readonly string[] | undefined, limit: number): { readonly chosen: readonly Document[]; readonly more: boolean } {
  const ordered = [...documents].sort((a, b) => hexOf(a).localeCompare(hexOf(b)));
  if (ids === undefined) {
    return { chosen: ordered.slice(0, limit), more: ordered.length > limit };
  }
  const known = new Map(ordered.map((document) => [hexOf(document), document] as const));
  const issues: ErrorDetail[] = [];
  const chosen = ids.flatMap((id, position) => {
    const document = known.get(id);
    if (document === undefined) {
      issues.push({ field: `ids.${String(position)}`, issue: 'incorrect' });
    }
    return document === undefined ? [] : [document];
  });
  if (issues.length > 0) {
    throw new AppError('VALIDATION_ERROR', { details: issues });
  }
  return { chosen, more: false };
}

/** The name of a definition that is still the one of the library: the text of the constant, `null` for any other. */
function libraryLabel(template: unknown, name: unknown, library: ReadonlyArray<{ readonly code: string; readonly name: string }>): string | null {
  const suggested = typeof template === 'string' ? library.find((entry) => entry.code === template) : undefined;
  return suggested !== undefined && suggested.name === name ? suggested.name : null;
}

const labelsOf = (label: string | null): Pick<SelectedSet, 'label' | 'labelSource'> => ({ label, labelSource: label === null ? 'hidden' : 'library' });

/**
 * Chooses the tags of an answer and says which ones can be counted. A tag is sent to the service only if its rule passes the check of the closed catalog (for the profiling window of the group) and the reader may use what it depends on; the others are `unavailable`.
 *
 * @param documents The stored tags of the group.
 * @param ids The ids asked for, if any.
 * @param flags What the reader may use and the profiling window.
 * @throws {AppError} `VALIDATION_ERROR` for an id that is not a tag of the group.
 */
export function chooseTags(documents: readonly Document[], ids: readonly string[] | undefined, flags: SetFlags): ChosenTags {
  const { chosen, more } = choose(documents, ids, TRENDS_MAX_TAGS);
  const sendable: Document[] = [];
  const selected = chosen.map((document): SelectedSet => {
    const view = tagViewOf(document, flags.contactData);
    const rule = view.rule === null ? null : checkFilter(view.rule.filter, 'rule', 'rule.filter', flags.profilingMonths);
    const valid = view.rule === null || rule?.ok === true;
    const sent = valid && !view.unavailable;
    if (sent) {
      sendable.push(document);
    }
    return {
      id: view.id,
      ...labelsOf(libraryLabel(view.template, view.name, TAG_LIBRARY)),
      kind: view.kind,
      mode: view.rule === null ? null : view.rule.mode,
      rule: rule?.ok === true ? rule.checked.filter : null,
      sent,
    };
  });
  return { selected, more, tagging: taggingOf(sendable, flags.contactData) };
}

/**
 * Chooses the segments of an answer, the tags they cite, and says which segments can be counted. A segment is sent only if its filter passes the check of the closed catalog, the reader may use what it depends on (contact data, the margin, a tag that depends on contact data) and every tag it cites
 * exists and has a valid rule; the others are `unavailable`.
 *
 * @param documents The stored segments of the group.
 * @param tagDocuments The stored tags of the group.
 * @param ids The ids asked for, if any.
 * @param flags What the reader may use and the profiling window.
 * @throws {AppError} `VALIDATION_ERROR` for an id that is not a segment of the group.
 */
export function chooseSegments(documents: readonly Document[], tagDocuments: readonly Document[], ids: readonly string[] | undefined, flags: SetFlags): ChosenSegments {
  const { chosen, more } = choose(documents, ids, TRENDS_MAX_SEGMENTS);
  const tainted = taintedIdsOf(tagDocuments);
  const tagsById = new Map(tagDocuments.map((document) => [hexOf(document), document] as const));
  const toSend: SegmentToSend[] = [];
  const cited = new Map<string, Document>();
  const selected = chosen.map((document): SelectedSet => {
    const view = segmentViewOf(document, flags.contactData, flags.margin, tainted);
    const checked = checkFilter(view.filter, 'segment', 'filter', flags.profilingMonths);
    const traits = segmentTraitsOf(document, tainted);
    // Every tag the filter cites must be there and have a rule that is valid: a tag the service cannot evaluate would refuse the whole call.
    const citedDocuments = traits.tagIds.map((id) => tagsById.get(id));
    const tagsUsable = citedDocuments.every((tag) => {
      const rule = tag === undefined ? null : tagViewOf(tag, flags.contactData).rule;
      return tag !== undefined && (rule === null || checkFilter(rule.filter, 'rule', 'rule.filter', flags.profilingMonths).ok);
    });
    const sent = checked.ok && !view.unavailable && tagsUsable;
    if (checked.ok && sent) {
      toSend.push({ id: view.id, filter: checked.checked.filter, usesContactData: view.usesContactData, usesMargin: view.usesMargin });
      for (const tag of citedDocuments) {
        cited.set(hexOf(tag as Document), tag as Document);
      }
    }
    return { id: view.id, ...labelsOf(libraryLabel(document['template'], view.name, SEGMENT_LIBRARY)), rule: checked.ok ? checked.checked.filter : null, sent };
  });
  return { selected, more, segments: toSend, tagging: taggingOf([...cited.values()], flags.contactData) };
}
