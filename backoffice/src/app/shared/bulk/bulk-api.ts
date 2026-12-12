import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { BulkResult } from './bulk.types';

/** What a bulk run did: the results of the blocks that were answered and the failure that stopped it. */
export interface BulkRun {
  /** Results in the order of the ids, of the blocks answered before any failure. */
  readonly results: readonly BulkResult[];
  /** The error of the call that stopped the run (`null` when every block was answered). */
  readonly error: unknown;
}

/**
 * Splits a list in blocks of at most `size` elements.
 *
 * @param items The elements.
 * @param size Most elements of a block (at least 1).
 */
export function inBlocks<T>(items: readonly T[], size: number): T[][] {
  const blocks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    blocks.push(items.slice(start, start + size));
  }
  return blocks;
}

/**
 * Calls the bulk routes of the backend (`POST` with `{ ids }`, answer `{ data: { results } }`).
 * A selection larger than the limit of the route is sent in blocks of that size, one after the
 * other; a failed call (a `503`, a `429`) stops the run and keeps what the earlier blocks did.
 */
@Service()
export class BulkApi {
  private readonly http = inject(HttpClient);

  /**
   * Runs a bulk route on some ids.
   *
   * @param url URL of the route.
   * @param ids The ids (the repeated ones count once).
   * @param limit Most ids of a call.
   * @returns The results and, when a call failed, its error (the run does not throw).
   */
  async run(url: string, ids: readonly string[], limit: number): Promise<BulkRun> {
    const results: BulkResult[] = [];
    for (const block of inBlocks([...new Set(ids)], limit)) {
      try {
        const response = await firstValueFrom(
          this.http.post<ApiData<{ results: BulkResult[] }>>(url, { ids: block }),
        );
        results.push(...response.data.results);
      } catch (error) {
        return { results, error };
      }
    }
    return { results, error: null };
  }
}
