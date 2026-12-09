import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ManagedGroupsRepository } from '../groups/groups.repository.ts';
import type { StatsService } from '../stats/stats.service.ts';
import { CRM_ID } from './crm.conditions.ts';
import type { CustomerTagsBody, CustomersTagsBody } from './crm.definitions.schemas.ts';
import type { CrmIndexGuard } from './crm.indexes.ts';
import type { CrmRepository } from './crm.repository.ts';
import { crmCallPathsOf } from './crm.resources.ts';
import type { CrmContext } from './crm.service.ts';

/** What the manual tagging of one customer answers: the tags set by hand he holds afterwards. */
export interface CustomerTagged {
  readonly customerId: string;
  readonly tags: readonly string[];
}

/** What the bulk manual tagging answers: how many customers got the change, how many are not found (not in the perimeter of the caller, not eligible, or not there: the same absence) and how many were left alone because they would go over 50 tags set by hand. */
export interface CustomersTagged {
  readonly applied: number;
  readonly notFound: number;
  readonly skipped: number;
}

/** Who may tag what: the manual tags of the customers inside the perimeter of the caller. */
export interface CrmAssignmentsService {
  /**
   * Adds and removes manual tags on one customer. Eligibility (a sale in the perimeter of the caller, a contact that exists, is not in the trash and has not opted out of profiling) is asked of the statistics service; anything else is the same `404`.
   *
   * The change is one transaction: when the customer would go over 50 manual tags nothing is written, the removals included (`tooMany`).
   *
   * @throws {AppError} `NOT_FOUND` for a customer the caller cannot reach; `VALIDATION_ERROR` for a tag that does not exist (`incorrect`), is automatic (`notManual`), is in both lists (`incorrect`), or for more than 50 manual tags (`tooMany`); `SERVICE_UNAVAILABLE` while the indexes of the CRM are not there.
   */
  tagCustomer(principal: AuthPrincipal, access: GroupAccess, body: CustomerTagsBody, context: CrmContext): Promise<CustomerTagged>;
  /**
   * The same for up to 500 customers: only counts are answered, never which customers were found. When a chunk fails after others were committed, the activity log still gets the entry with the counts of what was done (`complete: false`) and the failure goes on.
   *
   * @throws {AppError} The validation errors of {@link CrmAssignmentsService.tagCustomer}.
   */
  tagCustomers(principal: AuthPrincipal, access: GroupAccess, body: CustomersTagsBody, context: CrmContext): Promise<CustomersTagged>;
}

/** Dependencies of {@link createCrmAssignmentsService}. */
export interface CrmAssignmentsDeps {
  readonly repository: CrmRepository;
  readonly indexes: CrmIndexGuard;
  readonly stats: Pick<StatsService, 'plain'>;
  readonly groups: Pick<ManagedGroupsRepository, 'findById'>;
  readonly activityLog: ActivityLog;
  /** Where the failure to write the entry of a bulk tagging that failed half way is reported (it never hides the failure of the tagging). */
  readonly logger: Pick<Logger, 'error'>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** The eligible ids of the answer of the service: only well-formed ids among the ones asked for, never anything else. */
export function eligibleOf(data: unknown, asked: readonly string[]): string[] {
  const list: unknown = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)['eligible'] : undefined;
  const wanted = new Set(asked);
  return [...new Set(Array.isArray(list) ? (list as unknown[]).filter((id): id is string => typeof id === 'string' && CRM_ID.test(id) && wanted.has(id)) : [])];
}

/**
 * Builds the service of the manual tagging.
 *
 * @param deps The repository, the statistics service (for the eligibility), the groups, the log and the clock.
 */
export function createCrmAssignmentsService(deps: CrmAssignmentsDeps): CrmAssignmentsService {
  const { repository, stats, groups, activityLog, indexes, logger } = deps;
  /** Resolves the tags of a request: they exist, are manual, and are in one list only. */
  const resolve = async (principal: AuthPrincipal, access: GroupAccess, add: readonly string[], remove: readonly string[]): Promise<void> => {
    const issues: ErrorDetail[] = [];
    if (add.length === 0 && remove.length === 0) {
      issues.push({ field: 'add', issue: 'required' });
    }
    remove.forEach((id, index) => {
      if (add.includes(id)) {
        issues.push({ field: `remove.${String(index)}`, issue: 'incorrect' });
      }
    });
    const ids = [...new Set([...add, ...remove])];
    const found = new Map((await repository.findTags(principal, access, ids.map((id) => ObjectId.createFromHexString(id)))).map((document) => [(document['_id'] as ObjectId).toHexString(), document] as const));
    const check = (list: readonly string[], name: string): void =>
      list.forEach((id, index) => {
        const tag: Document | undefined = found.get(id);
        if (tag === undefined) {
          issues.push({ field: `${name}.${String(index)}`, issue: 'incorrect' });
        } else if (tag['kind'] !== 'manual') {
          issues.push({ field: `${name}.${String(index)}`, issue: 'notManual' });
        }
      });
    check(add, 'add');
    check(remove, 'remove');
    if (issues.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: issues });
    }
  };
  /** Asks the statistics service which of the customers the caller may tag. */
  const eligible = async (principal: AuthPrincipal, access: GroupAccess, customerIds: readonly string[], context: CrmContext): Promise<string[]> => {
    const group = await groups.findById(access.groupId);
    if (group === null) {
      throw new AppError('NOT_FOUND');
    }
    const paths = crmCallPathsOf('eligibility');
    const data = await stats.plain(principal, access, { customerIds }, { signal: context.signal, credential: context.credential, umUntil: null, userLabels: 'full', crm: { contactData: false, margin: false, profilingMonths: group.group.statsSettings.crmProfilingMonths, paths } }, paths.plain);
    return eligibleOf(data, customerIds);
  };
  const record = (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, metadata: Record<string, string | number | boolean | null>): Promise<void> =>
    activityLog.record({ category: 'data', action, outcome: 'success', actor: actorOf(principal), groupId: access.groupId, resource: { type: 'crm' }, requestId: client.requestId, ...(client.ip === null ? {} : { ip: client.ip }), metadata });
  /** Refuses a write (`503`) while the unique indexes of the CRM are not there. */
  const writable = async (principal: AuthPrincipal, access: GroupAccess): Promise<void> => {
    if (!(await indexes.ensure(principal, access))) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
  };
  const objectIds = (ids: readonly string[]): ObjectId[] => ids.map((id) => ObjectId.createFromHexString(id));
  return {
    tagCustomer: async (principal, access, body, context) => {
      const add = body.add ?? [];
      const remove = body.remove ?? [];
      await resolve(principal, access, add, remove);
      if ((await eligible(principal, access, [body.customerId], context)).length === 0) {
        throw new AppError('NOT_FOUND');
      }
      await writable(principal, access);
      const customerId = ObjectId.createFromHexString(body.customerId);
      await repository.applyManual(principal, access, { customerIds: [customerId], abortOnSkip: true, add: objectIds(add), remove: objectIds(remove), by: principal.userId, at: new Date(deps.now()) });
      await record(principal, access, context.client, 'crm.customerTagged', { tagIds: [...new Set([...add, ...remove])].join(','), added: add.length, removed: remove.length });
      return { customerId: body.customerId, tags: await repository.manualTagsOf(principal, access, customerId) };
    },

    tagCustomers: async (principal, access, body, context) => {
      const add = body.add ?? [];
      const remove = body.remove ?? [];
      await resolve(principal, access, add, remove);
      const found = await eligible(principal, access, body.customerIds, context);
      await writable(principal, access);
      const done = { applied: 0, skipped: 0 };
      let chunks = 0;
      const entry = (complete: boolean): Promise<void> => record(principal, access, context.client, 'crm.customersTagged', { tagIds: [...new Set([...add, ...remove])].join(','), added: add.length, removed: remove.length, customers: body.customerIds.length, applied: done.applied, notFound: body.customerIds.length - found.length, skipped: done.skipped, complete });
      try {
        await repository.applyManual(principal, access, {
          customerIds: objectIds(found),
          add: objectIds(add),
          remove: objectIds(remove),
          by: principal.userId,
          at: new Date(deps.now()),
          onChunk: (chunk) => {
            chunks += 1;
            done.applied += chunk.applied;
            done.skipped += chunk.skipped;
          },
        });
      } catch (error) {
        if (chunks > 0) {
          // What was committed before the failure is on the record; the failure itself goes on to the caller.
          await entry(false).catch((failure: unknown) => logger.error('the entry of a bulk CRM tagging that failed half way could not be written', { errorName: failure instanceof Error ? failure.name : typeof failure }));
        }
        throw error;
      }
      await entry(true);
      return { applied: done.applied, notFound: body.customerIds.length - found.length, skipped: done.skipped };
    },
  };
}
