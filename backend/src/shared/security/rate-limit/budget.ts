import { AppError } from '../../http/errors.ts';
import type { RateLimiter } from './rate-limiter.ts';

/** A budget a service takes from by itself (not a route rule: what it counts is known only after the validation): the counter and how many per minute. */
export interface Budget {
  readonly bucket: string;
  readonly limit: number;
}

/**
 * Builds the function that takes one unit from a budget: it resolves when the budget has one, and refuses with `429` and the seconds to wait (`Retry-After`) when it has not.
 *
 * @param limiter The counters of the rate limit.
 * @returns The function: the budget and the key it is counted for.
 * @throws {AppError} `RATE_LIMITED` (from the returned function) when the budget is over.
 */
export function createBudgetSpender(limiter: Pick<RateLimiter, 'consume'>): (budget: Budget, key: string) => Promise<void> {
  return async (budget, key) => {
    const decision = await limiter.consume(budget.bucket, key, budget.limit);
    if (!decision.allowed) {
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(decision.resetSeconds) } });
    }
  };
}
