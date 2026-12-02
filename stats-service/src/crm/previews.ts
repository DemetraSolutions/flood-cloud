import { candidatesOf } from './directory.ts';
import type { Candidate } from './directory.ts';
import { eligible, profiled } from './service.ts';
import type { CrmEnvironment } from './service.ts';
import { CATALOG_LIMITS } from './catalog.ts';
import { TagRun, planTags } from './tag-run.ts';
import type { TagPlan, TagRunOptions } from './tag-run.ts';
import type { SegmentPreviewRequest, TagPreviewRequest } from './tagging.ts';

/** What a preview answers: how many customers match now and a few of them. Nothing is written. */
export interface PreviewAnswer {
  readonly count: number;
  /** At most 20 customers, by name then id: only the id and the name copied in the sales, never a contact value. */
  readonly sample: ReadonlyArray<{ readonly id: string; readonly name: string | null }>;
}

/** The paths of the issues of the preview of a tag. */
const TAG_PREVIEW: TagRunOptions = { preview: 'tag', segmentPath: 'segment', tagFilterPath: 'filters.tags' };
/** The paths of the issues of the preview of a segment. */
const SEGMENT_PREVIEW: TagRunOptions = { preview: 'segment', segmentPath: 'segment', tagFilterPath: 'filters.tags' };

/**
 * Plans the preview of a tag: the definition is checked like a read checks it, but whatever would make it stale is refused (`422`).
 *
 * @param env The environment of the request.
 * @param request The validated request.
 * @returns The plan.
 * @throws {HttpError} `422 VALIDATION_ERROR`.
 */
export async function planTagPreview(env: CrmEnvironment, request: TagPreviewRequest): Promise<TagPlan> {
  return (await planTags(env, { tagging: { tags: [request.tag] } }, TAG_PREVIEW)) as TagPlan;
}

/**
 * Plans the preview of a segment.
 *
 * @param env The environment of the request.
 * @param request The validated request.
 * @returns The plan.
 * @throws {HttpError} `422 VALIDATION_ERROR`.
 */
export async function planSegmentPreview(env: CrmEnvironment, request: SegmentPreviewRequest): Promise<TagPlan> {
  return (await planTags(env, { tagging: request.tagging, segment: request.segment }, SEGMENT_PREVIEW)) as TagPlan;
}

/** The count and the sample of the candidates that matched. */
function previewOf(matching: readonly Candidate[]): PreviewAnswer {
  const sorted = [...matching].sort((a, b) => (a.normalizedName < b.normalizedName ? -1 : a.normalizedName > b.normalizedName ? 1 : a.row.id < b.row.id ? -1 : 1));
  return { count: sorted.length, sample: sorted.slice(0, CATALOG_LIMITS.sample).map((candidate) => ({ id: candidate.row.id, name: candidate.row.name })) };
}

/**
 * How many customers an automatic tag would be given to today, and a sample of them: the customers of the perimeter of the caller with a sale in the profiling window that ends today, evaluated
 * with the rule of the tag over its places. Nothing is stored.
 *
 * @param env Databases, context and limits.
 * @param plan The plan of the tag.
 * @returns The count and the sample.
 * @throws {HttpError} `404`, `503 STATS_TOO_HEAVY`, `503 BUSY`.
 */
export async function previewTag(env: CrmEnvironment, plan: TagPlan): Promise<PreviewAnswer> {
  const days = { period: 'today' } as const;
  const run = new TagRun(env, days, plan);
  let base: Awaited<ReturnType<typeof eligible>>;
  try {
    base = await eligible(env, days, 'window');
  } catch (error) {
    run.release();
    throw error;
  }
  try {
    const { profiles, rfm } = profiled(base, env.context.crm.margin);
    const candidates = candidatesOf(profiles, rfm.scores, base.contacts);
    const has = await run.evaluate(
      candidates.map((candidate) => candidate.row.id),
      base.contacts,
    );
    const tagId = (plan.request.tagging?.tags[0] as { id: string }).id;
    return previewOf(candidates.filter((candidate) => has.get(candidate.row.id)?.has(tagId) === true));
  } finally {
    base.scan.release();
    run.release();
  }
}

/**
 * How many customers a segment holds today, and a sample of them, evaluated on the perimeter of the caller.
 *
 * @param env Databases, context and limits.
 * @param plan The plan of the segment.
 * @returns The count and the sample.
 * @throws {HttpError} `404`, `503 STATS_TOO_HEAVY`, `503 BUSY`.
 */
export async function previewSegment(env: CrmEnvironment, plan: TagPlan): Promise<PreviewAnswer> {
  const days = { period: 'today' } as const;
  const run = new TagRun(env, days, plan);
  let base: Awaited<ReturnType<typeof eligible>>;
  try {
    base = await eligible(env, days, 'window');
  } catch (error) {
    run.release();
    throw error;
  }
  try {
    const { profiles, rfm } = profiled(base, env.context.crm.margin);
    const candidates = candidatesOf(profiles, rfm.scores, base.contacts);
    const has = await run.evaluate(
      candidates.map((candidate) => candidate.row.id),
      base.contacts,
      new Set(run.citedBySegment),
    );
    const matching = await run.matchSegment(candidates, has, base.scan.meta.period.to);
    return previewOf(candidates.filter((candidate) => matching.has(candidate.row.id)));
  } finally {
    base.scan.release();
    run.release();
  }
}
