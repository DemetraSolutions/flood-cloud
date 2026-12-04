import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ManagedGroupsRepository } from '../groups/groups.repository.ts';
import type { StatsFile, StatsStreamLine } from '../stats/stats-client.ts';
import type { StatsCredential, StatsCrmCall, StatsExportContext, StatsQueryContext, StatsService, StatsStreamRelay } from '../stats/stats.service.ts';
import type { EarnedWriter, SentEarnedTags } from './crm.earned.ts';
import { crmPathsOf } from './crm.resources.ts';
import type { CrmTagging } from './crm.tagging.ts';
import type { CrmExportResource, CrmResource } from './crm.resources.ts';
import type { CrmExportBody, CrmQueryBody } from './crm.schemas.ts';

/** What a request to the CRM needs besides the body. */
export interface CrmContext {
  /** Aborts the call to the statistics service when the client closes its connection. */
  readonly signal: AbortSignal;
  /** The credential of the request (the backoffice session), which is asked again before the answer goes out. */
  readonly credential: StatsCredential;
  /** The client of the request, for the activity log of an export. */
  readonly client: ClientContext;
}

/** The activity of the export of each personal list; the overview holds aggregates only and leaves no entry of its own. */
const EXPORT_ACTIONS: Readonly<Partial<Record<CrmExportResource, 'crm.customersExported' | 'crm.birthdaysExported'>>> = { customers: 'crm.customersExported', birthdays: 'crm.birthdaysExported' };

/** Longest summary of the filters of an export. */
const MAX_FILTERS_SUMMARY = 200;

/** A member name that is safe to write in the log: letters, digits, `_` and `.`, short. */
const SAFE_NAME = /^[A-Za-z0-9_.]{1,40}$/;

/**
 * The names of the filters a request of an export uses, comma separated and sorted: only names, never a value (the search term, the segment, a number), and only names that look like names. Anything that does not is left out.
 *
 * @param query The query of the export, already checked to be an object.
 */
export function filtersSummaryOf(query: Readonly<Record<string, unknown>>): string {
  const filters = Object.hasOwn(query, 'filters') ? query['filters'] : undefined;
  if (typeof filters !== 'object' || filters === null || Array.isArray(filters)) {
    return '';
  }
  return Object.keys(filters)
    .filter((name) => SAFE_NAME.test(name))
    .sort()
    .join(',')
    .slice(0, MAX_FILTERS_SUMMARY);
}

/** Business rules of the CRM: who may ask what, what the statistics service is told about it (and what is signed for it), and the trace an export leaves. */
export interface CrmService {
  /**
   * Answers a request of the CRM from the statistics service. The call is the one of a statistics query (perimeter computed here, places checked, slots shared with the statistics, indexes, token) with a CRM token: family `crm`, UM never, and the part
   * the backend decides, `{ contactData, margin, profilingMonths }`: contact-derived data only when the caller also holds `contacts:read`, the margin only with `stats:read`, the profiling window of the group.
   *
   * @param principal The authenticated caller (the route already requires `crm:read`).
   * @param access Verified access to the group.
   * @param resource The resource asked.
   * @param body The body, whose minimum form the route has checked.
   * @param context The signal of the client, the credential and the client context.
   * @returns The `data` of the answer of the service.
   * @throws {AppError} `NOT_FOUND` when the group is gone, `FORBIDDEN` for a role the CRM does not accept, and everything {@link StatsService.query} throws.
   */
  query(principal: AuthPrincipal, access: GroupAccess, resource: CrmResource, body: CrmQueryBody, context: CrmContext): Promise<unknown>;
  /**
   * The streamed twin of {@link CrmService.query}.
   *
   * @param relay What carries the lines to the client.
   * @throws {AppError} The errors of {@link CrmService.query} before the stream opens.
   */
  queryStream(principal: AuthPrincipal, access: GroupAccess, resource: CrmResource, body: CrmQueryBody, context: CrmContext, relay: StatsStreamRelay): Promise<void>;
  /**
   * Produces the file of an export (CSV, XLSX or PDF). The caller has `crm:export` (the route requires it). Once the file is made, the export is written in the activity log (`crm.customersExported` or `crm.birthdaysExported`: the format, the data rows (as the service says them: `null` when it does not), the names of the filters and `complete`).
   *
   * @throws {AppError} The errors of {@link CrmService.query}.
   */
  export(principal: AuthPrincipal, access: GroupAccess, resource: CrmExportResource, body: CrmExportBody, context: CrmContext): Promise<StatsFile>;
  /**
   * The streamed twin of {@link CrmService.export}: the lines pass to `relay` as they come, taking the rows from the end line of the file, and the entry of the activity log is written when the stream ends, whatever the way (an export cut half way is delivered data too, and says
   * `complete: false`). Nothing is written when no byte of the file went out.
   *
   * @throws {AppError} The errors of {@link CrmService.query} before the stream opens.
   */
  exportStream(principal: AuthPrincipal, access: GroupAccess, resource: CrmExportResource, body: CrmExportBody, context: CrmContext, relay: StatsStreamRelay): Promise<void>;
}

/** Dependencies of {@link createCrmService}. */
export interface CrmDeps {
  /** The statistics service, whose guard (role, perimeter, slots, caps, indexes, token, revalidation) every call of the CRM goes through. */
  readonly stats: Pick<StatsService, 'query' | 'queryStream' | 'export' | 'exportStream'>;
  /** The groups, for the profiling window of the one asked. */
  readonly groups: Pick<ManagedGroupsRepository, 'findById'>;
  /** What a read of the directory, of the card or of the export adds about tags and segments. */
  readonly tagging: CrmTagging;
  /** The writer of the earned tags, applied to the answer of a read of the directory or of the card once the caller was asked again. */
  readonly earned: EarnedWriter;
  readonly activityLog: ActivityLog;
  /** Where a failure to write the entry of an export is reported (it never changes the outcome of the export). */
  readonly logger: Pick<Logger, 'error'>;
}

/**
 * Builds the service of the CRM.
 *
 * @param deps The statistics service, the groups and the activity log.
 */
export function createCrmService(deps: CrmDeps): CrmService {
  const { stats, groups, activityLog, logger, tagging, earned } = deps;
  /** What the call signs and names: the inclusions decided by the backend from the permissions of the caller, the window of the group and the paths of the resource. */
  const callOf = async (principal: AuthPrincipal, access: GroupAccess, resource: CrmResource): Promise<StatsCrmCall> => {
    const group = await groups.findById(access.groupId);
    if (group === null) {
      throw new AppError('NOT_FOUND');
    }
    return {
      contactData: hasPermission(principal, 'contacts:read'),
      margin: hasPermission(principal, 'stats:read'),
      profilingMonths: group.group.statsSettings.crmProfilingMonths,
      paths: crmPathsOf(resource),
    };
  };
  /** The context of the statistics service: never the UM elevation (the CRM signs `um: false` whatever the session has). */
  const contextOf = (context: CrmContext, crm: StatsCrmCall, finalize?: StatsQueryContext['finalize']): StatsExportContext => ({ signal: context.signal, credential: context.credential, umUntil: null, userLabels: 'full', crm, ...(finalize === undefined ? {} : { finalize }) });
  /**
   * What a call needs once the tags are in play: the call itself, the query with the definitions of the tags and the segment resolved, and (for the directory and the card, whose answers can carry earned tags) the finalizer that writes them once the answer is confirmed.
   * The overview and the birthdays have no tags.
   */
  const preparedOf = async (principal: AuthPrincipal, access: GroupAccess, resource: CrmResource, query: Readonly<Record<string, unknown>>, context: CrmContext, exporting: boolean) => {
    const call = await callOf(principal, access, resource);
    if (resource !== 'customers' && resource !== 'customer') {
      return { query, context: contextOf(context, call) };
    }
    const prepared = await tagging.prepare(principal, access, { ...query }, { contactData: call.contactData, margin: call.margin }, exporting ? 'cited' : 'all');
    const sent: SentEarnedTags = prepared.earned;
    return { query: prepared.body, context: contextOf(context, call, exporting ? undefined : (data) => earned.finalize(principal, access, sent, data)) };
  };
  /** Writes the entry of an export and never throws: a failure is reported in the log by its kind alone (a throw in a `finally` would hide the error of the stream that is being propagated). */
  const recordSafely = async (...args: Parameters<typeof record>): Promise<void> => {
    try {
      await record(...args);
    } catch (error) {
      logger.error('the entry of the export of a CRM list could not be written', { errorName: error instanceof Error ? error.name : typeof error });
    }
  };
  const record = (principal: AuthPrincipal, access: GroupAccess, resource: CrmExportResource, body: CrmExportBody, client: ClientContext, outcome: { rows: number | null; complete: boolean }): Promise<void> | undefined => {
    const action = EXPORT_ACTIONS[resource];
    if (action === undefined) {
      return undefined;
    }
    return activityLog.record({
      category: 'data',
      action,
      outcome: 'success',
      actor: actorOf(principal),
      groupId: access.groupId,
      resource: { type: 'crm' },
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
      metadata: { format: body.format, rows: outcome.rows, complete: outcome.complete, filters: filtersSummaryOf(body.query) },
    });
  };
  return {
    query: async (principal, access, resource, body, context) => {
      const prepared = await preparedOf(principal, access, resource, body, context, false);
      return stats.query(principal, access, prepared.query, prepared.context);
    },
    queryStream: async (principal, access, resource, body, context, relay) => {
      const prepared = await preparedOf(principal, access, resource, body, context, false);
      await stats.queryStream(principal, access, prepared.query, prepared.context, relay);
    },
    export: async (principal, access, resource, body, context) => {
      const prepared = await preparedOf(principal, access, resource, body.query, context, true);
      const file = await stats.export(principal, access, { ...body, query: prepared.query }, prepared.context);
      await recordSafely(principal, access, resource, body, context.client, { rows: file.rows ?? null, complete: true });
      return file;
    },
    exportStream: async (principal, access, resource, body, context, relay) => {
      let rows: number | null = null;
      let started = false;
      let complete = false;
      const counted = async function* (lines: AsyncIterable<StatsStreamLine>): AsyncGenerator<StatsStreamLine> {
        for await (const line of lines) {
          if (line.type === 'fileStart') {
            started = true;
          } else if (line.type === 'fileEnd') {
            complete = true;
            rows = line.rows ?? null;
          }
          yield line;
        }
      };
      try {
        const prepared = await preparedOf(principal, access, resource, body.query, context, true);
        await stats.exportStream(principal, access, { ...body, query: prepared.query }, prepared.context, (lines) => relay(counted(lines)));
      } finally {
        // What left the server is on the record whatever happened to the stream; a refusal before the stream opened sent nothing.
        if (started) {
          await recordSafely(principal, access, resource, body, context.client, { rows, complete });
        }
      }
    },
  };
}
