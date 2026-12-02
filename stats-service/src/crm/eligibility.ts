import { loadEligibleContacts } from './contacts.ts';
import { scanCustomers } from './scan.ts';
import type { CrmEnvironment } from './service.ts';

/** What the eligibility check answers. */
export interface EligibilityAnswer {
  /** The customers among the ones asked for that may be tagged, in the order they were asked. */
  readonly eligible: string[];
}

/**
 * Tells which of some customers are inside the perimeter of the caller and may be profiled: they have at least one sale in the places of the token, inside the profiling window that ends today,
 * and their contact exists and is neither in the trash, nor deleted, nor opted out of profiling. Nothing is said about the others (not found, other places, excluded: the same absence), and nothing
 * of the customers is read besides their ids.
 *
 * @param env Databases, context and limits.
 * @param ids The customer ids (24 lowercase hex characters).
 * @returns The eligible ids.
 * @throws {HttpError} `404 PLACE_NOT_FOUND`, `404 GROUP_NOT_FOUND`, `503 STATS_TOO_HEAVY`, `503 BUSY`.
 */
export async function readEligibility(env: CrmEnvironment, ids: readonly string[]): Promise<EligibilityAnswer> {
  const { context } = env;
  const scan = await scanCustomers({
    databases: env.databases,
    context,
    request: { period: 'today' },
    mode: 'window',
    customers: ids,
    margin: false,
    collectRows: false,
    maxTimeMs: env.maxTimeMs,
    signal: env.signal,
    now: env.now,
    requestId: env.requestId,
    pool: env.pool,
    sliceDays: env.sliceDays,
    clock: env.clock,
    maxCustomers: env.maxCustomers,
    maxSliceRows: env.maxSliceRows,
  });
  try {
    const seen = ids.filter((id) => (scan.states.get(id)?.visitsWindow ?? 0) > 0);
    const found = await loadEligibleContacts(env.databases.group(context.groupId, context.cluster), seen, false, { maxTimeMs: env.maxTimeMs, signal: env.signal });
    return { eligible: seen.filter((id) => found.has(id)) };
  } finally {
    scan.release();
  }
}
