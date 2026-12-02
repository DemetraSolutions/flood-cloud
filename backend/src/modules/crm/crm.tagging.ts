import type { Document } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { segmentTraitsOf, taggingOf, taintedIdsOf } from './crm.documents.ts';
import type { Tagging } from './crm.documents.ts';
import type { SentEarnedTags } from './crm.earned.ts';
import type { CrmRepository } from './crm.repository.ts';
import { ObjectId } from 'mongodb';

/** The largest body the statistics service takes (its default), in bytes: a body that would be larger is refused here instead of by the service. */
export const STATS_SERVICE_BODY_BYTES = 65_536;

/** The most bytes the definitions of the tags may take in the body of a read (`tagging`): what a save would take past it is refused, so the body of a read keeps room for the request of the client. */
export const MAX_TAGGING_BYTES = 48_000;

/** What a reader may use of the definitions of the CRM. */
export interface ReaderFlags {
  /** Whether he holds `contacts:read`: without it nothing that depends on contact data is evaluated, shown, or used in a filter. */
  readonly contactData: boolean;
  /** Whether he holds `stats:read`: without it a segment on the margin cannot be used. */
  readonly margin: boolean;
}

/** A body ready for the statistics service, and the earned tags it was sent with. */
export interface PreparedRead {
  readonly body: Record<string, unknown>;
  /** The earned automatic tags that were sent, with their revision: the only ones the earned writer accepts back. */
  readonly earned: SentEarnedTags;
}

/** Adds to the body of a CRM read what the statistics service needs about tags and segments. */
export interface CrmTagging {
  /**
   * Prepares the query of a read of the directory, of the card or of the export: the definitions of the tags the reader may see (`tagging`), the `filters.tags` of the client (every id must be a tag of the group and usable by the reader) and `filters.segmentId`, which is resolved to the
   * stored filter and sent as `filters.segment` (the client never sends a filter object). A client-sent `tagging` is dropped. A tag filter or a segment that depends on contact data without `contacts:read`, or on the margin without `stats:read`, is refused as `unavailable`, never silently
   * narrowed. With `scope` `cited` (the export) only the tags the request cites, by its tag filter or by the tag conditions of its segment, are sent (none when it cites none), so the statistics service evaluates no rule that nothing uses.
   *
   * @param principal The caller.
   * @param access Verified group access.
   * @param query The query body the route checked.
   * @param flags What the reader may use.
   * @param scope `all` sends every tag the reader may see; `cited` only the ones the request names.
   * @throws {AppError} `VALIDATION_ERROR` (`incorrect` for an id that is not there, `unavailable`), `PAYLOAD_TOO_LARGE` when the body would not fit in the request of the service.
   */
  prepare(principal: ScopeHolder, access: GroupAccess, query: Record<string, unknown>, flags: ReaderFlags, scope: 'all' | 'cited'): Promise<PreparedRead>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The bytes of the `tagging` member for these stored tags, with everything included (the largest it can be).
 *
 * @param documents The stored tags.
 */
export const taggingBytes = (documents: readonly Document[]): number => Buffer.byteLength(JSON.stringify(taggingOf(documents, true)));

/**
 * Builds the preparation of the reads.
 *
 * @param repository The tags and the segments of the group.
 */
export function createCrmTagging(repository: Pick<CrmRepository, 'listTags' | 'findSegment'>): CrmTagging {
  return {
    prepare: async (principal, access, query, flags, scope) => {
      const documents = await repository.listTags(principal, access);
      const known = new Set(documents.map((document) => (document['_id'] as ObjectId).toHexString()));
      const tainted = taintedIdsOf(documents);
      const filters = isRecord(query['filters']) ? query['filters'] : undefined;
      const issues: ErrorDetail[] = [];
      const tagFilter = filters !== undefined && isRecord(filters['tags']) ? filters['tags'] : undefined;
      const ids: unknown[] = tagFilter !== undefined && Array.isArray(tagFilter['ids']) ? tagFilter['ids'] : [];
      ids.forEach((id, index) => {
        if (typeof id === 'string' && !known.has(id)) {
          issues.push({ field: `filters.tags.ids.${String(index)}`, issue: 'incorrect' });
        } else if (typeof id === 'string' && tainted.has(id) && !flags.contactData) {
          issues.push({ field: `filters.tags.ids.${String(index)}`, issue: 'unavailable' });
        }
      });
      const cited = new Set<string>(ids.filter((id): id is string => typeof id === 'string'));
      let segment: Record<string, unknown> | undefined;
      const segmentId = filters?.['segmentId'];
      if (typeof segmentId === 'string') {
        if (filters?.['segment'] !== undefined) {
          issues.push({ field: 'filters.segmentId', issue: 'incorrect' });
        } else {
          const stored = await repository.findSegment(principal, access, ObjectId.createFromHexString(segmentId));
          if (stored === null) {
            issues.push({ field: 'filters.segmentId', issue: 'incorrect' });
          } else {
            const traits = segmentTraitsOf(stored, tainted);
            if ((traits.usesContactData && !flags.contactData) || (traits.usesMargin && !flags.margin) || (!flags.contactData && traits.tagIds.some((id) => tainted.has(id)))) {
              issues.push({ field: 'filters.segmentId', issue: 'unavailable' });
            }
            traits.tagIds.forEach((id) => cited.add(id));
            segment = { id: segmentId, filter: stored['filter'], usesContactData: traits.usesContactData, usesMargin: traits.usesMargin };
          }
        }
      }
      if (issues.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: issues });
      }
      const tagging: Tagging = taggingOf(scope === 'all' ? documents : documents.filter((document) => cited.has((document['_id'] as ObjectId).toHexString())), flags.contactData);
      // The members keep the order the client sent them in; a client `tagging` is dropped, and the backend's own members come last.
      const kept = Object.entries(filters ?? {}).filter(([key]) => key !== 'segmentId');
      const nextFilters = Object.fromEntries(segment === undefined ? kept : [...kept, ['segment', segment]]);
      const body: Record<string, unknown> = Object.fromEntries(Object.entries(query).filter(([key]) => key !== 'tagging').map(([key, value]) => [key, key === 'filters' && filters !== undefined ? nextFilters : value]));
      if (tagging.tags.length > 0) {
        body['tagging'] = tagging;
      }
      if (Buffer.byteLength(JSON.stringify(body)) > STATS_SERVICE_BODY_BYTES) {
        throw new AppError('PAYLOAD_TOO_LARGE');
      }
      const earned = new Map(tagging.tags.flatMap((tag) => (tag.kind === 'automatic' && tag.mode === 'earned' ? ([[tag.id, tag.revision]] as const) : [])));
      return { body, earned };
    },
  };
}
