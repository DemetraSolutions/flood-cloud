import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { TICKETS_MAX_BUCKETS, createTicketsRepository } from '../../src/modules/tickets/tickets.repository.ts';
import { createTicketsService } from '../../src/modules/tickets/tickets.service.ts';
import { ticketsSummary } from '../../src/modules/tickets/tickets.mapper.ts';

const entry = (n: number): Document => ({ _id: { key: `id:s${n}`, cents: 100 }, supplierId: `s${n}`, name: null, quantity: 1, sales: 1 });
const totals = { sales: 0, paidCents: 0, undetailedSales: 0, undetailedCents: 0 };

describe('the cap of the breakdown of the meal vouchers', () => {
  const groupId = new ObjectId();

  it('asks the database for one group more than the cap, returns only the cap and says it was truncated', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let pipeline: Document[] = [];
    const answer = (count: number) => ({ group: () => ({ collection: () => ({ aggregate: (stages: Document[]) => ((pipeline = stages), { toArray: async () => Array.from({ length: count }, (_, n) => entry(n)) }) }) }) }) as never;
    const cut = await createTicketsRepository(answer(3), 2).breakdown(principal, access, {}, undefined);
    assert.deepEqual(pipeline.at(-1), { $limit: 3 });
    assert.equal(cut.buckets.length, 2);
    assert.equal(cut.truncated, true);
    const whole = await createTicketsRepository(answer(2), 2).breakdown(principal, access, {}, undefined);
    assert.deepEqual([whole.buckets.length, whole.truncated], [2, false]);
    assert.equal(TICKETS_MAX_BUCKETS, 1000);
    assert.deepEqual((await createTicketsRepository(answer(1)).breakdown(principal, access, {}, undefined)).truncated, false, 'the default cap is the generous one');
  });

  it('reaches the summary as `truncated`', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    const service = (truncated: boolean) => createTicketsService({ breakdown: async () => ({ buckets: [], truncated }), totals: async () => totals } as never);
    const query = { from: new Date(), to: new Date() } as never;
    assert.equal((await service(true).summary(principal, access, query)).truncated, true);
    assert.equal((await service(false).summary(principal, access, query)).truncated, false);
    assert.equal(ticketsSummary([], totals, true).truncated, true);
  });
});
