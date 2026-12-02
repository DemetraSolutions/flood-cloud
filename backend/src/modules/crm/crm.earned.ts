import { ObjectId } from 'mongodb';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { CRM_ID } from './crm.conditions.ts';
import { ruleRevisionOf } from './crm.documents.ts';
import type { CrmIndexGuard } from './crm.indexes.ts';
import type { CrmRepository } from './crm.repository.ts';

/** The most candidates a read may carry (the contract with the statistics service): beyond it the rest is picked up by a later read. */
export const MAX_EARNED_CANDIDATES = 50_000;

/** The candidates written in one operation. */
export const EARNED_CHUNK = 1000;

/** The total time one read may spend writing earned tags, in milliseconds: what is left is picked up by a later read, and the answer says `earnedTruncated`. */
export const EARNED_BUDGET_MS = 5000;

/** The earned tags a read sent to the statistics service: the id of each and the revision it was sent with. Only these may be written back. */
export type SentEarnedTags = ReadonlyMap<string, number>;

/** The writer of the earned tags: the only code that writes the assignments of origin `earned`. */
export interface EarnedWriter {
  /**
   * Takes the `earned` member out of the `data` of a read of the directory or of the card, writes the candidates it holds, and gives back the `data` to send: without `earned`, and with `earnedTruncated` (`true` when some candidates were not
   * written: too many, out of time, a tag changed, or the service said so). It is called only after the caller was asked again whether he may still have the answer, and it never throws: a failure is logged (counts and kind of failure, never an id) and the read goes on.
   *
   * Every candidate is checked against what this read sent: only a tag id that was sent, as an earned automatic tag, with the revision of the rule it was sent with, with well-formed customer ids, at most {@link MAX_EARNED_CANDIDATES} in all. Before writing and after every chunk the tag is read again: if it is gone,
   * or the revision of its rule is not the same (a change of the name, the color or the description does not count), nothing more is written and the rows this write inserted (those, by their own ids, never the rows of another read) are removed. After every chunk the contacts of the customers are read again: the rows of a
   * contact that opposed profiling, was deleted or trashed meanwhile are removed. Nothing is written while the unique indexes of the CRM are not there (`earnedTruncated`).
   *
   * @param principal The caller, whose group access opens the database.
   * @param access Verified group access.
   * @param sent The earned tags this read sent.
   * @param data The `data` of the answer of the statistics service.
   */
  finalize(principal: ScopeHolder, access: GroupAccess, sent: SentEarnedTags, data: unknown): Promise<unknown>;
}

/** Dependencies of {@link createEarnedWriter}. */
export interface EarnedDeps {
  readonly repository: Pick<CrmRepository, 'findTag' | 'insertEarned' | 'deleteRows' | 'purgeIneligible'>;
  /** Makes sure the unique pair index is there before the first row is written: without it two reads could store the same row twice. */
  readonly indexes: Pick<CrmIndexGuard, 'ensure'>;
  readonly logger: Pick<Logger, 'warn' | 'error'>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** The total time of the writes of one read ({@link EARNED_BUDGET_MS}; a test shortens it). */
  readonly budgetMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The candidates of one tag that a read may write. */
interface Accepted {
  readonly tagId: string;
  readonly revision: number;
  readonly customerIds: readonly string[];
}

/**
 * Builds the writer of the earned tags.
 *
 * @param deps The repository, the logger and the clock.
 */
export function createEarnedWriter(deps: EarnedDeps): EarnedWriter {
  const { repository, logger } = deps;
  const budget = deps.budgetMs ?? EARNED_BUDGET_MS;
  /** Takes what may be written out of the `earned` member, and says whether something had to be dropped. */
  const accept = (earned: Record<string, unknown>, sent: SentEarnedTags): { accepted: Accepted[]; truncated: boolean; dropped: number } => {
    const accepted: Accepted[] = [];
    let dropped = 0;
    let total = 0;
    let truncated = earned['truncated'] === true;
    const candidates: unknown = earned['candidates'];
    for (const item of Array.isArray(candidates) ? (candidates as unknown[]) : []) {
      const entry = isRecord(item) ? item : {};
      const tagId = entry['tagId'];
      const ids: unknown = entry['customerIds'];
      const valid = typeof tagId === 'string' && sent.get(tagId) === entry['revision'] && !accepted.some((other) => other.tagId === tagId) && Array.isArray(ids) && (ids as unknown[]).every((id) => typeof id === 'string' && CRM_ID.test(id));
      if (!valid) {
        dropped += 1;
        continue;
      }
      const distinct = [...new Set(ids as string[])];
      const customers = distinct.slice(0, Math.max(0, MAX_EARNED_CANDIDATES - total));
      truncated ||= customers.length < distinct.length;
      total += customers.length;
      accepted.push({ tagId: tagId as string, revision: entry['revision'] as number, customerIds: customers });
    }
    return { accepted, truncated, dropped };
  };
  /** Whether a tag is still the earned automatic tag, at the revision of the rule, that the read sent. */
  const unchanged = async (principal: ScopeHolder, access: GroupAccess, tagId: string, revision: number): Promise<boolean> => {
    const tag = await repository.findTag(principal, access, ObjectId.createFromHexString(tagId));
    const rule = tag?.['rule'] as { mode?: unknown } | undefined;
    return tag !== null && tag['kind'] === 'automatic' && rule?.mode === 'earned' && ruleRevisionOf(tag) === revision;
  };
  return {
    finalize: async (principal, access, sent, data) => {
      if (!isRecord(data) || !Object.hasOwn(data, 'earned')) {
        return data;
      }
      const { earned, ...rest } = data;
      if (!isRecord(earned)) {
        logger.warn('the earned tags of a CRM read were not in the agreed form: nothing was written', { reason: 'shape' });
        return { ...rest, earnedTruncated: false };
      }
      const { accepted, dropped, ...flags } = accept(earned, sent);
      let truncated = flags.truncated;
      if (dropped > 0) {
        logger.warn('some earned candidates of a CRM read were not in the agreed form: they were dropped', { dropped });
      }
      const deadline = deps.now() + budget;
      const pending = accepted.filter((item) => item.customerIds.length > 0);
      if (pending.length > 0 && !(await deps.indexes.ensure(principal, access))) {
        logger.warn('the earned tags of a CRM read were not written: the indexes of the CRM are not there', { pending: pending.length });
        return { ...rest, earnedTruncated: true };
      }
      let written = 0;
      let failed = 0;
      for (const { tagId, revision, customerIds } of pending) {
        const id = ObjectId.createFromHexString(tagId);
        const at = new Date(deps.now());
        try {
          if (!(await unchanged(principal, access, tagId, revision))) {
            truncated = true;
            continue;
          }
          /** The rows this write inserted for the tag: the only ones it may take back. */
          const mine: ObjectId[] = [];
          for (let start = 0; start < customerIds.length; start += EARNED_CHUNK) {
            if (deps.now() >= deadline) {
              truncated = true;
              break;
            }
            const chunk = customerIds.slice(start, start + EARNED_CHUNK).map((customer) => ObjectId.createFromHexString(customer));
            const inserted = await repository.insertEarned(principal, access, id, chunk, at);
            mine.push(...inserted);
            written += inserted.length;
            // A contact that opposed profiling or was deleted while the chunk was written must not keep the rows just made.
            await repository.purgeIneligible(principal, access, chunk, [id]);
            if (!(await unchanged(principal, access, tagId, revision))) {
              // The tag was deleted or its rule changed while this read was writing: what this write inserted for it goes away again, and nothing else.
              await repository.deleteRows(principal, access, mine);
              truncated = true;
              break;
            }
          }
        } catch (error) {
          failed += 1;
          truncated = true;
          logger.error('the earned tags of a CRM read could not be written', { errorName: error instanceof Error ? error.name : typeof error, written, failedTags: failed });
        }
      }
      return { ...rest, earnedTruncated: truncated };
    },
  };
}
