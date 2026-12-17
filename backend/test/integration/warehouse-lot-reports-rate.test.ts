import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';

/** The rate limit of the lists of the reports by lot and by serial number (step LT4): a bucket of their own, per user. */
let ctx: TestDatabases;
let w: WarehouseWorld;
before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx, { RATE_LIMIT_LOT_REPORTS_PER_USER: '4', RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '100' });
  await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': true } });
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});

describe('the rate limit of the lists', () => {
  it('gives the four lists a bucket of their own, per user, that the exports and the other reads do not use', async () => {
    const base = `/groups/${w.hex(w.world.group(0).groupId)}/warehouse`;
    const user = w.world.group(0).sa;
    const paths = ['lots/stock', 'lots/expiring?before=2026-12-31', 'serials', 'traceability?serial=S1'];
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await w.call(user, 'GET', `${base}/${paths[attempt % 4]!}`)).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 429, 429]);
    assert.equal((await w.world.office.call('GET', `${base}/serials.csv`, await w.world.as.tokenOf(user))).status, 200);
    // The report of the stock by place is another route: it answers (here it asks for its place), it is not limited.
    assert.equal((await w.call(user, 'GET', `${base}/stock`)).status, 422);
  });
});
