import { isDay } from '../documents/documents-query';
import { CandidateGroup, DeferredGroupBody, DeferredInvoicesBody, DeferredSource, GroupFailure, groupKey } from './deferred-invoices.types';

/** The reasons a source of a group can be refused with, as the backend names them under `ids.N`. */
const SOURCE_ISSUES: ReadonlySet<string> = new Set([
  'canceled',
  'refunded',
  'paid',
  'companyMismatch',
  'customerMismatch',
  'records',
  'adjustment',
  'adjustmentMismatch',
  'tooManyLines',
  'incorrect',
]);

const SOURCE_FIELD = /^ids\.\d+$/;

/** A text of the outcome of a group that failed: the dictionary key and its parameters. */
export interface FailureText {
  readonly key: string;
  readonly params?: Readonly<Record<string, string>>;
}

/**
 * The text that explains why the invoice of a group was not made. The backend gives the status
 * and the details of the error the creation of a document would have answered.
 *
 * @param failure The error of the group.
 */
export function failureText(failure: GroupFailure): FailureText {
  if (failure.status === 404) {
    return { key: 'DEFERRED_INVOICES.FAILURE.NOT_FOUND' };
  }
  if (failure.status === 409) {
    return { key: 'DEFERRED_INVOICES.FAILURE.CONFLICT' };
  }
  if (failure.status !== 422) {
    return { key: 'DEFERRED_INVOICES.FAILURE.UNEXPECTED' };
  }
  const has = (field: string, issue: string): boolean => failure.details.some((detail) => detail.field === field && detail.issue === issue);
  if (has('payments', 'required')) {
    return { key: 'DEFERRED_INVOICES.FAILURE.PAYMENTS_REQUIRED' };
  }
  if (has('placeId', 'required')) {
    return { key: 'DEFERRED_INVOICES.FAILURE.PLACE_REQUIRED' };
  }
  const source = failure.details.find((detail) => SOURCE_FIELD.test(detail.field) && SOURCE_ISSUES.has(detail.issue));
  if (source !== undefined) {
    return { key: `DEFERRED_INVOICES.FAILURE.SOURCE_${source.issue.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}` };
  }
  if (failure.details.some((detail) => detail.field.startsWith('payments'))) {
    return { key: 'DEFERRED_INVOICES.FAILURE.PAYMENTS_INVALID' };
  }
  const first = failure.details[0];
  return { key: 'DEFERRED_INVOICES.FAILURE.INVALID', params: { detail: first === undefined ? failure.code : `${first.field}: ${first.issue}` } };
}

/** What the user chose in the confirmation, besides the groups. */
export interface BatchOptions {
  /** The day of the invoices (`YYYY-MM-DD`); empty for now. */
  readonly date: string;
  /** The sectional, for the groups of one company; empty for the one of the point of sale. */
  readonly prefixSuffix: string;
  /** The point of sale chosen for the groups whose sources are of several (by the key of the group). */
  readonly places: Readonly<Record<string, string>>;
}

/**
 * The body of the creation for the groups selected.
 *
 * @param source The kind of source.
 * @param groups The groups, in the order of the request.
 * @param options The choices of the confirmation.
 */
export function batchBody(source: DeferredSource, groups: readonly CandidateGroup[], options: BatchOptions): DeferredInvoicesBody {
  const prefixSuffix = options.prefixSuffix.trim();
  return {
    source,
    groups: groups.map((group): DeferredGroupBody => {
      const place = options.places[groupKey(group)];
      return {
        companyId: group.company.id,
        contactId: group.customer.id,
        ids: group.ids,
        ...(place === undefined || place === '' ? {} : { placeId: place }),
        ...(prefixSuffix === '' ? {} : { prefixSuffix }),
        ...(isDay(options.date) ? { date: `${options.date}T12:00:00.000Z` } : {}),
      };
    }),
  };
}

/**
 * Whether the groups still need a choice the user has not made: the groups whose sources are of
 * several points of sale cannot be invoiced without saying which one.
 *
 * @param groups The groups.
 * @param places The points of sale chosen.
 */
export function needsPlace(groups: readonly CandidateGroup[], places: Readonly<Record<string, string>>): boolean {
  return groups.some((group) => group.placeIds.length > 1 && (places[groupKey(group)] ?? '') === '');
}

/**
 * The query of the editor that opens the one invoice of a group (the editor takes the sources and
 * lets the user complete what the batch could not).
 *
 * @param source The kind of source.
 * @param ids The sources.
 */
export function editorQuery(source: DeferredSource, ids: readonly string[]): Record<string, string> {
  return { [source === 'deliveries' ? 'deliveryIds' : 'saleIds']: ids.join(',') };
}
