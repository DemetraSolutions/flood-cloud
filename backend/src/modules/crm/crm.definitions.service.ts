import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ManagedGroupsRepository } from '../groups/groups.repository.ts';
import type { StatsService, StatsStreamRelay } from '../stats/stats.service.ts';
import { CRM_CATALOG, CRM_MEASURE_IDS, CRM_TAG_COLORS, windowFits } from './crm.catalog.ts';
import { checkFilter, traitsOf } from './crm.conditions.ts';
import type { CheckedFilter, CrmFilter } from './crm.conditions.ts';
import type { PatchSegmentBody, PatchTagBody, CreateSegmentBody, CreateTagBody, PreviewSegmentBody, PreviewTagBody } from './crm.definitions.schemas.ts';
import { SEGMENT_LIBRARY, TAG_LIBRARY } from './crm.library.ts';
import type { SegmentTemplate, TagTemplate } from './crm.library.ts';
import { nameKey, ruleRevisionOf, segmentVersionOf, segmentViewOf, tagVersionOf, tagViewOf, taggingOf, taintedIdsOf } from './crm.documents.ts';
import type { SegmentView, TagView } from './crm.documents.ts';
import { crmCallPathsOf } from './crm.resources.ts';
import type { CrmContext } from './crm.service.ts';
import type { CrmIndexGuard } from './crm.indexes.ts';
import type { CrmRepository } from './crm.repository.ts';
import { MAX_TAGGING_BYTES, taggingBytes } from './crm.tagging.ts';

/** A tag or a segment with its version (the `ETag` of the response, the `If-Match` of the next write). */
export interface Versioned<T> {
  readonly entity: T;
  readonly version: string;
}

/** What the library of a kind did: the entries added and the codes left out (already there, or in the way of a cap or of a name). */
export interface LibraryResult<T> {
  readonly added: readonly T[];
  readonly skipped: readonly string[];
}

/** The tags and the saved segments of a group: who defines them, and what they may use. */
export interface CrmDefinitionsService {
  /** The closed catalog of the conditions, with the profiling window of the group and what the caller may use of it. */
  ruleCatalog(principal: AuthPrincipal, access: GroupAccess): Promise<unknown>;
  listTags(principal: AuthPrincipal, access: GroupAccess): Promise<readonly TagView[]>;
  /** @throws {AppError} `NOT_FOUND`. */
  getTag(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Versioned<TagView>>;
  /**
   * Creates a tag. A manual tag has no rule; an automatic one has its rule, checked against the closed catalog, the profiling window and the group (places and products exist, not in the trash) and against the caps (200 tags, 50 automatic, 4 distinct place sets,
   * 10 distinct products, and the size of the definitions in a read).
   *
   * @throws {AppError} `VALIDATION_ERROR` with the problems by path (`taken` for a name already used, `unavailable` for a rule that needs data the caller does not hold, `tooMany` for a cap).
   */
  createTag(principal: AuthPrincipal, access: GroupAccess, body: CreateTagBody, client: ClientContext): Promise<Versioned<TagView>>;
  /**
   * Modifies a tag; the kind and the mode never change. A change of anything raises the revision, so the candidates of a read that began before are refused. A request that changes nothing writes nothing.
   *
   * @param expected The version the client read (`If-Match`).
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `CONFLICT` (it changed meanwhile), and the errors of {@link CrmDefinitionsService.createTag}.
   */
  updateTag(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, body: PatchTagBody, client: ClientContext): Promise<Versioned<TagView>>;
  /**
   * Deletes a tag and its assignments (the tag first, then the assignments in chunks). The segments that cite it are not rewritten: they report a dangling reference when they are evaluated.
   *
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `CONFLICT`.
   */
  deleteTag(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<void>;
  /** Adds the suggested tags the group does not have yet (by code), as normal editable tags, within the caps. */
  addTagLibrary(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<LibraryResult<TagView>>;
  /** How many customers a rule would tag today and a sample of them; nothing is written. */
  previewTag(principal: AuthPrincipal, access: GroupAccess, body: PreviewTagBody, context: CrmContext): Promise<unknown>;
  previewTagStream(principal: AuthPrincipal, access: GroupAccess, body: PreviewTagBody, context: CrmContext, relay: StatsStreamRelay): Promise<void>;
  listSegments(principal: AuthPrincipal, access: GroupAccess): Promise<readonly SegmentView[]>;
  getSegment(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Versioned<SegmentView>>;
  createSegment(principal: AuthPrincipal, access: GroupAccess, body: CreateSegmentBody, client: ClientContext): Promise<Versioned<SegmentView>>;
  updateSegment(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, body: PatchSegmentBody, client: ClientContext): Promise<Versioned<SegmentView>>;
  deleteSegment(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<void>;
  addSegmentLibrary(principal: AuthPrincipal, access: GroupAccess, client: ClientContext): Promise<LibraryResult<SegmentView>>;
  previewSegment(principal: AuthPrincipal, access: GroupAccess, body: PreviewSegmentBody, context: CrmContext): Promise<unknown>;
  previewSegmentStream(principal: AuthPrincipal, access: GroupAccess, body: PreviewSegmentBody, context: CrmContext, relay: StatsStreamRelay): Promise<void>;
}

/** Dependencies of {@link createCrmDefinitionsService}. */
export interface CrmDefinitionsDeps {
  readonly repository: CrmRepository;
  /** Makes sure the unique indexes of the names are there before the first write of a group. */
  readonly indexes: CrmIndexGuard;
  readonly stats: Pick<StatsService, 'query' | 'queryStream'>;
  readonly groups: Pick<ManagedGroupsRepository, 'findById'>;
  readonly activityLog: ActivityLog;
  readonly logger: Pick<Logger, 'warn'>;
  /** Secret key of the versions (`VERSION_HMAC_KEY`). */
  readonly versionKey: Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  readonly newId?: () => ObjectId;
  /** The time the removal of the assignments of a deleted tag may take, in milliseconds (a test shortens it). */
  readonly deleteBudgetMs?: number;
  /** The suggested tags and segments ({@link TAG_LIBRARY} and {@link SEGMENT_LIBRARY}; a test gives others to reach the checks a fixed library never fails). */
  readonly library?: { readonly tags: readonly TagTemplate[]; readonly segments: readonly SegmentTemplate[] };
}

/** What the removal of the assignments of a deleted tag is allowed to take before the rest is left to be invisible (the statistics service outputs only the tags it is sent). */
export const DELETE_BUDGET_MS = 20_000;

/** The preview of a tag or a segment as the client gets it: the count, at most 20 customers (id and name), nothing else. */
const SAMPLE_MAX = 20;

/** The shape of the answer of a preview, whatever the service sends: a count and a sample of ids and names, nothing else (never throws). */
export function sanitizedPreview(data: unknown): { count: number; sample: Array<{ id: string; name: string | null }>; stale?: Array<{ kind: string; id: string | null; reason: string }> } {
  const record = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const count = typeof record['count'] === 'number' && Number.isSafeInteger(record['count']) && record['count'] >= 0 ? record['count'] : 0;
  const sample = (Array.isArray(record['sample']) ? (record['sample'] as unknown[]) : [])
    .slice(0, SAMPLE_MAX)
    .flatMap((item) => {
      const entry = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
      return typeof entry['id'] === 'string' && /^[0-9a-f]{24}$/.test(entry['id']) ? [{ id: entry['id'], name: typeof entry['name'] === 'string' ? entry['name'].slice(0, 200) : null }] : [];
    });
  return { count, sample };
}

const idOf = (document: Document): string => (document['_id'] as ObjectId).toHexString();
/** The names of the fields a write changed, for the log: the derived ones (the lower-case name, the flags) are not fields of the client. */
const fieldsOf = (set: Document): string =>
  Object.keys(set)
    .filter((field) => !['nameLower', 'usesContactData', 'usesMargin'].includes(field))
    .sort()
    .join(',');
const refuse = (details: ErrorDetail[]): never => {
  throw new AppError('VALIDATION_ERROR', { details });
};

/**
 * Builds the service of the definitions of the CRM (tags and saved segments).
 *
 * @param deps The repository, the statistics service, the groups, the log and the clock.
 */
export function createCrmDefinitionsService(deps: CrmDefinitionsDeps): CrmDefinitionsService {
  const { repository, stats, groups, activityLog, indexes } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const library = deps.library ?? { tags: TAG_LIBRARY, segments: SEGMENT_LIBRARY };
  const flagsOf = (principal: AuthPrincipal): { contactData: boolean; margin: boolean } => ({ contactData: hasPermission(principal, 'contacts:read'), margin: hasPermission(principal, 'stats:read') });
  const monthsOf = async (access: GroupAccess): Promise<number> => {
    const group = await groups.findById(access.groupId);
    if (group === null) {
      throw new AppError('NOT_FOUND');
    }
    return group.group.statsSettings.crmProfilingMonths;
  };
  /** Writes an entry of the activity log with scalar metadata only. */
  const record = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, resource: { type: string; id?: string }, metadata: Record<string, string | number | boolean | null>): Promise<void> =>
    activityLog.record({
      category: 'data',
      action,
      outcome: 'success',
      actor: actorOf(principal),
      groupId: access.groupId,
      resource,
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
      metadata,
    });
  const clock = (): Date => new Date(deps.now());
  /** Refuses a write (`503`) while the unique indexes of the CRM are not there: without them a name or a pair could be stored twice. */
  const writable = async (principal: AuthPrincipal, access: GroupAccess): Promise<void> => {
    if (!(await indexes.ensure(principal, access))) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
  };
  /** What a save-time check of a library template gives: the checked value, or `null` when the check refuses it for this group or this caller (window longer than the profiling window, contact data without `contacts:read`, ...): the template is left out, like a normal create would refuse it. */
  const unlessRefused = async <T>(check: () => Promise<T>): Promise<T | null> => {
    try {
      return await check();
    } catch (error) {
      if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
        return null;
      }
      throw error;
    }
  };

  /** The problems of the places and the products a definition names: they must exist in the group and not be in the trash. */
  const referenceIssues = async (principal: AuthPrincipal, access: GroupAccess, placeIds: readonly string[], placePath: string, products: CheckedFilter['products'], tags: CheckedFilter['tags'], tainted?: Set<string>): Promise<ErrorDetail[]> => {
    const issues: ErrorDetail[] = [];
    if (placeIds.length > 0) {
      const missing = await repository.missingPlaces(principal, access, placeIds);
      placeIds.forEach((id, index) => {
        if (missing.has(id)) {
          issues.push({ field: `${placePath}.${String(index)}`, issue: 'incorrect' });
        }
      });
    }
    if (products.length > 0) {
      const missing = await repository.missingProducts(principal, access, products.map((reference) => reference.id));
      issues.push(...products.filter((reference) => missing.has(reference.id)).map((reference) => ({ field: reference.path, issue: 'incorrect' })));
    }
    if (tags.length > 0) {
      const documents = await repository.findTags(principal, access, tags.map((reference) => ObjectId.createFromHexString(reference.id)));
      taintedIdsOf(documents).forEach((id) => tainted?.add(id));
      const existing = new Set(documents.map(idOf));
      issues.push(...tags.filter((reference) => !existing.has(reference.id)).map((reference) => ({ field: reference.path, issue: 'incorrect' })));
    }
    return issues;
  };

  /** The rule of a tag, checked: the catalog, what the caller may use, and the references. Never trusts the flags of the client: they are derived. */
  const checkedRule = async (principal: AuthPrincipal, access: GroupAccess, rule: { readonly placeIds: readonly string[]; readonly filter: unknown }, months: number): Promise<{ filter: CrmFilter; placeIds: string[]; usesContactData: boolean }> => {
    const checked = checkFilter(rule.filter, 'rule', 'rule.filter', months);
    if (!checked.ok) {
      return refuse([...checked.issues]);
    }
    const placeIds = [...rule.placeIds].sort();
    const issues: ErrorDetail[] = [];
    if (checked.checked.usesContactData && !flagsOf(principal).contactData) {
      issues.push({ field: 'rule.filter', issue: 'unavailable' });
    }
    if (checked.checked.products.length > CRM_CATALOG.limits.productIds) {
      issues.push({ field: 'rule.filter', issue: 'tooMany' });
    }
    issues.push(...(await referenceIssues(principal, access, placeIds, 'rule.placeIds', checked.checked.products, [])));
    return issues.length > 0 ? refuse(issues) : { filter: checked.checked.filter, placeIds, usesContactData: checked.checked.usesContactData };
  };

  /** The caps that a set of tags would break: the total, the automatic ones, the distinct place sets and products across the rules, and the size of the definitions of a read. */
  const capIssues = (documents: readonly Document[]): ErrorDetail[] => {
    const issues: ErrorDetail[] = [];
    const automatic = documents.filter((document) => document['kind'] === 'automatic');
    if (documents.length > CRM_CATALOG.limits.tags) {
      issues.push({ field: '(tags)', issue: 'tooMany' });
    }
    if (automatic.length > CRM_CATALOG.limits.automaticTags) {
      issues.push({ field: 'kind', issue: 'tooMany' });
    }
    const rules = automatic.map((document) => document['rule'] as { placeIds: string[]; filter: CrmFilter });
    if (new Set(rules.map((rule) => rule.placeIds.join(','))).size > CRM_CATALOG.limits.placeSets) {
      issues.push({ field: 'rule.placeIds', issue: 'tooMany' });
    }
    if (new Set(rules.flatMap((rule) => traitsOf(rule.filter).productIds)).size > CRM_CATALOG.limits.productIds) {
      issues.push({ field: 'rule.filter', issue: 'tooMany' });
    }
    if (taggingBytes(documents) > MAX_TAGGING_BYTES) {
      issues.push({ field: 'rule', issue: 'tooMany' });
    }
    return issues;
  };

  const tagResult = (document: Document, principal: AuthPrincipal): Versioned<TagView> => ({ entity: tagViewOf(document, flagsOf(principal).contactData), version: tagVersionOf(document, deps.versionKey) });
  /** The ids of the tags of the group that depend on contact data: a segment that cites one depends on contact data too. */
  const taintedOf = async (principal: AuthPrincipal, access: GroupAccess): Promise<Set<string>> => taintedIdsOf(await repository.listTags(principal, access));
  const segmentResult = async (document: Document, principal: AuthPrincipal, access: GroupAccess): Promise<Versioned<SegmentView>> => {
    const { contactData, margin } = flagsOf(principal);
    return { entity: segmentViewOf(document, contactData, margin, await taintedOf(principal, access)), version: segmentVersionOf(document, deps.versionKey) };
  };
  const foundTag = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Document> => {
    const document = await repository.findTag(principal, access, id);
    return document ?? Promise.reject(new AppError('NOT_FOUND'));
  };
  const foundSegment = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Document> => {
    const document = await repository.findSegment(principal, access, id);
    return document ?? Promise.reject(new AppError('NOT_FOUND'));
  };
  /** The stored form of a rule. */
  const storedRule = (mode: string, checked: { filter: CrmFilter; placeIds: string[]; usesContactData: boolean }): Document => ({ mode, placeIds: checked.placeIds, filter: checked.filter, usesContactData: checked.usesContactData });
  const descriptionOf = (value: string | null | undefined): string | null => value ?? null;

  /** What the statistics service is called with for a preview: the call and the finalizer that keeps only the count and the sample. */
  const previewCall = async (principal: AuthPrincipal, access: GroupAccess, call: 'tags/preview' | 'segments/preview', context: CrmContext) => {
    const months = await monthsOf(access);
    const { contactData, margin } = flagsOf(principal);
    const paths = crmCallPathsOf(call);
    return {
      months,
      stats: { signal: context.signal, credential: context.credential, umUntil: null, userLabels: 'full' as const, crm: { contactData, margin, profilingMonths: months, paths }, finalize: (data: unknown) => Promise.resolve(sanitizedPreview(data)) },
    };
  };
  const tagPreviewBody = async (principal: AuthPrincipal, access: GroupAccess, rule: PreviewTagBody['rule'], months: number): Promise<Record<string, unknown>> => {
    const checked = await checkedRule(principal, access, rule, months);
    return { tag: { kind: 'automatic', mode: rule.mode, placeIds: checked.placeIds, filter: checked.filter, usesContactData: checked.usesContactData } };
  };
  const segmentPreviewBody = async (principal: AuthPrincipal, access: GroupAccess, filter: unknown, months: number): Promise<Record<string, unknown>> => {
    const checked = await checkedSegment(principal, access, filter, months);
    const documents = await repository.listTags(principal, access);
    const tagging = taggingOf(documents, flagsOf(principal).contactData);
    return { segment: { filter: checked.filter, usesContactData: checked.usesContactData, usesMargin: checked.usesMargin }, ...(tagging.tags.length === 0 ? {} : { tagging }) };
  };
  /** The filter of a segment, checked: every measure of the catalog, what the caller may use (contact data, margin), and the products and tags it cites. */
  const checkedSegment = async (principal: AuthPrincipal, access: GroupAccess, filter: unknown, months: number): Promise<{ filter: CrmFilter; usesContactData: boolean; usesMargin: boolean }> => {
    const checked = checkFilter(filter, 'segment', 'filter', months);
    if (!checked.ok) {
      return refuse([...checked.issues]);
    }
    const { checked: value } = checked;
    const flags = flagsOf(principal);
    const issues: ErrorDetail[] = [];
    const tainted = new Set<string>();
    const references = await referenceIssues(principal, access, [], '', value.products, value.tags, tainted);
    // A segment that cites a tag that depends on contact data depends on contact data itself.
    const usesContactData = value.usesContactData || tainted.size > 0;
    if ((usesContactData && !flags.contactData) || (value.usesMargin && !flags.margin)) {
      issues.push({ field: 'filter', issue: 'unavailable' });
    }
    if (value.products.length > CRM_CATALOG.limits.productIds) {
      issues.push({ field: 'filter', issue: 'tooMany' });
    }
    issues.push(...references);
    return issues.length > 0 ? refuse(issues) : { filter: value.filter, usesContactData, usesMargin: value.usesMargin };
  };

  return {
    ruleCatalog: async (principal, access) => {
      const months = await monthsOf(access);
      const flags = flagsOf(principal);
      return {
        profilingMonths: months,
        windows: CRM_CATALOG.windows.filter((window) => windowFits(window, months)),
        operators: CRM_CATALOG.operators,
        enums: CRM_CATALOG.enums,
        limits: CRM_CATALOG.limits,
        colors: CRM_TAG_COLORS,
        measures: CRM_MEASURE_IDS.map((id) => {
          const measure = CRM_CATALOG.measures[id];
          return { id, ...measure, usable: (!measure.contact || flags.contactData) && (!measure.margin || flags.margin) };
        }),
      };
    },

    listTags: async (principal, access) => (await repository.listTags(principal, access)).map((document) => tagViewOf(document, flagsOf(principal).contactData)),
    getTag: async (principal, access, id) => tagResult(await foundTag(principal, access, id), principal),

    createTag: async (principal, access, body, client) => {
      const manual = body.kind === 'manual';
      if (manual !== (body.rule === undefined)) {
        return refuse([{ field: 'rule', issue: manual ? 'notAllowed' : 'required' }]);
      }
      const months = await monthsOf(access);
      const rule = body.rule === undefined ? undefined : await checkedRule(principal, access, body.rule, months);
      const at = clock();
      const document: Document = {
        _id: newId(),
        name: body.name,
        nameLower: nameKey(body.name),
        color: body.color,
        description: descriptionOf(body.description),
        kind: body.kind,
        ...(rule === undefined || body.rule === undefined ? {} : { rule: storedRule(body.rule.mode, rule) }),
        template: null,
        revision: 1,
        ruleRevision: 1,
        createdAt: at,
        createdBy: principal.userId,
        updatedAt: at,
        updatedBy: principal.userId,
      };
      await writable(principal, access);
      // The check of the caps and the insert are one serialized step: two creations at once cannot both pass the same cap.
      await repository.serialized(principal, access, 'tags', async (tx) => {
        const caps = capIssues([...(await tx.listTags(principal, access)), document]);
        if (caps.length > 0) {
          return refuse(caps);
        }
        if ((await tx.insertTag(principal, access, document)) === 'taken') {
          return refuse([{ field: 'name', issue: 'taken' }]);
        }
        return undefined;
      });
      await record(principal, access, client, 'crmTag.created', { type: 'crmTag', id: idOf(document) }, { kind: body.kind, mode: body.rule?.mode ?? null, fields: null });
      return tagResult(document, principal);
    },

    updateTag: async (principal, access, id, expected, body, client) => {
      const current = await foundTag(principal, access, id);
      if (tagVersionOf(current, deps.versionKey) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      const set: Document = {};
      if (body.name !== undefined && body.name !== current['name']) {
        set['name'] = body.name;
        set['nameLower'] = nameKey(body.name);
      }
      if (body.color !== undefined && body.color !== current['color']) {
        set['color'] = body.color;
      }
      if (body.description !== undefined && body.description !== current['description']) {
        set['description'] = body.description;
      }
      if (body.rule !== undefined) {
        const stored = current['rule'] as { mode: string } | undefined;
        if (current['kind'] !== 'automatic' || stored === undefined) {
          return refuse([{ field: 'rule', issue: 'notAllowed' }]);
        }
        if (body.rule.mode !== undefined && body.rule.mode !== stored.mode) {
          return refuse([{ field: 'rule.mode', issue: 'immutable' }]);
        }
        const checked = await checkedRule(principal, access, body.rule, await monthsOf(access));
        const next = storedRule(stored.mode, checked);
        if (JSON.stringify(next) !== JSON.stringify(current['rule'])) {
          set['rule'] = next;
        }
      }
      if (Object.keys(set).length === 0) {
        return tagResult(current, principal);
      }
      const at = clock();
      const changed: Document = { ...set, updatedAt: at, updatedBy: principal.userId };
      // Only a change of the rule raises the revision of the rule (the earned writer refuses candidates of an older one): a name, a color or a description never does.
      const after: Document = { ...current, ...changed, revision: (current['revision'] as number) + 1, ruleRevision: ruleRevisionOf(current) + (Object.hasOwn(set, 'rule') ? 1 : 0) };
      await writable(principal, access);
      await repository.serialized(principal, access, 'tags', async (tx) => {
        const caps = capIssues([...(await tx.listTags(principal, access)).filter((document) => idOf(document) !== idOf(current)), after]);
        if (caps.length > 0) {
          return refuse(caps);
        }
        const outcome = await tx.updateTag(principal, access, id, current['revision'] as number, changed);
        if (outcome === 'taken') {
          return refuse([{ field: 'name', issue: 'taken' }]);
        }
        if (outcome === 'conflict') {
          throw new AppError('CONFLICT');
        }
        return undefined;
      });
      await record(principal, access, client, 'crmTag.updated', { type: 'crmTag', id: idOf(current) }, { kind: String(current['kind']), mode: (current['rule'] as { mode?: string } | undefined)?.mode ?? null, fields: fieldsOf(set) });
      return tagResult(after, principal);
    },

    deleteTag: async (principal, access, id, expected, client) => {
      const current = await foundTag(principal, access, id);
      if (tagVersionOf(current, deps.versionKey) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      if (!(await repository.deleteTag(principal, access, id, current['revision'] as number))) {
        throw new AppError('CONFLICT');
      }
      // The tag goes first: from here no read sends it, so its rows are invisible even before they are gone.
      const { more } = await repository.deleteAssignments(principal, access, id, deps.now() + (deps.deleteBudgetMs ?? DELETE_BUDGET_MS), deps.now);
      if (more) {
        deps.logger.warn('the assignments of a deleted CRM tag were not all removed in time: they stay invisible', { groupId: access.groupId.toHexString() });
      }
      await record(principal, access, client, 'crmTag.deleted', { type: 'crmTag', id: idOf(current) }, { kind: String(current['kind']), mode: (current['rule'] as { mode?: string } | undefined)?.mode ?? null, fields: null });
    },

    addTagLibrary: async (principal, access, client) => {
      await writable(principal, access);
      const months = await monthsOf(access);
      // The same save-time checks as a tag made by hand (the catalog, the window of the group, what the caller may use): a template that fails them is left out, never stored.
      const checked: Array<{ readonly template: TagTemplate; readonly rule: Awaited<ReturnType<typeof checkedRule>> | undefined }> = [];
      const skipped: string[] = [];
      for (const template of library.tags) {
        if (template.rule === undefined) {
          checked.push({ template, rule: undefined });
          continue;
        }
        const rule = await unlessRefused(() => checkedRule(principal, access, { placeIds: [], filter: template.rule?.filter }, months));
        if (rule === null) {
          skipped.push(template.code);
        } else {
          checked.push({ template, rule });
        }
      }
      const result = await repository.serialized(principal, access, 'tags', async (tx) => {
        const stored = [...(await tx.listTags(principal, access))];
        const made: Document[] = [];
        const left: string[] = [];
        for (const { template, rule } of checked) {
          const at = clock();
          const document: Document = {
            _id: newId(),
            name: template.name,
            nameLower: nameKey(template.name),
            color: template.color,
            description: template.description,
            kind: template.kind,
            ...(rule === undefined || template.rule === undefined ? {} : { rule: storedRule(template.rule.mode, rule) }),
            template: template.code,
            revision: 1,
            ruleRevision: 1,
            createdAt: at,
            createdBy: principal.userId,
            updatedAt: at,
            updatedBy: principal.userId,
          };
          if (stored.some((other) => other['template'] === template.code || other['nameLower'] === document['nameLower']) || capIssues([...stored, document]).length > 0) {
            left.push(template.code);
            continue;
          }
          if ((await tx.insertTag(principal, access, document)) === 'taken') {
            // Another writer took the name between the read and the insert (the transaction is spoilt by the duplicate): the call is refused as a whole and can be repeated.
            throw new AppError('CONFLICT');
          }
          stored.push(document);
          made.push(document);
        }
        return { made, left };
      });
      const added = result.made;
      skipped.push(...result.left);
      await record(principal, access, client, 'crm.tagLibraryAdded', { type: 'crm' }, { codes: added.map((document) => String(document['template'])).join(','), added: added.length, skipped: skipped.length });
      return { added: added.map((document) => tagViewOf(document, flagsOf(principal).contactData)), skipped };
    },

    previewTag: async (principal, access, body, context) => {
      const { months, stats: call } = await previewCall(principal, access, 'tags/preview', context);
      return stats.query(principal, access, await tagPreviewBody(principal, access, body.rule, months), call);
    },
    previewTagStream: async (principal, access, body, context, relay) => {
      const { months, stats: call } = await previewCall(principal, access, 'tags/preview', context);
      await stats.queryStream(principal, access, await tagPreviewBody(principal, access, body.rule, months), call, relay);
    },

    listSegments: async (principal, access) => {
      const { contactData, margin } = flagsOf(principal);
      const tainted = await taintedOf(principal, access);
      return (await repository.listSegments(principal, access)).map((document) => segmentViewOf(document, contactData, margin, tainted));
    },
    getSegment: async (principal, access, id) => segmentResult(await foundSegment(principal, access, id), principal, access),

    createSegment: async (principal, access, body, client) => {
      const checked = await checkedSegment(principal, access, body.filter, await monthsOf(access));
      await writable(principal, access);
      const at = clock();
      const document: Document = {
        _id: newId(),
        name: body.name,
        nameLower: nameKey(body.name),
        description: descriptionOf(body.description),
        filter: checked.filter,
        usesContactData: checked.usesContactData,
        usesMargin: checked.usesMargin,
        template: null,
        revision: 1,
        createdAt: at,
        createdBy: principal.userId,
        updatedAt: at,
        updatedBy: principal.userId,
      };
      await repository.serialized(principal, access, 'segments', async (tx) => {
        if ((await tx.listSegments(principal, access)).length >= CRM_CATALOG.limits.segments) {
          return refuse([{ field: '(segments)', issue: 'tooMany' }]);
        }
        if ((await tx.insertSegment(principal, access, document)) === 'taken') {
          return refuse([{ field: 'name', issue: 'taken' }]);
        }
        return undefined;
      });
      await record(principal, access, client, 'crmSegment.created', { type: 'crmSegment', id: idOf(document) }, { kind: null, mode: null, fields: null });
      return segmentResult(document, principal, access);
    },

    updateSegment: async (principal, access, id, expected, body, client) => {
      const current = await foundSegment(principal, access, id);
      if (segmentVersionOf(current, deps.versionKey) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      const set: Document = {};
      if (body.name !== undefined && body.name !== current['name']) {
        set['name'] = body.name;
        set['nameLower'] = nameKey(body.name);
      }
      if (body.description !== undefined && body.description !== current['description']) {
        set['description'] = body.description;
      }
      if (body.filter !== undefined) {
        const checked = await checkedSegment(principal, access, body.filter, await monthsOf(access));
        if (JSON.stringify(checked.filter) !== JSON.stringify(current['filter'])) {
          set['filter'] = checked.filter;
          set['usesContactData'] = checked.usesContactData;
          set['usesMargin'] = checked.usesMargin;
        }
      }
      if (Object.keys(set).length === 0) {
        return segmentResult(current, principal, access);
      }
      const changed: Document = { ...set, updatedAt: clock(), updatedBy: principal.userId };
      await writable(principal, access);
      const outcome = await repository.updateSegment(principal, access, id, current['revision'] as number, changed);
      if (outcome === 'taken') {
        return refuse([{ field: 'name', issue: 'taken' }]);
      }
      if (outcome === 'conflict') {
        throw new AppError('CONFLICT');
      }
      await record(principal, access, client, 'crmSegment.updated', { type: 'crmSegment', id: idOf(current) }, { kind: null, mode: null, fields: fieldsOf(set) });
      return segmentResult({ ...current, ...changed, revision: (current['revision'] as number) + 1 }, principal, access);
    },

    deleteSegment: async (principal, access, id, expected, client) => {
      const current = await foundSegment(principal, access, id);
      if (segmentVersionOf(current, deps.versionKey) !== expected) {
        throw new AppError('PRECONDITION_FAILED');
      }
      if (!(await repository.deleteSegment(principal, access, id, current['revision'] as number))) {
        throw new AppError('CONFLICT');
      }
      await record(principal, access, client, 'crmSegment.deleted', { type: 'crmSegment', id: idOf(current) }, { kind: null, mode: null, fields: null });
    },

    addSegmentLibrary: async (principal, access, client) => {
      await writable(principal, access);
      const months = await monthsOf(access);
      // The same save-time checks as a segment made by hand: a template that fails them for this group or this caller is left out.
      const checked: Array<{ readonly template: SegmentTemplate; readonly value: Awaited<ReturnType<typeof checkedSegment>> }> = [];
      const skipped: string[] = [];
      for (const template of library.segments) {
        const value = await unlessRefused(() => checkedSegment(principal, access, template.filter, months));
        if (value === null) {
          skipped.push(template.code);
        } else {
          checked.push({ template, value });
        }
      }
      const result = await repository.serialized(principal, access, 'segments', async (tx) => {
        const stored = [...(await tx.listSegments(principal, access))];
        const made: Document[] = [];
        const left: string[] = [];
        for (const { template, value } of checked) {
          const at = clock();
          const document: Document = {
            _id: newId(),
            name: template.name,
            nameLower: nameKey(template.name),
            description: template.description,
            filter: value.filter,
            usesContactData: value.usesContactData,
            usesMargin: value.usesMargin,
            template: template.code,
            revision: 1,
            createdAt: at,
            createdBy: principal.userId,
            updatedAt: at,
            updatedBy: principal.userId,
          };
          if (stored.some((other) => other['template'] === template.code || other['nameLower'] === document['nameLower']) || stored.length >= CRM_CATALOG.limits.segments) {
            left.push(template.code);
            continue;
          }
          if ((await tx.insertSegment(principal, access, document)) === 'taken') {
            // Another writer took the name between the read and the insert: the call is refused as a whole and can be repeated.
            throw new AppError('CONFLICT');
          }
          stored.push(document);
          made.push(document);
        }
        return { made, left };
      });
      const added = result.made;
      skipped.push(...result.left);
      await record(principal, access, client, 'crm.segmentLibraryAdded', { type: 'crm' }, { codes: added.map((document) => String(document['template'])).join(','), added: added.length, skipped: skipped.length });
      const { contactData, margin } = flagsOf(principal);
      return { added: added.map((document) => segmentViewOf(document, contactData, margin, new Set())), skipped };
    },

    previewSegment: async (principal, access, body, context) => {
      const { months, stats: call } = await previewCall(principal, access, 'segments/preview', context);
      return stats.query(principal, access, await segmentPreviewBody(principal, access, body.filter, months), call);
    },
    previewSegmentStream: async (principal, access, body, context, relay) => {
      const { months, stats: call } = await previewCall(principal, access, 'segments/preview', context);
      await stats.queryStream(principal, access, await segmentPreviewBody(principal, access, body.filter, months), call, relay);
    },
  };
}
