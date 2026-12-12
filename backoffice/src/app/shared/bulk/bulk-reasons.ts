import { I18nService } from '../../core/i18n/i18n.service';
import { BULK_ISSUES, BulkIssue, BulkResult } from './bulk.types';

/** Most names listed under a reason; the others are counted. */
export const MAX_LISTED_NAMES = 10;

/** One reason of a summary with the elements skipped for it. */
export interface BulkReason {
  readonly issue: string;
  /** The readable reason. */
  readonly reason: string;
  /** How many elements were skipped for it. */
  readonly count: number;
  /** Their names, the first ones, then how many more. */
  readonly names: string;
}

/**
 * The dictionary key of the text of an issue; one the interface does not know is `UNKNOWN`.
 *
 * @param issue The issue the backend gave.
 */
export function issueKey(issue: string): string {
  if (!(BULK_ISSUES as readonly string[]).includes(issue as BulkIssue)) {
    return 'BULK.ISSUE.UNKNOWN';
  }
  return `BULK.ISSUE.${issue.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`;
}

/**
 * Groups the skipped results by reason, in the order of {@link BULK_ISSUES} (unknown reasons
 * last), each with the names of the elements the user selected.
 *
 * @param i18n Translation service.
 * @param results The results of the run.
 * @param names Names of the elements by id (an element with no name is shown by its id).
 */
export function bulkReasons(
  i18n: I18nService,
  results: readonly BulkResult[],
  names: ReadonlyMap<string, string>,
): BulkReason[] {
  const skipped = results.filter((result) => result.outcome === 'skipped');
  const issues = [
    ...BULK_ISSUES.filter((issue) => skipped.some((result) => (result.issue ?? 'notFound') === issue)),
    ...new Set(
      skipped
        .map((result) => result.issue ?? 'notFound')
        .filter((issue) => !(BULK_ISSUES as readonly string[]).includes(issue)),
    ),
  ];
  return issues.map((issue) => {
    const items = skipped
      .filter((result) => (result.issue ?? 'notFound') === issue)
      .map((result) => names.get(result.id) ?? result.id);
    const more = items.length - MAX_LISTED_NAMES;
    const listed = items.slice(0, MAX_LISTED_NAMES).join(', ');
    return {
      issue,
      reason: i18n.t(issueKey(issue), { issue }),
      count: items.length,
      names: more > 0 ? `${listed} ${i18n.t('BULK.MORE', { count: more })}` : listed,
    };
  });
}
