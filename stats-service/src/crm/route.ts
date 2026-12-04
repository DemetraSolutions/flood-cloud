import type { CrmContext, StatsRequestContext } from '../auth/internal-token.ts';
import type { Config } from '../config.ts';
import type { StatsDatabases } from '../db/clusters.ts';
import { HttpError } from '../http/errors.ts';
import { FileResult, StreamResult } from '../http/router.ts';
import type { Route } from '../http/router.ts';
import { CSV_CONTENT_TYPE } from '../export/csv.ts';
import { sendFile } from '../export/file-stream.ts';
import type { ReportDocument } from '../export/model.ts';
import { ExportTooLargeError } from '../export/model.ts';
import { PDF_CONTENT_TYPE } from '../export/export.route.ts';
import type { Renderer } from '../export/export.route.ts';
import type { ExportSlots } from '../export/slots.ts';
import { XLSX_CONTENT_TYPE } from '../export/xlsx/writer.ts';
import type { ProcessBudget } from '../semantic/merge.ts';
import { readBirthdays } from './birthdays.ts';
import type { Birthdays } from './birthdays.ts';
import { readCard } from './card.ts';
import { readEligibility } from './eligibility.ts';
import { planSegmentPreview, planTagPreview, previewSegment, previewTag } from './previews.ts';
import { planTags } from './tag-run.ts';
import type { TagPlan, TagRunOptions } from './tag-run.ts';
import { parseEligibility, parseSegmentPreview, parseTagPreview } from './tagging.ts';
import type { TaggingRequest } from './tagging.ts';
import { EXPORT_ROW_CAP, birthdaysReport, customersReport, overviewReport } from './files.ts';
import type { FileEnvironment } from './files.ts';
import { parseBirthdays, parseCustomer, parseCustomers, parseOverview, splitFormat } from './schema.ts';
import type { CrmFormat } from './schema.ts';
import { resolveScope } from './scan.ts';
import { readCustomers, readOverview } from './service.ts';
import type { CrmEnvironment } from './service.ts';
import { planTrends, readTrends } from './trends.ts';
import { parseTrends } from './trends-schema.ts';
import { DEFAULT_TIME_ZONE } from '../semantic/accounting-day.ts';
import { CRM_PATHS } from './paths.ts';

export { CRM_PATHS } from './paths.ts';

/** Where the refusals of a directory, card or export read name their fields. */
const READ_TAGS: TagRunOptions = { preview: null, segmentPath: 'filters.segment', tagFilterPath: 'filters.tags' };

/** What the CRM routes need besides the databases. */
export interface CrmRouteOptions {
  /** Only `queryMaxTimeMs` is read. */
  readonly config: Pick<Config, 'queryMaxTimeMs'>;
  readonly now: () => number;
  /** The memory of the whole process, shared with the statistics routes. */
  readonly pool: ProcessBudget;
  /** The export slots of the process, shared with the statistics routes. */
  readonly slots: ExportSlots;
  /** Writes a report as a file (in a worker thread). */
  readonly render: Renderer;
  /** Tests: accounting days of every slice and the limits of a scan. */
  readonly tuning?: Pick<CrmEnvironment, 'sliceDays' | 'clock' | 'maxCustomers' | 'maxSliceRows' | 'factsChunk' | 'earnedCap'> & { readonly rowCap?: number };
}

type CrmToken = StatsRequestContext & { readonly crm: CrmContext };

/**
 * The CRM paths a token with `customerData: 'aggregate'` (an MCP credential, which never reads personal data of the customers) may call, and the only ones: the trends, whose answers hold only counts, shares and rounded amounts.
 * It is an allowlist, not a list of exclusions, so a new route is refused for such a token until somebody decides otherwise. The reverse also holds: these paths answer ONLY to an aggregate token, never to a session of the backoffice.
 */
export const AGGREGATE_CRM_PATHS: ReadonlySet<string> = new Set<string>([CRM_PATHS.trends, CRM_PATHS.trendsStream]);

/**
 * The context of a CRM route. The token verifier and the server already refuse a token of another family, a user that cannot reach the CRM and the modality UM; this is the same check once more
 * at the door of the handler, so a CRM read can never run for a context that does not satisfy it. A path of {@link AGGREGATE_CRM_PATHS} needs a token with `customerData: 'aggregate'`, every other path one with `'full'`.
 *
 * @param context The context of the token.
 * @param path The path of the route being served.
 * @returns The context with its CRM part.
 * @throws {HttpError} `401 UNAUTHORIZED` when the context is not a CRM one without UM, or its customer data does not fit the path.
 */
export function crmContext(context: StatsRequestContext, path: string): CrmToken {
  if (context.family !== 'crm' || context.crm === null || context.um || (context.customerData === 'aggregate') !== AGGREGATE_CRM_PATHS.has(path)) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return context as CrmToken;
}

const CONTENT_TYPES: Readonly<Record<CrmFormat, string>> = { csv: CSV_CONTENT_TYPE, xlsx: XLSX_CONTENT_TYPE, pdf: PDF_CONTENT_TYPE };

/** A file that would be too large is `503 STATS_TOO_HEAVY`, like the statistics exports. */
function tooLargeAsHeavy(error: unknown): unknown {
  return error instanceof ExportTooLargeError ? new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy: reduce the period or the number of places') : error;
}

/** Refuses a personal list that has more rows than a file may carry. */
function capRows(rows: number, cap: number): void {
  if (rows > cap) {
    throw new HttpError(503, 'STATS_TOO_HEAVY', 'Too many rows to export: narrow the filters');
  }
}

/**
 * The CRM routes (step ST13b). Every route needs a token of the `crm` family (the server refuses any other), and the group, the cluster, the places in scope, the contact data, the margin and the
 * profiling window come only from that token. The reads are on demand (no precomputed profile) and share the memory budget, the export slots and the in-flight limit with the statistics.
 *
 * - `POST /internal/v1/crm/customers` (+ `/stream`): the directory (filters, sort, cursor page, totals). `/export` (+ `/export/stream`): the same list as a CSV or XLSX file, at most 50 000 rows, with the rows
 *   written in the header `X-Export-Rows` (`rows` of the `fileEnd` line of a stream).
 * - `POST /internal/v1/crm/customer` (+ `/stream`): the card of one customer.
 * - `POST /internal/v1/crm/overview` (+ `/stream`, `/export`, `/export/stream`): the overview.
 * - `POST /internal/v1/crm/birthdays` (+ `/stream`, `/export`, `/export/stream`): the upcoming birthdays (contact data needed).
 * - `POST /internal/v1/crm/trends` (+ `/stream`): the only route of the CRM for a token with `customerData: 'aggregate'` (an MCP client), and for no other: counts, shares and rounded amounts with the anonymity rules of `anonymity.ts`, never a name or an id of a customer.
 * - `POST /internal/v1/crm/eligibility`: which of up to 500 customer ids are in the perimeter of the caller and may be tagged.
 * - `POST /internal/v1/crm/tags/preview` and `/segments/preview` (+ `/stream`): how many customers a tag rule or a segment holds now, with a sample of 20. Nothing is written, here or anywhere: this
 *   service only reads. The customers, directory and card routes also accept the tag definitions (`tagging`), a tags filter and a saved segment (`filters.tags`, `filters.segment`).
 *
 * A stream answers NDJSON: `{"type":"progress","phase","done","total"}` lines while it reads, then one `{"type":"result","data"}` (or the file lines) or one `{"type":"error"}`; refusals found before the first read (`422`, `404`, `503 BUSY`)
 * are plain JSON answers.
 *
 * @param databases Read-only database accessors.
 * @param options Time limit, clock, shared budget and slots, writer.
 * @returns The routes.
 */
export function createCrmRoutes(databases: StatsDatabases, options: CrmRouteOptions): Route[] {
  const environment = (context: CrmToken, signal: AbortSignal, requestId: string, onProgress?: CrmEnvironment['onProgress']): CrmEnvironment => ({
    databases,
    context,
    maxTimeMs: options.config.queryMaxTimeMs,
    signal,
    now: options.now,
    requestId,
    pool: options.pool,
    onProgress,
    sliceDays: options.tuning?.sliceDays,
    clock: options.tuning?.clock,
    maxCustomers: options.tuning?.maxCustomers,
    maxSliceRows: options.tuning?.maxSliceRows,
    factsChunk: options.tuning?.factsChunk,
    earnedCap: options.tuning?.earnedCap,
  });
  /** Refusals that can be a plain error (`404 GROUP_NOT_FOUND`, `404 PLACE_NOT_FOUND`) are raised before a stream starts. */
  const checkScope = async (context: CrmToken, places: readonly string[] | undefined, signal: AbortSignal): Promise<void> => {
    await resolveScope(databases, context, { period: 'today', places }, { maxTimeMs: options.config.queryMaxTimeMs, signal }, options.now());
  };
  const stream = <T>(read: (env: CrmEnvironment) => Promise<T>, context: CrmToken, requestId: string): StreamResult =>
    new StreamResult(async (emit, signal) => {
      const data = await read(environment(context, signal, requestId, (phase, progress) => void emit({ type: 'progress', phase, ...progress })));
      await emit({ type: 'result', data });
    });
  /** Writes a report and answers it as a file. */
  const file = async (format: CrmFormat, document: ReportDocument, rows: number, signal: AbortSignal): Promise<FileResult> => {
    const bytes = await options.render(format, document, signal).catch((error: unknown) => {
      throw tooLargeAsHeavy(error);
    });
    return new FileResult(CONTENT_TYPES[format], bytes, { 'X-Export-Rows': String(rows) });
  };
  /** An export route and its stream twin: the slot is taken before the read and given back when the file is out. `parse` validates the body (and may plan the tags) before anything is read. */
  const exporting = <P extends { places?: readonly string[] | undefined }>(
    path: string,
    streamPath: string,
    parse: (body: Readonly<Record<string, unknown>>, context: CrmToken, env: CrmEnvironment) => P | Promise<P>,
    build: (env: CrmEnvironment, parsed: P, context: CrmToken) => Promise<{ document: ReportDocument; rows: number }>,
  ): Route[] => [
    {
      method: 'POST',
      path,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, path);
        const { format, rest } = splitFormat(body);
        const parsed = await parse(rest, context, environment(context, signal, requestId));
        const release = options.slots.reserve();
        try {
          const { document, rows } = await build(environment(context, signal, requestId), parsed, context);
          return await file(format, document, rows, signal);
        } finally {
          release();
        }
      },
    },
    {
      method: 'POST',
      path: streamPath,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, streamPath);
        const { format, rest } = splitFormat(body);
        const parsed = await parse(rest, context, environment(context, signal, requestId));
        const release = options.slots.reserve();
        try {
          await checkScope(context, parsed.places, signal);
        } catch (error) {
          release();
          throw error;
        }
        return new StreamResult(async (emit, streamSignal) => {
          try {
            const { document, rows } = await build(environment(context, signal, requestId, (phase, progress) => void emit({ type: 'progress', phase, ...progress })), parsed, context);
            const result = await file(format, document, rows, signal);
            await sendFile(emit, streamSignal, result.contentType, result.body, undefined, { rows });
          } finally {
            release();
          }
        });
      },
    },
  ];
  const fileEnvironment = (context: CrmToken, meta: FileEnvironment['meta']): FileEnvironment => ({ lang: context.lang, now: options.now, meta });
  /** The card of a customer, its progress told as the phase `customer`. */
  const cardOf = (env: CrmEnvironment, request: ReturnType<typeof parseCustomer>, plan: TagPlan | null): ReturnType<typeof readCard> =>
    readCard({ databases, context: env.context, request, customerId: request.customerId, plan, maxTimeMs: env.maxTimeMs, signal: env.signal, now: env.now, requestId: env.requestId, pool: env.pool, onProgress: env.onProgress === undefined ? undefined : (progress) => env.onProgress?.('customer', progress), sliceDays: env.sliceDays, clock: env.clock });
  /** A page of the directory: the memory of the read goes back as soon as the page is made. */
  const pagedAnswer = async (env: CrmEnvironment, request: ReturnType<typeof parseCustomers>, plan: TagPlan | null): Promise<Awaited<ReturnType<typeof readCustomers>>['answer']> => {
    const read = await readCustomers(env, request, request.query, plan);
    read.release();
    return read.answer;
  };
  /** The plan of the tags a request carries (refusals are plain `422` answers, before any stream starts). */
  const planOf = (env: CrmEnvironment, request: TaggingRequest): Promise<TagPlan | null> => planTags(env, request, READ_TAGS);
  /** A preview and its stream twin. */
  const previewing = <R>(path: string, streamPath: string, parse: (body: Readonly<Record<string, unknown>>) => R, plan: (env: CrmEnvironment, request: R) => Promise<TagPlan>, read: (env: CrmEnvironment, plan: TagPlan) => Promise<unknown>): Route[] => [
    {
      method: 'POST',
      path,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, path);
        const env = environment(context, signal, requestId);
        return read(env, await plan(env, parse(body)));
      },
    },
    {
      method: 'POST',
      path: streamPath,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, streamPath);
        const prepared = await plan(environment(context, signal, requestId), parse(body));
        await checkScope(context, undefined, signal);
        return stream((env) => read(env, prepared), context, requestId);
      },
    },
  ];
  const birthdaysOf = (env: CrmEnvironment, days: number, places: readonly string[] | undefined): Promise<Birthdays> =>
    readBirthdays({ databases, context: env.context, places, days, capped: true, maxTimeMs: env.maxTimeMs, signal: env.signal, now: env.now, requestId: env.requestId });

  return [
    {
      method: 'POST',
      path: CRM_PATHS.customers,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.customers);
        const request = parseCustomers(body, context.crm.contactData, true);
        const env = environment(context, signal, requestId);
        return pagedAnswer(env, request, await planOf(env, request));
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.customersStream,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.customersStream);
        const request = parseCustomers(body, context.crm.contactData, true);
        const plan = await planOf(environment(context, signal, requestId), request);
        await checkScope(context, request.places, signal);
        return stream((env) => pagedAnswer(env, request, plan), context, requestId);
      },
    },
    ...exporting(
      CRM_PATHS.customersExport,
      CRM_PATHS.customersExportStream,
      async (body, context, env) => {
        const request = parseCustomers(body, context.crm.contactData, false);
        return { places: request.places, request, plan: await planOf(env, request) };
      },
      async (env, { request, plan }, context) => {
        // the memory of the read is kept until the report is built; the file has no column for the tags
        const { answer, kept, release } = await readCustomers(env, request, { ...request.query, limit: 1 }, plan, { rowTags: false });
        try {
          capRows(kept.length, options.tuning?.rowCap ?? EXPORT_ROW_CAP);
          return { document: customersReport(kept.map((candidate) => candidate.row), fileEnvironment(context, answer.meta)), rows: kept.length };
        } finally {
          release();
        }
      },
    ),
    {
      method: 'POST',
      path: CRM_PATHS.customer,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.customer);
        const request = parseCustomer(body);
        const env = environment(context, signal, requestId);
        return cardOf(env, request, await planOf(env, request));
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.customerStream,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.customerStream);
        const request = parseCustomer(body);
        const plan = await planOf(environment(context, signal, requestId), request);
        await checkScope(context, request.places, signal);
        return stream((env) => cardOf(env, request, plan), context, requestId);
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.overview,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.overview);
        const request = parseOverview(body);
        return readOverview(environment(context, signal, requestId), request, request.birthdayDays, context.places === 'all' && request.places === undefined);
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.overviewStream,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.overviewStream);
        const request = parseOverview(body);
        await checkScope(context, request.places, signal);
        return stream((env) => readOverview(env, request, request.birthdayDays, context.places === 'all' && request.places === undefined), context, requestId);
      },
    },
    ...exporting(
      CRM_PATHS.overviewExport,
      CRM_PATHS.overviewExportStream,
      (body) => parseOverview(body),
      async (env, request, context) => {
        const answer = await readOverview(env, request, request.birthdayDays, context.places === 'all' && request.places === undefined);
        const document = overviewReport(answer, fileEnvironment(context, answer.meta));
        return { document, rows: document.sections.reduce((sum, section) => sum + section.rows.length, 0) };
      },
    ),
    {
      method: 'POST',
      path: CRM_PATHS.birthdays,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.birthdays);
        const request = parseBirthdays(body);
        return birthdaysOf(environment(context, signal, requestId), request.days, request.places);
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.birthdaysStream,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.birthdaysStream);
        const request = parseBirthdays(body);
        await checkScope(context, request.places, signal);
        return stream((env) => birthdaysOf(env, request.days, request.places), context, requestId);
      },
    },
    ...exporting(
      CRM_PATHS.birthdaysExport,
      CRM_PATHS.birthdaysExportStream,
      (body) => parseBirthdays(body),
      async (env, request, context) => {
        const list = await birthdaysOf(env, request.days, request.places);
        const scan = await resolveScope(databases, context, { period: 'today', places: request.places }, { maxTimeMs: env.maxTimeMs, signal: env.signal }, options.now());
        const meta = { timezone: scan.calendars[0]?.timezone ?? DEFAULT_TIME_ZONE, places: scan.calendars.map(({ id, name, timezone }) => ({ id, name, timezone })), period: { from: list.today, to: list.today }, window: { from: list.today, to: list.today, months: context.crm.profilingMonths }, horizon: 'window' as const, dataSince: null };
        return { document: birthdaysReport(list, fileEnvironment(context, meta)), rows: list.items.length };
      },
    ),
    {
      method: 'POST',
      path: CRM_PATHS.eligibility,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.eligibility);
        return readEligibility(environment(context, signal, requestId), parseEligibility(body).customerIds);
      },
    },
    ...previewing(CRM_PATHS.tagsPreview, CRM_PATHS.tagsPreviewStream, parseTagPreview, planTagPreview, previewTag),
    ...previewing(CRM_PATHS.segmentsPreview, CRM_PATHS.segmentsPreviewStream, parseSegmentPreview, planSegmentPreview, previewSegment),
    {
      method: 'POST',
      path: CRM_PATHS.trends,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.trends);
        const env = environment(context, signal, requestId);
        return readTrends(env, await planTrends(env, parseTrends(body)));
      },
    },
    {
      method: 'POST',
      path: CRM_PATHS.trendsStream,
      handler: async ({ context: raw, body, signal, requestId }) => {
        const context = crmContext(raw, CRM_PATHS.trendsStream);
        const plan = await planTrends(environment(context, signal, requestId), parseTrends(body));
        return stream((env) => readTrends(env, plan), context, requestId);
      },
    },
  ];
}
