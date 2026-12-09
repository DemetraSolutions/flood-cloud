/**
 * The aggregated trends of the customers for an AI client (step ST23c): how many customers are new, return or are lost, how often they come, how concentrated the amount is, the cohorts, the RFM segments, the birthdays by month, and how many customers carry each tag or fall in each
 * segment. Nothing here is a customer: every figure is a count, a share or a rounded amount that the statistics service protects (nothing published stands for fewer than 10 customers) and that this module checks again before it goes out ({@link ./crm.trends.output.ts}).
 *
 * The service is called with the token of the `crm` family and `customerData: 'aggregate'`, for the places of the perimeter of the user (computed from the authentication by the statistics module, never from the arguments) and with the names of the users as user names only. The MCP server
 * knows this module only through the port {@link McpCustomerTrends}, injected by the composition root.
 *
 * @module
 */
import type { Document } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { canUseCustomerTrends } from '../../shared/security/rbac/customer-trends.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import { array, enumOf, integer, object, optional, string, transform, validate } from '../../shared/validation/schema.ts';
import type { ManagedGroupsRepository } from '../groups/groups.repository.ts';
import type { McpCustomerTrends, McpTrendsRequest } from '../mcp/mcp.types.ts';
import type { StatsQueryContext, StatsService } from '../stats/stats.service.ts';
import { crmCallPathsOf } from './crm.resources.ts';
import type { CrmRepository } from './crm.repository.ts';
import { STATS_SERVICE_BODY_BYTES } from './crm.tagging.ts';
import { RESULT_READERS, TrendsInvariantError, expectedDatesOf, metaAt, setsAt } from './crm.trends.output.ts';
import type { SelectedSet } from './crm.trends.output.ts';
import { TRENDS_MAX_SEGMENTS, TRENDS_MAX_TAGS, chooseSegments, chooseTags } from './crm.trends.sets.ts';

/** The sections of the trends, in the order the tool lists them. */
export const TRENDS_SECTIONS = Object.freeze(['overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments'] as const);

/** The lengths of period the trends may cover, in months. */
export const TRENDS_MONTHS = Object.freeze([1, 3, 6, 12] as const);

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const ID = /^[0-9a-f]{24}$/;

const idText = () => string({ min: 24, max: 24, pattern: ID });

const ARGUMENTS = object({
  section: enumOf(TRENDS_SECTIONS),
  to: string({ min: 7, max: 7, pattern: MONTH }),
  months: transform(integer({ min: 1, max: 12 }), (value) => ((TRENDS_MONTHS as readonly number[]).includes(value) ? value : undefined), 'enum'),
  placeId: optional(idText()),
  companyId: optional(idText()),
  ids: optional(array(idText(), { min: 1, max: TRENDS_MAX_TAGS, unique: true })),
});

/** The member of the section that counts definitions, and how many of them an answer may count. */
const SET_LIMITS: Readonly<Record<string, number>> = Object.freeze({ tags: TRENDS_MAX_TAGS, segments: TRENDS_MAX_SEGMENTS });

const SECTION_HELP =
  'overview (new, returning and dormant customers, how often they come, how concentrated the amount is), cohorts (the customers of each month of first purchase and how many came back), rfm (the customers in 11 segments of recency, frequency and spending), birthdays (customers with a birth date, by month), tags (how many customers carry each tag) and segments (how many customers fall in each saved segment)';

const DESCRIPTION = `Reads protected aggregates of the customers of the group: counts, shares and rounded amounts, never a customer. Sections: ${SECTION_HELP}. The period is months ending at "to", which must be the last month that is over (YYYY-MM); months is 1, 3, 6 or 12. The perimeter is every place the user reaches, or one place (placeId) or one company (companyId). For tags and segments, ids names the definitions to count (up to 20 tags or 10 segments, as listed by an earlier call); without ids the first ones are counted and "more" says there are others. A figure that would stand for fewer than 10 customers, or that would let a hidden one be worked out from a total, is null with suppressed true; amounts are multiples of 10. Only the tags and segments that come with the product have a name (label): every other one has labelSource hidden and is identified by its id and its rule. An item that cannot be counted is unavailable. The answer contains no names of customers, no contacts and no free text.`;

const CELL = { type: 'object', additionalProperties: true } as const;

/** The JSON Schema of the arguments, as the server validates them. */
const INPUT_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  type: 'object',
  properties: {
    section: { type: 'string', enum: [...TRENDS_SECTIONS], description: 'What to read.' },
    to: { type: 'string', pattern: MONTH.source, description: 'Last month of the period, YYYY-MM: it must be the last month that is over.' },
    months: { type: 'integer', enum: [...TRENDS_MONTHS], description: 'Length of the period, in months.' },
    placeId: { type: 'string', pattern: ID.source, description: 'Only the customers of one place. Not with companyId.' },
    companyId: { type: 'string', pattern: ID.source, description: 'Only the customers of the places of one company. Not with placeId.' },
    ids: { type: 'array', items: { type: 'string', pattern: ID.source }, minItems: 1, maxItems: TRENDS_MAX_TAGS, uniqueItems: true, description: 'Sections tags (up to 20) and segments (up to 10) only: the ids of the definitions to count.' },
  },
  required: ['section', 'to', 'months'],
  additionalProperties: false,
});

/** The JSON Schema of the answer. */
const OUTPUT_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  type: 'object',
  properties: { section: { type: 'string', enum: [...TRENDS_SECTIONS] }, meta: { type: ['object', 'null'], additionalProperties: true }, result: CELL },
  required: ['section', 'meta', 'result'],
  additionalProperties: false,
});

/** The arguments of the start of a call: the user and the verified access to his group. */
type StartArguments = Parameters<McpTrendsRequest['start']>;

/** Collaborators of {@link createCustomerTrends}. */
export interface CustomerTrendsDeps {
  /** The statistics service: the perimeter, the slots, the token and the revalidation are its. */
  readonly stats: Pick<StatsService, 'query' | 'queryStream'>;
  /** The groups: the profiling window of the group. */
  readonly groups: Pick<ManagedGroupsRepository, 'findById'>;
  /** The tags and the segments of the group. */
  readonly repository: Pick<CrmRepository, 'listTags' | 'listSegments'>;
  /** The places of the perimeter of the user: the places an answer names must be among them. */
  readonly places: {
    /** Which of the ids are places of the perimeter of the user (those of the company when one is given). */
    known(principal: StartArguments[0], access: StartArguments[1], ids: readonly string[], companyId: string | null): Promise<readonly string[]>;
  };
  readonly logger: Logger;
}

/**
 * Validates the arguments of the tool by allowlist: the section, the last month, the length, one place or one company (not both) and, for the two sections that count definitions, their ids (at most as many as the answer may count).
 *
 * @param args The `arguments` of the call.
 * @returns The validated arguments.
 * @throws {AppError} `VALIDATION_ERROR` with the fields and the issues (never a value).
 */
function parseArguments(args: Readonly<Record<string, unknown>> | undefined): ReturnType<typeof validate<typeof ARGUMENTS>> {
  const input = validate(ARGUMENTS, args ?? {}, '(arguments)');
  const issues: ErrorDetail[] = [];
  if (input.placeId !== undefined && input.companyId !== undefined) {
    issues.push({ field: 'companyId', issue: 'incorrect' });
  }
  if (input.ids !== undefined) {
    const limit = SET_LIMITS[input.section];
    if (limit === undefined) {
      issues.push({ field: 'ids', issue: 'notAllowed' });
    } else if (input.ids.length > limit) {
      issues.push({ field: 'ids', issue: 'tooMany' });
    }
  }
  if (issues.length > 0) {
    throw new AppError('VALIDATION_ERROR', { details: issues });
  }
  return input;
}

/**
 * Builds the service of the trends of the customers.
 *
 * @param deps The collaborators.
 * @returns The port the MCP server calls.
 */
export function createCustomerTrends(deps: CustomerTrendsDeps): McpCustomerTrends {
  const { stats, groups, repository, places, logger } = deps;
  const paths = crmCallPathsOf('trends');
  return {
    available: (principal) => canUseCustomerTrends(principal),

    definition: () => ({ title: 'Trends of the customers', description: DESCRIPTION, inputSchema: INPUT_SCHEMA, outputSchema: OUTPUT_SCHEMA }),

    parse: (args): McpTrendsRequest => {
      const input = parseArguments(args);
      const { section } = input;
      return {
        section,
        start: async (principal, access, call) => {
          // A session is the backoffice, which reads the customers themselves: this aggregate form is made for the credentials of an AI client only.
          if (call.credential.kind === 'session') {
            throw new AppError('FORBIDDEN');
          }
          const group = await groups.findById(access.groupId);
          if (group === null) {
            throw new AppError('NOT_FOUND');
          }
          const profilingMonths = group.group.statsSettings.crmProfilingMonths;
          const flags = { contactData: hasPermission(principal, 'contacts:read'), margin: hasPermission(principal, 'stats:read'), profilingMonths };
          const base = { section, to: input.to, months: input.months, ...(input.placeId === undefined ? {} : { placeId: input.placeId }), ...(input.companyId === undefined ? {} : { companyId: input.companyId }) };
          let body: Record<string, unknown> | null = base;
          let selected: readonly SelectedSet[] = [];
          let more = false;
          if (section === 'tags') {
            const chosen = chooseTags(await repository.listTags(principal, access), input.ids, flags);
            ({ selected, more } = chosen);
            body = chosen.tagging.tags.length === 0 ? null : { ...base, tagging: chosen.tagging };
          } else if (section === 'segments') {
            const tagDocuments: Document[] = await repository.listTags(principal, access);
            const chosen = chooseSegments(await repository.listSegments(principal, access), tagDocuments, input.ids, flags);
            ({ selected, more } = chosen);
            body = chosen.segments.length === 0 ? null : { ...base, segments: chosen.segments, ...(chosen.tagging.tags.length === 0 ? {} : { tagging: chosen.tagging }) };
          }
          if (body !== null && Buffer.byteLength(JSON.stringify(body)) > STATS_SERVICE_BODY_BYTES) {
            throw new AppError('PAYLOAD_TOO_LARGE');
          }
          const sent = body as Record<string, unknown>;
          const context: StatsQueryContext = {
            signal: call.signal,
            credential: call.credential,
            umUntil: null,
            userLabels: 'userName',
            crm: { contactData: flags.contactData, margin: flags.margin, profilingMonths, paths: { stream: paths.stream, exportStream: paths.exportStream } },
          };
          return {
            local: body === null ? { section, meta: null, result: setsAt(null, selected, more) } : null,
            query: () => stats.query(principal, access, sent, context),
            queryStream: (relay) => stats.queryStream(principal, access, sent, context, relay),
            finish: async (data) => {
              try {
                if (typeof data !== 'object' || data === null || Array.isArray(data) || (data as Record<string, unknown>)['section'] !== section) {
                  throw new TrendsInvariantError('answer');
                }
                const raw = data as Record<string, unknown>;
                const expected = expectedDatesOf(input.to, input.months, profilingMonths);
                const meta = metaAt(raw['meta'], expected);
                // The places an answer names are places of the perimeter of the user (and the one he asked for, or those of the company he asked for): an id the backend does not know as such is never repeated.
                const known = meta.places.length === 0 ? [] : await places.known(principal, access, meta.places, input.companyId ?? null);
                if (meta.places.some((id) => !known.includes(id) || (input.placeId !== undefined && id !== input.placeId))) {
                  throw new TrendsInvariantError('meta.places');
                }
                const result = section === 'tags' || section === 'segments' ? setsAt(raw['result'], selected, more) : RESULT_READERS[section](raw['result'], expected);
                return { section, meta, result };
              } catch (error) {
                if (error instanceof TrendsInvariantError) {
                  // Only the fixed code of the invariant is logged, never a value of the answer.
                  logger.warn('a trends answer broke an invariant', { reason: error.reason });
                  throw new AppError('PROVIDER_ERROR');
                }
                throw error;
              }
            },
          };
        },
      };
    },
  };
}
