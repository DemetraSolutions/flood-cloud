import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { CrmRepository } from '../../src/modules/crm/crm.repository.ts';

/** What a fake repository did, for the assertions. */
export interface FakeCrmRepository extends CrmRepository {
  readonly tags: Map<string, Document>;
  readonly segments: Map<string, Document>;
  /** The earned rows written, `tagId:customerId`. */
  readonly earnedRows: Set<string>;
  /** The id of every earned row inserted, to the `tagId:customerId` it stands for. */
  readonly rowIds: Map<string, string>;
  readonly calls: string[];
}

/**
 * An in-memory repository of the CRM, with every method replaceable by a test (`overrides`), recording the order of the calls.
 *
 * @param overrides Methods to replace.
 */
export function fakeCrmRepository(overrides: Partial<CrmRepository> = {}): FakeCrmRepository {
  const tags = new Map<string, Document>();
  const segments = new Map<string, Document>();
  const earnedRows = new Set<string>();
  /** The id of every earned row inserted, to the `tagId:customerId` it stands for. */
  const rowIds = new Map<string, string>();
  const calls: string[] = [];
  const byName = (map: Map<string, Document>): Document[] => [...map.values()].sort((a, b) => String(a['nameLower']).localeCompare(String(b['nameLower'])));
  const hex = (id: ObjectId): string => id.toHexString();
  const repository: CrmRepository = {
    listTags: async () => byName(tags),
    findTag: async (_p, _a, id) => tags.get(hex(id)) ?? null,
    findTags: async (_p, _a, ids) => ids.flatMap((id) => (tags.has(hex(id)) ? [tags.get(hex(id))!] : [])),
    insertTag: async (_p, _a, document) => {
      if ([...tags.values()].some((other) => other['nameLower'] === document['nameLower'])) {
        return 'taken';
      }
      tags.set(hex(document['_id'] as ObjectId), document);
      return 'done';
    },
    updateTag: async (_p, _a, id, revision, set) => {
      const current = tags.get(hex(id));
      if (current === undefined || current['revision'] !== revision) {
        return 'conflict';
      }
      tags.set(hex(id), { ...current, ...set, revision: revision + 1, ...(Object.hasOwn(set, 'rule') ? { ruleRevision: (typeof current['ruleRevision'] === 'number' ? current['ruleRevision'] : 0) + 1 } : {}) });
      return 'done';
    },
    deleteTag: async (_p, _a, id, revision) => {
      if (tags.get(hex(id))?.['revision'] !== revision) {
        return false;
      }
      tags.delete(hex(id));
      return true;
    },
    deleteAssignments: async (_p, _a, tagId) => {
      calls.push('deleteAssignments');
      for (const row of [...earnedRows]) {
        if (row.startsWith(`${hex(tagId)}:`)) {
          earnedRows.delete(row);
        }
      }
      return { removed: 0, more: false };
    },
    deleteRows: async (_p, _a, ids) => {
      calls.push('deleteRows');
      for (const id of ids) {
        const row = rowIds.get(hex(id));
        if (row !== undefined) {
          earnedRows.delete(row);
          rowIds.delete(hex(id));
        }
      }
      return ids.length;
    },
    purgeIneligible: async () => {
      calls.push('purgeIneligible');
      return 0;
    },
    serialized: async (_p, _a, _scope, work) => work(repository),
    listSegments: async () => byName(segments),
    findSegment: async (_p, _a, id) => segments.get(hex(id)) ?? null,
    insertSegment: async (_p, _a, document) => {
      if ([...segments.values()].some((other) => other['nameLower'] === document['nameLower'])) {
        return 'taken';
      }
      segments.set(hex(document['_id'] as ObjectId), document);
      return 'done';
    },
    updateSegment: async (_p, _a, id, revision, set) => {
      const current = segments.get(hex(id));
      if (current === undefined || current['revision'] !== revision) {
        return 'conflict';
      }
      segments.set(hex(id), { ...current, ...set, revision: revision + 1 });
      return 'done';
    },
    deleteSegment: async (_p, _a, id, revision) => {
      if (segments.get(hex(id))?.['revision'] !== revision) {
        return false;
      }
      segments.delete(hex(id));
      return true;
    },
    missingPlaces: async () => new Set(),
    missingProducts: async () => new Set(),
    manualTagsOf: async () => [],
    applyManual: async (_p, _a, tagging) => {
      const outcome = { applied: tagging.customerIds.length, skipped: 0 };
      tagging.onChunk?.(outcome);
      return outcome;
    },
    insertEarned: async (_p, _a, tagId, customerIds) => {
      calls.push('insertEarned');
      const inserted: ObjectId[] = [];
      for (const customer of customerIds) {
        const row = `${hex(tagId)}:${hex(customer)}`;
        if (!earnedRows.has(row)) {
          earnedRows.add(row);
          const id = new ObjectId();
          rowIds.set(hex(id), row);
          inserted.push(id);
        }
      }
      return inserted;
    },
    ...overrides,
  };
  return Object.assign(repository, { tags, segments, earnedRows, rowIds, calls }) as FakeCrmRepository;
}

/** A stored tag. */
export function storedTag(overrides: Document = {}): Document {
  const at = new Date('2026-12-01T10:00:00.000Z');
  const name = String(overrides['name'] ?? 'Amico');
  return { _id: new ObjectId(), name, nameLower: name.toLowerCase(), color: 'blue', description: null, kind: 'manual', template: null, revision: 1, ruleRevision: 1, createdAt: at, updatedAt: at, ...overrides };
}

/** A stored earned automatic tag. */
export const storedEarned = (overrides: Document = {}): Document =>
  storedTag({ name: 'Traguardo', kind: 'automatic', rule: { mode: 'earned', placeIds: [], filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value: 3, window: 'window' }] }] }, usesContactData: false }, ...overrides });
