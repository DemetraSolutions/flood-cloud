import type { ObjectId } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { operatorIdsOf } from '../sales/sales.mapper.ts';
import { decodeSalesCursor, encodeSalesCursor } from '../sales/sales.cursor.ts';
import { ticketsFilter } from './tickets.filters.ts';
import { ticketSaleRow, ticketsSummary } from './tickets.mapper.ts';
import type { TicketSaleRow, TicketsSummary } from './tickets.mapper.ts';
import type { TicketsRepository } from './tickets.repository.ts';
import { TICKETS_DEFAULT_LIMIT } from './tickets.schemas.ts';
import type { TicketsQuery, TicketsSummaryQuery } from './tickets.schemas.ts';

/** A page of sales paid with meal vouchers. */
export interface TicketsPage {
  readonly items: TicketSaleRow[];
  readonly page: PageInfo;
}

/** The report of the meal vouchers of a group (step DOC10a): sales paid with them, read only. */
export interface TicketsService {
  /**
   * The vouchers taken in a period, by supplier and denomination, with how many and what they are worth, computed in whole cents by the server. The perimeter of the role is always applied; a company or a place of the filters outside it gives an empty report.
   *
   * @param principal The authenticated caller (the route already requires `documents:read`).
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  summary(principal: AuthPrincipal, access: GroupAccess, query: TicketsSummaryQuery): Promise<TicketsSummary>;
  /**
   * A page of the sales paid with vouchers in the period, the newest first.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: TicketsQuery): Promise<TicketsPage>;
}

/**
 * Builds the service of the report of the meal vouchers.
 *
 * @param repository The reads of the sales.
 */
export function createTicketsService(repository: TicketsRepository): TicketsService {
  return {
    summary: async (principal, access, query) => {
      const filter = ticketsFilter(principal.scope, query);
      const [{ buckets, truncated }, totals] = await Promise.all([repository.breakdown(principal, access, filter, query.supplierId), repository.totals(principal, access, filter)]);
      return ticketsSummary(buckets, totals, truncated);
    },

    list: async (principal, access, query) => {
      const limit = query.limit ?? TICKETS_DEFAULT_LIMIT;
      const after = query.cursor === undefined ? null : decodeSalesCursor(query.cursor);
      // One more than asked is read, to know whether another page follows.
      const documents = await repository.find(principal, access, ticketsFilter(principal.scope, query, after), limit + 1);
      const kept = documents.slice(0, limit);
      const operators = await repository.operators(access, operatorIdsOf(kept));
      const final = kept[kept.length - 1];
      const next = documents.length > limit ? encodeSalesCursor({ date: final!['date'] as Date, id: final!['_id'] as ObjectId }) : null;
      return { items: kept.map((document) => ticketSaleRow(document, operators, query.supplierId)), page: { limit, next } };
    },
  };
}
